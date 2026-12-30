import { useCallback, useEffect, useState } from 'react';
import { fetchHistory, type HistoryEvent, type WaitStats } from './projects';

import { Waits } from './Waits';
import { readWaits } from './waits';

type Read = { events: HistoryEvent[]; partial?: boolean; waits?: WaitStats; problem?: string };
type State = Read | { error: string } | 'loading';

const time = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

const WHAT: Record<HistoryEvent['kind'], (item: string) => string> = {
  opened: (item) => `${item} opened`,
  reopened: (item) => `${item} reopened`,
  done: (item) => `${item} closed as done`,
  not_planned: (item) => `${item} closed as not planned`,
  merged: (item) => `${item} merged`,
  closed: (item) => `${item} closed without merge`,
  blocked: () => '“blocked” added',
  unblocked: () => '“blocked” removed',
  started: () => '“in-progress” added',
  stopped: () => '“in-progress” removed',
  approval_asked: () => 'Approval asked',
  approval_given: () => 'Approval given',
};

/** What changed lately in all projects. Nothing here lets the reader act. */
export function History({ onSignedOut }: { onSignedOut: () => void }) {
  const [state, setState] = useState<State>('loading');

  const load = useCallback(async () => {
    setState('loading');
    try {
      // The approvals come from what is stored: what is new is read first. A failure there does not hide the rest.
      const read = await readWaits();
      if (read === 'signed-out') return onSignedOut();
      const history = await fetchHistory();
      if (history === 'signed-out') onSignedOut();
      else setState({ ...history, problem: read.problem });
    } catch (problem) {
      setState({ error: (problem as Error).message });
    }
  }, [onSignedOut]);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <>
      <p className="links">
        <a href="#/">All projects</a>
      </p>
      {state === 'loading' ? (
        <p role="status" className="muted">
          Loading the history…
        </p>
      ) : 'error' in state ? (
        <div className="card notice" role="alert">
          <h2>The history could not be loaded</h2>
          <p className="muted">{state.error}</p>
          <button type="button" className="primary" onClick={load}>
            Try again
          </button>
        </div>
      ) : (
        <>
          {state.partial && <p className="alert">Some events may be missing: there was too much to read.</p>}
          {state.problem && <p className="muted">{state.problem}</p>}
          {state.waits && <Waits {...state.waits} />}
          {state.events.length === 0 ? (
            <div className="card notice">
              <h2>Nothing has happened yet</h2>
              <p className="muted">Changes to issues and pull requests appear here.</p>
            </div>
          ) : (
            <ol className="items">
              {state.events.map(({ project, type, number, title, url, kind, at }) => (
                <li key={`${url} ${kind} ${at}`} className="card">
                  <a href={url}>
                    #{number} {title}
                  </a>
                  <p className="meta">
                    <span>{project}</span>
                    <span>{WHAT[kind](type === 'pull' ? 'Pull request' : 'Issue')}</span>
                    <time className="muted" dateTime={at}>
                      {time.format(new Date(at))}
                    </time>
                  </p>
                </li>
              ))}
            </ol>
          )}
        </>
      )}
    </>
  );
}
