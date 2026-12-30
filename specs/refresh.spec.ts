import type { Page, Route } from '@playwright/test';
import { signIn } from './passkey';
import { checkAccessibility, expect, test } from './support';

/*
 * The browser's clock is moved by hand and starts on 30 December 2026 at 10:00. The fake GitHub never changes by
 * itself: what changes between two readings is added to the server's real answers.
 */
test.use({ timezoneId: 'UTC' });

const START = new Date('2026-12-30T10:00:00Z');
const PROJECTS = '**/api/projects';
const PROJECT = '**/api/projects/alpha';
const HISTORY = '**/api/history';
const SYNC = '**/api/waits/sync';

const stamp = (page: Page) => page.getByText(/^Updated at /);
const refresh = (page: Page) => page.getByRole('button', { name: 'Refresh', exact: true });
const waits = (page: Page) => page.getByRole('region', { name: 'Waiting for your approval' });
const card = (page: Page, name = 'alpha') => page.getByRole('article', { name });
const heading = (page: Page, name: string) => page.getByRole('heading', { level: 1, name });

/** Short real wait, for what must not happen. The browser's clock does not move with it. */
const settle = (page: Page) => page.waitForTimeout(500);

async function start(page: Page) {
  await page.clock.install({ time: START });
  await signIn(page);
  await dashboardRead(page);
}

async function dashboardRead(page: Page) {
  await expect(card(page)).toBeVisible();
  await expect(page.getByRole('status')).toHaveCount(0);
}

async function toHistory(page: Page) {
  await page.getByRole('link', { name: 'History' }).click();
  await expect(page.getByRole('listitem')).toHaveCount(50);
}

async function toProject(page: Page) {
  await card(page).getByRole('link', { name: 'alpha', exact: true }).click();
  await expect(page.getByRole('listitem')).toHaveCount(6);
}

async function toDashboard(page: Page) {
  await page.getByRole('link', { name: 'All projects' }).click();
  await dashboardRead(page);
}

/** The data requests made from now on. */
function requests(page: Page) {
  const seen: string[] = [];
  page.on('request', (request) => {
    const { pathname } = new URL(request.url());
    if (pathname.startsWith('/api/') && !pathname.startsWith('/api/auth/')) seen.push(pathname);
  });
  return {
    all: seen,
    count: (path: string) => seen.filter((one) => one === path).length,
    clear: () => seen.splice(0),
  };
}

/** The server's real answer, changed. */
// biome-ignore lint/suspicious/noExplicitAny: the answers of the server, as JSON.
const changed = (change: (answer: any) => void) => async (route: Route) => {
  const response = await route.fetch();
  const json = await response.json();
  change(json);
  await route.fulfill({ response, json });
};

/** Keeps the answers of the server back until released. */
async function hold(page: Page, ...addresses: string[]) {
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  for (const address of addresses) {
    await page.route(address, async (route) => {
      await held;
      await route.fallback();
    });
  }
  return () => release();
}

function setVisibility(page: Page, state: 'hidden' | 'visible') {
  return page.evaluate((value) => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => value });
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => value === 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
  }, state);
}

async function expectStamp(page: Page, time: string) {
  await expect(stamp(page)).toContainText(`Updated at ${time}`);
  await expect(stamp(page).locator('time')).toHaveAttribute('datetime', new RegExp(`^2026-12-30T${time}:`));
}

test('Each page says when it was read', async ({ page }) => {
  await start(page);
  await expectStamp(page, '10:00');
  await page.clock.fastForward('02:00');
  await toHistory(page);
  await expectStamp(page, '10:02');
  await toDashboard(page);
  await page.clock.fastForward('02:00');
  await toProject(page);
  await expectStamp(page, '10:04');
});

test('Refresh reads the open page again and shows what changed', async ({ page }) => {
  await start(page);
  await page.route(
    PROJECTS,
    changed((answer) => {
      answer.projects.find((project: { name: string }) => project.name === 'alpha').done = 7;
    }),
  );
  await page.route(
    SYNC,
    changed((answer) => {
      const url = 'https://github.com/owner/alpha/pull/999';
      answer.waits.push({ repository: 'alpha', number: 999, url, since: START.toISOString() });
    }),
  );
  await page.clock.fastForward('02:00');
  await refresh(page).click();
  await expect(card(page).getByText('7 done')).toBeVisible();
  await expect(waits(page).getByRole('link', { name: 'alpha #999' })).toBeVisible();
  await expectStamp(page, '10:02');
  await page.unroute(PROJECTS);
  await page.unroute(SYNC);

  await toHistory(page);
  await page.route(
    HISTORY,
    changed((answer) => {
      answer.events[0].title = 'Changed since';
    }),
  );
  const sent = requests(page);
  await page.clock.fastForward('02:00');
  await refresh(page).click();
  await expect(page.getByRole('link', { name: /Changed since/ })).toBeVisible();
  await expectStamp(page, '10:04');
  expect(sent.all).toContain('/api/waits/sync');

  await toDashboard(page);
  await toProject(page);
  await page.route(
    PROJECT,
    changed((answer) => {
      answer.items[0].title = 'Renamed since';
    }),
  );
  await page.clock.fastForward('02:00');
  await refresh(page).click();
  await expect(page.getByRole('link', { name: /Renamed since/ })).toBeVisible();
  await expectStamp(page, '10:06');
});

test('A visible page reads itself again every 5 minutes, and only the open page', async ({ page }) => {
  await start(page);
  const sent = requests(page);

  await page.clock.fastForward('04:00');
  await settle(page);
  expect(sent.all).toEqual([]);
  await page.clock.fastForward('01:05');
  await expect.poll(() => sent.count('/api/projects')).toBe(1);
  await expect.poll(() => sent.count('/api/waits/sync')).toBeGreaterThan(0);
  await expectStamp(page, '10:05');
  await page.clock.fastForward('05:05');
  await expect.poll(() => sent.count('/api/projects')).toBe(2);
  await expectStamp(page, '10:10');

  await toHistory(page);
  await expectStamp(page, '10:10');
  sent.clear();
  await page.clock.fastForward('05:05');
  await expect.poll(() => sent.count('/api/history')).toBe(1);
  expect(sent.count('/api/waits/sync')).toBeGreaterThan(0);
  await expectStamp(page, '10:15');
  expect(sent.count('/api/projects')).toBe(0);

  await toDashboard(page);
  await toProject(page);
  await expectStamp(page, '10:15');
  sent.clear();
  await page.clock.fastForward('05:05');
  await expect.poll(() => sent.count('/api/projects/alpha')).toBe(1);
  await expectStamp(page, '10:20');
  await settle(page);
  expect(sent.all).toEqual(['/api/projects/alpha']);
});

test('A hidden page reads nothing, and is read again when it comes back after 5 minutes', async ({ page }) => {
  await start(page);
  const sent = requests(page);
  for (const [open, address] of [
    [async () => {}, '/api/projects'],
    [() => toHistory(page), '/api/history'],
    [
      async () => {
        await toDashboard(page);
        await toProject(page);
      },
      '/api/projects/alpha',
    ],
  ] as const) {
    await open();
    await expect(stamp(page)).toBeVisible();
    await setVisibility(page, 'hidden');
    sent.clear();
    await page.clock.fastForward('01:00:00');
    await settle(page);
    expect(sent.all, `hidden, ${address}`).toEqual([]);
    const before = await stamp(page).locator('time').getAttribute('datetime');
    await setVisibility(page, 'visible');
    await expect.poll(() => sent.count(address), `back after an hour, ${address}`).toBe(1);
    await expect(stamp(page).locator('time')).not.toHaveAttribute('datetime', before ?? '');

    await setVisibility(page, 'hidden');
    sent.clear();
    await page.clock.fastForward('02:00');
    await setVisibility(page, 'visible');
    await settle(page);
    expect(sent.all, `back after 2 minutes, ${address}`).toEqual([]);
    await page.clock.fastForward('03:05');
    await expect.poll(() => sent.count(address), `5 minutes after the reading, ${address}`).toBe(1);
  }
});

test('Reading again keeps what is on screen, the filters and the keyboard position', async ({ page }) => {
  await start(page);
  const link = card(page).getByRole('link', { name: 'alpha', exact: true });
  await link.focus();
  const listed = await waits(page).getByRole('listitem').count();
  expect(listed).toBeGreaterThan(0);
  let release = await hold(page, PROJECTS, SYNC);
  let sent = requests(page);
  await page.clock.fastForward('05:05');
  await expect.poll(() => sent.count('/api/projects')).toBe(1);
  await expect(card(page)).toBeVisible();
  await expect(waits(page).getByRole('listitem')).toHaveCount(listed);
  await expect(page.getByText(/Loading/)).toHaveCount(0);
  release();
  await expectStamp(page, '10:05');
  await expect(link).toBeFocused();
  await page.unrouteAll({ behavior: 'wait' });

  await toHistory(page);
  release = await hold(page, HISTORY);
  sent = requests(page);
  await page.clock.fastForward('05:05');
  await expect.poll(() => sent.count('/api/history')).toBe(1);
  await expect(page.getByRole('listitem')).toHaveCount(50);
  await expect(page.getByText(/Loading/)).toHaveCount(0);
  release();
  await expectStamp(page, '10:10');
  await page.unrouteAll({ behavior: 'wait' });

  await toDashboard(page);
  const items = Array.from({ length: 120 }, (_, index) => ({
    number: index + 1,
    title: `Item ${index + 1}`,
    url: `https://github.com/owner/alpha/issues/${index + 1}`,
    type: 'issue',
    status: 'To do',
  }));
  const answer = { name: 'alpha', url: 'https://github.com/owner/alpha', items };
  await page.route(PROJECT, (route) => route.fulfill({ json: answer }));
  await card(page).getByRole('link', { name: 'alpha', exact: true }).click();
  const search = page.getByRole('searchbox', { name: 'Search' });
  const type = page.getByRole('combobox', { name: 'Type' });
  const status = page.getByRole('combobox', { name: 'Status' });
  await type.selectOption('issue');
  await status.selectOption('To do');
  await search.fill('item');
  await page.getByRole('button', { name: 'Show more' }).click();
  await expect(page.getByRole('listitem')).toHaveCount(100);
  await search.focus();
  answer.items = items.map((item) => (item.number === 1 ? { ...item, title: 'Item renamed' } : item));
  release = await hold(page, PROJECT);
  sent = requests(page);
  await page.clock.fastForward('05:05');
  await expect.poll(() => sent.count('/api/projects/alpha')).toBe(1);
  await expect(page.getByRole('listitem')).toHaveCount(100);
  await expect(page.getByText(/Loading/)).toHaveCount(0);
  release();
  await expect(page.getByRole('link', { name: /Item renamed/ })).toBeVisible();
  await expect(page.getByRole('listitem')).toHaveCount(100);
  await expect(search).toHaveValue('item');
  await expect(type).toHaveValue('issue');
  await expect(status).toHaveValue('To do');
  await expect(search).toBeFocused();
});

test('A reading that fails keeps the data and its time, and says so', async ({ page }) => {
  await start(page);
  const failed = page.getByRole('alert').filter({ hasText: /^Could not update\./ });
  const listed = await waits(page).getByRole('listitem').count();
  expect(listed).toBeGreaterThan(0);

  await page.route(PROJECTS, (route) => route.abort());
  await page.route(SYNC, (route) => route.abort());
  await page.clock.fastForward('05:05');
  await expect(failed).toBeVisible();
  await expect(card(page)).toBeVisible();
  await expect(waits(page).getByRole('listitem')).toHaveCount(listed);
  await expectStamp(page, '10:00');
  await checkAccessibility(page);
  await page.unroute(PROJECTS);
  await page.unroute(SYNC);
  await refresh(page).click();
  await expect(failed).toHaveCount(0);
  await expectStamp(page, '10:05');

  for (const [open, address, data] of [
    [() => toHistory(page), HISTORY, 50],
    [
      async () => {
        await toDashboard(page);
        await toProject(page);
      },
      PROJECT,
      6,
    ],
  ] as const) {
    await open();
    const before = await stamp(page).textContent();
    await page.route(address, (route) => route.fulfill({ status: 502, json: { error: 'GitHub could not be read.' } }));
    await page.clock.fastForward('05:05');
    await expect(failed).toBeVisible();
    await expect(page.getByRole('listitem')).toHaveCount(data);
    await expect(stamp(page)).toHaveText(before ?? '');
    await page.unroute(address);
    await refresh(page).click();
    await expect(failed).toHaveCount(0);
    await expect(stamp(page)).not.toHaveText(before ?? '');
  }

  // A day later, the time alone would mislead.
  await page.route(PROJECT, (route) => route.abort());
  await page.clock.fastForward('24:00:00');
  await expect(failed).toBeVisible();
  await expect(stamp(page)).toContainText(/Updated at 30 Dec.*10:\d\d/);
});

test('A page is never read twice at the same time', async ({ page }) => {
  await start(page);
  for (const [open, pattern, address] of [
    [async () => {}, PROJECTS, '/api/projects'],
    [() => toHistory(page), HISTORY, '/api/history'],
    [
      async () => {
        await toDashboard(page);
        await toProject(page);
      },
      PROJECT,
      '/api/projects/alpha',
    ],
  ] as const) {
    await open();
    await expect(refresh(page)).toBeVisible();
    const release = await hold(page, pattern);
    const sent = requests(page);
    await refresh(page).click();
    await expect.poll(() => sent.count(address)).toBe(1);
    // Sent to the button even if it is disabled meanwhile.
    await refresh(page).dispatchEvent('click');
    await page.clock.fastForward('05:05');
    await settle(page);
    expect(sent.count(address), address).toBe(1);
    release();
    await page.unrouteAll({ behavior: 'wait' });
    await expect(page.getByRole('status').filter({ hasText: /Loading|Checking/ })).toHaveCount(0);
  }
});

test('Reading again after the session ended shows the sign-in screen', async ({ page }) => {
  await start(page);
  const signInButton = page.getByRole('button', { name: 'Sign in with a passkey' });
  const again = async () => {
    await signInButton.click();
    await expect(heading(page, 'Projects')).toBeVisible();
  };

  await page.context().clearCookies();
  await refresh(page).click();
  await expect(signInButton).toBeVisible();

  await again();
  await page.goto('/');
  await dashboardRead(page);
  await toHistory(page);
  await page.context().clearCookies();
  await refresh(page).click();
  await expect(signInButton).toBeVisible();

  await again();
  await page.goto('/');
  await dashboardRead(page);
  await toProject(page);
  await page.context().clearCookies();
  await page.clock.fastForward('05:05');
  await expect(signInButton).toBeVisible();
});

test('The time and Refresh are accessible, fit the screen and stay out of the lists', async ({ page }) => {
  await start(page);
  for (const open of [
    async () => {},
    () => toHistory(page),
    async () => {
      await toDashboard(page);
      await toProject(page);
    },
  ]) {
    await open();
    await expect(refresh(page)).toBeVisible();
    await expect(stamp(page)).toBeVisible();
    await expect(page.getByRole('status').filter({ hasText: 'Updated at' })).toHaveCount(0);
    for (const list of [page.getByRole('listitem'), page.getByRole('article'), waits(page)]) {
      await expect(list.getByRole('button', { name: 'Refresh' })).toHaveCount(0);
    }
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme });
      await checkAccessibility(page);
    }
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  }
});
