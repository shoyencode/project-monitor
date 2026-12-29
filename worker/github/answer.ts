import { type Fixture, fixtureFetch } from './fixture';
import { GitHubError, listProjects } from './projects';

/**
 * GITHUB_TOKEN is a secret set by hand online: it can be missing. GITHUB_FIXTURE is only set in dev mode.
 * Both come from the env of the request, as the Worker cannot import env.
 */
export type GitHubBindings = { GITHUB_TOKEN?: string; GITHUB_FIXTURE?: Fixture };

const failure = (error: string, status: number) => Response.json({ error }, { status });

/** GET /api/projects. Only call it for a signed-in session. */
export async function answerProjects({ GITHUB_TOKEN, GITHUB_FIXTURE }: GitHubBindings) {
  if (!GITHUB_TOKEN) return failure('The GitHub key is not set up yet.', 503);
  const get = GITHUB_FIXTURE ? fixtureFetch(GITHUB_FIXTURE) : (url: string, init: RequestInit) => fetch(url, init);
  try {
    return Response.json({ projects: await listProjects(GITHUB_TOKEN, get) });
  } catch (error) {
    // Nothing of the error is passed on: it could hold private names, or the key.
    const status = error instanceof GitHubError ? error.status : 0;
    if (status === 401) return failure('GitHub refused the key. It may have expired.', 502);
    return failure('GitHub could not be read. Try again later.', 502);
  }
}
