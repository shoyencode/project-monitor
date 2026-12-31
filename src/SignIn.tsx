import { type FormEvent, useState } from 'react';
import app from '../app.json';
import { register, ServerError, signIn } from './passkey';

export function SignIn({ onSignedIn }: { onSignedIn: () => void }) {
  const [settingUp, setSettingUp] = useState(false);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function attempt(action: () => Promise<void>, failure: string) {
    setBusy(true);
    setError('');
    try {
      await action();
      onSignedIn();
    } catch (problem) {
      setError(problem instanceof ServerError ? problem.message : failure);
      setBusy(false);
    }
  }

  function setUp(event: FormEvent) {
    event.preventDefault();
    attempt(() => register(code), 'No passkey was created. Try again.');
  }

  return (
    <main className="panel">
      <h1 tabIndex={-1}>{app.name}</h1>
      <p className="muted">{app.description}</p>
      <button
        type="button"
        className="primary"
        disabled={busy}
        onClick={() => attempt(signIn, 'No passkey was used. If this device has none yet, set it up first.')}
      >
        Sign in with a passkey
      </button>
      <button type="button" aria-expanded={settingUp} onClick={() => setSettingUp(!settingUp)}>
        Set up this device
      </button>
      {settingUp && (
        <form onSubmit={setUp}>
          <label htmlFor="setup-code">Setup code</label>
          <input
            id="setup-code"
            type="password"
            autoComplete="off"
            required
            value={code}
            onChange={(event) => setCode(event.target.value)}
          />
          <button type="submit" disabled={busy}>
            Create a passkey
          </button>
        </form>
      )}
      {error && (
        <p role="alert" className="alert">
          {error}
        </p>
      )}
    </main>
  );
}
