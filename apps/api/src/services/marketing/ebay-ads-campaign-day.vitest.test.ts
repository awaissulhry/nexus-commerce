/**
 * The day of a Priority campaign is written by two reports of eBay, on listings and on keywords, and the month limit adds those days up.
 * A click without a keyword is in the first one only. The real reading of the reports, the real limit and the real routes on PGlite;
 * eBay is a file in this test. Every name and number is made up: €30 of fees by the listings, €18 of them by a keyword, a limit of €25.
 */
import { gzipSync } from 'node:zlib'
import Fastify, { type FastifyInstance } from 'fastify'
import { ebayStoppedWords } from '@nexus/shared/ads-ebay-stop'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', () => ({ default: new Proxy({}, { get: (_t, p) => Reflect.get(database.client, p) }) }))
vi.mock('../ebay-auth.service.js', () => ({ EbayAuthService: class { async getValidToken(id: string) { return `token-${id}` } } }))
const notices = vi.hoisted(() => [] as Array<{ type: string; body: string }>)
vi.mock('../advertising/ads-automation-notify.service.js', () => ({ notifyAutomation: async (n: { type: string; body: string }) => { notices.push(n) } }))
const files = new Map<string, string>()
vi.mock('../gateway/ebay.js', () => ({ ebaySend: async (_c: unknown, url: string) => new Response(new Uint8Array(gzipSync(files.get(url.split('/').pop()!)!)), { status: 200 }) }))

const LISTINGS = 'LISTING_PERFORMANCE_REPORT', KEYWORDS = 'KEYWORD_PERFORMANCE_REPORT', CLICK = 'COST_PER_CLICK', DAY = 86_400_000
// The middle of a month, so that the days before it are of the same month on every day this test runs.
const NOW = new Date('2031-05-20T03:00:00Z'), dayBefore = (n: number) => new Date(Date.UTC(2031, 4, 20 - n)), ymd = (d: Date) => d.toISOString().slice(0, 10)
const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work), db = () => database.client
let connection = '', made = 0, app: FastifyInstance

type Line = [campaign: string, id: string, clicks: number, fees: number, sales?: number, sold?: number]
const HEAD = { [LISTINGS]: ['campaign_id', 'ad_group_id', 'listing_id'], [KEYWORDS]: ['campaign_id', 'ad_group_id', 'seller_keyword_id', 'day'] } as Record<string, string[]>
const NUMBERS = ['cpc_impressions', 'cpc_clicks', 'cpc_ad_fees_listingsite_currency', 'cpc_sale_amount_listingsite_currency', 'cpc_attributed_sales'], eur = (n: number) => `EUR ${n.toFixed(2).replace('.', ',')}`
const tsv = (type: string, day: Date, lines: Line[]) => [[...HEAD[type]!, ...NUMBERS], ...lines.map(([c, id, clicks, fees, sales = 0, sold = 0]) => [c, 'g', id, ...(type === KEYWORDS ? [ymd(day)] : []), clicks * 10, clicks, eur(fees), eur(sales), sold])].map((r) => r.join('\t')).join('\n')
/** eBay has made a report: the next look reads it. */
async function comes(type: string, lines: Line[], day = dayBefore(1)) {
  const id = `r${++made}`; files.set(id, tsv(type, day, lines))
  await db().ebayAdsReportTask.create({ data: { reportType: type, fundingModel: CLICK, marketplaces: ['EBAY_IT'], campaignIds: [], dateFrom: day, dateTo: day, dimensions: [], metrics: [], externalTaskId: id, status: 'SUCCESS', reportHref: `https://api.ebay.com/x/${id}`, createdAt: new Date() } as never })
}
const look = async () => { const { pollAndIngestEbayReports } = await import('./ebay-ads-reports.service.js'); expect((await pollAndIngestEbayReports(0)).errors).toEqual([]) }
const later = (ms: number) => vi.setSystemTime(new Date(Date.now() + ms)), aNight = () => later(DAY)
/** The fees and clicks of a campaign's day, and whether the month limit stopped Nexus. */
async function stands(id = 'P1', day = dayBefore(1)) {
  const c = await db().ebayAdsDailyPerformance.findFirst({ where: { entityType: 'CAMPAIGN', entityId: id, date: day } }), m = await db().campaignMetric.findFirst({ where: { channel: 'EBAY', entityId: id, date: day } })
  expect([Number(m?.costMicros ?? 0) / 10_000, m?.clicks]).toEqual([c?.adFeesCents ?? 0, c?.clicks]) // the numbers of all shops say the same
  return [c?.adFeesCents, c?.clicks]
}
const state = () => db().marketingAutomationState.findFirstOrThrow({ where: { channel: 'EBAY' } }), stopped = async () => (await state()).halted
const limit = async () => (await (await import('./ebay-ads-automation.service.js')).readSpendCeilings())[0]!

/** What the code before left of a day: the rows of its listings, and the campaign as the keywords wrote it last. */
async function left(n: number, campaigns: Record<string, { words: [clicks: number, cents: number]; listings: Record<string, [clicks: number, cents: number]> }>, by?: (id: string) => object) {
  const day = dayBefore(n), of = { marketplace: 'EBAY_IT', fundingModel: CLICK, date: day, currency: 'EUR', reportedAt: dayBefore(n - 1) }
  const task = async (type: string) => (await db().ebayAdsReportTask.create({ data: { reportType: type, fundingModel: CLICK, marketplaces: ['EBAY_IT'], campaignIds: [], dateFrom: day, dateTo: day, dimensions: [], metrics: [], externalTaskId: `old-${++made}`, status: 'INGESTED', rowsIngested: 1, createdAt: dayBefore(n - 1), ingestedAt: dayBefore(n - 1) } as never })).id, l = await task(LISTINGS), k = await task(KEYWORDS)
  for (const [id, c] of Object.entries(campaigns)) {
    for (const [item, [clicks, adFeesCents]] of Object.entries(c.listings)) await db().ebayAdsDailyPerformance.create({ data: { ...of, entityType: 'LISTING', entityId: item, clicks, impressions: clicks * 10, adFeesCents, reportTaskId: l, extra: by?.(item) ?? { campaign_id: id, ad_group_id: 'g' } } as never })
    await db().ebayAdsDailyPerformance.create({ data: { ...of, entityType: 'CAMPAIGN', entityId: id, clicks: c.words[0], impressions: c.words[0] * 10, adFeesCents: c.words[1], salesCents: 900, reportTaskId: k } })
    await db().campaignMetric.create({ data: { channel: 'EBAY', entityType: 'CAMPAIGN', entityId: id, date: day, marketplace: 'EBAY_IT', clicks: c.words[0], impressions: c.words[0] * 10, costMicros: BigInt(c.words[1]) * 10_000n, costEurCents: BigInt(c.words[1]), sales7dCents: 900, currencyCode: 'EUR', reportedAt: dayBefore(n - 1) } as never })
  }
}

const WHOLE: Line[] = [['P1', 'LAMP', 70, 21, 150, 3], ['P1', 'VASE', 30, 9, 50, 1]]
const WORDS: Line[] = [['P1', 'K1', 60, 18, 150, 3], ['P1', '', 40, 12, 50, 1]]

beforeAll(async () => {
  process.env.NEXUS_EBAY_ADS_QUOTA_MODE = 'off'; database = await formulaDatabase()
  const { default: routes } = await import('../../routes/ebay-ads.routes.js')
  app = Fastify(); app.addHook('preHandler', (request, _reply, done) => { (request as { __rbacResolved?: unknown }).__rbacResolved = { isOwner: true, permissions: new Set() }; withWorkspace(business, done) })
  await app.register(routes as never, { prefix: '/api' }); await app.ready()
  await inside(async () => {
    connection = (await db().channelConnection.create({ data: { channelType: 'EBAY', isActive: true, isPrimary: true, externalAccountId: 'S' } as never })).id
    for (const [id, how] of [['P1', 'MANUAL'], ['P2', 'MANUAL'], ['S1', 'SMART']] as const) await db().ebayCampaign.create({ data: { channelConnectionId: connection, marketplace: 'EBAY_IT', externalCampaignId: id, name: id, fundingStrategy: 'STANDARD', fundingModel: CLICK, campaignTargetingType: how, status: 'RUNNING', startDate: new Date(0) } as never })
  })
}, 180_000)
afterAll(async () => { vi.useRealTimers(); delete process.env.NEXUS_EBAY_ADS_QUOTA_MODE; await app?.close(); await database?.close() }, 60_000)
beforeEach(() => inside(async () => {
  vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(NOW); notices.length = 0; files.clear()
  await db().ebayAdsDailyPerformance.deleteMany({}); await db().campaignMetric.deleteMany({}); await db().ebayAdsReportTask.deleteMany({}); await db().marketingAutomationState.deleteMany({}); await db().marketingSpendCeiling.deleteMany({})
  await db().marketingAutomationState.create({ data: { channel: 'EBAY', globalMode: 'AUTO' } as never }); await db().marketingSpendCeiling.create({ data: { channel: 'EBAY', marketplace: 'EBAY_IT', monthlyCapCents: 2_500, currency: 'EUR' } as never })
}))

describe('two reports write the day of a Priority campaign', { timeout: 60_000 }, () => {
  it.each([['listings first, as Nexus asks', [LISTINGS, KEYWORDS]], ['keywords first', [KEYWORDS, LISTINGS]]] as const)('🔴 both in one look, %s: all fees count, and the limit sees them', (_name, order) => inside(async () => {
    for (const type of order) await comes(type, type === LISTINGS ? WHOLE : WORDS)
    await look(); expect([await stands(), await stopped()]).toEqual([[3000, 100], true])
  }))
  it('🔴 the keywords come 3 minutes after the listings: the number stays', () => inside(async () => {
    await comes(LISTINGS, WHOLE); await look(); expect([await stands(), await stopped()]).toEqual([[3000, 100], true])
    later(180_000); await comes(KEYWORDS, WORDS); await look(); expect([await stands(), (await limit()).mtdCents]).toEqual([[3000, 100], 3000])
  }))
  it('the listings come 3 minutes after the keywords: they take their place, and that is no news', () => inside(async () => {
    await comes(KEYWORDS, WORDS); await look(); expect([await stands(), await stopped()]).toEqual([[1800, 60], false])
    later(180_000); await comes(LISTINGS, WHOLE); await look(); expect([await stands(), await stopped()]).toEqual([[3000, 100], true])
    expect([(await limit()).newCents, (await state()).haltReason]).toEqual([0, 'spend ceiling breached for EBAY_IT'])
  }))
  it('a campaign where every click has a keyword: both say the same, in every order', () => inside(async () => {
    const words: Line[] = [['P1', 'K1', 100, 30, 200, 4]]
    for (const order of [[LISTINGS, KEYWORDS], [KEYWORDS, LISTINGS]]) { for (const type of order) { await comes(type, type === LISTINGS ? WHOLE : words); await look(); expect(await stands()).toEqual([3000, 100]) } aNight() }
    expect((await limit()).newCents).toBe(0)
  }))
  it('🔴 a Smart campaign has no keywords: what its listings cost stands, whatever the report on keywords has of it', () => inside(async () => {
    for (const words of [[], [['S1', '', 50, 15]], [['S1', 'K9', 1, 0.3]]] as Line[][]) { await comes(LISTINGS, [['S1', 'LAMP', 50, 15]]); await look(); await comes(KEYWORDS, words); await look(); expect(await stands('S1')).toEqual([1500, 50]); aNight() }
  }))
})

describe('the nights after', { timeout: 60_000 }, () => {
  it('🔴 both are read again: the listings write again, also what eBay corrected down; the keywords never', () => inside(async () => {
    await comes(LISTINGS, WHOLE); await comes(KEYWORDS, WORDS); await look(); aNight()
    await comes(KEYWORDS, WORDS); await look(); expect(await stands()).toEqual([3000, 100])
    await comes(LISTINGS, [['P1', 'LAMP', 68, 20.4], ['P1', 'VASE', 30, 9]]); await look(); expect(await stands()).toEqual([2940, 98]); aNight()
    await comes(KEYWORDS, WORDS); await look(); expect(await stands()).toEqual([2940, 98])
  }))
  it('eBay gives no report on listings for a day: the keywords stand, are corrected by keywords, and count', () => inside(async () => {
    await comes(KEYWORDS, WORDS); await look(); aNight(); await comes(KEYWORDS, [['P1', 'K1', 61, 18.3]]); await look()
    expect([await stands(), (await limit()).mtdCents, await stopped()]).toEqual([[1830, 61], 1830, false])
  }))
  it.each([['more', WHOLE, [3000, 100]], ['less, as eBay took clicks back', [['P1', 'LAMP', 58, 17.4]] as Line[], [1740, 58]]] as const)('🔴 a report on listings that comes a day late takes the place of the keywords: %s; late is not new', (_name, lines, now) => inside(async () => {
    await comes(KEYWORDS, WORDS); await look(); aNight(); await comes(LISTINGS, [...lines]); await look()
    expect([await stands(), (await limit()).newCents]).toEqual([now, 0])
    await comes(KEYWORDS, WORDS); await look(); expect(await stands()).toEqual(now)
  }))
  it('🔴 the listings come 8 hours after the keywords, night after night: no fee is called new', () => inside(async () => {
    for (const n of [1, 2, 3]) { const day = dayBefore(2 - n); await comes(KEYWORDS, WORDS, day); await look(); later(8 * 3_600_000); await comes(LISTINGS, WHOLE, day); await look(); expect([n, await stands('P1', day), (await limit()).newCents]).toEqual([n, [3000, 100], 0]); later(16 * 3_600_000) }
    expect((await state()).haltReason).toBe('spend ceiling breached for EBAY_IT')
  }))
  it.each([['is empty', [] as Line[]], ['does not have the campaign yet', [['P2', 'HAT', 10, 3]] as Line[]]])('🔴 the first report on listings %s, the keywords come, and the next night it is whole: late is not new', (_name, first) => inside(async () => {
    await comes(LISTINGS, first); await look(); later(180_000); await comes(KEYWORDS, WORDS); await look(); expect(await stands()).toEqual([1800, 60]); aNight()
    await comes(KEYWORDS, WORDS); await look(); await comes(LISTINGS, WHOLE); await look(); expect([await stands(), (await limit()).newCents, (await state()).haltReason]).toEqual([[3000, 100], 0, 'spend ceiling breached for EBAY_IT'])
  }))
  it('the first report on listings has less than the keywords: the listings stand, and the next night they are whole', () => inside(async () => {
    await comes(LISTINGS, [['P1', 'LAMP', 10, 3]]); await comes(KEYWORDS, WORDS); await look(); expect(await stands()).toEqual([300, 10]); aNight()
    await comes(LISTINGS, WHOLE); await comes(KEYWORDS, WORDS); await look(); expect([await stands(), (await limit()).newCents]).toEqual([[3000, 100], 0])
  }))
  it('a campaign that is not in the report on listings keeps what the keywords said', () => inside(async () => {
    await comes(KEYWORDS, [...WORDS, ['P2', 'K2', 10, 2]]); await look(); aNight(); await comes(LISTINGS, WHOLE); await look()
    expect([await stands('P1'), await stands('P2')]).toEqual([[3000, 100], [200, 10]])
  }))
})

describe('the days before this rule', { timeout: 60_000 }, () => {
  const month = async () => (await limit()).mtdCents
  /** Any report of the night: after it, the old days are looked at. */
  const night = async () => { await comes(LISTINGS, [['P2', 'HAT', 1, 0.01]]); await look() }

  it('🔴 the whole month is right after the first night, without one question to eBay', () => inside(async () => {
    for (let n = 2; n <= 19; n++) await left(n, { P1: { words: [60, 1800], listings: { LAMP: [70, 2100], VASE: [30, 900] } } })
    expect(await month()).toBe(18 * 1800); await night(); expect(await month()).toBe(18 * 3000 + 1)
    expect([await stands('P1', dayBefore(2)), await stands('P1', dayBefore(19))]).toEqual([[3000, 100], [3000, 100]])
    const old = await db().campaignMetric.findFirstOrThrow({ where: { entityId: 'P1', date: dayBefore(9) } }); expect([old.costEurCents, old.sales7dCents, old.impressions]).toEqual([3000n, 900, 1000])
    aNight(); await night(); expect(await month()).toBe(18 * 3000 + 1)
  }))
  it('🔴 a listing in two campaigns kept one row: the day rises as far as its listings go, and never falls', () => inside(async () => {
    // LAMP stands in P1 (€21) and in P2 (€4), and only the row of P2 was kept. P1: €9 by its listings, €18 by its keywords.
    await left(6, { P1: { words: [60, 1800], listings: { VASE: [30, 900] } }, P2: { words: [5, 150], listings: { LAMP: [14, 400] } } })
    await night(); expect([await stands('P1', dayBefore(6)), await stands('P2', dayBefore(6))]).toEqual([[1800, 60], [400, 14]])
  }))
  it('🔴 a listing that eBay took out of the day later does not count, though its row still stands', () => inside(async () => {
    await left(6, { P1: { words: [60, 1800], listings: { LAMP: [70, 2100], VASE: [30, 900], HAT: [20, 600] } } })
    await db().ebayAdsDailyPerformance.updateMany({ where: { entityId: 'HAT', date: dayBefore(6) }, data: { reportedAt: dayBefore(6) } })
    await night(); expect(await stands('P1', dayBefore(6))).toEqual([3000, 100])
  }))
  it('a listing that holds the parts of its campaigns gives each its own', () => inside(async () => {
    const parts = { by: [{ campaign_id: 'P1', ad_group_id: 'g', impressions: 700, clicks: 70, adFeesCents: 2100, salesCents: 0, soldQty: 0 }, { campaign_id: 'P2', ad_group_id: 'h', impressions: 140, clicks: 14, adFeesCents: 400, salesCents: 0, soldQty: 0 }] }
    await left(6, { P1: { words: [60, 1800], listings: { LAMP: [84, 2500] } }, P2: { words: [5, 150], listings: {} } }, () => parts)
    await night(); expect([await stands('P1', dayBefore(6)), await stands('P2', dayBefore(6))]).toEqual([[2100, 70], [400, 14]])
  }))
  it('the keywords are read once more for such a day, and no report on listings comes: it stays right', () => inside(async () => {
    await left(3, { P1: { words: [60, 1800], listings: { LAMP: [70, 2100], VASE: [30, 900] } } }); await night(); aNight()
    await comes(KEYWORDS, WORDS, dayBefore(3)); await look(); expect([await stands('P1', dayBefore(3)), (await limit()).newCents]).toEqual([[3000, 100], 1200])
  }))
})

describe('the number rose, and Nexus says why', { timeout: 60_000 }, () => {
  /** Yesterday, as the code before left it: the keywords over the listings. LAMP kept the row of another campaign, so its rows alone do not explain the number. */
  const rose = async () => { await left(1, { P1: { words: [60, 1800], listings: { VASE: [30, 900] } } }); await comes(KEYWORDS, [['P2', 'K2', 0, 0]], dayBefore(3)); await look(); expect(await stopped()).toBe(false); aNight(); await comes(LISTINGS, WHOLE); await look() }
  it('🔴 the stop, the notice and the page say it, and that it is Priority', () => inside(async () => {
    await rose(); const { haltReason, halted } = await state(); expect([halted, haltReason]).toEqual([true, 'spend ceiling breached for EBAY_IT: all fees of Priority count now'])
    expect(ebayStoppedWords(haltReason)).toBe('eBay ads automation stopped itself: the money of the month for eBay Italy is used up. Nexus now counts all fees of Priority, so the sum rose. Raise its limit in the eBay rules, then start it there')
    await (await import('./ebay-ads-automation.service.js')).runAnomalyGuard()
    expect(notices.filter((n) => n.type === 'ebay-ads-ceiling').map((n) => n.body)).toEqual(['€30.00 of €25.00. Nexus now counts all fees of Priority: €12.00 of it were not in the sum before'])
    expect((await app.inject({ method: 'GET', url: '/api/ebay-ads/automation/state' })).json()).toMatchObject({ ceilings: [{ mtdCents: 3000, newCents: 1200, pct: 120, halted: true }] })
  }))
  it('🔴 also when the keywords are read before the listings in the first night', () => inside(async () => {
    await left(1, { P1: { words: [60, 1800], listings: { VASE: [30, 900] } } }); await comes(KEYWORDS, WORDS); await look(); expect(await stands()).toEqual([1800, 60])
    later(180_000); await comes(LISTINGS, WHOLE); await look(); expect([await stands(), (await limit()).newCents]).toEqual([[3000, 100], 1200])
  }))
  it('the limit was used up without them: the stop does not blame them', () => inside(async () => {
    await db().marketingSpendCeiling.updateMany({ data: { monthlyCapCents: 1_700 } }); await left(1, { P1: { words: [60, 1800], listings: { LAMP: [70, 2100], VASE: [30, 900] } } }); await comes(LISTINGS, WHOLE); await look(); expect((await limit()).newCents).toBe(1200)
    expect((await state()).haltReason).toBe('spend ceiling breached for EBAY_IT')
  }))
  it('the month after counts from its first day: nothing is new in it', () => inside(async () => {
    await rose(); vi.setSystemTime(new Date('2031-06-02T03:00:00Z')); await comes(LISTINGS, WHOLE, new Date('2031-06-01T00:00:00Z')); await look()
    expect(await limit()).toMatchObject({ mtdCents: 3000, newCents: 0 }); expect((await state()).haltReason).toBe('spend ceiling breached for EBAY_IT')
  }))
})
