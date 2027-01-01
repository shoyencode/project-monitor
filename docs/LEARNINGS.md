# Known traps

One line per trap: what misleads, and what to do instead. A trap that comes back becomes an automatic check.
- A file imported by `cloudflare.config.ts` cannot be imported by `src/` or `worker/`: `npm run dev` refuses to serve it, while the build and the preview work. Read it with `readFileSync` in the config instead.
