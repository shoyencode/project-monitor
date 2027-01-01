import { API, type GitHubFetch, type Issue, type Repository } from './projects';

/** The shape of specs/fixtures/github.json. */
export type Fixture = {
  key: string;
  repositories: unknown[];
  issues: Record<string, unknown[]>;
  approvals?: Record<string, Approval[]>;
  statuses?: Record<string, unknown[]>;
  history?: Record<string, { issues: Happened[]; pulls: Happened[] }>;
  /** More repositories and their data, none of them a followed project. */
  unfollowed?: More;
  /** The tool that runs the projects, without the factory topic. */
  tool?: More & { pulls?: Record<string, ToolPull[]> };
  /** Open and closed pull requests by repository, for the rule of the tool. */
  pulls?: Record<string, ToolPull[]>;
  /** For the waits that are over. Its history items replace those with the same number, or add to them. */
  waited?: Pick<Fixture, 'approvals' | 'statuses' | 'history'> & { now: string };
};

/** A pull request as the rule of the tool sees it. What is left out is that of one that waits. */
type ToolPull = {
  number: number;
  autoMerge: string | null;
  head: string;
  committed: string;
  draft?: boolean;
  mergeable?: string;
  state?: string;
  reviews?: { user: string; state: string; commit: string }[];
};

type Happened = {
  number: number;
  title: string;
  created_at: string;
  merged_at?: string;
  events: { event: string; created_at: string; state_reason?: string | null; label?: string }[];
};

type More = Pick<Fixture, 'repositories' | 'issues' | 'approvals' | 'statuses'>;

/** A pull request of the fixture that only the reading of approval waits sees. */
type Approval = { number: number; closed_at: string | null; commits: string[]; reviews: unknown[] };

function daysAgo(days?: number) {
  return days === undefined ? undefined : new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
}

/** The answer of the dashboard's query (overview.ts), made from the same issues. The fixture fits in one page. */
function overview({ repositories, issues }: Fixture) {
  const nodes = (repositories as Repository[]).map(({ name, full_name, html_url, topics, archived }) => {
    // The fixture dates a closing from today, so that the pace of the tests never changes.
    const listed = (issues[full_name] ?? []) as (Issue & { closed_days_ago?: number })[];
    const own = listed.filter((issue) => !issue.pull_request);
    const open = own.filter((issue) => issue.state === 'open');
    const labelled = (label: string) => open.filter((issue) => issue.labels.some(({ name }) => name === label));
    const closed = own.filter((issue) => issue.state === 'closed');
    return {
      id: full_name,
      name,
      url: html_url,
      isArchived: !!archived,
      repositoryTopics: { nodes: (topics ?? []).map((name) => ({ topic: { name } })) },
      left: { totalCount: open.length },
      blocked: { totalCount: labelled('blocked').length },
      inProgress: {
        nodes: labelled('in-progress').map((i) => ({ number: i.number, title: i.title, url: i.html_url })),
      },
      closed: {
        pageInfo: { hasNextPage: false, endCursor: null },
        nodes: closed.map(({ state_reason, closed_days_ago }) => ({
          stateReason: state_reason?.toUpperCase() ?? null,
          closedAt: daysAgo(closed_days_ago),
        })),
      },
    };
  });
  return { data: { viewer: { repositories: { pageInfo: { hasNextPage: false, endCursor: null }, nodes } } } };
}

const TIMELINE: Record<string, string> = {
  closed: 'ClosedEvent',
  reopened: 'ReopenedEvent',
  labeled: 'LabeledEvent',
  unlabeled: 'UnlabeledEvent',
};

/** The answer of the history's query (history.ts). The fixture fits in one page. */
function history({ repositories, history, waited }: Fixture) {
  type Listed = Repository & { id: number };
  const nodes = (repositories as Listed[]).map(({ id, name, full_name, html_url, topics, archived }) => {
    const merge = (list: 'issues' | 'pulls') => {
      const items = [...(history?.[full_name]?.[list] ?? []), ...(waited?.history?.[full_name]?.[list] ?? [])];
      return [...new Map(items.map((item) => [item.number, item])).values()];
    };
    const list = (items: Happened[] = [], path: string) => ({
      pageInfo: { hasNextPage: false, endCursor: null },
      nodes: items
        .map(({ number, title, created_at, merged_at, events }) => ({
          number,
          title,
          url: `${html_url}/${path}/${number}`,
          createdAt: created_at,
          updatedAt: [created_at, ...events.map((each) => each.created_at)].sort().at(-1) as string,
          mergedAt: merged_at ?? null,
          timelineItems: {
            nodes: events.map(({ event, created_at, state_reason, label }) => ({
              __typename: TIMELINE[event],
              createdAt: created_at,
              stateReason: state_reason?.toUpperCase() ?? null,
              label: label ? { name: label } : undefined,
            })),
          },
        }))
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    });
    return {
      id: full_name,
      databaseId: id,
      name,
      isArchived: !!archived,
      repositoryTopics: { nodes: (topics ?? []).map((name) => ({ topic: { name } })) },
      issues: list(merge('issues'), 'issues'),
      pullRequests: list(merge('pulls'), 'pull'),
    };
  });
  return { data: { viewer: { repositories: { pageInfo: { hasNextPage: false, endCursor: null }, nodes } } } };
}

/** The answer of the query of the tool's waits (tool-waits.ts). The viewer owns the repositories of the fixture. */
function toolWaits({ repositories, pulls }: Fixture, asked: string) {
  const name = asked.match(/repository\(name: "([^"]+)"\)/)?.[1];
  const found = (repositories as Repository[]).find((each) => each.name === name);
  if (!found) return { data: { viewer: { login: 'owner', repository: null } } };
  const { full_name, html_url, archived } = found;
  const openOnly = asked.includes('states: OPEN');
  const nodes = (pulls?.[full_name] ?? [])
    .filter(({ state }) => !openOnly || !state)
    .map((pull) => ({
      number: pull.number,
      url: `${html_url}/pull/${pull.number}`,
      isDraft: !!pull.draft,
      mergeable: pull.mergeable ?? 'MERGEABLE',
      headRefOid: pull.head,
      autoMergeRequest: pull.autoMerge ? { enabledAt: pull.autoMerge } : null,
      commits: { nodes: [{ commit: { committedDate: pull.committed } }] },
      latestOpinionatedReviews: {
        nodes: (pull.reviews ?? []).map(({ user, state, commit }) => ({
          state,
          author: { login: user },
          commit: { oid: commit },
        })),
      },
    }));
  const repository = {
    url: html_url,
    isArchived: !!archived,
    pullRequests: { pageInfo: { hasNextPage: false }, nodes },
  };
  return { data: { viewer: { login: 'owner', repository } } };
}

/** The answer of the query of a project page (project.ts). The fixture fits in one page. */
function project({ issues }: Fixture, asked: string, { owner, name }: { owner: string; name: string }) {
  const listed = [...((issues[`${owner}/${name}`] ?? []) as Issue[])].sort((a, b) => b.number - a.number);
  const list = (pull: boolean) => ({
    pageInfo: { hasNextPage: false, endCursor: null },
    nodes: listed
      .filter((item) => !!item.pull_request === pull)
      .map(({ number, title, html_url, state, state_reason, draft, labels, pull_request }) => ({
        number,
        title,
        url: html_url,
        state: pull_request?.merged_at ? 'MERGED' : state.toUpperCase(),
        ...(pull
          ? { isDraft: !!draft }
          : { stateReason: state_reason?.toUpperCase() ?? null, labels: { nodes: labels } }),
      })),
  });
  const repository = {
    ...(asked.includes('issues(') && { issues: list(false) }),
    ...(asked.includes('pullRequests(') && { pullRequests: list(true) }),
  };
  return { data: { repository } };
}

/**
 * The answer of the query of the pull requests (wait-pulls.ts). The fixture fits in one page. Every pull request
 * counts as just updated, so that the tests do not change with time.
 */
function waitIndex({ repositories, issues, approvals, statuses }: Fixture) {
  const updatedAt = new Date().toISOString();
  type Dated = { number: number; created_at?: string; closed_at?: string | null; merged_at?: string | null };
  const nodes = (repositories as (Repository & { id: number; owner: { login: string } })[]).map((repository) => {
    const { id, name, full_name, html_url, owner, topics, archived } = repository;
    const listed = ((issues[full_name] ?? []) as (Issue & Dated)[]).filter((issue) => issue.pull_request);
    const pulls = [...listed, ...((approvals?.[full_name] ?? []) as (Approval & Dated)[])].map((pull) => {
      const head = 'commits' in pull ? pull.commits.at(-1) : undefined;
      const gate = (statuses?.[head ?? ''] ?? []) as { context: string; created_at: string }[];
      const last = gate.findLast(({ context }) => context === 'gate');
      return {
        number: pull.number,
        // GitHub dates every pull request. The fixture does not, and what is stored about one needs a date.
        createdAt: pull.created_at ?? '2026-01-01T00:00:00Z',
        updatedAt,
        closedAt: pull.closed_at ?? null,
        mergedAt: pull.merged_at ?? null,
        commits: { nodes: [{ commit: { status: last ? { context: { createdAt: updatedAt } } : null } }] },
      };
    });
    const list = (nodes: typeof pulls) => ({ pageInfo: { hasNextPage: false, endCursor: null }, nodes });
    return {
      id: full_name,
      databaseId: id,
      name,
      nameWithOwner: full_name,
      url: html_url,
      isArchived: !!archived,
      owner,
      repositoryTopics: { nodes: (topics ?? []).map((name) => ({ topic: { name } })) },
      open: list(pulls.filter((pull) => !pull.closedAt)),
      recent: list(pulls),
    };
  });
  return { data: { viewer: { repositories: { pageInfo: { hasNextPage: false, endCursor: null }, nodes } } } };
}

/** The answer of the query of the details of pull requests (wait-pulls.ts). A fixture pull request has no event. */
function pullDetails({ approvals, statuses }: Fixture, variables: Record<string, string | number>) {
  type Reviewed = { id: number; state: string; commit_id: string; submitted_at?: string; user: { login: string } };
  const createdAt = new Date().toISOString();
  const count = Object.keys(variables).length / 2;
  const data = Array.from({ length: count }, (_, i) => {
    const pull = approvals?.[variables[`id${i}`] as string]?.find((each) => each.number === variables[`n${i}`]);
    const reviews = ((pull?.reviews ?? []) as Reviewed[]).map(({ id, state, commit_id, submitted_at, user }) => ({
      fullDatabaseId: String(id),
      state,
      submittedAt: submitted_at ?? null,
      author: user,
      commit: { oid: commit_id },
    }));
    const commits = (pull?.commits ?? []).map((oid) => {
      const spoken = (statuses?.[oid] ?? []).length > 0;
      return { commit: { oid, status: spoken ? { context: { createdAt } } : null } };
    });
    const pullRequest = {
      timelineItems: { nodes: [] },
      reviews: { nodes: reviews },
      commits: { pageInfo: { hasNextPage: false }, nodes: commits },
    };
    return [`p${i}`, { pullRequest }];
  });
  return { data: Object.fromEntries(data) };
}

/** Stands in for GitHub in dev mode, so that the tests need neither a real key nor the network. */
export function fixtureFetch({ tool, unfollowed, ...followed }: Fixture): GitHubFetch {
  const { waited } = followed;
  const all: More[] = [followed, tool, unfollowed].filter((part) => part !== undefined);
  const fixture: Fixture = {
    ...followed,
    repositories: all.flatMap((part) => part.repositories),
    issues: Object.assign({}, ...all.map((part) => part.issues)),
    approvals: Object.assign({}, ...all.map((part) => part.approvals)),
    statuses: Object.assign({}, ...all.map((part) => part.statuses), waited?.statuses),
    pulls: { ...followed.pulls, ...tool?.pulls },
  };
  for (const [repository, pulls] of Object.entries(waited?.approvals ?? {}))
    fixture.approvals = { ...fixture.approvals, [repository]: [...(fixture.approvals?.[repository] ?? []), ...pulls] };
  return async (url, { headers, body }) => {
    if (headers.authorization !== `Bearer ${fixture.key}`) return new Response(null, { status: 401 });
    const { pathname } = new URL(url.slice(API.length), API);
    if (pathname === '/graphql') {
      const { query: asked, variables } = JSON.parse(body as string);
      if (asked.startsWith('query WaitIndex')) return Response.json(waitIndex(fixture));
      if (asked.startsWith('query PullDetails')) return Response.json(pullDetails(fixture, variables));
      if (asked.startsWith('query Project')) return Response.json(project(fixture, asked, variables));
      // It has no pull request beyond those of its history, which are all read with it.
      if (asked.startsWith('query WaitedPulls')) return Response.json({ data: {} });
      if (asked.startsWith('query ToolWaits')) return Response.json(toolWaits(fixture, asked));
      return Response.json(asked.startsWith('query History') ? history(fixture) : overview(fixture));
    }
    if (pathname === '/user/repos') return Response.json(fixture.repositories);
    const [, , rest] = pathname.match(/^\/repos\/([^/]+\/[^/]+)\/(.+)$/) ?? [];
    const sha = rest?.match(/^commits\/([^/]+)\/statuses$/)?.[1];
    if (sha) return Response.json(fixture.statuses?.[sha] ?? []);
    return new Response(null, { status: 404 });
  };
}
