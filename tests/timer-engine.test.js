import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  createReadyState,
  pauseTimer,
  reconcileTimer,
  remainingMilliseconds,
  resetTimer,
  restartTimer,
  resumeTimer,
  skipTimer,
  startTimer,
} from '../dist/src/timer-engine.js';

const config = {
  name: 'Test timer',
  work: 10,
  rest: 5,
  rounds: 3,
  workLabel: 'Work',
  restLabel: 'Rest',
  theme: 'dark',
};

test('creates a ready state with the normalized configuration', () => {
  const state = createReadyState({ ...config, work: '10' });

  assert.deepEqual(state, {
    status: 'ready',
    phase: 'work',
    round: 1,
    phaseStartedAt: null,
    deadline: null,
    pausedRemainingMs: null,
    config,
  });
  assert.equal(remainingMilliseconds(state, 1000), 10_000);
});

test('starts ready work round 1 with a timestamp deadline', () => {
  const started = startTimer(createReadyState(config), 1_000);

  assert.equal(started.status, 'running');
  assert.equal(started.phase, 'work');
  assert.equal(started.round, 1);
  assert.equal(started.phaseStartedAt, 1_000);
  assert.equal(started.deadline, 11_000);
  assert.equal(started.pausedRemainingMs, null);
  assert.equal(remainingMilliseconds(started, 4_000), 7_000);
});

test('reconciles work round 1 into rest round 1 at its prior deadline', () => {
  const started = startTimer(createReadyState(config), 1_000);
  const reconciled = reconcileTimer(started, 11_000);

  assert.equal(reconciled.status, 'running');
  assert.equal(reconciled.phase, 'rest');
  assert.equal(reconciled.round, 1);
  assert.equal(reconciled.phaseStartedAt, 11_000);
  assert.equal(reconciled.deadline, 16_000);
});

test('reconciles rest round 1 into work round 2 at its prior deadline', () => {
  const started = startTimer(createReadyState(config), 1_000);
  const reconciled = reconcileTimer(started, 16_000);

  assert.equal(reconciled.phase, 'work');
  assert.equal(reconciled.round, 2);
  assert.equal(reconciled.phaseStartedAt, 16_000);
  assert.equal(reconciled.deadline, 26_000);
});

test('completes at the end of final work without creating a final rest', () => {
  const oneRound = createReadyState({ ...config, rounds: 1 });
  const completed = reconcileTimer(startTimer(oneRound, 1_000), 11_000);

  assert.deepEqual(completed, {
    status: 'complete',
    phase: 'complete',
    round: 1,
    phaseStartedAt: 11_000,
    deadline: null,
    pausedRemainingMs: null,
    config: { ...config, rounds: 1 },
  });
  assert.equal(remainingMilliseconds(completed, 12_000), 0);
});

test('moves directly between work rounds when rest is zero', () => {
  const zeroRest = createReadyState({ ...config, rest: 0 });
  const nextWork = reconcileTimer(startTimer(zeroRest, 1_000), 11_000);

  assert.equal(nextWork.status, 'running');
  assert.equal(nextWork.phase, 'work');
  assert.equal(nextWork.round, 2);
  assert.equal(nextWork.phaseStartedAt, 11_000);
  assert.equal(nextWork.deadline, 21_000);
});

test('completes a one-round timer after its first work phase', () => {
  const oneRound = createReadyState({ ...config, rounds: 1, rest: 0 });
  const completed = reconcileTimer(startTimer(oneRound, 1_000), 11_000);

  assert.equal(completed.status, 'complete');
  assert.equal(completed.phase, 'complete');
  assert.equal(completed.round, 1);
});

test('pause preserves exact remaining milliseconds', () => {
  const started = startTimer(createReadyState(config), 1_000);
  const paused = pauseTimer(started, 4_321);

  assert.equal(paused.status, 'paused');
  assert.equal(paused.phase, 'work');
  assert.equal(paused.round, 1);
  assert.equal(paused.phaseStartedAt, 1_000);
  assert.equal(paused.deadline, null);
  assert.equal(paused.pausedRemainingMs, 6_679);
  assert.equal(remainingMilliseconds(paused, 99_999), 6_679);
});

test('resume creates a new deadline from the pause instant', () => {
  const started = startTimer(createReadyState(config), 1_000);
  const paused = pauseTimer(started, 4_321);
  const resumed = resumeTimer(paused, 100_000);

  assert.equal(resumed.status, 'running');
  assert.equal(resumed.phase, 'work');
  assert.equal(resumed.round, 1);
  assert.equal(resumed.phaseStartedAt, 1_000);
  assert.equal(resumed.deadline, 106_679);
  assert.equal(resumed.pausedRemainingMs, null);
});

test('skip from work enters rest, skip from rest enters the next work, and final work completes', () => {
  const started = startTimer(createReadyState(config), 1_000);
  const rest = skipTimer(started, 2_000);
  const nextWork = skipTimer(rest, 3_000);
  const finalWork = { ...nextWork, round: config.rounds };
  const completed = skipTimer(finalWork, 4_000);

  assert.deepEqual(
    { status: rest.status, phase: rest.phase, round: rest.round, phaseStartedAt: rest.phaseStartedAt, deadline: rest.deadline },
    { status: 'running', phase: 'rest', round: 1, phaseStartedAt: 2_000, deadline: 7_000 },
  );
  assert.deepEqual(
    { status: nextWork.status, phase: nextWork.phase, round: nextWork.round, phaseStartedAt: nextWork.phaseStartedAt, deadline: nextWork.deadline },
    { status: 'running', phase: 'work', round: 2, phaseStartedAt: 3_000, deadline: 13_000 },
  );
  assert.equal(completed.status, 'complete');
  assert.equal(completed.phase, 'complete');
});

test('skip from work with zero rest enters the next work directly', () => {
  const zeroRest = createReadyState({ ...config, rest: 0 });
  const nextWork = skipTimer(startTimer(zeroRest, 1_000), 2_000);

  assert.equal(nextWork.phase, 'work');
  assert.equal(nextWork.round, 2);
  assert.equal(nextWork.phaseStartedAt, 2_000);
  assert.equal(nextWork.deadline, 12_000);
});

test('reset preserves configuration and returns to ready', () => {
  const started = startTimer(createReadyState(config), 1_000);
  const reset = resetTimer(started);

  assert.deepEqual(reset, createReadyState(config));
  assert.notEqual(reset.config, started.config);
});

test('restart from complete starts work round 1 with a fresh deadline', () => {
  const completed = reconcileTimer(startTimer(createReadyState({ ...config, rounds: 1 }), 1_000), 11_000);
  const restarted = restartTimer(completed, 50_000);

  assert.equal(restarted.status, 'running');
  assert.equal(restarted.phase, 'work');
  assert.equal(restarted.round, 1);
  assert.equal(restarted.phaseStartedAt, 50_000);
  assert.equal(restarted.deadline, 60_000);
  assert.equal(restarted.pausedRemainingMs, null);
});

test('reconciles every elapsed boundary from the prior deadline after suspension', () => {
  const started = startTimer(createReadyState(config), 1_000);
  const afterSuspension = reconcileTimer(started, 27_000);

  assert.equal(afterSuspension.status, 'running');
  assert.equal(afterSuspension.phase, 'rest');
  assert.equal(afterSuspension.round, 2);
  assert.equal(afterSuspension.phaseStartedAt, 26_000);
  assert.equal(afterSuspension.deadline, 31_000);
});

test('reconciliation of a complete state is idempotent', () => {
  const completed = reconcileTimer(startTimer(createReadyState({ ...config, rounds: 1 }), 1_000), 11_000);

  assert.deepEqual(reconcileTimer(completed, 99_999), completed);
  assert.deepEqual(reconcileTimer(completed, 11_000), completed);
});
