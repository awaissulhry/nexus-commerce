/**
 * The removal orders Amazon has, kept in Nexus: only read. Two lists of Amazon (parsers: @nexus/shared/fba-removal):
 *
 *   GET_FBA_FULFILLMENT_REMOVAL_ORDER_DETAIL_DATA      the orders: what was asked, shipped, disposed of, cancelled, the fee
 *   GET_FBA_FULFILLMENT_REMOVAL_SHIPMENT_DETAIL_DATA   the parcels: carrier, number, day, pieces
 *
 * NOTHING here asks Amazon to take pieces out, and nothing writes a stock number: the FBA number moves only through the
 * inventory read, and pieces that come back are stock only when a person receives them in Inbound.
 *
 * One order per (account, order-id), one line per SKU, one parcel per key: numbers are Amazon's totals, written as they are, so
 * reading a list twice changes nothing. An order Amazon lists with another kind (Liquidations) fits no row: it is counted with its
 * word, never dropped in silence. Neither list holds a buyer.
 */
import {
  FBA_REMOVAL_ORDER_REPORT, FBA_REMOVAL_SHIPMENT_REPORT, OPEN_FBA_REMOVAL_STATUSES, groupFbaRemovalOrderRows, groupFbaRemovalShipmentRows,
  parseFbaRemovalOrderReport, parseFbaRemovalShipmentReport, type FbaRemovalOrderReportRow, type FbaRemovalOrderSummary, type FbaRemovalShipmentSummary,
} from '@nexus/shared/fba-removal'
import prisma from '../../db.js'
import { logger } from '../../utils/logger.js'
import { fbaReportAccounts, fbaReportText, marketOfAccount, productFinder, readable, timeWindows, wordsOf } from '../fba-reports/fba-report.js'
import { arrivalByTracking } from './arrival.service.js'

const DAY = 86_400_000
/** The first read of an account looks this far back. */
export const FIRST_DAYS = 180
/** Every later one this far, or back to the oldest removal Amazon has not finished. */
export const NIGHT_DAYS = 60
const MOST_DAYS = 365
/** One list asks for at most this many days. */
export const DAYS_A_LIST = 90

export interface RemovalReadResult {
  accounts: number
  orders: number
  created: number
  updated: number
  parcels: number
  newParcels: number
  /** Orders of a kind Nexus has no row for, by Amazon's word. */
  otherKinds: Record<string, number>
  /** Parcels of an order that Nexus does not know (asked for before the first read). */
  noOrder: number
  /** What Amazon did not give, in its words. */
  problems: string[]
}

type Product = string | null

const dateOf = (iso: string | null): Date | null => (iso ? new Date(iso) : null)

/** The orders of a kind Nexus keeps no row for: Amazon's word → how many. */
export function otherKindsOf(rows: readonly FbaRemovalOrderReportRow[]): Record<string, number> {
  const ids = new Map<string, Set<string>>()
  for (const r of rows) {
    if (r.disposition !== null) continue
    const word = r.orderType.replace(/[\s,;:=]+/g, ' ').trim() || 'no kind'
    ids.set(word, (ids.get(word) ?? new Set()).add(r.orderId))
  }
  return Object.fromEntries([...ids].map(([word, orders]) => [word, orders.size]))
}

type Outcome = 'created' | 'updated' | 'same'

/** One order as Amazon lists it now. Never touches a stock number. */
export async function saveRemovalOrder(accountId: string, marketplaceId: string, o: FbaRemovalOrderSummary, product: (sku: string) => Promise<Product>, now = new Date()): Promise<Outcome> {
  if (!o.disposition) return 'same'
  const products = new Map<string, Product>()
  for (const l of o.lines) products.set(l.sku, await product(l.sku))
  const known = await prisma.fbaRemovalOrder.findFirst({ where: { connectionId: accountId, merchantOrderId: o.orderId }, include: { lines: true } })
  const head = {
    disposition: o.disposition, amazonStatus: o.orderStatus || null, feeCents: o.feeCents, currency: o.currency,
    submittedAt: dateOf(o.requestDate), marketplaceId,
  }
  const lineOf = (l: FbaRemovalOrderSummary['lines'][number]) => ({
    fnsku: l.fnsku, sellableQty: l.sellableQty, unsellableQty: l.unsellableQty, requestedQty: l.requestedQty, cancelledQty: l.cancelledQty,
    disposedQty: l.disposedQty, shippedQty: l.shippedQty, inProcessQty: l.inProcessQty, feeCents: l.feeCents,
  })
  if (!known) {
    // A word Nexus does not know: Amazon has the order and has not said that it ended. The page shows Amazon's own word.
    await prisma.fbaRemovalOrder.create({
      data: {
        connectionId: accountId, merchantOrderId: o.orderId, source: 'SELLER_CENTRAL', status: o.status ?? 'SENT', lastReportAt: now, ...head,
        lines: { create: o.lines.map((l) => ({ sku: l.sku, productId: products.get(l.sku) ?? null, ...lineOf(l) })) },
      },
    })
    return 'created'
  }
  const changes: Array<() => ReturnType<typeof prisma.fbaRemovalLine.update> | ReturnType<typeof prisma.fbaRemovalLine.create>> = []
  for (const l of o.lines) {
    const mine = known.lines.find((k) => k.sku === l.sku)
    const next = lineOf(l)
    const productId = mine?.productId ?? products.get(l.sku) ?? null
    if (!mine) changes.push(() => prisma.fbaRemovalLine.create({ data: { removalId: known.id, sku: l.sku, productId, ...next } }))
    else if (productId !== mine.productId || Object.entries(next).some(([k, v]) => mine[k as keyof typeof mine] !== v)) {
      changes.push(() => prisma.fbaRemovalLine.update({ where: { id: mine.id }, data: { productId, ...next } }))
    }
  }
  const status = o.status ?? known.status
  const moved = status !== known.status || changes.length > 0
    || Object.entries(head).some(([k, v]) => { const was = known[k as keyof typeof known]; return (was instanceof Date ? was.getTime() : was) !== (v instanceof Date ? v.getTime() : v) })
  if (!moved) {
    await prisma.fbaRemovalOrder.update({ where: { id: known.id }, data: { lastReportAt: now } })
    return 'same'
  }
  await prisma.$transaction([
    prisma.fbaRemovalOrder.update({ where: { id: known.id }, data: { ...head, status, lastReportAt: now, version: { increment: 1 } } }),
    ...changes.map((make) => make()),
  ])
  return 'updated'
}

const day = (d: Date | null) => d?.toISOString().slice(0, 10) ?? ''

/**
 * One parcel of a removal. Amazon lists a parcel first without its number: when the number comes, that same row gets it, so one
 * parcel never stands there twice. A parcel that Inbound already expects under its number is joined with it.
 */
export async function saveRemovalParcel(accountId: string, p: FbaRemovalShipmentSummary): Promise<Outcome | 'noOrder'> {
  const order = await prisma.fbaRemovalOrder.findFirst({ where: { connectionId: accountId, merchantOrderId: p.orderId }, select: { id: true, shipments: true } })
  if (!order) return 'noOrder'
  const shippedAt = dateOf(p.shippedAt)
  const same = order.shipments.find((s) => s.amazonShipmentKey === p.key)
    ?? (p.trackingNumber ? order.shipments.find((s) => !s.trackingNumber && day(s.shippedAt) === day(shippedAt) && (!s.carrier || s.carrier === p.carrier)) : undefined)
  const data = { amazonShipmentKey: p.key, carrier: p.carrier, trackingNumber: p.trackingNumber, shippedAt, lines: p.lines as unknown as object[] }
  if (!same) {
    const inboundShipmentId = (await arrivalByTracking(p.trackingNumber))?.id ?? null
    await prisma.fbaRemovalShipment.create({ data: { removalId: order.id, ...data, ...(inboundShipmentId ? { inboundShipmentId } : {}) } })
    return 'created'
  }
  const arrival = same.inboundShipmentId ? null : (await arrivalByTracking(p.trackingNumber))?.id ?? null
  const pieces = (lines: unknown) => (Array.isArray(lines) ? lines : []).map((l: { sku?: string; condition?: string; qty?: number }) => `${l.sku}|${l.condition}|${l.qty}`).sort().join(';')
  if (!arrival && same.amazonShipmentKey === p.key && same.carrier === p.carrier && same.trackingNumber === p.trackingNumber && pieces(same.lines) === pieces(p.lines)) return 'same'
  await prisma.fbaRemovalShipment.update({ where: { id: same.id }, data: { ...data, ...(arrival ? { inboundShipmentId: arrival } : {}) } })
  return 'updated'
}

/** From when this account is read: its first time 180 days; later 60, or back to the oldest removal that is still open. */
export async function readFrom(accountId: string, now: Date): Promise<Date> {
  const [any, open] = await Promise.all([
    prisma.fbaRemovalOrder.count({ where: { connectionId: accountId } }),
    prisma.fbaRemovalOrder.findFirst({ where: { connectionId: accountId, status: { in: [...OPEN_FBA_REMOVAL_STATUSES] }, submittedAt: { not: null } }, orderBy: { submittedAt: 'asc' }, select: { submittedAt: true } }),
  ])
  const usual = now.getTime() - (any ? NIGHT_DAYS : FIRST_DAYS) * DAY
  const oldest = open?.submittedAt ? open.submittedAt.getTime() - DAY : usual
  return new Date(Math.max(Math.min(usual, oldest), now.getTime() - MOST_DAYS * DAY))
}

/** One night: both lists of every account of the business. A list Amazon does not give is told, and the others are still read. */
export async function readAmazonRemovals(now = new Date()): Promise<RemovalReadResult> {
  const out: RemovalReadResult = { accounts: 0, orders: 0, created: 0, updated: 0, parcels: 0, newParcels: 0, otherKinds: {}, noOrder: 0, problems: [] }
  for (const account of await fbaReportAccounts()) {
    out.accounts++
    const product = productFinder(account.accountId)
    const windows = timeWindows(await readFrom(account.accountId, now), now, DAYS_A_LIST)
    const told = async (what: string, work: () => Promise<void>) => {
      try { await work() } catch (error) {
        out.problems.push(`${account.name}, ${what}: ${wordsOf(error)}`)
        logger.warn('amazon-removals: a list was not read', { accountId: account.accountId, what, error: wordsOf(error) })
      }
    }
    // The orders first: a parcel belongs to an order.
    for (const w of windows) {
      await told('the orders', async () => {
        const rows = readable(await fbaReportText(account, FBA_REMOVAL_ORDER_REPORT, w.from, w.to), parseFbaRemovalOrderReport)
        for (const [word, n] of Object.entries(otherKindsOf(rows))) out.otherKinds[word] = (out.otherKinds[word] ?? 0) + n
        for (const order of groupFbaRemovalOrderRows(rows)) {
          if (!order.disposition) continue
          out.orders++
          const outcome = await saveRemovalOrder(account.accountId, marketOfAccount(account), order, product, now)
          if (outcome !== 'same') out[outcome]++
        }
      })
    }
    for (const w of windows) {
      await told('the parcels', async () => {
        for (const parcel of groupFbaRemovalShipmentRows(readable(await fbaReportText(account, FBA_REMOVAL_SHIPMENT_REPORT, w.from, w.to), parseFbaRemovalShipmentReport))) {
          const outcome = await saveRemovalParcel(account.accountId, parcel)
          if (outcome === 'noOrder') out.noOrder++
          else { out.parcels++; if (outcome === 'created') out.newParcels++ }
        }
      })
    }
  }
  return out
}

/** The run's words; the page reads `otherKinds=` back. */
export function removalReadSummary(r: RemovalReadResult): string {
  const kinds = Object.entries(r.otherKinds).map(([word, n]) => `${word.replace(/ /g, '_')}:${n}`).join(',')
  return [
    `accounts=${r.accounts} orders=${r.orders} new=${r.created} changed=${r.updated} parcels=${r.parcels} newParcels=${r.newParcels} noOrder=${r.noOrder}`,
    ...(kinds ? [`otherKinds=${kinds}`] : []),
    ...(r.problems.length ? [`problem=${r.problems[0]}`] : []),
  ].join(' ')
}

/** "Liquidations" → 2, from the words of a run. */
export function otherKindsFrom(summary: string | null): Array<{ word: string; orders: number }> {
  const part = /(?:^|\s)otherKinds=(\S+)/.exec(summary ?? '')?.[1]
  return (part ?? '').split(',').flatMap((x) => {
    const [word, n] = x.split(':')
    return word && Number(n) > 0 ? [{ word: word.replace(/_/g, ' '), orders: Number(n) }] : []
  })
}
