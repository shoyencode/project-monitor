import { progress, syncWaits, type Wait } from './waits';

export type Waits = { waits: Wait[]; reading: boolean; problem?: string };

const time = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/**
 * Reads the approval waits, over as many calls as it takes. With `show`, each answer is shown as it comes and a
 * failure is said with what was found; without it, a failure fails the whole reading of the page.
 */
export async function readWaiting(open: () => boolean, show?: (waits: Waits) => void): Promise<Waits | 'signed-out'> {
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
    if (!show) throw new Error(problem);
    return { waits: state.waits, reading: false, problem };
  }
}

/** The pull requests that wait for the owner's approval. Nothing here lets the reader act. */
export function Waiting({ waits, reading, problem }: Waits) {
  return (
    <section className="waiting" aria-labelledby="waiting">
      <h2 id="waiting">Waiting for your approval</h2>
      {waits.length > 0 && (
        <ul>
          {waits.map(({ repository, number, url, since, unchecked }) => (
            <li key={url} className="card">
              <a href={url}>
                {repository} #{number}
              </a>
              <span className="muted">
                {since ? (
                  <>
                    since <time dateTime={since}>{time.format(new Date(since))}</time>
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
