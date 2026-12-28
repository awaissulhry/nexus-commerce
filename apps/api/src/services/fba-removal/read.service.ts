/**
 * Outbound › Removals, the read (GET /api/fulfillment/fba/removals): which removal orders Amazon has, how far each one is, what
 * was asked for, shipped, disposed of and cancelled, the parcels, and what our own warehouse received of them. Read only. The
 * numbers are Amazon's, as the nightly read kept them (ingest.service.ts); "received" is Inbound's.
 *
 * Filters work here, never on the page alone: view (open | done), q (order, SKU, FNSKU, product, number of the carrier), type
 * (RETURN | DISPOSE), arrive=1 (a parcel on its way back that Inbound does not expect). The fee is there only for who may see
 * fees (`fees`): without that right the answer holds no fee at all.
 */
import type { Prisma } from '@prisma/client'
import { FBA_REMOVAL_STATUS_WORDS, fbaRemovalStatusFromAmazon, isFbaRemovalDisposition, isFbaRemovalStatus, type FbaRemovalDisposition, type FbaRemovalStatus } from '@nexus/shared/fba-removal'
import prisma from '../../db.js'
import { isOwnConnection } from '../connection-resolver.service.js'
import { readProductFaces } from '../stock/product-faces.service.js'
import { readFbaReportState, type FbaReportState } from '../fba-reports/read-state.js'
import { AMAZON_REMOVALS_FLAG, AMAZON_REMOVALS_JOB } from './names.js'
import { linesOf } from './arrival.service.js'
import { otherKindsFrom } from './ingest.service.js'

export type RemovalsView = 'open' | 'done'
export interface RemovalsQuery { view: RemovalsView; q: string; type: FbaRemovalDisposition | null; arrive: boolean; page: number; pageSize: number }

/** Amazon still works on these. */
const OPEN: FbaRemovalStatus[] = ['SENDING', 'SENT', 'PENDING', 'IN_PROGRESS']
const DONE: FbaRemovalStatus[] = ['COMPLETED', 'CANCELLED', 'REJECTED', 'FAILED']
export const REMOVAL_PAGE_SIZES = [25, 50, 100, 200] as const

const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
const whole = (v: unknown, fallback: number) => { const n = Number(v); return Number.isInteger(n) && n > 0 ? n : fallback }

export function removalsQuery(q: Record<string, unknown>): RemovalsQuery {
  const type = text(q.type).toUpperCase()
  const size = whole(q.pageSize, 50)
  return {
    view: text(q.view) === 'done' ? 'done' : 'open', q: text(q.q).slice(0, 100), type: isFbaRemovalDisposition(type) ? type : null, arrive: q.arrive === '1',
    page: whole(q.page, 1), pageSize: (REMOVAL_PAGE_SIZES as readonly number[]).includes(size) ? size : 50,
  }
}

export interface RemovalLineView {
  sku: string; fnsku: string | null; productId: string | null
  /** The SKU, name, photo and "Black · L" of our product; null = Nexus knows no product under Amazon's SKU. */
  productSku: string | null; name: string | null; imageUrl: string | null; variant: string | null
  asked: number; sellable: number; unsellable: number; shipped: number; disposed: number; cancelled: number; inProcess: number
}
export interface RemovalParcelView {
  id: string; carrier: string | null; tracking: string | null; shippedAt: string | null; pieces: number
  lines: Array<{ sku: string; condition: 'SELLABLE' | 'UNSELLABLE'; qty: number }>
  /** The arrival in Inbound; null = Inbound does not expect it. */
  arrival: { id: string; status: string; expected: number; received: number } | null
}
export interface RemovalView {
  id: string; orderId: string; type: FbaRemovalDisposition
  status: FbaRemovalStatus
  /** Our word, or Amazon's own when Nexus does not know it. */
  statusWords: string
  askedAt: string | null
  /** When Amazon's list last named it. */
  readAt: string | null
  /** The account; null when the business has one. */
  account: string | null
  total: { asked: number; shipped: number; disposed: number; cancelled: number; inProcess: number }
  /** Pieces our own warehouse received of its parcels. */
  received: number
  lines: RemovalLineView[]
  parcels: RemovalParcelView[]
  /** Only for who may see fees. */
  fee?: { cents: number; currency: string } | null
}
export interface RemovalsAnswer {
  read: Omit<FbaReportState, 'summary'> & {
    /** Orders Amazon lists that have no row here, by Amazon's word (Liquidations). */
    otherKinds: Array<{ word: string; orders: number }>
  }
  /** The business has an Amazon account of its own. */
  connected: boolean
  counts: Record<RemovalsView, number>
  rows: RemovalView[]
  total: number; page: number; pageSize: number
}

const where = (view: RemovalsView): Prisma.FbaRemovalOrderWhereInput => ({ deletedAt: null, status: { in: view === 'open' ? OPEN : DONE } })

/** The removals with a parcel on its way back to us that Inbound does not expect. */
async function notExpected(): Promise<string[]> {
  const parcels = await prisma.fbaRemovalShipment.findMany({
    where: { removal: { disposition: 'RETURN', deletedAt: null }, OR: [{ inboundShipmentId: null }, { inboundShipment: { OR: [{ deletedAt: { not: null } }, { status: 'CANCELLED' }] } }] },
    select: { removalId: true }, orderBy: { createdAt: 'desc' }, take: 5_000,
  })
  return [...new Set(parcels.map((p) => p.removalId))]
}

export async function readRemovals(query: RemovalsQuery, fees: boolean): Promise<RemovalsAnswer> {
  const like = { contains: query.q, mode: 'insensitive' as const }
  const and: Prisma.FbaRemovalOrderWhereInput[] = [where(query.view)]
  if (query.type) and.push({ disposition: query.type })
  if (query.q) and.push({ OR: [
    { merchantOrderId: like }, { shipments: { some: { trackingNumber: like } } },
    { lines: { some: { OR: [{ sku: like }, { fnsku: like }, { product: { name: like } }, { product: { sku: like } }] } } },
  ] })
  if (query.arrive) and.push({ id: { in: await notExpected() } })
  const wanted: Prisma.FbaRemovalOrderWhereInput = { AND: and }
  const [total, open, done, accounts, state] = await Promise.all([
    prisma.fbaRemovalOrder.count({ where: wanted }),
    prisma.fbaRemovalOrder.count({ where: where('open') }),
    prisma.fbaRemovalOrder.count({ where: where('done') }),
    prisma.channelConnection.findMany({ where: { channelType: 'AMAZON' }, select: { id: true, displayName: true, accountLabel: true, isActive: true, workspaceId: true } }),
    readFbaReportState(AMAZON_REMOVALS_JOB, AMAZON_REMOVALS_FLAG),
  ])
  // A page past the end (a filter made the list shorter) is the last page.
  const page = Math.min(query.page, Math.max(1, Math.ceil(total / query.pageSize)))
  const orders = await prisma.fbaRemovalOrder.findMany({
    where: wanted, orderBy: [{ submittedAt: { sort: 'desc', nulls: 'last' } }, { id: 'desc' }], skip: (page - 1) * query.pageSize, take: query.pageSize,
    include: {
      lines: { orderBy: { sku: 'asc' } },
      shipments: { orderBy: [{ shippedAt: 'asc' }, { id: 'asc' }], include: { inboundShipment: { select: { id: true, status: true, deletedAt: true, items: { select: { quantityExpected: true, quantityReceived: true } } } } } },
    },
  })
  const faces = await readProductFaces(orders.flatMap((o) => o.lines.map((l) => l.productId)))
  // An account another business lends is not ours to read, so it does not count here.
  const active = accounts.filter((a) => a.isActive && isOwnConnection(a)).length
  const several = active > 1 || new Set(orders.map((o) => o.connectionId)).size > 1
  const nameOf = new Map(accounts.map((a) => [a.id, a.displayName?.trim() || a.accountLabel?.trim() || 'Amazon account']))
  const { summary, ...read } = state

  return {
    read: { ...read, otherKinds: otherKindsFrom(summary) },
    connected: active > 0,
    counts: { open, done },
    total, page, pageSize: query.pageSize,
    rows: orders.map((o): RemovalView => {
      const status = isFbaRemovalStatus(o.status) ? o.status : 'SENT'
      const lines = o.lines.map((l): RemovalLineView => {
        const face = l.productId ? faces.get(l.productId) : undefined
        return {
          sku: l.sku, fnsku: l.fnsku, productId: l.productId, productSku: face?.sku ?? null, name: face?.name ?? null, imageUrl: face?.imageUrl ?? null, variant: face?.variant ?? null,
          asked: l.requestedQty, sellable: l.sellableQty, unsellable: l.unsellableQty, shipped: l.shippedQty, disposed: l.disposedQty, cancelled: l.cancelledQty, inProcess: l.inProcessQty,
        }
      })
      const sum = (k: 'asked' | 'shipped' | 'disposed' | 'cancelled' | 'inProcess') => lines.reduce((n, l) => n + l[k], 0)
      const parcels = o.shipments.map((p): RemovalParcelView => {
        const pieces = linesOf(p.lines)
        const there = p.inboundShipment && !p.inboundShipment.deletedAt && p.inboundShipment.status !== 'CANCELLED' ? p.inboundShipment : null
        return {
          id: p.id, carrier: p.carrier, tracking: p.trackingNumber, shippedAt: p.shippedAt?.toISOString() ?? null,
          pieces: pieces.reduce((n, l) => n + l.qty, 0), lines: pieces.map((l) => ({ sku: l.sku, condition: l.condition, qty: l.qty })),
          arrival: there ? {
            id: there.id, status: there.status, expected: there.items.reduce((n, i) => n + i.quantityExpected, 0), received: there.items.reduce((n, i) => n + i.quantityReceived, 0),
          } : null,
        }
      })
      // Amazon's word when Nexus does not know it ("On hold"): never ours in its place.
      const known = !o.amazonStatus || fbaRemovalStatusFromAmazon(o.amazonStatus) !== null
      // One arrival can stand for two parcels of the same number: its pieces count once.
      const arrivals = new Map(parcels.flatMap((p) => (p.arrival ? [[p.arrival.id, p.arrival.received] as const] : [])))
      return {
        id: o.id, orderId: o.merchantOrderId, type: o.disposition === 'DISPOSE' ? 'DISPOSE' : 'RETURN', status, statusWords: known ? FBA_REMOVAL_STATUS_WORDS[status] : o.amazonStatus!,
        askedAt: o.submittedAt?.toISOString() ?? null, readAt: o.lastReportAt?.toISOString() ?? null,
        account: several ? nameOf.get(o.connectionId) ?? 'An account that is not here any more' : null,
        total: { asked: sum('asked'), shipped: sum('shipped'), disposed: sum('disposed'), cancelled: sum('cancelled'), inProcess: sum('inProcess') },
        received: [...arrivals.values()].reduce((n, v) => n + v, 0),
        lines, parcels,
        ...(fees ? { fee: o.feeCents === null || !o.currency ? null : { cents: o.feeCents, currency: o.currency } } : {}),
      }
    }),
  }
}
