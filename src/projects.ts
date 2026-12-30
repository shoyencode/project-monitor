/** What GET /api/projects answers. The rules for the state and the counts are in docs/DECISIONS.md. */
export type Project = {
  name: string;
  url: string;
  state: 'In progress' | 'Blocked' | 'To do' | 'Done';
  currentWork: { number: number; title: string; url: string }[];
  done: number;
  left: number;
  /** Issues finished in each of the last 8 periods of 7 days, the oldest first. */
  pace: number[];
};

const UNREACHABLE = 'Check your connection, then try again.';
/** The server answered, but not with what the application writes, such as Cloudflare's error page. */
export const SERVER_PROBLEM = 'The server had a problem. Try again later.';

export type Item = {
  number: number;
  title: string;
  url: string;
  type: 'issue' | 'pull';
  status: 'To do' | 'In progress' | 'Blocked' | 'Done' | 'Not planned' | 'Draft' | 'Open' | 'Merged' | 'Closed';
};

/** What GET /api/projects/:name answers. */
export type ProjectDetail = { name: string; url: string; items: Item[]; more?: boolean; pullsHidden?: boolean };

/** The name of the project whose page is open, from an address such as /#/alpha. */
export function openedProject(hash: string) {
  const name = hash.replace(/^#\/?/, '');
  try {
    return decodeURIComponent(name);
  } catch {
    // Such as /#/100%: the project page then says that there is no such project.
    return name;
  }
}

/** Fails with a sentence for the reader. */
async function read<Answer>(address: string, field: keyof Answer): Promise<Answer | 'signed-out'> {
  let response: Response;
  try {
    response = await fetch(address);
  } catch {
    throw new Error(UNREACHABLE);
  }
  if (response.status === 401) return 'signed-out';
  const answer: (Answer & { error?: string }) | null = await response.json().catch(() => null);
  if (!response.ok || !answer?.[field]) throw new Error(answer?.error ?? SERVER_PROBLEM);
  return answer;
}

export async function fetchProjects() {
  const answer = await read<{ projects: Project[] }>('/api/projects', 'projects');
  return answer === 'signed-out' ? answer : answer.projects;
}

export function fetchProject(name: string) {
  return read<ProjectDetail>(`/api/projects/${encodeURIComponent(name)}`, 'items');
}

/** What GET /api/history answers: the latest events, newest first. `partial` says that some could not be read. */
export type HistoryEvent = {
  project: string;
  type: 'issue' | 'pull';
  number: number;
  title: string;
  url: string;
  kind:
    | 'opened'
    | 'reopened'
    | 'done'
    | 'not_planned'
    | 'merged'
    | 'closed'
    | 'blocked'
    | 'unblocked'
    | 'started'
    | 'stopped'
    | 'approval_asked'
    | 'approval_given';
  at: string;
};

/** How long the waits that ended in the last 30 days were, in milliseconds. */
export type WaitStats = { count: number; median: number; longest: number };
type History = { events: HistoryEvent[]; partial?: boolean; waits?: WaitStats };
export function fetchHistory() {
  return read<History>('/api/history', 'events');
}
