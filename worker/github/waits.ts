/**
 * Reads what GitHub says about pull requests waiting for approval and stores it before GitHub deletes it.
 * When a wait starts is not decided here (wait-rule.ts).
 * One call stays within the free Cloudflare plan and says whether to call again.
 */
import type { Commits, Fact, RepoSync, WaitStore } from '../data/waits';
import { isFollowed } from './followed';
import { API, GitHubError, type GitHubFetch } from './projects';

/** The free plan allows 50 outgoing requests for one incoming request. */
const MAX_REQUESTS = 40;
/** A repository read this recently is left alone, which also ends the series of calls. */
const FRESH = 5 * 60_000;
/** Read again a little before the last reading: GitHub posts a review just before the status that follows it. */
const OVERLAP = 5 * 60_000;
/** The first reading goes back as far as GitHub keeps commit statuses by default. */
const FIRST_READING = 90 * 24 * 3_600_000;

export type Repository = {
  id: number;
  name: string;
  full_name: string;
  html_url: string;
  has_issues?: boolean;
  topics?: string[];
  archived?: boolean;
  owner: { login: string };
};
/** What one call has read, saved at its end. */
type Batch = { facts: Fact[]; commits: Commits[]; syncs: RepoSync[] };
type Change = {
  number: number;
  created_at: string;
  updated_at: string;
  closed_at: string | null;
  merged_at?: string | null;
};
type Listed = Change & { pull_request?: { merged_at: string | null } };
type Review = { id: number; state: string; commit_id: string; submitted_at?: string; user: { login: string } | null };
type Status = {
  id: number;
  context: string;
  state: string;
  description: string | null;
  created_at: string;
  creator: { login: string } | null;
};

type IssueEvent = { id: number; event: string; created_at: string };
/** The events of a pull request that a wait depends on, which nothing else dates. */
const EVENTS = new Map<string, Fact['kind']>([
  ['closed', 'closed'],
  ['reopened', 'reopened'],
  ['head_ref_force_pushed', 'force_pushed'],
]);

class OutOfRequests extends Error {}

/** Follows the "next" links of GitHub, counting every request of this call. */
function reader(key: string, get: GitHubFetch) {
  let requests = 0;
  return async <Item>(path: string, wanted: (item: Item) => boolean = () => true) => {
    const items: Item[] = [];
    let url: string | undefined = `${API}${path}`;
    while (url) {
      if (requests++ === MAX_REQUESTS) throw new OutOfRequests();
      const response: Response = await get(url, {
        headers: {
          accept: 'application/vnd.github+json',
          authorization: `Bearer ${key}`,
          'user-agent': 'project-monitor',
          'x-github-api-version': '2026-03-10',
        },
      });
      if (!response.ok) throw new GitHubError(response.status);
      const page = (await response.json()) as Item[];
      items.push(...page.filter(wanted));
      const next: string | undefined = response.headers.get('link')?.match(/<([^>]+)>;\s*rel="next"/)?.[1];
      // The key is only ever sent to GitHub. A list sorted by date stops at the first item that is not wanted.
      url = next?.startsWith(`${API}/`) && (!path.includes('sort=updated') || page.every(wanted)) ? next : undefined;
    }
    return items;
  };
}

type Read = ReturnType<typeof reader>;

/** Every pull request updated since `since`, and every open one: a new status does not count as an update. */
async function changedPulls(repository: Repository, since: number, read: Read) {
  const base = `/repos/${repository.full_name}`;
  // The issue list is much lighter than the list of pull requests, but GitHub refuses it when issues are off.
  const updated: Change[] =
    repository.has_issues === false
      ? await read<Change>(
          `${base}/pulls?state=all&sort=updated&direction=desc&per_page=100`,
          (pull) => Date.parse(pull.updated_at) >= since,
        )
      : (await read<Listed>(`${base}/issues?state=all&since=${new Date(since).toISOString()}&per_page=100`))
          .filter((item) => item.pull_request)
          .map((item) => ({ ...item, merged_at: item.pull_request?.merged_at }));
  const open = await read<Change>(`${base}/pulls?state=open&per_page=100`);
  const pulls = new Map([...open, ...updated].map((pull) => [pull.number, pull]));
  return [...pulls.values()].sort((a, b) => a.number - b.number);
}

function statusKind({ state, description }: Status): Fact['kind'] {
  if (state === 'success') return 'success';
  if (state !== 'pending') return 'failure';
  return description?.startsWith('Waiting for the approval') ? 'waiting' : 'checking';
}

/** Reads one pull request, with the statuses from the commit `sync.nextCommit` on, moving that mark as it goes. */
async function readPull(repository: Repository, pull: Change, sync: RepoSync, now: number, read: Read, batch: Batch) {
  const base = `/repos/${repository.full_name}`;
  const fact = { repoId: repository.id, number: pull.number };
  const event = (kind: Fact['kind'], time: string): Fact => {
    const at = Date.parse(time);
    return { ...fact, source: 'pull', githubId: at, sha: null, kind, at };
  };
  const events = [event('opened', pull.created_at)];
  if (pull.closed_at) events.push(event(pull.merged_at ? 'merged' : 'closed', pull.closed_at));
  batch.facts.push(...events);
  // Only an open pull request can be waiting. If it is opened again later, its whole history is read then.
  if (!pull.closed_at) {
    const history = await read<IssueEvent>(`${base}/issues/${pull.number}/events?per_page=100`);
    batch.facts.push(
      ...history.flatMap<Fact>(({ id, event, created_at }) => {
        const kind = EVENTS.get(event);
        const at = Date.parse(created_at);
        return kind ? [{ ...fact, source: 'pull', githubId: id, sha: null, kind, at }] : [];
      }),
    );
  }
  const reviews = await read<Review>(`${base}/pulls/${pull.number}/reviews?per_page=100`);
  batch.facts.push(
    ...reviews.flatMap<Fact>(({ id, state, commit_id, submitted_at, user }) => {
      const verdict = state === 'APPROVED' || state === 'CHANGES_REQUESTED';
      if (!verdict || !submitted_at || user?.login !== repository.owner.login) return [];
      const kind = state === 'APPROVED' ? 'approved' : 'changes_requested';
      return [{ ...fact, source: 'review', githubId: id, sha: commit_id, kind, at: Date.parse(submitted_at) }];
    }),
  );
  const commits = await read<{ sha: string }>(`${base}/pulls/${pull.number}/commits?per_page=100`);
  const shas = commits.map(({ sha }) => sha);
  if (shas.length) batch.commits.push({ ...fact, shas, seenAt: now, closed: !!pull.closed_at });
  for (const { sha } of commits.slice(sync.nextCommit)) {
    const statuses = await read<Status>(`${base}/commits/${sha}/statuses?per_page=100`);
    batch.facts.push(
      ...statuses
        // Anyone who can push may post a status: only those of the gate's workflow count.
        .filter(({ context, creator }) => context === 'gate' && creator?.login === 'github-actions[bot]')
        .map((status): Fact => {
          const at = Date.parse(status.created_at);
          return { ...fact, source: 'status', githubId: status.id, sha, kind: statusKind(status), at };
        }),
    );
    sync.nextCommit++;
  }
}

/**
 * Reads the repositories that are due, the longest unread first. `more` asks for another call, `refused` says
 * that GitHub did not let some repository be read.
 */
export async function syncWaits(key: string, get: GitHubFetch, store: WaitStore, now = Date.now()) {
  const read = reader(key, get);
  const syncs = new Map((await store.readSyncs()).map((sync) => [sync.repoId, sync]));
  const batch: Batch = { facts: [], commits: [], syncs: [] };
  let repositories: Repository[] = [];
  let sync: RepoSync | undefined;
  let more = false;
  let refused = false;
  try {
    repositories = (await read<Repository>('/user/repos?affiliation=owner&per_page=100')).filter(isFollowed);
    const last = ({ id }: Repository) => syncs.get(id)?.completedAt ?? 0;
    // A repository just refused is left alone too: asked again at each call, it could use up all of them.
    const barred = ({ id }: Repository) => now - (syncs.get(id)?.refusedAt ?? 0) < FRESH;
    refused = repositories.some(barred);
    const due = repositories
      .filter((repository) => !barred(repository))
      .filter((repository) => syncs.get(repository.id)?.startedAt || now - last(repository) >= FRESH)
      .sort((a, b) => last(a) - last(b));
    for (const repository of due) {
      const found: RepoSync = syncs.get(repository.id) ?? {
        repoId: repository.id,
        completedAt: null,
        startedAt: null,
        nextNumber: 0,
        nextCommit: 0,
        refusedAt: null,
      };
      try {
        sync = { ...found, refusedAt: null };
        const startedAt = sync.startedAt ?? now;
        sync.startedAt = startedAt;
        const since = sync.completedAt ? sync.completedAt - OVERLAP : now - FIRST_READING;
        for (const pull of await changedPulls(repository, since, read)) {
          if (pull.number < sync.nextNumber) continue;
          if (pull.number !== sync.nextNumber) sync.nextCommit = 0;
          sync.nextNumber = pull.number;
          await readPull(repository, pull, sync, now, read, batch);
        }
        batch.syncs.push({ ...sync, completedAt: startedAt, startedAt: null, nextNumber: 0, nextCommit: 0 });
        sync = undefined;
      } catch (error) {
        // One repository that GitHub refuses must not keep the others from being read. 401 refuses the key.
        if (!(error instanceof GitHubError) || error.status === 401) throw error;
        refused = true;
        batch.syncs.push({ ...found, refusedAt: now });
        sync = undefined;
      }
    }
  } catch (error) {
    if (!(error instanceof OutOfRequests)) throw error;
    if (sync) batch.syncs.push(sync);
    more = true;
  }
  await store.save(batch);
  return { more, refused, repositories };
}
