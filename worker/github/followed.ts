/**
 * A followed project: a repository the factory created, which it marks with this topic, and has not archived, which
 * it does when the project is closed. A paused project keeps both, so it stays. Every reading of the list of repositories goes through here (docs/DECISIONS.md).
 */
export function isFollowed({ topics, archived }: { name?: string; topics?: string[]; archived?: boolean }) {
  return !archived && !!topics?.includes('agent-team');
}
