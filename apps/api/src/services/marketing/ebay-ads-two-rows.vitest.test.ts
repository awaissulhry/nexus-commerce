/**
 * One eBay listing in two campaigns, or in two ad groups, on one day. eBay's report has a row for each of them. Nexus kept only the
 * last one, so the listing had too few views, clicks, fees and sales, and the eBay rules read that. The numbers of a listing are the
 * sum of its rows, and each campaign and ad group keeps its own part (ebay-ads-report-parts.ts).
 *
 * The real scheduler, client and ingest against a stand-in for eBay behind the channel gateway, on PGlite with the production
 * schema. Every name and number is made up.
 */
import { gzipSync } from 'node:zlib'
import Fastify, { type FastifyInstance } from 'fastify'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AdsManagerAdLine, AdsManagerAnswer, AdsManagerCampaignLine, AdsManagerLine } from '@nexus/shared/ads-manager'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', () => ({ default: new Proxy({}, { get: (_t, p) => Reflect.get(database.client, p) }) }))
vi.mock('../ebay-auth.service.js', () => ({ EbayAuthService: class { async getValidToken(id: string) { return `token-${id}` } } }))
vi.mock('../advertising/ads-cache.js', () => ({ cached: async (_k: string, _t: number, work: () => Promise<unknown>) => work(), peekCached: async () => undefined, putCached: () => undefined, flushAdsCache: async () => undefined }))
vi.mock('../../lib/queue.js', () => ({ redis: { connection: { get: async () => null, set: async () => 'OK', scan: async () => ['0', []], del: async () => 0 } } }))

/** A row of a report: eBay's own words for the columns, so a test reads like the file. */
type Row = Record<string, string>
const SALE = 'COST_PER_SALE', CLICK = 'COST_PER_CLICK', LISTINGS = 'LISTING_PERFORMANCE_REPORT', SEARCHES = 'SEARCH_QUERY_PERFORMANCE_REPORT'
const HEAD: Record<string, string[]> = {
  [`${LISTINGS}|${SALE}`]: ['campaign_id', 'listing_id', 'impressions', 'clicks', 'ctr', 'ad_fees', 'sale_amount', 'sales'],
  [`${LISTINGS}|${CLICK}`]: ['campaign_id', 'ad_group_id', 'listing_id', 'cpc_impressions', 'cpc_clicks', 'cpc_ctr', 'cost_per_click_listingsite_currency', 'cpc_ad_fees_listingsite_currency', 'cpc_sale_amount_listingsite_currency', 'cpc_attributed_sales'],
  [`${SEARCHES}|${CLICK}`]: ['campaign_id', 'ad_group_id', 'search_query', 'cpc_impressions', 'cpc_clicks', 'cpc_ad_fees_listingsite_currency', 'cpc_sale_amount_listingsite_currency', 'cpc_attributed_sales'],
  [`KEYWORD_PERFORMANCE_REPORT|${CLICK}`]: ['campaign_id', 'ad_group_id', 'seller_keyword_id', 'day', 'cpc_impressions', 'cpc_clicks', 'cpc_ad_fees_listingsite_currency', 'cpc_sale_amount_listingsite_currency', 'cpc_attributed_sales'],
}
interface Task { reportType: string; fundingModels: string[]; campaignIds: string[]; dateFrom: string }
/** What eBay holds, by report and kind of campaign: the same rows for every day, or the rows of a day. */
const ebay = { rows: {} as Record<string, Row[] | ((day: string) => Row[])>, tasks: [] as Task[], /** The status eBay answers a question for a report with; null: it takes it. */ refuse: null as null | ((t: Task) => number | null), /** A column that eBay's file no longer has. */ without: '' }
vi.mock('../gateway/ebay.js', () => ({
  ebaySend: async (_connection: unknown, url: string, init: { method?: string; body?: string }) => {
    const path = url.replace(/^https:\/\/[^/]+/, ''), id = Number(path.match(/\/(\d+)$/)?.[1])
    if (init.method === 'POST' && path.endsWith('/ad_report_task')) { const t = JSON.parse(init.body ?? '{}') as Task, no = ebay.refuse?.(t); if (no) return new Response(JSON.stringify({ errors: [{ errorId: 1, message: 'no' }] }), { status: no }); ebay.tasks.push(t); return new Response(null, { status: 202, headers: { location: `https://api.ebay.com/sell/marketing/v1/ad_report_task/${ebay.tasks.length}` } }) }
    if (path.includes('/ad_report_metadata/')) return new Response('{}', { status: 200 })
    if (path.includes('/ad_report_task/')) return new Response(JSON.stringify({ reportTaskId: String(id), reportTaskStatus: 'SUCCESS', reportHref: `https://api.ebay.com/sell/marketing/v1/ad_report/${id}` }), { status: 200 })
    if (path.includes('/ad_report/')) {
      const t = ebay.tasks[id - 1]!, key = `${t.reportType}|${t.fundingModels[0]}`, head = HEAD[key]!.filter((h) => h !== ebay.without), held = ebay.rows[key] ?? []
      const rows = (typeof held === 'function' ? held(t.dateFrom.slice(0, 10)) : held).filter((r) => !t.campaignIds.length || t.campaignIds.includes(r.campaign_id!))
      return new Response(new Uint8Array(gzipSync([head.join('\t'), ...rows.map((r) => head.map((h) => r[h] ?? '').join('\t'))].join('\n'))), { status: 200 })
    }
    throw new Error(`the stand-in does not know ${path}`)
  },
}))

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work), db = () => database.client
const DAY = 86_400_000, dayBefore = (n: number) => new Date(Math.floor(Date.now() / DAY) * DAY - n * DAY), ymd = (d: Date) => d.toISOString().slice(0, 10)
const eur = (n: number) => `EUR ${n.toFixed(2).replace('.', ',')}`

const general = (campaign: string, listing: string, views: number, clicks: number, fees: number, sales: number, sold: number): Row =>
  ({ campaign_id: campaign, listing_id: listing, impressions: String(views), clicks: String(clicks), ctr: ((clicks / views) * 100).toFixed(2), ad_fees: eur(fees), sale_amount: eur(sales), sales: String(sold) })
const priority = (campaign: string, group: string, listing: string, views: number, clicks: number, fees: number, sales: number, sold: number): Row => ({
  campaign_id: campaign, ad_group_id: group, listing_id: listing, cpc_impressions: String(views), cpc_clicks: String(clicks), cpc_ctr: ((clicks / views) * 100).toFixed(2), cost_per_click_listingsite_currency: eur(fees / clicks),
  cpc_ad_fees_listingsite_currency: eur(fees), cpc_sale_amount_listingsite_currency: eur(sales), cpc_attributed_sales: String(sold),
})

let connection = '', app: FastifyInstance
const campaign = (id: string, fundingModel: string) => db().ebayCampaign.create({ data: { channelConnectionId: connection, marketplace: 'EBAY_IT', externalCampaignId: id, name: `Campaign ${id}`, fundingStrategy: 'STANDARD', fundingModel, status: 'RUNNING', startDate: dayBefore(200) } as never })
async function read(o: { errors?: boolean } = {}) {
  const { scheduleEbayReportTasks, pollAndIngestEbayReports } = await import('./ebay-ads-reports.service.js')
  const scheduled = await scheduleEbayReportTasks(), polled = await pollAndIngestEbayReports(500)
  if (!o.errors) expect([...scheduled.errors, ...polled.errors]).toEqual([])
  return scheduled
}
/** The night after: what was read is from an earlier day now, so the last four days are asked again. */
const nextNight = () => db().ebayAdsReportTask.updateMany({ data: { createdAt: new Date(Date.now() - DAY) } })
/** Yesterday's numbers of one listing or campaign, summed over its rows as every reader of Nexus does. */
async function of(entityType: string, entityId: string, fundingModel?: string) {
  const s = (await db().ebayAdsDailyPerformance.aggregate({ where: { entityType, entityId, date: dayBefore(1), ...(fundingModel ? { fundingModel } : {}) }, _sum: { impressions: true, clicks: true, adFeesCents: true, salesCents: true, soldQty: true } }))._sum
  return [s.impressions, s.clicks, s.adFeesCents, s.salesCents, s.soldQty]
}
/** What the Ad Manager shows of a listing, by campaign. */
async function byCampaign(listing: string) {
  const { readNumbers } = await import('../advertising/manager/numbers.js'), day = ymd(dayBefore(1)), n = await readNumbers('ebay_listing', { from: day, to: day }), out: Record<string, number[]> = {}
  n.k.forEach((k, i) => { if (k !== listing) return; const c = n.x[i]!, own = [n.views![i], n.clicks![i], n.cost![i]! / 10_000, n.sales![i], n.orders![i]] as number[]; out[c] = own.map((v, j) => v + (out[c]?.[j] ?? 0)) })
  return Object.fromEntries(Object.entries(out).filter(([, v]) => v.some((x) => x !== 0)))
}
/** One report of its own about these campaigns, read now. */
async function report(fundingModel: string, campaignIds: string[]) {
  const from = dayBefore(1), n = ebay.tasks.push({ reportType: LISTINGS, fundingModels: [fundingModel], campaignIds, dateFrom: from.toISOString() })
  await db().ebayAdsReportTask.create({ data: { reportType: LISTINGS, fundingModel, marketplaces: ['EBAY_IT'], campaignIds, dateFrom: from, dateTo: from, dimensions: [], metrics: [], externalTaskId: String(n), status: 'SUCCESS', reportHref: `https://api.ebay.com/sell/marketing/v1/ad_report/${n}` } as never })
  const { pollAndIngestEbayReports } = await import('./ebay-ads-reports.service.js'); expect((await pollAndIngestEbayReports(0)).errors).toEqual([])
}
/** A listing's row as Nexus wrote it before there were parts: the last row of the report, with the campaign that row was of. */
const oldRow = (entityId: string, fundingModel: string, n: [number, number, number, number, number], extra: object | null, date = dayBefore(1)) =>
  db().ebayAdsDailyPerformance.create({ data: { marketplace: 'EBAY_IT', fundingModel, entityType: 'LISTING', entityId, date, impressions: n[0], clicks: n[1], adFeesCents: n[2], salesCents: n[3], soldQty: n[4], currency: 'EUR', reportedAt: new Date(), ...(extra ? { extra } : {}) } })
const adGroup = async (campaignId: string, ext: string) => (await db().ebayAdGroup.create({ data: { campaignId, externalAdGroupId: ext, name: `Group ${ext}`, status: 'ACTIVE' } as never })).id
const adOf = (campaignId: string, listingId: string, adGroupId: string | null = null, extra: object = {}) => db().ebayAd.create({ data: { campaignId, marketplace: 'EBAY_IT', listingId, status: 'ACTIVE', ...(adGroupId ? { adGroupId } : {}), ...extra } as never })

beforeAll(async () => {
  process.env.NEXUS_EBAY_ADS_QUOTA_MODE = 'off'; process.env.NEXUS_EBAY_ADS_BACKFILL_DAYS = '4'
  database = await formulaDatabase()
  await inside(async () => { connection = (await db().channelConnection.create({ data: { channelType: 'EBAY', isActive: true, isPrimary: true, externalAccountId: 'SELLER-ONE' } as never })).id; await db().marketplace.create({ data: { channel: 'EBAY', code: 'IT', name: 'eBay Italy', region: 'EU', currency: 'EUR', language: 'it' } as never }).catch(() => undefined) })
  app = Fastify()
  app.addHook('onRequest', (request, _reply, done) => { (request as unknown as { __rbacResolved: object }).__rbacResolved = { isOwner: true, permissions: new Set() }; withWorkspace(business, () => done()) })
  await app.register((await import('../../routes/advertising-manager.routes.js')).default, { prefix: '/api' }); await app.ready()
}, 180_000)
afterAll(async () => { delete process.env.NEXUS_EBAY_ADS_QUOTA_MODE; delete process.env.NEXUS_EBAY_ADS_BACKFILL_DAYS; delete process.env.NEXUS_EBAY_ADS_BACKFILL_TASKS_PER_RUN; await app?.close(); await database?.close() }, 60_000)
beforeEach(() => inside(async () => {
  Object.assign(ebay, { rows: {}, tasks: [], refuse: null, without: '' }); process.env.NEXUS_EBAY_ADS_BACKFILL_DAYS = '4'; delete process.env.NEXUS_EBAY_ADS_SHORT_DAYS_PER_RUN
  for (const model of ['ebayAdsDailyPerformance', 'ebayAdsReportTask', 'campaignMetric', 'ebayAdsProposal', 'ebayAdsRule', 'campaignAction', 'ebayAd', 'ebayAdGroup', 'ebayCampaign'] as const) await (db()[model] as unknown as { deleteMany: (a: object) => Promise<unknown> }).deleteMany({})
}), 60_000)

describe('one listing, more than one row in eBay’s report of a day', { timeout: 60_000 }, () => {
  it('🔴 in two Priority campaigns: the listing has the sum, and each campaign its own part', () => inside(async () => {
    await campaign('P1', CLICK); await campaign('P2', CLICK)
    ebay.rows[`${LISTINGS}|${CLICK}`] = [priority('P1', 'g1', 'LAMP', 1000, 40, 12, 90, 3), priority('P2', 'g2', 'LAMP', 200, 5, 1.5, 30, 1), priority('P2', 'g2', 'VASE', 50, 1, 0.3, 0, 0)]
    await read()
    expect(await of('LISTING', 'LAMP')).toEqual([1200, 45, 1350, 12000, 4])
    expect(await of('LISTING', 'VASE')).toEqual([50, 1, 30, 0, 0])
    expect([await of('CAMPAIGN', 'P1'), await of('CAMPAIGN', 'P2')]).toEqual([[1000, 40, 1200, 9000, 3], [250, 6, 180, 3000, 1]])
    expect(await byCampaign('LAMP')).toEqual({ P1: [1000, 40, 1200, 9000, 3], P2: [200, 5, 150, 3000, 1] })
  }))

  it('🔴 in two General campaigns on the day it moved from one to the other', () => inside(async () => {
    await campaign('G1', SALE); await campaign('G2', SALE)
    ebay.rows[`${LISTINGS}|${SALE}`] = [general('G1', 'LAMP', 800, 20, 6, 60, 2), general('G2', 'LAMP', 100, 2, 0, 0, 0)]
    await read()
    expect(await of('LISTING', 'LAMP')).toEqual([900, 22, 600, 6000, 2])
    expect(await byCampaign('LAMP')).toEqual({ G1: [800, 20, 600, 6000, 2], G2: [100, 2, 0, 0, 0] })
  }))

  it('🔴 in two ad groups of one campaign: one sum, and the campaign is still named', () => inside(async () => {
    await campaign('P1', CLICK)
    ebay.rows[`${LISTINGS}|${CLICK}`] = [priority('P1', 'g1', 'LAMP', 300, 10, 4, 0, 0), priority('P1', 'g2', 'LAMP', 100, 10, 2, 50, 1)]
    await read()
    expect(await of('LISTING', 'LAMP')).toEqual([400, 20, 600, 5000, 1])
    expect(await byCampaign('LAMP')).toEqual({ P1: [400, 20, 600, 5000, 1] })
    // The two numbers that are no sums are counted again from the sums: 20 clicks of 400 views, €6 for 20 clicks.
    const row = await db().ebayAdsDailyPerformance.findFirst({ where: { entityType: 'LISTING', entityId: 'LAMP', date: dayBefore(1) } })
    expect([Number(row!.ctr), row!.avgCostPerClickCents]).toEqual([5, 30])
  }))

  it('General and Priority together stay two kinds of money, and add up once', () => inside(async () => {
    await campaign('G1', SALE); await campaign('P1', CLICK); await campaign('P2', CLICK)
    ebay.rows[`${LISTINGS}|${SALE}`] = [general('G1', 'LAMP', 800, 20, 6, 60, 2)]
    ebay.rows[`${LISTINGS}|${CLICK}`] = [priority('P1', 'g1', 'LAMP', 100, 4, 1.2, 0, 0), priority('P2', 'g2', 'LAMP', 100, 6, 1.8, 40, 1)]
    await read()
    expect([await of('LISTING', 'LAMP', SALE), await of('LISTING', 'LAMP', CLICK), await of('LISTING', 'LAMP')]).toEqual([[800, 20, 600, 6000, 2], [200, 10, 300, 4000, 1], [1000, 30, 900, 10000, 3]])
  }))

  it('the same report read twice counts once', () => inside(async () => {
    await campaign('P1', CLICK); await campaign('P2', CLICK)
    ebay.rows[`${LISTINGS}|${CLICK}`] = [priority('P1', 'g1', 'LAMP', 1000, 40, 12, 90, 3), priority('P2', 'g2', 'LAMP', 200, 5, 1.5, 30, 1)]
    await read(); await nextNight(); await read()
    expect(ebay.tasks.filter((t) => t.reportType === LISTINGS && t.dateFrom.startsWith(ymd(dayBefore(1))))).toHaveLength(2)
    expect(await of('LISTING', 'LAMP')).toEqual([1200, 45, 1350, 12000, 4])
    expect(await byCampaign('LAMP')).toEqual({ P1: [1000, 40, 1200, 9000, 3], P2: [200, 5, 150, 3000, 1] })
  }))

  it('a corrected report takes the place of the first one, also when a campaign is no longer in it', () => inside(async () => {
    await campaign('P1', CLICK); await campaign('P2', CLICK); await campaign('P3', CLICK)
    ebay.rows[`${LISTINGS}|${CLICK}`] = [priority('P1', 'g1', 'LAMP', 1000, 40, 12, 90, 3), priority('P2', 'g2', 'LAMP', 200, 5, 1.5, 30, 1)]
    await read(); await nextNight()
    ebay.rows[`${LISTINGS}|${CLICK}`] = [priority('P1', 'g1', 'LAMP', 990, 38, 11.4, 60, 2), priority('P3', 'g3', 'LAMP', 10, 1, 0.3, 0, 0)]
    await read(); expect(await of('LISTING', 'LAMP')).toEqual([1000, 39, 1170, 6000, 2])
    expect(await byCampaign('LAMP')).toEqual({ P1: [990, 38, 1140, 6000, 2], P3: [10, 1, 30, 0, 0] })
    await nextNight(); ebay.rows[`${LISTINGS}|${CLICK}`] = [priority('P1', 'g1', 'LAMP', 990, 38, 11.4, 60, 2)]
    await read(); expect(await of('LISTING', 'LAMP')).toEqual([990, 38, 1140, 6000, 2])
    expect(await byCampaign('LAMP')).toEqual({ P1: [990, 38, 1140, 6000, 2] })
    // Its campaign has nothing on that day either, and the day of P1 is the new one.
    expect([await of('CAMPAIGN', 'P1'), await of('CAMPAIGN', 'P2'), await of('CAMPAIGN', 'P3')]).toEqual([[990, 38, 1140, 6000, 2], [0, 0, 0, 0, 0], [0, 0, 0, 0, 0]])
  }))

  it('a listing with variations is one listing: its rows add up, and another listing is not touched', () => inside(async () => {
    await campaign('G1', SALE)
    ebay.rows[`${LISTINGS}|${SALE}`] = [general('G1', 'SHIRT', 300, 6, 1.1, 11, 1), general('G1', 'SHIRT', 200, 4, 2.2, 22, 1), general('G1', 'LAMP', 100, 1, 0, 0, 0)]
    await read()
    expect([await of('LISTING', 'SHIRT'), await of('LISTING', 'LAMP'), await of('CAMPAIGN', 'G1')]).toEqual([[500, 10, 330, 3300, 2], [100, 1, 0, 0, 0], [600, 11, 330, 3300, 2]])
  }))

  it('🔴 a search that two ad groups of one campaign had: one line with the sum', () => inside(async () => {
    await campaign('P1', CLICK)
    const search = (group: string, clicks: number, fees: number, sold: number): Row => ({ campaign_id: 'P1', ad_group_id: group, search_query: 'desk lamp', cpc_impressions: '100', cpc_clicks: String(clicks), cpc_ad_fees_listingsite_currency: eur(fees), cpc_sale_amount_listingsite_currency: eur(sold * 30), cpc_attributed_sales: String(sold) })
    ebay.rows[`${SEARCHES}|${CLICK}`] = [search('g1', 7, 2.1, 1), search('g2', 3, 0.9, 0)]
    await read()
    expect(await of('SEARCH_QUERY', 'P1::desk lamp')).toEqual([200, 10, 300, 3000, 1])
  }))
})

describe('a report takes the place of its own parts only', { timeout: 60_000 }, () => {
  it('🔴 two reports of one day about other campaigns: each one replaces its part, and the sum is made again from all', () => inside(async () => {
    await campaign('G1', SALE); await campaign('G2', SALE)
    const rows = (g1: Row[], g2: Row[]) => { ebay.rows[`${LISTINGS}|${SALE}`] = [...g1, ...g2] }
    rows([general('G1', 'LAMP', 800, 20, 6, 60, 2)], [general('G2', 'LAMP', 100, 2, 1, 10, 1)])
    await report(SALE, ['G1']); expect(await of('LISTING', 'LAMP')).toEqual([800, 20, 600, 6000, 2])
    await report(SALE, ['G2']); expect(await of('LISTING', 'LAMP')).toEqual([900, 22, 700, 7000, 3])
    await report(SALE, ['G2']); await report(SALE, ['G1']); expect(await of('LISTING', 'LAMP')).toEqual([900, 22, 700, 7000, 3])
    expect(await byCampaign('LAMP')).toEqual({ G1: [800, 20, 600, 6000, 2], G2: [100, 2, 100, 1000, 1] })
    // Corrected, and then without the listing: only this campaign's part moves and goes. An empty report says nothing.
    rows([general('G1', 'LAMP', 790, 19, 5, 50, 1)], []); await report(SALE, ['G1']); expect(await of('LISTING', 'LAMP')).toEqual([890, 21, 600, 6000, 2])
    rows([general('G1', 'VASE', 10, 1, 0, 0, 0)], []); await report(SALE, ['G1']); expect([await of('LISTING', 'LAMP'), await byCampaign('LAMP')]).toEqual([[100, 2, 100, 1000, 1], { G2: [100, 2, 100, 1000, 1] }])
    rows([], []); await report(SALE, ['G2']); expect(await of('LISTING', 'LAMP')).toEqual([100, 2, 100, 1000, 1])
  }))

  it('🔴 an old row without parts goes when a report speaks for its campaign, and nothing is added on top of it', () => inside(async () => {
    await campaign('P1', CLICK); await campaign('P2', CLICK)
    await oldRow('LAMP', CLICK, [200, 5, 150, 3000, 1], { campaign_id: 'P2', ad_group_id: 'g2' }); await oldRow('VASE', CLICK, [70, 7, 70, 700, 7], null); await oldRow('SHIRT', CLICK, [60, 6, 60, 600, 6], { campaign_id: 'P1', ad_group_id: 'g1' })
    ebay.rows[`${LISTINGS}|${CLICK}`] = [priority('P1', 'g1', 'LAMP', 1000, 40, 12, 90, 3), priority('P2', 'g2', 'LAMP', 200, 5, 1.5, 30, 1), priority('P1', 'g1', 'VASE', 50, 1, 0.3, 0, 0)]
    await read()
    expect([await of('LISTING', 'LAMP'), await of('LISTING', 'VASE'), await of('LISTING', 'SHIRT')]).toEqual([[1200, 45, 1350, 12000, 4], [50, 1, 30, 0, 0], [0, 0, 0, 0, 0]])
    expect(await byCampaign('LAMP')).toEqual({ P1: [1000, 40, 1200, 9000, 3], P2: [200, 5, 150, 3000, 1] })
  }))

  it('🔴 a report that does not name its campaigns takes nothing back, and counts nothing twice', () => inside(async () => {
    await campaign('P1', CLICK); await campaign('P2', CLICK)
    const a = priority('P1', 'g1', 'LAMP', 1000, 40, 12, 90, 3), b = priority('P2', 'g2', 'LAMP', 200, 5, 1.5, 30, 1), vase = priority('P2', 'g2', 'VASE', 50, 1, 0.3, 0, 0), costs = async () => (await db().campaignMetric.findMany({ where: { date: dayBefore(1) }, orderBy: { entityId: 'asc' } })).map((m) => Number(m.costMicros))
    ebay.rows[`${LISTINGS}|${CLICK}`] = [a, b, vase]; await read()
    const stands = async () => { expect([await of('LISTING', 'LAMP'), await of('CAMPAIGN', 'P1'), await of('CAMPAIGN', 'P2'), await costs()]).toEqual([[1200, 45, 1350, 12000, 4], [1000, 40, 1200, 9000, 3], [250, 6, 180, 3000, 1], [12_000_000, 1_800_000]]) }
    // The file has the rows, but not the column; then only one cell of it is empty, with and without another row of that campaign.
    ebay.without = 'campaign_id'; await nextNight(); await read(); await stands()
    ebay.without = ''; ebay.rows[`${LISTINGS}|${CLICK}`] = [a, { ...b, campaign_id: '' }, vase]; await nextNight(); await read(); await stands()
    ebay.rows[`${LISTINGS}|${CLICK}`] = [a, { ...b, campaign_id: '' }]; await nextNight(); await read(); await stands(); expect(await of('LISTING', 'VASE')).toEqual([50, 1, 30, 0, 0])
    // With all names again it is as on the first night.
    ebay.rows[`${LISTINGS}|${CLICK}`] = [a, b, vase]; await nextNight(); await read(); await stands(); expect(await byCampaign('LAMP')).toEqual({ P1: [1000, 40, 1200, 9000, 3], P2: [200, 5, 150, 3000, 1] })
  }))

  it('🔴 the campaigns of another eBay account keep their numbers; one that Nexus does not know yet counts once', () => inside(async () => {
    const two = await db().channelConnection.create({ data: { channelType: 'EBAY', isActive: true, isPrimary: false, externalAccountId: `TWO-${Date.now()}` } as never })
    await campaign('P1', CLICK); await db().ebayCampaign.create({ data: { channelConnectionId: two.id, marketplace: 'EBAY_IT', externalCampaignId: 'X1', name: 'Of the other one', fundingStrategy: 'STANDARD', fundingModel: CLICK, status: 'RUNNING', startDate: dayBefore(200) } as never })
    ebay.rows[`${LISTINGS}|${CLICK}`] = [priority('X1', 'x', 'HAT', 70, 7, 2, 20, 1), priority('P1', 'g1', 'LAMP', 100, 4, 1, 0, 0), priority('NEW', 'n', 'LAMP', 30, 3, 0.9, 0, 0)]; await read({ errors: true })
    ebay.rows[`${LISTINGS}|${CLICK}`] = [priority('P1', 'g1', 'LAMP', 100, 4, 1, 0, 0), priority('NEW', 'n', 'LAMP', 30, 3, 0.9, 0, 0)]; await nextNight(); await read({ errors: true })
    expect([await of('LISTING', 'HAT'), await of('CAMPAIGN', 'X1'), await of('LISTING', 'LAMP')]).toEqual([[70, 7, 200, 2000, 1], [70, 7, 200, 2000, 1], [130, 7, 190, 0, 0]])
    await db().ebayCampaign.deleteMany({}); await db().channelConnection.delete({ where: { id: two.id } })
  }))

  it('a campaign that only the report on keywords has keeps its number, though no listing of it is there', () => inside(async () => {
    await campaign('P1', CLICK); await campaign('P2', CLICK)
    ebay.rows[`${LISTINGS}|${CLICK}`] = [priority('P1', 'g1', 'LAMP', 1000, 40, 12, 90, 3)]
    ebay.rows[`KEYWORD_PERFORMANCE_REPORT|${CLICK}`] = [{ campaign_id: 'P2', ad_group_id: 'g2', seller_keyword_id: 'K1', day: ymd(dayBefore(1)), cpc_impressions: '90', cpc_clicks: '9', cpc_ad_fees_listingsite_currency: eur(2), cpc_sale_amount_listingsite_currency: eur(0), cpc_attributed_sales: '0' }]
    await read(); await report(CLICK, []); expect([await of('CAMPAIGN', 'P2'), await of('KEYWORD', 'K1')]).toEqual([[90, 9, 200, 0, 0], [90, 9, 200, 0, 0]])
  }))

  it('a day that eBay no longer reports keeps its old number, under the campaign it names', () => inside(async () => {
    await campaign('P1', CLICK); await campaign('P2', CLICK)
    await oldRow('LAMP', CLICK, [200, 5, 150, 3000, 1], { campaign_id: 'P2', ad_group_id: 'g2' }, dayBefore(40))
    ebay.rows[`${LISTINGS}|${CLICK}`] = [priority('P1', 'g1', 'LAMP', 1000, 40, 12, 90, 3)]
    await read()
    const { ebayListingSums } = await import('./ebay-ads-read.service.js'), at = ymd(dayBefore(40)), ask = async (id: string) => (await ebayListingSums({ listingIds: ['LAMP'], since: at, until: at, fundingModel: CLICK, campaign: id })).get('LAMP')?.clicks ?? 0
    expect([await ask('P1'), await ask('P2')]).toEqual([0, 5])
  }))
})

describe('who asks about one campaign or one ad group gets its part', { timeout: 60_000 }, () => {
  const lines = async <L extends AdsManagerLine>(level: string): Promise<L[]> => { const at = `from=${ymd(dayBefore(1))}&to=${ymd(dayBefore(1))}`, r = await app.inject({ url: `/api/advertising/manager/lines?channels=ebay&level=${level}&size=200&${at}` }); expect([r.statusCode, r.statusCode === 200 ? '' : r.body]).toEqual([200, '']); return (r.json() as AdsManagerAnswer<L>).lines }
  it('🔴 the page of a campaign (and Claude, who reads the same), one ad group of it, and the ads of the Ad Manager', () => inside(async () => {
    const p1 = await campaign('P1', CLICK), p2 = await campaign('P2', CLICK), g1 = await adGroup(p1.id, 'g1'), g3 = await adGroup(p2.id, 'g3')
    // Nexus holds one ad for a listing in a campaign, under one of its ad groups.
    await adOf(p1.id, 'LAMP', g1); await adOf(p2.id, 'LAMP', g3)
    ebay.rows[`${LISTINGS}|${CLICK}`] = [priority('P1', 'g1', 'LAMP', 300, 10, 4, 0, 0), priority('P1', 'g2', 'LAMP', 100, 30, 6, 50, 1), priority('P2', 'g3', 'LAMP', 500, 60, 20, 80, 2)]
    await read()
    const { ebayCampaignDetail, ebayListingSums } = await import('./ebay-ads-read.service.js'), at = ymd(dayBefore(1)), w = { startDate: at, endDate: at }
    const clicks = async (id: string) => [...new Set((await ebayCampaignDetail(id, w))!.ads.map((a) => `${a.metrics.clicks} ${a.metrics.adFeesCents}`))]
    expect([await clicks(p1.id), await clicks(p2.id)]).toEqual([['40 1000'], ['60 2000']])
    const group = async (campaignId: string, adGroupId: string) => (await ebayListingSums({ listingIds: ['LAMP'], since: at, until: at, fundingModel: CLICK, campaign: campaignId, adGroup: adGroupId })).get('LAMP')?.clicks
    expect([await group('P1', 'g1'), await group('P1', 'g2'), await group('P2', 'g3'), await group('P2', 'g1')]).toEqual([10, 30, 60, undefined])
    const ads = await lines<AdsManagerAdLine>('ads'); expect(ads.map((a) => [a.campaign.name, a.group?.id, a.numbers.clicks, a.numbers.spendCents, a.made]).sort()).toEqual([['Campaign P1', g1, 40, 1000, 'read'], ['Campaign P2', g3, 60, 2000, 'read']])
  }))

  it('🔴 a whole made-up shop, day by day: the listings of a campaign are the campaign, on every list', () => inside(async () => {
    const seed = (t: string) => { let h = 7; for (const c of t) h = (h * 31 + c.charCodeAt(0)) % 100_003; return h }, items = Array.from({ length: 12 }, (_, i) => `ITEM${i}`), made = new Map<string, number[]>(), ads = new Map<string, string>()
    const of4 = (at: string): [number, number, number, number, number] => { const h = seed(at), clicks = 1 + (h % 40); return [100 + (h % 900), clicks, (h % 700) / 100, (h % 5000) / 100, h % 4] }
    const shop = { [SALE]: ['G1', 'G2'], [CLICK]: ['P1', 'P2', 'P3'] }, ids = new Map<string, string>(), groups = new Map<string, string>()
    for (const [model, list] of Object.entries(shop)) for (const id of list) { const c = await campaign(id, model); ids.set(id, c.id); if (model === CLICK) for (const g of ['a', 'b']) groups.set(`${id}${g}`, await adGroup(c.id, `${id}${g}`)) }
    const rowsOf = (model: string) => (day: string): Row[] => shop[model]!.flatMap((c) => (model === CLICK ? ['a', 'b'] : ['']).flatMap((g) => items.flatMap((item) => {
      if (seed(`${item}${c}${g}`) % 3 === 0) return [] // not in this campaign
      ads.set(`${c}|${item}`, g ? `${c}${g}` : ''); if (seed(`${day}${item}${c}${g}`) % 5 === 0) return [] // nothing on this day
      const n = of4(`${day}|${item}|${c}|${g}`), cents = [n[0], n[1], Math.round(n[2] * 100), Math.round(n[3] * 100), n[4]]
      for (const k of [`${day}|${c}`, `${day}|${item}`]) made.set(k, cents.map((v, i) => v + (made.get(k)?.[i] ?? 0)))
      return [model === CLICK ? priority(c, `${c}${g}`, item, ...n) : general(c, item, ...n)]
    })))
    ebay.rows[`${LISTINGS}|${SALE}`] = rowsOf(SALE); ebay.rows[`${LISTINGS}|${CLICK}`] = rowsOf(CLICK)
    await read(); const once = new Map(made); await nextNight(); await read()
    for (const [a, g] of ads) { const [c, item] = a.split('|') as [string, string]; await adOf(ids.get(c)!, item, g ? groups.get(g)! : null) }
    const { readNumbers } = await import('../advertising/manager/numbers.js'); let compared = 0
    for (let n = 1; n <= 4; n++) {
      const day = ymd(dayBefore(n)), parts = await readNumbers('ebay_listing', { from: day, to: day }), byC = new Map<string, number[]>()
      parts.k.forEach((_k, i) => { const c = parts.x[i]!; byC.set(c, [parts.views![i]!, parts.clicks![i]!, parts.cost![i]! / 10_000, parts.sales![i]!, parts.orders![i]!].map((v, j) => Math.round(v + (byC.get(c)?.[j] ?? 0)))) })
      for (const c of [...shop[SALE]!, ...shop[CLICK]!]) {
        const s = await db().ebayAdsDailyPerformance.findFirst({ where: { entityType: 'CAMPAIGN', entityId: c, date: dayBefore(n) } }), stored = [s!.impressions, s!.clicks, s!.adFeesCents, s!.salesCents, s!.soldQty]
        expect([day, c, byC.get(c), stored]).toEqual([day, c, once.get(`${day}|${c}`), once.get(`${day}|${c}`)]); compared++
      }
      for (const item of items) { const s = (await db().ebayAdsDailyPerformance.aggregate({ where: { entityType: 'LISTING', entityId: item, date: dayBefore(n) }, _sum: { clicks: true, adFeesCents: true } }))._sum, want = once.get(`${day}|${item}`) ?? [0, 0, 0]; expect([day, item, s.clicks ?? 0, s.adFeesCents ?? 0]).toEqual([day, item, want[1], want[2]]) }
    }
    expect(compared).toBe(20)
    const campaigns = await lines<AdsManagerCampaignLine>('campaigns'), all = await lines<AdsManagerAdLine>('ads'); expect(all.length).toBe(ads.size)
    for (const [ext, id] of ids) {
      const own = all.filter((a) => a.campaign.id === id), sum = (f: (a: AdsManagerAdLine) => number) => Math.round(own.reduce((t, a) => t + f(a), 0)), c = campaigns.find((x) => x.id === id)!, want = once.get(`${ymd(dayBefore(1))}|${ext}`)!
      expect([ext, sum((a) => a.numbers.clicks ?? 0), sum((a) => a.numbers.spendCents ?? 0)]).toEqual([ext, want[1], want[2]]); expect([ext, c.numbers.clicks, c.numbers.spendCents]).toEqual([ext, want[1], want[2]])
      // What an ad has is read from the report, not shared out over the ads of its campaign.
      expect([ext, new Set(own.map((a) => a.made))]).toEqual([ext, new Set(['read'])])
    }
  }))
})

describe('what a rule on Auto does with the right numbers', { timeout: 60_000 }, () => {
  /** €8 of General fees for €100 of sales at a rate of 8%; the same listing is in two Priority campaigns, and the first one was lost. */
  async function shop(rows: Row[], lost: [number, number, number, number, number], rule: object) {
    const g1 = await campaign('G1', SALE); await campaign('P1', CLICK); await campaign('P2', CLICK); await adOf(g1.id, 'LAMP', null, { bidPercentage: '8.0' })
    await db().ebayListingIndex.upsert({ where: { id: 'lamp' }, create: { id: 'lamp', marketplace: 'IT', itemId: 'LAMP', title: 'Lamp', price: '50.00', currency: 'EUR', quantity: 9, productIds: [] } as never, update: {} })
    await db().ebayListingEconomics.upsert({ where: { id: 'lamp' }, create: { id: 'lamp', marketplace: 'IT', itemId: 'LAMP', priceCents: 5000, currency: 'EUR', breakEvenAdRatePct: '40.00', dataStatus: 'ESTIMATED', computedAt: new Date() } as never, update: {} })
    await db().marketingAutomationState.upsert({ where: { id: 'ebay' }, create: { id: 'ebay', channel: 'EBAY', globalMode: 'AUTO' } as never, update: { globalMode: 'AUTO', halted: false } })
    await db().ebayAdsRule.create({ data: { name: 'The rule', enabled: true, mode: 'AUTOPILOT', cooldownHours: 0, ...rule } as never })
    ebay.rows[`${LISTINGS}|${SALE}`] = rows.filter((r) => !r.ad_group_id); ebay.rows[`${LISTINGS}|${CLICK}`] = rows.filter((r) => r.ad_group_id)
    await read()
    const { evaluateEbayAdsRules } = await import('./ebay-ads-automation.service.js')
    const look = async () => { const r = await evaluateEbayAdsRules(); expect(r.errors).toEqual([]); const sent = await db().campaignAction.findMany({ where: { channel: 'EBAY' }, orderBy: { createdAt: 'asc' } }), what = sent.map((a) => ({ what: a.actionType, campaign: a.entityId, rates: (a.payloadAfter as { rates?: object }).rates })); await db().campaignAction.deleteMany({}); await db().ebayAdsProposal.deleteMany({}); return what }
    // As it was: only the last row of Priority stands there, on every day.
    const right = await db().ebayAdsDailyPerformance.findMany({ where: { entityType: 'LISTING', fundingModel: CLICK } })
    await db().ebayAdsDailyPerformance.updateMany({ where: { entityType: 'LISTING', fundingModel: CLICK }, data: { impressions: lost[0], clicks: lost[1], adFeesCents: lost[2], salesCents: lost[3], soldQty: lost[4], extra: { campaign_id: 'P2', ad_group_id: 'g2' } } })
    const before = await look()
    await db().ebayAd.updateMany({ data: { status: 'ACTIVE', bidPercentage: '8.0' } }); if (!(await db().ebayAd.count())) await adOf(g1.id, 'LAMP', null, { bidPercentage: '8.0' })
    await nextNight(); await read(); expect((await db().ebayAdsDailyPerformance.findMany({ where: { entityType: 'LISTING', fundingModel: CLICK } })).map((x) => x.clicks)).toEqual(right.map((x) => x.clicks))
    return { before, after: await look() }
  }
  const FEES_OVER_20 = { trigger: { scope: 'CPS_AD', all: [{ metric: 'fee_pct_of_sales', windowDays: 14, op: 'gt', threshold: 20 }, { metric: 'sales_cents', windowDays: 14, op: 'gt', threshold: 0 }] }, action: { type: 'adjust_ad_rate', deltaPct: -10, minRatePct: 2 } }
  const CLICKS_NO_SALE = { trigger: { scope: 'CPS_AD', all: [{ metric: 'clicks', windowDays: 30, op: 'gte', threshold: 30 }, { metric: 'sold_qty', windowDays: 30, op: 'lte', threshold: 0 }] }, action: { type: 'pause_ad' } }

  it('🔴 “fees over 20% of the sales: 10% less”: it sees 10% before and 30% after, and then lowers the rate of General', () => inside(async () => {
    const r = await shop([general('G1', 'LAMP', 900, 20, 8, 100, 2), priority('P1', 'g1', 'LAMP', 500, 40, 20, 0, 0), priority('P2', 'g2', 'LAMP', 50, 4, 2, 0, 0)], [50, 4, 200, 0, 0], FEES_OVER_20)
    expect(r).toEqual({ before: [], after: [{ what: 'bulk_update_ad_rates', campaign: 'G1', rates: { LAMP: 7.2 } }] })
  }))
  it('🔴 “30 clicks and no sale: take the ad out”: before it took out a listing that sells, after it leaves it', () => inside(async () => {
    const r = await shop([general('G1', 'LAMP', 900, 5, 0, 0, 0), priority('P1', 'g1', 'LAMP', 500, 4, 2, 50, 1), priority('P2', 'g2', 'LAMP', 50, 3, 1, 0, 0)], [50, 3, 100, 0, 0], CLICKS_NO_SALE)
    expect(r.before.map((a) => [a.what, a.campaign])).toEqual([['bulk_delete_ads', 'G1']]); expect(r.after).toEqual([])
  }))
})

describe('an old day that Nexus kept only a part of is asked once more', { timeout: 60_000 }, () => {
  const A = priority('P1', 'g1', 'LAMP', 1000, 40, 12, 90, 3), B = priority('P2', 'g2', 'LAMP', 200, 5, 1.5, 30, 1), VASE = priority('P2', 'g2', 'VASE', 50, 1, 0.3, 0, 0), NOTHING = priority('P1', 'g1', 'VASE', 0, 0, 0, 0, 0), CENTS = (r: Row) => [r.cpc_impressions, r.cpc_clicks, ...[r.cpc_ad_fees_listingsite_currency, r.cpc_sale_amount_listingsite_currency].map((x) => Math.round(Number(x!.slice(4).replace(',', '.')) * 100)), r.cpc_attributed_sales].map(Number) as [number, number, number, number, number]
  /** What the code before left of a day: the last row of each listing, campaigns that are right, and how many rows the report had. */
  async function left(n: number, rows: Row[], keywords?: number) {
    const date = dayBefore(n), made = (type: string) => db().ebayAdsReportTask.create({ data: { reportType: type, fundingModel: CLICK, marketplaces: ['EBAY_IT'], campaignIds: [], dateFrom: date, dateTo: date, dimensions: [], metrics: [], externalTaskId: `old-${n}-${type}`, status: 'INGESTED', rowsIngested: rows.length, ingestedAt: dayBefore(n - 2), createdAt: dayBefore(n - 2) } as never })
    const id = (await made(LISTINGS)).id, campaigns = new Map<string, number[]>()
    for (const r of rows) campaigns.set(r.campaign_id!, CENTS(r).map((v, i) => v + (campaigns.get(r.campaign_id!)?.[i] ?? 0)))
    for (const [item, r] of new Map(rows.map((x) => [x.listing_id!, x]))) { const row = await oldRow(item, CLICK, CENTS(r), { campaign_id: r.campaign_id, ad_group_id: r.ad_group_id }, date); await db().ebayAdsDailyPerformance.update({ where: { id: row.id }, data: { reportTaskId: id } }) }
    const by = keywords === undefined ? id : (await made('KEYWORD_PERFORMANCE_REPORT')).id
    for (const [c, v] of campaigns) await db().ebayAdsDailyPerformance.create({ data: { marketplace: 'EBAY_IT', fundingModel: CLICK, entityType: 'CAMPAIGN', entityId: c, date, impressions: v[0]!, clicks: v[1]!, adFeesCents: keywords ?? v[2]!, salesCents: v[3]!, soldQty: v[4]!, currency: 'EUR', reportTaskId: by, reportedAt: dayBefore(n - 2) } })
  }
  const old = () => ebay.tasks.filter((t) => t.reportType === LISTINGS && t.dateFrom.slice(0, 10) < ymd(dayBefore(4))).map((t) => t.dateFrom.slice(0, 10)), days = (...n: number[]) => n.map((x) => ymd(dayBefore(x)))
  const on = async (n: number, entityType: string, entityId: string) => { const s = (await db().ebayAdsDailyPerformance.aggregate({ where: { entityType, entityId, date: dayBefore(n) }, _sum: { impressions: true, clicks: true, adFeesCents: true } }))._sum; return [s.impressions, s.clicks, s.adFeesCents] }
  beforeEach(() => inside(async () => { process.env.NEXUS_EBAY_ADS_BACKFILL_DAYS = '28'; process.env.NEXUS_EBAY_ADS_BACKFILL_TASKS_PER_RUN = '0'; await campaign('P1', CLICK); await campaign('P2', CLICK); await campaign('P3', CLICK) }))

  it('🔴 only a day that lost a row, the newest first, and never a second time', () => inside(async () => {
    await left(20, [A, B, VASE]); await left(10, [A, B, VASE]); await left(15, [A, VASE]); await left(12, [NOTHING, VASE]); await left(40, [A, B], 700)
    ebay.rows[`${LISTINGS}|${CLICK}`] = [A, B, VASE]
    expect((await read()).shortDays).toEqual({ asked: 3, notGiven: 0, left: 0 }); expect(old()).toEqual(days(10, 20, 40))
    for (const n of [10, 20]) expect([await on(n, 'LISTING', 'LAMP'), await on(n, 'LISTING', 'VASE'), await on(n, 'CAMPAIGN', 'P1'), await on(n, 'CAMPAIGN', 'P2')]).toEqual([[1200, 45, 1350], [50, 1, 30], [1000, 40, 1200], [250, 6, 180]])
    expect(await on(15, 'LISTING', 'LAMP')).toEqual([1000, 40, 1200])
    await nextNight(); expect((await read()).shortDays).toEqual({ asked: 0, notGiven: 0, left: 0 }); expect(old()).toEqual(days(10, 20, 40))
  }))

  it('🔴 no more than so many a night, and it says how many wait', () => inside(async () => {
    for (const n of [10, 11, 12]) await left(n, [A, B]); ebay.rows[`${LISTINGS}|${CLICK}`] = [A, B]; process.env.NEXUS_EBAY_ADS_SHORT_DAYS_PER_RUN = '2'
    expect((await read()).shortDays).toEqual({ asked: 2, notGiven: 0, left: 1 }); expect(old()).toEqual(days(10, 11))
    await nextNight(); expect((await read()).shortDays).toEqual({ asked: 1, notGiven: 0, left: 0 }); expect(old()).toEqual(days(10, 11, 12))
  }))

  it('🔴 a day that eBay refuses is written down and not asked again; an error at eBay is no refusal', () => inside(async () => {
    for (const n of [10, 11]) await left(n, [A, B]); ebay.rows[`${LISTINGS}|${CLICK}`] = [A, B]
    const refuse = (n: number, status: number) => { ebay.refuse = (t) => (t.reportType === LISTINGS && t.dateFrom.startsWith(ymd(dayBefore(n))) ? status : null) }
    refuse(10, 503); const first = await read({ errors: true }); expect([first.shortDays, first.errors.length]).toEqual([{ asked: 0, notGiven: 0, left: 2 }, 1])
    refuse(10, 400); await nextNight(); expect((await read()).shortDays).toEqual({ asked: 0, notGiven: 1, left: 1 })
    await nextNight(); expect((await read()).shortDays).toEqual({ asked: 1, notGiven: 0, left: 0 }); expect(old()).toEqual(days(11))
    ebay.refuse = null; await nextNight(); expect((await read()).shortDays).toEqual({ asked: 0, notGiven: 0, left: 0 })
    expect([await on(10, 'LISTING', 'LAMP'), await on(11, 'LISTING', 'LAMP')]).toEqual([[200, 5, 150], [1200, 45, 1350]])
  }))

  it('🔴 what eBay no longer keeps in full never makes a listing or a campaign poorer, and is not asked again', () => inside(async () => {
    const day = (rows: Row[]) => { ebay.rows[`${LISTINGS}|${CLICK}`] = (d) => (d < ymd(dayBefore(4)) ? rows : []) }, less = priority('P2', 'g2', 'LAMP', 90, 2, 0.4, 0, 0)
    // Hardly anything is there; nothing; a listing is gone; half of P2; the same views and clicks for less money; one sale less; what one listing lost, another has.
    const backs = [[less], [], [A, B], [A, priority('P2', 'g2', 'LAMP', 100, 2, 0.6, 30, 1), VASE], [{ ...A, cpc_ad_fees_listingsite_currency: 'EUR 0,20' }, B, VASE], [A, { ...B, cpc_attributed_sales: '0' }, VASE], [A, priority('P2', 'g2', 'LAMP', 210, 5, 1.5, 30, 1), priority('P2', 'g2', 'VASE', 40, 1, 0.3, 0, 0)]]
    const all = () => db().ebayAdsDailyPerformance.findMany({ where: { date: dayBefore(10) }, orderBy: [{ entityType: 'asc' }, { entityId: 'asc' }], select: { entityId: true, impressions: true, clicks: true, adFeesCents: true, salesCents: true, soldQty: true, extra: true } })
    for (const [i, back] of backs.entries()) {
      await db().ebayAdsReportTask.deleteMany({}); await db().ebayAdsDailyPerformance.deleteMany({}); await left(10, [A, B, VASE]); const before = await all(); expect(before.map((x) => x.entityId)).toEqual(['P1', 'P2', 'LAMP', 'VASE'])
      day(back); expect([i, (await read()).shortDays]).toEqual([i, { asked: 1, notGiven: 0, left: 0 }]); expect([i, await all()]).toEqual([i, before])
      await nextNight(); expect([i, (await read()).shortDays]).toEqual([i, { asked: 0, notGiven: 0, left: 0 }])
    }
  }))

  it('a campaign that eBay no longer has on an old day keeps what it had', () => inside(async () => {
    const own = priority('P3', 'g3', 'SHIRT', 60, 3, 0.9, 0, 0); await left(10, [A, B, own]); ebay.rows[`${LISTINGS}|${CLICK}`] = [A, B]; await read()
    expect([await on(10, 'LISTING', 'LAMP'), await on(10, 'LISTING', 'SHIRT'), await on(10, 'CAMPAIGN', 'P3')]).toEqual([[1200, 45, 1350], [60, 3, 90], [60, 3, 90]])
  }))
})
