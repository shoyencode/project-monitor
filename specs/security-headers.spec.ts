import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Page } from '@playwright/test';
import { addAuthenticator, registerDevice } from './passkey';
import { checkAccessibility, expect, test } from './support';

const PAGES = ['/', '/#/-/history', '/#/alpha', '/any/other/address'];
const heading = (page: Page, name: string) => page.getByRole('heading', { level: 1, name });

/** The directives of a policy: name, then values. */
function directives(policy = '') {
  return new Map(
    policy.split(';').map((part) => {
      const [name = '', ...values] = part.trim().split(/\s+/);
      return [name, values.join(' ')] as const;
    }),
  );
}

function expectHeaders(headers: Record<string, string>, address: string) {
  expect(headers['x-content-type-options'], address).toBe('nosniff');
  expect(directives(headers['content-security-policy']).get('frame-ancestors'), address).toBe("'none'");
}

/** Keeps every refusal of the browser to load or run something because of the policy. */
async function collectViolations(page: Page) {
  const violations: string[] = [];
  await page.exposeFunction('reportViolation', (violation: string) => violations.push(violation));
  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (event) => {
      (window as unknown as { reportViolation(text: string): void }).reportViolation(
        `${event.violatedDirective} ${event.blockedURI}`,
      );
    });
  });
  return violations;
}

test('A script written into a page does not run', async ({ page }) => {
  for (const address of PAGES) {
    await page.goto(address);
    await page.reload();
    const ran = await page.evaluate(() => {
      const script = document.createElement('script');
      script.textContent = 'document.documentElement.dataset.injected = "yes"';
      document.body.append(script);
      return document.documentElement.dataset.injected ?? 'no';
    });
    expect(ran, address).toBe('no');
  }
});

test('Every page and every API answer forbids type guessing and framing', async ({ page, request }) => {
  for (const address of [...PAGES, '/logo.svg', '/manifest.webmanifest']) {
    expectHeaders((await request.get(address)).headers(), address);
  }

  const api = [
    '/api/health',
    '/api/auth/session',
    '/api/projects',
    '/api/history',
    '/api/projects/alpha',
    '/api/nothing',
  ];
  for (const address of api) expectHeaders((await request.get(address)).headers(), `signed out ${address}`);
  expectHeaders((await request.post('/api/waits/sync')).headers(), 'signed out /api/waits/sync');

  await addAuthenticator(page);
  await page.goto('/');
  await registerDevice(page);
  await expect(heading(page, 'Projects')).toBeVisible();
  for (const address of api) expectHeaders((await page.request.get(address)).headers(), `signed in ${address}`);
});

test('Another page cannot show the application in a frame', async ({ page }) => {
  // A stranger's page: its own server, so its own origin, and no policy of its own that could block the frame.
  const stranger = createServer((_request, response) => {
    response.setHeader('content-type', 'text/html');
    response.end('<!doctype html><title>Stranger</title><iframe src="http://localhost:4173/" title="framed"></iframe>');
  });
  await new Promise<void>((resolve) => stranger.listen(0, '127.0.0.1', resolve));
  try {
    await page.goto(`http://127.0.0.1:${(stranger.address() as AddressInfo).port}/`);
    await page.waitForLoadState('networkidle');
    await expect(page.frameLocator('iframe').getByRole('button', { name: 'Sign in with a passkey' })).toHaveCount(0);
  } finally {
    stranger.closeAllConnections();
    stranger.close();
  }
});

test('Sign-in, the dashboard, a project and History work under the policy', async ({ page }) => {
  const violations = await collectViolations(page);
  await addAuthenticator(page);
  const response = await page.goto('/');
  expect(directives(response?.headers()['content-security-policy']).size).toBeGreaterThan(1);
  await registerDevice(page);
  await expect(heading(page, 'Projects')).toBeVisible();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.getByRole('button', { name: 'Sign in with a passkey' }).click();
  await expect(heading(page, 'Projects')).toBeVisible();

  for (const [name, title] of [
    ['History', 'History'],
    ['All projects', 'Projects'],
    ['alpha', 'alpha'],
  ] as const) {
    await page.getByRole('link', { name, exact: true }).click();
    await expect(heading(page, title)).toBeVisible();
    await expect(page.getByRole('status').filter({ hasText: /Loading|Checking/ })).toHaveCount(0);
    await checkAccessibility(page);
  }
  expect(violations).toEqual([]);
});
