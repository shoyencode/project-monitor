# Data and access

To update before adding any data or access.

| Data | Why | Where | Who can see it | Kept for how long |
|---|---|---|---|---|
| Passkeys: public key, identifier, date | Recognize the owner's devices | Cloudflare D1 | The server | Until replaced or removed by hand |
| Sessions: hash of a random token, end date | Stay signed in | Cloudflare D1; the token in an HttpOnly cookie | The server | 30 days, or until sign-out |
| Challenges: random value, end date | Refuse a replayed answer | Cloudflare D1 | The server | 5 minutes, used once |
| GitHub key, read-only on issues, pull requests and commit statuses | Read the projects | Cloudflare secret `GITHUB_TOKEN` | The server | Until it expires or is replaced |
| Repository names and addresses, titles and states of issues and pull requests, some private | Show where each project stands | Read from GitHub at each request, not stored | A signed-in device | Not kept |

- Every input is checked in `worker/`, even if the interface already checks it.
- Personal data never appears in a log or an error message.
- Every address under `/api/` needs a session, except `/api/health` and `/api/auth/`.
- Registering a device needs the `SETUP_CODE` secret; without it, registration is closed. Nothing limits the number
  of guesses, so the code must be long (under 16 characters it is refused) and random.
- The GitHub key is only sent to `api.github.com` and never appears in an answer. How to create it:
  [GITHUB_KEY.md](GITHUB_KEY.md).
- A lost device: delete its row in the `passkeys` table, empty `sessions`, and change `SETUP_CODE`.
