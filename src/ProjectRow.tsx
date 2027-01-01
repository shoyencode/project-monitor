import { useId } from 'react';
import { Pace } from './Pace';
import type { Project } from './projects';

const STATES = {
  'In progress': { symbol: '◐', tone: 'progress', idle: 'Nothing started yet' },
  Blocked: { symbol: '■', tone: 'blocked', idle: 'An issue is blocked' },
  'To do': { symbol: '○', tone: 'todo', idle: 'Nothing started yet' },
  Done: { symbol: '✓', tone: 'done', idle: 'Nothing left to do' },
};

/** One project on one line. Only its first current issue is shown: the project page lists them all. */
export function ProjectRow({ project }: { project: Project }) {
  const { name, state, currentWork, done, left, pace } = project;
  const { symbol, tone, idle } = STATES[state];
  const [first, ...others] = currentWork;
  const title = useId();
  return (
    <article className="row" aria-labelledby={title}>
      <h2 id={title}>
        <a href={`#/${encodeURIComponent(name)}`} title={name}>
          {name}
        </a>
      </h2>
      <span className={`state ${tone}`}>
        <span aria-hidden="true">{symbol}</span>
        <span>{state}</span>
      </span>
      <div className="work">
        <span className="hidden-text">Current work: </span>
        {first ? (
          <a href={first.url} title={first.title}>
            #{first.number} {first.title}
          </a>
        ) : (
          <span className="idle muted">{idle}</span>
        )}
        {others.length > 0 && <span className="more-work muted">+{others.length} more</span>}
      </div>
      <div className="issues">
        {/* The two counts below say the same in words. */}
        <div className="bar" aria-hidden="true">
          <div style={{ width: `${(100 * done) / (done + left || 1)}%` }} />
        </div>
        <p className="counts">
          <span>{done} done</span>
          <span>{left} left</span>
        </p>
      </div>
      <Pace counts={pace} />
    </article>
  );
}
