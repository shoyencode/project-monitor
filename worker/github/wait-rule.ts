/** Since when a pull request waits for approval, from what is stored about it. */
import type { OpenPull } from '../data/waits';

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
    else if (kind === 'force_pushed' || kind === 'changes_requested') since = null;
    // The gate ignores an approval of another commit, so the pull request still waits.
    else if (kind === 'approved' && sha === head) since = null;
  }
  return since;
}
