import { useId } from 'react';
import type { Project } from './projects';

/** Issues finished in each of the last 8 periods of 7 days, the oldest first. */
export function Pace({ counts }: { counts: number[] }) {
  const highest = Math.max(1, ...counts);
  return (
    <div>
      <p className="pace-title">Finished per week</p>
      <ol className="pace" aria-label="Issues finished per week">
        {counts.map((count, i) => {
          const end = 7 * (counts.length - 1 - i);
          return (
            <li key={end}>
              <span>{count}</span>
              <span className="hidden-text">
                {' '}
                finished, {end} to {end + 7} days ago
              </span>
              <div aria-hidden="true">
                <span style={{ height: `${(100 * count) / highest}%` }} />
              </div>
            </li>
          );
        })}
      </ol>
      <p className="pace-ends" aria-hidden="true">
        <span>8 weeks ago</span>
        <span>now</span>
      </p>
    </div>
  );
}

export function TotalPace({ projects }: { projects: Project[] }) {
  const title = useId();
  const counts = Array.from({ length: 8 }, (_, i) => projects.reduce((sum, { pace }) => sum + (pace[i] ?? 0), 0));
  return (
    <section className="card total" aria-labelledby={title}>
      <h2 id={title}>Pace of all projects</h2>
      <Pace counts={counts} />
    </section>
  );
}
