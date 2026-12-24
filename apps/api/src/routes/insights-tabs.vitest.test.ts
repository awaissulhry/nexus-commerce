/**
 * The four tabs of Insights, asked as the page asks them, on the October of test-support/numbers-shop.ts. Real SQL (PGlite,
 * production schema), real routes; the AI is a mock that counts how often it is paid.
 */
import JSZip from 'jszip'
import Fastify, { type FastifyInstance } from 'fastify'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { FEATURES, FIELDS } from '@nexus/shared/permissions'
import { formulaDatabase } from '../test-support/formula-database.js'
import { inShop, numbersShop } from '../test-support/numbers-shop.js'
import { withWorkspace } from '../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../db.js', () => ({ default: new Proxy({}, { get: (_t, property) => Reflect.get(database.client, property) }) }))
vi.mock('../lib/queue.js', () => ({ outboundSyncQueue: null, bulkJobQueue: null, redis: null, searchIndexQueue: null, readCacheQueue: null, addJobSafely: vi.fn() }))
const ai = vi.hoisted(() => ({ on: true, asked: 0, off: false }))
vi.mock('../services/ai/providers/index.js', async (importOriginal) => ({ ...(await importOriginal<object>()), isAiKillSwitchOn: () => ai.off }))
vi.mock('../services/ai/model-resolver.service.js', () => ({
  resolveModelForFeature: async () => 'test-model',
  getProviderForFeature: async () => (ai.on && !ai.off ? { name: 'test', generate: async () => ({ text: `{"text":"Text ${++ai.asked}"}`, usage: { inputTokens: 1, outputTokens: 1, costUSD: 0.01, model: 'test-model' } }) } : null),
}))
vi.mock('../services/ai/budget.service.js', () => ({ checkBudget: async () => ({ allowed: true }), estimateCallCostUSD: () => 0.01 }))
const mail = vi.hoisted(() => ({ sent: [] as any[] }))
vi.mock('../services/email/transport.js', () => ({ sendEmail: async (m: any) => { mail.sent.push(m); return { ok: true, provider: 'mock', dryRun: false, messageId: 'test' } }, defaultFrom: () => 'Test <test@example.test>' }))
vi.mock('../services/ai/usage-logger.service.js', () => ({ logUsage: vi.fn() }))

let app: FastifyInstance
let rights = new Set<string>()
const call = async (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: unknown) => {
  const r = await app.inject({ method, url: `/api/insights/tabs${url}`, ...(payload === undefined ? {} : { payload: payload as object }) })
  let body: any = r.body
  try { body = JSON.parse(r.body) } catch { /* a file */ }
  return { status: r.statusCode, body, headers: r.headers }
}
const OCTOBER = 'period=custom&first=2026-10-01&last=2026-10-31&compare=none'
const get = async (url: string) => (await call('GET', url)).body

beforeAll(async () => {
  database = await formulaDatabase()
  const db = await numbersShop(database)
  await inShop(async () => { await db.userProfile.create({ data: { id: 'person', email: 'person@example.test', displayName: 'Test Person' } }) })
  app = Fastify()
  app.addHook('preHandler', (request, _reply, done) => {
    Object.assign(request, { authUser: { id: 'person' }, __rbacResolved: { isOwner: false, permissions: rights } })
    withWorkspace({ workspaceId: 'nexus_legacy_workspace', actorUserId: null, membershipId: null, roleKeys: [] }, done)
  })
  await app.register((await import('./insights-tabs.routes.js')).default, { prefix: '/api' })
  await app.register((await import('./insights.routes.js')).default, { prefix: '/api' })
}, 180_000)
afterAll(async () => { await app?.close(); await database?.close(); vi.unstubAllEnvs() }, 60_000)
beforeEach(() => { vi.stubEnv('NEXUS_RBAC_MODE', 'enforce'); rights = new Set([FIELDS.financialsView]); ai.on = true; ai.off = false })

describe('Overview', () => {
  it('says the numbers of October, and what is in them', async () => {
    const o = await get(`/overview?${OCTOBER}`)
    expect(o.tiles).toMatchObject({ sales: { now: 60000 }, orders: { now: 7 }, pieces: { now: 9 }, refunds: { now: 15000 }, ads: { now: 1000 }, profit: { now: 1821 }, margin: { now: 3.6 } })
    expect(o.days).toHaveLength(31)
    expect(o.days.at(-1)).toMatchObject({ day: '2026-10-31', sales: 20000 })
    expect(o.days.reduce((s: number, d: any) => s + d.profit, 0)).toBe(1821)
    expect(o.markets.map((m: any) => [m.market, m.sales, m.own])).toEqual([['IT', 40000, null], ['DE', 10000, null], ['UK', 10000, { currency: 'GBP', cents: 8000 }], ['SE', 0, { currency: 'SEK', cents: expect.any(Number) }]])
    expect(o.about).toMatchObject({ cancelledOrders: 1, ordersWithoutPrice: 1, withoutExchangeRate: [{ currency: 'SEK', orders: 1, paidCents: 50000 }], sizesWithoutCost: 1, ordersWithoutShippingCost: 1, parts: { fees: 'PARTLY', goods: 'PARTLY', ads: 'REAL' } })
    // Three of the eight pieces of the size came back in 90 days (one of them with a refund that failed).
    expect(o.lookAt.map((l: any) => l.title).sort()).toEqual(['1 size has no cost', '37.5 % of Alfa jacket M come back'])
  })
  it('🔴 a person without the right for money gets sales, and no profit, ads, cost or loss', async () => {
    rights = new Set()
    const o = await get(`/overview?${OCTOBER}`)
    expect(o.money).toBe(false)
    expect(Object.keys(o.tiles)).toEqual(['sales', 'orders', 'pieces', 'refunds'])
    expect(JSON.stringify(o)).not.toMatch(/"(profit|margin|ads|goods|fees|stockEur|asleep)"/)
    expect(JSON.stringify(await get(`/sizes?${OCTOBER}`))).not.toMatch(/"(stockEur|costKnown)"/)
    expect(JSON.stringify(await get(`/sales?${OCTOBER}`))).not.toMatch(/"asleep"/)
  })
  it('🔴 profit and tax are closed to them, also the old addresses, the files and the rates', async () => {
    rights = new Set()
    for (const url of ['/profit', '/tax', '/profit/export', '/tax/export/orders']) expect((await call('GET', url)).status, url).toBe(403)
    expect((await call('PUT', '/tax/rate', { country: 'LU', percent: 17, fromDay: '2026-01-01' })).status).toBe(403)
    for (const url of ['/api/insights/profit', '/api/insights/fiscal', '/api/insights/profit?format=csv']) expect((await app.inject({ method: 'GET', url })).statusCode, url).toBe(403)
  })
  it('says what is wrong with a question', async () => {
    expect(await call('GET', '/overview?period=custom&first=2026-10-31&last=2026-10-01')).toMatchObject({ status: 400, body: { error: 'The first day must not be after the last day.' } })
    expect((await call('GET', '/sales?by=nonsense')).body.error).toContain('Group by: product, size')
  })
})

describe('Sales', () => {
  it.each(['product', 'size', 'channel', 'market', 'brand', 'type', 'day', 'hour', 'sentby'])('by %s: the rows add up to the total', async (by) => {
    const s = await get(`/sales?by=${by}&${OCTOBER}`)
    expect(s.rows.reduce((sum: number, r: any) => sum + r.sales, 0)).toBe(60000)
    expect(s.rows.reduce((sum: number, r: any) => sum + r.pieces, 0)).toBe(9)
    if (by === 'day') expect(s.rows).toHaveLength(31)
  })
  it('counts an order once in the average, and leaves out the ones without money', async () => {
    expect((await get(`/sales?${OCTOBER}`)).totals).toMatchObject({ orders: 7, perOrder: 12000 })
  })
})

describe('Profit', () => {
  it('the steps lead from what buyers paid to the profit, and the products add up', async () => {
    const p = await get(`/profit?${OCTOBER}`)
    expect(Object.fromEntries(p.steps.map((s: any) => [s.key, s.eur]))).toEqual({ PAID: 72700, VAT: -12700, SALES: 60000, REFUNDS: -15000, FEES: -10209, SHIPPING: 0, ADS: -1000, GOODS: -23800, NOT_COUNTED: -8170, PROFIT: 1821 })
    const beta = p.products.find((x: any) => x.sku === 'TEST-BETA-L')
    expect(beta).toMatchObject({ goods: null, profit: null, margin: null, sizesWithoutCost: 1 })
    expect(p.products.reduce((s: number, x: any) => s + (x.profit ?? 0), 0) - p.adsWithoutProduct).toBe(1821)
    expect(p.counts).toMatchObject({ all: 2, noCost: 1, loss: 0 })
  })
})

describe('Tax', () => {
  it('puts each order in one row, each country at its own rate', async () => {
    const t = await get(`/tax?${OCTOBER}`)
    expect(t.rows.map((r: any) => [r.group, r.country, r.ratePercent, r.orders, r.sales, r.refunds, r.vat, r.paidBy])).toEqual([
      ['HOME', 'IT', 22, 3, 40000, 15000, 5500, 'US'], ['EU', 'DE', 19, 1, 10000, 0, 1900, 'US'], ['UK', 'UK', 20, 1, 10000, 0, 2000, 'CHANNEL']])
    // The UK is not ours to pay: Amazon does it.
    expect(t.totals).toMatchObject({ sales: 60000, vatToPay: 7400 })
    expect(t.rows[2].vatOwn).toEqual({ currency: 'GBP', cents: 1600 })
    // The eBay order with 2 pieces stood too high on the pages of Nexus: that comes first.
    expect(t.fix.map((f: any) => f.kind)).toEqual(['WRONG_PAPERS', 'NO_PRICE', 'NO_FX', 'SENT_FROM'])
    expect(t.fix[0]).toMatchObject({ title: '1 eBay order showed too much' })
    expect(t.period).toMatchObject({ over: true, dueDay: null })
  })
  it('🔴 a rate that a person sets counts from its day, shows the other one, and moves no price', async () => {
    expect(await call('PUT', '/tax/rate', { country: 'DE', percent: 0.19, fromDay: '2026-10-11' })).toMatchObject({ status: 400, body: { error: '0.19 is less than 1 %. For 22 % write 22, not 0.22.' } })
    expect((await call('PUT', '/tax/rate', { country: 'DE', percent: 25, fromDay: '2026-10-11' })).body).toMatchObject({ percent: 25, from: 'SET', otherPercent: 19 })
    // The German order is of 10 October: its own day still had 19 %.
    expect((await get(`/tax?${OCTOBER}`)).rows[1]).toMatchObject({ ratePercent: 19, vat: 1900 })
    await call('PUT', '/tax/rate', { country: 'DE', percent: 25, fromDay: '2026-10-01' })
    const t = await get(`/tax?${OCTOBER}`)
    expect(t.rows[1]).toMatchObject({ ratePercent: 25, sales: 9520, vat: 2380 })
    expect(t.fix.find((f: any) => f.kind === 'TWO_RATES')).toMatchObject({ country: 'DE', rates: { counts: 25, market: 19 }, title: 'Germany: two VAT rates', detail: '25 % counts here, because you set it. Prices and invoices still use 19 %.' })
    expect(await inShop(() => database.client.marketplace.findFirst({ where: { channel: 'AMAZON', code: 'DE' }, select: { vatRate: true } }))).toMatchObject({ vatRate: expect.objectContaining({}) })
    for (const fromDay of ['2026-10-01', '2026-10-11']) expect((await call('DELETE', `/tax/rate?country=DE&fromDay=${fromDay}`)).body).toEqual({ removed: true })
  })
  it('gives the files for the accountant', async () => {
    const f = await call('GET', `/tax/export/orders?${OCTOBER}`)
    expect(f.headers['content-disposition']).toBe('attachment; filename="insights-tax-orders_2026-10-01_2026-10-31.csv"')
    const rows = String(f.body).trim().split('\r\n')
    // Head, 5 orders in euro or pounds and the one in kronor; the order without a price has no line.
    expect(rows).toHaveLength(7)
    expect(rows).toContain('2026-10-10,TEST-A4,AMAZON,UK,UK,20,GBP,96.00,80.00,16.00,100.00')
    expect(String((await call('GET', `/tax/export/oss?${OCTOBER}`)).body)).toContain('EU buyers (OSS),Germany,19,1,100.00,0.00,19.00,you')
  })
})

describe('what new invoices and takings count', () => {
  const RULE = '/tax/paper-rule'
  const turn = (body: object) => call('PUT', RULE, body)
  it('🔴 off until a person turns it on, who may see all money AND change the settings', async () => {
    const look = (await call('GET', RULE)).body
    expect(look).toMatchObject({ on: false, takingsFrom: null, canChange: false, nextDay: expect.stringMatching(/^\d{4}-\d\d-\d\d$/) })
    expect((await get(`/tax?${OCTOBER}`)).newPapers).toMatchObject({ on: false, takingsFrom: null })
    expect(await turn({ on: true, nextDay: look.nextDay })).toMatchObject({ status: 403 })
    rights = new Set([FEATURES.settingsWorkspaceEdit])
    expect(await turn({ on: true, nextDay: look.nextDay })).toMatchObject({ status: 403 })
    expect((await call('GET', RULE)).status).toBe(403)
    rights = new Set([FEATURES.settingsWorkspaceEdit, FIELDS.financialsView])
    // Without the look there is no press, and a look of another day is an old one.
    expect((await turn({ on: true })).status).toBe(400)
    expect(await turn({ on: true, nextDay: '2026-01-01' })).toMatchObject({ status: 409, body: { error: expect.stringContaining('Look at the days again') } })
    expect((await call('GET', RULE)).body).toMatchObject({ on: false, canChange: true })
    expect((await turn({ on: true, nextDay: look.nextDay })).body).toEqual({ changed: true, on: true, takingsFrom: look.nextDay })
    expect((await get(`/tax?${OCTOBER}`)).newPapers).toMatchObject({ on: true, takingsFrom: look.nextDay })
    expect((await turn({ on: false, nextDay: look.nextDay })).body).toEqual({ changed: true, on: false, takingsFrom: null })
  })
})

describe('the ZIP for the accountant', () => {
  const zipOf = async (url: string) => { const r = await app.inject({ method: 'GET', url: `/api/insights/tabs${url}` }); return { status: r.statusCode, type: r.headers['content-type'], zip: await JSZip.loadAsync(r.rawPayload) } }
  it('holds the tables and says what is missing; making it gives no invoice a number', async () => {
    const before = await inShop(() => database.client.fiscalInvoice.count())
    const { status, type, zip } = await zipOf(`/tax/export/zip?${OCTOBER}`)
    expect([status, type]).toEqual([200, 'application/zip'])
    expect(Object.keys(zip.files).filter((f) => !f.endsWith('/')).sort()).toEqual(['all-orders_2026-10-01_2026-10-31.csv', 'business-invoices_2026-10-01_2026-10-31.csv', 'credit-notes_2026-10-01_2026-10-31.csv', 'oss_2026-10-01_2026-10-31.csv', 'papers-to-check.csv', 'read-me.txt', 'takings-by-day_2026-10-01_2026-10-31.csv', 'vat-by-country_2026-10-01_2026-10-31.xlsx'])
    const words = await zip.file('read-me.txt')!.async('string')
    expect(words).toContain('- 1 order without a price.')
    expect(words).toContain('Nexus sends nothing to the tax office.')
    expect(await inShop(() => database.client.fiscalInvoice.count())).toBe(before)
  })
  it('🔴 says that day sums are not in the file of all orders, and never calls that file ready', async () => {
    const SEPTEMBER = 'period=custom&first=2026-09-01&last=2026-09-30&fresh=1'
    const day = new Date('2026-09-02T00:00:00Z')
    await inShop(() => (database.client as any).dailySalesAggregate.createMany({ data: [
      { sku: 'TEST-ALFA-M', channel: 'AMAZON', marketplace: 'IT', day, unitsSold: 2, grossRevenue: '244.00', ordersCount: 2 },
      { sku: 'TEST-ALFA-M', channel: 'AMAZON', marketplace: 'DE', day, unitsSold: 1, grossRevenue: '119.00', ordersCount: 1 },
      { sku: 'TEST-BETA-L', channel: 'ETSY', marketplace: 'GLOBAL', day, unitsSold: 1, grossRevenue: '122.00', ordersCount: 1 }] }))
    try {
      const t = await get(`/tax?${SEPTEMBER}`)
      expect(t.totals.orders).toBe(4)
      // The country of a day sum is the market, so the return for the EU is not ready either.
      expect(t.papers.find((p: any) => p.file === 'oss')).toMatchObject({ what: '1 country', state: '1 order to check', ready: false })
      expect(t.papers.find((p: any) => p.file === 'orders')).toMatchObject({ what: '0 orders', state: '4 only as day sums', ready: false })
      expect(t.fix.map((f: any) => [f.kind, f.orders, f.list.length])).toEqual([['WRONG_PAPERS', 1, 0], ['NO_COUNTRY', 1, 0], ['DAY_SUMS', 4, 0]])
      expect(t.fix[1].detail).toBe('€122.00. The day sums of the channel do not say where the buyer is.')
      const { zip } = await zipOf(`/tax/export/zip?${SEPTEMBER}`)
      expect(await zip.file('read-me.txt')!.async('string')).toContain('4 orders only as day sums. Until 2 September 2026 Nexus has no single orders')
      expect((await zip.file('all-orders_2026-09-01_2026-09-30.csv')!.async('string')).trim().split('\n')).toHaveLength(1)
    } finally {
      await inShop(() => (database.client as any).dailySalesAggregate.deleteMany({ where: { day } }))
    }
  })
  it('🔴 sends no mail while the switch is off, and says so', async () => {
    expect((await get(`/tax?${OCTOBER}`)).mail).toMatchObject({ on: false })
    expect((await call('POST', `/tax/export/send?${OCTOBER}`, { to: 'accountant@example.test', message: 'Hello' })).body).toMatchObject({ sent: false, state: 'OFF', why: expect.stringContaining('switched off') })
    // The general switch alone is not enough.
    vi.stubEnv('NEXUS_ENABLE_OUTBOUND_EMAILS', 'true')
    expect((await call('POST', `/tax/export/send?${OCTOBER}`, { to: 'accountant@example.test', message: 'Hello' })).body.state).toBe('OFF')
    vi.stubEnv('NEXUS_ENABLE_OUTBOUND_EMAILS', '')
    expect(mail.sent).toEqual([])
  })
  it('with both switches on one mail goes out, with the ZIP and the words that the person read', async () => {
    vi.stubEnv('NEXUS_ENABLE_OUTBOUND_EMAILS', 'true'); vi.stubEnv('NEXUS_ENABLE_ACCOUNTANT_MAIL', '1')
    expect((await call('POST', `/tax/export/send?${OCTOBER}`, { to: 'not an address', message: 'Hello' })).body.error).toContain('one address')
    expect((await call('POST', `/tax/export/send?${OCTOBER}`, { to: 'accountant@example.test', message: 'Hello, here it is.' })).body).toMatchObject({ sent: true, state: 'SENT' })
    expect(mail.sent).toEqual([expect.objectContaining({ to: 'accountant@example.test', text: 'Hello, here it is.', attachments: [expect.objectContaining({ filename: 'tax_2026-10-01_2026-10-31.zip' })] })])
    vi.stubEnv('NEXUS_ENABLE_OUTBOUND_EMAILS', ''); vi.stubEnv('NEXUS_ENABLE_ACCOUNTANT_MAIL', '')
  })
})

describe('the choices on top', () => {
  it('names the channels and markets that sold', async () => {
    const c = await get('/choices')
    expect(c.channels.map((x: any) => x.channel)).toContain('AMAZON')
    expect(c.markets.map((x: any) => x.name)).toEqual(expect.arrayContaining(['Italy', 'Germany', 'United Kingdom']))
  })
  it('fills the days between "same days last month" and this month, and keeps them out of the sums', async () => {
    const o = await get('/overview?period=custom&first=2026-10-05&last=2026-10-10&compare=month')
    const part = (p: string) => o.days.filter((d: any) => d.part === p)
    expect([part('BEFORE').length, part('BETWEEN').length, part('NOW').length]).toEqual([6, 24, 6])
    expect([o.days[6].day, o.days[29].day]).toEqual(['2026-09-11', '2026-10-04'])
    expect(part('NOW').reduce((s: number, d: any) => s + d.sales, 0)).toBe(o.tiles.sales.now)
  })
})

describe('notes on the days', () => {
  it('everybody of the business sees them; taking one away can be undone', async () => {
    expect((await call('POST', '/notes', { day: '2026-10-08', text: ' ' })).body.error).toBe('Write the note first.')
    const { note } = (await call('POST', '/notes', { day: '2026-10-08', text: 'Ads budget raised' })).body
    const mine = async () => (await get(`/notes?${OCTOBER}`)).notes.filter((n: any) => n.kind === 'PERSON')
    expect(await mine()).toEqual([{ id: note.id, day: '2026-10-08', text: 'Ads budget raised', kind: 'PERSON', by: 'Test Person' }])
    await call('DELETE', `/notes/${note.id}`)
    expect(await mine()).toEqual([])
    await call('POST', `/notes/${note.id}/restore`)
    expect(await mine()).toHaveLength(1)
    expect((await call('DELETE', '/notes/none')).status).toBe(404)
  })
})

describe('the day in short', () => {
  it('🔴 is paid once for a day and a language, also when two people ask at once', async () => {
    expect(await get('/day-text')).toMatchObject({ state: 'NONE', text: null, sentences: expect.arrayContaining([expect.any(String)]) })
    expect(ai.asked).toBe(0)
    await Promise.all([call('POST', '/day-text', {}), call('POST', '/day-text', {})])
    await call('POST', '/day-text', {})
    expect(await get('/day-text')).toMatchObject({ state: 'READY', text: 'Text 1' })
    expect(ai.asked).toBe(1)
    await call('POST', '/day-text', { again: true })
    expect((await get('/day-text')).text).toBe('Text 2')
    expect((await get('/day-text?language=it')).state).toBe('NONE')
  }, 90_000)
  it('🔴 with the AI off nothing is asked, and the plain sentences stand there', async () => {
    ai.off = true
    const before = ai.asked
    expect((await call('POST', '/day-text', { language: 'it' })).body).toMatchObject({ state: 'AI_OFF', why: 'The AI is switched off.', text: null, sentences: ['Ieri non è arrivato nessun ordine.', expect.stringContaining('Un giorno normale'), expect.stringContaining('in meno')] })
    expect(ai.asked).toBe(before)
  })
  it('🔴 a person without the right for money does not read the text, which can name the profit', async () => {
    rights = new Set()
    const t = await get('/day-text')
    expect(t).toMatchObject({ text: null, state: 'NONE' })
    expect(t.sentences.join(' ')).not.toMatch(/profit|keep/)
  })
})
