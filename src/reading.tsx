import { useCallback, useEffect, useRef, useState } from 'react';

/** A page reads itself again this long after its last reading, as long as it is visible. */
const EVERY = 5 * 60_000;

const clock = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' });
const day = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/**
 * One reading of a page. `open` says whether the page is still there. `show` is given while nothing is on screen
 * yet: what is passed to it appears before the reading ends. `before` is what the last reading found.
 */
export type Read<Data> = (
  open: () => boolean,
  show?: (data: Data) => void,
  before?: Data,
) => Promise<Data | 'signed-out'>;

/** `at`: the last reading that succeeded. `tried`: the end of the last reading, whatever its result. */
type State<Data> = { data?: Data; at?: number; tried?: number; problem?: string; busy: boolean };

/** Reads a page, then again every five minutes while it is visible, never twice at the same time. */
export function useReading<Data>(read: Read<Data>, onSignedOut: () => void) {
  const [state, setState] = useState<State<Data>>({ busy: true });
  const busy = useRef(false);
  const open = useRef(true);
  const found = useRef<Data>(undefined);

  const reload = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    setState((before) => ({ ...before, busy: true }));
    const show = (data: Data) => {
      found.current = data;
      setState((before) => ({ ...before, data, at: Date.now(), problem: undefined }));
    };
    try {
      const before = found.current;
      const data = await read(() => open.current, before ? undefined : show, before);
      if (data === 'signed-out') return onSignedOut();
      show(data);
      setState((before) => ({ ...before, tried: Date.now(), busy: false }));
    } catch (error) {
      const problem = (error as Error).message;
      setState((before) => ({ ...before, problem, tried: Date.now(), busy: false }));
    } finally {
      busy.current = false;
    }
  }, [read, onSignedOut]);

  useEffect(() => {
    open.current = true;
    reload();
    return () => {
      open.current = false;
    };
  }, [reload]);

  const { tried } = state;
  useEffect(() => {
    if (!tried) return;
    let timer: number | undefined;
    const plan = () => {
      window.clearTimeout(timer);
      if (document.visibilityState !== 'visible') return;
      timer = window.setTimeout(reload, Math.max(0, tried + EVERY - Date.now()));
    };
    plan();
    document.addEventListener('visibilitychange', plan);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', plan);
    };
  }, [tried, reload]);

  return { ...state, reload };
}

/** When what is on screen was read, the button to read it again, and why the last attempt failed. */
export function Updated({ at, busy, problem, reload }: ReturnType<typeof useReading>) {
  if (!at) return null;
  const read = new Date(at);
  const today = read.toDateString() === new Date().toDateString();
  return (
    <div className="updated">
      <p className="muted">
        Updated at <time dateTime={read.toISOString()}>{(today ? clock : day).format(read)}</time>
      </p>
      {/* Not `disabled`: the button would lose the keyboard focus. A second reading is refused anyway. */}
      <button type="button" aria-disabled={busy} onClick={reload}>
        Refresh
      </button>
      {problem && (
        <p className="alert" role="alert">
          Could not update. {problem}
        </p>
      )}
    </div>
  );
}
