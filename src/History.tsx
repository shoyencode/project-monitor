import { fetchHistory, type HistoryEvent, type WaitStats } from './projects';
import { type Read, Updated, useReading } from './reading';
import { dayTime } from './time';
import { Waits } from './Waits';
import { readWaits } from './waits';

/** `reading`: what is new about approvals is still being read. */
type Data = { events: HistoryEvent[]; partial?: boolean; waits?: WaitStats; problem?: string; reading?: boolean };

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

/**
 * What is stored is shown without waiting, while what is new about approvals is read, which can take many calls. The
 * history is then read again if something was added. A failure there does not hide the rest.
 */
export const readPage: Read<Data> = async (open, show) => {
  let failed = false;
  const collecting = readWaits(() => open() && !failed);
  let history: Awaited<ReturnType<typeof fetchHistory>>;
  try {
    history = await fetchHistory();
  } catch (error) {
    // No series of calls goes on behind a failed page: trying again would start a second one beside it.
    failed = true;
    await collecting;
    throw error;
  }
  if (history === 'signed-out') return history;
  show?.({ ...history, reading: true });
  const waits = await collecting;
  if (waits === 'signed-out') return waits;
  let { problem } = waits;
  if (waits.changed && open()) {
    try {
      const again = await fetchHistory();
      if (again === 'signed-out') return again;
      history = again;
    } catch (error) {
      // What was first read stays, and nothing says that it is still being checked.
      problem = `The history could not be read again. ${(error as Error).message}`;
    }
  }
  return { ...history, problem };
};

/** What changed lately in all projects. Nothing here lets the reader act. */
export function History({ onSignedOut }: { onSignedOut: () => void }) {
  const page = useReading(readPage, onSignedOut);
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
          {data.reading && (
            <p role="status" className="muted">
              Checking for new approvals…
            </p>
          )}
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
                      {dayTime.format(new Date(at))}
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
