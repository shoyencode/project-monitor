import { expect, test, vi } from 'vitest';
import fixture from '../../specs/fixtures/github.json' with { type: 'json' };
import { answerProject } from './answer';
import { readProject } from './project';
import { API, type GitHubFetch } from './projects';

const repository = {
  name: 'one',
  full_name: 'owner/one',
  html_url: 'https://github.com/owner/one',
  topics: ['agent-team'],
};
const issue = (number: number, extra = {}) => ({
  number,
  title: `Issue ${number}`,
  state: 'open',
  labels: [],
  html_url: `https://github.com/owner/one/issues/${number}`,
  ...extra,
});

/** A GitHub with one repository. */
function github(issues: () => Response, pulls = () => Response.json([]), found: object = repository) {
  return vi.fn<GitHubFetch>(async (url) => {
    if (url.includes('/user/repos')) return Response.json([found]);
    return url.includes('/pulls?') ? pulls() : issues();
  });
}

test('gives each issue and pull request its status', async () => {
  const closed = { state: 'closed' };
  const pull = { pull_request: { merged_at: null } };
  const get = github(() =>
    Response.json([
      issue(1),
      issue(2, { labels: [{ name: 'in-progress' }, { name: 'blocked' }] }),
      issue(3, { ...closed, state_reason: 'duplicate' }),
      issue(8, { ...closed, state_reason: null }),
      issue(4, pull),
      issue(5, { ...pull, draft: true }),
      issue(6, { ...pull, ...closed }),
      issue(7, { ...closed, pull_request: { merged_at: '2026-12-01T00:00:00Z' } }),
    ]),
  );
  const project = await readProject('one', 'key', get);
  expect(project?.items.map(({ status }) => status)).toEqual([
    'To do',
    'Blocked',
    'Not planned',
    'Done',
    'Open',
    'Draft',
    'Closed',
    'Merged',
  ]);
  expect(project).toMatchObject({ more: false, pullsHidden: false });
});

test('stops after 10 pages of a very large project and says so', async () => {
  const link = `<${API}/repos/owner/one/issues?page=2>; rel="next"`;
  const get = github(() => Response.json([issue(1)], { headers: { link } }));
  const project = await readProject('one', 'key', get);
  expect(project?.more).toBe(true);
  expect(get).toHaveBeenCalledTimes(12); // the repositories, 10 pages and the pull request permission
});

test('says when the key may not read pull requests, and not when GitHub limits the rate', async () => {
  const refused = (remaining: string) =>
    github(
      () => Response.json([]),
      () => new Response(null, { status: 403, headers: { 'x-ratelimit-remaining': remaining } }),
    );
  expect((await readProject('one', 'key', refused('10')))?.pullsHidden).toBe(true);
  expect((await readProject('one', 'key', refused('0')))?.pullsHidden).toBe(false);
});

test('reads the pull requests of a repository without issues', async () => {
  const off = { ...repository, has_issues: false };
  const merged = issue(1, { state: 'closed', merged_at: '2026-12-01T00:00:00Z' });
  const gone = () => new Response(null, { status: 410 });
  const project = await readProject(
    'one',
    'key',
    github(gone, () => Response.json([merged]), off),
  );
  expect(project?.items).toMatchObject([{ type: 'pull', status: 'Merged' }]);
  const refused = github(gone, () => new Response(null, { status: 403 }), off);
  expect(await readProject('one', 'key', refused)).toMatchObject({ items: [], pullsHidden: true });
});

test('answers for a project of the key only', async () => {
  const env = { GITHUB_TOKEN: fixture.key, GITHUB_FIXTURE: JSON.stringify(fixture) };
  expect((await answerProject('alpha', env)).status).toBe(200);
  expect((await answerProject('unknown', env)).status).toBe(404);
});
