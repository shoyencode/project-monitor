import { expect, test, vi } from 'vitest';
import fixture from '../../specs/fixtures/github.json' with { type: 'json' };
import { answerProjects } from './answer';
import { API, type GitHubFetch, listProjects } from './projects';

const issue = (number: number, extra = {}) => ({
  number,
  title: `Issue ${number}`,
  state: 'open',
  labels: [],
  html_url: `https://github.com/owner/one/issues/${number}`,
  ...extra,
});
const repository = { name: 'one', full_name: 'owner/one', html_url: 'https://github.com/owner/one' };
const next = (url: string) => ({ headers: { link: `<${url}>; rel="next", <${url}>; rel="last"` } });

/** A GitHub with the given answers, one per address. */
function github(pages: Record<string, () => Response>) {
  return vi.fn<GitHubFetch>(async (url) => pages[url.slice(API.length)]?.() ?? new Response(null, { status: 404 }));
}

const REPOSITORIES = '/user/repos?affiliation=owner&per_page=100';
const ISSUES = '/repos/owner/one/issues?state=all&per_page=100';

test('reads all the pages of repositories and issues', async () => {
  const get = github({
    [REPOSITORIES]: () => Response.json([repository], next(`${API}/more-repositories`)),
    '/more-repositories': () => Response.json([{ ...repository, name: 'two', has_issues: false }]),
    [ISSUES]: () => Response.json([issue(1)], next(`${API}/more-issues`)),
    '/more-issues': () => Response.json([issue(2)]),
  });
  const projects = await listProjects('key', get);
  expect(projects.map(({ name, left, state }) => [name, left, state])).toEqual([
    ['one', 2, 'To do'],
    ['two', 0, 'Done'],
  ]);
  expect(get).toHaveBeenCalledTimes(4);
});

test('never sends the key outside GitHub', async () => {
  const get = github({ [REPOSITORIES]: () => Response.json([], next('https://example.test/steal')) });
  await listProjects('key', get);
  expect(get).toHaveBeenCalledTimes(1);
});

test('counts neither pull requests nor issues closed as not planned, and puts blocked first', async () => {
  const issues = [
    issue(1, { labels: [{ name: 'in-progress' }] }),
    issue(2, { labels: [{ name: 'blocked' }] }),
    issue(3, { state: 'closed', state_reason: 'completed' }),
    issue(4, { state: 'closed', state_reason: 'not_planned' }),
    issue(5, { pull_request: {}, labels: [{ name: 'in-progress' }] }),
  ];
  const get = github({
    [REPOSITORIES]: () => Response.json([repository]),
    [ISSUES]: () => Response.json(issues),
  });
  expect(await listProjects('key', get)).toEqual([
    {
      name: 'one',
      url: repository.html_url,
      state: 'Blocked',
      currentWork: [{ number: 1, title: 'Issue 1', url: issues[0]?.html_url }],
      done: 1,
      left: 2,
    },
  ]);
});

test('answers with the projects of the fixture, without the key', async () => {
  const response = await answerProjects({ GITHUB_TOKEN: fixture.key, GITHUB_FIXTURE: JSON.stringify(fixture) });
  const text = await response.text();
  expect(JSON.parse(text).projects).toHaveLength(3);
  expect(text).not.toContain(fixture.key);
});

test('says when the key is missing or refused, without repeating it', async () => {
  expect((await answerProjects({})).status).toBe(503);
  const refused = await answerProjects({ GITHUB_TOKEN: 'wrong-key', GITHUB_FIXTURE: JSON.stringify(fixture) });
  expect(refused.status).toBe(502);
  expect(await refused.text()).not.toContain('wrong-key');
});
