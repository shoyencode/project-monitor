/**
 * The pull requests of the tool that runs the projects that wait for the owner: its merge needs their approval but no
 * gate posts a status there, so the pull requests themselves say it (docs/DECISIONS.md). One GraphQL request.
 */
import { TOOL } from './followed';
import { type GitHubPost, query } from './overview';

export const TOOL_WAITS = `query ToolWaits {
  viewer {
    login
    repository(name: "${TOOL}") {
      url
      isArchived
      pullRequests(states: OPEN, first: 100) {
        pageInfo { hasNextPage }
        nodes {
          number url isDraft mergeable headRefOid
          autoMergeRequest { enabledAt }
          commits(last: 1) { nodes { commit { committedDate } } }
          latestOpinionatedReviews(first: 20) { nodes { state author { login } commit { oid } } }
        }
      }
    }
  }
}`;

type Pull = {
  number: number;
  url: string;
  isDraft: boolean;
  mergeable: 'MERGEABLE' | 'CONFLICTING' | 'UNKNOWN';
  headRefOid: string;
  autoMergeRequest: { enabledAt: string } | null;
  commits: { nodes: { commit: { committedDate: string } }[] };
  latestOpinionatedReviews: {
    nodes: { state: string; author: { login: string } | null; commit: { oid: string } | null }[];
  };
};
type Answer = {
  viewer: {
    login: string;
    repository: {
      url: string;
      isArchived: boolean;
      pullRequests: { pageInfo: { hasNextPage: boolean }; nodes: Pull[] };
    } | null;
  };
};

const VERDICTS = ['APPROVED', 'CHANGES_REQUESTED'];

function isWaiting(pull: Pull, owner: string) {
  const judged = pull.latestOpinionatedReviews.nodes.some(
    ({ state, author, commit }) =>
      VERDICTS.includes(state) && author?.login === owner && commit?.oid === pull.headRefOid,
  );
  return !pull.isDraft && pull.mergeable !== 'CONFLICTING' && !!pull.autoMergeRequest && !judged;
}

/**
 * When the wait started: when auto-merge was turned on. A newer last commit restarted it at its push, which GitHub
 * does not date, so no time is given.
 */
function start({ autoMergeRequest, commits }: Pull) {
  const enabled = Date.parse(autoMergeRequest?.enabledAt ?? '');
  const committed = Date.parse(commits.nodes[0]?.commit.committedDate ?? '');
  return committed <= enabled ? new Date(enabled).toISOString() : null;
}

/** `unread` says that some of these pull requests may be missing, so that the other waits are still shown. */
export async function readToolWaits(key: string, post: GitHubPost) {
  try {
    const { viewer } = await query<Answer>(key, post, TOOL_WAITS, {});
    const { repository, login } = viewer;
    // Not selected on the key.
    if (!repository) return { waits: [], unread: true };
    if (repository.isArchived) return { waits: [], unread: false };
    const waits = repository.pullRequests.nodes
      .filter((pull) => isWaiting(pull, login))
      .map((pull) => ({
        repository: TOOL,
        number: pull.number,
        url: pull.url,
        since: start(pull),
        unchecked: true,
      }));
    return { waits, unread: repository.pullRequests.pageInfo.hasNextPage };
  } catch {
    // Nothing of the error is passed on. A refused key is already reported by the reading of the other waits.
    return { waits: [], unread: true };
  }
}
