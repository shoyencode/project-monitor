import { useCallback, useState } from 'react';
import { fetchProject, type Item, type ProjectDetail } from './projects';
import { Updated, useReading } from './reading';

const STATUSES: Record<Item['status'], { symbol: string; tone: string }> = {
  'In progress': { symbol: '◐', tone: 'progress' },
  Open: { symbol: '◐', tone: 'progress' },
  Blocked: { symbol: '■', tone: 'blocked' },
  'To do': { symbol: '○', tone: 'todo' },
  Draft: { symbol: '○', tone: 'todo' },
  Done: { symbol: '✓', tone: 'done' },
  Merged: { symbol: '✓', tone: 'done' },
  'Not planned': { symbol: '✕', tone: 'todo' },
  Closed: { symbol: '✕', tone: 'todo' },
};
const TYPES = { issue: 'Issue', pull: 'Pull request' };
const BATCH = 50;

export function Project({ name, onSignedOut }: { name: string; onSignedOut: () => void }) {
  const page = useReading(
    useCallback(() => fetchProject(name), [name]),
    onSignedOut,
  );
  const { data, problem, busy, reload } = page;

  return (
    <>
      <p className="links">
        <a href="#/">All projects</a>
        {data && <a href={data.url}>Open on GitHub</a>}
      </p>
      <Updated {...page} />
      {!data && problem && !busy ? (
        <div className="card notice" role="alert">
          <h2>This project could not be loaded</h2>
          <p className="muted">{problem}</p>
          <button type="button" className="primary" onClick={reload}>
            Try again
          </button>
        </div>
      ) : !data ? (
        <p role="status" className="muted">
          Loading issues and pull requests…
        </p>
      ) : (
        <Items project={data} />
      )}
    </>
  );
}

/** The statuses to choose from: those of the items, and the chosen one even once no item has it any more. */
export function statusChoices(items: Pick<Item, 'status'>[], chosen: string) {
  return Object.keys(STATUSES).filter((known) => known === chosen || items.some((item) => item.status === known));
}

function Items({ project }: { project: ProjectDetail }) {
  const { items, more, pullsHidden } = project;
  const [search, setSearch] = useState('');
  const [type, setType] = useState('');
  const [status, setStatus] = useState('');
  const [shown, setShown] = useState(BATCH);

  const words = search.trim().toLowerCase().split(/\s+/);
  const matching = items.filter(
    (item) =>
      (!type || item.type === type) &&
      (!status || item.status === status) &&
      words.every((word) => `#${item.number} ${item.title}`.toLowerCase().includes(word)),
  );
  const present = statusChoices(items, status);
  /** A new search or filter starts again from the first items. */
  const change = (set: (value: string) => void) => (event: { target: { value: string } }) => {
    set(event.target.value);
    setShown(BATCH);
  };

  return (
    <>
      {pullsHidden && (
        <p className="alert">
          Pull requests may be missing: the GitHub key lacks the permission “Pull requests: Read-only”.
        </p>
      )}
      {items.length === 0 ? (
        <div className="card notice">
          <h2>{pullsHidden ? 'No issues yet' : 'No issues or pull requests yet'}</h2>
          <p className="muted">They appear here as soon as GitHub has some.</p>
        </div>
      ) : (
        <>
          <search className="filters">
            <label className="search">
              Search
              <input type="search" value={search} onChange={change(setSearch)} />
            </label>
            <label>
              Type
              <select value={type} onChange={change(setType)}>
                <option value="">All types</option>
                <option value="issue">Issues</option>
                <option value="pull">Pull requests</option>
              </select>
            </label>
            <label>
              Status
              <select value={status} onChange={change(setStatus)}>
                <option value="">All statuses</option>
                {present.map((known) => (
                  <option key={known}>{known}</option>
                ))}
              </select>
            </label>
          </search>
          <p role="status" className="muted">
            {matching.length} of {items.length}
            {more && `. Only the latest ${items.length} are listed here: GitHub has older ones.`}
          </p>
          {matching.length === 0 ? (
            <div className="card notice">
              <h2>Nothing matches</h2>
              <button
                type="button"
                onClick={() => {
                  setSearch('');
                  setType('');
                  setStatus('');
                }}
              >
                Clear search and filters
              </button>
            </div>
          ) : (
            <ul className="items">
              {matching.slice(0, shown).map((item) => (
                <li key={item.number} className="card">
                  <a href={item.url}>
                    #{item.number} {item.title}
                  </a>
                  <p className="meta">
                    <span className={`state ${STATUSES[item.status].tone}`}>
                      <span aria-hidden="true">{STATUSES[item.status].symbol}</span>
                      <span>{item.status}</span>
                    </span>
                    <span className="muted">{TYPES[item.type]}</span>
                  </p>
                </li>
              ))}
            </ul>
          )}
          {matching.length > shown && (
            <button type="button" className="more" onClick={() => setShown(shown + BATCH)}>
              Show more
            </button>
          )}
        </>
      )}
    </>
  );
}
