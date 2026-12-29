# What the project does

Outline validated by the owner. It only changes with their agreement.

1. Goal: see at a glance where Paul's projects and their issues stand, without opening GitHub.
2. For whom: Paul only, signed in with a passkey (Face ID or Windows Hello). No sign-up possible.
3. Home: a dashboard with each project, its state, the current work, the issues done and left.
4. Project detail: issues and pull requests with their status, search and filters.
5. Next: history of changes, pace of progress, time spent waiting for Paul's approval.
6. Left out: approving or changing anything from the application, notifications, Claude usage. The health of the sites and the quality of the agents' work go to the ideas for later.
7. Sensitive points: the application reads private repositories. Its GitHub key is read-only, kept in Cloudflare and never displayed. Paul will have to create it, with a guide.
8. Technologies: React and Vite, a website that can be installed on a phone and a PC.
9. Architecture: a small server at Cloudflare reads GitHub; the browser never sees the key.
10. Data: GitHub stays the reference. A Cloudflare database keeps the history.
11. Design: modern, dark and light, accessible, prepared in Claude Design.
12. Language of the interface: English.
13. Hosting and repository: free Cloudflare plan, private repository.
14. First missions: visual direction, sign-in, reading GitHub, then the home dashboard.
