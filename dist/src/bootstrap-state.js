import {
  DEFAULT_CONFIG,
  normalizeTimerConfig,
  timerConfigFingerprint,
} from './timer-config.js';
import {
  createReadyState,
  reconcileTimer,
} from './timer-engine.js';

function parseStoredJson(raw) {
  if (typeof raw !== 'string') {
    return null;
  }

  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function isValidState(state, config) {
  if (state === null || typeof state !== 'object' || Array.isArray(state)) {
    return false;
  }
  if (state.config === null || typeof state.config !== 'object' || Array.isArray(state.config)) {
    return false;
  }

  const normalizedStateConfig = normalizeTimerConfig(state.config);
  if (normalizedStateConfig.invalidKeys.length > 0 || timerConfigFingerprint(normalizedStateConfig.config) !== timerConfigFingerprint(config)) {
    return false;
  }

  if (!Number.isSafeInteger(state.round) || state.round < 1 || state.round > config.rounds) {
    return false;
  }

  if (state.status === 'ready') {
    return state.phase === 'work'
      && state.round === 1
      && state.phaseStartedAt === null
      && state.deadline === null
      && state.pausedRemainingMs === null;
  }

  if (state.status === 'running') {
    if ((state.phase !== 'work' && state.phase !== 'rest')
      || state.phase === 'rest' && config.rest === 0
      || state.phase === 'rest' && state.round >= config.rounds
      || !isFiniteNumber(state.phaseStartedAt)
      || !isFiniteNumber(state.deadline)
      || state.deadline <= state.phaseStartedAt
      || state.pausedRemainingMs !== null) {
      return false;
    }
    return true;
  }

  if (state.status === 'paused') {
    return (state.phase === 'work' || state.phase === 'rest')
      && !(state.phase === 'rest' && config.rest === 0)
      && !(state.phase === 'rest' && state.round >= config.rounds)
      && isFiniteNumber(state.phaseStartedAt)
      && state.deadline === null
      && isFiniteNumber(state.pausedRemainingMs)
      && state.pausedRemainingMs >= 0
      && state.pausedRemainingMs <= (state.phase === 'rest' ? config.rest : config.work) * 1000;
  }

  return state.status === 'complete'
    && state.phase === 'complete'
    && state.round === config.rounds
    && isFiniteNumber(state.phaseStartedAt)
    && state.deadline === null
    && state.pausedRemainingMs === null;
}

function normalizedStoredConfig(raw) {
  const parsed = parseStoredJson(raw);
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return null;
  }

  const normalized = normalizeTimerConfig(parsed);
  if (normalized.invalidKeys.length > 0) {
    return null;
  }
  return normalized.config;
}

function restoredRuntime(savedConfig, savedState, now) {
  const runtime = parseStoredJson(savedState);
  if (runtime === null || typeof runtime !== 'object' || Array.isArray(runtime)) {
    return null;
  }

  if (runtime.configFingerprint !== timerConfigFingerprint(savedConfig)
    || !isValidState(runtime.state, savedConfig)) {
    return null;
  }

  const state = reconcileTimer({ ...runtime.state, config: { ...savedConfig } }, now);
  return isValidState(state, savedConfig) ? state : null;
}

export function chooseBootstrapState({ parsedSearch, savedConfig, savedState, now = Date.now() }) {
  const query = parsedSearch && typeof parsedSearch === 'object'
    ? parsedSearch
    : { config: DEFAULT_CONFIG, hasRecognizedParams: false, invalidKeys: [] };
  const queryConfig = normalizeTimerConfig(query.config).config;
  const invalidKeys = Array.isArray(query.invalidKeys) ? [...query.invalidKeys] : [];
  const storedConfig = normalizedStoredConfig(savedConfig);
  const storedState = storedConfig === null ? null : restoredRuntime(storedConfig, savedState, now);

  if (query.hasRecognizedParams) {
    if (storedConfig !== null
      && timerConfigFingerprint(storedConfig) === timerConfigFingerprint(queryConfig)
      && storedState !== null) {
      return { config: queryConfig, state: storedState, source: 'storage', invalidKeys };
    }

    return {
      config: queryConfig,
      state: createReadyState(queryConfig),
      source: 'query',
      invalidKeys,
    };
  }

  if (storedConfig !== null && storedState !== null) {
    return { config: storedConfig, state: storedState, source: 'storage', invalidKeys };
  }

  return {
    config: { ...DEFAULT_CONFIG },
    state: createReadyState(DEFAULT_CONFIG),
    source: 'defaults',
    invalidKeys,
  };
}
