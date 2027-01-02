import type { Page, Route } from '@playwright/test';
import { signIn } from './passkey';
import { checkAccessibility, expect, test } from './support';

/*
 * The browser's clock is moved by hand and starts on 30 December 2026 at 14:00 for the device, which is in Paris:
 * 13:00 UTC. The fake GitHub never changes by
 * itself: what changes between two readings is added to the server's real answers.
 */
test.use({ timezoneId: 'Europe/Paris' });

const START = new Date('2026-12-30T13:00:00Z');
const PROJECTS = '**/api/projects';
const PROJECT = '**/api/projects/alpha';
const HISTORY = '**/api/history';
const SYNC = '**/api/waits/sync';

const stamp = (page: Page) => page.getByText(/^Updated at /);
const refresh = (page: Page) => page.getByRole('button', { name: 'Refresh', exact: true });
const waits = (page: Page) => page.getByRole('region', { name: 'Waiting for your approval' });
const card = (page: Page, name = 'alpha') => page.getByRole('article', { name });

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

/** The history is read by pages: a very tall screen holds all its lines at once. */
async function toHistory(page: Page) {
  await page.setViewportSize({ width: page.viewportSize()?.width ?? 1280, height: 3000 });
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

/** The time of the device, in 24 hours and nothing else, and the same moment in the `datetime`. */
async function expectStamp(page: Page, time: string) {
  await expect(stamp(page)).toHaveText(`Updated at ${time}`);
  const [hours, minutes] = time.split(':');
  const utc = `2026-12-30T${Number(hours) - 1}:${minutes}:`;
  await expect(stamp(page).locator('time')).toHaveAttribute('datetime', new RegExp(`^${utc}`));
}

test('Each page says when it was read', async ({ page }) => {
  await start(page);
  await expectStamp(page, '14:00');
  await page.clock.fastForward('02:00');
  await toHistory(page);
  await expectStamp(page, '14:02');
  await toDashboard(page);
  await page.clock.fastForward('02:00');
  await toProject(page);
  await expectStamp(page, '14:04');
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
  await expectStamp(page, '14:02');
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
  await expectStamp(page, '14:04');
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
  await expectStamp(page, '14:06');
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
  await expectStamp(page, '14:05');
  expect(new Set(sent.all)).toEqual(new Set(['/api/projects', '/api/waits/sync']));
  await page.clock.fastForward('05:05');
  await expect.poll(() => sent.count('/api/projects')).toBe(2);
  await expectStamp(page, '14:10');

  await toHistory(page);
  await expectStamp(page, '14:10');
  sent.clear();
  await page.clock.fastForward('05:05');
  await expect.poll(() => sent.count('/api/history')).toBe(1);
  expect(sent.count('/api/waits/sync')).toBeGreaterThan(0);
  await expectStamp(page, '14:15');
  expect(new Set(sent.all)).toEqual(new Set(['/api/history', '/api/waits/sync']));

  await toDashboard(page);
  await toProject(page);
  await expectStamp(page, '14:15');
  sent.clear();
  await page.clock.fastForward('05:05');
  await expect.poll(() => sent.count('/api/projects/alpha')).toBe(1);
  await expectStamp(page, '14:20');
  await settle(page);
  expect(sent.all).toEqual(['/api/projects/alpha']);

  // The 5 minutes count from the last reading, also when it was asked for.
  for (const [open, address] of [
    [async () => {}, '/api/projects/alpha'],
    [() => toDashboard(page), '/api/projects'],
    [() => toHistory(page), '/api/history'],
  ] as const) {
    await open();
    await expect(stamp(page)).toBeVisible();
    await page.clock.fastForward('04:00');
    const before = await stamp(page).locator('time').getAttribute('datetime');
    await refresh(page).click();
    await expect(stamp(page).locator('time')).not.toHaveAttribute('datetime', before ?? '');
    await settle(page);
    sent.clear();
    await page.clock.fastForward('02:00');
    await settle(page);
    expect(sent.all, `2 minutes after Refresh, ${address}`).toEqual([]);
    await page.clock.fastForward('03:05');
    await expect.poll(() => sent.count(address), `5 minutes after Refresh, ${address}`).toBe(1);
  }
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
    if (address === '/api/projects') await expect.poll(() => sent.count('/api/waits/sync')).toBeGreaterThan(0);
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
  const screen = page.viewportSize() ?? { width: 1280, height: 720 };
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
  await expectStamp(page, '14:05');
  await expect(link).toBeFocused();
  await page.unrouteAll({ behavior: 'wait' });

  await toHistory(page);
  const event = page.getByRole('listitem').getByRole('link').first();
  await event.focus();
  release = await hold(page, HISTORY);
  sent = requests(page);
  await page.clock.fastForward('05:05');
  await expect.poll(() => sent.count('/api/history')).toBe(1);
  await expect(page.getByRole('listitem')).toHaveCount(50);
  await expect(page.getByText(/Loading/)).toHaveCount(0);
  release();
  await expectStamp(page, '14:10');
  await expect(event).toBeFocused();
  await page.unrouteAll({ behavior: 'wait' });

  await toDashboard(page);
  // Back to the usual screen after the history's tall one: the 120 items below take several pages.
  await page.setViewportSize(screen);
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
  // A page holds what fits the window: the first one says how much that is.
  await expect(page.getByRole('status').filter({ hasText: /^1–\d+ of 120$/ })).toBeVisible();
  const size = await page.getByRole('listitem').count();
  await page.getByRole('button', { name: 'Older' }).click();
  const secondPage = page.getByRole('status').filter({ hasText: `${size + 1}–${2 * size} of 120` });
  await expect(secondPage).toBeVisible();
  await search.focus();
  answer.items = items.map((item) => (item.number === size + 1 ? { ...item, title: 'Item renamed' } : item));
  release = await hold(page, PROJECT);
  sent = requests(page);
  await page.clock.fastForward('05:05');
  await expect.poll(() => sent.count('/api/projects/alpha')).toBe(1);
  await expect(page.getByRole('listitem')).toHaveCount(size);
  await expect(page.getByText(/Loading/)).toHaveCount(0);
  release();
  await expect(page.getByRole('link', { name: /Item renamed/ })).toBeVisible();
  await expect(page.getByRole('listitem')).toHaveCount(size);
  await expect(secondPage).toBeVisible();
  await expect(search).toHaveValue('item');
  await expect(type).toHaveValue('issue');
  await expect(status).toHaveValue('To do');
  await expect(search).toBeFocused();
  await page.unrouteAll({ behavior: 'wait' });

  // Reading asked for with the keyboard: the focus stays on Refresh, during and after.
  await page.route(PROJECT, (route) => route.fulfill({ json: answer }));
  const pressRefresh = async (pattern: string, address: string) => {
    await page.clock.fastForward('01:00');
    const before = await stamp(page).locator('time').getAttribute('datetime');
    const done = await hold(page, pattern);
    const made = requests(page);
    await refresh(page).focus();
    await page.keyboard.press('Enter');
    await expect.poll(() => made.count(address)).toBe(1);
    await settle(page);
    await expect(refresh(page), `during, ${address}`).toBeFocused();
    done();
    await expect(stamp(page).locator('time')).not.toHaveAttribute('datetime', before ?? '');
    await expect(refresh(page), `after, ${address}`).toBeFocused();
  };
  await pressRefresh(PROJECT, '/api/projects/alpha');
  await expect(page.getByRole('listitem')).toHaveCount(size);
  await expect(secondPage).toBeVisible();
  await expect(search).toHaveValue('item');
  await expect(type).toHaveValue('issue');
  await expect(status).toHaveValue('To do');
  await page.unrouteAll({ behavior: 'wait' });
  await toDashboard(page);
  await pressRefresh(PROJECTS, '/api/projects');
  await page.unrouteAll({ behavior: 'wait' });
  await toHistory(page);
  await pressRefresh(HISTORY, '/api/history');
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
  await expectStamp(page, '14:00');
  await checkAccessibility(page);
  await page.unroute(PROJECTS);
  await page.unroute(SYNC);
  await refresh(page).click();
  await expect(failed).toHaveCount(0);
  await expectStamp(page, '14:05');
  await page.route(SYNC, (route) => route.abort());
  await page.clock.fastForward('05:05');
  await expect(waits(page).getByText(/could not be read/)).toBeVisible();
  await expect(waits(page).getByRole('listitem')).toHaveCount(listed);
  await page.unroute(SYNC);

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

  // A failure also goes away with a reading that was not asked for.
  await page.route(PROJECT, (route) => route.abort());
  await page.clock.fastForward('05:05');
  await expect(failed).toBeVisible();
  await page.unroute(PROJECT);
  await page.clock.fastForward('05:05');
  await expect(failed).toHaveCount(0);

  // A day later, the time alone would mislead.
  for (const [open, address] of [
    [async () => {}, PROJECT],
    [() => toDashboard(page), PROJECTS],
    [() => toHistory(page), HISTORY],
  ] as const) {
    await open();
    await expect(stamp(page)).toBeVisible();
    await page.clock.fastForward('01:00');
    const before = await stamp(page).locator('time').getAttribute('datetime');
    await refresh(page).click();
    await expect(stamp(page).locator('time')).not.toHaveAttribute('datetime', before ?? '');
    await expect(stamp(page)).toHaveText(/^Updated at 14:\d\d$/);
    await page.route(address, (route) => route.abort());
    await page.clock.fastForward('24:00:00');
    await expect(failed).toBeVisible();
    await expect(stamp(page)).toHaveText(/^Updated at \d{1,2} (Dec|Jan).*14:\d\d$/);
    await page.unroute(address);
  }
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
    const release = await hold(page, pattern, ...(pattern === PROJECTS ? [SYNC] : []));
    const sent = requests(page);
    await refresh(page).click();
    await expect.poll(() => sent.count(address)).toBe(1);
    await refresh(page).dispatchEvent('click');
    await setVisibility(page, 'hidden');
    await page.clock.fastForward('05:05');
    await setVisibility(page, 'visible');
    await page.clock.fastForward('05:05');
    await settle(page);
    expect(sent.count(address), address).toBe(1);
    // The waits may be read at the same time as the projects, or after them.
    expect(sent.count('/api/waits/sync'), 'waits').toBeLessThanOrEqual(1);
    release();
    await page.unrouteAll({ behavior: 'wait' });
    await expect(page.getByRole('status').filter({ hasText: /Loading|Checking/ })).toHaveCount(0);
  }

  // The waits of the dashboard are never read twice at once either.
  await toDashboard(page);
  const release = await hold(page, SYNC);
  const sent = requests(page);
  await refresh(page).click();
  await expect.poll(() => sent.count('/api/waits/sync')).toBe(1);
  await refresh(page).dispatchEvent('click');
  await page.clock.fastForward('05:05');
  await settle(page);
  expect(sent.count('/api/waits/sync')).toBe(1);
  release();
});

test('Reading again after the session ended shows the sign-in screen', async ({ page }) => {
  await start(page);
  const signInButton = page.getByRole('button', { name: 'Sign in with a passkey' });
  const again = async () => {
    await signInButton.click();
    await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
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
    const live = page.locator('[aria-live], [role="status"], [role="alert"], output');
    await expect(live.filter({ hasText: 'Updated at' })).toHaveCount(0);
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
