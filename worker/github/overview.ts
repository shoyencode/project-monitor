/**
 * Reads what the dashboard shows from GitHub's GraphQL API: 50 repositories per request and only the fields used,
 * which keeps a request within the free Cloudflare plan (50 outgoing requests, 10 ms of CPU).
 * Pull requests are never read. Closed issues are the one list that grows: 100 per repository and per request.
 */
import { isFollowed } from './followed';
import { API, GitHubError } from './projects';

export type GitHubPost = (
  url: string,
  init: { method: 'POST'; headers: Record<string, string>; body: string },
) => Promise<Response>;

type Page = { hasNextPage: boolean; endCursor: string | null };
type Closed = { nodes: { stateReason: string | null; closedAt?: string }[]; pageInfo: Page };
type Repository = {
  id: string;
  name: string;
  url: string;
  isArchived: boolean;
  repositoryTopics: { nodes: { topic: { name: string } }[] };
  left: { totalCount: number };
  blocked: { totalCount: number };
  inProgress: { nodes: { number: number; title: string; url: string }[] };
  closed: Closed;
};
type Repositories = { viewer: { repositories: { nodes: Repository[]; pageInfo: Page } } };

const CLOSED = 'pageInfo { hasNextPage endCursor } nodes { stateReason closedAt }';

export const REPOSITORIES = `query Repositories($after: String) {
  viewer {
    repositories(first: 50, after: $after, affiliations: [OWNER], ownerAffiliations: [OWNER], orderBy: {field: NAME, direction: ASC}) {
      pageInfo { hasNextPage endCursor }
      nodes {
        id
        name
        url
        isArchived
        repositoryTopics(first: 20) { nodes { topic { name } } }
        left: issues(states: [OPEN]) { totalCount }
        blocked: issues(states: [OPEN], labels: ["blocked"]) { totalCount }
        inProgress: issues(first: 100, states: [OPEN], labels: ["in-progress"], orderBy: {field: CREATED_AT, direction: DESC}) {
          nodes { number title url }
        }
        closed: issues(first: 100, states: [CLOSED]) { ${CLOSED} }
      }
    }
  }
}`;

/** The next page of closed issues of several repositories at once: `r0`, `r1`… answer `$id0`, `$id1`… */
export function moreClosed(count: number) {
  const numbers = [...Array(count).keys()];
  const variables = numbers.map((i) => `$id${i}: ID!, $after${i}: String!`).join(', ');
  const fields = numbers.map(
    (i) =>
      `r${i}: node(id: $id${i}) { ... on Repository { closed: issues(first: 100, after: $after${i}, states: [CLOSED]) { ${CLOSED} } } }`,
  );
  return `query MoreClosed(${variables}) {\n${fields.join('\n')}\n}`;
}

export async function ask<Data>(key: string, post: GitHubPost, text: string, variables: Record<string, unknown>) {
  const response = await post(`${API}/graphql`, {
    method: 'POST',
    headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json', 'user-agent': 'project-monitor' },
    body: JSON.stringify({ query: text, variables }),
  });
  if (!response.ok) throw new GitHubError(response.status);
  const { data, errors } = (await response.json()) as { data?: Data; errors?: unknown[] };
  return { data, errors, status: response.status };
}

export async function query<Data>(
  key: string,
  post: GitHubPost,
  text: string,
  variables: Record<string, string | number | null>,
) {
  const { data, errors, status } = await ask<Data>(key, post, text, variables);
  // GraphQL answers 200 with errors and partial data: showing it would give wrong counts.
  if (errors || !data) throw new GitHubError(status);
  return data;
}

const WEEK = 7 * 24 * 60 * 60 * 1000;
const WEEKS = 8;

/** How many of these dates fall in each of the last 8 periods of 7 days, the oldest period first. */
function perWeek(dates: string[], now: number) {
  const counts: number[] = Array(WEEKS).fill(0);
  for (const date of dates) {
    // GitHub's clock may be slightly ahead of ours.
    const index = WEEKS - 1 - Math.floor(Math.max(0, now - Date.parse(date)) / WEEK);
    if (index >= 0) counts[index] = (counts[index] as number) + 1;
  }
  return counts;
}

/** The rules for the state, the counts and the pace are in docs/DECISIONS.md. */
export async function readOverview(key: string, post: GitHubPost) {
  const repositories: Repository[] = [];
  let after: string | null = null;
  do {
    const data: Repositories = await query<Repositories>(key, post, REPOSITORIES, { after });
    const { nodes, pageInfo } = data.viewer.repositories;
    const followed = nodes.filter(({ name, isArchived, repositoryTopics }) =>
      isFollowed({ name, archived: isArchived, topics: repositoryTopics.nodes.map(({ topic }) => topic.name) }),
    );
    repositories.push(...followed);
    after = pageInfo.hasNextPage ? pageInfo.endCursor : null;
  } while (after);

  const done = new Map<string, number>();
  const closings = new Map<string, string[]>();
  let pending = repositories.map(({ id, closed }) => ({ id, closed }));
  while (pending.length) {
    const next: { id: string; cursor: string }[] = [];
    for (const { id, closed } of pending) {
      const completed = closed.nodes.filter(({ stateReason }) => stateReason !== 'NOT_PLANNED');
      done.set(id, (done.get(id) ?? 0) + completed.length);
      // A duplicate counts as done, but nobody finished it that week.
      const finished = completed.filter(({ stateReason }) => stateReason !== 'DUPLICATE');
      const dates = finished.flatMap(({ closedAt }) => closedAt ?? []);
      closings.set(id, (closings.get(id) ?? []).concat(dates));
      if (closed.pageInfo.hasNextPage && closed.pageInfo.endCursor)
        next.push({ id, cursor: closed.pageInfo.endCursor });
    }
    pending = [];
    for (let start = 0; start < next.length; start += 50) {
      const batch = next.slice(start, start + 50);
      const variables = Object.fromEntries(
        batch.flatMap(({ id, cursor }, i) => [
          [`id${i}`, id],
          [`after${i}`, cursor],
        ]),
      );
      const data = await query<Record<string, { closed: Closed }>>(key, post, moreClosed(batch.length), variables);
      pending.push(...batch.map(({ id }, i) => ({ id, closed: (data[`r${i}`] as { closed: Closed }).closed })));
    }
  }

  const now = Date.now();
  return repositories.map(({ id, name, url, left, blocked, inProgress }) => {
    let state = left.totalCount ? 'To do' : 'Done';
    if (inProgress.nodes.length) state = 'In progress';
    if (blocked.totalCount) state = 'Blocked';
    const pace = perWeek(closings.get(id) ?? [], now);
    return { name, url, state, currentWork: inProgress.nodes, done: done.get(id) ?? 0, left: left.totalCount, pace };
  });
}
