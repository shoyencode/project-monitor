import { useEffect, useState } from 'react';
import { syncWaits, type Wait } from './waits';

type State = { waits: Wait[]; reading: boolean; problem?: string };

/** The first reading of a long history takes several calls. What is left is read at the next opening. */
const MAX_CALLS = 50;

const time = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** The pull requests that wait for the owner's approval. Nothing here lets the reader act. */
export function Waiting({ onSignedOut }: { onSignedOut: () => void }) {
  const [{ waits, reading, problem }, setState] = useState<State>({ waits: [], reading: true });

  useEffect(() => {
    let shown = true;
    const load = async () => {
      let found: Wait[] = [];
      try {
        for (let call = 1; shown; call++) {
          const answer = await syncWaits();
          if (answer === 'signed-out') return onSignedOut();
          found = answer.waits;
          const reading = answer.more && call < MAX_CALLS;
          const problem = answer.refused ? 'Some repositories could not be read.' : undefined;
          if (shown) setState({ waits: found, reading, problem });
          if (!reading) return;
        }
      } catch (error) {
        const problem = `Approval waits could not be read. ${(error as Error).message}`;
        if (shown) setState({ waits: found, reading: false, problem });
      }
    };
    load();
    return () => {
      shown = false;
    };
  }, [onSignedOut]);

  return (
    <section className="waiting" aria-labelledby="waiting">
      <h2 id="waiting">Waiting for your approval</h2>
      {waits.length > 0 && (
        <ul>
          {waits.map(({ repository, number, url, since }) => (
            <li key={url} className="card">
              <a href={url}>
                {repository} #{number}
              </a>
              <span className="muted">
                since <time dateTime={since}>{time.format(new Date(since))}</time>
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
