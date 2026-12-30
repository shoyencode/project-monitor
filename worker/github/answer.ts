import { fixtureFetch } from './fixture';
import { readOverview } from './overview';
import { readProject } from './project';
import { GitHubError, type GitHubFetch } from './projects';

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
    return project ? Response.json(project) : failure('The GitHub key cannot read a project with this name.', 404);
  });
}
