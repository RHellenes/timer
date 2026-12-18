# Interval timer PWA design

## Intent

Build a focused, mobile-first interval timer that can be configured through a URL. A person or an AI should be able to create a link that opens the app with the right work duration, rest duration, labels, and number of rounds already filled in.

The app should install as a PWA, work after the first visit without a network connection, play phase-change sounds, and use notifications, vibration, and screen wake lock where the browser allows them. It must not imply that a browser can guarantee an alarm after a phone locks or suspends the app.

## Goals

- Make the current phase, remaining time, current round, and upcoming intervals readable at a glance on a phone.
- Support repeating work and rest intervals, including zero-rest and one-round timers.
- Configure timers with stable URL query parameters.
- Recover from browser timer throttling by calculating state from timestamps rather than tick counts.
- Work offline after the first successful load.
- Offer sound, vibration, notifications, and screen wake lock as progressive enhancements.
- Provide documentation written for AI systems that need to construct correct timer links.
- Provide a JSON Schema for validating the configuration object before URL serialization.

## Non-goals

- Accounts, cloud sync, shared timer libraries, or analytics.
- A server-backed Web Push scheduler in the first release.
- Guaranteed alarms or audio while a phone is locked.
- Arbitrary multi-phase programmes. Version one alternates one work duration and one rest duration.
- A visible Share button. Links are created through query parameters or external tools.

## Anti-goals

- A screen crowded with settings while a timer is running.
- Large areas of accent colour that compete with the countdown.
- A timer that drifts because backgrounded JavaScript ticks were delayed.
- Permission prompts on page load.
- Query links that can silently enable notifications, vibration, or wake lock.

## Approaches considered

### Buildless static PWA

Selected. Plain HTML, CSS, and ES modules keep the app small, cacheable, inspectable, and easy to host. Pure timer and configuration modules can be tested with Node's built-in test runner.

### PWA with a notification server

This could send Web Push notifications after the app closes, but it adds subscriptions, durable server state, network dependence, and privacy work. It still cannot provide offline scheduled alerts. Keep this as a later extension.

### Native application or native wrapper

This is the path to stronger background timing and local scheduled notifications, but it conflicts with the requested link-first PWA and adds app-store packaging. The web version should not block a future wrapper.

## Visual direction

Use the approved Session Path design.

The visual acceptance reference is `docs/design/session-path-light-dark-reference.png`. It shows the selected light and dark compositions and is authoritative for colour distribution, typographic weight, and hierarchy. The prose below is authoritative for behavior.

- Mobile is the primary surface at a 390 by 844 reference viewport.
- The type hierarchy uses regular-to-medium monospaced numerals rather than heavy or hairline digits.
- The screen has a compact header, current phase label, large countdown, progress rule, session metadata, vertical interval path, and bottom controls.
- The path shows the current interval, the next rest interval, and a small number of upcoming work intervals. It is a window into the session, not a scrollable rendering of every round.
- The visible running controls are Pause, Skip, and Reset. The ready state replaces Pause with Start. The completed state offers Restart.
- There is no Share action.

### Colour system

Provide light, dark, and system modes.

- Light base: soft off-white, near-black text, neutral grey surfaces and rules.
- Dark base: near-black, soft off-white text, graphite surfaces and rules.
- One signal-coral accent is used only for the progress fill, current timeline marker or thin rule, and the small `NOW` label.
- The current row and primary button remain greyscale in both modes.
- `prefers-color-scheme` supplies the system default. A settings control can persist an explicit light or dark override.

## Timer model

The timer alternates work and rest phases.

- The session starts with work round 1.
- A rest phase follows each work phase except the final work phase.
- `rest=0` skips rest phases entirely.
- Completion occurs at the end of the final work phase.
- Total planned duration is `rounds * work + (rounds - 1) * rest`.
- Runtime state stores the phase start timestamp, phase deadline, current round, and paused remaining milliseconds.
- Rendering derives remaining time from `deadline - Date.now()` and advances through every elapsed boundary. It never assumes one interval tick equals one second.
- Pause freezes the remaining time. Resume creates a new deadline from that stored remainder.
- Skip moves to the next valid phase. Reset returns to the ready state without changing the configuration.
- Restart from the completed state immediately starts a new run at work round 1.

## URL configuration contract

All duration values are integer seconds.

| Parameter | Type and bounds | Default | Meaning |
| --- | --- | --- | --- |
| `work` | integer, 1 to 86400 | `45` | Work phase length |
| `rest` | integer, 0 to 86400 | `15` | Rest phase length; `0` disables rest |
| `rounds` | integer, 1 to 99 | `8` | Number of work phases |
| `name` | string, 1 to 60 characters | `Timer` | Timer name shown in settings and document title |
| `workLabel` | string, 1 to 24 characters | `Work` | Work phase label |
| `restLabel` | string, 1 to 24 characters | `Rest` | Rest phase label |
| `theme` | `system`, `light`, or `dark` | `system` | Initial colour mode |

Rules:

- A URL with at least one recognised timer parameter restores a saved session only when its canonical configuration fingerprint matches the saved session fingerprint. A different recognised configuration starts a new ready session and overrides saved configuration.
- A URL without recognised parameters restores the last configuration and in-progress session when possible.
- Unknown parameters are ignored.
- Invalid recognised values fall back to their individual defaults and produce one non-blocking notice.
- Text parameters are trimmed, Unicode-safe, and encoded with `URLSearchParams`.
- Canonical parameter order is `name`, `work`, `rest`, `rounds`, `workLabel`, `restLabel`, `theme`.
- Canonical URLs always include `work`, `rest`, and `rounds`. They omit `name`, `workLabel`, `restLabel`, and `theme` when those fields equal their defaults.
- Device preferences are not query parameters. Sound, vibration, notifications, and wake lock require local user choices.

## AI-facing documentation

Create `docs/AI-TIMER-LINKS.md` as the primary instruction document for an AI generating timer links. It must include:

- The base URL placeholder and the complete parameter table.
- The total-duration formula and the rule that no rest follows the final round.
- A step-by-step link-construction algorithm using `URLSearchParams` semantics.
- Validation and fallback behaviour.
- Guidance to use `theme=system` unless the person requests a mode.
- Guidance to ask only for missing values that materially change the timer.
- Guidance not to claim that notifications or sound will work after screen lock.
- Examples for a one-shot timer, repeated intervals, Pomodoro, and zero-rest repetitions.

Create `docs/timer-link.schema.json` as a JSON Schema for the equivalent configuration object. It uses the exact field names and bounds above and rejects additional properties. The schema validates data before serialization; it is not an HTTP API description.

## Settings and persistence

The gear opens a bottom sheet with timer values and device preferences.

- Timer fields: name, work seconds, rest seconds, rounds, work label, rest label, and theme.
- Device preferences: sound, vibration, notifications, and keep screen awake.
- Saving timer fields resets the current session to ready and replaces the browser URL with the canonical query.
- Device preferences persist locally but never appear in the URL.
- Notification permission is requested only from an explicit Enable notifications action.
- Starting the timer unlocks audio through the same user gesture.
- Active session state is persisted so reload can reconstruct it from timestamps.
- First-run defaults are sound on, vibration on, keep screen awake on, and notifications off.

## Platform behaviour

- Service worker precaches the application shell and serves it offline.
- Web Audio generates short, distinct tones for work, rest, and completion without external audio files.
- Vibration runs only when enabled and supported.
- Screen Wake Lock is requested only while running and enabled. It is released on pause, reset, completion, or page hide, and reacquired when the page becomes visible.
- Notifications use the service worker registration at phase boundaries while execution is available. The UI explains that exact locked-screen delivery is not guaranteed without a server-backed scheduler.
- Reconciliation after suspension emits at most one effect. If the session completed, emit completion only. Otherwise emit only the current phase transition when reconciliation changed the phase. Never replay every missed boundary.
- Unsupported features remain hidden or disabled without breaking the timer.

## Accessibility

- All controls have visible labels and at least 44 by 44 CSS pixel targets.
- Colour is never the only phase indicator; text labels and timeline position carry the same information.
- Progress uses semantic progress information.
- Phase changes are announced through a polite live region.
- Reduced-motion preferences disable nonessential transitions.
- Light and dark tokens must meet WCAG AA contrast for normal text and controls.

## Files and boundaries

- `dist/index.html`: semantic application shell and settings sheet.
- `dist/styles.css`: approved responsive visual system and colour tokens.
- `dist/src/timer-config.js`: defaults, query parsing, canonical serialization, and validation.
- `dist/src/timer-engine.js`: pure state transitions and timestamp reconciliation.
- `dist/src/timeline.js`: bounded timeline projection for the UI.
- `dist/src/platform-effects.js`: audio, vibration, notifications, and wake lock adapters.
- `dist/src/app.js`: DOM binding, persistence, rendering, and orchestration.
- `dist/manifest.webmanifest`: install metadata.
- `dist/service-worker.js`: offline application-shell caching and notification clicks.
- `tests/`: Node tests for pure modules and static PWA requirements.
- `docs/AI-TIMER-LINKS.md`: AI link-generation contract.
- `docs/timer-link.schema.json`: machine-readable configuration schema.

Implementation details not fixed here, such as exact CSS class names or the tone frequencies, are left to the builder as long as they preserve the approved interaction and tests.
