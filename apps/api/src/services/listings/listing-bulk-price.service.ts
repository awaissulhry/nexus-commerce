/**
 * "Set price" for many listings (`POST /api/listings/bulk-action`), and its Undo.
 *
 * Until 24 December 2026 the job pinned each listing through the price door alone and kept nothing of before: the page could
 * only say "there is no undo". Now the job changes the prices the way Pricing does (`pricing/prices/price-change.ts`): the
 * same walls (floor, smallest margin, ceiling, a sale that runs), the same record of the price before, the same Undo. The
 * job's id is the id of the change, so Listings, Pricing and Settings › Change history all take back the same thing, once.
 *
 * The job runs in parts: the progress moves, and what a part changed can be taken back even when a later part fails. No
 * question is asked here (a job has nobody to ask): the page asks before it sends.
 *
 * What a job says stays in its log, which many people read. So a refusal never says what a price leaves.
 */
import { changePrices, QUESTIONS, undoPrices } from '../pricing/prices/price-change.js'

/** Prices in one part of the job. */
export const PRICE_PART = 50

/** What became of one listing. `failed`: the reason it kept its price. `note`: saved, and not sent. */
export interface BulkPriceLine { failed?: string; note?: string; changed?: true }

export async function setPricePart(input: { jobId: string; listingIds: readonly string[]; price: number; actor: string | null }): Promise<Map<string, BulkPriceLine>> {
  const priceCents = Math.round(input.price * 100)
  const { answer, changed } = await changePrices(input.listingIds.map((listingId) => ({ listingId, priceCents, own: true as const })), {
    by: input.actor, yes: QUESTIONS, what: 'Set price on Listings', source: 'BULK_OVERRIDE', changeId: input.jobId,
  })
  const lines = new Map<string, BulkPriceLine>(input.listingIds.map((id) => [id, {}]))
  for (const id of changed) lines.set(id, { changed: true })
  for (const h of answer.held) lines.set(h.listingId, { changed: true, note: h.words })
  for (const r of answer.refused) lines.set(r.listingId, { failed: [r.sku && `${r.sku}: `, r.plain ?? r.words ?? 'The price was not changed.'].filter(Boolean).join('') })
  return lines
}

export async function undoPricePart(input: { jobId: string; listingIds: readonly string[]; actor: string | null }): Promise<Map<string, BulkPriceLine>> {
  const answer = await undoPrices(input.jobId, input.actor, new Date(), input.listingIds)
  const lines = new Map<string, BulkPriceLine>(input.listingIds.map((id) => [id, answer ? {} : { failed: 'The price before was not kept.' }]))
  for (const l of answer?.left ?? []) lines.set(l.listingId, { failed: `${l.sku} on ${l.where}: ${l.words}` })
  return lines
}

/** The listings whose price a job changed (`rollbackData.prices`), read with care. */
export function bulkPriceChangesOf(rollbackData: unknown): string[] {
  const list = rollbackData && typeof rollbackData === 'object' ? (rollbackData as { prices?: unknown }).prices : undefined
  return Array.isArray(list) ? list.filter((id): id is string => typeof id === 'string') : []
}
