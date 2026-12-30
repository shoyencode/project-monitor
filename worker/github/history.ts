/**
 * The latest events of all projects, read from GitHub's GraphQL API: 50 repositories per request. An event changes
 * the date of its issue or pull request, so each list is read, last changed first, only while it can still hold one
 * of the events shown.
 * The approvals asked and given come from what is stored (data/waits.ts), for the pull requests read here.
 */
import type { StoredPull } from '../data/waits';
import { isFollowed } from './followed';
import { type GitHubPost, query } from './overview';
import { STATS_PERIOD, waitStats, waitsOf } from './wait-rule';

const SHOWN = 50;
/** The free plan allows 50 outgoing requests for one incoming request. */
const MAX_REQUESTS = 40;

export type Kind =
  | 'opened'
  | 'reopened'
  | 'done'
  | 'not_planned'
  | 'merged'
  | 'closed'
  | 'blocked'
  | 'unblocked'
  | 'started'
  | 'stopped'
  | 'approval_asked'
  | 'approval_given';
export type HistoryEvent = {
  project: string;
  type: 'issue' | 'pull';
  number: number;
  title: string;
  url: string;
  kind: Kind;
  at: string;
};

type Page = { hasNextPage: boolean; endCursor: string | null };
type TimelineItem = { __typename: string; createdAt: string; stateReason?: string | null; label?: { name: string } };
type Item = {
  number: number;
  title: string;
  url: string;
  createdAt: string;
  updatedAt: string;
  mergedAt?: string | null;
  timelineItems: { nodes: TimelineItem[] };
};
type List = 'issues' | 'pullRequests';
type Connection = { nodes: Item[]; pageInfo: Page };
type Node = {
  id: string;
  databaseId: number;
  name: string;
  isArchived: boolean;
  repositoryTopics: { nodes: { topic: { name: string } }[] };
} & Record<List, Connection>;
type Repositories = { viewer: { repositories: { nodes: Node[]; pageInfo: Page } } };

const TYPENAMES =
  '... on ClosedEvent { createdAt stateReason } ... on ReopenedEvent { createdAt } ... on LabeledEvent { createdAt label { name } } ... on UnlabeledEvent { createdAt label { name } }';

function list(field: List, after = '') {
  const merged = field === 'pullRequests' ? 'mergedAt ' : '';
  return `${field}(first: 20, ${after}orderBy: {field: UPDATED_AT, direction: DESC}) {
    pageInfo { hasNextPage endCursor }
    nodes {
      number title url createdAt updatedAt ${merged}
      timelineItems(last: 50, itemTypes: [CLOSED_EVENT, REOPENED_EVENT, LABELED_EVENT, UNLABELED_EVENT]) {
        nodes { __typename ${TYPENAMES} }
      }
    }
  }`;
}

export const HISTORY = `query History($after: String) {
  viewer {
    repositories(first: 50, after: $after, affiliations: [OWNER], ownerAffiliations: [OWNER], orderBy: {field: NAME, direction: ASC}) {
      pageInfo { hasNextPage endCursor }
      nodes {
        id
        databaseId
        name
        isArchived
        repositoryTopics(first: 20) { nodes { topic { name } } }
        ${list('issues')}
        ${list('pullRequests')}
      }
    }
  }
}`;

/** The next page of several lists at once: `r0`, `r1`… answer `$id0`, `$id1`… */
export function moreHistory(lists: List[]) {
  const variables = lists.map((_, i) => `$id${i}: ID!, $after${i}: String!`).join(', ');
  const fields = lists.map(
    (field, i) => `r${i}: node(id: $id${i}) { ... on Repository { ${list(field, `after: $after${i}, `)} } }`,
  );
  return `query MoreHistory(${variables}) {\n${fields.join('\n')}\n}`;
}

const LABELS: Record<string, [added: Kind, removed: Kind]> = {
  blocked: ['blocked', 'unblocked'],
  'in-progress': ['started', 'stopped'],
};

/** What one issue or pull request says happened to it. */
function eventsOf(project: string, field: List, item: Item) {
  const { number, title, url, createdAt, mergedAt, timelineItems } = item;
  const type = field === 'issues' ? 'issue' : 'pull';
  const event = (kind: Kind, at: string): HistoryEvent => ({ project, type, number, title, url, kind, at });
  // A merge also closes the pull request, and a merged one cannot be reopened: its last closing is the merge.
  const merge = mergedAt ? timelineItems.nodes.findLast(({ __typename }) => __typename === 'ClosedEvent') : undefined;
  const events = [event('opened', createdAt)];
  if (mergedAt) events.push(event('merged', mergedAt));
  for (const entry of timelineItems.nodes) {
    const { __typename, createdAt: at, stateReason, label } = entry;
    if (__typename === 'ClosedEvent' && entry !== merge) {
      // As on the project page, a duplicate is not done.
      const dropped = stateReason === 'NOT_PLANNED' || stateReason === 'DUPLICATE';
      events.push(event(type === 'pull' ? 'closed' : dropped ? 'not_planned' : 'done', at));
    } else if (__typename === 'ReopenedEvent' && type === 'issue') events.push(event('reopened', at));
    else if (__typename === 'LabeledEvent' || __typename === 'UnlabeledEvent') {
      const kind = LABELS[label?.name ?? '']?.[__typename === 'LabeledEvent' ? 0 : 1];
      if (kind) events.push(event(kind, at));
    }
  }
  return events;
}

/** The number, title and address of pull requests that no list has given: `p0`, `p1`… answer `$id0` and `$n0`… */
export function waitedPulls(count: number) {
  const indexes = Array.from({ length: count }, (_, i) => i);
  const variables = indexes.map((i) => `$id${i}: ID!, $n${i}: Int!`).join(', ');
  const fields = indexes.map(
    (i) => `p${i}: node(id: $id${i}) { ... on Repository { name pullRequest(number: $n${i}) { number title url } } }`,
  );
  return `query WaitedPulls(${variables}) {\n${fields.join('\n')}\n}`;
}

type Waited = { name: string; pullRequest: { title: string; url: string } | null } | null;

type Pending = { id: string; project: string; field: List; cursor: string; oldest: string };

/** The stored pull requests with something said since a time. */
type ReadStored = (since: number) => Promise<StoredPull[]>;
type Seen = Pick<HistoryEvent, 'project' | 'title' | 'url'>;

/**
 * The latest 50 events, newest first, and the statistics of the approval waits of the followed repositories.
 * `partial` says that there was too much to read in one request.
 */
export async function readHistory(key: string, post: GitHubPost, stored?: ReadStored, now = Date.now()) {
  const followed = new Set<number>();
  const pulls = new Map<string, Seen>();
  const ids = new Map<string, number>();
  let events: HistoryEvent[] = [];
  let pending: Pending[] = [];
  let requests = 0;
  let partial = false;

  const take = (id: string, project: string, field: List, { nodes, pageInfo }: Connection) => {
    if (field === 'pullRequests')
      for (const { number, title, url } of nodes) pulls.set(`${ids.get(id)} ${number}`, { project, title, url });
    events = events.concat(nodes.flatMap((item) => eventsOf(project, field, item)));
    const oldest = nodes.at(-1)?.updatedAt;
    if (pageInfo.hasNextPage && pageInfo.endCursor && oldest)
      pending.push({ id, project, field, cursor: pageInfo.endCursor, oldest });
  };
  const newest = () => {
    events = events.sort((a, b) => b.at.localeCompare(a.at)).slice(0, SHOWN);
  };

  let after: string | null = null;
  do {
    if (requests++ >= MAX_REQUESTS) {
      partial = true;
      break;
    }
    const data: Repositories = await query<Repositories>(key, post, HISTORY, { after });
    const { nodes, pageInfo } = data.viewer.repositories;
    for (const repository of nodes) {
      const { name, isArchived, repositoryTopics } = repository;
      const topics = repositoryTopics.nodes.map(({ topic }) => topic.name);
      if (!isFollowed({ name, archived: isArchived, topics })) continue;
      followed.add(repository.databaseId);
      ids.set(repository.id, repository.databaseId);
      take(repository.id, repository.name, 'issues', repository.issues);
      take(repository.id, repository.name, 'pullRequests', repository.pullRequests);
    }
    newest();
    after = pageInfo.hasNextPage ? pageInfo.endCursor : null;
  } while (after);

  while (true) {
    // What a list has not given yet changed before `oldest`: older than all that is shown, it cannot add anything.
    const limit = events.length === SHOWN ? (events.at(-1) as HistoryEvent).at : '';
    const due = pending.filter(({ oldest }) => oldest >= limit);
    if (!due.length) break;
    if (requests++ >= MAX_REQUESTS) {
      partial = true;
      break;
    }
    const batch = due.slice(0, 50);
    pending = pending.filter((each) => !batch.includes(each));
    const variables = Object.fromEntries(
      batch.flatMap(({ id, cursor }, i) => [
        [`id${i}`, id],
        [`after${i}`, cursor],
      ]),
    );
    const text = moreHistory(batch.map(({ field }) => field));
    const data = await query<Record<string, Record<List, Connection>>>(key, post, text, variables);
    batch.forEach(({ id, project, field }, i) => {
      take(id, project, field, (data[`r${i}`] as Record<List, Connection>)[field]);
    });
    newest();
  }
  if (!stored) return { events, partial };

  // Older than all that is shown, a stored fact adds no line. The statistics need the last 30 days anyway.
  const shown = events.length === SHOWN ? Date.parse((events.at(-1) as HistoryEvent).at) : 0;
  const found = (await stored(Math.min(shown, now - STATS_PERIOD)))
    .filter(({ repoId }) => followed.has(repoId))
    .map((pull) => ({ ...pull, waits: waitsOf(pull) }));

  // A status of the gate does not change the date of its pull request: a list may not have been read down to it.
  // No more pull requests than lines can show, the latest first.
  const latest = ({ waits }: (typeof found)[number]) =>
    Math.max(
      0,
      ...waits.flatMap(({ since, until, approved }) => (approved && until !== null ? [since, until] : [since])),
    );
  const unread = found
    .filter((pull) => !pulls.has(`${pull.repoId} ${pull.number}`) && pull.waits.length && latest(pull) >= shown)
    .sort((a, b) => latest(b) - latest(a))
    .slice(0, SHOWN);
  if (unread.length && requests++ >= MAX_REQUESTS) partial = true;
  else if (unread.length) {
    const nodes = new Map([...ids].map(([node, repoId]) => [repoId, node]));
    const variables = Object.fromEntries(
      unread.flatMap(({ repoId, number }, i) => [
        [`id${i}`, nodes.get(repoId) as string],
        [`n${i}`, number],
      ]),
    );
    try {
      const data = await query<Record<string, Waited>>(key, post, waitedPulls(unread.length), variables);
      unread.forEach(({ repoId, number }, i) => {
        const answer = data[`p${i}`];
        if (!answer?.pullRequest) partial = true;
        else {
          const { title, url } = answer.pullRequest;
          pulls.set(`${repoId} ${number}`, { project: answer.name, title, url });
        }
      });
    } catch {
      // The rest of the history is still shown.
      partial = true;
    }
  }

  const waits = found.flatMap((pull) => {
    const own = pull.waits;
    const seen = pulls.get(`${pull.repoId} ${pull.number}`);
    if (!seen) return own;
    const event = (kind: Kind, at: number): HistoryEvent => ({
      ...seen,
      type: 'pull',
      number: pull.number,
      kind,
      at: new Date(at).toISOString(),
    });
    for (const { since, until, approved } of own) {
      events.push(event('approval_asked', since));
      if (approved && until !== null) events.push(event('approval_given', until));
    }
    return own;
  });
  newest();
  return { events, partial, waits: waitStats(waits, now) };
}
