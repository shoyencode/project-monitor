import { useCallback, useEffect, useState } from 'react';
import { TotalPace } from './Pace';
import { ProjectCard } from './ProjectCard';
import { fetchProjects, type Project } from './projects';
import { Waiting } from './Waiting';

type State = { projects: Project[] } | { error: string } | 'loading';

export function NoProjects() {
  return (
    <div className="card notice">
      <h2>No projects yet</h2>
      <p className="muted">
        No repository that the GitHub key can read has the topic “agent-team” without being archived. Only those are
        followed projects.
      </p>
    </div>
  );
}

export function Dashboard({ onSignedOut }: { onSignedOut: () => void }) {
  const [state, setState] = useState<State>('loading');

  const load = useCallback(async () => {
    setState('loading');
    try {
      const projects = await fetchProjects();
      if (projects === 'signed-out') onSignedOut();
      else setState({ projects });
    } catch (problem) {
      setState({ error: (problem as Error).message });
    }
  }, [onSignedOut]);

  useEffect(() => {
    load();
  }, [load]);

  if (state === 'loading') {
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
  if ('error' in state) {
    return (
      <div className="card notice" role="alert">
        <h2>Projects could not be loaded</h2>
        <p className="muted">{state.error}</p>
        <button type="button" className="primary" onClick={load}>
          Try again
        </button>
      </div>
    );
  }
  if (state.projects.length === 0) return <NoProjects />;
  return (
    <>
      <Waiting onSignedOut={onSignedOut} />
      <TotalPace projects={state.projects} />
      <div className="cards">
        {state.projects.map((project) => (
          <ProjectCard key={project.url} project={project} />
        ))}
      </div>
    </>
  );
}
