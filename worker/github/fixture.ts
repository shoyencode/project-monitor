import { API, type GitHubFetch, type Issue, type Repository } from './projects';

/** The shape of specs/fixtures/github.json. */
export type Fixture = { key: string; repositories: unknown[]; issues: Record<string, unknown[]> };

/** The answer of the dashboard's query (overview.ts), made from the same issues. The fixture fits in one page. */
function overview({ repositories, issues }: Fixture) {
  const nodes = (repositories as Repository[]).map(({ name, full_name, html_url }) => {
    const own = ((issues[full_name] ?? []) as Issue[]).filter((issue) => !issue.pull_request);
    const open = own.filter((issue) => issue.state === 'open');
    const labelled = (label: string) => open.filter((issue) => issue.labels.some(({ name }) => name === label));
    const closed = own.filter((issue) => issue.state === 'closed');
    return {
      id: full_name,
      name,
      url: html_url,
      left: { totalCount: open.length },
      blocked: { totalCount: labelled('blocked').length },
      inProgress: {
        nodes: labelled('in-progress').map((i) => ({ number: i.number, title: i.title, url: i.html_url })),
      },
      closed: {
        pageInfo: { hasNextPage: false, endCursor: null },
        nodes: closed.map(({ state_reason }) => ({ stateReason: state_reason?.toUpperCase() ?? null })),
      },
    };
  });
  return { data: { viewer: { repositories: { pageInfo: { hasNextPage: false, endCursor: null }, nodes } } } };
}

/** Stands in for GitHub in dev mode, so that the tests need neither a real key nor the network. */
export function fixtureFetch(fixture: Fixture): GitHubFetch {
  return async (url, { headers }) => {
    if (headers.authorization !== `Bearer ${fixture.key}`) return new Response(null, { status: 401 });
    const { pathname } = new URL(url.slice(API.length), API);
    if (pathname === '/graphql') return Response.json(overview(fixture));
    if (pathname === '/user/repos') return Response.json(fixture.repositories);
    // No pull request of the fixture has reviews, commits or statuses.
    if (/^\/repos\/.+\/(pulls(\/\d+\/(reviews|commits))?|commits\/[^/]+\/statuses)$/.test(pathname))
      return Response.json([]);
    const repository = pathname.match(/^\/repos\/(.+)\/issues$/)?.[1];
    const issues = repository ? fixture.issues[repository] : undefined;
    // GitHub dates every issue. The fixture does not, and what is stored about a pull request needs a date.
    const dated = issues?.map((issue) => ({ created_at: '2026-01-01T00:00:00Z', ...(issue as object) }));
    return dated ? Response.json(dated) : new Response(null, { status: 404 });
  };
}
