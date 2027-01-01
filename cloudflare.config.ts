import { readFileSync } from 'node:fs';
import { bindings, defineConfig } from 'cf/config';
import github from './specs/fixtures/github.json' with { type: 'json' };
import * as entrypoint from './worker/index.ts' with { type: 'cf-worker' };

// Three modes: "dev" on a computer and in CI, then "staging" and "production", two separate applications online.
// Read, not imported: the Cloudflare plugin refuses to serve a file that this configuration imports.
const app = JSON.parse(readFileSync(new URL('./app.json', import.meta.url), 'utf8')) as { name: string };

export default defineConfig(({ mode }) => {
  const name = mode === 'production' ? app.name : `${app.name}-staging`;
  return {
    worker: {
      name,
      entrypoint,
      compatibilityDate: '2026-12-17',
      // No library can read the secrets by importing them: the shared deployment sets this too, here the tests see it.
      compatibilityFlags: ['disallow_importable_env'],
      assets: { notFoundHandling: 'single-page-application' },
      observability: { enabled: true },
      env: {
        // The first deployment creates the database, and every deployment applies the SQL files of migrations/.
        // The fixed id is the one of scripts/db.sh.
        DB: bindings.d1(mode === 'dev' ? { id: '00000000-0000-4000-8000-000000000000' } : { name: `${name}-db` }),
        // Online, SETUP_CODE and GITHUB_TOKEN are secrets set by hand in Cloudflare. They are never written here.
        // In dev mode, a fake GitHub and its fake key take their place.
        ...(mode === 'dev'
          ? {
              SETUP_CODE: bindings.text('local-setup-code'),
              GITHUB_TOKEN: bindings.text(github.key),
              GITHUB_FIXTURE: bindings.text(JSON.stringify(github)),
            }
          : {}),
      },
    },
  };
});
