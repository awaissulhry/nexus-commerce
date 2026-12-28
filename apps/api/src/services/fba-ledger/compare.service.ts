/**
 * Stock › Amazon FBA › FBA vs Nexus (GET /api/stock/fba-compare): the SKUs that Amazon counts differently from what we sent.
 * Read only: nothing is sent, booked or asked here, and no FBA number changes.
 *
 * Two sources, and the first one always answers:
 *   our sends      what we put on each shipment to Amazon, what Amazon expects, and what it received (jobs/fba-receiving-sync.ts
 *                  keeps it every 15 minutes), with the claim of a short shipment. The last 365 days.
 *   Amazon's book  what Amazon says it lost, found or damaged of our pieces, or moved without a reason (FbaLedgerMonth, the nightly
 *                  read). Only with its switch on, or when an earlier read left rows.
 *
 *   missing    Amazon closed the shipment, and fewer pieces arrived than we sent
 *   counting   Amazon still receives: these pieces may come
 *   more       more pieces arrived than we sent
 *   book       Amazon's own book says that pieces are gone, or moved without a reason
 */
import { FBA_CLAIM_STATUS_WORDS, type FbaClaimStatus } from '@nexus/shared/fba-claims'
import { isAmazonShippedOrLater } from '@nexus/shared/fba-receiving'
import prisma from '../../db.js'
import { readFbaReportState, type FbaReportState } from '../fba-reports/read-state.js'
import { readProductFaces } from '../stock/product-faces.service.js'
import { AMAZON_LEDGER_FLAG, AMAZON_LEDGER_JOB } from './names.js'

export const COMPARE_STATES = ['missing', 'counting', 'more', 'book'] as const
export type CompareState = (typeof COMPARE_STATES)[number]
export const COMPARE_DAYS = 365
export const COMPARE_PAGE_SIZES = [25, 50, 100, 200] as const
export interface CompareQuery { state: CompareState | null; q: string; page: number; pageSize: number }

const whole = (v: unknown, fallback: number) => { const n = Number(v); return Number.isInteger(n) && n > 0 ? n : fallback }
export function compareQuery(q: Record<string, unknown>): CompareQuery {
  const size = whole(q.pageSize, 50)
  return {
    state: COMPARE_STATES.find((s) => s === q.state) ?? null, q: (typeof q.q === 'string' ? q.q : '').trim().slice(0, 100),
    page: whole(q.page, 1), pageSize: (COMPARE_PAGE_SIZES as readonly number[]).includes(size) ? size : 50,
  }
}

export interface CompareShipment {
  /** FBAShipment.id and the send it belongs to (null: made in Seller Central, or before Nexus made sends). */
  id: string; planId: string | null
  /** Amazon's number, FBA15…. */
  number: string; centre: string; sent: number; expected: number | null; received: number
  /** Amazon receives nothing more. */
  closed: boolean
  claim: { status: FbaClaimStatus; words: string } | null
}
export interface CompareBook { lost: number; found: number; damaged: number; disposed: number; noReason: number }
export interface CompareRow {
  /** Our product; null = Amazon's book names a SKU that Nexus does not know. */
  productId: string | null
  sku: string; name: string | null; variant: string | null; imageUrl: string | null
  sent: number
  /** What Amazon was told to expect; null = Amazon did not say for every shipment. */
  expected: number | null
  received: number
  missing: number; counting: number; more: number
  shipments: CompareShipment[]
  /** Amazon's book over its months; null = no difference there, or the book is not read. */
  book: CompareBook | null
}
export interface CompareAnswer {
  /** Our sends of the last 365 days: SKUs that Amazon has received, shipments whose receiving Amazon has not told yet. */
  sends: { days: number; skus: number; shipments: number; notRead: number }
  /** Amazon's book: its switch, its last read, the days it covers. */
  book: Omit<FbaReportState, 'summary'> & { from: string | null; to: string | null }
  counts: Record<CompareState, number>
  rows: CompareRow[]
  total: number; page: number; pageSize: number
}

const ENDED = new Set(['CLOSED'])
const GONE = ['CANCELLED', 'DELETED'] as const

/** Every SKU with a difference, the most missing first. */
async function differences(now: Date) {
  const since = new Date(now.getTime() - COMPARE_DAYS * 86_400_000)
  const [shipments, book, span] = await Promise.all([
    prisma.fBAShipment.findMany({
      where: { createdAt: { gte: since }, status: { notIn: [...GONE] } }, orderBy: { createdAt: 'desc' }, take: 2_000,
      select: {
        id: true, shipmentId: true, planRowId: true, destinationFC: true, status: true, amazonStatus: true, shippedAt: true, amazonShippedSeenAt: true, receivedSyncedAt: true,
        items: { select: { productId: true, quantitySent: true, quantityReceived: true, quantityShippedAmazon: true, product: { select: { sku: true } } } },
      },
    }),
    prisma.fbaLedgerMonth.groupBy({ by: ['productId', 'sku', 'disposition'], _sum: { lost: true, found: true, damaged: true, disposed: true, unknownEvents: true } }),
    prisma.fbaLedgerMonth.aggregate({ _min: { month: true }, _max: { throughDay: true } }),
  ])
  const left = shipments.filter((s) => s.shippedAt || s.amazonShippedSeenAt || s.receivedSyncedAt || isAmazonShippedOrLater(s.amazonStatus))
  const read = left.filter((s) => s.receivedSyncedAt)
  const claims = new Map((await prisma.fbaInboundClaim.findMany({ where: { shipmentId: { in: read.map((s) => s.id) } }, select: { shipmentId: true, status: true } })).map((c) => [c.shipmentId, c.status as FbaClaimStatus]))

  const rows = new Map<string, CompareRow>()
  const rowOf = (key: string, productId: string | null, sku: string) => {
    let row = rows.get(key)
    if (!row) rows.set(key, row = { productId, sku, name: null, variant: null, imageUrl: null, sent: 0, expected: 0, received: 0, missing: 0, counting: 0, more: 0, shipments: [], book: null })
    return row
  }
  for (const s of read) {
    const closed = ENDED.has(s.status)
    // Two lines of one SKU on one shipment are one number: Amazon receives a SKU, not a line.
    const perSku = new Map<string, { sku: string; sent: number; received: number; expected: number | null }>()
    for (const i of s.items) {
      const sum = perSku.get(i.productId) ?? { sku: i.product.sku, sent: 0, received: 0, expected: 0 }
      sum.sent += i.quantitySent
      sum.received += i.quantityReceived
      sum.expected = sum.expected === null || i.quantityShippedAmazon === null ? null : sum.expected + i.quantityShippedAmazon
      perSku.set(i.productId, sum)
    }
    for (const [productId, i] of perSku) {
      const row = rowOf(productId, productId, i.sku)
      const short = Math.max(0, i.sent - i.received)
      row.sent += i.sent
      row.received += i.received
      row.expected = row.expected === null || i.expected === null ? null : row.expected + i.expected
      if (closed) row.missing += short; else row.counting += short
      row.more += Math.max(0, i.received - i.sent)
      const claim = claims.get(s.id)
      if (i.sent !== i.received) row.shipments.push({
        id: s.id, planId: s.planRowId, number: s.shipmentId, centre: s.destinationFC, sent: i.sent, expected: i.expected, received: i.received, closed,
        claim: claim ? { status: claim, words: FBA_CLAIM_STATUS_WORDS[claim] } : null,
      })
    }
  }
  const skus = rows.size
  for (const b of book) {
    const row = rowOf(b.productId ?? `sku:${b.sku}`, b.productId, b.sku)
    row.book ??= { lost: 0, found: 0, damaged: 0, disposed: 0, noReason: 0 }
    row.book.lost -= Math.min(0, b._sum.lost ?? 0)
    row.book.found += Math.max(0, b._sum.found ?? 0)
    // A damaged piece leaves "sellable" and comes in under its damage: it is counted once, where it left.
    if (b.disposition === 'SELLABLE') row.book.damaged -= Math.min(0, b._sum.damaged ?? 0)
    row.book.disposed -= Math.min(0, b._sum.disposed ?? 0)
    row.book.noReason += b._sum.unknownEvents ?? 0
  }
  for (const row of rows.values()) if (row.book && !bookDiffers(row.book)) row.book = null
  return {
    rows: [...rows.values()].filter((r) => COMPARE_STATES.some((s) => is(r, s))).sort((a, b) => b.missing - a.missing || gone(b.book) - gone(a.book) || b.counting - a.counting || a.sku.localeCompare(b.sku)),
    sends: { days: COMPARE_DAYS, skus, shipments: read.length, notRead: left.length - read.length },
    span: { from: span._min.month ? `${span._min.month}-01` : null, to: span._max.throughDay?.toISOString().slice(0, 10) ?? null },
  }
}

const gone = (b: CompareBook | null) => (b ? Math.max(0, b.lost - b.found) : 0)
/** Lost and not found again, or moved without a reason. Damaged and disposed pieces have one: they are shown, they are no difference. */
export const bookDiffers = (b: CompareBook): boolean => gone(b) > 0 || b.noReason !== 0
const is = (r: CompareRow, s: CompareState) => (s === 'book' ? r.book !== null : r[s] > 0)

export async function readCompare(query: CompareQuery, now = new Date()): Promise<CompareAnswer> {
  const [{ rows, sends, span }, { summary: _summary, ...book }] = await Promise.all([differences(now), readFbaReportState(AMAZON_LEDGER_JOB, AMAZON_LEDGER_FLAG, now)])
  const faces = await readProductFaces(rows.map((r) => r.productId))
  for (const r of rows) {
    const face = r.productId ? faces.get(r.productId) : undefined
    if (face) Object.assign(r, { sku: face.sku, name: face.name, variant: face.variant, imageUrl: face.imageUrl })
  }
  const q = query.q.toLowerCase()
  const found = q ? rows.filter((r) => [r.sku, r.name, ...r.shipments.map((s) => s.number)].some((v) => v?.toLowerCase().includes(q))) : rows
  const wanted = query.state ? found.filter((r) => is(r, query.state!)) : found
  const page = Math.min(query.page, Math.max(1, Math.ceil(wanted.length / query.pageSize)))
  return {
    sends, book: { ...book, ...span },
    counts: Object.fromEntries(COMPARE_STATES.map((s) => [s, found.filter((r) => is(r, s)).length])) as Record<CompareState, number>,
    rows: wanted.slice((page - 1) * query.pageSize, page * query.pageSize), total: wanted.length, page, pageSize: query.pageSize,
  }
}
