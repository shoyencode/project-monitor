import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Dashboard } from './Dashboard';
import { History } from './History';
import { Project } from './Project';
import { post } from './passkey';
import { openedProject } from './projects';
import { SignIn } from './SignIn';

/** No repository has a slash in its name, so this address cannot be that of a project. */
const HISTORY = '-/history';

const FAILURES = {
  unreachable: 'The application could not be reached. Check your connection.',
  server: 'The server had a problem. Try again later.',
};

type State = 'loading' | keyof typeof FAILURES | 'signed-out' | 'signed-in';

/** A request that could not be sent fails with a TypeError. Anything else is an answer the application did not write. */
const failure = (problem: unknown): State => (problem instanceof TypeError ? 'unreachable' : 'server');

export async function readSession(): Promise<State> {
  try {
    const response = await fetch('/api/auth/session');
    if (!response.ok) return 'server';
    const answer = await response.json();
    if (typeof answer?.signedIn !== 'boolean') return 'server';
    return answer.signedIn ? 'signed-in' : 'signed-out';
  } catch (problem) {
    return failure(problem);
  }
}

export async function signOut(): Promise<State> {
  try {
    const answer = await post<{ signedIn?: unknown } | null>('sign-out');
    return answer?.signedIn === false ? 'signed-out' : 'server';
  } catch (problem) {
    return failure(problem);
  }
}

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
    setState(await readSession());
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const showSignIn = useCallback(() => setState('signed-out'), []);

  const heading = project === HISTORY ? 'History' : project || 'Projects';
  /** Empty while loading or after a failure: neither is a page. */
  const page = state === 'signed-in' ? `#/${project}` : state === 'signed-out' ? 'sign-in' : '';

  useEffect(() => {
    document.title = state === 'signed-in' ? `${heading} – Project Monitor` : 'Project Monitor';
  }, [state, heading]);

  // Only a change of page moves the focus: not the first page shown, nor the same page read again.
  const shown = useRef('');
  useEffect(() => {
    if (!page) return;
    if (shown.current && shown.current !== page) document.querySelector('h1')?.focus();
    shown.current = page;
  }, [page]);

  if (state === 'signed-out') return <SignIn onSignedIn={() => setState('signed-in')} />;
  if (state === 'loading') {
    return (
      <main className="panel">
        <p role="status">Loading…</p>
      </main>
    );
  }
  if (state === 'unreachable' || state === 'server') {
    return (
      <main className="panel">
        <p role="alert">{FAILURES[state]}</p>
        <button type="button" onClick={load}>
          Try again
        </button>
      </main>
    );
  }
  return (
    <main className={project === HISTORY ? undefined : project ? 'board named' : 'board'}>
      <header>
        {/* A new element for each page, so that a screen reader says it even if the heading already had the focus. */}
        <h1 key={project} tabIndex={-1}>
          {heading}
        </h1>
        {!project && <a href={`#/${HISTORY}`}>History</a>}
        {project && project !== HISTORY && <a href="#/">All projects</a>}
        <button type="button" onClick={() => signOut().then(setState)}>
          Sign out
        </button>
      </header>
      {project === HISTORY ? (
        <History onSignedOut={showSignIn} />
      ) : project ? (
        <Project key={project} name={project} onSignedOut={showSignIn} />
      ) : (
        <Dashboard onSignedOut={showSignIn} />
      )}
    </main>
  );
}
