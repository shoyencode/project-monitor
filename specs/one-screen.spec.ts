import type { Locator, Page } from '@playwright/test';
import { signIn } from './passkey';
import { checkAccessibility, expect, test } from './support';

/*
 * More projects than the fake GitHub holds: these tests answer for the server. The other dashboard tests drive the
 * real one.
 */

const PC = { width: 1366, height: 650 };
const PHONE = { width: 390, height: 760 };
const TITLE = 'Keep the notes of the phone and of the computer the same, without ever losing an edit made offline';

const issue = (number: number, title: string) => ({
  number,
  title,
  url: `https://github.com/owner/project/issues/${number}`,
});

/** Project `index` of a list of invented ones. The first has three current issues and a long name and title. */
function project(index: number) {
  const name = index === 1 ? 'project-1-with-a-name-far-too-long-for-the-column-it-is-shown-in' : `project-${index}`;
  const work =
    index === 1
      ? [issue(11, TITLE), issue(12, 'Second current issue'), issue(13, 'Third current issue')]
      : [issue(index * 100, `Current issue of project ${index}`)];
  return {
    name,
    url: `https://github.com/owner/${name}`,
    state: 'In progress',
    currentWork: work,
    done: 40 + index,
    left: 10 + index,
    pace: [1, 2, 3, 4, 5, 6, 7, 8],
  };
}

const waiting = (number: number) => ({
  repository: 'project-2',
  number,
  url: `https://github.com/owner/project-2/pull/${number}`,
  since: '2026-12-29T21:08:00.000Z',
});

/** Shows the dashboard of a signed-in page on a screen of this size, with this many projects and 2 waits. */
async function show(page: Page, size: typeof PC, count: number) {
  await page.setViewportSize(size);
  await page.unrouteAll();
  const projects = Array.from({ length: count }, (_, i) => project(i + 1));
  await page.route('**/api/projects', (route) => route.fulfill({ json: { projects } }));
  await page.route('**/api/waits/sync', (route) =>
    route.fulfill({ json: { waits: [waiting(5), waiting(7)], more: false } }),
  );
  await page.reload();
  await expect(page.getByRole('article')).toHaveCount(count);
  await expect(page.getByRole('link', { name: 'project-2 #7' })).toBeVisible();
}

const overflow = (page: Page) =>
  page.evaluate(() => ({
    down: document.documentElement.scrollHeight - window.innerHeight,
    sideways: document.documentElement.scrollWidth - window.innerWidth,
  }));

async function dashboard(page: Page, size: typeof PC, count: number) {
  await signIn(page);
  await show(page, size, count);
}

async function expectEntirelyOnScreen(parts: Locator[]) {
  for (const part of parts) await expect(part).toBeInViewport({ ratio: 1 });
}

async function expectFits(page: Page, count: number) {
  expect((await overflow(page)).down).toBeLessThanOrEqual(0);
  expect((await overflow(page)).sideways).toBeLessThanOrEqual(0);
  for (let index = 2; index <= count; index++) {
    const line = page.getByRole('article', { name: `project-${index}`, exact: true });
    await expectEntirelyOnScreen([
      line,
      line.getByRole('heading'),
      line.getByText('In progress', { exact: true }),
      line.getByRole('link', { name: `#${index * 100} Current issue of project ${index}` }),
      line.getByText(`${40 + index} done`),
      line.getByText(`${10 + index} left`),
    ]);
  }
}

async function expectBothThemes(page: Page) {
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    await checkAccessibility(page);
  }
}

test('Nine projects and what waits fit a small PC screen without scrolling', async ({ page }) => {
  await dashboard(page, PC, 9);
  await expectFits(page, 9);
  await expect(page.getByRole('heading', { name: 'Waiting for your approval (2)' })).toBeInViewport({ ratio: 1 });
  await expectEntirelyOnScreen([page.getByRole('region', { name: 'Pace of all projects' })]);
  for (let index = 2; index <= 9; index++) {
    const line = page.getByRole('article', { name: `project-${index}`, exact: true });
    const weeks = line.getByRole('list', { name: 'Issues finished per week' }).getByRole('listitem');
    await expect(weeks).toHaveCount(8);
    await expectEntirelyOnScreen([weeks.first(), weeks.last()]);
  }
  await expectBothThemes(page);
});

test('Eight projects and what waits fit a phone without scrolling', async ({ page }) => {
  await dashboard(page, PHONE, 8);
  await expectFits(page, 8);
  // The title stays on one line, with "History" and "Sign out" beside it.
  const middle = async (part: Locator) => {
    const { y = 0, height = 0 } = (await part.boundingBox()) ?? {};
    return { at: y + height / 2, height };
  };
  const heading = await middle(page.getByRole('heading', { level: 1, name: 'Projects' }));
  expect(heading.height).toBeLessThan(50);
  for (const part of [page.getByRole('link', { name: 'History' }), page.getByRole('button', { name: 'Sign out' })]) {
    expect(Math.abs((await middle(part)).at - heading.at)).toBeLessThan(12);
  }
  // The charts are not drawn on a phone, but their figures are still there to be read out.
  const weeks = page
    .getByRole('article', { name: 'project-2', exact: true })
    .getByRole('list', { name: 'Issues finished per week' });
  await expect(weeks.getByRole('listitem')).toHaveCount(8);
  expect((await weeks.boundingBox())?.height ?? 0).toBeLessThanOrEqual(1);
  await expectBothThemes(page);
});

test('More projects than a screen holds are all reached by scrolling down only', async ({ page }) => {
  await signIn(page);
  for (const size of [PC, PHONE]) {
    await show(page, size, 20);
    expect((await overflow(page)).down).toBeGreaterThan(0);
    expect((await overflow(page)).sideways).toBeLessThanOrEqual(0);
    const last = page.getByRole('article', { name: 'project-20' });
    await last.scrollIntoViewIfNeeded();
    await expect(last).toBeInViewport({ ratio: 1 });
    // One line each: the 20 projects take little more than one screen more.
    expect((await overflow(page)).down).toBeLessThan(size.height * 1.5);
  }
});

test('A project line shows its first current issue and how many more there are', async ({ page }) => {
  await dashboard(page, PC, 3);
  const line = page.getByRole('article', { name: /^project-1-/ });
  await expect(line.getByRole('link', { name: `#11 ${TITLE}` })).toBeVisible();
  await expect(line.getByText('+2 more')).toBeVisible();
  await expect(line.getByText('Second current issue')).toHaveCount(0);
});

test('A long name or title takes one line and is still read in full', async ({ page }) => {
  await signIn(page);
  for (const size of [PC, PHONE]) {
    await show(page, size, 2);
    const line = page.getByRole('article', { name: project(1).name });
    // Found by their full names, which is what a screen reader says.
    for (const name of [project(1).name, `#11 ${TITLE}`]) {
      const link = line.getByRole('link', { name, exact: true });
      const { height = 0 } = (await link.boundingBox()) ?? {};
      expect(height, name).toBeLessThan(32);
    }
    expect((await overflow(page)).sideways).toBeLessThanOrEqual(0);
  }
});

test('The keyboard goes through the dashboard in the order on screen', async ({ page }) => {
  await dashboard(page, PC, 2);
  const stops = [
    page.getByRole('link', { name: 'History' }),
    page.getByRole('button', { name: 'Sign out' }),
    page.getByRole('button', { name: 'Refresh' }),
    page.getByRole('link', { name: 'project-2 #5' }),
    page.getByRole('link', { name: 'project-2 #7' }),
    page.getByRole('link', { name: project(1).name, exact: true }),
    page.getByRole('link', { name: `#11 ${TITLE}` }),
    page.getByRole('link', { name: 'project-2', exact: true }),
    page.getByRole('link', { name: '#200 Current issue of project 2' }),
  ];
  let before = { x: -1, y: -1 };
  for (const stop of stops) {
    await page.keyboard.press('Tab');
    await expect(stop).toBeFocused();
    expect(await stop.evaluate((element) => getComputedStyle(element).outlineStyle)).not.toBe('none');
    // Each stop is lower than the one before, or further right on the same line.
    const box = await stop.boundingBox();
    const at = { x: box?.x ?? 0, y: (box?.y ?? 0) + (box?.height ?? 0) / 2 };
    expect(at.y > before.y + 12 || at.x > before.x).toBe(true);
    before = at;
  }
});
