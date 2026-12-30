import { API, type GitHubFetch } from './projects';

/** The shape of specs/fixtures/github.json. */
export type Fixture = { key: string; repositories: unknown[]; issues: Record<string, unknown[]> };

/** Stands in for GitHub in dev mode, so that the tests need neither a real key nor the network. */
export function fixtureFetch(fixture: Fixture): GitHubFetch {
  return async (url, { headers }) => {
    if (headers.authorization !== `Bearer ${fixture.key}`) return new Response(null, { status: 401 });
    const { pathname } = new URL(url.slice(API.length), API);
    if (pathname === '/user/repos') return Response.json(fixture.repositories);
    if (/^\/repos\/.+\/pulls$/.test(pathname)) return Response.json([]);
    const repository = pathname.match(/^\/repos\/(.+)\/issues$/)?.[1];
    const issues = repository ? fixture.issues[repository] : undefined;
    return issues ? Response.json(issues) : new Response(null, { status: 404 });
  };
}
