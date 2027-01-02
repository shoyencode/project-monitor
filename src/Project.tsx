import { useCallback, useState } from 'react';
import { Pager, useFittingSize } from './Pager';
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

/** What a page holds: the heights are those of a line, and of everything around the lines, in style.css. */
const WIDE_FIT = { least: 12, reserved: 250, row: 30 };
const NARROW_FIT = { least: 7, reserved: 380, row: 51 };

export function Project({ name, onSignedOut }: { name: string; onSignedOut: () => void }) {
  const page = useReading(
    useCallback(() => fetchProject(name), [name]),
    onSignedOut,
  );
  const { data, problem, busy, reload } = page;

  return (
    <>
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
  const [chosenPage, setPage] = useState(0);
  const size = useFittingSize(WIDE_FIT, NARROW_FIT);

  const words = search.trim().toLowerCase().split(/\s+/);
  const matching = items.filter(
    (item) =>
      (!type || item.type === type) &&
      (!status || item.status === status) &&
      words.every((word) => `#${item.number} ${item.title}`.toLowerCase().includes(word)),
  );
  const present = statusChoices(items, status);
  const pages = Math.max(1, Math.ceil(matching.length / size));
  // A new reading can leave fewer pages than the one shown.
  const page = Math.min(chosenPage, pages - 1);
  const first = page * size;
  const lines = matching.slice(first, first + size);
  /** A new search or filter starts again from the first page. */
  const change = (set: (value: string) => void) => (event: { target: { value: string } }) => {
    set(event.target.value);
    setPage(0);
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
          <a href={project.url}>Open on GitHub</a>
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
          <div className="summary">
            {/* Read out when the page of lines changes. */}
            <p role="status" className="muted">
              {matching.length > 0 && `${first + 1}–${first + lines.length} of `}
              {matching.length}
              {matching.length < items.length && ` matching, ${items.length} in all`}
              {more && `. Only the latest ${items.length} are listed here: GitHub has older ones.`}
            </p>
            <a href={project.url}>Open on GitHub</a>
          </div>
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
            <div className="card rows">
              {/* Each line says its status and type: these names are for the eye. */}
              <div className="columns line" aria-hidden="true">
                <span>Title</span>
                <span>Status</span>
                <span>Type</span>
              </div>
              <ul>
                {lines.map((item) => (
                  <li key={item.number} className="line">
                    <a href={item.url} title={item.title}>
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
            </div>
          )}
          <Pager page={page} pages={pages} onPage={setPage} />
        </>
      )}
    </>
  );
}
