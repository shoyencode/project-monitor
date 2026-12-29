import { useCallback, useEffect, useState } from 'react';
import { Dashboard } from './Dashboard';
import { post } from './passkey';
import { SignIn } from './SignIn';

type State = 'loading' | 'failed' | 'signed-out' | 'signed-in';

export function App() {
  const [state, setState] = useState<State>('loading');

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
        <h1>Projects</h1>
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
      <Dashboard onSignedOut={showSignIn} />
    </main>
  );
}
