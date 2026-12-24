/**
 * "About N changes a day" of each hourly plan. The number is the API's (`GET /advertising/rank-schedule-groups/write-projection`):
 * it walks the painted week with the engine's own rules and takes every bid to stand above the lowest one, so the real
 * number can be lower. That is why the words say "about". Pure.
 */

export interface WriteProjection {
  perDay: number
  perWeek: number
  /** The week's changes by kind. */
  byKind: { restore: number; suppress: number; placement: number; base: number }
  /** Min-bid hours a week that keep serving because the campaign already entered Min bid twice that day. */
  keptServing: number
  campaigns: number
}

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0)

/** The endpoint's `items`, keyed by plan id. Anything malformed is left out rather than shown as 0. */
export function parseWriteProjections(body: unknown): Record<string, WriteProjection> {
  const items = (body as { items?: unknown } | null)?.items
  const out: Record<string, WriteProjection> = {}
  if (!items || typeof items !== 'object') return out
  for (const [id, raw] of Object.entries(items as Record<string, unknown>)) {
    const p = raw as Partial<WriteProjection> | null
    if (!p || typeof p.perDay !== 'number') continue
    const k = (p.byKind ?? {}) as Partial<WriteProjection['byKind']>
    out[id] = {
      perDay: num(p.perDay), perWeek: num(p.perWeek), keptServing: num(p.keptServing), campaigns: num(p.campaigns),
      byKind: { restore: num(k.restore), suppress: num(k.suppress), placement: num(k.placement), base: num(k.base) },
    }
  }
  return out
}

/** The list cell: "about 24", "under 1", or "none" for a plan that sends nothing once each hour is set. */
export function writesCell(p: WriteProjection): string {
  if (p.perWeek === 0) return 'none'
  return p.perDay === 0 ? 'under 1' : `about ${p.perDay.toLocaleString('en-GB')}`
}
