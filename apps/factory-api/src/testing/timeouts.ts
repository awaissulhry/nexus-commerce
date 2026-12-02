/**
 * The longer timeout of the API unit tests that are slow by nature (B-W2b-30): the guard tests that copy the source
 * folders into a temporary root and start node on a scripts/factory guard (append-only, integration calls, event
 * contract, clustered crons, route manifest, money grains). Alone they take a few seconds; with several worktrees
 * testing at once they pass vitest's default 5 s. A describe block that holds such tests passes
 * `{ timeout: SLOW_TEST_TIMEOUT_MS }` (a hook that boots the routes takes it as its timeout); every other test keeps the
 * default. In a unit run, the boot of every real routes file takes ROUTES_BOOT_TIMEOUT_MS.
 */
export const SLOW_TEST_TIMEOUT_MS = 60_000

/**
 * The cold boot of every real routes file in a unit run. Only the grain filter's test "every real routes file names
 * declared permissions" does it (platform/auth/roles/grain-filter.vitest.test.ts). The first file of a run that imports
 * every routes file pays vite's transform of nearly the whole API: on 12-02 (370 routes files) 15 s alone on the Mac,
 * against 3.6 s for a second file after it and 36 ms for the outbox routes alone; 39-62 s on GitHub's runners on 12-01
 * and 12-02, where the live stream's beforeAll paid it and went past its 60 s limit in END RUN 4 and 8. It grows with
 * the API. A hang still fails, at 180 s.
 */
export const ROUTES_BOOT_TIMEOUT_MS = 180_000
