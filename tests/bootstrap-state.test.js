import assert from 'node:assert/strict';
import { test } from 'node:test';

import { DEFAULT_CONFIG, parseTimerSearch, timerConfigFingerprint } from '../dist/src/timer-config.js';
import { createReadyState, pauseTimer, reconcileTimer, startTimer } from '../dist/src/timer-engine.js';
import { chooseBootstrapState } from '../dist/src/bootstrap-state.js';

const savedConfig = {
  ...DEFAULT_CONFIG,
  name: 'Saved timer',
  work: 10,
  rest: 5,
  rounds: 3,
};

function runtime(config, state) {
  return JSON.stringify({ configFingerprint: timerConfigFingerprint(config), state });
}

test('restores matching recognized query runtime from storage and reconciles it', () => {
  const parsedSearch = parseTimerSearch('?name=Saved+timer&work=10&rest=5&rounds=3');
  const savedState = startTimer(createReadyState(savedConfig), 1_000);

  const result = chooseBootstrapState({
    parsedSearch,
    savedConfig: JSON.stringify(savedConfig),
    savedState: runtime(savedConfig, savedState),
    now: 11_000,
  });

  assert.equal(result.source, 'storage');
  assert.deepEqual(result.config, savedConfig);
  assert.equal(result.state.phase, 'rest');
  assert.equal(result.state.round, 1);
  assert.deepEqual(result.invalidKeys, []);
});

test('starts ready from a different recognized query and ignores saved runtime', () => {
  const parsedSearch = parseTimerSearch('?work=20&rest=5&rounds=3');
  const savedState = startTimer(createReadyState(savedConfig), 1_000);

  const result = chooseBootstrapState({
    parsedSearch,
    savedConfig: JSON.stringify(savedConfig),
    savedState: runtime(savedConfig, savedState),
    now: 11_000,
  });

  assert.equal(result.source, 'query');
  assert.equal(result.config.work, 20);
  assert.deepEqual(result.state, createReadyState(parsedSearch.config));
});

test('restores valid saved configuration and runtime for an empty query', () => {
  const parsedSearch = parseTimerSearch('?utm_source=test');
  const savedState = startTimer(createReadyState(savedConfig), 1_000);

  const result = chooseBootstrapState({
    parsedSearch,
    savedConfig: JSON.stringify(savedConfig),
    savedState: runtime(savedConfig, savedState),
    now: 11_000,
  });

  assert.equal(result.source, 'storage');
  assert.equal(result.state.phase, 'rest');
  assert.equal(result.state.round, 1);
  assert.deepEqual(result.invalidKeys, []);
});

test('preserves invalid query keys when restoring a matching saved runtime', () => {
  const parsedSearch = parseTimerSearch('?name=Saved+timer&work=10&rest=nope&rounds=3');
  const savedForInvalid = { ...savedConfig, rest: DEFAULT_CONFIG.rest };
  const savedState = startTimer(createReadyState(savedForInvalid), 1_000);

  const result = chooseBootstrapState({
    parsedSearch,
    savedConfig: JSON.stringify(savedForInvalid),
    savedState: runtime(savedForInvalid, savedState),
    now: 1_500,
  });

  assert.equal(result.source, 'storage');
  assert.deepEqual(result.invalidKeys, ['rest']);
  assert.equal(result.config.rest, DEFAULT_CONFIG.rest);
});

test('falls back to defaults for corrupt saved JSON or invalid saved state', () => {
  const parsedSearch = parseTimerSearch('');
  const corrupt = chooseBootstrapState({
    parsedSearch,
    savedConfig: '{not-json',
    savedState: null,
    now: 1_000,
  });
  const invalid = chooseBootstrapState({
    parsedSearch,
    savedConfig: JSON.stringify(savedConfig),
    savedState: JSON.stringify({ configFingerprint: timerConfigFingerprint(savedConfig), state: { status: 'running' } }),
    now: 1_000,
  });

  for (const result of [corrupt, invalid]) {
    assert.equal(result.source, 'defaults');
    assert.deepEqual(result.config, DEFAULT_CONFIG);
    assert.deepEqual(result.state, createReadyState(DEFAULT_CONFIG));
  }
});

test('reconciles a saved running state to completion after enough elapsed time', () => {
  const parsedSearch = parseTimerSearch('');
  const oneRound = { ...savedConfig, rounds: 1, rest: 0 };
  const savedState = startTimer(createReadyState(oneRound), 1_000);

  const result = chooseBootstrapState({
    parsedSearch,
    savedConfig: JSON.stringify(oneRound),
    savedState: runtime(oneRound, savedState),
    now: 11_000,
  });

  assert.equal(result.source, 'storage');
  assert.equal(result.state.status, 'complete');
  assert.equal(result.state.phase, 'complete');
});

test('does not restore runtime whose persisted fingerprint differs from its saved configuration', () => {
  const parsedSearch = parseTimerSearch('');
  const savedState = startTimer(createReadyState(savedConfig), 1_000);

  const result = chooseBootstrapState({
    parsedSearch,
    savedConfig: JSON.stringify(savedConfig),
    savedState: JSON.stringify({ configFingerprint: timerConfigFingerprint({ ...savedConfig, work: 99 }), state: savedState }),
    now: 2_000,
  });

  assert.equal(result.source, 'defaults');
  assert.deepEqual(result.state, createReadyState(DEFAULT_CONFIG));
});

test('rejects a running state whose deadline is equal to its phase start', () => {
  const parsedSearch = parseTimerSearch('');
  const running = startTimer(createReadyState(savedConfig), 1_000);
  const impossible = { ...running, deadline: running.phaseStartedAt };

  const result = chooseBootstrapState({
    parsedSearch,
    savedConfig: JSON.stringify(savedConfig),
    savedState: runtime(savedConfig, impossible),
    now: 2_000,
  });

  assert.equal(result.source, 'defaults');
  assert.deepEqual(result.state, createReadyState(DEFAULT_CONFIG));
});

test('rejects paused state with more remaining time than its phase duration', () => {
  const parsedSearch = parseTimerSearch('');
  const paused = pauseTimer(startTimer(createReadyState(savedConfig), 1_000), 2_000);
  const impossible = { ...paused, pausedRemainingMs: savedConfig.work * 1000 + 1 };

  const result = chooseBootstrapState({
    parsedSearch,
    savedConfig: JSON.stringify(savedConfig),
    savedState: runtime(savedConfig, impossible),
    now: 2_000,
  });

  assert.equal(result.source, 'defaults');
  assert.deepEqual(result.state, createReadyState(DEFAULT_CONFIG));
});

for (const status of ['running', 'paused']) {
  test(`rejects an impossible ${status} final-round rest state`, () => {
    const base = startTimer(createReadyState(savedConfig), 1_000);
    const impossible = {
      ...base,
      status,
      phase: 'rest',
      round: savedConfig.rounds,
      phaseStartedAt: 2_000,
      deadline: status === 'running' ? 7_000 : null,
      pausedRemainingMs: status === 'paused' ? 5_000 : null,
    };

    const result = chooseBootstrapState({
      parsedSearch: parseTimerSearch(''),
      savedConfig: JSON.stringify(savedConfig),
      savedState: runtime(savedConfig, impossible),
      now: 2_500,
    });

    assert.equal(result.source, 'defaults');
    assert.deepEqual(result.state, createReadyState(DEFAULT_CONFIG));
  });
}
