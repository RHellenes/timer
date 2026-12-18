import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  DEFAULT_EFFECT_PREFERENCES,
  createPlatformEffects,
  phaseSignalForTransition,
} from '../dist/src/platform-effects.js';

function createDocument({ visibilityState = 'visible' } = {}) {
  const listeners = new Map();
  return {
    visibilityState,
    addEventListener(type, listener) {
      listeners.set(type, listener);
    },
    removeEventListener(type, listener) {
      if (listeners.get(type) === listener) listeners.delete(type);
    },
    dispatch(type) {
      listeners.get(type)?.();
    },
  };
}

function createAudioContext({ resume = async () => {}, constructorError = null } = {}) {
  const tones = [];
  return {
    tones,
    AudioContext: class {
      constructor() {
        if (constructorError) throw constructorError;
        this.destination = {};
        this.currentTime = 0;
      }

      resume = resume;

      createOscillator() {
        const tone = { frequency: { value: null }, startCount: 0, stopCount: 0 };
        tones.push(tone);
        return {
          frequency: tone.frequency,
          connect() {},
          start() { tone.startCount += 1; },
          stop() { tone.stopCount += 1; },
        };
      }

      createGain() {
        return {
          gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} },
          connect() {},
        };
      }
    },
  };
}

test('uses the first-run effect defaults required by the timer', () => {
  assert.deepEqual(DEFAULT_EFFECT_PREFERENCES, {
    sound: true,
    vibration: true,
    notifications: false,
    wakeLock: true,
  });
});

test('missing browser APIs resolve as unavailable no-ops', async () => {
  const document = createDocument();
  const effects = createPlatformEffects({ window: {}, document, navigator: {} });

  assert.deepEqual(await effects.unlockAudio(), { available: false });
  assert.deepEqual(await effects.signalPhase({ phase: 'work', preferences: DEFAULT_EFFECT_PREFERENCES }), { available: false });
  assert.deepEqual(await effects.requestNotificationPermission(), { granted: false, available: false });
  assert.deepEqual(await effects.showPhaseNotification({ phase: 'work', round: 1 }), { shown: false });
  assert.deepEqual(await effects.setWakeLockActive({ enabled: true, running: true }), { active: false, available: false });
  assert.deepEqual(await effects.dispose(), { disposed: true });
});

test('audio context is created and resumed only when audio is explicitly unlocked', async () => {
  let constructed = 0;
  let resumed = 0;
  const window = {
    AudioContext: class {
      constructor() {
        constructed += 1;
        this.destination = {};
        this.currentTime = 0;
      }

      async resume() {
        resumed += 1;
      }
    },
  };
  const effects = createPlatformEffects({ window, document: createDocument(), navigator: {} });

  assert.equal(constructed, 0);
  assert.deepEqual(await effects.unlockAudio(), { available: true });
  assert.equal(constructed, 1);
  assert.equal(resumed, 1);
});

test('rejected audio creation and resume are contained as unavailable', async () => {
  const failedConstructor = createPlatformEffects({
    window: createAudioContext({ constructorError: new Error('blocked') }),
    document: createDocument(),
    navigator: {},
  });
  assert.deepEqual(await failedConstructor.unlockAudio(), { available: false, error: 'blocked' });

  const failedResume = createPlatformEffects({
    window: createAudioContext({ resume: async () => { throw new Error('resume blocked'); } }),
    document: createDocument(),
    navigator: {},
  });
  assert.deepEqual(await failedResume.unlockAudio(), { available: false, error: 'resume blocked' });
});

test('sound and vibration run only when each effect is enabled', async () => {
  let vibrations = 0;
  const audio = createAudioContext();
  const effects = createPlatformEffects({
    window: audio,
    document: createDocument(),
    navigator: { vibrate() { vibrations += 1; return true; } },
  });

  await effects.unlockAudio();
  await effects.signalPhase({ phase: 'work', preferences: { sound: true, vibration: true } });
  assert.equal(audio.tones.length, 1);
  assert.equal(vibrations, 1);

  await effects.signalPhase({ phase: 'rest', preferences: { sound: false, vibration: false } });
  assert.equal(audio.tones.length, 1);
  assert.equal(vibrations, 1);
});

test('rejected vibration does not reject phase signalling', async () => {
  const effects = createPlatformEffects({
    window: {},
    document: createDocument(),
    navigator: { vibrate() { throw new Error('vibration blocked'); } },
  });
  assert.deepEqual(await effects.signalPhase({ phase: 'work', preferences: { sound: false, vibration: true } }), {
    available: false,
    vibration: false,
  });
});

test('notification permission is requested explicitly and phase delivery waits for granted permission', async () => {
  let permissionRequests = 0;
  const shown = [];
  const ready = Promise.resolve({ showNotification(title, options) { shown.push({ title, options }); } });
  const window = {
    Notification: class {
      static permission = 'default';

      static async requestPermission() {
        permissionRequests += 1;
        this.permission = 'granted';
        return this.permission;
      }
    },
  };
  const effects = createPlatformEffects({ window, document: createDocument(), navigator: {}, serviceWorkerReady: ready });

  assert.equal(permissionRequests, 0);
  assert.deepEqual(await effects.showPhaseNotification({ phase: 'work', round: 1 }), { shown: false });
  assert.deepEqual(await effects.requestNotificationPermission(), { granted: true, permission: 'granted' });
  assert.equal(permissionRequests, 1);
  assert.deepEqual(await effects.showPhaseNotification({ phase: 'rest', round: 2, label: 'Rest' }), { shown: true });
  assert.equal(shown.length, 1);
  assert.equal(shown[0].title, 'Rest');
});

test('rejected notification permission and absent service-worker readiness are contained', async () => {
  const window = {
    Notification: class {
      static permission = 'default';

      static async requestPermission() {
        throw new Error('permission blocked');
      }
    },
  };
  const effects = createPlatformEffects({ window, document: createDocument(), navigator: {} });
  assert.deepEqual(await effects.requestNotificationPermission(), {
    granted: false,
    available: false,
    permission: 'default',
    error: 'permission blocked',
  });
  assert.deepEqual(await effects.showPhaseNotification({ phase: 'work', round: 1 }), { shown: false });
});

test('wake lock is requested only for an enabled running visible timer and released on pause or hide', async () => {
  let requests = 0;
  let releases = 0;
  const document = createDocument();
  const wakeLock = {
    async request(type) {
      requests += 1;
      assert.equal(type, 'screen');
      return { async release() { releases += 1; } };
    },
  };
  const effects = createPlatformEffects({ window: {}, document, navigator: { wakeLock } });

  await effects.setWakeLockActive({ enabled: false, running: true });
  assert.equal(requests, 0);
  await effects.setWakeLockActive({ enabled: true, running: false });
  assert.equal(requests, 0);
  await effects.setWakeLockActive({ enabled: true, running: true });
  assert.equal(requests, 1);
  await effects.setWakeLockActive({ enabled: true, running: true });
  assert.equal(requests, 1);
  await effects.setWakeLockActive({ enabled: true, running: false });
  assert.equal(releases, 1);

  await effects.setWakeLockActive({ enabled: true, running: true });
  document.visibilityState = 'hidden';
  document.dispatch('visibilitychange');
  await Promise.resolve();
  assert.equal(requests, 2);
  assert.equal(releases, 2);
});

test('rejected wake-lock requests are contained as unavailable', async () => {
  const effects = createPlatformEffects({
    window: {},
    document: createDocument(),
    navigator: { wakeLock: { async request() { throw new Error('wake lock blocked'); } } },
  });
  assert.deepEqual(await effects.setWakeLockActive({ enabled: true, running: true }), {
    active: false,
    available: false,
    error: 'wake lock blocked',
  });
});

test('does not retry an identical active wake-lock request after rejection', async () => {
  let requests = 0;
  const effects = createPlatformEffects({
    window: {},
    document: createDocument(),
    navigator: { wakeLock: { async request() { requests += 1; throw new Error('wake lock blocked'); } } },
  });

  await effects.setWakeLockActive({ enabled: true, running: true });
  await effects.setWakeLockActive({ enabled: true, running: true });
  await effects.setWakeLockActive({ enabled: true, running: true });
  assert.equal(requests, 1);
});

test('does not immediately retry when the browser releases a sentinel', async () => {
  let requests = 0;
  let releaseListener;
  const sentinel = {
    addEventListener(type, listener) {
      if (type === 'release') releaseListener = listener;
    },
    removeEventListener() {},
    async release() {},
  };
  const effects = createPlatformEffects({
    window: {},
    document: createDocument(),
    navigator: { wakeLock: { async request() { requests += 1; return sentinel; } } },
  });

  await effects.setWakeLockActive({ enabled: true, running: true });
  releaseListener();
  await Promise.resolve();
  assert.equal(requests, 1);
});

test('reacquires once after hiding and becoming visible again', async () => {
  let requests = 0;
  let releases = 0;
  const document = createDocument();
  const effects = createPlatformEffects({
    window: {},
    document,
    navigator: {
      wakeLock: {
        async request() {
          requests += 1;
          return { async release() { releases += 1; } };
        },
      },
    },
  });

  await effects.setWakeLockActive({ enabled: true, running: true });
  document.visibilityState = 'hidden';
  document.dispatch('visibilitychange');
  await Promise.resolve();
  assert.equal(releases, 1);

  document.visibilityState = 'visible';
  await effects.setWakeLockActive({ enabled: true, running: true });
  await effects.setWakeLockActive({ enabled: true, running: true });
  assert.equal(requests, 2);
});

test('releases a wake-lock sentinel that resolves after hiding, then reacquires once when visible', async () => {
  let requests = 0;
  let releases = 0;
  let resolveFirstRequest;
  const firstRequest = new Promise((resolve) => {
    resolveFirstRequest = resolve;
  });
  const document = createDocument();
  const lateSentinel = {
    addEventListener() {},
    removeEventListener() {},
    async release() { releases += 1; },
  };
  const wakeLock = {
    request() {
      requests += 1;
      return requests === 1 ? firstRequest : Promise.resolve({ async release() { releases += 1; } });
    },
  };
  const effects = createPlatformEffects({ window: {}, document, navigator: { wakeLock } });

  const pending = effects.setWakeLockActive({ enabled: true, running: true });
  document.visibilityState = 'hidden';
  document.dispatch('visibilitychange');
  resolveFirstRequest(lateSentinel);
  await pending;
  assert.equal(releases, 1);

  document.visibilityState = 'visible';
  await effects.setWakeLockActive({ enabled: true, running: true });
  await effects.setWakeLockActive({ enabled: true, running: true });
  assert.equal(requests, 2);
  assert.equal(releases, 1);
});

test('classifies one coalesced completion signal after missed boundaries', () => {
  const before = { status: 'running', phase: 'work', round: 1 };
  const after = { status: 'complete', phase: 'complete', round: 3 };
  assert.deepEqual(phaseSignalForTransition(before, after), { kind: 'complete' });
});

test('classifies only the resulting phase and ignores pause, resume, and ordinary renders', () => {
  const runningWork = { status: 'running', phase: 'work', round: 1 };
  assert.deepEqual(phaseSignalForTransition(runningWork, { status: 'running', phase: 'rest', round: 1 }), {
    kind: 'phase', phase: 'rest', round: 1,
  });
  assert.deepEqual(phaseSignalForTransition(runningWork, { status: 'running', phase: 'work', round: 2 }), {
    kind: 'phase', phase: 'work', round: 2,
  });
  assert.equal(phaseSignalForTransition(runningWork, { status: 'paused', phase: 'work', round: 1 }), null);
  assert.equal(phaseSignalForTransition({ status: 'paused', phase: 'work', round: 1 }, runningWork), null);
  assert.equal(phaseSignalForTransition(runningWork, { ...runningWork }), null);
});

test('disposes the active wake lock without throwing', async () => {
  let releases = 0;
  const effects = createPlatformEffects({
    window: {},
    document: createDocument(),
    navigator: { wakeLock: { async request() { return { async release() { releases += 1; } }; } } },
  });
  await effects.setWakeLockActive({ enabled: true, running: true });
  assert.deepEqual(await effects.dispose(), { disposed: true });
  assert.equal(releases, 1);
});
