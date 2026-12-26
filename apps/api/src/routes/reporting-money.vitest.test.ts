/**
 * Reporting for a person who may not see money: the lines and the tiles of every report, its file, a shared link, a mail, and a number a
 * person wrote. Real requests on PostgreSQL (PGlite, production schema), business profiles ON, with the hooks of the server. A report
 * answers with columns by their id, so the filter by field names never saw them. Every name and amount is made up.
 */
import rateLimit from '@fastify/rate-limit'
import Fastify, { type FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { FIELDS } from '@nexus/shared/permissions'
import { financialFilterHook } from '../lib/auth/field-filter.js'
import { permissionForRoute, PUBLIC } from '../lib/auth/permissions-manifest.js'
import type { ResolvedPermissions } from '../lib/auth/rbac.js'
import { withWorkspace } from '../lib/workspace-context.js'
import { REPORT_SPECS } from '../services/advertising/ads-report-specs.js'
import { ago, asker, fillMoneyWorld, moneySeen, NOBODY, NOW, OWNER, reads, SPEND, type Says } from '../test-support/ads-money-rights.js'
import { formulaDatabase } from '../test-support/formula-database.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>, app: FastifyInstance, who: ResolvedPermissions = OWNER
vi.mock('../db.js', () => ({ default: new Proxy({}, { get: (_t, property) => Reflect.get(database.client, property) }) }))
/** What went out by mail: nothing leaves this test. */
const post = vi.hoisted(() => ({ sent: [] as Array<{ to: unknown; html?: string; attachments?: Array<{ content: unknown }> }> }))
vi.mock('../services/email/transport.js', async (original) => ({ ...(await original<object>()), sendEmail: async (m: (typeof post.sent)[number]) => { post.sent.push(m); return { ok: true, provider: 'mock', dryRun: false, messageId: 'm' } } }))
/** Who is signed in. */
let me = 'u1'
const A = 'business-a', inside = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: A, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const ask = asker(() => app, (p) => { who = p }), send = async (method: 'PATCH' | 'POST' | 'DELETE', url: string, as: ResolvedPermissions, payload: object = {}) => { who = as; const r = await app.inject({ method, url: `/api/advertising/reporting/${url}`, payload }); return { status: r.statusCode, json: r.json() as any } }
/** Sees what the ads cost and what the shop takes, and not its fees, its costs and what is left. */
const SHOP: ResolvedPermissions = { isOwner: false, permissions: new Set([...SPEND.permissions, FIELDS.financialsRevenueView]) }

/** Numbers that are no money, by the reader of this test and not by the code: whatever is not here is money, or must be looked at. */
const COUNTS = /^(impressions|clicks|orders|units|ctr|cvr|purchases|topOfSearchIS|(orders|units)(SameSku|\d+d)|volume|impressionsTotal|(impressions|clicks|purchases)Brand|(impression|click|cartAdd|purchase)Share|awarenessIndex|considerationIndex|salesIndex|unitsOrdered|(addToCarts|brandCustomers|highValueCustomers|viewedDetailPageOnly|brandedSearches\w+|customerConversionRate|newToBrandCustomerRate|engagedShopperRate)\w*|roe\w+(Median|Top))$/
const TIME = 'from=2026-02-15&to=2026-03-20', every = (id: string) => `reportId=${id}&${TIME}&columns=${REPORT_SPECS[id]!.metrics.map((m) => m.id).join(',')}`
const REPORTS = Object.keys(REPORT_SPECS), MONEY = REPORTS.filter((id) => REPORT_SPECS[id]!.metrics.some((m) => !COUNTS.test(m.id)))
type Run = { columns: Array<{ id: string; label: string; kind: string }>; rows: Array<Record<string, unknown>>; totals: Record<string, unknown> | null; applied: { sort: { col: string } } }
type Sum = { metrics: Array<{ id: string; label: string; current: number | null; previous: number | null }>; series: Array<Record<string, unknown>> }
/** Every number of money that stands in an answer, as `column = value`. */
const inRun = (r: Run) => [...r.rows, ...(r.totals ? [r.totals] : [])].flatMap((x) => r.columns.filter((c) => c.kind === 'metric' && !COUNTS.test(c.id) && x[c.id] != null).map((c) => `${c.id} = ${x[c.id]}`))
const inSum = (s: Sum) => [...s.metrics.flatMap((m) => (COUNTS.test(m.id) ? [] : [m.current, m.previous].filter((v) => v != null).map((v) => `${m.id} = ${v}`))), ...s.series.flatMap((x) => Object.entries(x).filter(([k, v]) => k !== 'bucket' && !COUNTS.test(k) && v != null).map(([k, v]) => `${k} = ${v}`))]

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW }); database = await formulaDatabase(); await database.db.query(`SET TIME ZONE 'UTC'`)
  vi.stubEnv('NEXUS_WORKSPACES_ENABLED', '1')
  await database.db.query(`INSERT INTO "Workspace" (id, name, status, "createdByUserId", "creationKey", "updatedAt") VALUES ($1, $1, 'active', 'test', $1, CURRENT_TIMESTAMP)`, [A])
  await inside(async () => {
    const c = database.client as any, day = (n: number) => new Date(`${ago(n).toISOString().slice(0, 10)}T00:00:00Z`)
    await fillMoneyWorld(c)
    for (const n of [3, 4]) await c.amazonEconomicsDaily.create({ data: { marketplaceId: 'M', marketplace: 'IT', date: day(n), parentAsin: 'B0PARENT01', childAsin: 'B0LAMP0001', msku: 'LAMP-S', unitsOrdered: 5, netProductSales: '911.17', feesTotal: '133.37', adsTotal: '77.41', costOfGoodsSold: '201.03', netProceedsTotal: '499.36', raw: {}, reportedAt: day(1) } })
    for (const n of [3, 4]) await c.amazonAdsDailyPerformance.create({ data: { profileId: 'P-IT', marketplace: 'IT', adProduct: 'SPONSORED_BRANDS', date: day(n), entityType: 'CAMPAIGN', entityId: 'X-brand', localEntityId: 'cups', impressions: 900, clicks: 30, costMicros: 61_430_000n, currencyCode: 'EUR', orders7d: 1, sales7dCents: 9_377, sales14dCents: 9_377, units7d: 1, reportedAt: ago(1) } })
    // What a customer of ours brings (4.41 and so on), beside the middle and the best of the category.
    const engaged = { addToCarts: 4.41, brandCustomers: 5.43, highValueCustomers: 6.47, viewedDetailPageOnly: 7.49, brandedSearchesAndDetailPageViews: 8.53 }
    await c.amazonAdsBrandBuildingMetric.create({ data: { profileId: 'P-IT', marketplace: 'IT', brandName: 'Test brand', computationDate: day(5), categoryNodeName: '/Home', categoryNodeTreeName: '/Home', addToCarts: 12, brandCustomers: 7, reportedAt: day(1), metrics: Object.fromEntries(Object.entries(engaged).flatMap(([k, v]) => { const short = k === 'viewedDetailPageOnly' ? 'viewedDetailPage' : k; return [[`${k}ReturnOnEngagement`, v], [`${short}ROECategoryMedian`, 2.11], [`${short}ROECategoryTopPerformers`, 3.13]] })) } })
    const file = await c.adsConsoleImport.create({ data: { fileName: 'test.csv', fileSize: 1, status: 'COMMITTED' } })
    await c.adsConsoleRow.create({ data: { importId: file.id, windowStart: day(9), windowEnd: day(3), marketplace: 'IT', adProduct: 'SPONSORED_PRODUCTS', campaignId: 'X-words', campaignName: 'Words', searchTerm: 'warm lamp', impressions: 900, clicks: 40, costCents: 8_861, salesCents: 19_973, purchases: 3 } })
  })
  app = Fastify()
  app.addHook('onRequest', (request, _reply, done) => { (request as any).__rbacResolved = who; (request as any).authUser = { id: me, roleKeys: [], permissionsVersion: 1 }; void inside(async () => done()) })
  app.addHook('preSerialization', financialFilterHook)
  await app.register((await import('./advertising-intel.routes.js')).default, { prefix: '/api' }); await app.ready()
}, 300_000)
afterAll(async () => { vi.useRealTimers(); vi.unstubAllEnvs(); await app?.close(); await database?.close() }, 60_000)

describe('every report', () => {
  it('this test knows the reports: ten have money in them', () => { expect(REPORTS.length).toBe(11); expect(MONEY.length).toBe(10) })
  it.each(MONEY)('🔴 %s: its lines and its sums hold no number of money for a person without a right', async (id) => {
    const all = await ask(`/advertising/reporting/run?${every(id)}`, OWNER), none = await ask(`/advertising/reporting/run?${every(id)}`, NOBODY)
    expect([all.status, none.status]).toEqual([200, 200]); expect(inRun(all.json as Run).length, 'the owner sees none: this line proves nothing').toBeGreaterThan(3)
    expect(inRun(none.json as Run)).toEqual([])
    // The counts are the same, so the report is still of use.
    const counts = (r: Run) => r.rows.map((x) => JSON.stringify(r.columns.filter((c) => c.kind === 'dimension' || COUNTS.test(c.id)).map((c) => x[c.id]))).sort()
    expect(counts(none.json as Run)).toEqual(counts(all.json as Run))
  })
  it.each(MONEY)('🔴 %s: nor its tiles and its picture', async (id) => {
    for (const [i, at] of [`reportId=${id}&${TIME}`, `reportId=${id}&${TIME}&metrics=${REPORT_SPECS[id]!.metrics.filter((m) => !COUNTS.test(m.id)).map((m) => m.id).slice(0, 6).join(',')}`].entries()) {
      const all = await ask(`/advertising/reporting/summary?${at}`, OWNER), none = await ask(`/advertising/reporting/summary?${at}`, NOBODY)
      if (i || id !== 'brand-metrics') expect(inSum(all.json as Sum).length).toBeGreaterThan(0)
      expect([none.status, inSum(none.json as Sum)]).toEqual([200, []])
    }
  })
  it('🔴 who may see the money of the ads sees that, and nothing of the shop and of what is left', async () => {
    const ids = (r: unknown) => [...new Set(inRun(r as Run).map((x) => x.split(' ')[0]))].sort(), of = async (as: ResolvedPermissions) => ids((await ask(`/advertising/reporting/run?${every('economics')}`, as)).json)
    expect(await of(SPEND)).toEqual(['adsTotal']); expect(await of(SHOP)).toEqual(['adsTotal', 'netProductSales'])
    expect(await of(OWNER)).toEqual(['adsTotal', 'costOfGoodsSold', 'feesTotal', 'netProceedsTotal', 'netProductSales'])
    expect((await ask(`/advertising/reporting/run?${every('campaign')}`, SPEND)).json).toMatchObject({ rows: ((await ask(`/advertising/reporting/run?${every('campaign')}`, OWNER)).json as Run).rows })
  })
  it('🔴 the order of the lines does not tell it either', async () => {
    const r = (await ask(`/advertising/reporting/run?${every('campaign')}&groupBy=campaign&sortCol=cost`, NOBODY)).json as Run
    expect(r.applied.sort.col).not.toBe('cost'); expect(r.applied.sort.col).toBe('impressions')
  })
})
describe('the other reads of Reporting', () => {
  const READS: Record<string, Array<[Says, string]>> = {
    '/advertising/reporting/coverage': [['none', '']], '/advertising/reporting/pipeline': [['none', '']], '/advertising/reporting/imports': [['none', '']],
    '/advertising/reporting/business-context': [['closed', '?from=2026-02-15&to=2026-03-20'], ['closed', '?from=2026-02-15&to=2026-03-20&marketplaces=IT']], '/advertising/reporting/brand': [['none', ''], ['none', '?marketplace=IT']],
    '/advertising/reporting/hourly': [['closed', '?marketplace=IT']], '/advertising/reporting/market-share': [['none', '?marketplace=IT']],
  }
  it.each(reads(READS).map((r) => [r.url, r] as const))('🔴 %s', async (_url, a) => expect(await moneySeen(ask, a, [])).toEqual([]))
  it('🔴 the brand beside its category: what a customer of ours brings asks for the right to the sales of the shop, the category does not', async () => {
    type Mark = { id: string; value: number | null; median: number | null; ratio: number | null; hidden?: boolean }
    const of = async (as: ResolvedPermissions) => ((await ask('/advertising/reporting/brand?marketplace=IT', as)).json as { benchmarks: Mark[] }).benchmarks.filter((b) => b.id.startsWith('roe')), all = await of(OWNER), none = await of(SPEND)
    expect([all.length, all.every((b) => b.value! > 4 && b.ratio! > 1)]).toEqual([5, true]); expect(none.map((b) => [b.value, b.ratio, b.median, b.hidden])).toEqual(all.map((b) => [null, null, b.median, true])); expect(await of(SHOP)).toEqual(all)
  })
  it('🔴 the shop beside the ads: who has one of the two rights sees that part, and nothing that gives the other one away', async () => {
    const REVENUE: ResolvedPermissions = { isOwner: false, permissions: new Set([...NOBODY.permissions, FIELDS.financialsRevenueView]) }
    type Line = Record<string, unknown>; type Context = { totals: Line; byMarket: Line[]; series: Line[]; adMix: Line[]; wasted: Line & { top: unknown[] }; caveats: string[] }
    const of = async (as: ResolvedPermissions) => { const r = await ask('/advertising/reporting/business-context?from=2026-02-15&to=2026-03-20', as); expect(r.status, r.body.slice(0, 200)).toBe(200); return r.json as Context }, all = await of(OWNER), ads = await of(SPEND), shop = await of(REVENUE)
    const keys = (c: Context) => [c.totals, c.byMarket[0]!, c.series[0]!].map((x) => ['adSpend', 'adSales', 'acos', 'totalSales', 'tacos', 'adShare'].filter((k) => k in x).join())
    expect([Number(all.totals.adSpend) > 0, Number(all.totals.totalSales) > 0, all.wasted.top.length > 0]).toEqual([true, true, true])
    expect(keys(ads)).toEqual(['adSpend,adSales,acos', 'adSpend,adSales,acos', 'adSpend,adSales']); expect(keys(shop)).toEqual(['totalSales', 'totalSales', 'totalSales'])
    expect([ads.totals.adSpend, ads.wasted, shop.totals.totalSales]).toEqual([all.totals.adSpend, all.wasted, all.totals.totalSales])
    expect([shop.adMix.some((x) => 'spend' in x), 'amount' in shop.wasted, 'pctOfSpend' in shop.wasted, shop.wasted.top]).toEqual([false, false, false, []])
    // Neither stands under another name, nor in a sentence.
    const body = async (as: ResolvedPermissions) => (await ask('/advertising/reporting/business-context?from=2026-02-15&to=2026-03-20', as)).body, whole = (v: unknown) => String(v).split('.')[0]!
    expect([(await body(SPEND)).includes(whole(all.totals.totalSales)), (await body(REVENUE)).includes(whole(all.totals.adSpend))]).toEqual([false, false]); expect(ads.caveats.join()).not.toMatch(/exceed total sales/)
    expect((await of(SHOP)).totals).toEqual(all.totals)
  })
  it.each(['level=root', 'level=market&parentId=market:IT', 'level=portfolio&parentId=portfolio:IT:PF-1', 'level=campaign&parentId=campaign:words', 'level=campaign&parentId=campaign:cups&decompose=target'])('🔴 the tree of the campaigns, %s: no number of money, and the counts are there', async (at) => {
    type Tree = { nodes: Array<{ metrics: Record<string, number | null> }>; parentMetrics: Record<string, number | null> | null; remainder: object | null; caveats: string[]; columns: Array<{ id: string; hidden?: boolean }> }
    const of = async (as: ResolvedPermissions) => { const r = await ask(`/advertising/reporting/hierarchy?${at}&${TIME}`, as); expect(r.status, r.body.slice(0, 200)).toBe(200); return r.json as Tree }, all = await of(OWNER), none = await of(NOBODY)
    const money = (t: Tree) => [...t.nodes.map((n) => n.metrics), t.parentMetrics ?? {}].flatMap((m) => Object.entries(m).filter(([k, v]) => !COUNTS.test(k) && v != null).map(([k, v]) => `${k} = ${v}`)), clicks = (t: Tree) => t.nodes.map((n) => n.metrics.clicks)
    expect(money(all).length).toBeGreaterThan(1); expect([money(none), none.remainder, none.caveats.filter((x) => /spend has no/.test(x))]).toEqual([[], null, []]); expect(clicks(none)).toEqual(clicks(all)); expect(none.columns.filter((c) => c.hidden).map((c) => c.id).sort()).toEqual(['acos', 'cost', 'cpc', 'roas', 'sales']); expect(await of(SPEND)).toMatchObject({ nodes: all.nodes })
  })
})
describe('what leaves the page', () => {
  it.each(['csv', 'xlsx'])('🔴 the file (%s) has no column of money', async (format) => {
    for (const id of MONEY) {
      const run = (await ask(`/advertising/reporting/run?${every(id)}`, OWNER)).json as Run, label = run.columns.filter((c) => c.kind === 'metric' && !COUNTS.test(c.id)).map((c) => c.label)
      const all = await ask(`/advertising/reporting/export?${every(id)}&format=${format}`, OWNER), none = await ask(`/advertising/reporting/export?${every(id)}&format=${format}`, NOBODY)
      expect([none.status, label.filter((l) => !all.body.includes(l)), none.body.split(/[\r\n,]+/).filter((x) => label.includes(x.replace(/^"|"$/g, '')))]).toEqual([200, [], []])
      expect(none.body.match(/(?<![\d.])\d+\.\d\d(?!\d)/g)?.filter((x) => run.rows.some((r) => run.columns.some((c) => !COUNTS.test(c.id) && typeof r[c.id] === 'number' && (r[c.id] as number) >= 1 && (r[c.id] as number).toFixed(2) === x))) ?? []).toEqual([])
    }
  })
  it('🔴 a shared link shows what the one who shared it may see, whatever stands in the question that came with it', async () => {
    const query = { reportId: 'economics', from: '2026-02-15', to: '2026-03-20', without: [] }, open = async (token: string) => inRun((await ask(`/advertising/reporting/public/share/${token}`, NOBODY)).json && ((await ask(`/advertising/reporting/public/share/${token}`, NOBODY)).json as { result: Run }).result)
    const { as } = await people(), mine = await send('POST', 'shares', NOBODY, { reportId: 'economics', query }), theirs = await as('u2', () => send('POST', 'shares', OWNER, { reportId: 'economics', query }))
    expect([mine.status, theirs.status]).toEqual([200, 200]); expect((await open(theirs.json.token)).length).toBeGreaterThan(3); expect(await open(mine.json.token)).toEqual([])
  })
  /** What the mail of this schedule holds when its hour comes: the file as text, and the words of the mail. */
  const goes = async (id: string) => {
    const { runSchedule } = await import('../services/advertising/ads-report-schedules.service.js')
    post.sent.length = 0; const r = await inside(() => runSchedule(id)); expect([r.status, post.sent.length], String(r.error)).toEqual(['SENT', 1])
    return { head: String(post.sent[0]!.attachments![0]!.content).replace('\uFEFF', '').split(/\r?\n/)[0]!, words: post.sent[0]!.html ?? '' }
  }
  const save = async (columns: string[], name = `Test ${columns.join()} ${Math.random()}`) => (await send('POST', 'saved', OWNER, { name, query: { reportId: 'campaign', columns } })).json.id as string
  const mail = async (savedReportId: string, as: ResolvedPermissions) => { const r = await send('POST', 'schedules', as, { savedReportId, recipients: 'reader@example.test', frequency: 'weekly', format: 'csv' }); return { status: r.status, id: r.json.id as string, error: r.json.error as string } }
  /** `u1` with these rights, `u2` the owner; and signed in as one of them. */
  const people = async () => {
    const q = (sql: string, v: unknown[] = []) => database.db.query(sql, v)
    await q(`INSERT INTO "UserProfile" (id, email, "displayName", status, "updatedAt") VALUES ('u2', 'u2@example.test', 'Second person', 'active', CURRENT_TIMESTAMP) ON CONFLICT DO NOTHING`)
    await q(`INSERT INTO "Role" (id, key, name, permissions, "updatedAt") VALUES ('role-test', 'TEST_MONEY', 'Test', ARRAY[]::text[], CURRENT_TIMESTAMP), ('role-test-owner', 'OWNER', 'Owner', ARRAY[]::text[], CURRENT_TIMESTAMP) ON CONFLICT (key) DO NOTHING`)
    for (const [id, user, role] of [['m1', 'u1', 'TEST_MONEY'], ['m2', 'u2', 'OWNER']]) { await q(`INSERT INTO "WorkspaceMembership" (id, "workspaceId", "userId", status, "updatedAt") VALUES ($1, $2, $3, 'active', CURRENT_TIMESTAMP) ON CONFLICT DO NOTHING`, [id, A, user]); await q(`INSERT INTO "WorkspaceMemberRole" ("membershipId", "roleId") SELECT $1, id FROM "Role" WHERE key = $2 ON CONFLICT DO NOTHING`, [id, role]) }
    return { may: (p: ResolvedPermissions) => q(`UPDATE "Role" SET permissions = $1 WHERE key = 'TEST_MONEY'`, [[...p.permissions]]), leaves: () => q(`DELETE FROM "WorkspaceMembership" WHERE id = 'm1'`), as: async <T>(id: 'u1' | 'u2', work: () => Promise<T>) => { me = id; try { return await work() } finally { me = 'u1' } } }
  }
  it('🔴 nobody mails themselves a number they may not see: not by a new mail, not by "send now", not by a change of the mail', async () => {
    const money = await save(['clicks', 'cost']), plain = await save(['clicks', 'impressions'])
    const no = await mail(money, NOBODY); expect(no.status).toBe(403); expect(no.error).toMatch(/permission to see money.*Spend/)
    const own = await mail(plain, NOBODY), theirs = await mail(money, OWNER); expect([own.status, theirs.status]).toEqual([201, 201])
    expect((await send('POST', `schedules/${theirs.id}/run`, NOBODY)).status).toBe(403)
    expect((await send('PATCH', `schedules/${theirs.id}`, NOBODY, { recipients: 'reader@example.test' })).status).toBe(403)
    // Off is allowed for everybody, on again is not.
    expect([(await send('PATCH', `schedules/${theirs.id}`, NOBODY, { isActive: false })).status, (await send('PATCH', `schedules/${theirs.id}`, NOBODY, { isActive: true })).status, (await send('PATCH', `schedules/${theirs.id}`, SPEND, { hourLocal: 9 })).status]).toEqual([200, 403, 200])
  })
  it('🔴 nor by another question for the report that is mailed: the one that is checked is the one that is stored', async () => {
    const { may } = await people(); await may(NOBODY)
    const plain = await save(['clicks']), own = await mail(plain, NOBODY), change = (query: object) => send('PATCH', `saved/${plain}`, NOBODY, { query: { reportId: 'campaign', ...query } }); expect(own.status).toBe(201)
    // No columns are the usual ones, with money; a space is cleaned away; a word instead of a list is no list, so the usual ones again.
    expect([(await change({})).status, (await change({ columns: ['clicks', ' cost '] })).status, (await change({ columns: 'clicks' })).status, (await change({ columns: ['clicks', 'cost'] })).status]).toEqual([403, 403, 403, 403])
    expect([(await change({ columns: ['clicks', 'impressions'] })).status, (await goes(own.id)).head]).toEqual([200, 'Campaign,Market,Clicks,Impressions'])
    // Back to a version with money in it: the same as writing it.
    await send('PATCH', `saved/${plain}`, OWNER, { query: { reportId: 'campaign', columns: ['clicks', 'cost'] } }); await send('PATCH', `saved/${plain}`, OWNER, { query: { reportId: 'campaign', columns: ['clicks'] } })
    const versions = (await ask(`/advertising/reporting/saved/${plain}/versions`, OWNER)).json as { items: Array<{ version: number; query: { columns: string[] } }> }, old = versions.items.find((v) => v.query.columns.includes('cost'))!
    expect((await send('POST', `saved/${plain}/restore`, NOBODY, { version: old.version })).status).toBe(403)
  })
  it('🔴 nor because somebody with the right adds it, to the report or to a number of their own: the mail shows what its maker may see', async () => {
    const { may, as } = await people(); await may(NOBODY)
    const rate = (await send('POST', 'custom-metrics', OWNER, { reportId: 'campaign', name: 'My rate', formula: 'clicks / impressions' })).json.id as string, report = await save(['clicks', 'cm_my_rate']), own = await mail(report, NOBODY)
    expect((await goes(own.id)).head).toBe('Campaign,Market,Clicks,My rate')
    expect((await send('PATCH', `custom-metrics/${rate}`, OWNER, { formula: 'cost / clicks' })).status).toBe(200)
    expect((await goes(own.id)).head).toBe('Campaign,Market,Clicks')
    expect((await send('PATCH', `saved/${report}`, OWNER, { query: { reportId: 'campaign', columns: ['clicks', 'cost'] } })).status).toBe(200)
    const now = await goes(own.id); expect(now.head).toBe('Campaign,Market,Clicks'); expect(now.words).toMatch(/Hidden: Spend\./)
    // "Send now" of the owner is the same mail as at its hour, not one with the rights of the owner.
    post.sent.length = 0; expect((await as('u2', () => send('POST', `schedules/${own.id}/run`, OWNER))).status).toBe(200)
    expect(String(post.sent[0]!.attachments![0]!.content).replace('\uFEFF', '').split(/\r?\n/)[0]).toBe('Campaign,Market,Clicks'); expect(post.sent[0]!.html).toMatch(/Hidden: Spend\./)
    // Two names, one id: the second would stand in the place of the first.
    expect((await send('POST', 'custom-metrics', OWNER, { reportId: 'campaign', name: 'My rate!', formula: 'cost / clicks' })).status).toBe(409)
  })
  it('🔴 link and mail ask their maker each time: who lost the right or left the business shows no money any more, until somebody with the right presses', async () => {
    const { may, leaves, as } = await people(); await may(SPEND)
    const own = await mail(await save(['clicks', 'cost']), SPEND), link = (await send('POST', 'shares', SPEND, { reportId: 'campaign', query: { reportId: 'campaign', from: '2026-02-15', to: '2026-03-20', columns: ['clicks', 'cost'] } })).json as { link: { id: string }; token: string }
    const opened = async () => { const r = ((await ask(`/advertising/reporting/public/share/${link.token}`, NOBODY)).json as { result: Run }).result; return [inRun(r).length > 0, r.rows.length > 0, r.columns.filter((c) => (c as { hidden?: boolean }).hidden).map((c) => c.id)] }
    const listed = async () => [((await ask('/advertising/reporting/schedules', OWNER)).json as any).items.find((x: any) => x.id === own.id).hidden, ((await ask('/advertising/reporting/shares', OWNER)).json as any).items.find((x: any) => x.id === link.link.id).hidden]
    expect([(await goes(own.id)).head, await opened(), await listed()]).toEqual(['Campaign,Market,Clicks,Spend', [true, true, []], [null, null]])
    // The right is taken away: both go on, without the money, and say why.
    await may(NOBODY); const gone = { numbers: ['Spend'], why: 'Test person may not see money (any more)' }
    expect([(await goes(own.id)).head, await opened(), await listed()]).toEqual(['Campaign,Market,Clicks', [false, true, ['cost']], [gone, gone]])
    await may(SPEND); expect([(await goes(own.id)).head, (await opened())[0]]).toEqual(['Campaign,Market,Clicks,Spend', true])
    // They leave the business: the mail goes on without the money, the link is over. Nobody can take it over: a new link is made in a moment.
    await leaves(); const item = async () => ((await ask('/advertising/reporting/shares', OWNER)).json as any).items.find((x: any) => x.id === link.link.id), door = async () => { const r = await ask(`/advertising/reporting/public/share/${link.token}`, NOBODY); return [r.status, r.status === 200 ? null : (r.json as any).error] }
    expect([(await goes(own.id)).head, await door()]).toEqual(['Campaign,Market,Clicks', [404, 'This link is not valid, or has expired']])
    expect(await item()).toMatchObject({ isActive: false, isExpired: true, revokedAt: null, over: 'Test person is not in this business any more' })
    expect(await as('u2', async () => (await send('POST', `shares/${link.link.id}/show-money`, OWNER)).status)).toBe(404)
    // Their account is closed: the same. They are back: it opens again.
    await people(); expect([await door(), (await item()).over]).toEqual([[200, null], undefined])
    await database.db.query(`UPDATE "UserProfile" SET status = 'suspended' WHERE id = 'u1'`); expect([await door(), (await item()).isActive]).toEqual([[404, 'This link is not valid, or has expired'], false])
    await database.db.query(`UPDATE "UserProfile" SET status = 'active' WHERE id = 'u1'`); await may(NOBODY); expect(await door()).toEqual([200, null])
    // Where nothing is hidden there is nothing to take: a harmless one of the owner stays theirs, and shows the money they add later.
    const theirs = await save(['clicks']), harmless = await as('u2', () => mail(theirs, OWNER)); expect((await send('POST', `schedules/${harmless.id}/show-money`, NOBODY)).status).toBe(200)
    await send('PATCH', `saved/${theirs}`, OWNER, { query: { reportId: 'campaign', columns: ['clicks', 'cost'] } }); expect((await goes(harmless.id)).head).toBe('Campaign,Market,Clicks,Spend')
    // "Show money here too": only who may see it, and then it is theirs.
    const press = async (p: ResolvedPermissions) => [(await send('POST', `schedules/${own.id}/show-money`, p)).status, (await send('POST', `shares/${link.link.id}/show-money`, p)).status]
    expect(await press(NOBODY)).toEqual([403, 403]); expect((await goes(own.id)).head).toBe('Campaign,Market,Clicks')
    expect(await as('u2', () => press(OWNER))).toEqual([200, 200]); expect([(await goes(own.id)).head, (await opened())[0], await listed()]).toEqual(['Campaign,Market,Clicks,Spend', true, [null, null]])
  })
  it('🔴 somebody without a login gets the table of the link and nothing more: one answer for each link that does not open, and no word of what broke inside', async () => {
    const { as } = await people(), c = database.client as any, made = async () => (await as('u2', () => send('POST', 'shares', OWNER, { reportId: 'campaign', query: { reportId: 'campaign', columns: ['clicks'] } }))).json as { link: { id: string }; token: string }
    const read = async (token: string) => { const r = await ask(`/advertising/reporting/public/share/${token}`, { isOwner: false, permissions: new Set() }); return [r.status, r.json] as [number, any] }
    const good = await made(), [status, seen] = await read(good.token); expect(status).toBe(200)
    expect([Object.keys(seen).sort(), Object.keys(seen.result).sort()]).toEqual([['expiresAt', 'label', 'reportId', 'result', 'title'], ['columns', 'rows', 'total', 'totals']])
    // Never one, taken back, over: the same.
    const no = [404, { error: 'This link is not valid, or has expired' }], back = await made(), over = await made()
    await send('DELETE', `shares/${back.link.id}`, OWNER); await inside(() => c.reportShareLink.update({ where: { id: over.link.id }, data: { expiresAt: new Date('2026-01-01T00:00:00Z') } }))
    expect([await read(`${good.token}x`), await read(back.token), await read(over.token)]).toEqual([no, no, no])
    // Something breaks: the words of it stay with us.
    const broken = await made(); await inside(() => c.reportShareLink.update({ where: { id: broken.link.id }, data: { reportId: 'secret_table' } }))
    const [code, answer] = await read(broken.token); expect([code, JSON.stringify(answer)]).toEqual([503, JSON.stringify({ error: 'This report cannot be shown now. Try again in a few minutes.' })])
    // Without a login this one read is open, and no other of Reporting.
    const may = (m: string, p: string) => permissionForRoute(m, `/api/advertising/reporting/${p}`) === PUBLIC
    expect([may('GET', 'public/share/x'), may('POST', 'public/share/x'), may('DELETE', 'public/share/x'), may('GET', 'public/other'), may('GET', 'shares'), may('GET', 'run'), may('GET', 'summary'), may('GET', 'export.csv'), may('POST', 'shares/x/show-money')]).toEqual([true, ...Array(8).fill(false)])
  })
  it('🔴 a link and a mail show ACoS and ROAS too, for their maker may see them', async () => {
    const { as } = await people(), token = (await as('u2', () => send('POST', 'shares', OWNER, { reportId: 'campaign', query: { reportId: 'campaign', from: '2026-02-15', to: '2026-03-20', columns: ['clicks', 'acos', 'roas'] } }))).json.token as string
    const r = ((await ask(`/advertising/reporting/public/share/${token}`, NOBODY)).json as { result: Run }).result; expect(inRun(r).map((x) => x.split(' ')[0])).toEqual(expect.arrayContaining(['acos', 'roas']))
    const own = await as('u2', async () => mail(await save(['clicks', 'acos', 'roas']), OWNER)); expect((await goes(own.id)).head).toBe('Campaign,Market,Clicks,ACOS,ROAS')
  })
  it('🔴 one link opens 60 times in a minute, and one address opens 60: then it says so in plain words, and after a minute it opens again', async () => {
    const { as } = await people(), made = async () => (await as('u2', () => send('POST', 'shares', OWNER, { reportId: 'campaign', query: { reportId: 'campaign', columns: ['clicks'] } }))).json.token as string, one = await made(), two = await made()
    const door = Fastify({ trustProxy: 1 }); await door.register(rateLimit, { global: true, max: 2000, timeWindow: '1 minute' })
    door.addHook('onRequest', (_request, _reply, done) => { void inside(async () => done()) })
    await door.register((await import('./advertising-intel.routes.js')).default, { prefix: '/api' }); await door.ready()
    const opens = async (token: string, address: string, path = `public/share/${token}`) => { const r = await door.inject({ method: 'GET', url: `/api/advertising/reporting/${path}`, headers: { 'x-forwarded-for': address } }); return [r.statusCode, r.headers['retry-after'], r.json().error] }
    const many = async (n: number, token: (i: number) => string, address: (i: number) => string) => { const seen = new Set<number>(); for (let i = 0; i < n; i++) seen.add((await opens(token(i), address(i)))[0] as number); return [...seen] }
    const words = 'This page was opened too often. Wait a minute, then open it again.', at = Date.now()
    try {
      // One link, from many addresses.
      expect(await many(60, () => one, (i) => `203.0.113.${i}`)).toEqual([200]); expect(await opens(one, '203.0.113.99')).toEqual([429, '60', words])
      expect((await opens(two, '203.0.113.99'))[0]).toBe(200)
      // One address that tries many keys: another reader does not feel it.
      expect(await many(60, (i) => `${'x'.repeat(40)}${i}`, () => '198.51.100.7')).toEqual([404]); expect(await opens('y'.repeat(43), '198.51.100.7')).toEqual([429, '60', words])
      expect([(await opens(two, '198.51.100.7'))[0], (await opens(two, '198.51.100.8'))[0]]).toEqual([429, 200])
      // Only this read is counted so.
      expect((await opens('', '198.51.100.7', 'coverage'))[0]).toBe(200)
      vi.setSystemTime(at + 61_000); expect([(await opens(one, '203.0.113.99'))[0], (await opens(two, '198.51.100.7'))[0]]).toEqual([200, 200])
    } finally { vi.setSystemTime(at); await door.close() }
  })
  it('🔴 a link and a mail of before, whose maker nobody wrote down, show no money until somebody with the right presses', async () => {
    const { as } = await people(), c = database.client as any, saved = await save(['clicks', 'cost'])
    const old = await inside(async () => ({ mail: (await c.reportSchedule.create({ data: { savedReportId: saved, recipients: 'reader@example.test', frequency: 'weekly', format: 'csv' } })).id as string, link: (await send('POST', 'shares', OWNER, { reportId: 'campaign', query: { reportId: 'campaign', columns: ['clicks', 'cost'] } })).json as { link: { id: string }; token: string } }))
    await inside(() => c.reportShareLink.update({ where: { id: old.link.link.id }, data: { createdBy: 'default-user', query: { reportId: 'campaign', columns: ['clicks', 'cost'], page: 1, pageSize: 50 } } }))
    const opened = async () => inRun(((await ask(`/advertising/reporting/public/share/${old.link.token}`, NOBODY)).json as { result: Run }).result).length > 0
    const before = await goes(old.mail); expect([before.head, await opened()]).toEqual(['Campaign,Market,Clicks', false]); expect(before.words).toMatch(/nobody wrote down who made it/)
    expect(((await ask('/advertising/reporting/shares', OWNER)).json as any).items.find((x: any) => x.id === old.link.link.id).hidden).toEqual({ numbers: ['Spend'], why: 'Nobody wrote down who made it' })
    expect(await as('u2', async () => [(await send('POST', `schedules/${old.mail}/show-money`, OWNER)).status, (await send('POST', `shares/${old.link.link.id}/show-money`, OWNER)).status])).toEqual([200, 200])
    expect([(await goes(old.mail)).head, await opened()]).toEqual(['Campaign,Market,Clicks,Spend', true])
    expect((await send('POST', 'shares/none/show-money', OWNER)).status).toBe(404); expect((await send('POST', 'schedules/none/show-money', OWNER)).status).toBe(404)
  })
  it('🔴 a number that a person wrote is as hidden as its parts, also when it is a plain number', async () => {
    const made = await send('POST', 'custom-metrics', OWNER, { reportId: 'campaign', name: 'Cost for each view', formula: 'cost / impressions', format: 'ratio' }); expect(made.status, JSON.stringify(made.json)).toBe(201)
    await send('POST', 'custom-metrics', OWNER, { reportId: 'campaign', name: 'Views for each click', formula: 'impressions / clicks', format: 'ratio' })
    // It stands in the mails and links of others too: nobody writes one of what they may not see, also not into one that is there.
    const views = ((await ask('/advertising/reporting/custom-metrics?reportId=campaign', OWNER)).json as { items: Array<{ id: string; name: string }> }).items.find((x) => x.name === 'Views for each click')!
    expect([(await send('POST', 'custom-metrics', NOBODY, { reportId: 'campaign', name: 'Mine', formula: 'cost * 1' })).status, (await send('PATCH', `custom-metrics/${views.id}`, NOBODY, { formula: 'cost / clicks' })).status, (await send('POST', 'custom-metrics', NOBODY, { reportId: 'campaign', name: 'Orders for each click', formula: 'orders / clicks' })).status]).toEqual([403, 403, 201])
    const of = async (as: ResolvedPermissions) => { const r = (await ask(`/advertising/reporting/run?reportId=campaign&${TIME}`, as)).json as Run & { options: { columns: Array<{ id: string; label: string }> } }, own = r.options.columns.filter((c) => /^(Cost|Views) for each/.test(c.label)), x = (await ask(`/advertising/reporting/run?reportId=campaign&${TIME}&columns=${own.map((c) => c.id).join(',')}`, as)).json as Run; return own.map((c) => [c.label, typeof x.totals?.[c.id]]).sort() }
    expect(await of(OWNER)).toEqual([['Cost for each view', 'number'], ['Views for each click', 'number']]); expect(await of(NOBODY)).toEqual([['Cost for each view', 'object'], ['Views for each click', 'number']])
  })
})
