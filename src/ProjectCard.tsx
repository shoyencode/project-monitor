import { useId } from 'react';
import { Pace } from './Pace';
import type { Project } from './projects';

const STATES = {
  'In progress': { symbol: '◐', tone: 'progress', idle: 'Nothing started yet' },
  Blocked: { symbol: '■', tone: 'blocked', idle: 'An issue is blocked' },
  'To do': { symbol: '○', tone: 'todo', idle: 'Nothing started yet' },
  Done: { symbol: '✓', tone: 'done', idle: 'Nothing left to do' },
};

export function ProjectCard({ project }: { project: Project }) {
  const { name, state, currentWork, done, left, pace } = project;
  const { symbol, tone, idle } = STATES[state];
  const title = useId();
  return (
    <article className="card" aria-labelledby={title}>
      <div className="card-title">
        <h2 id={title}>
          <a href={`#/${encodeURIComponent(name)}`}>{name}</a>
        </h2>
        <span className={`state ${tone}`}>
          <span aria-hidden="true">{symbol}</span>
          <span>{state}</span>
        </span>
      </div>
      <div className="work">
        <p>Current work</p>
        {currentWork.length === 0 ? (
          <span className="muted">{idle}</span>
        ) : (
          <ul>
            {currentWork.map((issue) => (
              <li key={issue.number}>
                <a href={issue.url}>
                  #{issue.number} {issue.title}
                </a>
              </li>
            ))}
          </ul>
        )}
      </div>
      {/* The two counts below say the same in words. */}
      <div className="bar" aria-hidden="true">
        <div style={{ width: `${(100 * done) / (done + left || 1)}%` }} />
      </div>
      <p className="counts">
        <span>{done} done</span>
        <span>{left} left</span>
      </p>
      <Pace counts={pace} />
    </article>
  );
}
