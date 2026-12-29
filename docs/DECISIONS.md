# Decisions

One line per choice, newest first: date, choice, reason, how to go back.

- Install: a web app manifest and PNG icons, no service worker, so no server answer is ever stored for offline use and a new version arrives at the next opening. To go back, add a service worker that caches the static files only.
- GitHub: read through its REST API at each request, with no cache and no library, for the repositories the key's owner owns. One request per repository and per 100 issues; the free plan of Cloudflare allows 50 per request. To go back, change `worker/github/`.
- Sign-in: passkeys are checked by our own short code with Web Crypto (no library, no attestation), and a session lasts 30 days. To go back, use a WebAuthn library in `worker/auth/`.
- Start: React and Vite for the interface, Cloudflare Workers for the API and the hosting, all free. To change host, only `cloudflare.config.ts`, `worker/index.ts` and `worker/data/` need rewriting.
- Tests: in dev mode the server reads `specs/fixtures/github.json` instead of GitHub, so tests need no real key and no network. In dev mode the fixture's `key` is loaded as `GITHUB_TOKEN`, the variable that holds the real key online, so that tests can detect a leak. To go back, replace the fixture with another fake.
- Sign-in: registering a device (the phone, the PC) asks for the `SETUP_CODE` secret, which only the owner holds; without the secret, registration is closed. No other way to sign up. To go back, change `worker/auth/`.
- Projects: the repositories the GitHub key can read. State: "Blocked" if an open issue is blocked, else "In progress" if one is in progress, else "To do" if issues are open, else "Done". Done counts closed issues except "not planned"; left counts open ones; pull requests count in neither. To go back, change `worker/`.
