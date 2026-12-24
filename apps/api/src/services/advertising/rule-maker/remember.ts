/**
 * The numbers a test reads, kept for a moment: while a person types, the days and the places stay the same and only the
 * checks change, so the same numbers answer the next letter too. In this process only, per business, for a minute; two
 * tests that need the same numbers at once share one read. A failed read is not kept.
 */
import { workspaceIdForQuery } from '../../../lib/workspace-context.js'

const KEEP_MS = 60_000
const MOST = 40
const kept = new Map<string, { at: number; value: Promise<unknown> }>()

export async function remember<T>(what: string, read: () => Promise<T>, now = Date.now()): Promise<{ value: T; at: number }> {
  const key = `${workspaceIdForQuery()}|${what}`
  const have = kept.get(key)
  if (have && now - have.at < KEEP_MS) return { value: (await have.value) as T, at: have.at }
  const value = read()
  kept.delete(key)
  kept.set(key, { at: now, value })
  while (kept.size > MOST) kept.delete(kept.keys().next().value!)
  value.catch(() => { if (kept.get(key)?.value === value) kept.delete(key) })
  return { value: await value, at: now }
}
/** Tests: read everything again. */
export const forgetReads = (): void => kept.clear()
