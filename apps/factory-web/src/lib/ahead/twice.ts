const PAUSE_MS = 1_000

/** Asks for a program once more, a moment later, before it counts as missing: for `dynamic(…)`, which keeps a missing one for as long as the tab lives. */
export const twice =
  <T>(load: () => Promise<T>) =>
  (): Promise<T> =>
    load().catch(() => new Promise<void>((done) => setTimeout(done, PAUSE_MS)).then(load))
