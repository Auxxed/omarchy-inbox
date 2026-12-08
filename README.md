# Inbox for Omarchy

A bell in the Omarchy bar that remembers what popped up.

Omarchy's notifications vanish after a few seconds. Inbox keeps them. The bell counts the ones that went by without you touching them, and its panel lists the last week, newest first, so you can read one again, copy it, or do what clicking it would have done.

## Install

Inbox is a plugin for the Omarchy shell. The bar it sits on is drawn by `omarchy-shell` on an Omarchy desktop, which runs on Hyprland. There is no Waybar config to edit, and nothing to add to `hyprland.conf`.

You need that desktop already. Inbox reads the notification history Omarchy keeps on its own, so there is no extra daemon to install.

From a terminal:

```bash
omarchy plugin add https://github.com/Auxxed/omarchy-inbox.git --enable
```

Omarchy stops first and tells you that a plugin runs as ordinary code inside `omarchy-shell`, with the same reach as your user. Confirm the clone only if you are fine running this repo.

The clone lands in `~/.config/omarchy/plugins/auxxed.inbox/`. The plugin id is `auxxed.inbox`. Omarchy then asks which bar section to use. Right is already highlighted, which is the spot this plugin asks for (`left` and `center` are the other two). The bell shows up there.

The same add flow is in the menu under **Setup > Plugins > Add**.

If the prompt has nothing to talk to (a script, for example), pass `--yes` as well. That skips the questions and still puts the bell on the right:

```bash
omarchy plugin add https://github.com/Auxxed/omarchy-inbox.git --enable --yes
```

Move it later, or drag the icon along the bar. `--index 0` is the first slot in that section.

```bash
omarchy bar move auxxed.inbox --section right --index 0
```

If you cloned it and left it off:

```bash
omarchy plugin enable auxxed.inbox --section right
```

Check that the shell can see it:

```bash
omarchy plugin list
```

A newer copy, or taking it off the bar:

```bash
omarchy plugin update auxxed.inbox
omarchy plugin remove auxxed.inbox
```

`update` shows the diff and fast-forwards the checkout. It stops if you have local edits it cannot fast-forward past. `remove` turns the plugin off and deletes the clone.

## Using it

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

The bell's settings sit on its bar entry in `~/.config/omarchy/shell.json`, or you can change them from the widget's settings. On the right side the entry looks like this:

```json
"right": [
  { "id": "auxxed.inbox", "keepDays": 7, "count": true }
]
```

The same keys from the terminal. `--json` stores a number or a boolean. Without it the value is stored as text, and the count stays on unless `count` is the boolean `false`.

```bash
omarchy bar set auxxed.inbox keepDays 7 --json
omarchy bar set auxxed.inbox count true --json
```

| Key | Default | Means |
| --- | --- | --- |
| `keepDays` | `7` | How long a notification stays in the list, 1 to 30 days |
| `count` | `true` | Show the number of new notifications next to the bell |

## What it reads and writes

Omarchy's notification daemon already keeps the last day of notifications in `~/.local/state/omarchy/notifications/`. Inbox reads those files and never writes them. It keeps its own longer copy, and the time you last read the list, in `~/.local/state/auxxed.inbox/` (a directory only you can read, at most 600 notifications). Nothing leaves the machine.

A notification that carried a sign-in code is stored by the daemon as a placeholder without the code; Inbox shows it as "Sign-in code" and never has the code either.

"Do what clicking it did" runs the command the notification came with, the same way the daemon runs it when you click the pop-up. The command is passed as separate arguments, never as a line for a shell to read.

Copying a row runs `wl-copy`, which Omarchy already ships.

## Tests

```
node tests/test_inbox.js
```

## License

MIT. The full text is in [LICENSE](LICENSE).
