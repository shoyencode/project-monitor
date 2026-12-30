import type { WaitStats } from './projects';
import { duration } from './waits';

/** How long pull requests waited for the owner's approval. Nothing here lets the reader act. */
export function Waits({ count, median, longest }: WaitStats) {
  return (
    <section className="card waits" aria-labelledby="waits">
      <h2 id="waits">Approval waits</h2>
      {count === 0 ? (
        <p>No wait ended in the last 30 days.</p>
      ) : (
        <>
          <p className="muted">Waits that ended in the last 30 days.</p>
          <dl>
            <div>
              <dt>Waits</dt>
              <dd>{count}</dd>
            </div>
            <div>
              <dt>Median</dt>
              <dd>{duration(median)}</dd>
            </div>
            <div>
              <dt>Longest</dt>
              <dd>{duration(longest)}</dd>
            </div>
          </dl>
        </>
      )}
      <p className="muted">Pull requests of projects-management without a gate status are not counted.</p>
    </section>
  );
}
