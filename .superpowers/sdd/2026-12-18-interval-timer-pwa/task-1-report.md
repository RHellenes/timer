# Task 1 report: URL contract, schema, and AI instructions

## Implemented

- Added the dependency-free Node test command in `package.json` with ES module support.
- Added `dist/src/timer-config.js` with:
  - `DEFAULT_CONFIG`
  - `normalizeTimerConfig(candidate)`
  - `parseTimerSearch(search)`
  - `serializeTimerConfig(config)`
  - `timerConfigFingerprint(config)`
  - `plannedDurationSeconds(config)`
- Implemented the exact URL field names, defaults, bounds, enum values, canonical order, default omission, unknown-parameter handling, per-field fallback, Unicode-aware text trimming, and URLSearchParams encoding from the design spec.
- Added `docs/timer-link.schema.json` as a Draft 2020-12 schema with the exact properties, defaults, bounds, required duration fields, enum, and `additionalProperties: false`.
- Added `docs/AI-TIMER-LINKS.md` with the AI construction algorithm, parameter table, duration formula, validation/fallback rules, persistence/fingerprint behavior, screen-lock limitation, and all four required examples.
- Added `tests/timer-config.test.js` covering the contract and schema/document consistency.

## Files changed

- `package.json`
- `dist/src/timer-config.js`
- `tests/timer-config.test.js`
- `docs/AI-TIMER-LINKS.md`
- `docs/timer-link.schema.json`

## TDD evidence

### RED

After writing the tests, the focused command failed because the production module did not exist:

```text
npm test -- tests/timer-config.test.js
Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/Users/renegade/Documents/Timer/dist/src/timer-config.js'
```

This confirmed the tests were exercising the new contract rather than existing behavior.

### GREEN

After implementing the module, schema, and documentation:

```text
npm test -- tests/timer-config.test.js
13 tests, 13 pass, 0 fail

npm test
13 tests, 13 pass, 0 fail
```

`git diff --check` also passed.

## Self-review findings

- Canonical serialization always emits `work`, `rest`, and `rounds`, and omits optional defaults.
- URL parsing reports recognized parameters independently from unknown parameters, so an unknown-only query can restore saved state in later bootstrap logic.
- Invalid recognized values fall back per field and preserve the canonical invalid-key order.
- Unicode code-point counting avoids rejecting valid supplementary-plane text solely because JavaScript stores it as a surrogate pair.
- Planned duration uses `(rounds - 1) * rest`, so one-round and zero-rest sessions do not acquire phantom rest time.
- The schema test checks every property, default, bound, enum, required field, and property name against the contract.

## Concerns

None for Task 1. Browser runtime behavior, persistence, and timer reconciliation remain in later tasks.
