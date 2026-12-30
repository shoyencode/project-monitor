/** What POST /api/waits/sync answers. */
/** `since` is null when GitHub does not date the start of the wait. `unchecked`: its checks were not looked at. */
export type Wait = { repository: string; number: number; url: string; since: string | null; unchecked?: boolean };
type Answer = { waits: Wait[]; more: boolean; refused?: boolean; toolUnread?: boolean; error?: string };

/** Fails with a sentence for the reader. */
export async function syncWaits(): Promise<Answer | 'signed-out'> {
  let response: Response;
  let answer: Answer;
  try {
    response = await fetch('/api/waits/sync', { method: 'POST' });
    if (response.status === 401) return 'signed-out';
    answer = await response.json();
  } catch {
    throw new Error('Check your connection.');
  }
  if (!response.ok || !answer.waits) throw new Error(answer.error ?? 'Try again later.');
  return answer;
}

/** The first reading of a long history takes several calls. What is left is read at the next opening. */
export const MAX_CALLS = 50;

/** What to show after the `call`th answer: whether to ask again, and what went wrong. */
export function progress({ more, refused, toolUnread }: Pick<Answer, 'more' | 'refused' | 'toolUnread'>, call: number) {
  const reading = more && call < MAX_CALLS;
  let problem: string | undefined;
  if (more && !reading) problem = 'Not everything could be read yet. Open the dashboard again to continue.';
  else if (refused) problem = 'Some repositories could not be read.';
  if (toolUnread) {
    const tool = 'The pull requests of projects-management could not all be read.';
    problem = problem ? `${problem} ${tool}` : tool;
  }
  return { reading, problem };
}
