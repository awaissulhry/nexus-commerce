/**
 * One read for the requests of one page: two answers that need the same facts at the same moment read them once. Only in this
 * process, for each business apart, for a minute at most. What it keeps is never sent as it is, so it may hold maps and dates.
 */
import { workspaceIdForQuery } from '@nexus/database/workspace-context'

const held = new Map<string, { until: number; work: Promise<unknown> }>()
export function sharedRead<T>(key: string, seconds: number, work: () => Promise<T>, now = Date.now()): Promise<T> {
  const k = `${workspaceIdForQuery()}|${key}`, had = held.get(k)
  if (had && had.until > now) return had.work as Promise<T>
  for (const [x, h] of held) if (h.until <= now) held.delete(x)
  // One that failed is not kept: the next one asks again.
  const run = work().catch((e: unknown) => { held.delete(k); throw e })
  held.set(k, { until: now + seconds * 1000, work: run })
  return run
}
