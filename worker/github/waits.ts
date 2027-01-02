/**
 * Reads what GitHub says about pull requests waiting for approval and stores it before GitHub deletes it.
 * When a wait starts is not decided here (wait-rule.ts).
 * One call stays within the free Cloudflare plan and says whether to call again.
 */
import type { Commits, Fact, RepoSync, WaitStore } from '../data/waits';
import { API, GitHubError, type GitHubFetch, request } from './projects';
import { changedPulls, type Details, type Pull, type Repository, readDetails, readIndex } from './wait-pulls';
import { waitsOf } from './wait-rule';

/**
 * How many requests for the details of pull requests one call makes: one for several of them at once, then one per
 * commit with a new status. Each costs CPU time, of which the free plan gives 10 ms per call: the page asks for
 * another call when there is more.
 */
const MAX_DETAILS = 7;
/** How many pull requests are asked for at once. */
const PULLS_AT_ONCE = 10;
/** The free plan allows 50 outgoing requests per call. This leaves room for the other requests of the same call. */
const MAX_REQUESTS = 35;
/** A repository read this recently is left alone, which also ends the series of calls. */
const FRESH = 5 * 60_000;
/** Read again a little before the last reading: GitHub posts a review just before the status that follows it. */
const OVERLAP = 5 * 60_000;
/** The first reading goes back as far as GitHub keeps commit statuses by default. */
const FIRST_READING = 90 * 24 * 3_600_000;
/** How many pull requests have their waits computed in one call, for the same 10 ms. */
const COMPUTED_AT_ONCE = 30;

/** What one call has read, saved at its end. */
type Batch = { facts: Fact[]; commits: Commits[]; syncs: RepoSync[] };
type Status = {
  id: number;
  context: string;
  state: string;
  description: string | null;
  created_at: string;
  creator: { login: string } | null;
};

/** The events of a pull request that a wait depends on, which nothing else dates. */
const EVENTS: Record<string, Fact['kind']> = {
  ClosedEvent: 'closed',
  ReopenedEvent: 'reopened',
  HeadRefForcePushedEvent: 'force_pushed',
};

const ORDER: Partial<Record<Fact['kind'], number>> = { closed: 1, reopened: 2, force_pushed: 3 };

class OutOfRequests extends Error {}

/** The requests for details of one call, all counted together. */
function budget(key: string, get: GitHubFetch) {
  let left = MAX_DETAILS;
  const spend = () => {
    if (left <= 0) throw new OutOfRequests();
    left--;
  };
  return {
    left: () => left,
    spend,
    /**
     * Follows the "next" links of GitHub. Only the first page can be refused: a list begun is read to its end, even
     * over the budget, so that the next call does not start the same list again without end.
     */
    list: async <Item>(path: string) => {
      const items: Item[] = [];
      let url: string | undefined = `${API}${path}`;
      spend();
      while (url) {
        const response: Response = await request(url, key, get);
        if (!response.ok) throw new GitHubError(response.status);
        items.push(...((await response.json()) as Item[]));
        const next: string | undefined = response.headers.get('link')?.match(/<([^>]+)>;\s*rel="next"/)?.[1];
        // The key is only ever sent to GitHub.
        url = next?.startsWith(`${API}/`) ? next : undefined;
        if (url) left--;
      }
      return items;
    },
  };
}

type Budget = ReturnType<typeof budget>;

function statusKind({ state, description }: Status): Fact['kind'] {
  if (state === 'success') return 'success';
  if (state !== 'pending') return 'failure';
  return description?.startsWith('Waiting for the approval') ? 'waiting' : 'checking';
}

/** What the details of a pull request say, and which of its commits have statuses to read, by their place. */
async function known(
  repository: Repository,
  pull: Pull,
  { timelineItems, reviews, commits }: Details,
  since: number,
  unsure: boolean,
  now: number,
  rest: Budget,
  batch: Batch,
) {
  const fact = { repoId: repository.id, number: pull.number };
  // GitHub gives no number to these events. It dates them to the second, so the kind is added to the time to keep
  // two of the same second apart, in the order they can happen.
  const event = (kind: Fact['kind'], time: string): Fact => {
    const at = Date.parse(time);
    return { ...fact, source: 'pull', githubId: at + (ORDER[kind] ?? 0), sha: null, kind, at };
  };
  batch.facts.push(event('opened', pull.createdAt));
  if (pull.closedAt) batch.facts.push(event(pull.mergedAt ? 'merged' : 'closed', pull.closedAt));
  // A pull request now closed may have been opened again and waited since the last reading.
  batch.facts.push(
    ...timelineItems.nodes.flatMap(({ __typename, createdAt }) => {
      const kind = EVENTS[__typename];
      return kind ? [event(kind, createdAt)] : [];
    }),
  );
  batch.facts.push(
    ...reviews.nodes.flatMap<Fact>(({ fullDatabaseId, state, commit, submittedAt, author }) => {
      if (!commit || !submittedAt || author?.login !== repository.owner.login) return [];
      const kind = state === 'APPROVED' ? 'approved' : 'changes_requested';
      const at = Date.parse(submittedAt);
      return [{ ...fact, source: 'review', githubId: Number(fullDatabaseId), sha: commit.oid, kind, at }];
    }),
  );
  let shas = commits.nodes.map(({ commit }) => commit.oid);
  // The head is always read: the current wait must not depend on GitHub dating its status in the details.
  let due = commits.nodes.map(({ commit }, place) => {
    const spoken = Date.parse(commit.status?.context?.createdAt ?? '') >= since;
    return unsure || spoken || place === commits.nodes.length - 1;
  });
  // A pull request with more commits than one answer holds has them all read over REST, and all their statuses.
  if (commits.pageInfo.hasNextPage) {
    const path = `/repos/${repository.full_name}/pulls/${pull.number}/commits?per_page=100`;
    shas = (await rest.list<{ sha: string }>(path)).map(({ sha }) => sha);
    due = shas.map(() => true);
  }
  if (shas.length) batch.commits.push({ ...fact, shas, seenAt: now, closed: !!pull.closedAt });
  return { fact, shas, due };
}

type Known = Awaited<ReturnType<typeof known>>;

/** Reads at once the statuses of as many commits as the call still allows. Says where to resume, if not at the end. */
async function readStatuses(repository: Repository, found: Known[], sync: RepoSync, rest: Budget, batch: Batch) {
  const wanted = found.flatMap(({ fact, shas, due }) => {
    const from = fact.number === sync.nextNumber ? sync.nextCommit : 0;
    return shas.flatMap((sha, place) => (place >= from && due[place] ? [{ ...fact, sha, place }] : []));
  });
  const room = Math.max(0, rest.left());
  const next = wanted[room];
  await Promise.all(
    wanted.slice(0, room).map(async ({ repoId, number, sha }) => {
      const path = `/repos/${repository.full_name}/commits/${sha}/statuses?per_page=100`;
      const statuses = await rest.list<Status>(path);
      batch.facts.push(
        ...statuses
          // Anyone who can push may post a status: only those of the gate's workflow count.
          .filter(({ context, creator }) => context === 'gate' && creator?.login === 'github-actions[bot]')
          .map((status): Fact => {
            const at = Date.parse(status.created_at);
            return { repoId, number, source: 'status', githubId: status.id, sha, kind: statusKind(status), at };
          }),
      );
    }),
  );
  if (next) {
    sync.nextNumber = next.number;
    sync.nextCommit = next.place;
    throw new OutOfRequests();
  }
}

/**
 * Reads the repositories that are due, the longest unread first. `more` asks for another call, `refused` says
 * that GitHub did not let some repository be read.
 */
export async function syncWaits(key: string, get: GitHubFetch, store: WaitStore, now = Date.now()) {
  const rest = budget(key, get);
  // The lists of pull requests, counted apart: they are light, and are all needed before any pull request is read.
  let requests = 0;
  const post: GitHubFetch = (url, init) => {
    if (requests++ === MAX_REQUESTS) throw new OutOfRequests();
    return get(url, init);
  };
  const syncs = new Map((await store.readSyncs()).map((sync) => [sync.repoId, sync]));
  const batch: Batch = { facts: [], commits: [], syncs: [] };
  let repositories: Repository[] = [];
  let sync: RepoSync | undefined;
  let more = false;
  let refused = false;
  try {
    const index = await readIndex(key, post);
    repositories = index.repositories;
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
        const resumed: RepoSync = { ...found, refusedAt: null };
        sync = resumed;
        const startedAt = sync.startedAt ?? now;
        sync.startedAt = startedAt;
        const since = sync.completedAt ? sync.completedAt - OVERLAP : now - FIRST_READING;
        // A repository never read, or of which GitHub left something out, has all its open pull requests read.
        const all = !sync.completedAt || index.partial;
        const changed = await changedPulls(repository, since, all, key, post);
        const pulls = changed.filter((pull) => pull.number >= resumed.nextNumber);
        // A first reading takes every status, whatever its date.
        const newer = sync.completedAt ? since : 0;
        for (let start = 0; start < pulls.length; start += PULLS_AT_ONCE) {
          const chunk = pulls.slice(start, start + PULLS_AT_ONCE);
          const first = chunk[0] as Pull;
          if (first.number !== sync.nextNumber) sync.nextCommit = 0;
          sync.nextNumber = first.number;
          rest.spend();
          const { details, partial } = await readDetails(repository, chunk, key, get);
          let found: Known[] = [];
          for (const [i, pull] of chunk.entries()) {
            const detail = details[i] as Details;
            // Listing many commits takes requests of its own: what comes before is read first, and the mark moved
            // here, so that no call spends its whole budget on lists.
            if (detail.commits.pageInfo.hasNextPage) {
              await readStatuses(repository, found, sync, rest, batch);
              found = [];
              if (pull.number !== sync.nextNumber) sync.nextCommit = 0;
              sync.nextNumber = pull.number;
            }
            found.push(await known(repository, pull, detail, newer, partial, now, rest, batch));
          }
          await readStatuses(repository, found, sync, rest, batch);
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
  const added = await store.save(batch);
  const stale = await store.readStale(COMPUTED_AT_ONCE);
  await store.saveWaits(
    stale.map((pull) => ({ repoId: pull.repoId, number: pull.number, version: pull.version, waits: waitsOf(pull) })),
  );
  // A full batch may have left some to compute.
  more ||= stale.length === COMPUTED_AT_ONCE;
  return { more, refused, repositories, changed: added > 0 || stale.length > 0 };
}
