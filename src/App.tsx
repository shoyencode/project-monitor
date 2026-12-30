import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { Dashboard } from './Dashboard';
import { History } from './History';
import { Project } from './Project';
import { post } from './passkey';
import { openedProject } from './projects';
import { SignIn } from './SignIn';

/** No repository has a slash in its name, so this address cannot be that of a project. */
const HISTORY = '-/history';

type State = 'loading' | 'failed' | 'signed-out' | 'signed-in';

export function App() {
  const [state, setState] = useState<State>('loading');
  const project = useSyncExternalStore(
    (change) => {
      window.addEventListener('hashchange', change);
      return () => window.removeEventListener('hashchange', change);
    },
    () => openedProject(window.location.hash),
  );

  const load = useCallback(async () => {
    setState('loading');
    try {
      const response = await fetch('/api/auth/session');
      if (!response.ok) throw new Error('No session answer');
      setState((await response.json()).signedIn ? 'signed-in' : 'signed-out');
    } catch {
      setState('failed');
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const showSignIn = useCallback(() => setState('signed-out'), []);

  if (state === 'signed-out') return <SignIn onSignedIn={() => setState('signed-in')} />;
  if (state === 'loading') {
    return (
      <main className="panel">
        <p role="status">Loading…</p>
      </main>
    );
  }
  if (state === 'failed') {
    return (
      <main className="panel">
        <p role="alert">The application could not be reached. Check your connection.</p>
        <button type="button" onClick={load}>
          Try again
        </button>
      </main>
    );
  }
  return (
    <main>
      <header>
        <h1>{project === HISTORY ? 'History' : project || 'Projects'}</h1>
        <button
          type="button"
          onClick={() =>
            post('sign-out').then(
              () => setState('signed-out'),
              () => setState('failed'),
            )
          }
        >
          Sign out
        </button>
      </header>
      {project === HISTORY ? (
        <History onSignedOut={showSignIn} />
      ) : project ? (
        <Project key={project} name={project} onSignedOut={showSignIn} />
      ) : (
        <>
          <p className="links">
            <a href={`#/${HISTORY}`}>History</a>
          </p>
          <Dashboard onSignedOut={showSignIn} />
        </>
      )}
    </main>
  );
}
