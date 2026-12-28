/**
 * The recycle bin as one page sees it: how much of each kind is in it, and "Delete for good".
 *
 * Deleted things stay until a person deletes them for good; nothing goes by itself. Deleting for good has two steps, and
 * the second takes only what the first named:
 *   1. `planBinPurge` lists what goes and what stays, each by name, each that stays with its reason;
 *   2. `purgeBin` takes the ids of that list, checks each again, writes one history row per thing, then deletes.
 * The reasons are the rules each kind already has on its own page: an order stays its 7 years, 11 with a paper (`order-retention`), a
 * product that may still sell on a channel stays (`purge-products`), a shipment with a label or with received goods stays,
 * a purchase order with incoming deliveries stays.
 */
import { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { binRefusalReason } from '../fulfillment/shipment-state.js'
import { deleteOrdersForGood, mustStaySentence, orderKeepDays, splitByKeep, withLastPaper } from '../orders/order-retention.js'
import { planProductPurge, purgeProducts } from '../products/purge-products.service.js'

export const BIN_PURGE_MAX = 200

export type BinKind = 'product' | 'order' | 'inboundShipment' | 'shipment' | 'purchaseOrder'
/** Each kind: its name, and the page that shows its bin. */
export const BIN_KINDS: ReadonlyArray<{ key: BinKind; label: string; href: string }> = [
  { key: 'product', label: 'Products', href: '/products?deleted=true' },
  { key: 'order', label: 'Orders', href: '/orders?deleted=true' },
  { key: 'inboundShipment', label: 'Incoming shipments', href: '/fulfillment/inbound?deleted=true' },
  { key: 'shipment', label: 'Outgoing shipments', href: '/fulfillment/outbound/shipments?deleted=true' },
  { key: 'purchaseOrder', label: 'Purchase orders', href: '/fulfillment/purchase-orders?deleted=true' },
]
export const isBinKind = (value: unknown): value is BinKind => BIN_KINDS.some((k) => k.key === value)

export interface BinItem { id: string; label: string; detail: string | null; deletedAt: string }
export interface BinPurgePlan { kind: BinKind; goes: BinItem[]; stays: Array<{ id: string; label: string; reason: string; /** Where a person can do something about it. */ way?: { label: string; href: string } }>; more: boolean }
export interface BinPurgeResult { kind: BinKind; purged: number; stays: BinPurgePlan['stays'] }

type Db = Prisma.TransactionClient | typeof prisma
/** What a plan works on: everything in the bin deleted before a day, or the named rows. */
type Scope = { before: Date } | { ids: string[] }
const binned = (scope: Scope) => 'ids' in scope ? { id: { in: scope.ids }, deletedAt: { not: null } } : { deletedAt: { not: null, lt: scope.before } }
const page = { orderBy: { deletedAt: 'asc' as const }, take: BIN_PURGE_MAX + 1 }

export async function binSummary() {
  const where = { deletedAt: { not: null } }
  const oldest = { where, select: { deletedAt: true }, orderBy: { deletedAt: 'asc' as const } }
  const read: Record<BinKind, () => Promise<[number, { deletedAt: Date | null } | null]>> = {
    product: () => Promise.all([prisma.product.count({ where }), prisma.product.findFirst(oldest)]),
    order: () => Promise.all([prisma.order.count({ where }), prisma.order.findFirst(oldest)]),
    inboundShipment: () => Promise.all([prisma.inboundShipment.count({ where }), prisma.inboundShipment.findFirst(oldest)]),
    shipment: () => Promise.all([prisma.shipment.count({ where }), prisma.shipment.findFirst(oldest)]),
    purchaseOrder: () => Promise.all([prisma.purchaseOrder.count({ where }), prisma.purchaseOrder.findFirst(oldest)]),
  }
  const entities = await Promise.all(BIN_KINDS.map(async (kind) => {
    const [count, first] = await read[kind.key]()
    return { ...kind, count, oldestDeletedAt: first?.deletedAt ?? null }
  }))
  return { entities }
}

interface Planned { goes: Array<BinItem & { before: Prisma.InputJsonObject }>; stays: BinPurgePlan['stays']; more: boolean }
const item = (id: string, label: string, detail: string | null, deletedAt: Date | null, before: Prisma.InputJsonObject) =>
  ({ id, label, detail, deletedAt: deletedAt!.toISOString(), before: { ...before, deletedAt: deletedAt!.toISOString() } })
const words = (...parts: Array<string | null | undefined>) => parts.filter(Boolean).join(' · ') || null

const PLANS: Record<BinKind, (scope: Scope, db: Db) => Promise<Planned>> = {
  async product(scope, db) {
    const rows = await db.product.findMany({ where: binned(scope), select: { id: true, sku: true, name: true, deletedAt: true }, ...page })
    const shown = rows.slice(0, BIN_PURGE_MAX)
    const plan = await planProductPurge(shown.map((r) => r.id), db)
    const label = new Map(shown.map((r) => [r.id, words(r.name, r.sku) ?? r.id]))
    return {
      goes: plan.goes.map((p) => item(p.id, p.name || p.sku, p.sku, p.deletedAt, { sku: p.sku, name: p.name })),
      stays: plan.stays.map((s) => ({ id: s.id, label: label.get(s.id) ?? s.sku, reason: s.reason, ...(s.way ? { way: s.way } : {}) })),
      more: rows.length > BIN_PURGE_MAX,
    }
  },
  async order(scope, db) {
    const rows = await db.order.findMany({ where: binned(scope), select: { id: true, channel: true, marketplace: true, channelOrderId: true, purchaseDate: true, createdAt: true, deletedAt: true }, ...page })
    const { goes, stays } = splitByKeep(await withLastPaper(rows.slice(0, BIN_PURGE_MAX), db), await orderKeepDays(db as typeof prisma))
    return {
      goes: goes.map((o) => item(o.id, `Order ${o.channelOrderId}`, words(o.channel, o.marketplace), o.deletedAt, { channel: o.channel, channelOrderId: o.channelOrderId })),
      stays: stays.map(({ order, ...keep }) => ({ id: order.id, label: `Order ${order.channelOrderId}`, reason: mustStaySentence(keep) })),
      more: rows.length > BIN_PURGE_MAX,
    }
  },
  async inboundShipment(scope, db) {
    const rows = await db.inboundShipment.findMany({ where: binned(scope), select: { id: true, reference: true, type: true, status: true, deletedAt: true, items: { where: { quantityReceived: { not: 0 } }, select: { id: true }, take: 1 } }, ...page })
    const shown = rows.slice(0, BIN_PURGE_MAX)
    const name = (r: (typeof rows)[number]) => r.reference || `Incoming ${r.id.slice(-6)}`
    return {
      goes: shown.filter((r) => r.items.length === 0).map((r) => item(r.id, name(r), 'Nothing received', r.deletedAt, { reference: r.reference, type: r.type, status: r.status })),
      stays: shown.filter((r) => r.items.length > 0).map((r) => ({ id: r.id, label: name(r), reason: 'Goods of it were received. Your stock history needs it.' })),
      more: rows.length > BIN_PURGE_MAX,
    }
  },
  async shipment(scope, db) {
    const rows = await db.shipment.findMany({ where: binned(scope), select: { id: true, status: true, trackingNumber: true, carrierCode: true, labelUrl: true, sendcloudParcelId: true, carrierShipmentId: true, labelAttemptId: true, deletedAt: true, order: { select: { channelOrderId: true } } }, ...page })
    const shown = rows.slice(0, BIN_PURGE_MAX)
    const name = (r: (typeof rows)[number]) => r.order ? `Parcel of order ${r.order.channelOrderId}` : `Parcel ${r.id.slice(-6)}`
    return {
      goes: shown.filter((r) => binRefusalReason(r) === null).map((r) => item(r.id, name(r), 'No label', r.deletedAt, { status: r.status, trackingNumber: r.trackingNumber, carrierCode: r.carrierCode })),
      stays: shown.filter((r) => binRefusalReason(r) !== null).map((r) => ({ id: r.id, label: name(r), reason: 'It has a label, or a label is being bought. Void the label first.' })),
      more: rows.length > BIN_PURGE_MAX,
    }
  },
  async purchaseOrder(scope, db) {
    const rows = await db.purchaseOrder.findMany({ where: binned(scope), select: { id: true, poNumber: true, status: true, supplierId: true, deletedAt: true, supplier: { select: { name: true } } }, ...page })
    const shown = rows.slice(0, BIN_PURGE_MAX)
    const linked = new Set((await db.inboundShipment.findMany({ where: { purchaseOrderId: { in: shown.map((r) => r.id) } }, select: { purchaseOrderId: true } })).map((r) => r.purchaseOrderId))
    return {
      goes: shown.filter((r) => !linked.has(r.id)).map((r) => item(r.id, r.poNumber, r.supplier?.name ?? null, r.deletedAt, { poNumber: r.poNumber, status: r.status, supplierId: r.supplierId })),
      stays: shown.filter((r) => linked.has(r.id)).map((r) => ({ id: r.id, label: r.poNumber, reason: 'It has incoming deliveries. Delete those first.' })),
      more: rows.length > BIN_PURGE_MAX,
    }
  },
}

/** What "Delete for good" would take from this bin, older than a day, and what stays and why. Reads only. */
export async function planBinPurge(kind: BinKind, before: Date): Promise<BinPurgePlan> {
  const { goes, stays, more } = await PLANS[kind]({ before }, prisma)
  return { kind, goes: goes.map(({ before: _before, ...rest }) => rest), stays, more }
}

/** The same for named rows: what the question "Delete for good?" lists. Reads only. */
export async function planBinPurgeOf(kind: BinKind, ids: string[]): Promise<BinPurgePlan> {
  const { goes, stays } = await PLANS[kind]({ ids: [...new Set(ids)] }, prisma)
  return { kind, goes: goes.map(({ before: _before, ...rest }) => rest), stays, more: false }
}

export const ENTITY_TYPE: Record<Exclude<BinKind, 'product'>, string> = { order: 'Order', inboundShipment: 'InboundShipment', shipment: 'Shipment', purchaseOrder: 'PurchaseOrder' }

/**
 * The look before "Delete for good". A family stands in the list as one row with its deleted sizes in it: they go with it, and
 * they stay when the family stays (its reason is the answer). A size that is not deleted holds the family back.
 */
export async function lookPurge(kind: BinKind, ids: string[]): Promise<BinPurgePlan> {
  if (kind !== 'product') return planBinPurgeOf(kind, ids)
  const sizes = (await prisma.product.findMany({ where: { parentId: { in: ids }, deletedAt: { not: null } }, select: { id: true, parentId: true } })).filter((s) => !ids.includes(s.id))
  const plan = await planBinPurgeOf(kind, [...ids, ...sizes.map((s) => s.id)])
  const familyOf = new Map(sizes.map((s) => [s.id, s.parentId!]))
  // One size that has to stay keeps its family, so also the other sizes of it.
  const held = new Set([...plan.stays.map((s) => familyOf.get(s.id) ?? s.id)])
  const goes = plan.goes.filter((g) => !held.has(familyOf.get(g.id) ?? g.id))
  const named = new Map(plan.stays.map((s) => [familyOf.get(s.id) ?? s.id, s] as const).reverse())
  const stays = ids.filter((id) => held.has(id)).map((id) => ({ ...(plan.stays.find((s) => s.id === id) ?? named.get(id)!), id }))
  return { ...plan, goes, stays }
}

/** Delete the named rows for good. Each is checked again; one history row each, in the same transaction. */
export async function purgeBin(kind: BinKind, ids: string[], actor: string | null): Promise<BinPurgeResult> {
  const wanted = [...new Set(ids)]
  if (kind === 'product') {
    const done = await purgeProducts(wanted, { actor, source: 'admin-recycle-bin-purge' })
    return { kind, purged: done.purged, stays: done.kept.map((k) => ({ id: k.id, label: k.sku, reason: k.reason, ...(k.way ? { way: k.way } : {}) })) }
  }
  return prisma.$transaction(async (tx) => {
    const { goes, stays } = await PLANS[kind]({ ids: wanted }, tx)
    if (goes.length === 0) return { kind, purged: 0, stays }
    await tx.auditLog.createMany({
      data: goes.map((g) => ({ userId: actor, entityType: ENTITY_TYPE[kind], entityId: g.id, action: 'hard-delete', before: g.before, after: Prisma.DbNull, metadata: { source: 'admin-recycle-bin-purge' } })),
    })
    const where = { id: { in: goes.map((g) => g.id) }, deletedAt: { not: null } }
    const { count } = kind === 'order' ? { count: await deleteOrdersForGood(tx, goes.map((g) => g.id)) }
      : kind === 'inboundShipment' ? await tx.inboundShipment.deleteMany({ where })
      : kind === 'shipment' ? await tx.shipment.deleteMany({ where })
      : await tx.purchaseOrder.deleteMany({ where })
    return { kind, purged: count, stays }
  }, { timeout: 60_000 })
}
