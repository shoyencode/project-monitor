/**
 * A followed project: a repository the factory created, which it marks with this topic, and has not archived, which
 * it does when the project is closed. Every reading of the list of repositories goes through here (docs/DECISIONS.md).
 */
export function isFollowed({ topics, archived }: { topics?: string[]; archived?: boolean }) {
  return !archived && !!topics?.includes('agent-team');
}
