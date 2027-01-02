# Versions

A version goes to production when the owner approves the pull request that adds it here.

## 0.1.0

The first version in production: a private screen to follow your projects. It only reads: nothing can be changed from it.

- Sign in with a passkey (Face ID or Windows Hello). Only a device that you set up with your setup code can get in.
- Home: your followed projects and `projects-management`, each with its state, the current work, the issues done and
  left, and the number finished in each of the last 8 weeks.
- What waits for your approval, and since when.
- A page for each project: its issues and pull requests, with search and filters.
- History: the latest changes across projects, and how long pull requests waited for your approval over the last 30 days.
  It shows what it already knows at once, while it checks for new approvals.
- Each page says when it was read, can be refreshed, and is read again when you come back to it after a while.
- When the server fails, the message says so instead of advising something else.
- No other site can show it inside one of its pages, and its pages load only what the application itself serves.
- Made for the phone first, with a light and a dark theme, usable with a keyboard and a screen reader. It can be
  installed on the phone and the PC.
