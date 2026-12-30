/** What POST /api/waits/sync answers. */
export type Wait = { repository: string; number: number; url: string; since: string };
type Answer = { waits: Wait[]; more: boolean; refused?: boolean; error?: string };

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
export function progress({ more, refused }: Pick<Answer, 'more' | 'refused'>, call: number) {
  const reading = more && call < MAX_CALLS;
  let problem: string | undefined;
  if (more && !reading) problem = 'Not everything could be read yet. Open the dashboard again to continue.';
  else if (refused) problem = 'Some repositories could not be read.';
  return { reading, problem };
}
