# Data and access

To update before adding any data or access.

| Data | Why | Where | Who can see it | Kept for how long |
|---|---|---|---|---|
| Passkeys: public key, identifier, date | Recognize the owner's devices | Cloudflare D1 | The server | Until removed by hand |
| Sessions: hash of a random token, end date | Stay signed in | Cloudflare D1; the token in an HttpOnly cookie | The server | 30 days, or until sign-out |
| Challenges: random value, end date | Refuse a replayed answer | Cloudflare D1 | The server | 5 minutes, used once |
| GitHub key, read-only on issues, pull requests and commit statuses | Read the projects | Cloudflare secret `GITHUB_TOKEN` | The server | Until it expires or is replaced |
| Approval waits of pull requests, some of private repositories: repository and pull request numbers, commit identifiers, the gate's statuses, the times of the owner's approvals and requested changes, the times a pull request was opened, merged, closed, opened again or force pushed, and when GitHub last refused a repository. No name, title or text | Say what waits for approval and since when, and how long pull requests waited. GitHub deletes the statuses | Cloudflare D1 (`pr_facts`, `pr_commits`, `repo_syncs`, and the waits computed from them, `pr_waits` and `pr_stale`) | A signed-in device sees what waits now, when approvals were asked and given, and the number, median and longest of the waits of the last 30 days | Without limit. A repository removed from the key, or no longer followed, is no longer shown, but its rows stay until deleted by hand |
| Pull requests of `projects-management` that wait: number, address, when auto-merge was turned on | Say what waits for approval | Read from GitHub at each request, not stored | A signed-in device | Not kept |
| Request logs, written by Cloudflare: the address and method of each request to the server (a project page carries the repository name, some private), the request headers with the cookie hidden, the visitor's IP address and approximate location, the result and computing time. No request or answer body | Find failures and read the computing time | Cloudflare Workers Logs (`observability` in `cloudflare.config.ts`) | The owner, in the Cloudflare account | At most 7 days |
| Repository names and addresses, titles, states and latest events (opened, closed, labels) of issues and pull requests, some private | Show where each project stands and what changed | Read from GitHub at each request, not stored | A signed-in device | Not kept |

- Every input is checked in `worker/`, even if the interface already checks it.
- The application writes no personal data in a log or an error message. What Cloudflare records of each request is in
  the table above.
- Every address under `/api/` needs a session, except `/api/health` and `/api/auth/`.
- Registering a device needs the `SETUP_CODE` secret; without it, registration is closed. Nothing limits the number
  of guesses, so the code must be long (under 16 characters it is refused) and random.
- The GitHub key is only sent to `api.github.com` and never appears in an answer. How to create it:
  [GITHUB_KEY.md](GITHUB_KEY.md).
- Opening the dashboard or the History page reads GitHub and stores the rows above: only a signed-in device can ask for it, from the
  application's own pages.
- A lost device: nothing says which passkey is whose, so every passkey and session is removed, then the remaining
  devices are set up again with a new `SETUP_CODE`: [If a device is lost](../README.md#if-a-device-is-lost).
