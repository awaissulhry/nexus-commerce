/**
 * Amazon's FBA lists that Nexus only reads (removals, the inventory ledger): which account and markets, and one report as
 * text. Amazon makes a report for the markets it is asked for ("data for all of the specified marketplaces"), so ONE report
 * per account holds every market: nothing is counted twice, and a night asks for as little as it can.
 *
 * Every call goes through the channel gateway (`fetchSpApiReport`: the SDK client of the account). Nothing here writes to
 * Amazon. A business reads its own accounts only, never one it borrowed.
 */
import prisma from '../../db.js'
import { getAmazonRegion } from '../../lib/amazon-sp-client.js'
import { listActiveConnections, isOwnConnection } from '../connection-resolver.service.js'
import { fetchSpApiReport } from '../sp-api-reports.service.js'
import { matchInboundSku } from '../listings/channel-sku-inbound.js'

export interface FbaReportAccount {
  accountId: string
  /** The account as a person knows it. */
  name: string
  /** EU | NA | FE; null = not known. */
  region: string | null
  /** The markets the account sells in, and that are on in Nexus. */
  marketplaceIds: string[]
}

const FALLBACK_MARKET = 'APJ6JRA9NG5V4'

/** The business's own active Amazon accounts, each with its markets. */
export async function fbaReportAccounts(): Promise<FbaReportAccount[]> {
  const accounts = (await listActiveConnections('AMAZON')).filter(isOwnConnection)
  if (!accounts.length) return []
  const markets = (await prisma.marketplace.findMany({
    where: { channel: 'AMAZON', isActive: true, isParticipating: true, marketplaceId: { not: null } },
    select: { marketplaceId: true, region: true }, orderBy: { code: 'asc' },
  })).map((m) => ({ id: m.marketplaceId!, region: m.region.toUpperCase() }))
  return Promise.all(accounts.map(async (a, i) => {
    const region = await getAmazonRegion(a.id).then((r) => r.toUpperCase()).catch(() => null)
    const ids = [...new Set(markets.filter((m) => !region || m.region === region).map((m) => m.id))]
    return {
      accountId: a.id,
      name: a.displayName?.trim() || a.accountLabel?.trim() || `Amazon account ${i + 1}`,
      region,
      // The markets were never read from Amazon yet: the one market from before.
      marketplaceIds: ids.length ? ids : [process.env.AMAZON_MARKETPLACE_ID ?? FALLBACK_MARKET],
    }
  }))
}

/**
 * The market a row of such a report is stored under: the file names none. One market: that one. Several: the region ("EU"),
 * never a guessed country.
 */
export const marketOfAccount = (a: Pick<FbaReportAccount, 'marketplaceIds' | 'region'>): string =>
  a.marketplaceIds.length === 1 ? a.marketplaceIds[0]! : a.region ?? a.marketplaceIds[0]!

/** Which product a seller SKU names on this account, each SKU asked once; two products on one SKU: none, never a guess. */
export function productFinder(accountId: string): (sku: string) => Promise<string | null> {
  const known = new Map<string, Promise<string | null>>()
  return (sku) => {
    let found = known.get(sku)
    if (!found) known.set(sku, found = matchInboundSku(prisma, { channel: 'AMAZON', channelConnectionId: accountId, sku }).then((m) => m.productId ?? null))
    return found
  }
}

/** An error in one short line. */
export const wordsOf = (error: unknown): string => (error instanceof Error ? error.message : String(error)).replace(/^sp-api-reports: /, '').replace(/\s+/g, ' ').slice(0, 200)

/** Amazon ends a report as CANCELLED when there is nothing in it: an empty list, not a fault. */
const nothingInIt = (error: unknown) => error instanceof Error && /terminal status CANCELLED/.test(error.message)

/** One report of the account as text; '' when Amazon has nothing to list. Throws when Amazon did not give it. */
export async function fbaReportText(account: Pick<FbaReportAccount, 'accountId' | 'marketplaceIds'>, reportType: string, from: Date, to: Date, reportOptions?: Record<string, unknown>): Promise<string> {
  try {
    const { payload } = await fetchSpApiReport<unknown>({
      reportType, accountId: account.accountId, marketplaceId: account.marketplaceIds[0]!, marketplaceIds: account.marketplaceIds,
      dataStartTime: from, dataEndTime: to, ...(reportOptions ? { reportOptions } : {}),
    })
    return typeof payload === 'string' ? payload : ''
  } catch (error) {
    if (nothingInIt(error)) return ''
    throw error
  }
}

/** The rows of a list. A file with lines of which Nexus can read none is told with its columns: an empty page would be a lie. */
export function readable<T>(text: string, parse: (text: string) => T[]): T[] {
  const rows = parse(text)
  const lines = text.split(/\r?\n/).filter((l) => l.trim())
  if (!rows.length && lines.length > 1) throw new Error(`Amazon's file has columns that Nexus does not know: ${lines[0]!.split('\t').map((c) => c.replace(/"/g, '').trim()).slice(0, 12).join(', ')}`)
  return rows
}

/** [from, to] in pieces of at most `days` days, the oldest first. */
export function timeWindows(from: Date, to: Date, days: number): Array<{ from: Date; to: Date }> {
  const out: Array<{ from: Date; to: Date }> = []
  const step = days * 86_400_000
  for (let at = from.getTime(); at < to.getTime(); at += step) out.push({ from: new Date(at), to: new Date(Math.min(at + step, to.getTime())) })
  return out
}
