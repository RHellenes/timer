import { normalizeTimerConfig } from './timer-config.js';

function normalizedConfig(config) {
  return normalizeTimerConfig(config).config;
}

function copyConfig(config) {
  return { ...config };
}

function copyState(state, changes = {}) {
  return {
    ...state,
    ...changes,
    config: copyConfig(state.config),
  };
}

function durationMilliseconds(config, phase) {
  return (phase === 'work' ? config.work : config.rest) * 1000;
}

function runningPhase(config, phase, round, phaseStartedAt) {
  return {
    status: 'running',
    phase,
    round,
    phaseStartedAt,
    deadline: phaseStartedAt + durationMilliseconds(config, phase),
    pausedRemainingMs: null,
    config: copyConfig(config),
  };
}

function completedState(config, completedAt) {
  return {
    status: 'complete',
    phase: 'complete',
    round: config.rounds,
    phaseStartedAt: completedAt,
    deadline: null,
    pausedRemainingMs: null,
    config: copyConfig(config),
  };
}

function advanceAtBoundary(state, boundary) {
  const { config } = state;

  if (state.phase === 'work') {
    if (state.round >= config.rounds) {
      return completedState(config, boundary);
    }
    if (config.rest > 0) {
      return runningPhase(config, 'rest', state.round, boundary);
    }
    return runningPhase(config, 'work', state.round + 1, boundary);
  }

  return runningPhase(config, 'work', state.round + 1, boundary);
}

export function createReadyState(config) {
  const normalized = normalizedConfig(config);
  return {
    status: 'ready',
    phase: 'work',
    round: 1,
    phaseStartedAt: null,
    deadline: null,
    pausedRemainingMs: null,
    config: copyConfig(normalized),
  };
}

export function startTimer(state, now) {
  if (state.status !== 'ready') {
    return copyState(state);
  }
  return runningPhase(state.config, 'work', 1, now);
}

export function pauseTimer(state, now) {
  if (state.status !== 'running') {
    return copyState(state);
  }

  const current = reconcileTimer(state, now);
  if (current.status !== 'running') {
    return current;
  }

  return copyState(current, {
    status: 'paused',
    deadline: null,
    pausedRemainingMs: Math.max(0, current.deadline - now),
  });
}

export function resumeTimer(state, now) {
  if (state.status !== 'paused') {
    return copyState(state);
  }

  return copyState(state, {
    status: 'running',
    deadline: now + state.pausedRemainingMs,
    pausedRemainingMs: null,
  });
}

export function skipTimer(state, now) {
  if (state.status === 'running') {
    const current = reconcileTimer(state, now);
    if (current.status !== 'running') {
      return current;
    }
    return advanceAtBoundary(current, now);
  }
  if (state.status === 'paused') {
    return advanceAtBoundary(state, now);
  }
  return copyState(state);
}

export function resetTimer(state) {
  return createReadyState(state.config);
}

export function restartTimer(state, now) {
  return startTimer(createReadyState(state.config), now);
}

export function reconcileTimer(state, now) {
  if (state.status !== 'running') {
    return copyState(state);
  }

  let current = copyState(state);
  while (current.status === 'running' && now >= current.deadline) {
    current = advanceAtBoundary(current, current.deadline);
  }
  return current;
}

export function remainingMilliseconds(state, now) {
  if (state.status === 'running') {
    return Math.max(0, state.deadline - now);
  }
  if (state.status === 'paused') {
    return Math.max(0, state.pausedRemainingMs);
  }
  if (state.status === 'ready') {
    return state.config.work * 1000;
  }
  return 0;
}
