import { useRef, useState } from 'react';
import { ConvexError } from 'convex/values';

/** What to tell the person when a request fails. */
export const reason = (e: unknown) =>
  e instanceof ConvexError
    ? String(e.data)
    : e instanceof Error && /^(Changed|Couldn’t)/.test(e.message)
      ? e.message
      : 'Couldn’t reach the server. Check your connection and try again.';

/**
 * Runs one request at a time and keeps its error to show. `run(job)` resolves
 * true when the job finished without an error. `describe` turns an error into
 * the message to show.
 */
export function useSubmit(describe: (e: unknown) => string = reason) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // A ref, so a second click before the re-render still sees the first run.
  const running = useRef(false);
  async function run(job: () => Promise<unknown> | void) {
    if (running.current) return false;
    running.current = true;
    setBusy(true);
    setError('');
    try {
      await job();
      return true;
    } catch (e) {
      setError(describe(e));
      return false;
    } finally {
      running.current = false;
      setBusy(false);
    }
  }
  return { busy, error, setError, run };
}
