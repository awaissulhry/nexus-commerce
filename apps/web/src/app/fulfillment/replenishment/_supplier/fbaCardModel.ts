/**
 * ISR v2 RE-4 — the "Send to FBA" card (board R08), pure. No React: the tests import it in Node.
 *
 * One small card, no second calculator (rulings O2, R-13/R-14): the numbers are the ONE FBA send function
 * (`@nexus/shared/fba-send-qty`, #3193) as Outbound › FBA reads it (GET …/replenishment/fba). Deciding and sending happen
 * in Outbound; this card only links there. It has no control that changes an FBA quantity, and none may be added.
 *
 *   fbaBands(answer)        "FBA SKUs by cover at Amazon 42 SKUs · 10 to send", Critical / High / Reorder / OK counts
 *   restockAges(status)     "Amazon restock report IT 2 h · DE 3 h · FR 9 d" + old when past the report's stale days
 */

export const FBA_BANDS = ['CRITICAL', 'HIGH', 'REORDER', 'OK'] as const
export type FbaBandId = (typeof FBA_BANDS)[number]
export const FBA_BAND_WORDS: Record<FbaBandId, string> = { CRITICAL: 'Critical', HIGH: 'High', REORDER: 'Reorder', OK: 'OK' }
/** The supply ladder's tones (Addendum 1): Critical red, High amber, Reorder blue (with its word), OK green. */
export const FBA_BAND_TONE: Record<FbaBandId, 'bad' | 'warn' | 'cat-1' | 'good'> = { CRITICAL: 'bad', HIGH: 'warn', REORDER: 'cat-1', OK: 'good' }

export interface FbaBands {
  skus: number
  toSend: number
  /** SKUs with no cover (no Amazon sales): not in a band. */
  noBand: number
  counts: Record<FbaBandId, number>
}

/** The bands from GET …/replenishment/fba; null when the answer is not the read (a failed read is never zero). */
export function fbaBands(body: unknown): FbaBands | null {
  const b = body as { rows?: unknown } | null
  if (!b || !Array.isArray(b.rows)) return null
  const counts = { CRITICAL: 0, HIGH: 0, REORDER: 0, OK: 0 } as Record<FbaBandId, number>
  let toSend = 0, noBand = 0
  for (const raw of b.rows as Array<{ band?: unknown; sendQty?: unknown }>) {
    const band = typeof raw?.band === 'string' ? raw.band : null
    if (band && (FBA_BANDS as readonly string[]).includes(band)) counts[band as FbaBandId]++
    else noBand++
    if (typeof raw?.sendQty === 'number' && raw.sendQty > 0) toSend++
  }
  return { skus: b.rows.length, toSend, noBand, counts }
}

export interface RestockAge { market: string; words: string; old: boolean }

/** Each market's last Amazon restock report: "IT 2 h", "FR 9 d" (old past the stale days); never read → "not read". */
export function restockAges(body: unknown, now: number = Date.now()): RestockAge[] | null {
  const b = body as { items?: unknown; staleDays?: unknown } | null
  if (!b || !Array.isArray(b.items)) return null
  const staleDays = typeof b.staleDays === 'number' && b.staleDays > 0 ? b.staleDays : 7
  const out: RestockAge[] = []
  for (const raw of b.items as Array<{ marketplaceCode?: unknown; lastIngestedAt?: unknown }>) {
    const market = typeof raw?.marketplaceCode === 'string' ? raw.marketplaceCode : null
    if (!market) continue
    const at = typeof raw.lastIngestedAt === 'string' ? Date.parse(raw.lastIngestedAt) : NaN
    if (!Number.isFinite(at)) { out.push({ market, words: `${market} not read`, old: true }); continue }
    const ms = Math.max(0, now - at)
    const age = ms < 3_600_000 ? `${Math.max(1, Math.round(ms / 60_000))} min` : ms < 48 * 3_600_000 ? `${Math.round(ms / 3_600_000)} h` : `${Math.floor(ms / 86_400_000)} d`
    out.push({ market, words: `${market} ${age}`, old: ms > staleDays * 86_400_000 })
  }
  return out
}

/** The links out of the card (Outbound owns FBA; Stock › Amazon FBA is read only). */
export const FBA_LINKS = {
  outbound: '/fulfillment/outbound/fba?view=skus',
  panEu: '/fulfillment/stock/amazon-fba?view=centres',
} as const
