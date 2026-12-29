/**
 * R4.3 — Amazon returns reports → Nexus returns. Two reports (their columns: report-row.ts):
 *
 *   we ship (FBM)      GET_FLAT_FILE_RETURNS_DATA_BY_RETURN_DATE — our work: requests, arrival, who pays the label,
 *                      the refunded amount, the SAFE-T claim. By the day of the REQUEST, so the last weeks are read
 *                      each time and known returns are brought up to date.
 *   Amazon ships (FBA) GET_FBA_FULFILLMENT_CUSTOMER_RETURNS_DATA — a read-only mirror: Amazon keeps the goods and pays
 *                      the buyer. "Reimbursed" there means that Amazon paid US; it never means "buyer refunded".
 *
 * Every active Amazon account, every market it sells in. The market is stored as its code ("IT"), from the order when
 * Nexus has it. A line that makes no return is counted with its reason (whyDropped), never dropped in silence.
 *
 * A "refunded amount" in the report we ship is Amazon's proof that the buyer was paid: it closes the refund job here
 * (`recordChannelRefund`). The report never says the DAY of that payment: `paidDay` is the nearest one it knows, and Amazon's
 * money record puts the true day there (settleAmazonRefundsFromRecords, right after each read). Only reads: nothing changes at Amazon.
 *
 * Idempotency: a stable `channelReturnId` per line — FBA: the license plate number, else order + SKU + day; FBM:
 * Amazon's RMA number + SKU, else order + SKU + day (the key of the lines read before 24 December 2026).
 */

import prisma from '../../db.js'
import { logger } from '../../utils/logger.js'
import { normalizeMarketplaceCode } from '../../utils/marketplace-code.js'
import { getAmazonRegion } from '../../lib/amazon-sp-client.js'
import { isOwnConnection, listActiveConnections } from '../connection-resolver.service.js'
import { fetchSpApiReport } from '../sp-api-reports.service.js'
import { matchInboundSku } from '../listings/channel-sku-inbound.js'
import { lineBySku } from '../orders/change-size/changes.js'
import { recordChannelRefund } from '../refunds/settle-refund.service.js'
import { generateRmaNumber } from '../returns/return-actions.service.js'
import { handMadeReturn, joinHandMade } from '../returns/join-hand-made.js'
import { readReportLine, whyDropped, type AmazonReturnRow, type ReportLine } from './report-row.js'

export type { AmazonReturnRow } from './report-row.js'

export type IngestOutcome = 'created' | 'updated' | 'duplicate' | 'no_lines'

export interface IngestResult {
  outcome: IngestOutcome
  returnId?: string
  channelReturnId?: string
  /** Why the line made no return (outcome no_lines). */
  why?: string
}

type Step = 'REQUESTED' | 'AUTHORIZED' | 'RECEIVED' | 'REJECTED'
const STEP: Record<string, number> = { REQUESTED: 0, AUTHORIZED: 1, IN_TRANSIT: 2, RECEIVED: 3 }

/** Where the goods are, by the report. Money is read from the refunded amount only. */
export function stepOfLine(line: ReportLine, isFba: boolean): Step {
  if (isFba) return 'RECEIVED' // the unit is back at Amazon
  if (line.deliveredAt) return 'RECEIVED'
  const s = (line.status ?? '').toUpperCase()
  if (/DECLIN|DENIED|REJECT|CANCEL|CLOSED/.test(s)) return 'REJECTED'
  if (/^RETURNED|RECEIVED/.test(s)) return 'RECEIVED'
  if (/PENDING|REQUESTED|REVIEW/.test(s)) return 'REQUESTED'
  return 'AUTHORIZED' // Amazon approves a request inside the policy by itself
}

/** The keys this line can be stored under, the one for a new return first. */
function keysOf(line: ReportLine, isFba: boolean): string[] {
  const old = line.orderNumber && line.sku && line.dateText ? `AMZ-${isFba ? 'FBA' : 'FBM'}-${line.orderNumber}-${line.sku}-${line.dateText}` : null
  const own = isFba ? line.licensePlate : line.rma ? `AMZ-FBM-${line.rma}-${line.sku}` : null
  return [own, old].filter((k): k is string => !!k)
}

/** Ingest a single parsed report row: written the first time, brought up to date after. */
export async function ingestAmazonReturnRow(
  row: AmazonReturnRow,
  opts: { isFba: boolean; marketplace?: string; connectionId?: string | null },
): Promise<IngestResult> {
  const line = readReportLine(row)
  const why = whyDropped(line)
  const keys = why ? [] : keysOf(line, opts.isFba)
  if (why || !keys.length) return { outcome: 'no_lines', why: why ?? 'no date' }
  const sku = line.sku!

  // Resolve local Order (best-effort; orphan creates are fine).
  const order = await prisma.order.findFirst({
    where: { channel: 'AMAZON', channelOrderId: line.orderNumber! },
    select: { id: true, channelConnectionId: true, marketplace: true, currencyCode: true, items: { select: { id: true, sku: true, orderedSku: true, productId: true } } },
  })
  const step = stepOfLine(line, opts.isFba)
  const known = await prisma.return.findFirst({ where: { channel: 'AMAZON', channelReturnId: { in: keys } }, include: { items: { select: { id: true, productId: true } } } })
  const extra = Object.keys(line.extra).length ? line.extra : null
  if (known) {
    const changed = await updateKnown(known, { line, step, isFba: opts.isFba, extra, order })
    return { outcome: changed ? 'updated' : 'duplicate', returnId: known.id, channelReturnId: known.channelReturnId ?? keys[0] }
  }

  // S6 — the SKU through the one inbound match, on the Amazon account and market of the order it returns (a
  // listing's own SKU, also one renamed in Nexus that Amazon still holds; then the master SKU). Without the order:
  // the master SKU only, as before. Several products: not linked, with the reason.
  const match = await matchInboundSku(prisma, {
    channel: 'AMAZON',
    channelConnectionId: opts.connectionId ?? order?.channelConnectionId,
    marketplace: order?.marketplace,
    sku,
  })
  if (match.problem) logger.warn('amazon-returns: return line not linked to a product', { channelReturnId: keys[0], sku, reason: match.problem.sentence })
  const orderLine = lineBySku(order?.items ?? [], sku, 'CHANNEL') ?? null
  // Amazon names the size that was ordered; when we sent another one, that one comes back (orders/change-size/).
  const sent = orderLine?.orderedSku && orderLine.productId ? orderLine : null

  // A person made it by hand already: it is this one. Amazon tells the lines of a parcel one by one.
  const byHand = opts.isFba || step === 'REJECTED' ? null : await handMadeReturn({ channel: 'AMAZON', orderId: order?.id ?? null, pieces: [{ orderItemId: orderLine?.id ?? null, sku: sent?.sku ?? sku }], oneByOne: true })
  if (byHand?.joined) return { outcome: 'duplicate', returnId: byHand.id, channelReturnId: keys[0] }
  if (byHand) {
    const joined = await joinHandMade(byHand, keys[0], { channelState: line.status, ...(line.reason ? { reason: line.reason.replace(/_/g, ' ').toLowerCase() } : {}), ...(line.comment ? { buyerComment: line.comment } : {}), ...(line.date ? { requestedAt: line.date } : {}), ...(extra ? { channelData: extra } : {}) }, { source: 'amazon-fbm-returns-report', channel: 'AMAZON', asks: step === 'REQUESTED' })
    if (joined && line.refundedCents) await paid(byHand.id, line, paidDay(line))
    return { outcome: joined ? 'updated' : 'duplicate', returnId: byHand.id, channelReturnId: keys[0] }
  }

  const told = line.date ?? new Date()
  const arrived = step === 'RECEIVED' ? line.deliveredAt ?? told : null
  const ret = await prisma.return.create({
    data: {
      orderId: order?.id ?? null,
      channel: 'AMAZON',
      marketplace: order?.marketplace ?? (opts.marketplace ? normalizeMarketplaceCode(opts.marketplace, opts.marketplace) : null),
      channelReturnId: keys[0],
      rmaNumber: generateRmaNumber(),
      status: step,
      isFbaReturn: opts.isFba,
      reason: line.reason ? line.reason.replace(/_/g, ' ').toLowerCase() : 'amazon return',
      // The buyer's words and Amazon's word for the unit, apart from our own notes.
      buyerComment: line.comment,
      channelDisposition: line.disposition,
      channelState: line.status,
      ...(extra ? { channelData: extra } : {}),
      refundStatus: 'PENDING',
      refundCents: null,
      currencyCode: line.currency ?? order?.currencyCode ?? 'EUR',
      createdAt: told,
      requestedAt: told,
      authorizedAt: step === 'AUTHORIZED' ? told : null,
      receivedAt: arrived,
      // Amazon says it is with us; nobody here saw it yet.
      ...(arrived && !opts.isFba ? { arrivalFrom: 'CHANNEL' } : {}),
      items: { create: [{ sku: sent?.sku ?? sku, quantity: line.quantity, productId: sent?.productId ?? match.productId ?? (match.problem ? null : orderLine?.productId ?? null), orderItemId: orderLine?.id ?? null }] },
    },
    select: { id: true },
  })
  if (!opts.isFba && line.refundedCents) await paid(ret.id, line, paidDay(line))

  await note(ret.id, 'create', {
    source: opts.isFba ? 'amazon-fba-returns-report' : 'amazon-fbm-returns-report',
    channelReturnId: keys[0],
    amazonOrderId: line.orderNumber,
    sku,
    quantity: line.quantity,
    rawStatus: line.status,
    mappedStatus: step,
    isFba: opts.isFba,
    fulfillmentCenter: line.extra.fulfillmentCenter ?? null,
    mirroredOrder: !!order,
    ...(match.problem ? { unlinkedReason: match.problem.sentence } : {}),
  })
  return { outcome: 'created', returnId: ret.id, channelReturnId: keys[0] }
}

/** The first read of a line that is paid already, up to 45 days late: Amazon pays around the day the parcel arrives, never before the request. */
const paidDay = (line: ReportLine, now = new Date()) => { const day = line.deliveredAt ?? line.date; return day && day < now ? day : now }
const paid = (returnId: string, line: ReportLine, at: Date) => recordChannelRefund(returnId, {
  how: 'AMAZON_REPORT', at, amountCents: line.refundedCents, currencyCode: line.currency, detail: { amazonRma: line.rma },
})

type Known = NonNullable<Awaited<ReturnType<typeof readKnown>>>
const readKnown = (id: string) => prisma.return.findFirst({ where: { id }, include: { items: { select: { id: true, productId: true } } } })

/** Bring a known line up to date. Our own steps are ahead of the report's; true when something changed. */
async function updateKnown(known: Known, news: { line: ReportLine; step: Step; isFba: boolean; extra: Record<string, string | number> | null; order: { id: string; marketplace: string | null; items: Array<{ id: string; sku: string; orderedSku: string | null; productId: string | null }> } | null }): Promise<boolean> {
  const { line, step, isFba, extra, order } = news
  const data: Record<string, unknown> = {}
  if (line.status && line.status !== known.channelState) data.channelState = line.status
  if (line.disposition && line.disposition !== known.channelDisposition) data.channelDisposition = line.disposition
  // Older rows hold the buyer's words in our notes: they stay there, and are kept here too.
  if (line.comment && line.comment !== known.buyerComment) data.buyerComment = line.comment
  if (extra && Object.entries(extra).some(([k, v]) => (known.channelData as Record<string, unknown> | null)?.[k] !== v)) data.channelData = { ...((known.channelData as object | null) ?? {}), ...extra }
  if (order && !known.orderId) {
    data.orderId = order.id
    if (order.marketplace) data.marketplace = order.marketplace
    const orderLine = lineBySku(order.items, line.sku, 'CHANNEL')
    for (const item of known.items.filter((i) => !i.productId)) if (orderLine) await prisma.returnItem.update({ where: { id: item.id }, data: { orderItemId: orderLine.id, productId: orderLine.productId, ...(orderLine.orderedSku ? { sku: orderLine.sku } : {}) } })
  }
  if (!isFba) {
    const mine = STEP[known.status]
    if (step === 'REJECTED' ? mine !== undefined && mine < 3 : mine !== undefined && STEP[step] > mine) {
      data.status = step
      if (step === 'AUTHORIZED' && !known.authorizedAt) data.authorizedAt = line.date ?? new Date()
    }
    // The day the parcel reached us starts Amazon's 4 days, also when the money or the goods went on already.
    if (line.deliveredAt && !known.receivedAt) { data.receivedAt = line.deliveredAt; if (!known.inspectedAt) data.arrivalFrom = 'CHANNEL' }
  }
  const changed = Object.keys(data).length > 0
  if (changed) {
    // Only when nobody moved it since it was read: the next read tries again.
    await prisma.return.updateMany({ where: { id: known.id, version: known.version }, data: { ...data, version: { increment: 1 } } })
    if (data.status) await note(known.id, 'channel-update', { source: 'amazon-fbm-returns-report', from: known.status, to: data.status, rawStatus: line.status })
  }
  if (isFba || !line.refundedCents) return changed
  // The read before showed no payment (a line that was paid then is closed since): it came since then.
  const marked = await paid(known.id, line, new Date())
  return changed || marked.result === 'confirmed' || marked.result === 'recorded'
}

async function note(returnId: string, action: string, metadata: Record<string, unknown>) {
  try {
    await prisma.auditLog.create({ data: { userId: null, ip: null, entityType: 'Return', entityId: returnId, action, metadata: metadata as any } })
  } catch (err) {
    logger.warn('amazon-returns: audit write failed (non-fatal)', { err })
  }
}

/**
 * Parse Amazon's TSV report body into row objects keyed by header.
 * Amazon emits headers on the first line, tab-separated. Empty
 * rows + comment lines (none expected, but defensive) are skipped.
 */
export function parseAmazonReturnsTsv(body: string): AmazonReturnRow[] {
  const lines = body.split(/\r?\n/).filter((l) => l.trim().length > 0)
  if (lines.length < 2) return []
  const headers = lines[0].split('\t').map((h) => h.trim())
  const rows: AmazonReturnRow[] = []
  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i].split('\t')
    const row: AmazonReturnRow = {}
    for (let j = 0; j < headers.length; j++) {
      row[headers[j]] = (cols[j] ?? '').trim()
    }
    rows.push(row)
  }
  return rows
}

export interface PollOptions {
  /** Hours back from now, for both reports (by hand). */
  hoursBack?: number
  /** Hours back for the FBA report. Default 25 (overlap with an hourly run). */
  fbaHoursBack?: number
  /** Days back from now for the report of orders we ship (by the day of the request; Amazon allows 60). Default 45. */
  fbmDaysBack?: number
  /** Explicit window — used by historical backfill. When both are set,
   *  overrides the hours and days back for both report requests. */
  dataStartTime?: Date
  dataEndTime?: Date
  /** Only this market (backfill, by hand). Default: every market of every active account. */
  marketplaceId?: string
  /** false = leave the FBA report out of this run. */
  fba?: boolean
  /** Pre-parsed rows (test harness path). When provided, the SP-API
   *  fetch is skipped and the rows are ingested directly. */
  fbmRows?: AmazonReturnRow[]
  fbaRows?: AmazonReturnRow[]
}

export interface PollResult {
  fbmCreated: number; fbmUpdated: number; fbmDuplicate: number; fbmNoLines: number; fbmFailed: number
  fbaCreated: number; fbaUpdated: number; fbaDuplicate: number; fbaNoLines: number; fbaFailed: number
  fbmRowsScanned: number; fbaRowsScanned: number
  /** Lines that made no return, by reason ("no SKU": 3). */
  fbmDropped: Record<string, number>
  fbaDropped: Record<string, number>
  /** The accounts' markets that were read ("IT", "DE", …). */
  markets: string[]
}

/**
 * Every market of every active account this business owns: the market must be on, and Amazon must say that the account sells
 * there. A lent account is read by its owner only, or its buyers' returns would stand here too.
 */
async function targets(marketplaceId?: string): Promise<Array<{ accountId?: string; marketplaceId: string }>> {
  if (marketplaceId) return [{ marketplaceId }]
  const accounts = (await listActiveConnections('AMAZON')).filter(isOwnConnection)
  // No Amazon account of its own: nothing to read, and no failed read every hour.
  if (!accounts.length) return []
  const markets = (await prisma.marketplace.findMany({
    where: { channel: 'AMAZON', isActive: true, isParticipating: true, marketplaceId: { not: null } },
    select: { marketplaceId: true, region: true }, orderBy: { code: 'asc' },
  })).map((m) => ({ id: m.marketplaceId!, region: m.region.toUpperCase() }))
  const list: Array<{ accountId?: string; marketplaceId: string }> = []
  for (const account of accounts) {
    const region = await getAmazonRegion(account.id).then((r) => r.toUpperCase()).catch(() => null)
    for (const market of markets) if (!region || market.region === region) list.push({ accountId: account.id, marketplaceId: market.id })
  }
  // The markets were never read from Amazon yet: the one market from before.
  return list.length ? list : [{ accountId: accounts.length === 1 ? accounts[0].id : undefined, marketplaceId: process.env.AMAZON_MARKETPLACE_ID ?? 'APJ6JRA9NG5V4' }]
}

/**
 * Live poll: fetches both returns reports of every market, parses, and ingests every row. One market or report that
 * fails is counted and the others are still read.
 */
export async function pollAmazonReturns(opts: PollOptions = {}): Promise<PollResult> {
  const counters: PollResult = {
    fbmCreated: 0, fbmUpdated: 0, fbmDuplicate: 0, fbmNoLines: 0, fbmFailed: 0,
    fbaCreated: 0, fbaUpdated: 0, fbaDuplicate: 0, fbaNoLines: 0, fbaFailed: 0,
    fbmRowsScanned: 0, fbaRowsScanned: 0, fbmDropped: {}, fbaDropped: {}, markets: [],
  }
  const dataEndTime = opts.dataEndTime ?? new Date()
  const given = !!(opts.fbmRows || opts.fbaRows)
  const list = given ? [{ marketplaceId: opts.marketplaceId ?? process.env.AMAZON_MARKETPLACE_ID ?? 'APJ6JRA9NG5V4' }] : await targets(opts.marketplaceId)

  const sides = [
    { side: 'fbm' as const, isFba: false, reportType: 'GET_FLAT_FILE_RETURNS_DATA_BY_RETURN_DATE', rows: opts.fbmRows, hours: opts.hoursBack ?? (opts.fbmDaysBack ?? 45) * 24 },
    { side: 'fba' as const, isFba: true, reportType: 'GET_FBA_FULFILLMENT_CUSTOMER_RETURNS_DATA', rows: opts.fbaRows, hours: opts.hoursBack ?? opts.fbaHoursBack ?? 25 },
  ]
  for (const target of list as Array<{ accountId?: string; marketplaceId: string }>) {
    const market = normalizeMarketplaceCode(target.marketplaceId, target.marketplaceId)
    counters.markets.push(market)
    for (const { side, isFba, reportType, rows: ready, hours } of sides) {
      if (isFba && opts.fba === false) continue
      let rows: AmazonReturnRow[] = ready ?? []
      if (!given) {
        try {
          const result = await fetchSpApiReport<string>({
            reportType, marketplaceId: target.marketplaceId, accountId: target.accountId,
            dataStartTime: opts.dataStartTime ?? new Date(dataEndTime.getTime() - hours * 3600_000), dataEndTime,
          })
          rows = parseAmazonReturnsTsv(typeof result.payload === 'string' ? result.payload : '')
        } catch (err) {
          counters[`${side}Failed` as const]++
          logger.warn(`amazon-returns: ${side.toUpperCase()} report fetch failed`, { market, error: err instanceof Error ? err.message : String(err) })
          continue
        }
      }
      counters[`${side}RowsScanned` as const] += rows.length
      const before = counters[`${side}NoLines` as const]
      for (const row of rows) {
        try {
          const r = await ingestAmazonReturnRow(row, { isFba, marketplace: target.marketplaceId, connectionId: target.accountId ?? null })
          if (r.outcome === 'no_lines') {
            counters[`${side}NoLines` as const]++
            const dropped = counters[`${side}Dropped` as const]
            dropped[r.why ?? 'unknown'] = (dropped[r.why ?? 'unknown'] ?? 0) + 1
          } else counters[`${side}${r.outcome === 'created' ? 'Created' : r.outcome === 'updated' ? 'Updated' : 'Duplicate'}` as const]++
        } catch (err) {
          counters[`${side}Failed` as const]++
          logger.warn(`amazon-returns: ${side.toUpperCase()} row ingest failed`, { market, error: err instanceof Error ? err.message : String(err) })
        }
      }
      // Column names only, never a line: they show at once that Amazon changed the report.
      if (counters[`${side}NoLines` as const] > before) logger.warn(`amazon-returns: ${side.toUpperCase()} lines dropped`, { market, dropped: counters[`${side}Dropped` as const], columns: Object.keys(rows[0] ?? {}) })
    }
  }

  logger.info('amazon-returns: complete', counters)
  return counters
}
