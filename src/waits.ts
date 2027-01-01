import { SERVER_PROBLEM } from './projects';

/** What POST /api/waits/sync answers. */
/** `since` is null when GitHub does not date the start of the wait. `unchecked`: its checks were not looked at. */
export type Wait = { repository: string; number: number; url: string; since: string | null; unchecked?: boolean };
/** `changed`: this call stored something new. */
type Answer = {
  waits: Wait[];
  more: boolean;
  refused?: boolean;
  changed?: boolean;
  toolUnread?: boolean;
  error?: string;
};

/** Fails with a sentence for the reader. */
export async function syncWaits(): Promise<Answer | 'signed-out'> {
  let response: Response;
  try {
    response = await fetch('/api/waits/sync', { method: 'POST' });
  } catch {
    throw new Error('Check your connection.');
  }
  if (response.status === 401) return 'signed-out';
  const answer: Answer | null = await response.json().catch(() => null);
  if (!response.ok || !answer?.waits) throw new Error(answer?.error ?? SERVER_PROBLEM);
  return answer;
}

/** The first reading of a long history takes several calls. What is left is read at the next opening. */
export const MAX_CALLS = 200;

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

/**
 * Reads all that is new about approval waits, over as many calls as it takes, while `open`. Says what went wrong, if
 * anything, and whether something new was stored.
 */
export async function readWaits(
  open: () => boolean = () => true,
): Promise<'signed-out' | { problem?: string; changed: boolean }> {
  let changed = false;
  try {
    for (let call = 1; open(); call++) {
      const answer = await syncWaits();
      if (answer === 'signed-out') return answer;
      changed ||= !!answer.changed;
      const { reading, problem } = progress(answer, call);
      if (!reading) return { problem, changed };
    }
    return { changed };
  } catch (error) {
    return { problem: `Approval waits could not be read. ${(error as Error).message}`, changed };
  }
}

/** A length of time in its two largest units. */
export function duration(milliseconds: number) {
  const seconds = Math.round(milliseconds / 1000);
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  const two = (large: number, unit: string, small: number, other: string) =>
    small ? `${large} ${unit} ${small} ${other}` : `${large} ${unit}`;
  if (minutes < 1440) return two(Math.floor(minutes / 60), 'h', minutes % 60, 'min');
  const hours = Math.round(minutes / 60);
  return two(Math.floor(hours / 24), 'd', hours % 24, 'h');
}
