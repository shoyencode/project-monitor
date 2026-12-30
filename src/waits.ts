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
