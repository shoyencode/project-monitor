/**
 * The repositories and pull requests the reading of approval waits looks at, from GitHub's GraphQL API: only numbers
 * and dates, so that a call stays within the free plan's 10 ms of CPU. The REST lists carry every description.
 */
import { isFollowed } from './followed';
import { ask, type GitHubPost } from './overview';
import { GitHubError } from './projects';

export type Pull = {
  number: number;
  createdAt: string;
  updatedAt: string;
  closedAt: string | null;
  mergedAt: string | null;
  /** The last status of the gate on the head commit: a new status does not change `updatedAt`. */
  commits: { nodes: { commit: { status: { context: { createdAt: string } | null } | null } }[] };
};
type Connection = { nodes: Pull[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } };

export type Repository = {
  id: number;
  nodeId: string;
  name: string;
  full_name: string;
  html_url: string;
  owner: { login: string };
  /** Null when GitHub did not give the pull requests of this repository. */
  lists: { open: Connection; recent: Connection } | null;
};
type Node = {
  id: string;
  databaseId: number;
  name: string;
  nameWithOwner: string;
  url: string;
  isArchived: boolean;
  owner: { login: string };
  repositoryTopics: { nodes: { topic: { name: string } }[] };
  open: Connection | null;
  recent: Connection | null;
};
type Index = { viewer: { repositories: { nodes: (Node | null)[]; pageInfo: Connection['pageInfo'] } } };

const PULLS = `pageInfo { hasNextPage endCursor }
  nodes { number createdAt updatedAt closedAt mergedAt commits(last: 1) { nodes { commit { status { context(name: "gate") { createdAt } } } } } }`;
const ORDER = 'orderBy: {field: UPDATED_AT, direction: DESC}';

export const WAIT_INDEX = `query WaitIndex($after: String) {
  viewer {
    repositories(first: 50, after: $after, affiliations: [OWNER], ownerAffiliations: [OWNER], orderBy: {field: NAME, direction: ASC}) {
      pageInfo { hasNextPage endCursor }
      nodes {
        id databaseId name nameWithOwner url isArchived
        owner { login }
        repositoryTopics(first: 20) { nodes { topic { name } } }
        open: pullRequests(first: 20, states: [OPEN], ${ORDER}) { ${PULLS} }
        recent: pullRequests(first: 10, ${ORDER}) { ${PULLS} }
      }
    }
  }
}`;

export const MORE_PULLS = `query MorePulls($id: ID!, $after: String!, $states: [PullRequestState!]) {
  node(id: $id) { ... on Repository { pulls: pullRequests(first: 100, after: $after, states: $states, ${ORDER}) { ${PULLS} } } }
}`;

async function read<Data>(key: string, post: GitHubPost, text: string, variables: Record<string, unknown>) {
  const { data, errors, status } = await ask<Data>(key, post, text, variables);
  if (!data) throw new GitHubError(status);
  return { data, partial: !!errors };
}

/**
 * The followed repositories. `partial` says that GitHub left something out, such as the statuses of a repository:
 * nothing can then be taken as unchanged.
 */
export async function readIndex(key: string, post: GitHubPost) {
  const repositories: Repository[] = [];
  let partial = false;
  let after: string | null = null;
  do {
    const answer: { data: Index; partial: boolean } = await read<Index>(key, post, WAIT_INDEX, { after });
    partial ||= answer.partial;
    const { nodes, pageInfo } = answer.data.viewer.repositories;
    for (const node of nodes) {
      if (!node) continue;
      const topics = node.repositoryTopics.nodes.map(({ topic }) => topic.name);
      if (!isFollowed({ name: node.name, archived: node.isArchived, topics })) continue;
      const { id, databaseId, name, nameWithOwner, url, owner, open, recent } = node;
      const lists = open && recent ? { open, recent } : null;
      repositories.push({ id: databaseId, nodeId: id, name, full_name: nameWithOwner, html_url: url, owner, lists });
    }
    after = pageInfo.hasNextPage ? pageInfo.endCursor : null;
  } while (after);
  return { repositories, partial };
}

/** The pull requests to read again, by number: those with something said since `since`. `all` keeps every open one. */
export async function changedPulls(repository: Repository, since: number, all: boolean, key: string, post: GitHubPost) {
  if (!repository.lists) throw new GitHubError(403);
  const updated = (pull: Pull) => Date.parse(pull.updatedAt) >= since;
  const spoken = ({ commits }: Pull) => Date.parse(commits.nodes[0]?.commit.status?.context?.createdAt ?? '') >= since;
  // Also set when GitHub leaves something out of a following page: nothing is then taken as unchanged.
  let everything = all;
  const pages = async (first: Connection, states: string[] | null) => {
    let { nodes, pageInfo } = first;
    const pulls = [...nodes];
    // The list of all states is sorted by date: it stops at the first pull request not updated since.
    while (pageInfo.hasNextPage && pageInfo.endCursor && (states || nodes.every(updated))) {
      const variables = { id: repository.nodeId, after: pageInfo.endCursor, states };
      const { data, partial } = await read<{ node: { pulls: Connection | null } | null }>(
        key,
        post,
        MORE_PULLS,
        variables,
      );
      everything ||= partial;
      if (!data.node?.pulls) throw new GitHubError(403);
      ({ nodes, pageInfo } = data.node.pulls);
      pulls.push(...nodes);
    }
    return pulls;
  };
  const open = await pages(repository.lists.open, ['OPEN']);
  const recent = await pages(repository.lists.recent, null);
  const changed = [...open.filter((pull) => everything || updated(pull) || spoken(pull)), ...recent.filter(updated)];
  return [...new Map(changed.map((pull) => [pull.number, pull])).values()].sort((a, b) => a.number - b.number);
}

export type Details = {
  timelineItems: { nodes: { __typename: string; createdAt: string }[] };
  reviews: {
    nodes: {
      fullDatabaseId: string;
      state: string;
      submittedAt: string | null;
      author: { login: string } | null;
      commit: { oid: string } | null;
    }[];
  };
  /** `hasNextPage`: there are more commits than one answer holds. */
  commits: {
    pageInfo: { hasNextPage: boolean };
    nodes: { commit: { oid: string; status: { context: { createdAt: string } | null } | null } }[];
  };
};

const EVENTS = ['ClosedEvent', 'ReopenedEvent', 'HeadRefForcePushedEvent'];
const DETAILS = `timelineItems(last: 100, itemTypes: [CLOSED_EVENT, REOPENED_EVENT, HEAD_REF_FORCE_PUSHED_EVENT]) {
    nodes { __typename ${EVENTS.map((type) => `... on ${type} { createdAt }`).join(' ')} }
  }
  reviews(last: 100, states: [APPROVED, CHANGES_REQUESTED]) { nodes { fullDatabaseId state submittedAt author { login } commit { oid } } }
  commits(first: 100) { pageInfo { hasNextPage } nodes { commit { oid status { context(name: "gate") { createdAt } } } } }`;

/** The details of `count` pull requests at once: `p0`, `p1`… answer `$id0` and `$n0`… */
export function detailsQuery(count: number) {
  const indexes = Array.from({ length: count }, (_, i) => i);
  const variables = indexes.map((i) => `$id${i}: ID!, $n${i}: Int!`).join(', ');
  const fields = indexes.map(
    (i) => `p${i}: node(id: $id${i}) { ... on Repository { pullRequest(number: $n${i}) { ${DETAILS} } } }`,
  );
  return `query PullDetails(${variables}) {\n${fields.join('\n')}\n}`;
}

/** What happened to these pull requests of one repository, in one request. */
export async function readDetails(repository: Repository, pulls: Pull[], key: string, post: GitHubPost) {
  const variables = Object.fromEntries(
    pulls.flatMap(({ number }, i) => [
      [`id${i}`, repository.nodeId],
      [`n${i}`, number],
    ]),
  );
  type Answer = Record<string, { pullRequest: Details | null } | null>;
  const { data, partial } = await read<Answer>(key, post, detailsQuery(pulls.length), variables);
  const details = pulls.map((_, i) => {
    const found = data[`p${i}`]?.pullRequest;
    if (!found?.timelineItems || !found.reviews || !found.commits) throw new GitHubError(403);
    return found;
  });
  return { details, partial };
}
