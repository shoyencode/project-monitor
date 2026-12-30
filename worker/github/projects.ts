/** Reads GitHub's REST API with the read-only key, which never leaves the server. The dashboard is read in overview.ts. */
export type GitHubFetch = (
  url: string,
  init: { headers: Record<string, string>; method?: string; body?: string },
) => Promise<Response>;

export type Repository = {
  name: string;
  full_name: string;
  html_url: string;
  has_issues?: boolean;
  topics?: string[];
  archived?: boolean;
};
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
