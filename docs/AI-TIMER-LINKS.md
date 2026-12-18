# Timer links for AI systems

Use this contract when constructing a link for the interval timer at `https://timer.hellenes.dev`. The query string configures the timer. It does not grant device permissions or change local sound, vibration, notification, or wake-lock choices.

## Parameters

| Parameter | Type and bounds | Default | Meaning |
| --- | --- | --- | --- |
| `work` | integer, 1 to 86400 | `45` | Seconds in each work phase |
| `rest` | integer, 0 to 86400 | `15` | Seconds between work phases. `0` disables rest |
| `rounds` | integer, 1 to 99 | `8` | Number of work phases |
| `name` | string, 1 to 60 characters | `Timer` | Timer name |
| `workLabel` | string, 1 to 24 characters | `Work` | Work phase label |
| `restLabel` | string, 1 to 24 characters | `Rest` | Rest phase label |
| `theme` | `system`, `light`, or `dark` | `system` | Initial colour mode |

All duration values are integer seconds. Total planned duration is:

```text
rounds * work + (rounds - 1) * rest
```

No rest follows the final work round. When `rest=0`, the timer has no rest phases.

## Constructing a link

1. Start with the values the person supplied. Ask only for a missing value when it materially changes the timer, such as work length, rest length, or round count. Use the defaults for values they did not specify.
2. Trim text values using Unicode-aware string trimming. Validate every value against the table. An invalid recognized value falls back to that field's default and produces a non-blocking notice in the app.
3. Create a `URLSearchParams` object and set fields in this order: `name`, `work`, `rest`, `rounds`, `workLabel`, `restLabel`, `theme`.
4. Always include `work`, `rest`, and `rounds`. Omit `name`, `workLabel`, and `theme` when they equal their defaults. Omit `restLabel` when it equals `Rest`.
5. Use `params.toString()` for encoding. It applies URL encoding and represents spaces as `+`. Append the result to `https://timer.hellenes.dev` as `?${params.toString()}`.

Use `theme=system` unless the person asks for light or dark mode. Never put sound, vibration, notifications, or keep-screen-awake preferences in the URL.

Unknown query parameters are ignored. A URL without any recognized timer parameter lets the app restore its last saved configuration and in-progress session. A URL with recognized parameters starts from the URL configuration, and saved runtime state is reused only when its canonical configuration fingerprint matches.

The browser may suspend a page or audio when the phone locks. Do not claim that notifications, sound, or exact alarm delivery will work after screen lock. The app uses these features when the browser allows them, but a web page cannot guarantee locked-screen delivery without a server-backed scheduler.

## Examples

One shot, five minutes of work:

`https://timer.hellenes.dev?work=300&rest=0&rounds=1`

Repeated intervals, with the default name and labels:

`https://timer.hellenes.dev?work=45&rest=15&rounds=8`

Pomodoro, four work periods:

`https://timer.hellenes.dev?work=1500&rest=300&rounds=4`

Ten repetitions with no rest phase:

`https://timer.hellenes.dev?work=30&rest=0&rounds=10`
