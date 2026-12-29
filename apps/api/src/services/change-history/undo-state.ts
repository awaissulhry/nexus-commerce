/**
 * Change history — can this change go back, and if not, why. READ ONLY; the press itself asks everything again
 * (`undo.service.ts`). A button that cannot help is never shown: the row says the reason in its place.
 */
import { Prisma, type AuditLog, type PriceChangeEvent, type StockMovement } from '@prisma/client'
import { FEATURES as F } from '@nexus/shared/permissions'
import prisma from '../../db.js'
import { listEditsOf } from '../channel-desk/values.js'
import { namesOf } from '../channel-desk/people.js'
import { CHANGE, readChanges } from '../pricing/prices/price-change.js'
import { KNOWN_KEYS, PERSONAL_KEYS } from '../settings/settings-revert.service.js'

export interface UndoState {
  can: boolean
  /** Why not, or by whom it was taken back. */
  words: string | null
  /** The press opens a question first: buyers see it, or somebody changed something since. */
  asks?: boolean
  done?: boolean
  /** What the button says when it is not "Undo". */
  label?: string
}
export interface UndoInput {
  prices: ReadonlyArray<Pick<PriceChangeEvent, 'id' | 'productId' | 'channel' | 'marketplace' | 'oldPrice' | 'newPrice' | 'changedAt' | 'source' | 'actor'>>
  moves: ReadonlyArray<Pick<StockMovement, 'id' | 'reason' | 'change' | 'referenceType'> & { location: { type: string } | null }>
  audits: ReadonlyArray<Pick<AuditLog, 'id' | 'entityType' | 'entityId' | 'action' | 'userId' | 'before' | 'after' | 'metadata' | 'createdAt'>>
}
export interface UndoViewer { userId: string | null; can: (right: string) => boolean }

export const NO_RIGHT = 'You do not have the right for this. Ask the owner.'
const no = (words: string): UndoState => ({ can: false, words })
/** Steps of the stock that a person made, and that a person can take back. */
export const HAND_REASONS = ['MANUAL_ADJUSTMENT', 'INVENTORY_COUNT', 'WRITE_OFF'] as const
const STOCK_WHY: Record<string, string> = {
  ORDER_PLACED: 'Stock follows the order', RESERVATION_CONSUMED: 'Stock follows the order', ORDER_CANCELLED: 'Stock follows the order', ORDER_REFUNDED: 'Stock follows the order', RETURN_RECEIVED: 'The goods came back', RETURN_RESTOCKED: 'The goods came back',
  INBOUND_RECEIVED: 'The goods arrived', SUPPLIER_DELIVERY: 'The goods arrived', TRANSFER_OUT: 'Move it back in Stock', TRANSFER_IN: 'Move it back in Stock', FBA_TRANSFER_OUT: 'The goods are on their way to Amazon', FBA_TRANSFER_IN: 'Amazon counts this stock',
}
const KEY_WHY: Record<string, string> = { 'profile.password': 'A password has no Undo', 'api-keys': 'Make a new key in Developer', terminology: 'Change it in the word list', 'meta-conversions-api': 'Switch it in Channels', 'meta-customer-lists': 'Switch it in Channels', 'paper-rule': 'Switch it in Insights, Tax', 'buyer-privacy': 'What a buyer asked to delete does not come back', mail: 'Change it in Settings, Mail' }

/** A cell of the product sheet, as its change row names it. */
export interface Cell { field: string; layer: 'master' | 'channel'; channel: string | null; marketplace: string | null; aliasKey: string; accountId: string | null; language: string | null }
export function cellOf(audit: Pick<AuditLog, 'entityType' | 'action' | 'after' | 'metadata'>): Cell | null {
  const after = audit.after as { field?: unknown } | null, m = (audit.metadata ?? {}) as Record<string, unknown>
  if (audit.entityType !== 'Product' || audit.action !== 'update' || typeof after?.field !== 'string' || m.source !== 'bulk-patch') return null
  const s = (v: unknown) => (typeof v === 'string' && v ? v : null)
  return { field: after.field, layer: m.layer === 'channel' ? 'channel' : 'master', channel: s(m.channel), marketplace: s(m.marketplace), aliasKey: s(m.aliasKey) ?? '', accountId: s(m.accountId), language: s(m.language) }
}
const isPriceOf = (after: unknown, field: string) => !!after && typeof after === 'object' && field in after
/** The cost a cell change wrote; null = it was emptied. */
const costOf = (after: unknown): number | null => { const v = (after as { value?: unknown } | null)?.value; return v === null || v === undefined || v === '' ? null : Number(v) }
export interface CellFact {
  /** The same cell got a newer value. */
  newer: boolean
  known: boolean
  before: unknown
  /** Another size of the product got a value for the same field and place after this. On eBay both can be one stored value. */
  sizeAfter: boolean
}
/**
 * For each cell change: a newer change of the same cell, and the value before (kept with the change, or the change before it).
 *
 * Two shop accounts of one channel are two cells. A save for more places at once notes no account: it can be this one, so after
 * the change it counts as newer, and before it the value is not known. A guess would put the text of another shop into this one.
 */
export async function cellFacts(ids: readonly string[]): Promise<Map<string, CellFact>> {
  if (ids.length === 0) return new Map()
  const samePlace = Prisma.sql`x."entityType" = 'Product' AND x.action = 'update' AND x.after->>'field' = a.after->>'field' AND x.metadata->>'layer' IS NOT DISTINCT FROM a.metadata->>'layer'
    AND x.metadata->>'channel' IS NOT DISTINCT FROM a.metadata->>'channel' AND x.metadata->>'marketplace' IS NOT DISTINCT FROM a.metadata->>'marketplace' AND COALESCE(x.metadata->>'aliasKey', '') = COALESCE(a.metadata->>'aliasKey', '') AND x.metadata->>'language' IS NOT DISTINCT FROM a.metadata->>'language'
    AND (x.metadata->>'accountId' IS NULL OR a.metadata->>'accountId' IS NULL OR x.metadata->>'accountId' = a.metadata->>'accountId')`
  const sameCell = Prisma.sql`x."entityId" = a."entityId" AND ${samePlace}`
  const rows = await prisma.$queryRaw<Array<{ id: string; newer: boolean; own: boolean; before: unknown; prior: unknown; hasPrior: boolean; sizeAfter: boolean }>>(Prisma.sql`
    SELECT a.id, EXISTS (SELECT 1 FROM "AuditLog" x WHERE ${sameCell} AND x."createdAt" > a."createdAt") AS newer, COALESCE(a.before ? 'value', false) AS own, a.before->'value' AS before, p.value AS prior, COALESCE(p.sure, false) AS "hasPrior",
      a.metadata->>'layer' = 'channel' AND EXISTS (SELECT 1 FROM "Product" me JOIN "Product" size ON COALESCE(size."parentId", size.id) = COALESCE(me."parentId", me.id) AND size.id <> me.id
        JOIN "AuditLog" x ON x."entityId" = size.id WHERE me.id = a."entityId" AND ${samePlace} AND x."createdAt" > a."createdAt") AS "sizeAfter"
    FROM "AuditLog" a LEFT JOIN LATERAL (SELECT x.id, x.after->'value' AS value, x.metadata->>'accountId' IS NOT DISTINCT FROM a.metadata->>'accountId' AS sure FROM "AuditLog" x WHERE ${sameCell} AND x."createdAt" < a."createdAt" ORDER BY x."createdAt" DESC LIMIT 1) p ON true
    WHERE a.id = ANY(${[...ids]}::text[])`)
  return new Map(rows.map((r) => [r.id, { newer: r.newer, known: r.own || r.hasPrior, before: r.own ? r.before : r.prior, sizeAfter: !!r.sizeAfter }]))
}

/** The state of each row of a page, by its id in the list (`price:…`, `stock:…`, `audit:…`). */
export async function undoStates({ prices, moves, audits }: UndoInput, viewer: UndoViewer): Promise<Map<string, UndoState>> {
  const out = new Map<string, UndoState>()
  const keys = [...prices.map((p) => `price:${p.id}`), ...moves.map((m) => `stock:${m.id}`), ...audits.map((a) => `audit:${a.id}`)]
  const products = [...new Set(prices.map((p) => p.productId))]
  const cells = audits.filter((a) => cellOf(a))
  const costs = [...new Set(cells.filter((a) => cellOf(a)?.field === 'costPrice').map((a) => a.entityId))]
  const [costNow, done, latest, listings, facts, deleted, many] = await Promise.all([
    // A delivery or a purchase order can write a cost without a cell: then an Undo would put an older one over it.
    costs.length ? prisma.product.findMany({ where: { id: { in: costs } }, select: { id: true, costPrice: true } }).then((rows) => new Map(rows.map((p) => [p.id, p.costPrice === null ? null : Number(p.costPrice)]))) : new Map<string, number | null>(),
    prisma.auditLog.findMany({ where: { entityType: 'Undo', entityId: { in: keys } }, select: { entityId: true, userId: true, createdAt: true } }),
    products.length ? prisma.priceChangeEvent.groupBy({ by: ['productId', 'channel', 'marketplace'], where: { productId: { in: products } }, _max: { changedAt: true } }) : [],
    products.length ? prisma.channelListing.findMany({ where: { productId: { in: products } }, select: { productId: true, channel: true, marketplace: true, price: true } }) : [],
    cellFacts(cells.map((a) => a.id)),
    prisma.product.findMany({ where: { id: { in: audits.filter((a) => a.entityType === 'Product' && a.action === 'soft-delete').map((a) => a.entityId) }, deletedAt: { not: null } }, select: { id: true } }),
    readChanges(audits.filter((a) => a.entityType === CHANGE).map((a) => a.entityId)),
  ])
  const names = await namesOf([...done.map((d) => d.userId), ...[...many.values()].map((c) => c.back?.by)])
  const by = new Map(done.map((d) => [d.entityId, d]))
  const undoneBy = (userId: string | null, at: Date): UndoState => ({ can: false, done: true, words: `Undone by ${userId === viewer.userId ? 'you' : names.get(userId ?? '') ?? 'somebody'}, ${at.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Rome' })}` })
  const put = (id: string, state: UndoState) => {
    const back = by.get(id)
    out.set(id, back ? undoneBy(back.userId, back.createdAt) : state)
  }

  for (const p of prices) {
    const place = (x: { productId: string; channel: string; marketplace: string }) => x.productId === p.productId && x.channel === p.channel && x.marketplace === p.marketplace
    const here = listings.filter(place)
    const newest = latest.find(place)?._max.changedAt
    put(`price:${p.id}`, p.oldPrice === null ? no('The price before is not known') : p.newPrice === null ? no('It follows the shared price') : here.length === 0 ? no('The listing is gone')
      : newest && newest > p.changedAt ? no('A newer price is set') : !here.some((l) => l.price !== null && l.price.equals(p.newPrice!)) ? no('Another price is set now')
      : p.source === 'PROMO_START' || p.source === 'PROMO_END' || p.actor?.startsWith('sale:') ? no('End the sale in Pricing') : !viewer.can(F.pricingEdit) ? no(NO_RIGHT) : { can: true, words: null, asks: true })
  }
  for (const m of moves) {
    put(`stock:${m.id}`, m.location?.type === 'AMAZON_FBA' ? no('Amazon counts this stock') : m.referenceType === 'Undo' ? no('This is an Undo') : m.change === 0 ? no('No piece moved') : !(HAND_REASONS as readonly string[]).includes(m.reason) ? no(STOCK_WHY[m.reason] ?? 'Nexus made it by itself')
      : !viewer.can(F.inventoryAdjust) ? no(NO_RIGHT) : { can: true, words: null, asks: true })
  }
  const gone = new Set(deleted.map((d) => d.id))
  for (const a of audits) {
    const cell = cellOf(a)
    const fact = facts.get(a.id)
    let state: UndoState = no('No Undo for this')
    if (a.entityType === 'Settings') {
      const key = a.entityId as never, before = a.before as object | null
      state = KEY_WHY[a.entityId] ? no(KEY_WHY[a.entityId]) : a.action !== 'update' || !KNOWN_KEYS.includes(key) || !before || Object.keys(before).length === 0 ? no('The value before is not known')
        : PERSONAL_KEYS.includes(key) && a.userId !== viewer.userId ? no('Only this person can take it back') : !viewer.can(F.settingsWorkspaceEdit) ? no(NO_RIGHT) : { can: true, words: null }
    } else if (a.entityType === 'Product' && a.action === 'soft-delete') {
      state = !gone.has(a.entityId) ? no('It is back, or gone for good') : !viewer.can(F.productsEdit) ? no(NO_RIGHT) : { can: true, words: null, label: 'Restore' }
    } else if (a.entityType === CHANGE) {
      // Listings and Pricing take a change back by themselves too: then its own record says so.
      const c = many.get(a.entityId)
      state = !c ? no('The prices before were not kept') : c.back && c.lines.every((l) => c.undone.has(l.listingId)) ? undoneBy(c.back.by, c.back.at) : !viewer.can(F.pricingEdit) ? no(NO_RIGHT) : { can: true, words: null, asks: true }
    } else if (a.entityType === 'Product' && a.action === 'hard-delete') state = no('Deleted for good')
    // Changed on another page than the sheet: the log names no cell, so the page itself takes it back.
    else if (a.entityType === 'Product' && isPriceOf(a.after, 'basePrice') && !cell) state = no('Change it in Pricing')
    else if (a.entityType === 'Product' && a.action === 'cost') state = no('Change it in Purchase orders')
    else if (cell?.field === 'costPrice' && !viewer.can(F.pricingCostsEdit)) state = no(NO_RIGHT)
    else if (cell?.field === 'costPrice' && (costNow.get(a.entityId) ?? null) !== costOf(a.after)) state = no('Another cost is set now')
    // Its log names one place only, so an Undo would put back a part of it.
    else if (cell?.layer === 'channel' && !cell.accountId) state = no('It was saved for more places at once')
    else if (cell) state = fact?.newer ? no('A newer value is set') : !fact?.known ? no('The value before was not kept') : !viewer.can(F.productsEdit) ? no(NO_RIGHT) : { can: true, words: null, asks: true }
    else if (listEditsOf(a)) state = !viewer.can(F.pimManage) ? no(NO_RIGHT) : { can: true, words: null }
    else if (a.entityType === 'Order' || a.entityType === 'Shipment' || a.entityType === 'Refund' || a.entityType === 'Return') state = no('Change it in the order')
    else if (a.entityType === a.entityType.toUpperCase() || a.entityType === 'campaign') state = no('Undo it in Advertising')
    put(`audit:${a.id}`, state)
  }
  return out
}
