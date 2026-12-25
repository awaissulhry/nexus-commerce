/**
 * What the Returns pages read. ONE set of filters for the list, the numbers above it and the export: a number and the
 * list it opens can never disagree (`returnsWhere`). A return of an order Amazon ships is Amazon's: it is in the list,
 * never in a queue, an "open" number or the age bar.
 *
 * Every return carries, beside its old `status`: `goods` and `money` (return-facts.ts), `due` (return-clock.ts),
 * `moneyPage` (where a person pays or checks the refund) and `labelIsTest`.
 */
import type { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { moneyPageOfReturn } from '../refunds/issue-refund.service.js'
import { refundableOn } from '../refunds/refundable.js'
import { getRefundChannelAdapterStatus } from '../refunds/refund-publisher.service.js'
import { listDueReturns, summarizeRefundDeadlines } from '../return-policies/deadline-tracker.service.js'
import { checkReturnWindow, refundDeadlineOf, returnPolicyReader } from '../return-policies/resolver.service.js'
import { userNames } from '../supply/inbound-user-names.js'
import { REAL_RETURN } from './rest-of-refund.js'
import { GOODS, goodsOf, goodsWhere, labelIsTest, MONEY, MONEY_JOB, moneyOf, moneyWhere, notForStock, type Goods, type Money } from './return-facts.js'

export interface ReturnsQuery {
  status?: string
  channel?: string
  fbaOnly?: string
  refundStatus?: string
  /** One of QUEUES. It decides over `status`. */
  queue?: string
  goods?: string
  money?: string
  q?: string
  sortBy?: string
  sortDir?: string
  page?: string | number
  pageSize?: string | number
}

export const highValueCents = () => Math.max(0, Number(process.env.NEXUS_RETURNS_HIGH_VALUE_CENTS) || 15000)

const OURS: Prisma.ReturnWhereInput = { isFbaReturn: false }

/** The queues, each one filter. `refund-late` and `refund-soon` come from the deadline list (returnsWhere). */
const QUEUES: Record<string, () => Prisma.ReturnWhereInput> = {
  'awaiting-approval': () => goodsWhere('requested'),
  'awaiting-arrival': () => goodsWhere('approved', 'on_the_way'),
  'awaiting-inspection': () => goodsWhere('arrived'),
  inspecting: () => goodsWhere('graded'),
  /** The goods are judged, the buyer has no money yet. */
  'to-refund': () => ({ AND: [moneyWhere('open'), goodsWhere('graded', 'in_stock', 'written_off')] }),
  /** To be paid in Seller Central, on Etsy, … */
  'pay-on-channel': () => moneyWhere('to_be_paid'),
  'refund-unknown': () => moneyWhere('unknown'),
  'refund-failed': () => moneyWhere('failed'),
  'high-value': () => ({ AND: [moneyWhere(...MONEY_JOB), { refundCents: { gte: highValueCents() } }] }),
}
export const QUEUE_NAMES = [...Object.keys(QUEUES), 'refund-late', 'refund-soon'] as const

const like = (search: string) => ({ contains: search, mode: 'insensitive' as const })

/** The filter of a query, for the list, the numbers and the export alike. */
export async function returnsWhere(q: ReturnsQuery): Promise<Prisma.ReturnWhereInput> {
  const all: Prisma.ReturnWhereInput[] = []
  const queue = typeof q.queue === 'string' ? q.queue : ''
  if (QUEUES[queue]) all.push(OURS, QUEUES[queue]())
  else if (queue === 'refund-late' || queue === 'refund-soon') {
    const state = queue === 'refund-late' ? 'late' : 'soon'
    all.push({ id: { in: (await listDueReturns()).filter((row) => row.due.state === state).map((row) => row.id) } })
  } else if (q.status && q.status !== 'ALL') all.push({ status: q.status as never })
  if (q.channel) all.push({ channel: q.channel })
  if (q.fbaOnly === 'true') all.push({ isFbaReturn: true })
  if (q.fbaOnly === 'false') all.push(OURS)
  if (q.refundStatus) all.push({ refundStatus: q.refundStatus })
  if ((GOODS as readonly string[]).includes(q.goods ?? '')) all.push(goodsWhere(q.goods as Goods))
  if ((MONEY as readonly string[]).includes(q.money ?? '')) all.push(moneyWhere(q.money as Money))
  all.push(REAL_RETURN)
  const search = typeof q.q === 'string' ? q.q.trim() : ''
  if (search) {
    all.push({
      OR: [
        { rmaNumber: like(search) }, { reason: like(search) }, { notes: like(search) }, { buyerComment: like(search) },
        { returnTrackingNumber: like(search) }, { channelReturnId: like(search) },
        { order: { channelOrderId: like(search) } }, { order: { customerName: like(search) } },
        { items: { some: { sku: like(search) } } },
      ],
    })
  }
  return all.length ? { AND: all } : {}
}

const ORDER_PAGE = { select: { channelOrderId: true, marketplace: true } } as const
type Factual = Parameters<typeof refundDeadlineOf>[0] & { returnLabelIsTest: boolean; returnTrackingNumber: string | null; order?: { channelOrderId: string | null; marketplace: string | null } | null }

/** The facts every answer carries beside the row's own columns. */
function factsOf(row: Factual, policyOf: Awaited<ReturnType<typeof returnPolicyReader>>) {
  const money = moneyOf(row)
  return {
    goods: goodsOf(row),
    money,
    due: refundDeadlineOf(row, policyOf({ channel: row.channel, marketplace: row.marketplace })).due,
    moneyPage: money === 'to_be_paid' || money === 'unknown' || money === 'failed' ? moneyPageOfReturn(row) : null,
    labelIsTest: labelIsTest(row),
  }
}

const SORTS = new Set(['createdAt', 'rmaNumber', 'channel', 'status', 'refundCents', 'receivedAt', 'inspectedAt', 'refundedAt'])

/** GET /fulfillment/returns */
export async function listReturns(q: ReturnsQuery) {
  const where = await returnsWhere(q)
  const sortBy = SORTS.has(q.sortBy ?? '') ? q.sortBy! : 'createdAt'
  const sortDir: 'asc' | 'desc' = q.sortDir === 'asc' ? 'asc' : 'desc'
  const pageSize = Math.min(200, Math.max(1, Number(q.pageSize) || 50))
  const page = Math.max(1, Number(q.page) || 1)
  const [rows, total, policyOf] = await Promise.all([
    prisma.return.findMany({
      where,
      include: {
        items: true,
        order: ORDER_PAGE,
        swaps: { select: { state: true } },
        refunds: { orderBy: { channelPostedAt: 'desc' }, select: { id: true, channelStatus: true, creditNote: { select: { creditNoteNumber: true, sdiStatus: true } } } },
      },
      orderBy: { [sortBy]: sortDir },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.return.count({ where }),
    returnPolicyReader(),
  ])
  const items = rows.map(({ order, refunds, swaps, ...row }) => ({
    ...row,
    ...factsOf({ ...row, refunds, swaps, order }, policyOf),
    orderNumber: order?.channelOrderId ?? null,
    // UI.1 — the latest paid refund with its credit note number, for the "NC-NNNNN/YYYY" badge.
    refunds: refunds.filter((r) => r.channelStatus === 'POSTED').slice(0, 1).map(({ id, creditNote }) => ({ id, creditNote })),
  }))
  return { items, total, page, pageSize, sortBy, sortDir }
}

const ORDER_DETAIL = {
  select: {
    id: true, channel: true, marketplace: true, channelOrderId: true, customerName: true, customerEmail: true, shippingAddress: true, createdAt: true,
    deliveredAt: true, purchaseDate: true,
    shipments: { select: { id: true, status: true, trackingNumber: true, trackingUrl: true, carrierCode: true, shippedAt: true, deliveredAt: true }, orderBy: { createdAt: 'desc' }, take: 1 },
  },
} satisfies { select: Prisma.OrderSelect }

const loadDetail = (id: string) => prisma.return.findUnique({ where: { id }, include: { items: true, order: ORDER_DETAIL, refunds: { select: { channelStatus: true } }, swaps: { select: { state: true } } } })
type Detail = NonNullable<Awaited<ReturnType<typeof loadDetail>>>

/** The return as both detail answers send it: its columns, the order without the two dates only the policy reads, the facts. */
function detailOf(ret: Detail, policyOf: Awaited<ReturnType<typeof returnPolicyReader>>) {
  const { order, refunds: _refunds, swaps: _swaps, ...rest } = ret
  const slim = order ? (({ deliveredAt: _d, purchaseDate: _p, ...o }) => o)(order) : null
  return {
    ...rest,
    order: slim,
    ...factsOf(ret, policyOf),
    // Why an item would not go into normal stock now ("not graded", "grade Damaged", "place Quarantine"); null = it would.
    items: rest.items.map((item) => ({ ...item, notForStock: notForStock(item) })),
  }
}

/** GET /fulfillment/returns/:id */
export async function readReturn(id: string) {
  const ret = await loadDetail(id)
  return ret ? detailOf(ret, await returnPolicyReader()) : null
}

const AUDIT_SELECT = { id: true, userId: true, action: true, before: true, after: true, metadata: true, createdAt: true } as const

/** The last 50 steps, each with the name of the person who did it. */
export async function returnActivity(id: string) {
  const rows = await prisma.auditLog.findMany({ where: { entityType: 'Return', entityId: id }, orderBy: { createdAt: 'desc' }, take: 50, select: AUDIT_SELECT })
  const names = await userNames(rows.map((row) => row.userId))
  return rows.map((row) => ({ ...row, userName: (row.userId && names.get(row.userId)) || null }))
}

/** The refunds of a return with their tries, their credit note, and who asked for and who confirmed each. */
export async function returnRefunds(id: string) {
  const rows = await prisma.refund.findMany({ where: { returnId: id }, include: { attempts: { orderBy: { attemptedAt: 'desc' } }, creditNote: true }, orderBy: { createdAt: 'desc' } })
  const names = await userNames(rows.flatMap((row) => [row.actor, row.confirmedBy]))
  const nameOf = (userId: string | null) => (userId && names.get(userId)) || null
  return rows.map((row) => ({ ...row, actorName: nameOf(row.actor), confirmedByName: nameOf(row.confirmedBy) }))
}

/** The policy view of one return: was it asked for in time (counted to the day of the request), and what is due. */
async function policyView(ret: Detail, policyOf: Awaited<ReturnType<typeof returnPolicyReader>>) {
  const resolved = policyOf({ channel: ret.channel, marketplace: ret.marketplace })
  const { policy: _policy, ...deadline } = refundDeadlineOf(ret, resolved)
  const window = await checkReturnWindow({
    channel: ret.channel, marketplace: ret.marketplace, deliveredAt: ret.order?.deliveredAt ?? ret.order?.purchaseDate ?? null, requestedAt: ret.requestedAt ?? ret.createdAt,
  })
  return { window, deadline, resolved }
}

/** GET /fulfillment/returns/:id/policy */
export async function readReturnPolicy(id: string) {
  const ret = await loadDetail(id)
  return ret ? policyView(ret, await returnPolicyReader()) : null
}

/** GET /fulfillment/returns/:id/full — everything the return's window shows, in one read. */
export async function readReturnFull(id: string) {
  const ret = await loadDetail(id)
  if (!ret) return null
  const policyOf = await returnPolicyReader()
  const [audit, refunds, policy, refundable] = await Promise.all([returnActivity(id), returnRefunds(id), policyView(ret, policyOf), ret.orderId ? refundableOn(ret.orderId) : null])
  const { orderId: _orderId, ...left } = refundable ?? { orderId: null }
  return {
    return: detailOf(ret, policyOf),
    audit: { items: audit },
    refunds: { items: refunds },
    policy,
    // What the order paid, what went back (Nexus or the channel), what is left. Null: the return has no order.
    refundable: refundable ? left : null,
  }
}

/** GET /fulfillment/returns/command-center — the numbers, each by the filter of the queue it opens. */
export async function returnsCommandCenter(q: Pick<ReturnsQuery, 'channel' | 'q'> = {}) {
  const base = await returnsWhere({ channel: q.channel, q: q.q })
  const count = (...where: Prisma.ReturnWhereInput[]) => prisma.return.count({ where: { AND: [base, OURS, ...where] } })
  const filtered = !!(q.channel || q.q?.trim())
  const dueRows = await listDueReturns()
  const inBase = filtered ? new Set((await prisma.return.findMany({ where: { AND: [base, { id: { in: dueRows.map((row) => row.id) } }] }, select: { id: true } })).map((row) => row.id)) : null
  const due = inBase ? dueRows.filter((row) => inBase.has(row.id)) : dueRows
  const lateIds = due.filter((row) => row.due.state === 'late').map((row) => row.id)
  const action: Prisma.ReturnWhereInput = {
    OR: [...['awaiting-approval', 'awaiting-inspection', 'inspecting', 'to-refund', 'pay-on-channel', 'refund-unknown', 'refund-failed'].map((name) => QUEUES[name]()), { id: { in: lateIds } }],
  }
  const open: Prisma.ReturnWhereInput = { OR: [moneyWhere(...MONEY_JOB), goodsWhere('requested', 'approved', 'on_the_way', 'arrived', 'graded')] }
  const names = Object.keys(QUEUES)
  const [counts, needAction, openRows, deadlineSummary] = await Promise.all([
    Promise.all(names.map((name) => count(QUEUES[name]()))),
    count(action),
    prisma.return.findMany({ where: { AND: [base, OURS, open] }, select: { updatedAt: true } }),
    summarizeRefundDeadlines(due),
  ])
  const n = Object.fromEntries(names.map((name, i) => [name, counts[i]]))

  // Aging by the days since the last change: the longer a return sits untouched the worse for its buyer.
  const aging = { fresh: 0, day2: 0, day5: 0, stale: 0, staleMaxDays: 0 }
  for (const row of openRows) {
    const age = Math.floor((Date.now() - row.updatedAt.getTime()) / 86_400_000)
    if (age < 2) aging.fresh++
    else if (age < 5) aging.day2++
    else if (age < 10) aging.day5++
    else { aging.stale++; if (age > aging.staleMaxDays) aging.staleMaxDays = age }
  }
  return {
    queues: {
      awaitingApproval: n['awaiting-approval'],
      awaitingArrival: n['awaiting-arrival'],
      awaitingInspection: n['awaiting-inspection'],
      inspecting: n.inspecting,
      toRefund: n['to-refund'],
      payOnChannel: n['pay-on-channel'],
      refundUnknown: n['refund-unknown'],
      refundFailed: n['refund-failed'],
      highValue: n['high-value'],
      refundApproaching: deadlineSummary.approaching,
      refundOverdue: deadlineSummary.overdue,
      /** Returns that need a person now, each counted once. */
      needAction,
      total: openRows.length,
    },
    aging,
    deadlineSummary,
    channelStatus: getRefundChannelAdapterStatus(),
    highValueThresholdCents: highValueCents(),
    generatedAt: new Date().toISOString(),
  }
}

const cell = (v: unknown): string => {
  const s = v == null ? '' : String(v)
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

/** GET /fulfillment/returns/export.csv — the rows of the list with the same filters, at most 10,000. */
export async function exportReturnsCsv(q: ReturnsQuery): Promise<string> {
  const [rows, policyOf] = await Promise.all([
    prisma.return.findMany({
      where: await returnsWhere(q),
      include: { items: true, refunds: { select: { channelStatus: true } }, swaps: { select: { state: true } }, order: { select: { channelOrderId: true, marketplace: true, customerName: true, customerEmail: true } } },
      orderBy: { createdAt: 'desc' },
      take: 10_000,
    }),
    returnPolicyReader(),
  ])
  const columns: Array<[string, (r: (typeof rows)[number]) => unknown]> = [
    ['RMA', (r) => r.rmaNumber], ['Order ID', (r) => r.orderId], ['Channel Order ID', (r) => r.order?.channelOrderId], ['Channel', (r) => r.channel], ['Marketplace', (r) => r.marketplace],
    ['Status', (r) => r.status], ['Refund Status', (r) => r.refundStatus], ['Refund Amount', (r) => (r.refundCents != null ? (r.refundCents / 100).toFixed(2) : '')], ['Currency', (r) => r.currencyCode], ['FBA', (r) => r.isFbaReturn],
    ['Customer Name', (r) => r.order?.customerName], ['Customer Email', (r) => r.order?.customerEmail],
    ['Reason', (r) => r.reason], ['Items SKUs', (r) => r.items.map((i) => `${i.sku}×${i.quantity}`).join(' | ')], ['Item Count', (r) => r.items.reduce((sum, i) => sum + i.quantity, 0)],
    ['Tracking Number', (r) => r.returnTrackingNumber], ['Carrier', (r) => r.returnLabelCarrier],
    ['Created At', (r) => r.createdAt.toISOString()], ['Received At', (r) => r.receivedAt?.toISOString()], ['Inspected At', (r) => r.inspectedAt?.toISOString()], ['Refunded At', (r) => r.refundedAt?.toISOString()], ['Restocked At', (r) => r.restockedAt?.toISOString()],
    ['Notes', (r) => r.notes],
    ['Goods', (r) => goodsOf(r)], ['Money', (r) => moneyOf(r)], ['Due', (r) => factsOf(r, policyOf).due?.at], ['Buyer Comment', (r) => r.buyerComment],
  ]
  return [columns.map(([name]) => name).join(','), ...rows.map((r) => columns.map(([, of]) => cell(of(r))).join(','))].join('\n') + '\n'
}
