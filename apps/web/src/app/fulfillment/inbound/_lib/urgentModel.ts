/**
 * FBA v3 X07 (Lane S) — urgent supply tags on Inbound: Arrivals (I01), the Receive desk (I20) and its phone form. Pure: no
 * React, no fetch; the Node tests read it.
 *
 * The server (lane F, FB-3c, apps/api services/supply/inbound-urgent.ts) adds to every row of GET /api/fulfillment/inbound
 * `urgentSkus { out, critical, skus: [{ productId, sku, level }] }` (null when the supply status is off or failed) and to
 * the answer `urgentRead` (null, or { state: 'OFF' | 'FAILED', words }: then ?urgent=1 and the urgent sort are ignored).
 * GET …/inbound/kpis has `lateUrgent` (null = supply status off or failed).
 *
 *   urgentSkusOf(v)         a row's urgentSkus, checked; anything broken → null (no tag, never a made-up 0)
 *   urgentReadOf(body)      the answer's urgentRead note, checked; null = the supply status was read
 *   urgentTag(u)            "Urgent · 3 SKUs out" (danger) when a line SKU is Out, "1 critical" (warning) when only Critical
 *   urgentTitle(u)          the tag's tooltip: each SKU and its status ("XAVIA-GLV-RED-L Out")
 *   compareUrgent(a, b)     more Out first, then more Critical (the server's order); 0 between two calm shipments
 *   urgentChipLabel(n)      the filter chip: "Urgent 2"; "Urgent" while the count is not known
 *   lateSubWords(…)         the Late tile's line: "oldest 5 d · 1 urgent"
 */
import { SUPPLY_LEVEL_WORDS } from '@nexus/shared/supply-status'

export type UrgentLevel = 'OUT' | 'CRITICAL'
export interface UrgentSku { productId: string; sku: string; level: UrgentLevel }
export interface UrgentSkus { out: number; critical: number; skus: UrgentSku[] }
export interface UrgentReadNote { state: 'OFF' | 'FAILED'; words: string }

const whole = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 0

/** A row's `urgentSkus` as the server sent it; null when absent, null or broken. */
export function urgentSkusOf(v: unknown): UrgentSkus | null {
  if (!v || typeof v !== 'object') return null
  const o = v as Record<string, unknown>
  if (!whole(o.out) || !whole(o.critical) || !Array.isArray(o.skus)) return null
  const skus = o.skus.filter((s): s is UrgentSku => !!s && typeof s === 'object'
    && typeof (s as UrgentSku).sku === 'string' && typeof (s as UrgentSku).productId === 'string'
    && ((s as UrgentSku).level === 'OUT' || (s as UrgentSku).level === 'CRITICAL'))
  return { out: o.out, critical: o.critical, skus }
}

/** The answer's `urgentRead`: why the urgent tags, filter and sort are off; null when the supply status was read. */
export function urgentReadOf(body: unknown): UrgentReadNote | null {
  const r = (body as { urgentRead?: unknown } | null | undefined)?.urgentRead
  if (!r || typeof r !== 'object') return null
  const { state, words } = r as Record<string, unknown>
  if (state !== 'OFF' && state !== 'FAILED') return null
  return { state, words: typeof words === 'string' && words.trim() ? words.trim() : state === 'OFF' ? 'The supply status is switched off.' : 'The supply status could not be read.' }
}

/** The words before the server's own: "Urgent tags are not shown: …". */
export function urgentReadWords(note: UrgentReadNote): string {
  return `Urgent tags, the Urgent filter and the urgent sort are off: ${note.words}`
}

export interface UrgentTagView { words: string; tone: 'danger' | 'warning'; title: string }

/** Each urgent SKU and its status, for the tag's tooltip ("Supply status: XAVIA-GLV-RED-L Out, GALE-GLV-BLK-M Critical"). */
export function urgentTitle(u: UrgentSkus): string {
  const named = u.skus.map((s) => `${s.sku} ${SUPPLY_LEVEL_WORDS[s.level]}`)
  const unnamed = u.out + u.critical - u.skus.length
  return `Supply status: ${[...named, ...(unnamed > 0 ? [`${unnamed} more`] : [])].join(', ')}`
}

/** The tag beside the type tag (board X07): Out wins (red); only Critical → amber; nothing urgent → no tag. */
export function urgentTag(u: UrgentSkus | null | undefined): UrgentTagView | null {
  if (!u || u.out + u.critical === 0) return null
  if (u.out > 0) return { words: `Urgent · ${u.out} ${u.out === 1 ? 'SKU' : 'SKUs'} out`, tone: 'danger', title: urgentTitle(u) }
  return { words: `${u.critical} critical`, tone: 'warning', title: urgentTitle(u) }
}

/** The urgent order: more Out first, then more Critical (as the server's sortBy=urgent). Calm shipments are equal. */
export function compareUrgent(a: UrgentSkus | null | undefined, b: UrgentSkus | null | undefined): number {
  return (b?.out ?? 0) - (a?.out ?? 0) || (b?.critical ?? 0) - (a?.critical ?? 0)
}

/** The filter chip's name: "Urgent 2"; "Urgent" while the count is read, failed, or the supply status is off. */
export function urgentChipLabel(count: number | null): string {
  return count === null ? 'Urgent' : `Urgent ${count.toLocaleString('en-GB')}`
}

/** The Late tile's line: "oldest 5 d · 1 urgent" (late shipments that carry an Out / Critical SKU); undefined when nothing is late. */
export function lateSubWords(late: { count: number; oldestDays: number | null }, lateUrgent: number | null | undefined): string | undefined {
  if (!late.count) return undefined
  const parts = [
    ...(late.oldestDays !== null ? [`oldest ${late.oldestDays} d`] : []),
    ...(whole(lateUrgent) && lateUrgent > 0 ? [`${lateUrgent} urgent`] : []),
  ]
  return parts.length ? parts.join(' · ') : undefined
}
