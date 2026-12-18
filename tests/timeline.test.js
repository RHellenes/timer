import assert from 'node:assert/strict';
import { test } from 'node:test';

import { buildSessionPath } from '../dist/src/timeline.js';

const config = {
  name: 'Test timer',
  work: 10,
  rest: 5,
  rounds: 8,
  workLabel: 'Work',
  restLabel: 'Rest',
  theme: 'dark',
};

function runningState(phase, round, overrides = {}) {
  return {
    status: 'running',
    phase,
    round,
    phaseStartedAt: 1_000,
    deadline: 10_000,
    pausedRemainingMs: null,
    config,
    ...overrides,
  };
}

test('projects current work, its rest, and upcoming work rounds', () => {
  assert.deepEqual(buildSessionPath(config, runningState('work', 3)), [
    { phase: 'work', round: 3, durationSeconds: 10, relation: 'current' },
    { phase: 'rest', round: 3, durationSeconds: 5, relation: 'next' },
    { phase: 'work', round: 4, durationSeconds: 10, relation: 'upcoming' },
    { phase: 'work', round: 5, durationSeconds: 10, relation: 'upcoming' },
  ]);
});

test('projects current rest, its next work, and later work rounds', () => {
  assert.deepEqual(buildSessionPath(config, runningState('rest', 3)), [
    { phase: 'rest', round: 3, durationSeconds: 5, relation: 'current' },
    { phase: 'work', round: 4, durationSeconds: 10, relation: 'next' },
    { phase: 'work', round: 5, durationSeconds: 10, relation: 'upcoming' },
    { phase: 'work', round: 6, durationSeconds: 10, relation: 'upcoming' },
  ]);
});

test('omits every rest row when rest duration is zero', () => {
  const zeroRest = { ...config, rest: 0 };

  assert.deepEqual(buildSessionPath(zeroRest, runningState('work', 3)), [
    { phase: 'work', round: 3, durationSeconds: 10, relation: 'current' },
    { phase: 'work', round: 4, durationSeconds: 10, relation: 'next' },
    { phase: 'work', round: 5, durationSeconds: 10, relation: 'upcoming' },
    { phase: 'work', round: 6, durationSeconds: 10, relation: 'upcoming' },
  ]);
});

test('does not invent rows for one-round or near-complete sessions', () => {
  const oneRound = { ...config, rounds: 1 };
  assert.deepEqual(buildSessionPath(oneRound, runningState('work', 1)), [
    { phase: 'work', round: 1, durationSeconds: 10, relation: 'current' },
  ]);

  assert.deepEqual(buildSessionPath(config, runningState('work', 7)), [
    { phase: 'work', round: 7, durationSeconds: 10, relation: 'current' },
    { phase: 'rest', round: 7, durationSeconds: 5, relation: 'next' },
    { phase: 'work', round: 8, durationSeconds: 10, relation: 'upcoming' },
  ]);

  assert.deepEqual(buildSessionPath(config, runningState('rest', 7)), [
    { phase: 'rest', round: 7, durationSeconds: 5, relation: 'current' },
    { phase: 'work', round: 8, durationSeconds: 10, relation: 'next' },
  ]);
});

test('marks the final work row complete without upcoming rows', () => {
  const state = runningState('complete', config.rounds, {
    status: 'complete',
    phaseStartedAt: 50_000,
    deadline: null,
  });

  assert.deepEqual(buildSessionPath(config, state), [
    { phase: 'work', round: 8, durationSeconds: 10, relation: 'complete' },
  ]);
});

test('returns only the render row fields', () => {
  const rows = buildSessionPath(config, runningState('work', 3));

  for (const row of rows) {
    assert.deepEqual(Object.keys(row).sort(), ['durationSeconds', 'phase', 'relation', 'round']);
  }
});
