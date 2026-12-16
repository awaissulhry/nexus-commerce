/**
 * ISR v2 W0-4 — the generic half of an area's count strip (lifted from Outbound v2's pipelineStripModel), framework-free
 * so the tests read it in Node. Each area keeps its own nodes, hrefs and all-clear rule; this file holds what every
 * strip says the same way:
 *
 *   status   no reading yet: every count "…" while it loads, "—" once the read failed (+ "Counts not read · Retry")
 *   stale    the last good reading is older than 2 min (a later read failed) → "as of 14:52" at the end
 *   clear    the area's own earned all-clear (never on a stale reading)
 */

/** Older than this, the strip says "as of hh:mm". */
export const STALE_AFTER_MS = 2 * 60_000

/** A whole count ≥ 0 (a broken answer is a failed read, never zeros). */
export const isWhole = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0

/** "14:52" in Rome time (the business's day). */
export function romeClock(iso: string): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Rome', hour: '2-digit', minute: '2-digit' }).format(new Date(iso))
}

/** Split a workspace-free address into its path (no trailing slash) and its query. */
export function splitAddress(address: string): { path: string; q: URLSearchParams } {
  const [path, query = ''] = address.split('#')[0].split('?')
  return { path: path.replace(/\/+$/, '') || '/', q: new URLSearchParams(query) }
}

export type StripStatus = 'ready' | 'loading' | 'failed'

/** The StageBar status: a reading → ready; none yet → loading until a read failed. */
export function stripStatus(hasReading: boolean, loading: boolean, failed: boolean): StripStatus {
  return hasReading ? 'ready' : loading || !failed ? 'loading' : 'failed'
}

export type StripEndOf<Clear> = { kind: 'failed' } | { kind: 'stale'; at: string } | Clear | null

/**
 * What the end of the strip says. `readAt` = when the shown reading arrived (ms); `failed` = the last read failed.
 * Failed with no reading → failed; a reading older than 2 min → stale (the honest age wins over praise); then the area's
 * earned all-clear (`clear()`, null for none); else nothing.
 */
export function areaStripEnd<Clear>(
  hasReading: boolean,
  opts: { failed: boolean; readAt: number | null; now: number },
  clear: () => Clear | null,
): StripEndOf<Clear> {
  if (!hasReading) return opts.failed ? { kind: 'failed' } : null
  if (opts.readAt !== null && opts.now - opts.readAt > STALE_AFTER_MS) return { kind: 'stale', at: romeClock(new Date(opts.readAt).toISOString()) }
  return clear()
}
