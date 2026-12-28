/**
 * eBay Financial Events Ingestion (Phase 2B — Financial)
 *
 * Pulls transactions from the eBay Sell Finances API
 * (GET /sell/finances/v1/transaction) for the active seller account,
 * matches each SALE/REFUND to an existing Order row, and writes a
 * FinancialTransaction record.
 *
 * eBay transaction types → FinancialTransaction.transactionType:
 *   SALE             → 'Order'
 *   REFUND           → 'Refund'
 *   NON_SALE_CHARGE  → 'Order', without a sum of its own, when it is a selling fee of an order that eBay bills apart from the sale
 *   everything else  → skipped (an ad fee is counted with the ads; the rest names no order)
 *
 * THE MARKET MUST BE NAMED (X-EBAY-C-MARKETPLACE-ID). eBay's contract requires it and takes EBAY_US when it is missing: until
 * 28 December 2026 no market was named, so a European account got an empty list each night and no fee ever came. Now every own
 * account is asked for every market the business has at eBay; the same transaction from two lists is stored once.
 *
 * WHAT THE SUMS MEAN. `amount` is what the seller gets (or gives back), AFTER the fees; `totalFeeBasisAmount` is the whole order before
 * them. So the turnover is the second one, and the fee is not taken off a second time.
 *
 * Idempotency: skips on (orderId, transactionType, ebayTransactionId), under a lock of the order.
 * Rate limit: eBay Sell Finances API allows 15 requests/second.
 *
 * Auth: user-level OAuth via EbayAuthService.getValidToken(connectionId).
 */

import prisma from '../db.js'
import { logger } from '../utils/logger.js'
import { ebayFetch } from './cx/connectors/ebay/client.js'
import { EBAY_HOSTS } from './cx/connectors/ebay/spec.js'
import { isOwnConnection, listActiveConnections } from './connection-resolver.service.js'

// The Sell Finances API is served from apiz.ebay.com (NOT api.ebay.com). Measured on
// prod 2026-08-29, three layers deep: unsigned it was 403 errorId 215001 at the gateway,
// which hid that the host was wrong; signed against api.ebay.com it was 404; signed
// against apiz.ebay.com it answers — with an empty body when the window is empty.
const EBAY_FINANCES_BASE = process.env.EBAY_FINANCES_BASE ?? EBAY_HOSTS.production.apiz

interface EbayTransaction {
  transactionId: string
  transactionDate: string
  transactionType: string // SALE | REFUND | NON_SALE_CHARGE | CREDIT | DEBIT | DISPUTE | etc.
  transactionStatus: string // PAYOUT | FUNDS_AVAILABLE_FOR_PAYOUT | FUNDS_ON_HOLD | FAILED | etc.
  amount: { value: string; currency: string }
  /** The order before the fees. */
  totalFeeBasisAmount?: { value: string; currency: string }
  totalFeeAmount?: { value: string; currency: string }
  /** CREDIT or DEBIT, for the seller. */
  bookingEntry?: string
  /** Only for a charge that is no sale: which fee it is. */
  feeType?: string
  orderId?: string
  paymentsEntity?: string
  references?: Array<{ referenceId: string; referenceType: string }>
}

interface FinancialSummary {
  windowStart: string
  windowEnd: string
  txFetched: number
  txCreated: number
  txSkipped: number
  ordersMatched: number
  /** Own eBay accounts that were asked, and lists (an account in a market) that did not come. */
  accounts: number
  failedLists: number
  durationMs: number
}

const PAGE = 200

async function fetchEbayTransactions(
  accessToken: string,
  filterStr: string,
  marketplaceId: string,
): Promise<EbayTransaction[]> {
  const all: EbayTransaction[] = []

  // The next page is asked by the number of rows to leave out. (It was `next`, which is a whole address and no number.)
  for (;;) {
    const url = new URL(`${EBAY_FINANCES_BASE}/sell/finances/v1/transaction`)
    url.searchParams.set('filter', filterStr)
    url.searchParams.set('limit', String(PAGE))
    if (all.length) url.searchParams.set('offset', String(all.length))

    // CX.1 — through the eBay connector client: the Finances API requires an
    // RFC 9421 request signature for EU/UK sellers (research R2 §H); the daily
    // 403 errorId 215001 was the missing signature. `accessToken` here is the
    // connection id (see the caller) so the client can mint + sign per call.
    const res = await ebayFetch(accessToken, url.toString(), { marketplaceId })
    if (!res.ok) {
      const body = await res.text().catch(() => '(no body)')
      throw new Error(`eBay GET /finances/v1/transaction failed: ${res.status} ${body}`)
    }
    // A window with no transactions comes back 204 / 200 with an EMPTY body, not
    // `{"transactions":[]}`. Measured on prod 2026-08-29: `res.json()` on it threw
    // "Unexpected end of JSON input" and the cron reported a failure for a day that
    // simply had no payouts — a manufactured error, not a missing sync.
    const raw = await res.text()
    if (raw.trim() === '') break
    const data: any = JSON.parse(raw)
    const txs: EbayTransaction[] = data.transactions ?? []
    all.push(...txs)
    if (!data.next || txs.length === 0) break
  }

  return all
}

function parseAmount(val: string | undefined): number {
  const n = parseFloat(val ?? '0')
  return isNaN(n) ? 0 : n
}

/** The fees of selling one order. eBay takes them off the payout of the sale, or bills them as a charge of their own. */
const SELLING_FEES: ReadonlySet<string> = new Set(['FINAL_VALUE_FEE', 'FINAL_VALUE_FEE_FIXED_PER_ORDER', 'FINAL_VALUE_SHIPPING_FEE', 'INTERNATIONAL_FEE', 'REGULATORY_OPERATING_FEE', 'HIGH_ITEM_NOT_AS_DESCRIBED_FEE', 'BELOW_STANDARD_FEE', 'PAYMENT_PROCESSING_FEE'])

/** The four sums of one row: turnover, fee, and what is left. A refund is the mirror of a sale: its fee comes back. */
export function sumsOf(tx: Pick<EbayTransaction, 'transactionType' | 'amount' | 'totalFeeAmount' | 'totalFeeBasisAmount'>): { gross: number; fee: number; net: number } {
  const amount = Math.abs(parseAmount(tx.amount.value)), cents = (n: number) => Math.round(n * 100) / 100
  if (tx.transactionType === 'NON_SALE_CHARGE') return { gross: 0, fee: amount, net: -amount }
  const fee = Math.abs(parseAmount(tx.totalFeeAmount?.value))
  const gross = tx.totalFeeBasisAmount ? Math.abs(parseAmount(tx.totalFeeBasisAmount.value)) : cents(amount + fee)
  // `+ 0`: no minus zero.
  return tx.transactionType === 'REFUND' ? { gross: -gross + 0, fee: -fee + 0, net: -amount + 0 } : { gross, fee, net: amount }
}

async function processTransaction(
  tx: EbayTransaction,
): Promise<{ created: boolean; skipped: boolean }> {
  const charge = tx.transactionType === 'NON_SALE_CHARGE' && tx.bookingEntry !== 'CREDIT' && SELLING_FEES.has(tx.feeType ?? '')
  if (tx.transactionType !== 'SALE' && tx.transactionType !== 'REFUND' && !charge) {
    return { created: false, skipped: true }
  }

  // eBay order ID is in orderId field or references array
  const ebayOrderId =
    tx.orderId ??
    tx.references?.find(r => r.referenceType === 'ORDER_ID')?.referenceId

  if (!ebayOrderId) return { created: false, skipped: true }

  const order = await prisma.order.findFirst({
    where: { channel: 'EBAY', channelOrderId: ebayOrderId },
    select: { id: true, currencyCode: true },
  })
  if (!order) return { created: false, skipped: true }

  const txType = tx.transactionType === 'REFUND' ? 'Refund' : 'Order'
  const { gross, fee, net } = sumsOf(tx)
  const currency = tx.amount.currency

  // One order at a time: two reads at once cannot both find nothing and store the same transaction twice.
  const created = await prisma.$transaction(async (db) => {
    await db.$queryRaw`SELECT id FROM "Order" WHERE id = ${order.id} FOR UPDATE`
    const existing = await db.financialTransaction.findFirst({
      where: { orderId: order.id, transactionType: txType, ebayTransactionId: tx.transactionId },
      select: { id: true },
    })
    if (existing) return false
    await db.financialTransaction.create({
      data: {
        ebayTransactionId: tx.transactionId,
        orderId: order.id,
        transactionType: txType,
        transactionDate: new Date(tx.transactionDate),
        amount: gross,
        currencyCode: currency,
        amazonFee: 0,
        fbaFee: 0,
        paymentServicesFee: 0,
        ebayFee: fee,
        paypalFee: 0,
        otherFees: 0,
        grossRevenue: gross,
        netRevenue: net,
        status: tx.transactionStatus === 'PAYOUT' ? 'Completed' : 'Pending',
        amazonMetadata: {
          ebayTransactionType: tx.transactionType,
          ebayTransactionStatus: tx.transactionStatus,
          ebayOrderId,
          ...(tx.feeType ? { ebayFeeType: tx.feeType } : {}),
        },
      },
    })
    return true
  })

  return { created, skipped: !created }
}

/** The markets of this business at eBay, as eBay names them. None is known yet: Italy, where the first business sells. */
async function ebayMarkets(): Promise<string[]> {
  const rows = await prisma.marketplace.findMany({ where: { channel: 'EBAY', isActive: true }, select: { code: true, marketplaceId: true }, orderBy: { code: 'asc' } })
  const names = rows.map((m) => (m.marketplaceId?.startsWith('EBAY_') ? m.marketplaceId : `EBAY_${m.code.toUpperCase() === 'UK' ? 'GB' : m.code.toUpperCase()}`)).filter((name) => /^EBAY_[A-Z]{2}$/.test(name))
  return names.length ? [...new Set(names)] : ['EBAY_IT']
}

export async function syncEbayFinancialEvents(
  windowStart: Date,
  windowEnd: Date,
): Promise<FinancialSummary> {
  const t0 = Date.now()

  // Every eBay account of this business; never one that another business only shares with it.
  const accounts = (await listActiveConnections('EBAY')).filter(isOwnConnection)
  if (!accounts.length) throw new Error('No active eBay ChannelConnection')
  const markets = await ebayMarkets()

  // eBay filter format: transactionDate:[2026-01-01T00:00:00Z..2026-02-01T00:00:00Z]
  const filterStr = `transactionDate:[${windowStart.toISOString()}..${windowEnd.toISOString()}]`

  logger.info('[ebay-fin] Fetching transactions', { filterStr, accounts: accounts.length, markets })
  // CX.1 — the connector client resolves the bearer from the token service and
  // signs the request; we pass the CONNECTION ID down, never a token.
  const found = new Map<string, EbayTransaction>()
  let failedLists = 0
  let problem: unknown = null
  for (const account of accounts) {
    for (const market of markets) {
      try {
        for (const tx of await fetchEbayTransactions(account.id, filterStr, market)) found.set(`${tx.transactionType}:${tx.transactionId}`, tx)
      } catch (error) {
        // One list that does not come (an account without the right, a market it does not sell in) stops no other one.
        failedLists++
        problem ??= error
        logger.warn('[ebay-fin] A list was not read', { connectionId: account.id, market, error: (error instanceof Error ? error.message : String(error)).slice(0, 300) })
      }
    }
  }
  if (failedLists === accounts.length * markets.length) throw problem
  const txs = [...found.values()]
  logger.info('[ebay-fin] Fetched', { count: txs.length, failedLists })

  let txCreated = 0
  let txSkipped = 0
  let ordersMatched = 0

  for (const tx of txs) {
    const r = await processTransaction(tx)
    if (r.created) { txCreated++; ordersMatched++ }
    else txSkipped++
  }

  return {
    windowStart: windowStart.toISOString(),
    windowEnd: windowEnd.toISOString(),
    txFetched: txs.length,
    txCreated,
    txSkipped,
    ordersMatched,
    accounts: accounts.length,
    failedLists,
    durationMs: Date.now() - t0,
  }
}

/** The first read of a business looks so far back: the fees of its last quarter say what a sale at eBay costs. */
export const FIRST_READ_DAYS = 90

/**
 * The daily cron: the last days, each whole, until midnight. Three and not one: a night without a run, or a transaction that eBay
 * posts a day late, was lost for good. A day that is read again adds nothing. A business without any row of eBay yet gets its last 90 days.
 */
export async function syncLastDaysEbayFinancials(days = 3): Promise<FinancialSummary> {
  const now = new Date()
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const any = await prisma.financialTransaction.findFirst({ where: { ebayTransactionId: { not: null } }, select: { id: true } })
  return syncEbayFinancialEvents(new Date(end.getTime() - (any ? days : Math.max(days, FIRST_READ_DAYS)) * 24 * 60 * 60 * 1000), end)
}
