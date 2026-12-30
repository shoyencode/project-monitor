import { expect, test, vi } from 'vitest';
import fixture from '../../specs/fixtures/github.json' with { type: 'json' };
import { answerProjects } from './answer';
import { API, type GitHubFetch, listRepositories, readAll } from './projects';

const repository = { name: 'one', full_name: 'owner/one', html_url: 'https://github.com/owner/one' };
const next = (url: string) => ({ headers: { link: `<${url}>; rel="next", <${url}>; rel="last"` } });

/** A GitHub with the given answers, one per address. */
function github(pages: Record<string, () => Response>) {
  return vi.fn<GitHubFetch>(async (url) => pages[url.slice(API.length)]?.() ?? new Response(null, { status: 404 }));
}

const REPOSITORIES = '/user/repos?affiliation=owner&per_page=100';

test('reads all the pages of a list', async () => {
  const get = github({
    [REPOSITORIES]: () => Response.json([repository], next(`${API}/more-repositories`)),
    '/more-repositories': () => Response.json([{ ...repository, name: 'two' }]),
  });
  expect((await listRepositories('key', get)).map(({ name }) => name)).toEqual(['one', 'two']);
  expect(get).toHaveBeenCalledTimes(2);
});

test('never sends the key outside GitHub', async () => {
  const get = github({ [REPOSITORIES]: () => Response.json([], next('https://example.test/steal')) });
  await readAll(REPOSITORIES, 'key', get);
  expect(get).toHaveBeenCalledTimes(1);
});

test('answers with the projects of the fixture, without the key', async () => {
  const response = await answerProjects({ GITHUB_TOKEN: fixture.key, GITHUB_FIXTURE: JSON.stringify(fixture) });
  const text = await response.text();
  expect(JSON.parse(text).projects).toHaveLength(4);
  expect(text).not.toContain(fixture.key);
});

test('says when the key is missing or refused, without repeating it', async () => {
  expect((await answerProjects({})).status).toBe(503);
  const refused = await answerProjects({ GITHUB_TOKEN: 'wrong-key', GITHUB_FIXTURE: JSON.stringify(fixture) });
  expect(refused.status).toBe(502);
  expect(await refused.text()).not.toContain('wrong-key');
});
