/** Since when a pull request waits for approval, from what is stored about it. */
import type { OpenPull } from '../data/waits';

/**
 * Returns the time of the request the pull request still waits on, or null when it waits for nothing.
 *
 * A status of the gate is about a commit, not about a pull request, and a commit can belong to several. So only
 * the current head is listened to: nothing said of a commit below it can start or end a wait here. A commit that
 * was the head and is not listed any more was left by a force push. What the gate says of it ends the wait only
 * once the gate speaks of the current head again: the branch then went there and came back.
 */
export function waitingSince({ facts, shas, heads }: OpenPull) {
  const head = shas.at(-1);
  const left = new Set(heads.filter((sha) => !shas.includes(sha)));
  const opened = facts.find(({ kind }) => kind === 'opened')?.at ?? 0;
  let since: number | null = null;
  let away = false;
  for (const { source, kind, sha, at } of [...facts].sort((a, b) => a.at - b.at || a.githubId - b.githubId)) {
    if (source === 'status') {
      if (at < opened) continue;
      if (left.has(sha as string)) away = true;
      if (sha !== head) continue;
      if (away) since = null;
      away = false;
      if (kind === 'waiting') since ??= at;
      else if (kind === 'failure') since = null;
    } else if (kind === 'changes_requested' || kind === 'merged' || kind === 'closed') since = null;
    // The gate ignores an approval of another commit, so the pull request still waits.
    else if (kind === 'approved' && sha === head) since = null;
  }
  return since;
}
