export const DEFAULT_EFFECT_PREFERENCES = Object.freeze({
  sound: true,
  vibration: true,
  notifications: false,
  wakeLock: true,
});

const TONE_FREQUENCIES = Object.freeze({
  work: 440,
  rest: 660,
  complete: 880,
});

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

function phaseName(phase) {
  return phase === 'complete' ? 'complete' : phase === 'rest' ? 'rest' : 'work';
}

/**
 * Return the one effect that should describe a state transition. Reconciliation
 * may cross several boundaries, so only its final state is relevant here.
 */
export function phaseSignalForTransition(previousState, nextState) {
  if (!previousState || !nextState) {
    return null;
  }
  if (nextState.status === 'complete') {
    return previousState.status === 'complete' ? null : { kind: 'complete' };
  }
  if (nextState.status !== 'running') {
    return null;
  }
  if (nextState.phase === previousState.phase && nextState.round === previousState.round) {
    return null;
  }
  return {
    kind: 'phase',
    phase: phaseName(nextState.phase),
    round: nextState.round,
  };
}

export function createPlatformEffects({
  window: browserWindow,
  document: browserDocument,
  navigator: browserNavigator,
  serviceWorkerReady,
} = {}) {
  const windowObject = browserWindow ?? {};
  const documentObject = browserDocument ?? {};
  const navigatorObject = browserNavigator ?? {};
  let audioContext = null;
  let wakeLockSentinel = null;
  let wakeLockRequest = null;
  let wakeLockWanted = false;
  let wakeLockHidden = documentObject.visibilityState === 'hidden';
  let wakeLockBlocked = false;
  let wakeLockLastResult = null;
  let wakeLockReleaseListener = null;
  let notificationPermission = null;

  function notificationApi() {
    return windowObject.Notification;
  }

  async function unlockAudio() {
    const AudioContext = windowObject.AudioContext ?? windowObject.webkitAudioContext;
    if (typeof AudioContext !== 'function') {
      return { available: false };
    }
    try {
      if (audioContext === null) {
        audioContext = new AudioContext();
      }
      if (typeof audioContext.resume === 'function') {
        await audioContext.resume();
      }
      return { available: true };
    } catch (error) {
      audioContext = null;
      return { available: false, error: errorMessage(error) };
    }
  }

  function playTone(phase) {
    if (!audioContext || typeof audioContext.createOscillator !== 'function') {
      return false;
    }
    const oscillator = audioContext.createOscillator();
    const gain = typeof audioContext.createGain === 'function'
      ? audioContext.createGain()
      : null;
    oscillator.frequency.value = TONE_FREQUENCIES[phaseName(phase)] ?? TONE_FREQUENCIES.work;
    if (gain) {
      gain.gain.setValueAtTime(0.001, audioContext.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.18, audioContext.currentTime + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.001, audioContext.currentTime + 0.16);
      oscillator.connect(gain);
      gain.connect(audioContext.destination);
    } else {
      oscillator.connect(audioContext.destination);
    }
    oscillator.start();
    oscillator.stop(audioContext.currentTime + 0.17);
    return true;
  }

  async function signalPhase({ phase = 'work', preferences = DEFAULT_EFFECT_PREFERENCES } = {}) {
    const result = { available: false };
    if (preferences.sound && audioContext) {
      try {
        result.sound = playTone(phase);
        result.available ||= result.sound;
      } catch {
        result.sound = false;
      }
    }
    if (preferences.vibration && typeof navigatorObject.vibrate === 'function') {
      try {
        const pattern = phase === 'complete' ? [80, 80, 80] : phase === 'rest' ? [120] : [45];
        result.vibration = navigatorObject.vibrate(pattern) !== false;
        result.available ||= result.vibration;
      } catch {
        result.vibration = false;
      }
    }
    return result;
  }

  async function requestNotificationPermission() {
    const Notification = notificationApi();
    if (!Notification || typeof Notification.requestPermission !== 'function') {
      return { granted: false, available: false };
    }
    const currentPermission = Notification.permission;
    if (currentPermission === 'granted') {
      notificationPermission = currentPermission;
      return { granted: true, permission: currentPermission };
    }
    try {
      const permission = await Notification.requestPermission();
      notificationPermission = permission;
      return { granted: permission === 'granted', permission };
    } catch (error) {
      return {
        granted: false,
        available: false,
        permission: Notification.permission ?? currentPermission,
        error: errorMessage(error),
      };
    }
  }

  async function showPhaseNotification({ phase = 'work', round, label } = {}) {
    const Notification = notificationApi();
    if (!Notification || (Notification.permission ?? notificationPermission) !== 'granted') {
      return { shown: false };
    }
    const ready = serviceWorkerReady;
    if (!ready) {
      return { shown: false };
    }
    try {
      const registration = await (typeof ready === 'function' ? ready() : ready);
      if (!registration || typeof registration.showNotification !== 'function') {
        return { shown: false };
      }
      const title = label ?? (phase === 'complete' ? 'Complete' : phaseName(phase).toUpperCase());
      const body = Number.isSafeInteger(round) ? `Round ${round}` : 'Interval timer';
      await registration.showNotification(title, { body, tag: 'interval-timer-phase' });
      return { shown: true };
    } catch {
      return { shown: false };
    }
  }

  async function releaseWakeLock() {
    const sentinel = wakeLockSentinel;
    wakeLockSentinel = null;
    if (sentinel && wakeLockReleaseListener && typeof sentinel.removeEventListener === 'function') {
      sentinel.removeEventListener('release', wakeLockReleaseListener);
    }
    wakeLockReleaseListener = null;
    if (!sentinel || typeof sentinel.release !== 'function') {
      return;
    }
    try {
      await sentinel.release();
    } catch {
      // A browser may release the sentinel while the document is hidden.
    }
  }

  async function requestWakeLock() {
    const wakeLock = navigatorObject.wakeLock;
    if (!wakeLock || typeof wakeLock.request !== 'function') {
      const result = { active: false, available: false };
      wakeLockBlocked = true;
      wakeLockLastResult = result;
      return result;
    }
    if (wakeLockSentinel) {
      return { active: true, available: true };
    }
    if (wakeLockRequest) {
      return wakeLockRequest;
    }
    wakeLockRequest = Promise.resolve()
      .then(() => wakeLock.request('screen'))
      .then(async (sentinel) => {
        wakeLockSentinel = sentinel;
        wakeLockReleaseListener = () => {
          if (wakeLockSentinel !== sentinel) return;
          wakeLockSentinel = null;
          wakeLockReleaseListener = null;
          wakeLockBlocked = true;
          wakeLockLastResult = { active: false, available: true };
        };
        if (typeof sentinel?.addEventListener === 'function') {
          sentinel.addEventListener('release', wakeLockReleaseListener);
        }
        if (!wakeLockWanted || documentObject.visibilityState === 'hidden') {
          if (documentObject.visibilityState === 'hidden') wakeLockHidden = true;
          await releaseWakeLock();
          return { active: false, available: true };
        }
        return { active: true, available: true };
      })
      .catch((error) => {
        const result = { active: false, available: false, error: errorMessage(error) };
        wakeLockBlocked = true;
        wakeLockLastResult = result;
        return result;
      })
      .finally(() => {
        wakeLockRequest = null;
      });
    return wakeLockRequest;
  }

  async function setWakeLockActive({ enabled = false, running = false } = {}) {
    const shouldBeWanted = Boolean(enabled && running);
    if (!shouldBeWanted) {
      wakeLockWanted = false;
      wakeLockHidden = false;
      wakeLockBlocked = false;
      wakeLockLastResult = null;
      await releaseWakeLock();
      return { active: false, available: Boolean(navigatorObject.wakeLock) };
    }
    const wasWanted = wakeLockWanted;
    wakeLockWanted = true;
    if (documentObject.visibilityState === 'hidden') {
      wakeLockHidden = true;
      await releaseWakeLock();
      return { active: false, available: Boolean(navigatorObject.wakeLock) };
    }
    const becameVisible = wakeLockHidden;
    wakeLockHidden = false;
    if (!wasWanted || becameVisible) {
      wakeLockBlocked = false;
      wakeLockLastResult = null;
    }
    if (wakeLockBlocked) {
      return wakeLockLastResult ?? { active: false, available: false };
    }
    return requestWakeLock();
  }

  const handleVisibilityChange = () => {
    if (documentObject.visibilityState === 'hidden') {
      wakeLockHidden = wakeLockWanted;
      if (wakeLockWanted) void releaseWakeLock();
      return;
    }
    if (wakeLockWanted) {
      wakeLockHidden = false;
      wakeLockBlocked = false;
      wakeLockLastResult = null;
      void requestWakeLock();
    }
  };
  if (typeof documentObject.addEventListener === 'function') {
    documentObject.addEventListener('visibilitychange', handleVisibilityChange);
  }

  async function dispose() {
    wakeLockWanted = false;
    wakeLockHidden = false;
    wakeLockBlocked = false;
    wakeLockLastResult = null;
    await releaseWakeLock();
    if (typeof documentObject.removeEventListener === 'function') {
      documentObject.removeEventListener('visibilitychange', handleVisibilityChange);
    }
    if (audioContext && typeof audioContext.close === 'function') {
      try {
        await audioContext.close();
      } catch {
        // AudioContext shutdown is best effort.
      }
    }
    return { disposed: true };
  }

  return Object.freeze({
    unlockAudio,
    signalPhase,
    requestNotificationPermission,
    showPhaseNotification,
    setWakeLockActive,
    dispose,
  });
}
