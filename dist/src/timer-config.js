const NUMERIC_RULES = Object.freeze({
  work: Object.freeze({ min: 1, max: 86400 }),
  rest: Object.freeze({ min: 0, max: 86400 }),
  rounds: Object.freeze({ min: 1, max: 99 }),
});

const TEXT_RULES = Object.freeze({
  name: Object.freeze({ max: 60 }),
  workLabel: Object.freeze({ max: 24 }),
  restLabel: Object.freeze({ max: 24 }),
});

const THEMES = Object.freeze(['system', 'light', 'dark']);
const RECOGNIZED_KEYS = Object.freeze([
  'name',
  'work',
  'rest',
  'rounds',
  'workLabel',
  'restLabel',
  'theme',
]);

export const DEFAULT_CONFIG = Object.freeze({
  name: 'Timer',
  work: 45,
  rest: 15,
  rounds: 8,
  workLabel: 'Work',
  restLabel: 'Rest',
  theme: 'system',
});

function hasOwn(object, key) {
  return Object.prototype.hasOwnProperty.call(object, key);
}

function normalizeInteger(value, rule) {
  let number;
  if (typeof value === 'number') {
    number = value;
  } else if (typeof value === 'string' && /^[0-9]+$/.test(value)) {
    number = Number(value);
  } else {
    return null;
  }

  if (!Number.isSafeInteger(number) || number < rule.min || number > rule.max) {
    return null;
  }
  return number;
}

function normalizeText(value, rule) {
  if (typeof value !== 'string') {
    return null;
  }
  const text = value.trim();
  if (text.length === 0 || Array.from(text).length > rule.max) {
    return null;
  }
  return text;
}

export function normalizeTimerConfig(candidate = {}) {
  const source = candidate !== null && typeof candidate === 'object' ? candidate : {};
  const config = { ...DEFAULT_CONFIG };
  const invalidKeys = [];

  for (const key of ['work', 'rest', 'rounds']) {
    if (!hasOwn(source, key)) {
      continue;
    }
    const value = normalizeInteger(source[key], NUMERIC_RULES[key]);
    if (value === null) {
      invalidKeys.push(key);
    } else {
      config[key] = value;
    }
  }

  for (const key of ['name', 'workLabel', 'restLabel']) {
    if (!hasOwn(source, key)) {
      continue;
    }
    const value = normalizeText(source[key], TEXT_RULES[key]);
    if (value === null) {
      invalidKeys.push(key);
    } else {
      config[key] = value;
    }
  }

  if (hasOwn(source, 'theme')) {
    const theme = typeof source.theme === 'string' ? source.theme.trim() : null;
    if (theme === null || !THEMES.includes(theme)) {
      invalidKeys.push('theme');
    } else {
      config.theme = theme;
    }
  }

  invalidKeys.sort((left, right) => RECOGNIZED_KEYS.indexOf(left) - RECOGNIZED_KEYS.indexOf(right));
  return { config, invalidKeys };
}

export function parseTimerSearch(search = '') {
  const params = new URLSearchParams(typeof search === 'string' ? search : '');
  const candidate = {};
  let hasRecognizedParams = false;

  for (const key of RECOGNIZED_KEYS) {
    if (params.has(key)) {
      hasRecognizedParams = true;
      candidate[key] = params.get(key);
    }
  }

  const { config, invalidKeys } = normalizeTimerConfig(candidate);
  return { config, hasRecognizedParams, invalidKeys };
}

export function serializeTimerConfig(config) {
  const { config: normalized } = normalizeTimerConfig(config);
  const params = new URLSearchParams();

  if (normalized.name !== DEFAULT_CONFIG.name) {
    params.set('name', normalized.name);
  }
  params.set('work', String(normalized.work));
  params.set('rest', String(normalized.rest));
  params.set('rounds', String(normalized.rounds));
  if (normalized.workLabel !== DEFAULT_CONFIG.workLabel) {
    params.set('workLabel', normalized.workLabel);
  }
  if (normalized.restLabel !== DEFAULT_CONFIG.restLabel) {
    params.set('restLabel', normalized.restLabel);
  }
  if (normalized.theme !== DEFAULT_CONFIG.theme) {
    params.set('theme', normalized.theme);
  }

  return `?${params.toString()}`;
}

export function timerConfigFingerprint(config) {
  return serializeTimerConfig(config);
}

export function plannedDurationSeconds(config) {
  const { config: normalized } = normalizeTimerConfig(config);
  return normalized.rounds * normalized.work + (normalized.rounds - 1) * normalized.rest;
}
