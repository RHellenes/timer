# Interval Timer PWA Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the approved mobile-first, link-configurable interval timer as an offline PWA, with AI-facing link documentation and a machine-readable configuration schema.

**Architecture:** Ship a dependency-free static app from `dist/`. Keep URL parsing, timer state transitions, and timeline projection in pure ES modules tested with Node's built-in test runner. Keep browser integrations behind an injected adapter so unsupported sound, vibration, notification, and wake-lock APIs degrade without affecting timer correctness.

**Tech Stack:** HTML, CSS, JavaScript ES modules, Web App Manifest, Service Worker API, Web Audio API, Notifications API, Screen Wake Lock API, Node 24 built-in test runner.

**Spec:** `docs/superpowers/specs/2026-12-18-interval-timer-pwa-design.md`

**Visual reference:** `docs/design/session-path-light-dark-reference.png`

## Global Constraints

- Mobile is the primary surface; the reference viewport is 390 by 844 CSS pixels.
- Use only static browser assets and platform APIs. Add no runtime package dependency without user approval.
- Use the approved Session Path layout and the approved regular-to-medium numeral weight.
- Support `system`, `light`, and `dark` modes.
- Use signal coral only for progress, the current timeline marker or thin rule, and the `NOW` label.
- Keep the current row and primary button greyscale.
- Never claim that sound or notifications are guaranteed after screen lock.
- Do not request permissions on page load.
- Do not add a visible Share action.
- Query durations are integer seconds. Bounds and defaults must match the spec exactly.
- Device preferences never appear in generated URLs.

## Review Focus

- A URL containing only unknown parameters must restore saved state rather than reset the session; Task 1 tests this distinction.
- Zero-rest and one-round configurations must never create phantom rest phases; Tasks 2 and 3 test both cases.
- Reconciliation after enough elapsed time to cross several phase boundaries must land on the correct phase or completion; Task 2 tests timestamp catch-up.
- A recognized query configuration resumes persisted runtime state only when its canonical configuration fingerprint matches; a different recognized configuration starts ready, while an empty query resumes saved state; Task 4 tests this through a pure bootstrap decision function.
- Unsupported or denied sound, notification, vibration, and wake-lock APIs must not stop the timer; Task 5 tests no-op and rejection paths.

---

### Task 1: URL contract, schema, and AI instructions

**Files:**
- Create: `package.json`
- Create: `dist/src/timer-config.js`
- Create: `tests/timer-config.test.js`
- Create: `docs/AI-TIMER-LINKS.md`
- Create: `docs/timer-link.schema.json`

**Interfaces:**
- Consumes: The exact parameter table and rules in the design spec.
- Produces: `DEFAULT_CONFIG`, `normalizeTimerConfig(candidate)`, `parseTimerSearch(search)`, `serializeTimerConfig(config)`, `timerConfigFingerprint(config)`, and `plannedDurationSeconds(config)`.

- [ ] **Step 1: Initialize local version control and the Node test command**

Run `git init` in the workspace. Create `package.json` with `"type": "module"` and `"test": "node --test tests/*.test.js"`. Do not add dependencies.

- [ ] **Step 2: Write failing configuration tests**

Create tests asserting:

```js
parseTimerSearch("").hasRecognizedParams === false
parseTimerSearch("?utm_source=test").hasRecognizedParams === false
parseTimerSearch("?work=30&rest=0&rounds=10").config
// equals defaults plus work: 30, rest: 0, rounds: 10

parseTimerSearch("?work=nope&rounds=100").invalidKeys
// equals ["work", "rounds"] and both fields use defaults

serializeTimerConfig({
  name: "Morning mobility",
  work: 45,
  rest: 15,
  rounds: 8,
  workLabel: "Stretch",
  restLabel: "Change",
  theme: "dark",
})
// equals "?name=Morning+mobility&work=45&rest=15&rounds=8&workLabel=Stretch&restLabel=Change&theme=dark"

serializeTimerConfig(DEFAULT_CONFIG)
// equals "?work=45&rest=15&rounds=8"

plannedDurationSeconds({ work: 45, rest: 15, rounds: 8 }) === 465
```

Also assert Unicode trimming, every numeric boundary, invalid enum fallback, unknown-key ignoring, and canonical parameter order.

- [ ] **Step 3: Run the tests and confirm the expected failure**

Run: `npm test -- tests/timer-config.test.js`

Expected: FAIL because `dist/src/timer-config.js` does not exist.

- [ ] **Step 4: Implement the configuration module**

In `dist/src/timer-config.js`, export:

```js
export const DEFAULT_CONFIG
export function normalizeTimerConfig(candidate)
export function parseTimerSearch(search)
export function serializeTimerConfig(config)
export function timerConfigFingerprint(config)
export function plannedDurationSeconds(config)
```

`parseTimerSearch` returns `{ config, hasRecognizedParams, invalidKeys }`. `normalizeTimerConfig` returns `{ config, invalidKeys }`. Canonical serialization always includes `work`, `rest`, and `rounds`, and omits `name`, `workLabel`, `restLabel`, and `theme` when they equal their defaults. `timerConfigFingerprint` uses that canonical representation. All functions use the spec's exact field names, bounds, defaults, trimming rules, and canonical order.

- [ ] **Step 5: Run the configuration tests**

Run: `npm test -- tests/timer-config.test.js`

Expected: PASS.

- [ ] **Step 6: Write the AI contract and JSON Schema**

Create `docs/AI-TIMER-LINKS.md` with the parameter table, total-duration formula, `URLSearchParams` construction algorithm, validation rules, screen-lock limitation, and at least these examples:

- One shot: `work=300&rest=0&rounds=1`
- Repeated intervals: `work=45&rest=15&rounds=8`
- Pomodoro: `work=1500&rest=300&rounds=4`
- Zero-rest repetitions: `work=30&rest=0&rounds=10`

Create Draft 2020-12 `docs/timer-link.schema.json` for the equivalent object. Set `additionalProperties` to `false`, require `work`, `rest`, and `rounds`, and encode every bound and enum from the spec.

- [ ] **Step 7: Add schema-document consistency tests**

Extend `tests/timer-config.test.js` to read the schema and assert that defaults, minimums, maximums, enums, and property names equal the JavaScript contract. Assert that the Markdown document names all seven supported query parameters and contains the locked-screen limitation.

- [ ] **Step 8: Run tests and commit**

Run: `npm test`

Expected: all tests PASS.

Commit: `git add package.json dist/src/timer-config.js tests/timer-config.test.js docs && git commit -m "define timer link contract"`

---

### Task 2: Timestamp-based timer engine

**Files:**
- Create: `dist/src/timer-engine.js`
- Create: `tests/timer-engine.test.js`

**Interfaces:**
- Consumes: Normalized `TimerConfig` from Task 1.
- Produces: `createReadyState`, `startTimer`, `pauseTimer`, `resumeTimer`, `skipTimer`, `resetTimer`, `restartTimer`, `reconcileTimer`, `remainingMilliseconds`, and serializable `TimerState` objects.

- [ ] **Step 1: Write failing state-transition tests**

Cover:

- Ready to running work round 1.
- Work round 1 to rest round 1.
- Rest round 1 to work round 2.
- Final work phase to complete with no final rest.
- `rest=0` moving directly between work rounds.
- `rounds=1` completing after the first work phase.
- Pause preserving exact remaining milliseconds.
- Resume creating a new deadline from the pause instant.
- Skip from work, skip from rest, and skip from the final work phase.
- Reset preserving configuration and returning to ready.
- Restart from complete immediately starting work round 1 with a fresh deadline.
- Reconciliation across multiple boundaries after a long background suspension.
- Reconciliation of an already complete state remaining idempotent.

- [ ] **Step 2: Run the engine tests and confirm the expected failure**

Run: `npm test -- tests/timer-engine.test.js`

Expected: FAIL because `dist/src/timer-engine.js` does not exist.

- [ ] **Step 3: Implement the timer state machine**

Export:

```js
export function createReadyState(config)
export function startTimer(state, now)
export function pauseTimer(state, now)
export function resumeTimer(state, now)
export function skipTimer(state, now)
export function resetTimer(state)
export function restartTimer(state, now)
export function reconcileTimer(state, now)
export function remainingMilliseconds(state, now)
```

Use serializable state fields: `status`, `phase`, `round`, `phaseStartedAt`, `deadline`, and `pausedRemainingMs`. Advance elapsed phases from their prior deadline, not from the late reconciliation time, so background delay does not accumulate drift.

- [ ] **Step 4: Run tests and commit**

Run: `npm test`

Expected: all tests PASS.

Commit: `git add dist/src/timer-engine.js tests/timer-engine.test.js && git commit -m "add timestamp timer engine"`

---

### Task 3: Bounded session-path projection

**Files:**
- Create: `dist/src/timeline.js`
- Create: `tests/timeline.test.js`

**Interfaces:**
- Consumes: Normalized `TimerConfig` and current `TimerState`.
- Produces: `buildSessionPath(config, state, upcomingWorkCount = 2)` returning render-ready rows.

- [ ] **Step 1: Write failing timeline tests**

Assert that:

- Running work round 3 of 8 returns current work 3, next rest 3, then upcoming work 4 and work 5.
- Running rest round 3 returns current rest 3, next work 4, then upcoming work 5 and work 6.
- `rest=0` omits every rest row.
- One-round and near-complete sessions do not invent future rows.
- Complete state returns the final work row marked complete and no upcoming rows.
- Row objects contain only `{ phase, round, durationSeconds, relation }`, where `relation` is `current`, `next`, `upcoming`, or `complete`.

- [ ] **Step 2: Run tests and confirm the expected failure**

Run: `npm test -- tests/timeline.test.js`

Expected: FAIL because `dist/src/timeline.js` does not exist.

- [ ] **Step 3: Implement `buildSessionPath`**

Project only the current phase, its immediate successor when one exists, and the requested number of later work rounds. Do not allocate the full session schedule for large round counts.

- [ ] **Step 4: Run tests and commit**

Run: `npm test`

Expected: all tests PASS.

Commit: `git add dist/src/timeline.js tests/timeline.test.js && git commit -m "add session path projection"`

---

### Task 4: Approved mobile interface, settings, and persistence

**Files:**
- Create: `dist/index.html`
- Create: `dist/styles.css`
- Create: `dist/src/app.js`
- Create: `dist/src/bootstrap-state.js`
- Create: `tests/bootstrap-state.test.js`

**Interfaces:**
- Consumes: Task 1 configuration functions, Task 2 engine functions, and Task 3 session rows.
- Produces: A working DOM application and `chooseBootstrapState({ parsedSearch, savedConfig, savedState, now })` for testable URL-versus-storage precedence.

- [ ] **Step 1: Write failing bootstrap precedence tests**

Assert:

- Recognized query parameters whose canonical fingerprint matches saved configuration restore and reconcile saved runtime state.
- Recognized query parameters with a different fingerprint return a ready state from the query configuration and ignore saved runtime state.
- Empty or unknown-only query strings restore valid saved configuration and reconcile saved runtime state at `now`.
- Corrupt saved JSON or an invalid saved state returns defaults in ready state.
- A saved running state that elapsed to completion returns complete.

- [ ] **Step 2: Run the tests and confirm the expected failure**

Run: `npm test -- tests/bootstrap-state.test.js`

Expected: FAIL because `dist/src/bootstrap-state.js` does not exist.

- [ ] **Step 3: Implement bootstrap precedence**

Export:

```js
export function chooseBootstrapState({ parsedSearch, savedConfig, savedState, now })
```

Return `{ config, state, source, invalidKeys }`, where `source` is `query`, `storage`, or `defaults`. Saved runtime data includes the canonical `configFingerprint`; never restore a state whose fingerprint does not match its normalized configuration.

- [ ] **Step 4: Build the semantic HTML shell**

Create the approved screen structure in `dist/index.html`: header and settings button, phase label, live countdown, semantic progress element, session metadata, labelled session path, live region, Start/Pause/Resume, Skip, Reset, and a modal settings form. Include the offline and invalid-link notice regions.

- [ ] **Step 5: Implement the approved responsive visual system**

Create `dist/styles.css` with:

- A full-height mobile layout at 390 by 844 and responsive expansion above it.
- `system`, `light`, and `dark` tokens.
- Greyscale current row and primary button.
- Signal coral limited to progress fill, current marker or rule, and `NOW`.
- Regular-to-medium monospaced countdown digits.
- At least 44 by 44 pixel targets, visible focus states, safe-area padding, and reduced-motion handling.

- [ ] **Step 6: Wire application state and controls**

In `dist/src/app.js`:

- Reconcile against `Date.now()` on render and on a lightweight interval.
- Persist configuration, its canonical fingerprint, runtime state, and device preferences under versioned keys.
- Update the document title and visible labels from configuration.
- Render only the bounded path from Task 3.
- Replace the URL with canonical parameters after settings save.
- Reset the session after timer fields change.
- In the complete state, make the primary action Restart and start work round 1 immediately when pressed.
- Keep device preferences out of the URL.
- Handle `visibilitychange`, `pageshow`, and storage restoration without tick-count assumptions.

- [ ] **Step 7: Run tests and perform static accessibility checks**

Run: `npm test`

Expected: all tests PASS.

Check `dist/index.html` for one `h1`, labelled buttons, a live region, progress semantics, dialog labelling, and no Share control.

- [ ] **Step 8: Commit**

Commit: `git add dist/index.html dist/styles.css dist/src/app.js dist/src/bootstrap-state.js tests/bootstrap-state.test.js && git commit -m "build timer interface"`

---

### Task 5: Progressive sound, vibration, notifications, and wake lock

**Files:**
- Create: `dist/src/platform-effects.js`
- Create: `tests/platform-effects.test.js`
- Modify: `dist/src/app.js`
- Modify: `dist/index.html`

**Interfaces:**
- Consumes: Phase-change events from Task 4 and injected browser capabilities.
- Produces: `DEFAULT_EFFECT_PREFERENCES` and `createPlatformEffects(dependencies)` with safe methods `unlockAudio`, `signalPhase`, `requestNotificationPermission`, `showPhaseNotification`, `setWakeLockActive`, and `dispose`.

- [ ] **Step 1: Write failing adapter tests with browser fakes**

Assert:

- Missing APIs produce resolved no-op operations rather than exceptions.
- Rejected AudioContext creation, notification permission, and wake-lock requests are contained and reported as unavailable.
- Audio unlock happens only after `unlockAudio` is called.
- Vibration runs only when both supported and enabled.
- Wake lock is requested only for an enabled running timer and released for pause, reset, completion, or hidden document.
- A visible phase notification is attempted only after granted permission.
- First-run defaults are sound on, vibration on, keep-awake on, and notifications off.
- Reconciliation across several missed boundaries produces at most one signal: completion if complete, otherwise the current phase transition; missed intermediate alerts are never replayed.

- [ ] **Step 2: Run tests and confirm the expected failure**

Run: `npm test -- tests/platform-effects.test.js`

Expected: FAIL because `dist/src/platform-effects.js` does not exist.

- [ ] **Step 3: Implement the injected platform adapter**

Export:

```js
export function createPlatformEffects({ window, document, navigator, serviceWorkerReady })
```

Also export `DEFAULT_EFFECT_PREFERENCES`. Generate short distinct Web Audio tones for work, rest, and completion. Keep exact frequencies as a builder choice. Every public method must return a promise or result that the app can safely ignore.

- [ ] **Step 4: Connect effects to explicit user actions and phase boundaries**

Update `app.js` so Start/Resume unlocks audio, the settings action requests notification permission, phase changes call the enabled effects once, and wake lock follows running visibility. Compare the pre-reconciliation and post-reconciliation states so a delayed return emits only the final relevant signal, never a burst of missed alerts. Add the spec's locked-screen limitation beside the notification setting.

- [ ] **Step 5: Run tests and commit**

Run: `npm test`

Expected: all tests PASS.

Commit: `git add dist/src/platform-effects.js tests/platform-effects.test.js dist/src/app.js dist/index.html && git commit -m "add progressive timer alerts"`

---

### Task 6: Offline PWA packaging and end-to-end verification

**Files:**
- Create: `dist/manifest.webmanifest`
- Create: `dist/service-worker.js`
- Create: `dist/icons/icon-192.png`
- Create: `dist/icons/icon-512.png`
- Create: `dist/icons/apple-touch-icon.png`
- Create: `tests/pwa.test.js`
- Modify: `dist/index.html`
- Modify: `dist/src/app.js`
- Create: `.openai/hosting.json` only after a Sites project ID is available.

**Interfaces:**
- Consumes: The completed static application shell.
- Produces: An installable offline PWA and a verified static `dist/` deployment artifact.

- [ ] **Step 1: Write failing PWA contract tests**

Assert:

- The manifest has `name`, `short_name`, `start_url`, `scope`, `display: "standalone"`, light and dark-compatible theme/background colours, and 192, 512, and Apple touch icon assets.
- PNG files have valid PNG signatures and the declared pixel dimensions in their IHDR chunks.
- The service worker precache list includes `index.html`, `styles.css`, every app module, the manifest, and icons.
- `index.html` links the manifest and Apple touch icon.
- `app.js` registers `/service-worker.js`.

- [ ] **Step 2: Run tests and confirm the expected failure**

Run: `npm test -- tests/pwa.test.js`

Expected: FAIL because the PWA assets do not exist.

- [ ] **Step 3: Create the manifest and selected-theme icon assets**

Generate a simple, legible Timer icon in the approved monochrome and signal-coral system. Produce exact 192, 512, and 180 pixel PNG files without text smaller than the icon can preserve. Add manifest and Apple metadata to `index.html`.

- [ ] **Step 4: Implement offline caching and notification clicks**

Create a versioned cache-first service worker for the immutable app shell, with network refresh for navigation when available and cached `index.html` fallback when offline. Handle notification clicks by focusing or opening the timer root.

- [ ] **Step 5: Register the service worker and run the full automated suite**

Run: `npm test`

Expected: all tests PASS.

- [ ] **Step 6: Run local mobile browser QA**

Serve `dist/` over local HTTP. At 390 by 844 verify:

- Ready, running, paused, rest, complete, settings, light, and dark states.
- Query loading with valid, invalid, Unicode, zero-rest, and one-round examples.
- Reloading the same canonical query resumes its matching saved session; changing a recognized timer parameter starts the new configuration ready.
- Timestamp catch-up after hiding and returning to the tab.
- No Share action.
- Keyboard focus order and visible focus.
- Offline reload after one successful load.

Fix visible or functional regressions, then rerun `npm test`.

- [ ] **Step 7: Commit the verified PWA**

Commit: `git add dist tests/pwa.test.js && git commit -m "package offline timer PWA"`

- [ ] **Step 8: Prepare publication after local approval**

When the user asks to publish, use the Sites workflow to create or reuse the Site, persist its project ID in `.openai/hosting.json` with `{"static":{"directory":"dist"}}`, package the verified source, deploy it, and replace the placeholder base URL in `docs/AI-TIMER-LINKS.md` with the literal deployed URL. Rerun `npm test` after that documentation change.
