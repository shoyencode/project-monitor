import { isFollowed } from './followed';
import { query } from './overview';
import { API, type GitHubFetch, listRepositories, type Repository, request } from './projects';

/** The newest issues and pull requests listed. A page holds 100 of each: at most 10 requests of the free plan's 50. */
const MAX_ITEMS = 1000;

type Node = {
  number: number;
  title: string;
  url: string;
  state: 'OPEN' | 'CLOSED' | 'MERGED';
  stateReason?: string | null;
  isDraft?: boolean;
  labels?: { nodes: { name: string }[] };
};
type Connection = { nodes: Node[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } };

/** What is shown, or needed to tell the status, and nothing else: no text of an issue or pull request. */
const FIELDS = {
  issues: 'number title url state stateReason(enableDuplicate: true) labels(first: 100) { nodes { name } }',
  pullRequests: 'number title url state isDraft',
};
type ListName = keyof typeof FIELDS;

/** One page, newest first, of each list asked for. The variable named after a list is where its page starts. */
export function projectQuery(lists: ListName[]) {
  const variables = lists.map((list) => `, $${list}: String`).join('');
  const fields = lists.map(
    (list) =>
      `    ${list}(first: 100, after: $${list}, orderBy: {field: CREATED_AT, direction: DESC}) {
      pageInfo { hasNextPage endCursor }
      nodes { ${FIELDS[list]} }
    }`,
  );
  return `query Project($owner: String!, $name: String!${variables}) {
  repository(owner: $owner, name: $name) {
${fields.join('\n')}
  }
}`;
}

function status({ state, stateReason, isDraft, labels }: Node, type: 'issue' | 'pull') {
  if (type === 'pull') {
    if (state === 'MERGED') return 'Merged';
    if (state === 'CLOSED') return 'Closed';
    return isDraft ? 'Draft' : 'Open';
  }
  // As on the dashboard, a closed issue is done unless GitHub says otherwise.
  if (state === 'CLOSED') return stateReason === 'NOT_PLANNED' || stateReason === 'DUPLICATE' ? 'Not planned' : 'Done';
  const labelled = (label: string) => labels?.nodes.some(({ name }) => name === label);
  if (labelled('blocked')) return 'Blocked';
  return labelled('in-progress') ? 'In progress' : 'To do';
}

/**
 * Without the permission "Pull requests: Read-only", GitHub may leave out the pull requests of a private repository
 * without saying so. Asking for one of them tells the two cases apart: it is refused with a 403. Only the status of
 * the answer is asked for (HEAD), not the pull request.
 */
async function pullsHidden(fullName: string, key: string, get: GitHubFetch) {
  const url = `${API}/repos/${fullName}/pulls?state=all&per_page=1`;
  const response = await request(url, key, (asked, init) => get(asked, { ...init, method: 'HEAD' }));
  // A 403 with no request left is GitHub's rate limit, not a missing permission.
  return response.status === 403 && response.headers.get('x-ratelimit-remaining') !== '0';
}

/**
 * Reads the issues and the pull requests page by page, both in one request, until the newest 1000 of the two
 * together are known. A repository with issues turned off is not asked for them.
 */
async function readItems({ full_name, has_issues }: Repository, hidden: boolean, key: string, get: GitHubFetch) {
  const [owner = '', name = ''] = full_name.split('/');
  const items: (Node & { type: 'issue' | 'pull' })[] = [];
  const cursors: Partial<Record<ListName, string | null>> = {};
  const oldest: Partial<Record<ListName, number>> = {};
  let lists: ListName[] = [];
  if (has_issues !== false) lists.push('issues');
  if (!hidden) lists.push('pullRequests');
  let unread = false;
  while (lists.length) {
    const variables = { owner, name, ...Object.fromEntries(lists.map((list) => [list, cursors[list] ?? null])) };
    const data = await query<{ repository: Partial<Record<ListName, Connection>> }>(
      key,
      get,
      projectQuery(lists),
      variables,
    );
    const next: ListName[] = [];
    for (const list of lists) {
      const { nodes, pageInfo } = data.repository[list] as Connection;
      items.push(...nodes.map((node) => ({ ...node, type: list === 'issues' ? 'issue' : 'pull' }) as const));
      cursors[list] = pageInfo.endCursor;
      oldest[list] = nodes.at(-1)?.number;
      if (pageInfo.hasNextPage) next.push(list);
    }
    // Issues and pull requests share their numbers, which follow the order of creation.
    items.sort((a, b) => b.number - a.number);
    const last = items[MAX_ITEMS - 1]?.number ?? 0;
    // A list whose next page can only hold items older than the last one kept is left there.
    lists = next.filter((list) => (oldest[list] ?? 0) > last);
    unread ||= next.length > lists.length;
  }
  return { items: items.slice(0, MAX_ITEMS), more: unread || items.length > MAX_ITEMS };
}

/**
 * One project with its issues and pull requests, newest first; nothing if the key cannot read such a repository,
 * null if it can but the repository is not a followed project.
 */
export async function readProject(name: string, key: string, get: GitHubFetch) {
  const repository = (await listRepositories(key, get)).find((candidate) => candidate.name === name);
  if (!repository) return;
  if (!isFollowed(repository)) return null;
  const hidden = await pullsHidden(repository.full_name, key, get);
  const { items, more } = await readItems(repository, hidden, key, get);
  return {
    name: repository.name,
    url: repository.html_url,
    items: items.map((node) => ({
      number: node.number,
      title: node.title,
      url: node.url,
      type: node.type,
      status: status(node, node.type),
    })),
    more,
    pullsHidden: hidden,
  };
}
