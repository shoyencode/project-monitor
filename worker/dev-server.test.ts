import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { expect, test } from 'vitest';

// `npm run dev` is not run by any other check: the build and the preview do not restrict which files are served.
test('the development server starts and serves app.json to the interface', { timeout: 60_000 }, async () => {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const server = await createServer({ root, mode: 'dev', logLevel: 'silent', server: { middlewareMode: true } });
  try {
    const module = await server.environments.client?.transformRequest('/app.json?import');
    expect(module?.code).toContain('project-monitor');
  } finally {
    await server.close();
  }
});
