import { bindings, defineConfig } from 'cf/config';
import app from './app.json' with { type: 'json' };
import * as entrypoint from './worker/index.ts' with { type: 'cf-worker' };

// Three modes: "dev" on a computer and in CI, then "staging" and "production", two separate applications online.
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
        // Online, SETUP_CODE is a secret set by hand in Cloudflare. It is never written here.
        ...(mode === 'dev' ? { SETUP_CODE: bindings.text('local-setup-code') } : {}),
      },
    },
  };
});
