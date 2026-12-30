/** Since when a pull request waits for approval, from what is stored about it. */
import type { OpenPull, StoredPull } from '../data/waits';

/**
 * Returns the time of the request the pull request still waits on, or null when it waits for nothing.
 *
 * A status of the gate is about a commit, not about a pull request, and a commit can belong to several. So only
 * the current head is listened to: nothing said of another commit can start or end a wait here. A force push,
 * also one back to an earlier commit, ends the wait, and so does a closing, after which nothing counts until
 * the pull request is opened again.
 */
export function waitingSince({ facts, shas }: OpenPull) {
  const head = shas.at(-1);
  const opened = facts.find(({ kind }) => kind === 'opened')?.at ?? 0;
  let since: number | null = null;
  let closed = false;
  for (const { source, kind, sha, at } of [...facts].sort((a, b) => a.at - b.at || a.githubId - b.githubId)) {
    if (source === 'status') {
      if (closed || at < opened || sha !== head) continue;
      if (kind === 'waiting') since ??= at;
      else if (kind === 'failure') since = null;
    } else if (kind === 'closed' || kind === 'merged') {
      closed = true;
      since = null;
    } else if (kind === 'reopened') closed = false;
    else if (kind === 'force_pushed') since = null;
    // A verdict on another commit is not about this wait: the pull request still waits.
    else if ((kind === 'approved' || kind === 'changes_requested') && sha === head) since = null;
  }
  return since;
}

/** One request for approval. `until` is null while it is not over. */
export type PastWait = { since: number; until: number | null; approved: boolean };

/**
 * Every wait of a pull request, also the ones that are over. A wait is over at the first of: the owner approving the
 * waiting commit or asking for changes, a failure of the gate on it, a status of the gate on a newer commit, a force
 * push, a closing or a merge. A commit that was the head of another pull request and never of this one says nothing
 * here.
 */
export function waitsOf({ facts, shas, heads, others }: StoredPull): PastWait[] {
  const approved = facts.flatMap(({ kind, sha }) => (kind === 'approved' && sha ? [sha] : []));
  const own = new Set([...heads, ...approved, shas.at(-1)]);
  const elsewhere = new Set(others);
  const opened = facts.find(({ kind }) => kind === 'opened')?.at ?? 0;
  const waits: PastWait[] = [];
  let waiting: { since: number; sha: string } | null = null;
  let closed = false;
  const firstStatus = (sha: string) =>
    Math.min(...facts.filter((fact) => fact.source === 'status' && fact.sha === sha).map(({ at }) => at));
  const end = (at: number, approved = false) => {
    if (waiting) waits.push({ since: waiting.since, until: at, approved });
    waiting = null;
  };
  for (const { source, kind, sha, at } of [...facts].sort((a, b) => a.at - b.at || a.githubId - b.githubId)) {
    if (source === 'status') {
      if (closed || at < opened || !sha || (elsewhere.has(sha) && !own.has(sha))) continue;
      if (waiting && sha !== waiting.sha) {
        // A status of an older commit is not about this wait. A commit no longer in the list is a newer one if it
        // was a head here and the gate first spoke of it during this wait.
        const waited = shas.indexOf(waiting.sha);
        const removed = !shas.includes(sha) && heads.includes(sha) && firstStatus(sha) > waiting.since;
        if (waited >= 0 && !removed && shas.indexOf(sha) <= waited) continue;
        end(at);
      }
      if (kind === 'waiting') waiting ??= { since: at, sha };
      else if (kind === 'failure') end(at);
    } else if (kind === 'closed' || kind === 'merged') {
      closed = true;
      end(at);
    } else if (kind === 'reopened') closed = false;
    else if (kind === 'force_pushed') end(at);
    else if ((kind === 'approved' || kind === 'changes_requested') && sha === waiting?.sha)
      end(at, kind === 'approved');
  }
  if (waiting) waits.push({ since: waiting.since, until: null, approved: false });
  return waits;
}

export const STATS_PERIOD = 30 * 24 * 3_600_000;
export type WaitStats = { count: number; median: number; longest: number };

/** The waits that ended in the 30 days before `now`, in milliseconds. No sum: waits overlap. */
export function waitStats(waits: PastWait[], now: number): WaitStats {
  const lengths = waits
    .flatMap(({ since, until }) =>
      until !== null && until >= now - STATS_PERIOD && until <= now ? [until - since] : [],
    )
    .sort((a, b) => a - b);
  const middle = (i: number) => lengths[i] ?? 0;
  const half = (lengths.length - 1) / 2;
  const median = (middle(Math.floor(half)) + middle(Math.ceil(half))) / 2;
  return { count: lengths.length, median, longest: lengths.at(-1) ?? 0 };
}
