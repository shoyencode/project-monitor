import { TotalPace } from './Pace';
import { ProjectRow } from './ProjectRow';
import { fetchProjects, type Project } from './projects';
import { type Read, Updated, useReading } from './reading';
import { readWaiting, Waiting, type Waits } from './Waiting';

type Data = { projects: Project[]; waiting?: Waits };

/** The projects, then the approval waits. With no project, there is nothing to wait for. */
const read: Read<Data> = async (open, show, before) => {
  const projects = await fetchProjects();
  if (projects === 'signed-out') return projects;
  if (projects.length === 0) return { projects };
  const shown = show && ((waiting: Waits) => show({ projects, waiting }));
  const waiting = await readWaiting(open, shown, before?.waiting?.waits);
  return waiting === 'signed-out' ? waiting : { projects, waiting };
};

export function NoProjects() {
  return (
    <div className="card notice">
      <h2>No projects yet</h2>
      <p className="muted">
        The GitHub key reads no followed project (topic “agent-team”, not archived) and not the “projects-management”
        repository.
      </p>
    </div>
  );
}

export function Dashboard({ onSignedOut }: { onSignedOut: () => void }) {
  const page = useReading(read, onSignedOut);
  const { data, problem, busy, reload } = page;

  if (!data) {
    if (problem && !busy) {
      return (
        <div className="card notice" role="alert">
          <h2>Projects could not be loaded</h2>
          <p className="muted">{problem}</p>
          <button type="button" className="primary" onClick={reload}>
            Try again
          </button>
        </div>
      );
    }
    return (
      <>
        <p role="status" className="muted">
          Loading your projects…
        </p>
        <div className="cards" aria-hidden="true">
          {[1, 2, 3].map((card) => (
            <div key={card} className="card outline">
              <div />
              <div />
              <div />
            </div>
          ))}
        </div>
      </>
    );
  }
  return (
    <>
      <Updated {...page} />
      {data.projects.length === 0 ? (
        <NoProjects />
      ) : (
        <>
          <div className="strip">
            {data.waiting && <Waiting {...data.waiting} />}
            <TotalPace projects={data.projects} />
          </div>
          <div className="card rows">
            {/* Each line says what its figures are: these names are for the eye. */}
            <div className="columns" aria-hidden="true">
              <span>Project</span>
              <span>State</span>
              <span>Current work</span>
              <span>Issues</span>
              <span>Finished per week</span>
            </div>
            {data.projects.map((project) => (
              <ProjectRow key={project.url} project={project} />
            ))}
          </div>
        </>
      )}
    </>
  );
}
