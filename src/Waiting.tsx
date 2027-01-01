import { dayTime } from './time';
import { progress, syncWaits, type Wait } from './waits';

export type Waits = { waits: Wait[]; reading: boolean; problem?: string };

/**
 * Reads the approval waits, over as many calls as it takes. With `show`, each answer is shown as it comes. A
 * failure is said with the waits `listed` before, or else with those just found.
 */
export async function readWaiting(
  open: () => boolean,
  show?: (waits: Waits) => void,
  listed?: Wait[],
): Promise<Waits | 'signed-out'> {
  let state: Waits = { waits: [], reading: true };
  show?.(state);
  try {
    for (let call = 1; state.reading && open(); call++) {
      const answer = await syncWaits();
      if (answer === 'signed-out') return answer;
      state = { waits: answer.waits, ...progress(answer, call) };
      show?.(state);
    }
    return state;
  } catch (error) {
    const problem = `Approval waits could not be read. ${(error as Error).message}`;
    return { waits: listed ?? state.waits, reading: false, problem };
  }
}

/** The pull requests that wait for the owner's approval. Nothing here lets the reader act. */
export function Waiting({ waits, reading, problem }: Waits) {
  return (
    <section className="card waiting" aria-labelledby="waiting">
      <h2 id="waiting">
        Waiting for your approval
        {waits.length > 0 && ` (${waits.length})`}
      </h2>
      {waits.length > 0 && (
        <ul>
          {waits.map(({ repository, number, url, since, unchecked }) => (
            <li key={url}>
              <a href={url}>
                {repository} #{number}
              </a>
              <span className="muted">
                {since ? (
                  <>
                    since <time dateTime={since}>{dayTime.format(new Date(since))}</time>
                  </>
                ) : (
                  'start unknown'
                )}
                {unchecked && ', checks not looked at'}
              </span>
            </li>
          ))}
        </ul>
      )}
      {reading && (
        <p role="status" className="muted">
          Checking what waits for your approval…
        </p>
      )}
      {problem && <p className="muted">{problem}</p>}
      {!reading && !problem && waits.length === 0 && <p className="muted">Nothing is waiting for your approval.</p>}
    </section>
  );
}
