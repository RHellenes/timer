import {
  DEFAULT_CONFIG,
  normalizeTimerConfig,
  parseTimerSearch,
  serializeTimerConfig,
  timerConfigFingerprint,
} from './timer-config.js';
import {
  pauseTimer,
  reconcileTimer,
  resetTimer,
  restartTimer,
  resumeTimer,
  skipTimer,
  startTimer,
  remainingMilliseconds,
  createReadyState,
} from './timer-engine.js';
import { buildSessionPath } from './timeline.js';
import { chooseBootstrapState } from './bootstrap-state.js';
import {
  createPlatformEffects,
  DEFAULT_EFFECT_PREFERENCES,
  phaseSignalForTransition,
} from './platform-effects.js';

export function chooseSettingsState({ currentState, currentConfig, nextConfig }) {
  return timerConfigFingerprint(currentConfig) === timerConfigFingerprint(nextConfig)
    ? currentState
    : createReadyState(nextConfig);
}

export function detectPlatformCapabilities({ windowValue = {}, navigatorValue = {} } = {}) {
  const AudioContext = windowValue.AudioContext ?? windowValue.webkitAudioContext;
  return Object.freeze({
    sound: typeof AudioContext === 'function',
    vibration: typeof navigatorValue.vibrate === 'function',
    notifications: Boolean(
      windowValue.Notification
      && typeof windowValue.Notification.requestPermission === 'function'
      && navigatorValue.serviceWorker,
    ),
    wakeLock: typeof navigatorValue.wakeLock?.request === 'function',
  });
}

export function phaseAnnouncementKey(state) {
  if (state?.status === 'complete' || state?.phase === 'complete') {
    return 'complete';
  }
  return `${state?.phase}:${state?.round}`;
}

export function resolveThemeColor(theme, systemPrefersDark = false) {
  return theme === 'dark' || (theme === 'system' && systemPrefersDark)
    ? '#111111'
    : '#f3f3f1';
}

export function sessionPathRenderKey(config, state) {
  const position = state?.status === 'complete' || state?.phase === 'complete'
    ? 'complete'
    : `${state?.phase}:${state?.round}`;
  return `${timerConfigFingerprint(config)}|${position}`;
}

export async function registerServiceWorker(navigatorValue = globalThis.navigator) {
  try {
    const register = navigatorValue?.serviceWorker?.register;
    if (typeof register !== 'function') {
      return { available: false };
    }
    const registration = await register.call(navigatorValue.serviceWorker, '/service-worker.js');
    return { available: true, registration };
  } catch (error) {
    return {
      available: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

const STORAGE_KEYS = Object.freeze({
  config: 'interval-timer:v1:config',
  runtime: 'interval-timer:v1:runtime',
  preferences: 'interval-timer:v1:preferences',
});

function storageRead(storage, key) {
  try {
    return storage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function storageWrite(storage, key, value) {
  try {
    storage?.setItem(key, value);
  } catch {
    // Storage can be unavailable in private browsing. The timer remains usable.
  }
}

function readPreferences(storage) {
  const raw = storageRead(storage, STORAGE_KEYS.preferences);
  if (raw === null) {
    return { ...DEFAULT_EFFECT_PREFERENCES };
  }

  try {
    const parsed = JSON.parse(raw);
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ...DEFAULT_EFFECT_PREFERENCES };
    }
    return Object.fromEntries(
      Object.keys(DEFAULT_EFFECT_PREFERENCES).map((key) => [
        key,
        typeof parsed[key] === 'boolean' ? parsed[key] : DEFAULT_EFFECT_PREFERENCES[key],
      ]),
    );
  } catch {
    return { ...DEFAULT_EFFECT_PREFERENCES };
  }
}

function writePreferences(storage, preferences) {
  storageWrite(storage, STORAGE_KEYS.preferences, JSON.stringify(preferences));
}

function formatCountdown(milliseconds) {
  const totalSeconds = Math.max(0, Math.ceil(milliseconds / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) {
    return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  }
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

function phaseLabel(config, state) {
  if (state.status === 'complete' || state.phase === 'complete') {
    return 'Complete';
  }
  return state.phase === 'rest' ? config.restLabel : config.workLabel;
}

function phaseDurationMilliseconds(config, state) {
  if (state.phase === 'rest') {
    return config.rest * 1000;
  }
  return config.work * 1000;
}

function phaseRelationLabel(relation) {
  return relation === 'complete' ? 'Done' : relation;
}

function boot() {
  let storage = null;
  try {
    storage = window.localStorage;
  } catch {
    // Some privacy modes deny local storage. The in-memory session still works.
  }
  const parsedSearch = parseTimerSearch(window.location.search);
  let preferences = readPreferences(storage);
  let bootstrap = chooseBootstrapState({
    parsedSearch,
    savedConfig: storageRead(storage, STORAGE_KEYS.config),
    savedState: storageRead(storage, STORAGE_KEYS.runtime),
    now: Date.now(),
  });
  let config = { ...bootstrap.config };
  let state = bootstrap.state;
  let lastRenderedPhase = phaseAnnouncementKey(state);
  let lastRenderedState = state;
  let lastSessionPathKey = null;
  const capabilities = detectPlatformCapabilities({ windowValue: window, navigatorValue: window.navigator });
  const systemColourScheme = typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-color-scheme: dark)')
    : null;
  const platformEffects = createPlatformEffects({
    window,
    document,
    navigator: window.navigator,
    serviceWorkerReady: window.navigator?.serviceWorker?.ready,
  });

  const root = document.documentElement;
  const timerName = document.querySelector('#timer-name');
  const phaseLabelElement = document.querySelector('#phase-label');
  const countdownElement = document.querySelector('#countdown');
  const progressElement = document.querySelector('#phase-progress');
  const roundMeta = document.querySelector('#round-meta');
  const workMeta = document.querySelector('#work-meta');
  const restMeta = document.querySelector('#rest-meta');
  const pathSummary = document.querySelector('#path-summary');
  const sessionPath = document.querySelector('#session-path');
  const phaseAnnouncement = document.querySelector('#phase-announcement');
  const invalidNotice = document.querySelector('#invalid-link-notice');
  const offlineNotice = document.querySelector('#offline-notice');
  const primaryAction = document.querySelector('#primary-action');
  const skipAction = document.querySelector('#skip-action');
  const resetAction = document.querySelector('#reset-action');
  const settingsDialog = document.querySelector('#settings-dialog');
  const settingsButton = document.querySelector('#settings-button');
  const closeSettings = document.querySelector('#close-settings');
  const cancelSettings = document.querySelector('#cancel-settings');
  const settingsForm = document.querySelector('#settings-form');
  const settingsError = document.querySelector('#settings-error');
  const field = (id) => document.querySelector(id);

  for (const [capability, supported] of Object.entries(capabilities)) {
    const control = field(`#setting-${capability === 'wakeLock' ? 'wake-lock' : capability}`);
    const row = document.querySelector(`[data-capability="${capability}"]`);
    if (control) {
      control.disabled = !supported;
      control.setAttribute('aria-disabled', String(!supported));
    }
    if (row && !supported) {
      row.classList.add('unsupported');
      row.title = 'Not supported by this browser';
    }
  }

  function persist() {
    storageWrite(storage, STORAGE_KEYS.config, JSON.stringify(config));
    storageWrite(storage, STORAGE_KEYS.runtime, JSON.stringify({
      configFingerprint: timerConfigFingerprint(config),
      state,
    }));
    writePreferences(storage, preferences);
  }

  function setTheme(theme) {
    root.dataset.theme = theme;
    const themeColor = document.querySelector('meta[name="theme-color"]');
    if (themeColor) {
      themeColor.content = resolveThemeColor(theme, systemColourScheme?.matches === true);
    }
  }

  function setNotice(element, message) {
    element.textContent = message;
    element.hidden = !message;
  }

  function updateOfflineNotice() {
    setNotice(offlineNotice, navigator.onLine === false ? 'You are offline. The timer remains available on this device.' : '');
  }

  function reconcile(now = Date.now()) {
    if (state.status !== 'running') {
      return;
    }
    const nextState = reconcileTimer(state, now);
    if (JSON.stringify(nextState) !== JSON.stringify(state)) {
      state = nextState;
      persist();
    }
  }

  function renderPath() {
    const renderKey = sessionPathRenderKey(config, state);
    if (renderKey === lastSessionPathKey) {
      return;
    }
    lastSessionPathKey = renderKey;
    sessionPath.replaceChildren();
    for (const row of buildSessionPath(config, state, 2)) {
      const item = document.createElement('li');
      item.className = `path-row ${row.relation}`;
      const marker = document.createElement('span');
      marker.className = 'path-marker';
      marker.setAttribute('aria-hidden', 'true');
      const copy = document.createElement('div');
      copy.className = 'path-copy';
      const round = document.createElement('p');
      round.className = 'path-round';
      round.textContent = `Round ${row.round}`;
      const duration = document.createElement('p');
      duration.className = 'path-duration';
      duration.textContent = `${row.phase === 'rest' ? config.restLabel : config.workLabel} ${row.durationSeconds} s`;
      copy.append(round, duration);
      const relation = document.createElement('span');
      relation.className = 'path-relation';
      relation.textContent = row.relation === 'current' ? 'Now' : phaseRelationLabel(row.relation);
      item.append(marker, copy, relation);
      sessionPath.append(item);
    }
  }

  function render(now = Date.now()) {
    reconcile(now);
    setTheme(config.theme);
    const remaining = remainingMilliseconds(state, now);
    const duration = phaseDurationMilliseconds(config, state);
    const progress = state.status === 'complete' ? duration : Math.min(duration, Math.max(0, duration - remaining));
    const label = phaseLabel(config, state);
    const statusKey = phaseAnnouncementKey(state);

    timerName.textContent = config.name;
    phaseLabelElement.textContent = label.toUpperCase();
    countdownElement.textContent = formatCountdown(remaining);
    countdownElement.setAttribute('aria-label', `${formatCountdown(remaining)} remaining`);
    progressElement.max = Math.max(1, duration);
    progressElement.value = progress;
    progressElement.setAttribute('aria-valuetext', `${Math.round((progress / Math.max(1, duration)) * 100)} percent complete`);
    roundMeta.textContent = `Round ${state.round} / ${config.rounds}`;
    workMeta.textContent = `${config.workLabel} ${config.work} s`;
    restMeta.textContent = `${config.restLabel} ${config.rest} s`;
    pathSummary.textContent = state.status === 'complete' ? 'Session complete' : `${label} interval`;

    if (state.status === 'ready') {
      primaryAction.textContent = 'Start';
    } else if (state.status === 'running') {
      primaryAction.textContent = 'Pause';
    } else if (state.status === 'paused') {
      primaryAction.textContent = 'Resume';
    } else {
      primaryAction.textContent = 'Restart';
    }
    primaryAction.setAttribute('aria-label', primaryAction.textContent);
    skipAction.disabled = state.status === 'ready' || state.status === 'complete';
    resetAction.disabled = state.status === 'ready';
    renderPath();

    if (lastRenderedPhase !== null && lastRenderedPhase !== statusKey) {
      phaseAnnouncement.textContent = state.status === 'complete'
        ? 'Timer complete.'
        : `${label}, round ${state.round}.`;
    }
    lastRenderedPhase = statusKey;
    const phaseSignal = phaseSignalForTransition(lastRenderedState, state);
    if (phaseSignal) {
      const phase = phaseSignal.kind === 'complete' ? 'complete' : phaseSignal.phase;
      void platformEffects.signalPhase({ phase, preferences });
      if (preferences.notifications) {
        void platformEffects.showPhaseNotification({
          phase,
          round: state.round,
          label: phase === 'complete' ? 'Complete' : phase === 'rest' ? config.restLabel : config.workLabel,
        });
      }
    }
    lastRenderedState = state;
    void platformEffects.setWakeLockActive({
      enabled: preferences.wakeLock,
      running: state.status === 'running',
    });
    document.title = `${config.name} | Interval timer`;
  }

  function populateSettings() {
    field('#setting-name').value = config.name;
    field('#setting-work').value = config.work;
    field('#setting-rest').value = config.rest;
    field('#setting-rounds').value = config.rounds;
    field('#setting-work-label').value = config.workLabel;
    field('#setting-rest-label').value = config.restLabel;
    field('#setting-theme').value = config.theme;
    field('#setting-sound').checked = capabilities.sound && preferences.sound;
    field('#setting-vibration').checked = capabilities.vibration && preferences.vibration;
    field('#setting-notifications').checked = capabilities.notifications && preferences.notifications;
    field('#setting-wake-lock').checked = capabilities.wakeLock && preferences.wakeLock;
    settingsError.hidden = true;
    settingsError.textContent = '';
  }

  async function saveSettings() {
    const formData = new FormData(settingsForm);
    const candidate = {
      name: formData.get('name'),
      work: formData.get('work'),
      rest: formData.get('rest'),
      rounds: formData.get('rounds'),
      workLabel: formData.get('workLabel'),
      restLabel: formData.get('restLabel'),
      theme: formData.get('theme'),
    };
    const normalized = normalizeTimerConfig(candidate);
    if (normalized.invalidKeys.length > 0) {
      settingsError.textContent = `Check these fields: ${normalized.invalidKeys.join(', ')}.`;
      settingsError.hidden = false;
      return false;
    }

    const nextPreferences = {
      sound: field('#setting-sound').checked,
      vibration: field('#setting-vibration').checked,
      notifications: field('#setting-notifications').checked,
      wakeLock: field('#setting-wake-lock').checked,
    };
    if (nextPreferences.notifications) {
      const permission = await platformEffects.requestNotificationPermission();
      if (!permission.granted) {
        field('#setting-notifications').checked = false;
        preferences = { ...preferences, notifications: false };
        writePreferences(storage, preferences);
        settingsError.textContent = permission.available === false
          ? 'Notifications are unavailable on this device.'
          : 'Notification permission was not granted. Notifications remain off.';
        settingsError.hidden = false;
        return false;
      }
    }
    preferences = nextPreferences;
    const previousConfig = config;
    config = normalized.config;
    state = chooseSettingsState({
      currentState: state,
      currentConfig: previousConfig,
      nextConfig: config,
    });
    const url = new URL(window.location.href);
    url.search = serializeTimerConfig(config);
    window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
    persist();
    setNotice(invalidNotice, '');
    settingsDialog.close();
    render();
    return true;
  }

  primaryAction.addEventListener('click', () => {
    const now = Date.now();
    if (state.status === 'ready' || state.status === 'paused' || state.status === 'complete') {
      void platformEffects.unlockAudio();
    }
    if (state.status === 'ready') {
      state = startTimer(state, now);
    } else if (state.status === 'running') {
      state = pauseTimer(state, now);
    } else if (state.status === 'paused') {
      state = resumeTimer(state, now);
    } else {
      state = restartTimer(state, now);
    }
    persist();
    render(now);
  });

  skipAction.addEventListener('click', () => {
    state = skipTimer(state, Date.now());
    persist();
    render();
  });

  resetAction.addEventListener('click', () => {
    state = resetTimer(state);
    persist();
    render();
  });

  settingsButton.addEventListener('click', () => {
    populateSettings();
    settingsDialog.showModal();
  });
  closeSettings.addEventListener('click', () => settingsDialog.close());
  cancelSettings.addEventListener('click', () => settingsDialog.close());
  settingsForm.addEventListener('submit', (event) => {
    event.preventDefault();
    void saveSettings();
  });

  window.addEventListener('online', updateOfflineNotice);
  window.addEventListener('offline', updateOfflineNotice);
  window.addEventListener('pageshow', () => render());
  const handleSystemColourChange = () => {
    if (config.theme === 'system') setTheme('system');
  };
  if (typeof systemColourScheme?.addEventListener === 'function') {
    systemColourScheme.addEventListener('change', handleSystemColourChange);
  } else if (typeof systemColourScheme?.addListener === 'function') {
    systemColourScheme.addListener(handleSystemColourChange);
  }
  document.addEventListener('visibilitychange', () => render());
  window.addEventListener('storage', (event) => {
    if (![STORAGE_KEYS.config, STORAGE_KEYS.runtime, STORAGE_KEYS.preferences].includes(event.key)) {
      return;
    }
    bootstrap = chooseBootstrapState({
      parsedSearch: parseTimerSearch(window.location.search),
      savedConfig: storageRead(storage, STORAGE_KEYS.config),
      savedState: storageRead(storage, STORAGE_KEYS.runtime),
      now: Date.now(),
    });
    config = { ...bootstrap.config };
    state = bootstrap.state;
    preferences = readPreferences(storage);
    render();
  });

  setNotice(invalidNotice, parsedSearch.invalidKeys.length > 0
    ? `Some link values were invalid and were reset: ${parsedSearch.invalidKeys.join(', ')}.`
    : '');
  updateOfflineNotice();
  persist();
  render();
  window.setInterval(() => render(), 250);
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  boot();
  void registerServiceWorker(window.navigator);
}
