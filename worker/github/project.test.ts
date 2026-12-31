import { expect, test, vi } from 'vitest';
import fixture from '../../specs/fixtures/github.json' with { type: 'json' };
import { answerProject } from './answer';
import { readProject } from './project';
import type { GitHubFetch } from './projects';

const repository = {
  name: 'one',
  full_name: 'owner/one',
  html_url: 'https://github.com/owner/one',
  topics: ['agent-team'],
};
const node = (number: number, extra = {}) => ({
  number,
  title: `Item ${number}`,
  url: `https://github.com/owner/one/issues/${number}`,
  state: 'OPEN',
  ...extra,
});
const issue = (number: number, extra = {}) => node(number, { stateReason: null, labels: { nodes: [] }, ...extra });

type Item = ReturnType<typeof node>;
type Lists = { issues?: Item[]; pulls?: Item[] };

/**
 * A GitHub with one repository. It serves the lists as GitHub pages them, 100 at a time and newest first. `probe`
 * answers whether pull requests may be read.
 */
function github({ issues = [], pulls = [] }: Lists = {}, probe = () => new Response(), found: object = repository) {
  const all = { issues, pullRequests: pulls };
  return vi.fn<GitHubFetch>(async (url, { body }) => {
    if (url.includes('/user/repos')) return Response.json([found]);
    if (url.includes('/pulls?')) return probe();
    const { query, variables } = JSON.parse(body as string);
    const answered = Object.entries(all)
      .filter(([list]) => query.includes(`${list}(`))
      .map(([list, items]) => {
        const sorted = [...items].sort((a, b) => b.number - a.number);
        const start = Number(variables[list] ?? 0);
        const pageInfo = { hasNextPage: start + 100 < sorted.length, endCursor: String(start + 100) };
        return [list, { pageInfo, nodes: sorted.slice(start, start + 100) }];
      });
    return Response.json({ data: { repository: Object.fromEntries(answered) } });
  });
}

/** `count` items numbered from `first`, every `step`. */
const many = (count: number, first = 1, step = 1) =>
  Array.from({ length: count }, (_, index) => node(first + index * step));

const queries = (get: ReturnType<typeof github>) =>
  get.mock.calls.flatMap(([url, { body }]) => (url.endsWith('/graphql') ? [JSON.parse(body as string).query] : []));

test('gives each issue and pull request its status, newest first', async () => {
  const closed = { state: 'CLOSED' };
  const labels = { nodes: [{ name: 'in-progress' }, { name: 'blocked' }] };
  const get = github({
    issues: [
      issue(9, { labels: { nodes: [{ name: 'in-progress' }] } }),
      issue(1),
      issue(2, { labels }),
      issue(3, { ...closed, stateReason: 'DUPLICATE' }),
      issue(4, { ...closed, stateReason: 'NOT_PLANNED' }),
      issue(8, closed),
    ],
    pulls: [node(5, { isDraft: false }), node(6, { isDraft: true }), node(7, closed), node(10, { state: 'MERGED' })],
  });
  const project = await readProject('one', 'key', get);
  expect(project?.items.map(({ number, type, status }) => [number, type, status])).toEqual([
    [10, 'pull', 'Merged'],
    [9, 'issue', 'In progress'],
    [8, 'issue', 'Done'],
    [7, 'pull', 'Closed'],
    [6, 'pull', 'Draft'],
    [5, 'pull', 'Open'],
    [4, 'issue', 'Not planned'],
    [3, 'issue', 'Not planned'],
    [2, 'issue', 'Blocked'],
    [1, 'issue', 'To do'],
  ]);
  expect(project).toMatchObject({ more: false, pullsHidden: false });
});

test('reads through GraphQL only what the page needs, and no text', async () => {
  const get = github({ issues: [issue(1)] });
  await readProject('one', 'key', get);
  const [query] = queries(get);
  expect(query).not.toMatch(/body/i);
  const rest = get.mock.calls.filter(([url]) => url.includes('/repos/'));
  expect(rest.map(([, init]) => init.method)).toEqual(['HEAD']); // the permission, the only REST request of a repository
});

test('keeps the 1000 newest of a very large project, within 50 requests, and says there are more', async () => {
  const get = github({ issues: many(1500, 1, 2), pulls: many(1500, 2, 2) });
  const project = await readProject('one', 'key', get);
  expect(project?.items.map(({ number }) => number)).toEqual(Array.from({ length: 1000 }, (_, i) => 3000 - i));
  expect(project?.more).toBe(true);
  expect(get.mock.calls.length).toBeLessThanOrEqual(50);
  expect(get).toHaveBeenCalledTimes(8); // the repositories, the permission and 6 pages
});

test('leaves a list whose next pages can only hold older items', async () => {
  // 1,000 recent issues above 1,000 old pull requests: the worst case for the number of requests.
  const get = github({ issues: many(1000, 1001), pulls: many(1000) });
  const project = await readProject('one', 'key', get);
  expect(project?.items.at(-1)).toMatchObject({ number: 1001, type: 'issue' });
  expect(project?.more).toBe(true);
  expect(queries(get).filter((query) => query.includes('pullRequests('))).toHaveLength(5);
  expect(get).toHaveBeenCalledTimes(12);
});

test('reads all of a project of 1000 items, and says nothing is left', async () => {
  const get = github({ issues: many(700), pulls: many(300, 701) });
  const project = await readProject('one', 'key', get);
  expect(project?.items).toHaveLength(1000);
  expect(project?.more).toBe(false);
  expect(get).toHaveBeenCalledTimes(9); // the repositories, the permission and 7 pages
});

test('lists the issues when the key may not read pull requests, and not when GitHub limits the rate', async () => {
  const refused = (remaining: string) =>
    github(
      { issues: [issue(1)] },
      () => new Response(null, { status: 403, headers: { 'x-ratelimit-remaining': remaining } }),
    );
  const hidden = refused('10');
  expect(await readProject('one', 'key', hidden)).toMatchObject({ items: [{ number: 1 }], pullsHidden: true });
  expect(queries(hidden).join()).not.toContain('pullRequests(');
  expect((await readProject('one', 'key', refused('0')))?.pullsHidden).toBe(false);
});

test('reads the pull requests of a repository without issues', async () => {
  const off = { ...repository, has_issues: false };
  const get = github({ pulls: [node(1, { state: 'MERGED' })] }, undefined, off);
  expect((await readProject('one', 'key', get))?.items).toMatchObject([{ type: 'pull', status: 'Merged' }]);
  expect(queries(get).join()).not.toContain('issues(');
  const refused = github({}, () => new Response(null, { status: 403 }), off);
  expect(await readProject('one', 'key', refused)).toMatchObject({ items: [], pullsHidden: true });
  expect(queries(refused)).toEqual([]);
});

test('answers for a project of the key only', async () => {
  const env = { GITHUB_TOKEN: fixture.key, GITHUB_FIXTURE: JSON.stringify(fixture) };
  expect((await answerProject('alpha', env)).status).toBe(200);
  expect((await answerProject('unknown', env)).status).toBe(404);
  // The tool is followed; a repository of the fixture without the topic is not.
  const other = fixture.unfollowed.repositories[0]?.name as string;
  expect((await answerProject(other, env)).status).toBe(404);
});
