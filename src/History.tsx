import { fetchHistory, type HistoryEvent, type WaitStats } from './projects';
import { type Read, Updated, useReading } from './reading';
import { Waits } from './Waits';
import { readWaits } from './waits';

type Data = { events: HistoryEvent[]; partial?: boolean; waits?: WaitStats; problem?: string };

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

// The approvals come from what is stored: what is new is read first. A failure there does not hide the rest.
const read: Read<Data> = async () => {
  const waits = await readWaits();
  if (waits === 'signed-out') return waits;
  const history = await fetchHistory();
  return history === 'signed-out' ? history : { ...history, problem: waits.problem };
};

/** What changed lately in all projects. Nothing here lets the reader act. */
export function History({ onSignedOut }: { onSignedOut: () => void }) {
  const page = useReading(read, onSignedOut);
  const { data, problem, busy, reload } = page;

  return (
    <>
      <p className="links">
        <a href="#/">All projects</a>
      </p>
      <Updated {...page} />
      {!data && problem && !busy ? (
        <div className="card notice" role="alert">
          <h2>The history could not be loaded</h2>
          <p className="muted">{problem}</p>
          <button type="button" className="primary" onClick={reload}>
            Try again
          </button>
        </div>
      ) : !data ? (
        <p role="status" className="muted">
          Loading the history…
        </p>
      ) : (
        <>
          {data.partial && <p className="alert">Some events may be missing: there was too much to read.</p>}
          {data.problem && <p className="muted">{data.problem}</p>}
          {data.waits && <Waits {...data.waits} />}
          {data.events.length === 0 ? (
            <div className="card notice">
              <h2>Nothing has happened yet</h2>
              <p className="muted">Changes to issues and pull requests appear here.</p>
            </div>
          ) : (
            <ol className="items">
              {data.events.map(({ project, type, number, title, url, kind, at }) => (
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
