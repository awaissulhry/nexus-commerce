/**
 * R4.2 — eBay returns → Nexus returns. Repaired on 24 December 2026: nothing came in before (wrong sign-in word, and
 * eBay's answer holds no SKU, which the reader wanted), only the first 100 open ones were asked for, a return was read
 * once and never again, and a closed return counted as refunded also when the buyer had given up.
 *
 *   - Every return of the last 90 days, all pages (client.ts). A known, still open return that is older is asked for
 *     by its number.
 *   - The order is found by eBay's order number, else by the sold line (eBay's transaction number is our order line's
 *     `externalLineItemId`). The product comes from that order line.
 *   - A known return is updated: its state moves forward only (a person's later step stays), eBay's date for our answer
 *     is kept, and a refund eBay shows closes the refund job here (`recordChannelRefund`), so it counts for the cap.
 *   - Refunded = eBay shows a refund. A return closed without one is ended here as REJECTED ("no money, no goods"),
 *     with eBay's own word in `channelState`.
 *
 * Only reads: nothing changes at eBay. Idempotent by (channel EBAY, channelReturnId).
 */

import prisma from '../../db.js'
import { logger } from '../../utils/logger.js'
import { isOwnConnection, listActiveConnections } from '../connection-resolver.service.js'
import { matchInboundSku } from '../listings/channel-sku-inbound.js'
import { lineBySku } from '../orders/change-size/changes.js'
import { recordChannelRefund } from '../refunds/settle-refund.service.js'
import { generateRmaNumber } from '../returns/return-actions.service.js'
import { handMadeReturn, joinHandMade } from '../returns/join-hand-made.js'
import { MONEY_JOB, moneyWhere } from '../returns/return-facts.js'
import { centsOf, EBAY_PAGE, EBAY_WINDOW_DAYS, getEbayReturn, searchEbayReturns, stampOf, textOf, type EbayReturnPayload } from './client.js'

export type { EbayReturnPayload } from './client.js'

export type IngestOutcome = 'created' | 'updated' | 'duplicate' | 'no_lines'

export interface IngestResult {
  outcome: IngestOutcome
  returnId?: string
  channelReturnId?: string
}

/** Our word for eBay's state. Steps of the goods only: whether money went is read from the refund itself. */
export function mapEbayState(state: string | undefined, status?: string): 'REQUESTED' | 'AUTHORIZED' | 'IN_TRANSIT' | 'RECEIVED' | 'REJECTED' | 'CLOSED' {
  const s = `${state ?? ''} ${status ?? ''}`.toUpperCase()
  if (/CLOSED/.test(s)) return 'CLOSED'
  if (/DECLINED|DENIED|REJECTED/.test(s)) return 'REJECTED'
  // Not REPLACEMENT_DELIVERED / _SHIPPED: that parcel goes to the buyer.
  if (/(?:^| )(?:ITEM_)?(?:DELIVERED|RECEIVED)/.test(s)) return 'RECEIVED'
  if (/(?:^| )(?:ITEM_)?(?:SHIPPED|IN_TRANSIT)/.test(s)) return 'IN_TRANSIT'
  if (/READY_TO_SHIP|READY_FOR_SHIPPING|AUTHORIZED|ACCEPTED|APPROVED|WAITING_FOR_RETURN|LABEL/.test(s)) return 'AUTHORIZED'
  return 'REQUESTED'
}

/** The refund eBay shows for this return, or null. eBay names an actual amount only once a refund was made. */
function refundOf(raw: EbayReturnPayload): { amountCents: number | null; currency: string | null } | null {
  const actual = raw.sellerTotalRefund?.actualRefundAmount ?? raw.buyerTotalRefund?.actualRefundAmount
  const amountCents = centsOf(actual)
  if (amountCents) return { amountCents, currency: actual?.currency ?? null }
  const words = `${raw.state ?? ''} ${raw.status ?? ''}`.toUpperCase()
  return /REFUND_SENT|REFUND_ISSUED|REFUNDED/.test(words) ? { amountCents: null, currency: null } : null
}

type OrderHit = { id: string; channelConnectionId: string | null; marketplace: string | null; currencyCode: string | null; items: Array<{ id: string; sku: string; orderedSku: string | null; productId: string | null; quantity: number; externalLineItemId: string | null; ebayMetadata: unknown }> }
const ORDER = { id: true, channelConnectionId: true, marketplace: true, currencyCode: true, items: { select: { id: true, sku: true, orderedSku: true, productId: true, quantity: true, externalLineItemId: true, ebayMetadata: true } } } as const

async function orderOf(raw: EbayReturnPayload): Promise<OrderHit | null> {
  const item = raw.creationInfo?.item ?? raw.returnLineItems?.[0]
  const number = raw.orderId?.toString().trim()
  if (number) {
    const order = await prisma.order.findFirst({ where: { channel: 'EBAY', channelOrderId: number }, select: ORDER })
    if (order) return order
  }
  const transaction = item?.transactionId?.toString().trim()
  if (!transaction) return null
  // eBay's older order numbers are "item-transaction"; a line sold today carries the transaction number itself.
  return prisma.order.findFirst({
    where: { channel: 'EBAY', OR: [{ items: { some: { externalLineItemId: transaction } } }, { channelOrderId: transaction }, ...(item?.itemId ? [{ channelOrderId: `${item.itemId}-${transaction}` }] : [])] },
    select: ORDER,
  })
}

const listingOf = (line: OrderHit['items'][number]) => String((line.ebayMetadata as { legacyItemId?: unknown } | null)?.legacyItemId ?? '')

interface Line { sku: string; quantity: number; productId: string | null; orderItemId: string | null }

/** The returned lines, each tied to its order line and product as far as eBay lets us know. */
async function linesOf(raw: EbayReturnPayload, order: OrderHit | null, connectionId: string | null): Promise<{ lines: Line[]; unlinked: Array<{ sku: string; reason: string }> }> {
  const given = raw.returnLineItems?.length ? raw.returnLineItems : raw.creationInfo?.item ? [raw.creationInfo.item] : []
  const lines: Line[] = []
  const unlinked: Array<{ sku: string; reason: string }> = []
  for (const li of given) {
    const named = li.sku?.trim()
    const quantity = Math.max(1, Math.trunc(Number(li.returnQuantity ?? li.quantity ?? 1)) || 1)
    const line = order?.items.find((l) => !!li.transactionId && l.externalLineItemId === String(li.transactionId))
      ?? lineBySku(order?.items ?? [], named, 'CHANNEL')
      ?? order?.items.find((l) => !!li.itemId && listingOf(l) === String(li.itemId))
      ?? (order?.items.length === 1 ? order.items[0] : undefined)
    const sku = named ?? line?.sku ?? (li.itemId ? `EBAY-ITEM-${li.itemId}` : null)
    if (!sku) continue
    // eBay names the size that was ordered; when we sent another one, that one comes back (orders/change-size/).
    if (line?.productId && line.orderedSku) { lines.push({ sku: line.sku, quantity, productId: line.productId, orderItemId: line.id }); continue }
    if (line?.productId && !named) { lines.push({ sku, quantity, productId: line.productId, orderItemId: line.id }); continue }
    // S6 — the SKU through the one inbound match, on the eBay account the return came from (else its order's):
    // a listing's own SKU, also one renamed in Nexus that eBay still holds; then the master SKU. Several products:
    // not linked, with the reason.
    const match = await matchInboundSku(prisma, { channel: 'EBAY', channelConnectionId: connectionId ?? order?.channelConnectionId, sku })
    const productId = match.productId ?? (match.problem ? null : line?.productId ?? null)
    if (!productId) unlinked.push({ sku, reason: match.problem?.sentence ?? (order ? 'No product in Nexus has this SKU.' : 'Nexus does not have the order of this return.') })
    lines.push({ sku, quantity, productId, orderItemId: line?.id ?? null })
  }
  return { lines, unlinked }
}

/** Goods steps of a return from eBay's side; a person's later steps are ahead of all of them. */
const STEP: Record<string, number> = { REQUESTED: 0, AUTHORIZED: 1, IN_TRANSIT: 2, RECEIVED: 3 }
const STEP_TIME = { AUTHORIZED: 'authorizedAt', IN_TRANSIT: 'inTransitAt', RECEIVED: 'receivedAt' } as const

/**
 * One eBay return: written the first time, brought up to date every time after.
 */
export async function ingestEbayReturn(raw: EbayReturnPayload, opts: { connectionId?: string | null } = {}): Promise<IngestResult> {
  const channelReturnId = raw.returnId?.toString().trim()
  if (!channelReturnId) return { outcome: 'no_lines' }

  const known = await prisma.return.findFirst({ where: { channel: 'EBAY', channelReturnId }, include: { items: { select: { id: true, sku: true, productId: true, orderItemId: true } } } })
  const order = await orderOf(raw)
  const state = mapEbayState(raw.state, raw.status)
  const refund = refundOf(raw)
  const changedAt = stampOf(raw.lastModifiedDate) ?? new Date()
  const estimate = raw.sellerTotalRefund?.estimatedRefundAmount ?? raw.creationInfo?.item?.amount ?? raw.returnLineItems?.[0]?.amount
  const word = [...new Set([raw.state, raw.status].filter((w): w is string => !!w))].join(' / ') || null
  const facts = {
    channelState: word,
    channelRespondBy: stampOf(raw.sellerResponseDue?.respondByDate),
    ...(raw.sellerResponseDue?.activityDue ? { channelData: { activityDue: raw.sellerResponseDue.activityDue } } : {}),
  }

  if (known) {
    const changed = await updateKnown(known, { state, refund, changedAt, facts, order })
    return { outcome: changed ? 'updated' : 'duplicate', returnId: known.id, channelReturnId }
  }

  // Closed before Nexus ever saw it, and no money went: nothing to do here, and nothing to show as refunded.
  if (state === 'CLOSED' && !refund) return { outcome: 'duplicate', channelReturnId }

  const { lines, unlinked } = await linesOf(raw, order, opts.connectionId ?? null)
  if (!lines.length) return { outcome: 'no_lines' }
  for (const line of unlinked) logger.warn('ebay-returns: return line not linked to a product', { channelReturnId, ...line })

  const step = state === 'CLOSED' ? 'AUTHORIZED' : state
  const requestedAt = stampOf(raw.creationInfo?.creationDate)
  const reason = raw.creationInfo?.reason ? raw.creationInfo.reason.replace(/_/g, ' ').toLowerCase() : 'eBay return request'
  const buyerComment = textOf(raw.creationInfo?.comments)
  // A person made it by hand already: it is this one.
  const byHand = await handMadeReturn({ channel: 'EBAY', orderId: order?.id ?? null, pieces: lines })
  if (byHand) {
    const joined = await joinHandMade(byHand, channelReturnId, { reason, ...(buyerComment ? { buyerComment } : {}), ...(requestedAt ? { requestedAt } : {}), ...facts }, { source: 'ebay-returns-poll', channel: 'EBAY', asks: state === 'REQUESTED' })
    if (joined && refund) await recordChannelRefund(byHand.id, { how: 'EBAY_RETURN', at: changedAt, amountCents: refund.amountCents, currencyCode: refund.currency, detail: { ebayReturnId: channelReturnId, ebayState: word } })
    return { outcome: joined ? 'updated' : 'duplicate', returnId: byHand.id, channelReturnId }
  }
  const ret = await prisma.return.create({
    data: {
      orderId: order?.id ?? null,
      channel: 'EBAY',
      marketplace: order?.marketplace ?? null,
      channelReturnId,
      rmaNumber: generateRmaNumber(),
      status: step,
      reason,
      // The buyer's words, apart from our own notes.
      buyerComment,
      refundCents: refund?.amountCents ?? centsOf(estimate),
      currencyCode: refund?.currency ?? estimate?.currency ?? order?.currencyCode ?? 'EUR',
      ...(requestedAt ? { createdAt: requestedAt, requestedAt } : {}),
      ...(step in STEP_TIME ? { [STEP_TIME[step as keyof typeof STEP_TIME]]: changedAt } : {}),
      ...(step === 'RECEIVED' ? { arrivalFrom: 'CHANNEL' } : {}),
      ...facts,
      items: { create: lines },
    },
    select: { id: true },
  })
  if (refund) await recordChannelRefund(ret.id, { how: 'EBAY_RETURN', at: changedAt, amountCents: refund.amountCents, currencyCode: refund.currency, channelRefundId: null, detail: { ebayReturnId: channelReturnId, ebayState: word } })

  await note(ret.id, 'create', { source: 'ebay-returns-poll', ebayReturnId: channelReturnId, ebayState: word, mappedStatus: step, itemCount: lines.length, mirroredOrder: !!order, ...(unlinked.length ? { unlinked } : {}) })
  return { outcome: 'created', returnId: ret.id, channelReturnId }
}

type Known = NonNullable<Awaited<ReturnType<typeof readKnown>>>
const readKnown = (id: string) => prisma.return.findFirst({ where: { id }, include: { items: { select: { id: true, sku: true, productId: true, orderItemId: true } } } })

/** Bring a return Nexus knows up to date. Writes only what changed; true when something did. */
async function updateKnown(known: Known, news: { state: ReturnType<typeof mapEbayState>; refund: ReturnType<typeof refundOf>; changedAt: Date; facts: { channelState: string | null; channelRespondBy: Date | null; channelData?: object }; order: OrderHit | null }): Promise<boolean> {
  const { state, refund, changedAt, facts, order } = news
  const data: Record<string, unknown> = {}
  if (facts.channelState && facts.channelState !== known.channelState) data.channelState = facts.channelState
  if ((facts.channelRespondBy?.getTime() ?? null) !== (known.channelRespondBy?.getTime() ?? null)) data.channelRespondBy = facts.channelRespondBy
  if (facts.channelData && JSON.stringify(facts.channelData) !== JSON.stringify(known.channelData)) data.channelData = facts.channelData
  if (order && !known.orderId) {
    Object.assign(data, { orderId: order.id, marketplace: known.marketplace ?? order.marketplace })
    for (const item of known.items.filter((i) => !i.productId)) {
      const line = lineBySku(order.items, item.sku, 'CHANNEL') ?? (order.items.length === 1 ? order.items[0] : undefined)
      if (line) await prisma.returnItem.update({ where: { id: item.id }, data: { sku: line.sku, orderItemId: line.id, productId: line.productId } })
    }
  }
  const mine = STEP[known.status]
  const theirs = STEP[state]
  if (theirs !== undefined && mine !== undefined && theirs > mine) {
    data.status = state
    const time = STEP_TIME[state as keyof typeof STEP_TIME]
    if (time && !known[time]) data[time] = changedAt
    // eBay says it is with us; nobody here saw it yet.
    if (time === 'receivedAt' && !known.receivedAt && !known.inspectedAt) data.arrivalFrom = 'CHANNEL'
  }
  if (state === 'REJECTED' && known.status === 'REQUESTED') data.status = 'REJECTED'
  // Closed at eBay without a refund: the buyer gave up, or eBay ended it. Goods that are here stay a job of ours.
  if (state === 'CLOSED' && !refund && mine !== undefined && !known.receivedAt && known.status !== 'RECEIVED') data.status = 'REJECTED'
  // eBay's estimate was never paid: it must not stand as refunded money in the reports.
  if (data.status === 'REJECTED' && known.refundStatus === 'PENDING') data.refundCents = null

  const changed = Object.keys(data).length > 0
  if (changed) {
    // Only when nobody moved it since it was read: the next read tries again.
    await prisma.return.updateMany({ where: { id: known.id, version: known.version }, data: { ...data, version: { increment: 1 } } })
    if (data.status) await note(known.id, 'channel-update', { source: 'ebay-returns-poll', from: known.status, to: data.status, ebayState: facts.channelState })
  }
  if (!refund) return changed
  const marked = await recordChannelRefund(known.id, { how: 'EBAY_RETURN', at: changedAt, amountCents: refund.amountCents, currencyCode: refund.currency, detail: { ebayReturnId: known.channelReturnId, ebayState: facts.channelState } })
  return changed || marked.result === 'confirmed' || marked.result === 'recorded'
}

async function note(returnId: string, action: string, metadata: Record<string, unknown>) {
  // Audit attribution — operators reading the timeline see the poller, not a phantom local create.
  try {
    await prisma.auditLog.create({ data: { userId: null, ip: null, entityType: 'Return', entityId: returnId, action, metadata: metadata as any } })
  } catch (err) {
    logger.warn('ebay-returns-poll: audit write failed (non-fatal)', { err })
  }
}

/** So many older open returns are asked for one by one in a run (every 5 minutes; eBay allows 5,000 calls a day). */
const OLDER_PER_RUN = 5

/**
 * Live polling path. Walks active OAuth-managed eBay connections, reads every page and ingests each return. A failure
 * is counted and the next account is read: one bad token shouldn't poison the whole sweep.
 *
 * `read` is for tests; default: client.ts through the gateway.
 */
export async function pollEbayReturns(opts?: {
  read?: { search: typeof searchEbayReturns; get: typeof getEbayReturn }
  pageSize?: number
}): Promise<{
  connectionsScanned: number
  read: number
  created: number
  updated: number
  duplicate: number
  failed: number
  noLines: number
}> {
  const read = opts?.read ?? { search: searchEbayReturns, get: getEbayReturn }
  const limit = Math.min(EBAY_PAGE, Math.max(1, opts?.pageSize ?? EBAY_PAGE))
  const from = new Date(Date.now() - EBAY_WINDOW_DAYS * 86_400_000)

  // MAP.3 — this one already meant EVERY account, and was right to; it goes
  // through the resolver so one definition of "active" serves every caller.
  // Its own accounts only: one that another business lends to this one is read by its owner, or its buyers' returns
  // would stand here too.
  const connections = (await listActiveConnections('EBAY'))
    .filter((c) => c.managedBy === 'oauth' && isOwnConnection(c))
    .map((c) => ({ id: c.id, ebaySignInName: c.ebaySignInName }))

  const counters = { connectionsScanned: 0, read: 0, created: 0, updated: 0, duplicate: 0, failed: 0, noLines: 0 }
  const seen = new Set<string>()

  const take = async (member: EbayReturnPayload, connectionId: string) => {
    counters.read++
    if (member.returnId) seen.add(String(member.returnId))
    try {
      const r = await ingestEbayReturn(member, { connectionId })
      counters[r.outcome === 'no_lines' ? 'noLines' : r.outcome]++
    } catch (err) {
      counters.failed++
      logger.warn('ebay-returns-poll: ingest failed for one return', { connectionId, channelReturnId: member.returnId ?? null, error: err instanceof Error ? err.message : String(err) })
    }
  }
  const failed = (connectionId: string, err: unknown) => {
    counters.failed++
    logger.warn('ebay-returns-poll: eBay could not be read', { connectionId, status: (err as { status?: number })?.status ?? null, error: err instanceof Error ? err.message : String(err) })
  }

  let complete = connections.length > 0
  for (const conn of connections) {
    counters.connectionsScanned++
    try {
      for (let offset = 0; ; offset += limit) {
        const page = await read.search(conn.id, { from, offset, limit })
        for (const member of page.members) await take(member, conn.id)
        const more = page.total !== null ? offset + limit < page.total : page.members.length === limit
        if (!more || !page.members.length) break
      }
    } catch (err) {
      complete = false
      failed(conn.id, err)
    }
  }

  // Returns Nexus still works on that the 90 days did not show: asked for by number. Only after a full read.
  if (complete) {
    const where = { AND: [{ channel: 'EBAY', channelReturnId: { not: null, notIn: [...seen] } }, moneyWhere(...MONEY_JOB)] }
    const count = await prisma.return.count({ where })
    // Another few each run, so all of them get their turn.
    const turn = Math.floor(Date.now() / 300_000) % Math.max(1, Math.ceil(count / OLDER_PER_RUN))
    const older = count === 0 ? [] : await prisma.return.findMany({ where, select: { channelReturnId: true, order: { select: { channelConnectionId: true } } }, orderBy: { id: 'asc' }, skip: turn * OLDER_PER_RUN, take: OLDER_PER_RUN })
    for (const row of older) {
      const connectionId = row.order?.channelConnectionId ?? (connections.length === 1 ? connections[0].id : null)
      if (!connectionId || !connections.some((c) => c.id === connectionId)) continue
      try {
        const one = await read.get(connectionId, row.channelReturnId!)
        if (one) await take(one, connectionId)
      } catch (err) {
        failed(connectionId, err)
      }
    }
  }

  logger.info('ebay-returns-poll: complete', counters)
  return counters
}
