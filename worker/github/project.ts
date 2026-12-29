import { API, type GitHubFetch, type Issue, listRepositories, readAll, request } from './projects';

/** GitHub gives 100 items per page: this keeps a request well within the free Cloudflare plan. */
const MAX_PAGES = 10;

function status(issue: Issue) {
  if (issue.pull_request) {
    if (issue.pull_request.merged_at) return 'Merged';
    if (issue.state === 'closed') return 'Closed';
    return issue.draft ? 'Draft' : 'Open';
  }
  if (issue.state === 'closed') return issue.state_reason === 'completed' ? 'Done' : 'Not planned';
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

/** One project with its issues and pull requests, newest first; nothing if the key cannot read such a project. */
export async function readProject(name: string, key: string, get: GitHubFetch) {
  const repository = (await listRepositories(key, get)).find((candidate) => candidate.name === name);
  if (!repository) return;
  const path = `/repos/${repository.full_name}/issues?state=all&per_page=100`;
  const [{ items, more }, hidden] = await Promise.all([
    // GitHub answers 410 for the issues of a repository that has them turned off.
    repository.has_issues === false ? { items: [], more: false } : readAll<Issue>(path, key, get, MAX_PAGES),
    pullsHidden(repository.full_name, key, get),
  ]);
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
