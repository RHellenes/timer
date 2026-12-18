import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

import {
  DEFAULT_CONFIG,
  normalizeTimerConfig,
  parseTimerSearch,
  plannedDurationSeconds,
  serializeTimerConfig,
  timerConfigFingerprint,
} from '../dist/src/timer-config.js';

const schemaPath = new URL('../docs/timer-link.schema.json', import.meta.url);
const documentPath = new URL('../docs/AI-TIMER-LINKS.md', import.meta.url);

test('exports the exact default timer configuration', () => {
  assert.deepEqual(DEFAULT_CONFIG, {
    name: 'Timer',
    work: 45,
    rest: 15,
    rounds: 8,
    workLabel: 'Work',
    restLabel: 'Rest',
    theme: 'system',
  });
});

test('distinguishes empty, unknown, and recognized query strings', () => {
  assert.equal(parseTimerSearch('').hasRecognizedParams, false);
  assert.equal(parseTimerSearch('?utm_source=test').hasRecognizedParams, false);
  assert.deepEqual(parseTimerSearch('?work=30&rest=0&rounds=10').config, {
    ...DEFAULT_CONFIG,
    work: 30,
    rest: 0,
    rounds: 10,
  });
  assert.equal(parseTimerSearch('?work=30&rest=0&rounds=10').hasRecognizedParams, true);
});

test('falls back independently for invalid recognized values', () => {
  const parsed = parseTimerSearch('?work=nope&rounds=100');

  assert.deepEqual(parsed.invalidKeys, ['work', 'rounds']);
  assert.equal(parsed.config.work, DEFAULT_CONFIG.work);
  assert.equal(parsed.config.rounds, DEFAULT_CONFIG.rounds);
});

test('normalizes Unicode text by trimming and counts Unicode code points', () => {
  const normalized = normalizeTimerConfig({
    name: '  Morgen 🏃  ',
    workLabel: '\u2003 Strekk \u2003',
    restLabel: ' Bytte ',
  });

  assert.deepEqual(normalized.invalidKeys, []);
  assert.equal(normalized.config.name, 'Morgen 🏃');
  assert.equal(normalized.config.workLabel, 'Strekk');
  assert.equal(normalized.config.restLabel, 'Bytte');
  assert.equal(normalizeTimerConfig({ name: '😀'.repeat(60) }).config.name, '😀'.repeat(60));
  assert.deepEqual(normalizeTimerConfig({ name: '😀'.repeat(61) }).invalidKeys, ['name']);
});

test('accepts numeric bounds and rejects values outside them', () => {
  assert.equal(normalizeTimerConfig({ work: 1, rest: 0, rounds: 1 }).config.work, 1);
  assert.equal(normalizeTimerConfig({ work: 86400, rest: 86400, rounds: 99 }).config.work, 86400);
  assert.equal(normalizeTimerConfig({ work: 86400, rest: 86400, rounds: 99 }).config.rest, 86400);
  assert.equal(normalizeTimerConfig({ work: 86400, rest: 86400, rounds: 99 }).config.rounds, 99);

  const invalid = normalizeTimerConfig({ work: 0, rest: -1, rounds: 100 });
  assert.deepEqual(invalid.invalidKeys, ['work', 'rest', 'rounds']);
  assert.equal(invalid.config.work, DEFAULT_CONFIG.work);
  assert.equal(invalid.config.rest, DEFAULT_CONFIG.rest);
  assert.equal(invalid.config.rounds, DEFAULT_CONFIG.rounds);
});

test('rejects non-integer numeric values and invalid enum values', () => {
  const normalized = normalizeTimerConfig({ work: 1.5, rest: '2.0', rounds: '8x', theme: 'blue' });

  assert.deepEqual(normalized.invalidKeys, ['work', 'rest', 'rounds', 'theme']);
  assert.equal(normalized.config.work, DEFAULT_CONFIG.work);
  assert.equal(normalized.config.rest, DEFAULT_CONFIG.rest);
  assert.equal(normalized.config.rounds, DEFAULT_CONFIG.rounds);
  assert.equal(normalized.config.theme, DEFAULT_CONFIG.theme);
});

test('trims a valid theme value before checking the enum', () => {
  assert.equal(normalizeTimerConfig({ theme: ' dark ' }).config.theme, 'dark');
});

test('ignores unknown candidate keys', () => {
  const normalized = normalizeTimerConfig({ work: 30, somethingElse: 'ignored' });

  assert.deepEqual(normalized.invalidKeys, []);
  assert.equal(normalized.config.work, 30);
  assert.equal(Object.hasOwn(normalized.config, 'somethingElse'), false);
});

test('serializes canonical parameters in contract order', () => {
  assert.equal(
    serializeTimerConfig({
      name: 'Morning mobility',
      work: 45,
      rest: 15,
      rounds: 8,
      workLabel: 'Stretch',
      restLabel: 'Change',
      theme: 'dark',
    }),
    '?name=Morning+mobility&work=45&rest=15&rounds=8&workLabel=Stretch&restLabel=Change&theme=dark',
  );
  assert.equal(serializeTimerConfig(DEFAULT_CONFIG), '?work=45&rest=15&rounds=8');
  assert.equal(serializeTimerConfig({ name: ' A&B ', work: 1, rest: 0, rounds: 1 }), '?name=A%26B&work=1&rest=0&rounds=1');
});

test('fingerprints use canonical serialization', () => {
  assert.equal(timerConfigFingerprint(DEFAULT_CONFIG), '?work=45&rest=15&rounds=8');
  assert.equal(
    timerConfigFingerprint({ work: 45, rest: 15, rounds: 8, theme: 'system' }),
    timerConfigFingerprint(DEFAULT_CONFIG),
  );
});

test('calculates work plus non-final rest duration', () => {
  assert.equal(plannedDurationSeconds({ work: 45, rest: 15, rounds: 8 }), 465);
  assert.equal(plannedDurationSeconds({ work: 30, rest: 0, rounds: 10 }), 300);
  assert.equal(plannedDurationSeconds({ work: 300, rest: 0, rounds: 1 }), 300);
});

test('schema matches the JavaScript contract', async () => {
  const schema = JSON.parse(await readFile(schemaPath, 'utf8'));
  const fields = ['name', 'work', 'rest', 'rounds', 'workLabel', 'restLabel', 'theme'];

  assert.equal(schema.$schema, 'https://json-schema.org/draft/2020-12/schema');
  assert.equal(schema.additionalProperties, false);
  assert.deepEqual(schema.required, ['work', 'rest', 'rounds']);
  assert.deepEqual(Object.keys(schema.properties), fields);
  assert.deepEqual(schema.properties.name, { type: 'string', minLength: 1, maxLength: 60, default: 'Timer' });
  assert.deepEqual(schema.properties.work, { type: 'integer', minimum: 1, maximum: 86400, default: 45 });
  assert.deepEqual(schema.properties.rest, { type: 'integer', minimum: 0, maximum: 86400, default: 15 });
  assert.deepEqual(schema.properties.rounds, { type: 'integer', minimum: 1, maximum: 99, default: 8 });
  assert.deepEqual(schema.properties.workLabel, { type: 'string', minLength: 1, maxLength: 24, default: 'Work' });
  assert.deepEqual(schema.properties.restLabel, { type: 'string', minLength: 1, maxLength: 24, default: 'Rest' });
  assert.deepEqual(schema.properties.theme, { type: 'string', enum: ['system', 'light', 'dark'], default: 'system' });
});

test('AI documentation names every parameter and screen-lock limitation', async () => {
  const document = await readFile(documentPath, 'utf8');

  for (const parameter of ['name', 'work', 'rest', 'rounds', 'workLabel', 'restLabel', 'theme']) {
    assert.match(document, new RegExp('`' + parameter + '`'));
  }
  assert.match(document, /work\s*\+\s*\(rounds\s*-\s*1\)\s*\*\s*rest/);
  assert.match(document, /screen lock/i);
  assert.match(document, /work=300&rest=0&rounds=1/);
  assert.match(document, /work=45&rest=15&rounds=8/);
  assert.match(document, /work=1500&rest=300&rounds=4/);
  assert.match(document, /work=30&rest=0&rounds=10/);
});
