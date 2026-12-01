/**
 * Per-key asynchronous mutex (Lab 10, CH-06).
 *
 * `withResourceLock(key, task)` runs `task` only after every earlier task
 * for the same key has settled, so tasks for one key run strictly one at a
 * time, in arrival order. Tasks for different keys never wait for each other.
 *
 * How it works: `tails` maps a key to the promise that settles when the most
 * recently queued task for that key releases its lock. A new task reads the
 * current tail and installs its own tail in the same synchronous turn, so no
 * other task can slip in between (Node runs this code on one thread). The
 * entry is deleted only by the task whose tail is still the latest, so a
 * newly arriving task either chained onto the old tail before the delete or
 * starts a fresh chain after it. A waiting task is never orphaned.
 *
 * Scope: this serializes work inside ONE Node.js process. It does not
 * coordinate multiple backend replicas or other programs writing to MongoDB.
 */

/** Promise that settles when the latest queued task for a key releases. */
const tails = new Map<string, Promise<void>>();

/**
 * Run `task` while holding the lock for `key`. The lock is released when
 * `task` settles, whether it resolves or rejects; its result or error is
 * passed through unchanged.
 */
export async function withResourceLock<T>(
  key: string,
  task: () => Promise<T>,
): Promise<T> {
  const previous = tails.get(key) ?? Promise.resolve();
  let release: () => void = (): void => undefined;
  const released = new Promise<void>((resolve): void => {
    release = resolve;
  });
  // `previous` never rejects (it only ever resolves), so neither does `tail`.
  const tail = previous.then((): Promise<void> => released);
  tails.set(key, tail);

  try {
    await previous;
    return await task();
  } finally {
    release();
    if (tails.get(key) === tail) {
      tails.delete(key);
    }
  }
}

/** Number of keys with a held or queued lock (for tests and diagnostics). */
export function activeLockCount(): number {
  return tails.size;
}
