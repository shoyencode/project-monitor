import type { WaitStore } from '../data/waits';
import { fixtureFetch } from './fixture';
import { readHistory } from './history';
import { readOverview } from './overview';
import { readProject } from './project';
import { GitHubError, type GitHubFetch } from './projects';
import { readToolWaits } from './tool-waits';
import { waitingSince } from './wait-rule';
import { syncWaits } from './waits';

/**
 * GITHUB_TOKEN is a secret set by hand online: it can be missing. GITHUB_FIXTURE, only set in dev mode, is the
 * content of specs/fixtures/github.json.
 * Both come from the env of the request, as the Worker cannot import env.
 */
export type GitHubBindings = { GITHUB_TOKEN?: string; GITHUB_FIXTURE?: string };

const failure = (error: string, status: number) => Response.json({ error }, { status });

/** Calls GitHub with the key, and turns what goes wrong into a sentence for the reader. */
async function answer(
  { GITHUB_TOKEN, GITHUB_FIXTURE }: GitHubBindings,
  read: (key: string, get: GitHubFetch) => Promise<Response>,
) {
  if (!GITHUB_TOKEN) return failure('The GitHub key is not set up yet.', 503);
  const get: GitHubFetch = GITHUB_FIXTURE ? fixtureFetch(JSON.parse(GITHUB_FIXTURE)) : (url, init) => fetch(url, init);
  try {
    return await read(GITHUB_TOKEN, get);
  } catch (error) {
    // Nothing of the error is passed on: it could hold private names, or the key.
    const status = error instanceof GitHubError ? error.status : 0;
    if (status === 401) return failure('GitHub refused the key. It may have expired.', 502);
    return failure('GitHub could not be read. Try again later.', 502);
  }
}

/** GET /api/projects. Only call it for a signed-in session. */
export function answerProjects(github: GitHubBindings) {
  return answer(github, async (key, get) => Response.json({ projects: await readOverview(key, get) }));
}

/** GET /api/projects/:name. Only call it for a signed-in session. */
export function answerProject(name: string, github: GitHubBindings) {
  return answer(github, async (key, get) => {
    const project = await readProject(name, key, get);
    if (project === undefined) return failure('The GitHub key cannot read a project with this name.', 404);
    if (project) return Response.json(project);
    return failure('This repository is not followed: it is archived, or lacks the topic “agent-team”.', 404);
  });
}

/** GET /api/history. Only call it for a signed-in session. */
export function answerHistory(github: GitHubBindings, store?: WaitStore) {
  return answer(github, async (key, get) => {
    // The fixture fixes the date the statistics count back from, so that the tests do not change with time.
    const fixed = github.GITHUB_FIXTURE ? Date.parse(JSON.parse(github.GITHUB_FIXTURE).waited?.now ?? '') : NaN;
    const stored = store && ((since: number) => store.readSince(since));
    return Response.json(await readHistory(key, get, stored, fixed || Date.now()));
  });
}

/** POST /api/waits/sync: reads what is new, then lists what waits for approval. Only call it for a session. */
export function answerWaits(github: GitHubBindings, store: WaitStore) {
  return answer(github, async (key, get) => {
    const { more, refused, repositories, changed } = await syncWaits(key, get, store);
    // Names are not stored: a repository the key no longer reads is not shown.
    const listed = new Map(repositories.map((repository) => [repository.id, repository]));
    const gated = (await store.readOpen()).flatMap((pull) => {
      const repository = listed.get(pull.repoId);
      const since = waitingSince(pull);
      if (!repository || since === null) return [];
      const url = `${repository.html_url}/pull/${pull.number}`;
      return [{ repository: repository.name, number: pull.number, url, since: new Date(since).toISOString() }];
    });
    const tool = await readToolWaits(key, get);
    // A pull request of the tool with a status of the gate is listed once, with the time the gate gives.
    const listedUrls = new Set(gated.map(({ url }) => url));
    // Oldest first, those without a time last.
    const at = ({ since }: { since: string | null }) => (since ? Date.parse(since) : Number.MAX_SAFE_INTEGER);
    const waits = [...gated, ...tool.waits.filter(({ url }) => !listedUrls.has(url))].sort((a, b) => at(a) - at(b));
    return Response.json({ waits, more, refused, changed, toolUnread: tool.unread });
  });
}
