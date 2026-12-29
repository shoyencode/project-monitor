/** Reads the repositories and issues of GitHub with the read-only key, which never leaves the server. */
export type GitHubFetch = (url: string, init: { headers: Record<string, string> }) => Promise<Response>;

export type Repository = { name: string; full_name: string; html_url: string; has_issues?: boolean };
export type Issue = {
  number: number;
  title: string;
  state: string;
  state_reason?: string | null;
  labels: { name: string }[];
  html_url: string;
  draft?: boolean;
  pull_request?: { merged_at?: string | null };
};

export class GitHubError extends Error {
  constructor(readonly status: number) {
    super(`GitHub answered ${status}`);
  }
}

export const API = 'https://api.github.com';

export function request(url: string, key: string, get: GitHubFetch) {
  return get(url, {
    headers: {
      accept: 'application/vnd.github+json',
      authorization: `Bearer ${key}`,
      'user-agent': 'project-monitor',
      'x-github-api-version': '2026-03-10',
    },
  });
}

/** Follows the "next" links of GitHub until the last page, or `maxPages`: `more` then says that some were left. */
export async function readAll<Item>(path: string, key: string, get: GitHubFetch, maxPages = Number.POSITIVE_INFINITY) {
  const items: Item[] = [];
  let url: string | undefined = `${API}${path}`;
  for (let page = 0; url && page < maxPages; page++) {
    const response: Response = await request(url, key, get);
    if (!response.ok) throw new GitHubError(response.status);
    items.push(...((await response.json()) as Item[]));
    const next: string | undefined = response.headers.get('link')?.match(/<([^>]+)>;\s*rel="next"/)?.[1];
    // The key is only ever sent to GitHub.
    url = next?.startsWith(`${API}/`) ? next : undefined;
  }
  return { items, more: url !== undefined };
}

export function listRepositories(key: string, get: GitHubFetch) {
  return readAll<Repository>('/user/repos?affiliation=owner&per_page=100', key, get).then(({ items }) => items);
}

/** The rules for the state and the counts are in docs/DECISIONS.md. */
function summarize(repository: Repository, everything: Issue[]) {
  const issues = everything.filter((issue) => !issue.pull_request);
  const open = issues.filter((issue) => issue.state === 'open');
  const labelled = (label: string) => open.filter((issue) => issue.labels.some(({ name }) => name === label));
  const inProgress = labelled('in-progress');
  let state = open.length ? 'To do' : 'Done';
  if (inProgress.length) state = 'In progress';
  if (labelled('blocked').length) state = 'Blocked';
  return {
    name: repository.name,
    url: repository.html_url,
    state,
    currentWork: inProgress.map(({ number, title, html_url }) => ({ number, title, url: html_url })),
    done: issues.filter((issue) => issue.state === 'closed' && issue.state_reason !== 'not_planned').length,
    left: open.length,
  };
}

export async function listProjects(key: string, get: GitHubFetch) {
  const repositories = await listRepositories(key, get);
  return Promise.all(
    repositories.map(async (repository) => {
      // GitHub answers 410 for the issues of a repository that has them turned off.
      const path = `/repos/${repository.full_name}/issues?state=all&per_page=100`;
      const issues = repository.has_issues === false ? [] : (await readAll<Issue>(path, key, get)).items;
      return summarize(repository, issues);
    }),
  );
}
