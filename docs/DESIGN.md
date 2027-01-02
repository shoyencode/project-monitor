# Design

Direction: a calm status board. Neutral surfaces, one blue accent, and one line per project that answers "where does it
stand?" without opening it. The dashboard shows it all without scrolling: the owner chose this layout over compact
cards and over a view that put blocked and active projects first.

Mockups (Claude Design, private to the owner, invented data): https://claude.ai/artifact/WVqyuProQzvwrwyFysyipt

## Rules

- Phone first, then large screens. This is a monitoring screen: on the dashboard, 9 projects fit a 1366×650 window and 8
  a 390×760 phone, with 2 pull requests waiting. Beyond that the page scrolls down; nothing is hidden or folded.
- Colors, spacing and sizes: the variables of `src/style.css`. A new value goes there, never in a component.
- Light and dark, following the setting of the device.
- Every screen handles three states: empty, loading, failed. An error says what to do.
- Accessibility: AA contrast, touch targets of 24 px or more (buttons and fields use `--target-size`), visible focus,
  reduced motion when the device asks for it.

## Screens

- Sign-in: one centered panel (`--panel-width`) with the passkey button first, then "Set up this device", which asks for
  the setup code.
- Dashboard: one top bar ("Projects", "History", "Sign out", when it was read and "Refresh"), then the approval list
  beside the pace of all projects, then one line per project: name, state, first current issue and how many more, a
  progress bar with the issues done and left, and the issues finished per week as 8 small bars with their numbers,
  oldest first. A name or title too long for its column is cut; a screen reader reads it in full. Below `62rem` a line
  takes two rows, and the bar and the weekly charts are not drawn (a screen reader still reads the charts).
- Approval list, "Waiting for your approval" with their number: each pull request that waits, with its link and since
  when ("start unknown" if that is not known, and "checks not looked at" when they were not). Under it, one sentence
  while it is being read, when it could not be read, or when nothing waits.
- Project page: one top bar (the project's name, "All projects", "Sign out", when it was read and "Refresh"), the search
  and the type and status filters, which lines are shown and "Open on GitHub", then one line per issue or pull request
  with its link, status and type. By pages, with "Newer" and "Older": as many lines as
  the height of the window holds, at least 12 on a wide screen and 7 below `62rem`.
- History: one top bar, the approval statistics, then one line per event, newest first: the issue or pull request with
  its link, the project, what happened and when. By pages, with "Newer" and "Older": as many lines as the height of the
  window holds, at least 12 on a wide screen and 8 below `62rem`. Reached from the "History" link of the dashboard.
- Approval statistics, "Approval waits", one line above the events: the number, median and longest of the waits that
  ended in the last 30 days, or a sentence when none did, then what is not counted.
- Loading shows the outline of the cards with a text. Empty and failed show one panel with a sentence; failed has
  "Try again".

## Components

- State: a rounded label with a symbol and a word, never color alone. In progress ◐ `progress`, Blocked ■ `blocked`,
  To do ○ `todo`, Done ✓ `done`. Symbols are hidden from screen readers.
- Primary button: `--accent` with `--on-accent`. Other buttons: transparent with `--control-border`.
- `--border` is decorative: anything a reader must see to use a control takes `--control-border`.

## Choices

- System font: nothing to download, and it looks native once installed. To change it, set `font-family` in `:root`.
- Blue accent: close to the blue of the application icon (`#1d4ed8`), not identical. To change it, edit `--accent` and the `progress` colors.
