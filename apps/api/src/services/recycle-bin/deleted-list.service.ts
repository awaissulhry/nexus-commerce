/**
 * Settings › Change history › Deleted — every deleted thing in one list: products, orders, parcels, purchase orders, incoming
 * deliveries. READ ONLY. Who deleted it, what comes back with it, where it is used, and until when it must stay. Bringing back
 * goes through the address of each kind (its own rules and rights); deleting for good through `recycle-bin.service.ts`.
 *
 * A person sees a kind only with the right to read it, so a kind they may not read is not even counted.
 */
import { FEATURES as F } from '@nexus/shared/permissions'
import { placeName } from '@nexus/shared/listing-readiness'
import prisma from '../../db.js'
import { namesOf, whoOf, type Who } from '../channel-desk/people.js'
import { orderKeepDays, orderKeepUntil, PAPER_KEEP_YEARS, withLastPaper } from '../orders/order-retention.js'
import { listDeletedProducts, DELETED_PAGE_MAX } from '../products/deleted-products.service.js'
import { ENTITY_TYPE, type BinKind } from './recycle-bin.service.js'

export interface DeletedRow {
  kind: BinKind
  id: string
  title: string
  detail: string
  photo: string | null
  comesBack: string
  usedIn: string | null
  /** An order stays in Nexus until this day; nobody can delete it for good before it. */
  mustStayUntil: string | null
  /** How many years that is: 7, or 11 with an invoice or a credit note. */
  mustStayYears?: number
  who: Who | null
  at: string
  canRestore: boolean
}
export interface DeletedPage { rows: DeletedRow[]; counts: Record<BinKind | 'all', number>; total: number; page: number; pageSize: number; canPurge: boolean }
interface Viewer { userId: string | null; can: (right: string) => boolean }

const RIGHTS: Record<BinKind, { read: string; restore: string }> = {
  product: { read: F.productsView, restore: F.productsEdit }, order: { read: F.ordersView, restore: F.ordersEdit }, shipment: { read: F.outboundManage, restore: F.outboundManage },
  purchaseOrder: { read: F.poView, restore: F.poCreate }, inboundShipment: { read: F.inboundManage, restore: F.inboundManage },
}
export const DELETED_KINDS: readonly BinKind[] = ['product', 'order', 'shipment', 'purchaseOrder', 'inboundShipment']
/** Read of one kind at a time: a bin holds hundreds, not millions. */
const KIND_MAX = 1000
const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`
const pieces = (lines: number, n: number) => `${many(lines, 'product')}${n ? `, ${many(n, 'piece')}` : ''}`

type Draft = Omit<DeletedRow, 'who' | 'canRestore'> & { search: string; who?: Who | null }
const READ: Record<Exclude<BinKind, 'product'>, () => Promise<Draft[]>> = {
  async order() {
    const [rows, keep] = await Promise.all([
      prisma.order.findMany({ where: { deletedAt: { not: null } }, orderBy: { deletedAt: 'desc' }, take: KIND_MAX, select: { id: true, channel: true, marketplace: true, channelOrderId: true, purchaseDate: true, createdAt: true, deletedAt: true, _count: { select: { items: true } } } }), orderKeepDays(),
    ])
    return (await withLastPaper(rows)).map((o) => { const { until, paper } = orderKeepUntil(o, keep); return { kind: 'order' as const, id: o.id, title: `Order ${o.channelOrderId}`, detail: placeName(String(o.channel), o.marketplace), photo: null, comesBack: many(o._count.items, 'product'), usedIn: null, ...(until > new Date() ? { mustStayUntil: until.toISOString(), mustStayYears: paper ? PAPER_KEEP_YEARS : Math.round(keep / 365) } : { mustStayUntil: null }), at: o.deletedAt!.toISOString(), search: `${o.channelOrderId}` } })
  },
  async shipment() {
    const rows = await prisma.shipment.findMany({ where: { deletedAt: { not: null } }, orderBy: { deletedAt: 'desc' }, take: KIND_MAX, select: { id: true, trackingNumber: true, labelUrl: true, deletedAt: true, order: { select: { channelOrderId: true } }, items: { select: { quantity: true } } } })
    return rows.map((s) => ({ kind: 'shipment' as const, id: s.id, title: `Parcel ${s.trackingNumber ?? s.id.slice(-6)}`, detail: s.labelUrl ? 'has a label' : 'no label bought', photo: null, comesBack: pieces(s.items.length, s.items.reduce((n, i) => n + i.quantity, 0)), usedIn: s.order ? `Order ${s.order.channelOrderId}` : null, mustStayUntil: null, at: s.deletedAt!.toISOString(), search: `${s.trackingNumber ?? ''} ${s.order?.channelOrderId ?? ''}` }))
  },
  async purchaseOrder() {
    const rows = await prisma.purchaseOrder.findMany({ where: { deletedAt: { not: null } }, orderBy: { deletedAt: 'desc' }, take: KIND_MAX, select: { id: true, poNumber: true, deletedAt: true, supplier: { select: { name: true } }, items: { select: { quantityOrdered: true } } } })
    const linked = rows.length ? await prisma.inboundShipment.groupBy({ by: ['purchaseOrderId'], where: { purchaseOrderId: { in: rows.map((r) => r.id) } }, _count: { _all: true } }) : []
    return rows.map((p) => { const n = linked.find((l) => l.purchaseOrderId === p.id)?._count._all ?? 0; return { kind: 'purchaseOrder' as const, id: p.id, title: p.poNumber, detail: p.supplier?.name ?? 'no supplier', photo: null, comesBack: pieces(p.items.length, p.items.reduce((s, i) => s + i.quantityOrdered, 0)), usedIn: n ? many(n, 'incoming delivery', 'incoming deliveries') : null, mustStayUntil: null, at: p.deletedAt!.toISOString(), search: `${p.poNumber} ${p.supplier?.name ?? ''}` } })
  },
  async inboundShipment() {
    const rows = await prisma.inboundShipment.findMany({ where: { deletedAt: { not: null } }, orderBy: { deletedAt: 'desc' }, take: KIND_MAX, select: { id: true, reference: true, deletedAt: true, purchaseOrderId: true, items: { select: { quantityExpected: true, quantityReceived: true } } } })
    const orders = rows.length ? await prisma.purchaseOrder.findMany({ where: { id: { in: rows.map((r) => r.purchaseOrderId).filter((id): id is string => !!id) } }, select: { id: true, poNumber: true } }) : []
    return rows.map((s) => ({ kind: 'inboundShipment' as const, id: s.id, title: s.reference || `Incoming ${s.id.slice(-6)}`, detail: s.items.some((i) => i.quantityReceived !== 0) ? 'goods were received' : 'nothing received', photo: null, comesBack: pieces(s.items.length, s.items.reduce((n, i) => n + i.quantityExpected, 0)), usedIn: orders.find((o) => o.id === s.purchaseOrderId)?.poNumber ?? null, mustStayUntil: null, at: s.deletedAt!.toISOString(), search: s.reference ?? '' }))
  },
}

async function readProducts(viewerId: string | null): Promise<Draft[]> {
  const out: Draft[] = []
  for (let page = 1; out.length < KIND_MAX; page++) {
    const { rows, total } = await listDeletedProducts({ page, pageSize: DELETED_PAGE_MAX })
    out.push(...rows.map((p): Draft => ({
      kind: 'product', id: p.id, title: p.name || p.sku, detail: p.of ? `${p.sku} · a size of ${p.of.name}` : p.sku, photo: p.imageUrl,
      comesBack: [p.comesBackWith.sizes ? many(p.comesBackWith.sizes, 'size') : null, p.comesBackWith.photos ? many(p.comesBackWith.photos, 'photo') : 'no photo'].filter(Boolean).join(', '),
      usedIn: [p.usedIn.orders ? many(p.usedIn.orders, 'order') : null, p.usedIn.listings ? many(p.usedIn.listings, 'listing') : null].filter(Boolean).join(', ') || null,
      mustStayUntil: null, at: p.deletedAt, search: `${p.sku} ${p.name}`,
      who: p.deletedBy ? whoOf({ actor: p.deletedBy.id, source: p.deletedBy.via }, new Map([[p.deletedBy.id, p.deletedBy.name]]), viewerId) : null,
    })))
    if (rows.length === 0 || out.length >= total) break
  }
  return out
}

export async function listDeleted(input: { kind?: string; q?: string; page?: number; pageSize?: number }, viewer: Viewer): Promise<DeletedPage> {
  const kinds = DELETED_KINDS.filter((k) => viewer.can(RIGHTS[k].read))
  const read = (await Promise.all(kinds.map((k) => (k === 'product' ? readProducts(viewer.userId) : READ[k]())))).flat()
  const others = read.filter((r) => r.kind !== 'product')
  const logs = others.length ? await prisma.auditLog.findMany({ where: { action: 'soft-delete', entityType: { in: Object.values(ENTITY_TYPE) }, entityId: { in: others.map((r) => r.id) } }, select: { entityId: true, userId: true, metadata: true }, orderBy: { createdAt: 'desc' } }) : []
  const names = await namesOf(logs.map((l) => l.userId))
  const last = new Map<string, (typeof logs)[number]>()
  for (const l of logs) if (!last.has(l.entityId)) last.set(l.entityId, l)
  const rows = read.map(({ search, ...r }) => {
    const log = last.get(r.id)
    const who = r.who !== undefined ? r.who : log?.userId ? whoOf({ actor: log.userId, source: (log.metadata as { source?: string } | null)?.source === 'claude' ? 'claude' : null }, names, viewer.userId) : null
    return { row: { ...r, who, canRestore: viewer.can(RIGHTS[r.kind].restore) } as DeletedRow, search: `${search} ${r.title} ${who?.name ?? ''}`.toLowerCase() }
  }).sort((a, b) => b.row.at.localeCompare(a.row.at))
  const q = input.q?.trim().toLowerCase()
  const found = q ? rows.filter((r) => r.search.includes(q)) : rows
  const counts = { all: found.length, product: 0, order: 0, shipment: 0, purchaseOrder: 0, inboundShipment: 0 } as DeletedPage['counts']
  for (const r of found) counts[r.row.kind]++
  const shown = input.kind && (DELETED_KINDS as readonly string[]).includes(input.kind) ? found.filter((r) => r.row.kind === input.kind) : found
  const pageSize = Math.min(Math.max(Math.trunc(Number(input.pageSize) || 50), 1), 200), page = Math.max(1, Math.trunc(Number(input.page) || 1))
  return { rows: shown.slice((page - 1) * pageSize, page * pageSize).map((r) => r.row), counts, total: shown.length, page, pageSize, canPurge: viewer.can(F.adminPurge) }
}
