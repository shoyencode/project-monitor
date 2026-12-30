/** When a pull request started waiting for approval and when it stopped, from the stored facts. */
import type { Fact } from '../data/waits';

export type Wait = { start: number; end: number | null; by: 'approved' | 'sent-back' | 'new-commit' | 'closed' | null };

/** `facts` are those of one pull request, in any order; `commits` are its commits now, as GitHub lists them, the head last. */
export function waits(facts: Fact[], commits: string[] = []): Wait[] {
  const current = commits.at(-1);
  const found: Wait[] = [];
  let open: { start: number; sha: string | null } | undefined;
  const close = (end: number, by: Wait['by']) => {
    if (open) found.push({ start: open.start, end, by });
    open = undefined;
  };
  // A commit can also belong to another pull request: what the gate says of an older one is not about this one.
  let head: string | null | undefined;
  const older = new Set<string | null>();
  for (const { source, kind, sha, at } of [...facts].sort((a, b) => a.at - b.at || a.githubId - b.githubId)) {
    if (source === 'status') {
      // A branch can be pushed back to an earlier commit, which is then the head again.
      if (older.has(sha) && sha !== current) continue;
      older.delete(sha);
      // A commit below the head cannot be a newer one: the gate then speaks of another pull request that holds it.
      const place = commits.indexOf(sha as string);
      if (place >= 0 && place < commits.indexOf(head as string)) continue;
      if (head !== undefined && sha !== head) {
        older.add(head);
        close(at, 'new-commit');
      }
      head = sha;
    }
    if (kind === 'waiting') open ??= { start: at, sha };
    else if (kind === 'failure' || kind === 'changes_requested') close(at, 'sent-back');
    // The gate ignores an approval of another commit, so the pull request still waits.
    else if (kind === 'approved' && sha === open?.sha) close(at, 'approved');
    else if (source === 'closed') close(at, 'closed');
  }
  if (open) found.push({ start: open.start, end: null, by: null });
  return found;
}
