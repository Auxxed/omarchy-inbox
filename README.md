# Inbox for Omarchy

**A notification history & Do Not Disturb bell for the Omarchy bar so missed alerts never disappear into thin air.**

### Key Use Cases
- **Never Miss a Timed-Out Alert** — Captures desktop notifications that vanished while you were away or held back under Do Not Disturb, grouped by day for the past week.
- **Keyboard-First Triage** — Navigate with `j`/`k` or arrows, inspect full notification text (`Enter`), re-trigger the original click action (`O`), copy text (`Y`), or toggle Do Not Disturb (`D` / middle-click).
- **Zero-Noise Counting** — Only counts missed or DND-held notifications; alerts you already dismissed or clicked stay listed in history without inflating the badge.

---

A bell in the Omarchy bar that remembers what popped up.

Omarchy's notifications vanish after a few seconds. Inbox keeps them: the bell counts the ones that went by without you touching them, and its panel lists the last week, newest first, so you can read one again, copy it, or do what clicking it would have done.

- **Bar:** an outlined bell while nothing is new; a filled bell and a number (`3`) when notifications timed out or were held back since you last looked. It turns urgent when one of them was critical, and into a crossed-out bell while Do Not Disturb is on. The tooltip names the newest. Middle click turns Do Not Disturb on or off; right click marks everything read.
- **List:** grouped by day, with the time, the sender and the full text (click a row or press Enter to open it up). New ones are in bold. Hover a row, or move to it with the arrow keys, for its buttons: do what clicking it did, copy the text, remove it.
- **Do Not Disturb:** the same switch as the rest of Omarchy. While it is on, notifications skip the screen and land here, marked as held back.
- **Clear all** empties the list. It asks once.

"New" means the notification timed out or was held back by Do Not Disturb. One you dismissed or clicked on screen is listed but not counted, and neither is low-urgency chatter.

## Keys in the panel

| Key | Does |
| --- | --- |
| Up / Down, K / J | Move through the list |
| Enter, Space | Open the row up to read all of it |
| O | Do what clicking the notification did |
| Y | Copy its text |
| X, Delete | Remove it from the list |
| D | Do Not Disturb on or off |
| C, twice | Clear all |
| Esc | Close the panel |

## From a script

```
omarchy-shell inbox open
omarchy-shell inbox close
omarchy-shell inbox toggle
omarchy-shell inbox status
omarchy-shell inbox recent 5
omarchy-shell inbox markRead
omarchy-shell inbox clearAll
omarchy-shell inbox dnd toggle
```

`status` prints one line of JSON: how many are new, how many are kept, whether Do Not Disturb is on, and the newest notification. `recent` prints the newest ones as a JSON list (ten when the count is 0, a hundred at most). `dnd` takes `on`, `off` or `toggle` and answers `on` or `off`; with anything else it only answers.

## Settings

In the bar entry in `~/.config/omarchy/shell.json`, or from the widget's settings:

| Key | Default | Means |
| --- | --- | --- |
| `keepDays` | `7` | How long a notification stays in the list, 1 to 30 days |
| `count` | `true` | Show the number of new notifications next to the bell |

## What it reads and writes

Omarchy's notification daemon already keeps the last day of notifications in `~/.local/state/omarchy/notifications/`. Inbox reads those files and never writes them. It keeps its own longer copy, and the time you last read the list, in `~/.local/state/auxxed.inbox/` (a directory only you can read, at most 600 notifications). Nothing leaves the machine.

A notification that carried a sign-in code is stored by the daemon as a placeholder without the code; Inbox shows it as "Sign-in code" and never has the code either.

"Do what clicking it did" runs the command the notification came with, the same way the daemon runs it when you click the pop-up. The command is passed as separate arguments, never as a line for a shell to read.

## Tests

```
node tests/test_inbox.js
```
