/**
 * What Amazon itself writes about our pieces, kept in Nexus once a night: its inventory ledger (FbaLedgerMonth, per month, SKU,
 * condition and centre) and how long pieces lie there (FbaAgedStock). Only reads. NOTHING here writes a stock number: what a shop
 * sells, what is bought and what is counted never looks into these two tables, so a late or wrong list can never sell a piece.
 *
 * A month is written again as a whole, from the days Amazon gives, so a second read changes nothing and a correction of Amazon
 * comes in. An empty answer never wipes a month. A list Amazon does not give is told, and the others are still read.
 */
import prisma from '../../db.js'
import { logger } from '../../utils/logger.js'
import { normalizeMarketplaceCode } from '../../utils/marketplace-code.js'
import { fbaReportAccounts, fbaReportText, productFinder, wordsOf } from '../fba-reports/fba-report.js'
import { parseAged, parseLedger } from './parse.js'

export const LEDGER_REPORT = 'GET_LEDGER_SUMMARY_VIEW_DATA'
export const AGED_REPORT = 'GET_FBA_INVENTORY_PLANNING_DATA'
/** The months that are kept; older ones go. */
export const KEEP_MONTHS = 13
const DAY = 86_400_000
const CHUNK = 500

const dayOf = (d: Date) => d.toISOString().slice(0, 10)
const monthStart = (year: number, month: number) => new Date(Date.UTC(year, month, 1))
const monthOf = (d: Date) => dayOf(d).slice(0, 7)

/**
 * The days of this night: whole months, the last one up to yesterday. The first time from the start of the month before; later
 * from the start of the month of the last day that is there (in the first five days the month before is read once more, for what
 * Amazon writes late).
 */
export function ledgerWindow(lastDay: Date | null, now: Date): { from: Date; to: Date } {
  const to = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - 1)
  const before = monthStart(now.getUTCFullYear(), now.getUTCMonth() - 1)
  const late = new Date(now.getTime() - 5 * DAY)
  const usual = monthStart(late.getUTCFullYear(), late.getUTCMonth())
  const from = lastDay ? new Date(Math.min(usual.getTime(), monthStart(lastDay.getUTCFullYear(), lastDay.getUTCMonth()).getTime())) : before
  // After a long stop: at most three months in one list.
  return { from: new Date(Math.max(from.getTime(), monthStart(now.getUTCFullYear(), now.getUTCMonth() - 2).getTime())), to }
}

export interface LedgerReadResult {
  accounts: number
  ledgerRows: number
  /** The last day of Amazon's book that came (YYYY-MM-DD). */
  through: string | null
  agedRows: number
  problems: string[]
}

export async function readLedgerAccount(account: { accountId: string; marketplaceIds: string[] }, now: Date): Promise<{ rows: number; through: string | null }> {
  const last = await prisma.fbaLedgerMonth.findFirst({ where: { connectionId: account.accountId }, orderBy: { throughDay: 'desc' }, select: { throughDay: true } })
  const { from, to } = ledgerWindow(last?.throughDay ?? null, now)
  const text = await fbaReportText(account, LEDGER_REPORT, from, to, { aggregateByLocation: 'FC', aggregatedByTimePeriod: 'DAILY' })
  const rows = parseLedger(text, { from: dayOf(from), to: dayOf(to) })
  if (!rows.length) return { rows: 0, through: null }
  const product = productFinder(account.accountId)
  const data = []
  for (const r of rows) data.push({ ...r, connectionId: account.accountId, productId: await product(r.sku), throughDay: new Date(`${r.throughDay}T00:00:00.000Z`) })
  const months = [...new Set(rows.map((r) => r.month))]
  const chunks = Array.from({ length: Math.ceil(data.length / CHUNK) }, (_, i) => data.slice(i * CHUNK, (i + 1) * CHUNK))
  await prisma.$transaction([
    prisma.fbaLedgerMonth.deleteMany({ where: { connectionId: account.accountId, month: { in: months } } }),
    ...chunks.map((c) => prisma.fbaLedgerMonth.createMany({ data: c })),
  ])
  return { rows: rows.length, through: rows.reduce((d, r) => (r.throughDay > d ? r.throughDay : d), '') }
}

/** One market's list of ages: the last answer takes the place of the one before. */
export async function readAgedMarket(account: { accountId: string }, marketplaceId: string, now: Date): Promise<number> {
  const rows = parseAged(await fbaReportText({ accountId: account.accountId, marketplaceIds: [marketplaceId] }, AGED_REPORT, new Date(now.getTime() - DAY), now))
  const product = productFinder(account.accountId)
  const data = []
  for (const r of rows) {
    if (r.days0to90 + r.days91to180 + r.days181to270 + r.days271to365 + r.days365plus === 0) continue
    data.push({ ...r, connectionId: account.accountId, marketplaceId, productId: await product(r.sku), readAt: now })
  }
  await prisma.$transaction([
    prisma.fbaAgedStock.deleteMany({ where: { connectionId: account.accountId, marketplaceId } }),
    ...(data.length ? [prisma.fbaAgedStock.createMany({ data })] : []),
  ])
  return data.length
}

/** One night of the business. `aged`: also the list of ages, market by market (Amazon makes it for one market only). */
export async function readAmazonLedger(now: Date, want: { aged: boolean }): Promise<LedgerReadResult> {
  const out: LedgerReadResult = { accounts: 0, ledgerRows: 0, through: null, agedRows: 0, problems: [] }
  for (const account of await fbaReportAccounts()) {
    out.accounts++
    const told = async (what: string, work: () => Promise<void>) => {
      try { await work() } catch (error) {
        out.problems.push(`${account.name}, ${what}: ${wordsOf(error)}`)
        logger.warn('amazon-ledger: a list was not read', { accountId: account.accountId, what, error: wordsOf(error) })
      }
    }
    await told("Amazon's book", async () => {
      const r = await readLedgerAccount(account, now)
      out.ledgerRows += r.rows
      if (r.through && (!out.through || r.through > out.through)) out.through = r.through
    })
    if (want.aged) for (const market of account.marketplaceIds) await told(`ages in ${normalizeMarketplaceCode(market, market)}`, async () => { out.agedRows += await readAgedMarket(account, market, now) })
  }
  await prisma.fbaLedgerMonth.deleteMany({ where: { month: { lt: monthOf(monthStart(now.getUTCFullYear(), now.getUTCMonth() - KEEP_MONTHS + 1)) } } })
  return out
}

export function ledgerReadSummary(r: LedgerReadResult): string {
  return [`accounts=${r.accounts} ledgerRows=${r.ledgerRows} through=${r.through ?? 'none'} agedRows=${r.agedRows}`, ...(r.problems.length ? [`problem=${r.problems[0]}`] : [])].join(' ')
}
