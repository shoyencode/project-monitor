import { isFollowed } from './followed';
import { API, type GitHubFetch, type Issue, listRepositories, type Repository, readAll, request } from './projects';

/** GitHub gives 100 items per page: this keeps a request well within the free Cloudflare plan. */
const MAX_PAGES = 10;

function status(issue: Issue) {
  if (issue.pull_request) {
    if (issue.pull_request.merged_at) return 'Merged';
    if (issue.state === 'closed') return 'Closed';
    return issue.draft ? 'Draft' : 'Open';
  }
  // As on the dashboard, a closed issue is done unless GitHub says otherwise.
  const dropped = issue.state_reason === 'not_planned' || issue.state_reason === 'duplicate';
  if (issue.state === 'closed') return dropped ? 'Not planned' : 'Done';
  const labelled = (label: string) => issue.labels.some(({ name }) => name === label);
  if (labelled('blocked')) return 'Blocked';
  return labelled('in-progress') ? 'In progress' : 'To do';
}

/**
 * Without the permission "Pull requests: Read-only", GitHub may leave the pull requests of a private repository
 * out of the issues. Asking for one of them tells the two cases apart: it is refused with a 403.
 */
async function pullsHidden(fullName: string, key: string, get: GitHubFetch) {
  const response = await request(`${API}/repos/${fullName}/pulls?state=all&per_page=1`, key, get);
  // A 403 with no request left is GitHub's rate limit, not a missing permission.
  return response.status === 403 && response.headers.get('x-ratelimit-remaining') !== '0';
}

/**
 * The issues of a repository include its pull requests. GitHub answers 410 for them when the repository has issues
 * turned off: its pull requests are then read from their own list, which has no `pull_request` field.
 */
async function readItems(
  { full_name, has_issues }: Repository,
  hidden: Promise<boolean>,
  key: string,
  get: GitHubFetch,
) {
  const path = `/repos/${full_name}`;
  if (has_issues !== false) return readAll<Issue>(`${path}/issues?state=all&per_page=100`, key, get, MAX_PAGES);
  if (await hidden) return { items: [], more: false };
  type Pull = Issue & { merged_at?: string | null };
  const { items, more } = await readAll<Pull>(`${path}/pulls?state=all&per_page=100`, key, get, MAX_PAGES);
  return { items: items.map((pull): Issue => ({ ...pull, pull_request: { merged_at: pull.merged_at } })), more };
}

/**
 * One project with its issues and pull requests, newest first; nothing if the key cannot read such a repository,
 * null if it can but the repository is not a followed project.
 */
export async function readProject(name: string, key: string, get: GitHubFetch) {
  const repository = (await listRepositories(key, get)).find((candidate) => candidate.name === name);
  if (!repository) return;
  if (!isFollowed(repository)) return null;
  const refused = pullsHidden(repository.full_name, key, get);
  const [{ items, more }, hidden] = await Promise.all([readItems(repository, refused, key, get), refused]);
  return {
    name: repository.name,
    url: repository.html_url,
    items: items.map((issue) => ({
      number: issue.number,
      title: issue.title,
      url: issue.html_url,
      type: issue.pull_request ? 'pull' : 'issue',
      status: status(issue),
    })),
    more,
    pullsHidden: hidden,
  };
}
