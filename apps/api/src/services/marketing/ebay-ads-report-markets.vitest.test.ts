/**
 * The eBay ads numbers of EVERY market the account runs campaigns in.
 *
 * eBay makes a report for one marketplace per task. The scheduler used to name all its markets on one task and send the
 * first of them, so the campaigns of every other market had no numbers. These arms run the real scheduler, client and
 * ingest against a small stand-in for eBay behind the channel gateway (it answers a task with the rows of the asked
 * marketplace only, as eBay does) on PGlite with the production schema.
 */
import { gzipSync } from 'node:zlib'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
/** Set: the clean-up of rows under a wrong market fails with this. */
let cleanUpFails: Error | null = null
vi.mock('../../db.js', () => ({ default: new Proxy({}, { get: (_t, p) => (p === '$executeRawUnsafe' && cleanUpFails ? async () => { throw cleanUpFails } : Reflect.get(database.client, p)) }) }))
vi.mock('../ebay-auth.service.js', () => ({ EbayAuthService: class { async getValidToken(id: string) { return `token-${id}` } } }))

interface FakeCampaign { id: string; market: string; model: string; cells: Record<string, string> }
/** What eBay holds: one listing row per campaign and day. */
const ebay = {
  campaigns: [] as FakeCampaign[],
  tasks: [] as Array<{ marketplaceId: string; reportType: string; fundingModels: string[]; campaignIds: string[]; dateFrom: string; dateTo: string }>,
  calls: [] as string[],
  refuse: null as null | ((body: { marketplaceId: string }) => boolean),
}
const HEAD: Record<string, string[]> = {
  COST_PER_SALE: ['campaign_id', 'listing_id', 'impressions', 'clicks', 'ad_fees', 'sale_amount', 'sales'],
  COST_PER_CLICK: ['campaign_id', 'ad_group_id', 'listing_id', 'cpc_impressions', 'cpc_clicks', 'cpc_ad_fees_listingsite_currency', 'cpc_sale_amount_listingsite_currency', 'cpc_attributed_sales'],
}
vi.mock('../gateway/ebay.js', () => ({
  ebaySend: async (_connection: unknown, url: string, init: { method?: string; body?: string }) => {
    const path = url.replace(/^https:\/\/[^/]+/, '')
    ebay.calls.push(`${init.method ?? 'GET'} ${path.replace(/\/\d+$/, '/:id')}`)
    if (init.method === 'POST' && path.endsWith('/ad_report_task')) {
      const body = JSON.parse(init.body ?? '{}')
      if (ebay.refuse?.(body)) return new Response(JSON.stringify({ errors: [{ errorId: 35000, message: 'refused' }] }), { status: 400 })
      ebay.tasks.push(body)
      return new Response(null, { status: 202, headers: { location: `https://api.ebay.com/sell/marketing/v1/ad_report_task/${ebay.tasks.length}` } })
    }
    if (path.includes('/ad_report_metadata/')) return new Response(JSON.stringify({}), { status: 200 })
    const task = path.match(/\/ad_report_task\/(\d+)$/)
    if (task) return new Response(JSON.stringify({ reportTaskId: task[1], reportTaskStatus: 'SUCCESS', reportHref: `https://api.ebay.com/sell/marketing/v1/ad_report/${task[1]}` }), { status: 200 })
    const report = path.match(/\/ad_report\/(\d+)$/)
    if (report) {
      const body = ebay.tasks[Number(report[1]) - 1]!
      const model = body.fundingModels[0]!
      const head = HEAD[model]!
      const rows = body.reportType !== 'LISTING_PERFORMANCE_REPORT' ? [] : ebay.campaigns
        .filter((c) => c.market === body.marketplaceId && c.model === model && (!body.campaignIds.length || body.campaignIds.includes(c.id)))
        .map((c) => head.map((h) => ({ campaign_id: c.id, ad_group_id: 'ag', listing_id: `L-${c.id}`, ...c.cells })[h] ?? '').join('\t'))
      const columns = body.reportType === 'LISTING_PERFORMANCE_REPORT' ? head : ['campaign_id', 'ad_group_id', 'seller_keyword_id', 'day']
      return new Response(new Uint8Array(gzipSync([columns.join('\t'), ...rows].join('\n'))), { status: 200 })
    }
    throw new Error(`the stand-in does not know ${path}`)
  },
}))

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
const db = () => database.client
const DAY = 86_400_000
const dayBefore = (n: number) => new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate()) - n * DAY)
const ymd = (d: Date) => d.toISOString().slice(0, 10)

const money = (code: string, fee: string, sale: string) => ({ impressions: '100', clicks: '10', ad_fees: `${code} ${fee}`, sale_amount: `${code} ${sale}`, sales: '1', cpc_impressions: '100', cpc_clicks: '10', cpc_ad_fees_listingsite_currency: `${code} ${fee}`, cpc_sale_amount_listingsite_currency: `${code} ${sale}`, cpc_attributed_sales: '1' })
let connection = ''

async function campaign(id: string, market: string, model = 'COST_PER_SALE', extra: Record<string, unknown> = {}, cells = money('EUR', '1,50', '20,00')) {
  ebay.campaigns.push({ id, market, model, cells })
  await db().ebayCampaign.create({ data: { channelConnectionId: connection, marketplace: market, externalCampaignId: id, name: `Campaign ${id}`, fundingStrategy: 'STANDARD', fundingModel: model, status: 'RUNNING', startDate: dayBefore(200), ...extra } as never })
}
const facts = (entityType = 'CAMPAIGN') => db().ebayAdsDailyPerformance.findMany({ where: { entityType }, orderBy: [{ marketplace: 'asc' }, { entityId: 'asc' }, { date: 'asc' }] })
async function readAll() {
  const { scheduleEbayReportTasks, pollAndIngestEbayReports } = await import('./ebay-ads-reports.service.js')
  const scheduled = await scheduleEbayReportTasks()
  const polled = await pollAndIngestEbayReports(500)
  return { scheduled, polled }
}

beforeAll(async () => {
  process.env.NEXUS_EBAY_ADS_QUOTA_MODE = 'off'
  database = await formulaDatabase()
  await inside(async () => { connection = (await db().channelConnection.create({ data: { channelType: 'EBAY', isActive: true, isPrimary: true, externalAccountId: 'SELLER-ONE' } as never })).id })
}, 180_000)
afterAll(async () => { delete process.env.NEXUS_EBAY_ADS_QUOTA_MODE; delete process.env.NEXUS_EBAY_ADS_BACKFILL_TASKS_PER_RUN; delete process.env.NEXUS_EBAY_ADS_BACKFILL_DAYS; await database?.close() }, 60_000)
beforeEach(async () => {
  Object.assign(ebay, { campaigns: [], tasks: [], calls: [], refuse: null })
  process.env.NEXUS_EBAY_ADS_BACKFILL_TASKS_PER_RUN = '500'
  process.env.NEXUS_EBAY_ADS_BACKFILL_DAYS = '6' // the last four days and two past ones
  await inside(async () => {
    await db().ebayAdsDailyPerformance.deleteMany({})
    await db().ebayAdsReportTask.deleteMany({})
    await db().campaignMetric.deleteMany({})
    await db().ebayCampaign.deleteMany({})
  })
}, 60_000)

describe('eBay ads numbers — every market the account runs campaigns in', { timeout: 60_000 }, () => {
  it('asks eBay one task per market, and every campaign gets its numbers under its own market', () => inside(async () => {
    await campaign('IT-1', 'EBAY_IT')
    await campaign('DE-1', 'EBAY_DE')
    await campaign('FR-1', 'EBAY_FR')
    const { scheduled, polled } = await readAll()
    expect(scheduled.errors).toEqual([])
    expect(polled.errors).toEqual([])
    expect([...new Set(ebay.tasks.map((t) => t.marketplaceId))].sort()).toEqual(['EBAY_DE', 'EBAY_FR', 'EBAY_IT'])
    // A task names the campaigns of its own market only.
    for (const t of ebay.tasks) expect(t.campaignIds).toEqual([`${t.marketplaceId.slice(5)}-1`])
    const yesterday = (await facts()).filter((f) => ymd(f.date) === ymd(dayBefore(1)))
    expect(yesterday.map((f) => [f.marketplace, f.entityId, f.adFeesCents, f.salesCents, f.currency])).toEqual([
      ['EBAY_DE', 'DE-1', 150, 2000, 'EUR'], ['EBAY_FR', 'FR-1', 150, 2000, 'EUR'], ['EBAY_IT', 'IT-1', 150, 2000, 'EUR'],
    ])
    const rollup = await db().campaignMetric.findMany({ where: { date: dayBefore(1) }, orderBy: { marketplace: 'asc' } })
    expect(rollup.map((m) => m.marketplace)).toEqual(['EBAY_DE', 'EBAY_FR', 'EBAY_IT'])
  }))

  it('pounds stay pounds: the currency is the one eBay printed on the amount', () => inside(async () => {
    await campaign('IT-1', 'EBAY_IT')
    await campaign('GB-1', 'EBAY_GB', 'COST_PER_CLICK', {}, money('GBP', '2.40', '31.00'))
    await db().fxRate.create({ data: { fromCurrency: 'EUR', toCurrency: 'GBP', rate: '0.80', asOf: dayBefore(40), source: 'manual' } as never })
    await readAll()
    const gb = (await facts()).filter((f) => f.marketplace === 'EBAY_GB')
    expect(gb.length).toBeGreaterThan(0)
    expect([...new Set(gb.map((f) => `${f.currency} ${f.adFeesCents}`))]).toEqual(['GBP 240'])
    const metric = await db().campaignMetric.findFirst({ where: { marketplace: 'EBAY_GB' } })
    expect([metric?.currencyCode, metric?.costMicros, metric?.costEurCents]).toEqual(['GBP', 2_400_000n, 300n])
  }))

  it('a market that joins later gets its own past days; the first market is not read a second time', () => inside(async () => {
    delete process.env.NEXUS_EBAY_ADS_BACKFILL_DAYS // 28 without a word from the environment
    await campaign('IT-1', 'EBAY_IT')
    await readAll()
    const before = ebay.tasks.length
    await campaign('DE-1', 'EBAY_DE')
    const { scheduled } = await readAll()
    const asked = ebay.tasks.slice(before)
    expect(new Set(asked.map((t) => t.marketplaceId))).toEqual(new Set(['EBAY_DE']))
    expect(asked.length).toBe(28)
    expect(scheduled.markets).toEqual(['EBAY_DE', 'EBAY_IT'])
    expect((await facts()).filter((f) => f.marketplace === 'EBAY_DE').length).toBe(28)
  }))

  it('a task of the old kind (all markets named, the first one asked) counts as read for that first market only', () => inside(async () => {
    await campaign('IT-1', 'EBAY_IT')
    await campaign('DE-1', 'EBAY_DE')
    for (let n = 1; n <= 6; n++) {
      await db().ebayAdsReportTask.create({ data: { reportType: 'LISTING_PERFORMANCE_REPORT', fundingModel: 'COST_PER_SALE', marketplaces: ['EBAY_IT', 'EBAY_DE'], campaignIds: ['IT-1', 'DE-1'], dateFrom: dayBefore(n), dateTo: dayBefore(n), dimensions: [], metrics: [], externalTaskId: `old-${n}`, status: 'INGESTED' } })
    }
    await readAll()
    expect(new Set(ebay.tasks.map((t) => t.marketplaceId))).toEqual(new Set(['EBAY_DE']))
  }))

  it('a row that stood under the wrong market moves to the market of its campaign, and never counts twice', () => inside(async () => {
    await campaign('IT-1', 'EBAY_IT')
    await campaign('DE-1', 'EBAY_DE')
    const old = { marketplace: 'EBAY_IT', fundingModel: 'COST_PER_SALE', adFeesCents: 70, salesCents: 900, currency: 'EUR' }
    // One day past the days that are read again, and one inside them (its right row comes with this read).
    await db().ebayAdsDailyPerformance.create({ data: { ...old, entityType: 'CAMPAIGN', entityId: 'DE-1', date: dayBefore(60) } })
    await db().ebayAdsDailyPerformance.create({ data: { ...old, entityType: 'LISTING', entityId: 'L-DE-1', date: dayBefore(60), extra: { campaign_id: 'DE-1' } } })
    await db().ebayAdsDailyPerformance.create({ data: { ...old, entityType: 'CAMPAIGN', entityId: 'DE-1', date: dayBefore(1) } })
    await db().campaignMetric.create({ data: { channel: 'EBAY', entityType: 'CAMPAIGN', entityId: 'DE-1', date: dayBefore(60), marketplace: 'EBAY_IT', currencyCode: 'EUR', reportedAt: new Date() } })
    await readAll()
    expect((await db().campaignMetric.findMany({ where: { entityId: 'DE-1' } })).every((m) => m.marketplace === 'EBAY_DE')).toBe(true)
    const de = (await facts()).filter((f) => f.entityId === 'DE-1')
    expect(new Set(de.map((f) => f.marketplace))).toEqual(new Set(['EBAY_DE']))
    expect(de.filter((f) => ymd(f.date) === ymd(dayBefore(1))).map((f) => f.adFeesCents)).toEqual([150])
    expect(de.filter((f) => ymd(f.date) === ymd(dayBefore(60))).map((f) => f.adFeesCents)).toEqual([70])
    expect((await facts('LISTING')).filter((f) => ymd(f.date) === ymd(dayBefore(60))).map((f) => f.marketplace)).toEqual(['EBAY_DE'])
  }))

  it('eBay corrects a day for 72 hours: the next night reads the last four days again, and older days not', () => inside(async () => {
    await campaign('IT-1', 'EBAY_IT')
    await readAll()
    const first = ebay.tasks.length
    await db().ebayAdsReportTask.updateMany({ data: { createdAt: dayBefore(1) } })
    ebay.campaigns[0]!.cells = money('EUR', '2,10', '44,00')
    await readAll()
    expect(ebay.tasks.slice(first).map((t) => t.dateFrom.slice(0, 10))).toEqual([4, 3, 2, 1].map((n) => ymd(dayBefore(n))))
    const byDay = Object.fromEntries((await facts()).map((f) => [ymd(f.date), [f.adFeesCents, f.salesCents]]))
    expect(byDay[ymd(dayBefore(1))]).toEqual([210, 4400])
    expect(byDay[ymd(dayBefore(4))]).toEqual([210, 4400])
    expect(byDay[ymd(dayBefore(5))]).toEqual([150, 2000])
  }))

  it('the clean-up of old rows fails: the numbers of the night are read all the same, and the run says so', () => inside(async () => {
    await campaign('IT-1', 'EBAY_IT')
    cleanUpFails = new Error('unique row')
    const { scheduled } = await readAll().finally(() => { cleanUpFails = null })
    expect(scheduled.errors).toEqual(['numbers not moved to their market: unique row'])
    expect(scheduled.created).toBeGreaterThan(0)
  }))

  it('new spend over the month limit of a market stops that market when the report comes in: no page and no hour needed', () => inside(async () => {
    await db().marketingSpendCeiling.deleteMany({}); await db().marketingAutomationState.deleteMany({})
    await campaign('c-limit', 'EBAY_IT')
    await db().marketingSpendCeiling.create({ data: { channel: 'EBAY', marketplace: 'EBAY_IT', monthlyCapCents: 1 } as never })
    const { readSpendCeilings } = await import('./ebay-ads-automation.service.js')
    expect(await readSpendCeilings()).toMatchObject([{ marketplace: 'EBAY_IT', halted: false }])
    await readAll()
    const month = await db().ebayAdsDailyPerformance.aggregate({ where: { entityType: 'CAMPAIGN', marketplace: 'EBAY_IT', date: { gte: new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1)) } }, _sum: { adFeesCents: true } })
    // On the first of a month the report holds only days of the month before: then nothing is spent yet, and nothing stops.
    const over = (month._sum.adFeesCents ?? 0) >= 1
    expect(await readSpendCeilings()).toMatchObject([{ marketplace: 'EBAY_IT', halted: over }])
    expect((await db().marketingAutomationState.findFirst({ where: { channel: 'EBAY' } }))?.halted ?? false).toBe(false)
    await db().marketingSpendCeiling.deleteMany({}); await db().marketingAutomationState.deleteMany({})
  }))

  it('a second run on the same day asks for nothing again', () => inside(async () => {
    await campaign('IT-1', 'EBAY_IT')
    await campaign('DE-1', 'EBAY_DE')
    await readAll()
    const before = ebay.tasks.length
    const { scheduled } = await readAll()
    expect(ebay.tasks.length).toBe(before)
    expect(scheduled.created).toBe(0)
  }))

  it('the calls for one day: for each market one task per kind of campaign, plus one status and one download', () => inside(async () => {
    await campaign('IT-1', 'EBAY_IT')
    await campaign('IT-2', 'EBAY_IT', 'COST_PER_CLICK')
    await campaign('DE-1', 'EBAY_DE')
    await readAll()
    // One day is not read yet.
    await db().ebayAdsReportTask.deleteMany({ where: { dateTo: dayBefore(1) } })
    ebay.calls = []
    const { scheduled } = await readAll()
    // IT general, IT priority, DE general; and for the priority campaign its keywords and its search terms.
    expect(scheduled.created).toBe(5)
    const count = (call: string) => ebay.calls.filter((c) => c === call).length
    expect(count('POST /sell/marketing/v1/ad_report_task')).toBe(5)
    expect(count('GET /sell/marketing/v1/ad_report_task/:id')).toBe(5)
    expect(count('GET /sell/marketing/v1/ad_report/:id')).toBe(5)
  }))

  it('past days are filled within a limit for one run, the newest first, and the next run goes on', () => inside(async () => {
    delete process.env.NEXUS_EBAY_ADS_BACKFILL_DAYS
    process.env.NEXUS_EBAY_ADS_BACKFILL_TASKS_PER_RUN = '10'
    await campaign('IT-1', 'EBAY_IT')
    const first = await readAll()
    expect(first.scheduled.created).toBe(4 + 10)
    expect(first.scheduled.pastDaysLeft).toBe(14)
    expect((await facts()).map((f) => ymd(f.date))[0]).toBe(ymd(dayBefore(14)))
    const second = await readAll()
    expect([second.scheduled.created, second.scheduled.pastDaysLeft]).toEqual([10, 4])
    // Without a word from the environment: 40 past days a night.
    delete process.env.NEXUS_EBAY_ADS_BACKFILL_TASKS_PER_RUN
    await campaign('DE-1', 'EBAY_DE')
    await campaign('FR-1', 'EBAY_FR')
    expect((await readAll()).scheduled).toMatchObject({ created: 4 + 4 + 40, pastDaysLeft: 4 + 24 + 24 - 40 })
  }))

  it('one market that eBay refuses does not stop the others, and is not asked for all its past days', () => inside(async () => {
    await campaign('DE-1', 'EBAY_DE')
    await campaign('ES-1', 'EBAY_ES')
    ebay.refuse = (body) => body.marketplaceId === 'EBAY_ES'
    const { scheduled } = await readAll()
    expect((await facts()).every((f) => f.marketplace === 'EBAY_DE')).toBe(true)
    expect((await facts()).length).toBe(6)
    expect(scheduled.errors.every((e) => e.includes('EBAY_ES'))).toBe(true)
    expect(scheduled.errors.length).toBeLessThanOrEqual(5)
  }))

  it('a market whose campaigns all ended long ago costs no call; one that ended lately is still read', () => inside(async () => {
    await campaign('IT-1', 'EBAY_IT')
    await campaign('FR-1', 'EBAY_FR', 'COST_PER_SALE', { status: 'ENDED', endDate: dayBefore(400) })
    await campaign('ES-1', 'EBAY_ES', 'COST_PER_SALE', { status: 'ENDED', endDate: dayBefore(10) })
    await readAll()
    expect(new Set(ebay.tasks.map((t) => t.marketplaceId))).toEqual(new Set(['EBAY_IT', 'EBAY_ES']))
  }))

  it('no currency known at all: the report stops with the reason, and nothing is stored as euro', () => inside(async () => {
    await campaign('US-1', 'EBAY_US', 'COST_PER_SALE', {}, { ...money('', '2.40', '31.00') })
    const { polled } = await readAll()
    expect(await facts()).toEqual([])
    expect(polled.errors[0]).toMatch(/No currency is configured for EBAY\/US/)
    expect(new Set((await db().ebayAdsReportTask.findMany({})).map((t) => t.status))).toEqual(new Set(['FAILED']))
  }))

  it('eBay calls used up: the run stops there, says so once, and the next night goes on', () => inside(async () => {
    await campaign('IT-1', 'EBAY_IT')
    await campaign('DE-1', 'EBAY_DE')
    const { EbayAdsQuotaError } = await import('./ebay-ads-api.service.js')
    ebay.refuse = () => { if (ebay.tasks.length >= 3) throw new EbayAdsQuotaError(900); return false }
    const { scheduled } = await readAll()
    expect([scheduled.created, scheduled.errors.length, scheduled.pastDaysLeft]).toEqual([3, 1, 4])
    ebay.refuse = null
    expect((await readAll()).scheduled).toMatchObject({ created: 12 - 3, pastDaysLeft: 0 })
  }))

  it('campaigns of another eBay account are not sent with this account, and the run says so', () => inside(async () => {
    await campaign('IT-1', 'EBAY_IT')
    const other = await db().channelConnection.create({ data: { channelType: 'EBAY', isActive: true, isPrimary: false, externalAccountId: 'SELLER-TWO' } as never })
    await campaign('IT-9', 'EBAY_IT', 'COST_PER_SALE', { channelConnectionId: other.id })
    const { scheduled } = await readAll()
    for (const t of ebay.tasks) expect(t.campaignIds).toEqual(['IT-1'])
    expect(scheduled.errors).toEqual([expect.stringContaining('1 campaign')])
  }))
})
