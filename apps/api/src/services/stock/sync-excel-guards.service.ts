/**
 * ISR v2 SK-3 — the sync-control Excel round trip applies exactly what the person saw (boards S18b, S13s):
 *
 *  - Preview id: the preview answers `previewId` = a hash of when it was made and every change it lists. Apply sends
 *    the id, the time and the changes back (not the file): a list that is not the previewed one (PREVIEW_MISMATCH) or
 *    a preview older than EXCEL_PREVIEW_VALID_MS (PREVIEW_EXPIRED) writes nothing. No table: the hash proves the list
 *    is the previewed one, and the server re-reads every row at write time anyway.
 *  - eBay zero: a sheet row that pins an eBay listing (or a shared eBay variant) at 0 on an account and market whose
 *    "out of stock" option is not ON is skipped with the reason — eBay would end the listing. The same rule as the
 *    page's Pin 0 action (sync-control-actions ebayZeroRefusal, matrix-write ebayZeroAllowedFor).
 */
import { createHash } from 'node:crypto'
import prisma from '../../db.js'
import { EBAY_ZERO_REFUSAL } from '@nexus/shared/matrix-preview'

export const EXCEL_PREVIEW_VALID_MS = 15 * 60_000

/** The parts of a sheet change these guards read (the route's SheetChange). */
export interface ExcelChangeLike {
  lane: string
  key: string
  field: string
  productId?: string | null
  channel?: string
  marketplace?: string
  itemId?: string
  sku?: string
  target?: string
  pinnedQty?: number | null
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical)
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => [k, canonical(v)]))
  }
  return value ?? null
}

/** `P-` + 12 hex of sha256(madeAt + changes): the same list and time always give the same id. */
export function excelPreviewIdOf(madeAt: string, changes: readonly unknown[]): string {
  return `P-${createHash('sha256').update(JSON.stringify(canonical({ madeAt, changes }))).digest('hex').slice(0, 12)}`
}

export type ExcelPreviewRefusal = { status: 409 | 410 | 400; code: 'PREVIEW_MISMATCH' | 'PREVIEW_EXPIRED' | 'PREVIEW_MISSING'; error: string }

/** null = the changes are the previewed ones and the preview is still valid. */
export function checkExcelPreview(input: { previewId?: unknown; madeAt?: unknown; changes?: unknown }, now = Date.now()): ExcelPreviewRefusal | null {
  const { previewId, madeAt, changes } = input
  if (typeof previewId !== 'string' || typeof madeAt !== 'string' || !Array.isArray(changes)) {
    return { status: 400, code: 'PREVIEW_MISSING', error: 'Apply needs the preview: previewId, madeAt and its changes. Preview the file first.' }
  }
  if (excelPreviewIdOf(madeAt, changes) !== previewId) {
    return { status: 409, code: 'PREVIEW_MISMATCH', error: 'These are not the changes of that preview. Nothing was written: preview the file again.' }
  }
  const made = Date.parse(madeAt)
  if (!Number.isFinite(made) || now - made > EXCEL_PREVIEW_VALID_MS || made - now > 60_000) {
    return { status: 410, code: 'PREVIEW_EXPIRED', error: `The preview is older than ${EXCEL_PREVIEW_VALID_MS / 60_000} minutes. Nothing was written: preview the file again.` }
  }
  return null
}

/** The words of a skipped eBay Pin 0 (board S18b). */
export const ebayZeroSkipReason = (market: string) => `Pin 0 on eBay ${market}: ${EBAY_ZERO_REFUSAL}`

/**
 * The sheet's eBay Pin-0 changes that eBay would end: key → reason. A change is refused when ANY account it would
 * write has the out-of-stock option not ON (OFF, or not known).
 */
export async function excelEbayZeroRefusals(changes: readonly ExcelChangeLike[]): Promise<Map<string, string>> {
  const refused = new Map<string, string>()
  const zeroPins = changes.filter((c) => c.channel === 'EBAY' && c.target === 'PINNED' && c.pinnedQty === 0 && c.marketplace)
  if (zeroPins.length === 0) return refused

  const accountsByKey = new Map<string, Array<string | null>>()
  const listingPins = zeroPins.filter((c) => c.lane === 'LISTING' && c.productId)
  if (listingPins.length) {
    const rows = await prisma.channelListing.findMany({
      where: { channel: 'EBAY', OR: listingPins.map((c) => ({ productId: c.productId!, marketplace: c.marketplace! })) },
      select: { productId: true, marketplace: true, channelConnectionId: true },
    })
    for (const c of listingPins) {
      accountsByKey.set(c.key, rows.filter((r) => r.productId === c.productId && r.marketplace === c.marketplace).map((r) => r.channelConnectionId))
    }
  }
  const sharedPins = zeroPins.filter((c) => c.lane === 'SHARED' && c.itemId)
  if (sharedPins.length) {
    const rows = await prisma.sharedListingMembership.findMany({
      where: { OR: sharedPins.map((c) => ({ itemId: c.itemId!, marketplace: c.marketplace!, ...(c.sku ? { sku: c.sku } : {}) })) },
      select: { itemId: true, marketplace: true, sku: true, channelConnectionId: true },
    })
    for (const c of sharedPins) {
      accountsByKey.set(c.key, rows.filter((r) => r.itemId === c.itemId && r.marketplace === c.marketplace && (!c.sku || r.sku === c.sku)).map((r) => r.channelConnectionId))
    }
  }

  const pairs = zeroPins.flatMap((c) => (accountsByKey.get(c.key) ?? []).map((accountId) => ({ accountId, market: c.marketplace! })))
  const { ebayZeroAllowedFor } = await import('../pim/matrix-write.service.js')
  const allowed = await ebayZeroAllowedFor(pairs)
  for (const c of zeroPins) {
    const accounts = accountsByKey.get(c.key) ?? []
    if (accounts.length === 0) continue // nothing to write: the apply's own checks skip it
    if (accounts.some((accountId) => allowed(accountId, c.marketplace!) !== true)) refused.set(c.key, ebayZeroSkipReason(c.marketplace!))
  }
  return refused
}

/** The sync routes of these locations now, as the sheet compares them (sorted, comma-joined, '(everywhere)' when none). */
export async function locationRoutesNow(codes: readonly string[]): Promise<Map<string, string>> {
  if (codes.length === 0) return new Map()
  const locations = await prisma.stockLocation.findMany({ where: { code: { in: [...codes] } }, select: { code: true, syncRoutes: true } })
  return new Map(locations.map((l) => [l.code, [...(l.syncRoutes ?? [])].sort().join(',') || '(everywhere)']))
}
