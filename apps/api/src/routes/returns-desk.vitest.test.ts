/**
 * Returns, the new pages: what waits (counts and rows are one), the station (goods, stock, money, note in one press), pay with a
 * question and a key, swap, claims, rules. Real SQL (PGlite, production schema) and the real routes; no channel, carrier or buyer
 * is ever reached: eBay is a mock, all switches of the channels are off unless a test opens one.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FastifyInstance } from 'fastify'
import type { AllReturns, CheckDone, ClaimsView, FindAnswer, PayQuestion, ReturnRules, ReturnsToDo, ReturnWindow, StationToday, StationView, SwapQuestion, WhyView } from '@nexus/shared/returns'
import { formulaDatabase } from '../test-support/formula-database.js'
import { inside, noQueue, PERSON, returnsApp, returnsShop, sizedJacket } from '../test-support/returns-app.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../db.js', () => ({ default: new Proxy({}, { get: (_t, property) => Reflect.get(database.client, property) }) }))
vi.mock('../lib/queue.js', () => noQueue(() => vi.fn()))
const ebay = vi.hoisted(() => ({ sent: [] as Array<{ url: string; body: any }>, answer: (() => new Response(JSON.stringify({ refundId: '900', refundStatus: 'PENDING' }), { status: 200 })) as () => Response, order: (() => ({ paymentSummary: { refunds: [] } })) as () => unknown, returns: [] as Array<{ url: string; body: any }>, returnAnswer: 200 }))
vi.mock('../services/connection-resolver.service.js', async (importOriginal) => ({ ...(await importOriginal<object>()), tryResolveConnection: async () => ({ id: 'test-ebay' }) }))
vi.mock('../services/ebay-auth.service.js', () => ({ ebayAuthService: { getValidToken: async () => 'token' }, EbayAuthService: class {} }))
vi.mock('../services/cx/connectors/ebay/client.js', async (importOriginal) => ({ ...(await importOriginal<object>()), ebayFetch: async (_id: string, url: string, opts: { body: string }) => { ebay.sent.push({ url, body: JSON.parse(opts.body) }); return ebay.answer() } }))
vi.mock('../services/ebay-orders.service.js', () => ({ fetchEbayOrderById: async () => ebay.order() }))
vi.mock('../services/gateway/gateway.js', async (importOriginal) => ({ ...(await importOriginal<object>()), gatewayFetch: async (r: { url: string; body: string | null }) => { ebay.returns.push({ url: r.url, body: r.body ? JSON.parse(r.body) : null }); return new Response(ebay.returnAnswer === 200 ? '{}' : JSON.stringify({ error: [{ message: 'Not possible now' }] }), { status: ebay.returnAnswer }) } }))
vi.mock('../services/credit-note.service.js', () => ({ assignCreditNoteNumber: vi.fn(async () => null) }))

const { deliverStep } = await import('../services/returns/desk/channel-steps.js')
const { swapsTick } = await import('../services/returns/desk/swap.js')
const { findClaims } = await import('../services/returns/desk/claims.js')
const { returnTabs, returnsNumber } = await import('../services/returns/desk/read.js')

vi.setConfig({ testTimeout: 30_000 })
let app: FastifyInstance
let http: Awaited<ReturnType<typeof returnsApp>>
let shop: Awaited<ReturnType<typeof returnsShop>>
let press = 0
const D = '/returns/desk'
const get = async <T>(path: string): Promise<T> => { const r = await http.get(`${D}${path}`); expect(r.status, `${path}: ${JSON.stringify(r.body).slice(0, 300)}`).toBe(200); return r.body as T }
const post = (path: string, body: unknown = {}, key: string | null = `key-${++press}`) => http.send('POST', `${D}${path}`, body, key ? { 'idempotency-key': key } : {})
const hours = (n: number) => new Date(Date.now() - n * 3_600_000)
const stockOf = (size: string) => inside(async () => { const l = await shop.db.stockLevel.findFirstOrThrow({ where: { productId: `jacket-${size}` } }); return { quantity: l.quantity, free: l.available } })
/** An order of one jacket M, and its return. */
async function jacketReturn(channel: string, data: Record<string, unknown> = {}, order: Record<string, unknown> = {}, item: Record<string, unknown> = {}) {
  const key = ++press
  const made = await shop.order({ channel, totalPrice: '100.00', items: { create: [{ id: `jl-${key}`, sku: 'TEST-JACKET-M', productId: 'jacket-M', quantity: 1, price: '100.00' }] }, ...order })
  const id = await shop.ret(made, { reason: 'too small', status: 'RECEIVED', receivedAt: hours(3), arrivalFrom: 'US', authorizedAt: hours(90), requestedAt: hours(95), ...data }, { sku: 'TEST-JACKET-M', productId: 'jacket-M', orderItemId: `jl-${key}`, conditionGrade: null, ...item })
  return { id, order: made, itemId: (await shop.row(id)).items[0].id }
}
const oneGrade = (itemId: string, grade: string, more: object = {}) => ({ pieces: [{ itemId, grade }], ...more })

beforeAll(async () => {
  process.env.NEXUS_ENABLE_EBAY_REFUND = 'true'
  database = await formulaDatabase()
  shop = await returnsShop(database)
  await sizedJacket(database, { M: 5, L: 2, XL: 0 })
  http = await returnsApp({ desk: true })
  app = http.app
}, 180_000)
afterAll(async () => { delete process.env.NEXUS_ENABLE_EBAY_REFUND; delete process.env.NEXUS_ENABLE_EBAY_RETURN_ACTIONS; await app?.close(); await database?.close() }, 60_000)
beforeEach(() => { ebay.sent.length = 0; ebay.returns.length = 0; ebay.returnAnswer = 200; ebay.answer = () => new Response(JSON.stringify({ refundId: '900', refundStatus: 'PENDING' }), { status: 200 }); ebay.order = () => ({ paymentSummary: { refunds: [] } }) })

describe('Scan in: "Done" does everything the page said, once', () => {
  it('🔴 new goods go into stock, the money goes back, and a second press with the same key does nothing', async () => {
    const { id, itemId, order } = await jacketReturn('EBAY')
    const view = await get<StationView>(`/${id}/station`)
    expect(view.grades.find((g) => g.grade === 'NEW')).toMatchObject({ place: 'SELLABLE', toPay: { cents: 10000, currency: 'EUR' }, done: 'Done, pay €100.00' })
    // "Ask me": nothing is picked, so Enter does not pay.
    expect(view.pay).toMatchObject({ mode: 'NOW', picked: false, held: null })
    const body = oneGrade(itemId, 'NEW', { pay: 'NOW', expect: 10000 })
    const first = await post(`/${id}/check`, body, 'same-press')
    const second = await post(`/${id}/check`, body, 'same-press')
    expect(first.status).toBe(200)
    expect((first.body as CheckDone).done.map((d) => [d.part, d.ok])).toEqual([['goods', true], ['stock', true], ['money', true]])
    expect(second.body.checkId).toBe(first.body.checkId)
    expect(ebay.sent).toHaveLength(1)
    expect(ebay.sent[0].url).toContain(encodeURIComponent(order.number))
    expect((await stockOf('M')).quantity).toBe(6)
    expect(await shop.row(id)).toMatchObject({ status: 'REFUNDED', refunds: [{ amountCents: 10000, channelStatus: 'POSTED', currencyCode: 'EUR' }] })
  })

  it('🔴 without a key nothing is done', async () => {
    const { id, itemId } = await jacketReturn('EBAY')
    expect(await post(`/${id}/check`, oneGrade(itemId, 'NEW'), null)).toMatchObject({ status: 400, body: { code: 'KEY_REQUIRED' } })
    expect((await shop.row(id)).inspectedAt).toBeNull()
  })

  it('🔴 damaged goods never go into stock, and the amount on the button is the amount that leaves', async () => {
    const before = (await stockOf('M')).quantity
    const { id, itemId } = await jacketReturn('EBAY')
    expect(await post(`/${id}/check`, { pieces: [{ itemId, grade: 'DAMAGED', place: 'SELLABLE' }] })).toMatchObject({ status: 400, body: { code: 'NOT_FOR_STOCK' } })
    // The page showed 50 % off; the answer of the server is asked again with the same number.
    const wrong = await post(`/${id}/check`, oneGrade(itemId, 'DAMAGED', { pay: 'NOW', expect: 10000 }))
    expect((wrong.body as CheckDone).done.find((d) => d.part === 'money')).toMatchObject({ ok: false, words: expect.stringContaining('€50.00') })
    expect(ebay.sent).toEqual([])
    expect(await post(`/${id}/pay`, { expect: 5000 })).toMatchObject({ status: 200, body: { channelOutcome: 'OK' } })
    expect((await stockOf('M')).quantity).toBe(before)
    expect((await shop.row(id)).items[0]).toMatchObject({ conditionGrade: 'DAMAGED', disposition: 'REFURBISH' })
  })

  it('🔴 the wrong thing in the box: no stock, no money, a claim is made ready for Amazon', async () => {
    const before = (await stockOf('M')).quantity
    const { id, itemId } = await jacketReturn('AMAZON', {}, { fulfillmentMethod: 'MFN' })
    expect(await post(`/${id}/check`, { pieces: [{ itemId, odd: 'NOT_OURS', note: 'A blue shirt' }], pay: 'NOW', expect: 10000 })).toMatchObject({ status: 409 })
    const done = (await post(`/${id}/check`, { pieces: [{ itemId, odd: 'NOT_OURS', note: 'A blue shirt' }] })).body as CheckDone
    expect(done.done.map((d) => d.part)).toEqual(['goods', 'stock', 'claim'])
    expect(done.row).toMatchObject({ step: 'look', goods: { words: 'Wrong item inside' } })
    expect((await stockOf('M')).quantity).toBe(before)
    // Not even by the old door.
    expect(await http.send('POST', `/fulfillment/returns/${id}/restock`)).toMatchObject({ status: 409 })
    const claims = await get<ClaimsView>('/claims?state=early')
    expect(claims.rows.find((c) => c.returnId === id)).toMatchObject({ kind: 'SAFET', amount: { cents: 10000 } })
  })

  it('🔴 Undo takes grade and stock back, never money; and a check can be made again', async () => {
    const before = (await stockOf('M')).quantity
    const { id, itemId } = await jacketReturn('SHOPIFY')
    const { checkId } = (await post(`/${id}/check`, oneGrade(itemId, 'NEW'))).body as CheckDone
    expect((await stockOf('M')).quantity).toBe(before + 1)
    expect((await post(`/${id}/check/undo`, { checkId: 'another' })).status).toBe(409)
    expect(await post(`/${id}/check/undo`, { checkId })).toMatchObject({ status: 200 })
    expect((await stockOf('M')).quantity).toBe(before)
    expect(await shop.row(id)).toMatchObject({ status: 'RECEIVED', restockedAt: null, inspectedAt: null, items: [{ conditionGrade: null }] })
    expect((await post(`/${id}/check`, oneGrade(itemId, 'GOOD'))).status).toBe(200)
    expect((await stockOf('M')).quantity).toBe(before)
    expect((await shop.row(id)).items[0].disposition).toBe('SECOND_QUALITY')
  })

  it('two pieces of one line, two grades: each its own place', async () => {
    const order = await shop.order({ channel: 'SHOPIFY', totalPrice: '200.00', items: { create: [{ id: 'two-line', sku: 'TEST-JACKET-M', productId: 'jacket-M', quantity: 2, price: '100.00' }] } })
    const id = await shop.ret(order, { receivedAt: hours(1), arrivalFrom: 'US' }, { sku: 'TEST-JACKET-M', productId: 'jacket-M', orderItemId: 'two-line', quantity: 2, conditionGrade: null })
    const itemId = (await shop.row(id)).items[0].id
    const before = (await stockOf('M')).quantity
    expect((await post(`/${id}/check`, { pieces: [{ itemId, pieces: 1, grade: 'NEW' }, { itemId, pieces: 1, grade: 'UNUSABLE' }] })).status).toBe(200)
    expect((await shop.row(id)).items.map((i) => [i.quantity, i.conditionGrade, i.disposition]).sort()).toEqual([[1, 'NEW', 'SELLABLE'], [1, 'UNUSABLE', 'SCRAP']])
    expect((await stockOf('M')).quantity).toBe(before + 1)
  })

  it('today counts what was checked, and knows how many wait', async () => {
    const today = await get<StationToday>('/today')
    expect(today.checked).toBeGreaterThanOrEqual(5)
    expect(today.waiting).toBe(today.tabs.check)
    expect(today.done[0].name).toBe('Test touring jacket')
  })
})

describe('one question before money leaves', () => {
  it('🔴 paid, already back and left; the second refund is held', async () => {
    const { id, itemId } = await jacketReturn('EBAY', {}, { totalPrice: '105.90', ebayMetadata: null })
    await post(`/${id}/check`, oneGrade(itemId, 'NEW'))
    const ask = (await post(`/${id}/pay-question`, {}, null)).body as PayQuestion
    expect(ask).toMatchObject({ where: 'HERE', held: null, paid: 10590, already: 0, currency: 'EUR' })
    expect(ask.now + ask.left!).toBe(10590)
    const off = (await post(`/${id}/pay-question`, { offPercent: 20 }, null)).body as PayQuestion
    expect(off.now).toBe(Math.round(ask.now * 0.8))
    expect(await post(`/${id}/pay`, { expect: ask.now, offPercent: 20 })).toMatchObject({ status: 409, body: { code: 'AMOUNT_CHANGED' } })
    expect(await post(`/${id}/pay`, { expect: 1, offPercent: 60 })).toMatchObject({ status: 409, body: { code: 'TOO_MUCH_OFF' } })
    expect(ebay.sent).toEqual([])
    expect(await post(`/${id}/pay`, { expect: off.now, offPercent: 20 })).toMatchObject({ status: 200 })
    expect(await post(`/${id}/pay`, { expect: off.now, offPercent: 20 })).toMatchObject({ status: 409, body: { code: 'HELD', error: expect.stringContaining('paid back already') } })
    expect(ebay.sent).toHaveLength(1)
    const window = await get<ReturnWindow>(`/${id}`)
    expect(window.row.money).toMatchObject({ words: 'Paid back' })
    expect(window.money.history).toHaveLength(1)
  })

  it('🔴 in the money of the order: pounds stay pounds', async () => {
    const { id, itemId } = await jacketReturn('EBAY', { marketplace: 'UK' }, { currencyCode: 'GBP', marketplace: 'UK', totalPrice: '80.00', items: { create: [{ id: 'gbp-line', sku: 'TEST-JACKET-M', productId: 'jacket-M', quantity: 1, price: '80.00' }] } }, { orderItemId: 'gbp-line' })
    await post(`/${id}/check`, oneGrade(itemId, 'NEW'))
    expect((await post(`/${id}/pay-question`, {}, null)).body).toMatchObject({ currency: 'GBP', now: 8000, title: expect.stringContaining('£80.00') })
    await post(`/${id}/pay`, { expect: 8000 })
    expect(JSON.stringify(ebay.sent[0].body)).toContain('GBP')
    expect((await shop.row(id)).refunds[0].currencyCode).toBe('GBP')
  })

  it('🔴 a typed amount is never more than what is left, also when the channel sent no total', async () => {
    const typed = async (id: string, itemId: string, cents: number) => (await post(`/${id}/pay-question`, { pieces: [{ itemId, cents }] }, null)).body as PayQuestion
    // No total: the lines say what was paid at most.
    const a = await jacketReturn('EBAY', {}, { totalPrice: '0.00' })
    await post(`/${a.id}/check`, oneGrade(a.itemId, 'NEW'))
    expect(await typed(a.id, a.itemId, 25000)).toMatchObject({ held: null, now: 10000, paid: 10000, left: 0, warn: expect.stringContaining('Only €100.00 is left') })
    expect(await post(`/${a.id}/pay`, { pieces: [{ itemId: a.itemId, cents: 25000 }], expect: 25000 })).toMatchObject({ status: 409, body: { code: 'AMOUNT_CHANGED', now: 10000 } })
    // Past the question, by the door of every refund (issue-refund.service.ts, under the lock of the order).
    for (const more of [{}, { skipChannelPush: true }]) expect(await http.send('POST', `/fulfillment/returns/${a.id}/refund`, { refundCents: 10001, ...more })).toMatchObject({ status: 400, body: { code: 'OVER_REFUNDABLE', refundableCents: 10000 } })
    expect(await post(`/${a.id}/paid`, { cents: 10001 })).toMatchObject({ status: 400, body: { code: 'OVER_REFUNDABLE' } })
    // Neither a total nor a price: nothing can go back, and it says why.
    const b = await jacketReturn('EBAY', {}, { totalPrice: '0.00', items: { create: [{ id: 'no-price', sku: 'TEST-JACKET-M', productId: 'jacket-M', quantity: 1, price: '0.00' }] } }, { orderItemId: 'no-price' })
    await post(`/${b.id}/check`, oneGrade(b.itemId, 'NEW'))
    expect(await typed(b.id, b.itemId, 500)).toMatchObject({ held: expect.stringContaining('no total'), paid: null })
    expect(await http.send('POST', `/fulfillment/returns/${b.id}/refund`, { refundCents: 1 })).toMatchObject({ status: 400, body: { code: 'NO_TOTAL' } })
    expect(ebay.sent).toEqual([])
  })

  it('🔴 Amazon: Nexus pays nothing there; "I have paid it" is a person\'s word until Amazon shows it', async () => {
    const { id, itemId } = await jacketReturn('AMAZON', {}, { fulfillmentMethod: 'MFN' })
    await post(`/${id}/check`, oneGrade(itemId, 'GOOD'))
    const ask = (await post(`/${id}/pay-question`, {}, null)).body as PayQuestion
    expect(ask).toMatchObject({ where: 'THERE', now: 8000, there: { page: { words: 'Open Seller Central' }, language: 'Italian', copy: expect.stringContaining('leggeri segni') } })
    expect(await post(`/${id}/pay`, { expect: 8000 })).toMatchObject({ status: 409, body: { code: 'PAY_THERE' } })
    expect((await shop.row(id)).refunds).toEqual([])
    expect((await post(`/${id}/paid`, { cents: 8000, offPercent: 20 })).status).toBe(200)
    expect((await get<ReturnWindow>(`/${id}`)).row).toMatchObject({ step: 'done', money: { words: 'You said: paid', sub: '€80.00' } })
  })

  it('🔴 no answer from eBay: "Not known", compare, close; nobody pays two times', async () => {
    const { GatewayNoAnswer } = await import('../services/gateway/gateway.js')
    const { id, itemId } = await jacketReturn('EBAY')
    await post(`/${id}/check`, oneGrade(itemId, 'NEW'))
    ebay.answer = () => { throw new GatewayNoAnswer('EBAY', 'issueRefund', 'timeout', 'timeout') }
    expect((await post(`/${id}/pay`, { expect: 10000 })).body).toMatchObject({ outcomeUnknown: true })
    expect((await get<ReturnWindow>(`/${id}`)).row).toMatchObject({ step: 'look', money: { words: 'Not known' }, verb: { id: 'compare' } })
    expect(await get(`/${id}/compare`)).toMatchObject({ verdict: 'TOO_SOON', again: { held: expect.any(String) }, close: { held: expect.any(String) } })
    ebay.order = () => ({ paymentSummary: { refunds: [{ refundId: '901', refundStatus: 'REFUNDED', refundDate: new Date().toISOString(), amount: { value: '100.00', currency: 'EUR' } }] } })
    expect(await get(`/${id}/compare`)).toMatchObject({ verdict: 'PAID', again: { held: expect.stringContaining('shows the payment') }, close: { held: null } })
    expect((await post(`/${id}/compare/close`, {}, null)).status).toBe(200)
    expect((await get<ReturnWindow>(`/${id}`)).row).toMatchObject({ step: 'done', money: { words: 'Paid back' } })
    expect(ebay.sent).toHaveLength(1)
  })

  it('🔴 store credit and an exchange are never sent as money by the old door', async () => {
    const { id } = await jacketReturn('EBAY')
    for (const kind of ['STORE_CREDIT', 'EXCHANGE']) expect(await http.send('POST', `/fulfillment/returns/${id}/refund`, { refundCents: 1000, kind })).toMatchObject({ status: 409, body: { code: 'NOT_A_PAYMENT' } })
    expect(ebay.sent).toEqual([])
  })
})

describe('To do: a number is the length of its list', () => {
  it('🔴 the tab, the menu, Today, the strip and the rows are one count', async () => {
    const all = await get<ReturnsToDo>('/to-do')
    expect(all.count).toBe(all.rows.length)
    expect([all.tabs.todo, (await inside(() => returnTabs())).todo, (await inside(() => returnsNumber())).todo]).toEqual([all.count, all.count, all.count])
    for (const s of all.steps.filter((x) => x.id !== 'all')) expect((await get<ReturnsToDo>(`/to-do?step=${s.id}`)).rows, s.id).toHaveLength(s.count)
    for (const c of all.chips) expect((await get<ReturnsToDo>(`/to-do?chip=${c.id.toLowerCase()}`)).rows, c.id).toHaveLength(c.count)
    expect(all.steps.filter((s) => ['answer', 'check', 'pay', 'look'].includes(s.id)).reduce((n, s) => n + s.count, 0)).toBe(all.count)
  })
  it('🔴 All returns: every view and filter counts what it opens, and finds by product, size, order and EAN', async () => {
    const all = await get<AllReturns>('/all?pageSize=200')
    for (const v of all.views) expect((await get<AllReturns>(`/all?view=${v.id}`)).total, v.id).toBe(v.count)
    expect((await get<AllReturns>('/all?search=touring%20jacket')).total).toBeGreaterThan(5)
    const one = all.rows[0]
    expect((await get<AllReturns>(`/all?search=${one.order!.number}`)).rows.some((r) => r.id === one.id)).toBe(true)
    expect((await get<AllReturns>(`/all?search=${one.pieces[0].ean}`)).rows.some((r) => r.id === one.id)).toBe(true)
    const csv = await http.get(`${D}/all/export.csv?search=touring`)
    expect(csv.text.trim().split('\n').length - 1).toBeGreaterThanOrEqual((await get<AllReturns>('/all?search=touring')).total)
  })
})

describe('yes, no, and a swap', () => {
  it('🔴 with the switch off nothing is told: the answer says where a person says it', async () => {
    const { id } = await jacketReturn('EBAY', { status: 'REQUESTED', receivedAt: null, authorizedAt: null, arrivalFrom: null, channelReturnId: '5001' })
    const ask = await get<{ where: string; held: string | null }>(`/${id}/approve`)
    expect(ask).toMatchObject({ where: 'THERE', held: null })
    const yes = await post(`/${id}/approve`, {})
    expect(yes).toMatchObject({ status: 200, body: { told: false, words: expect.stringContaining('eBay') } })
    expect((await get<ReturnWindow>(`/${id}`)).told[0]).toMatchObject({ kind: 'YES', tone: 'warning' })
    expect((await post(`/${id}/steps/${yes.body.stepId}/done`, {}, null)).status).toBe(200)
    expect(ebay.returns).toEqual([])
  })
  it('🔴 with the switch on eBay hears it once, after 10 seconds; Undo before that sends nothing', async () => {
    process.env.NEXUS_ENABLE_EBAY_RETURN_ACTIONS = 'true'
    try {
      const a = await jacketReturn('EBAY', { status: 'REQUESTED', receivedAt: null, authorizedAt: null, arrivalFrom: null, channelReturnId: '5002' })
      const yes = await post(`/${a.id}/approve`, { note: false })
      expect(yes.body).toMatchObject({ told: true, undoUntil: expect.any(String) })
      expect(await inside(() => deliverStep(yes.body.stepId))).toBe('not-mine')
      expect(ebay.returns).toEqual([])
      expect((await post(`/${a.id}/decision/undo`, { stepId: yes.body.stepId }, null)).status).toBe(200)
      expect(await inside(() => deliverStep(yes.body.stepId, new Date(Date.now() + 60_000)))).toBe('not-mine')
      expect((await shop.row(a.id)).status).toBe('REQUESTED')
      const again = await post(`/${a.id}/approve`, { note: false })
      const later = new Date(Date.now() + 60_000)
      expect(await Promise.all([1, 2].map(() => inside(() => deliverStep(again.body.stepId, later))))).toEqual(expect.arrayContaining(['done', 'not-mine']))
      expect(ebay.returns).toEqual([{ url: 'https://api.ebay.com/post-order/v2/return/5002/decide', body: { decision: 'APPROVE' } }])
      // eBay says no: it stands in the window, and nobody thinks that it is told.
      const b = await jacketReturn('EBAY', { status: 'REQUESTED', receivedAt: null, authorizedAt: null, arrivalFrom: null, channelReturnId: '5003', reason: 'no longer needed' })
      ebay.returnAnswer = 409
      const no = await post(`/${b.id}/decline`, { reason: 'It was worn', note: false })
      await inside(() => deliverStep(no.body.stepId, later))
      expect((await get<ReturnWindow>(`/${b.id}`)).told[0]).toMatchObject({ tone: 'danger', words: expect.stringContaining('Not possible now') })
    } finally { delete process.env.NEXUS_ENABLE_EBAY_RETURN_ACTIONS }
  })
  it('🔴 "keep it for €20": no parcel, exactly that amount, and Undo forgets it', async () => {
    const { id } = await jacketReturn('SHOPIFY', { status: 'REQUESTED', receivedAt: null, authorizedAt: null, arrivalFrom: null })
    expect((await post(`/${id}/approve`, { keep: { cents: 20000 } })).status).toBe(400)
    expect((await post(`/${id}/approve`, { keep: { cents: 1999 } })).status).toBe(200)
    expect((await get<ReturnWindow>(`/${id}`)).row).toMatchObject({ step: 'pay', goods: { words: 'The buyer keeps it' }, toPay: { cents: 1999 } })
    expect((await post(`/${id}/pay-question`, {}, null)).body).toMatchObject({ now: 1999, warn: null })
    expect((await post(`/${id}/decision/undo`, {}, null)).status).toBe(200)
    expect((await get<ReturnWindow>(`/${id}`)).row).toMatchObject({ step: 'answer', toPay: { cents: 10000 } })
  })
  it('🔴 broken goods cannot be refused, and a no needs OUR reason', async () => {
    const { id } = await jacketReturn('EBAY', { status: 'REQUESTED', receivedAt: null, authorizedAt: null, reason: 'arrived damaged' })
    expect(await post(`/${id}/decline`, { reason: 'x' })).toMatchObject({ status: 409, body: { code: 'HELD' } })
    const b = await jacketReturn('EBAY', { status: 'REQUESTED', receivedAt: null, authorizedAt: null, reason: 'no longer needed' })
    expect(await post(`/${b.id}/decline`, {})).toMatchObject({ status: 400, body: { code: 'REASON_REQUIRED' } })
  })

  it('🔴 swap: one L is kept at once, no money can leave, and L goes to Outbound when M is posted; it is no second sale', async () => {
    const { id } = await jacketReturn('SHOPIFY', { status: 'REQUESTED', receivedAt: null, authorizedAt: null, arrivalFrom: null, buyerComment: 'Vorrei la taglia L' })
    const row = (await get<ReturnWindow>(`/${id}`)).row
    expect(row).toMatchObject({ wants: 'L', verb: { id: 'swap', label: 'Swap to L' } })
    const ask = await get<SwapQuestion>(`/${id}/swap?toProductId=jacket-L`)
    expect(ask).toMatchObject({ held: null, leaves: 'POSTED', free: true, picked: { size: 'L' } })
    expect((await get<SwapQuestion>(`/${id}/swap?toProductId=jacket-XL`)).held).toContain('0 pieces')
    const before = await stockOf('L')
    expect((await post(`/${id}/swap`, { toProductId: 'jacket-L' })).status).toBe(200)
    expect(await stockOf('L')).toEqual({ quantity: before.quantity, free: before.free - 1 })
    expect(await post(`/${id}/swap`, { toProductId: 'jacket-L' })).toMatchObject({ status: 409 })
    expect(await http.send('POST', `/fulfillment/returns/${id}/refund`, { refundCents: 10000 })).toMatchObject({ status: 409, body: { code: 'SWAP_STANDS' } })
    expect((await get<ReturnWindow>(`/${id}`)).row).toMatchObject({ step: 'way', money: { words: 'Swap: L is kept' } })
    expect((await post(`/${id}/posted`, {}, null)).status).toBe(200)
    const window = await get<ReturnWindow>(`/${id}`)
    expect(window.swap).toMatchObject({ state: 'SENT', order: { number: expect.stringContaining('SWAP-') } })
    const made = await inside(() => shop.db.order.findFirstOrThrow({ where: { replacesReturnId: id }, include: { items: true, shipments: true } }))
    expect(made).toMatchObject({ channel: 'MANUAL', totalPrice: expect.anything(), items: [{ productId: 'jacket-L', quantity: 1 }] })
    expect([Number(made.totalPrice), made.shipments.length]).toEqual([0, 1])
    expect(await stockOf('L')).toEqual({ quantity: before.quantity, free: before.free - 1 })
    // Not a sale: Insights leaves it out.
    const { readSales, readingContext } = await import('../services/numbers/sales.js')
    const lines = await inside(async () => readSales({ from: hours(48), to: new Date(Date.now() + 60_000) }, await readingContext()))
    expect(lines.some((l) => l.orderId === made.id)).toBe(false)
    // L does not fit either: it comes back, and the first return waits for its money again.
    const l = made.items[0]
    const second = await post('/from-order', { orderId: made.id, items: [{ orderItemId: l.id, quantity: 1 }], here: true })
    expect(second.status, JSON.stringify(second.body)).toBe(200)
    const item = (await shop.row(second.body.id)).items[0]
    expect((await post(`/${second.body.id}/check`, oneGrade(item.id, 'NEW'))).body.row).toMatchObject({ step: 'done', money: { words: 'Nothing to pay' } })
    expect((await stockOf('L')).quantity).toBe(before.quantity + 1)
    expect((await get<ReturnWindow>(`/${id}`)).row).toMatchObject({ step: 'way', money: { words: 'Not paid back' } })
    // The two jobs at once make no second parcel.
    await Promise.all([1, 2].map(() => inside(() => swapsTick())))
    expect(await inside(() => shop.db.order.count({ where: { replacesReturnId: id } }))).toBe(1)
  })
  it('🔴 the channel paid the buyer back while L was kept: L never leaves, and its piece can be sold again', async () => {
    const before = await stockOf('L')
    const { recordChannelRefund } = await import('../services/refunds/settle-refund.service.js')
    const swapped = async () => {
      const { id } = await jacketReturn('EBAY', { status: 'REQUESTED', receivedAt: null, authorizedAt: null, arrivalFrom: null })
      expect((await post(`/${id}/swap`, { toProductId: 'jacket-L' })).status).toBe(200)
      return id
    }
    const paidBack = (id: string) => inside(() => recordChannelRefund(id, { how: 'CHANNEL', at: new Date(), amountCents: 10_000, currencyCode: 'EUR', channelRefundId: `R-${id}` } as never))
    const parcels = (id: string) => inside(() => shop.db.order.count({ where: { replacesReturnId: id } }))
    // First the money, then the scan of M: by a person's press, and by the job.
    const pressed = await swapped()
    expect(await paidBack(pressed)).toMatchObject({ result: 'recorded' })
    await post(`/${pressed}/posted`, {}, null)
    expect(await parcels(pressed)).toBe(0)
    expect(await inside(() => swapsTick())).toMatchObject({ sent: 0, stopped: 1 })
    expect((await get<ReturnWindow>(`/${pressed}`)).row).toMatchObject({ money: { words: 'Paid back' } })
    const scanned = await swapped()
    await paidBack(scanned)
    await inside(() => shop.db.return.update({ where: { id: scanned }, data: { inTransitAt: new Date() } }))
    expect(await inside(() => swapsTick())).toMatchObject({ sent: 0, stopped: 1 })
    expect(await parcels(scanned)).toBe(0)
    expect(await stockOf('L')).toEqual(before)
    // L had left already: nobody can stop that, so the row says it in red.
    const both = await swapped()
    expect((await post(`/${both}/posted`, {}, null)).status).toBe(200)
    await paidBack(both)
    expect((await get<ReturnWindow>(`/${both}`)).row.money).toMatchObject({ words: 'Paid back AND swapped', tone: 'danger' })
    const order = await inside(() => shop.db.order.findFirstOrThrow({ where: { replacesReturnId: both } }))
    await inside(() => shop.db.order.update({ where: { id: order.id }, data: { status: 'CANCELLED' } }))
    await inside(() => swapsTick())
  })
  it('🔴 paid back on Shopify\'s own page while L was kept: it is the money of THIS return, no second one is made, and L stays', async () => {
    const before = await stockOf('L')
    const { handleRefundCreate } = await import('./shopify-webhooks.js')
    const { id } = await jacketReturn('SHOPIFY', { status: 'REQUESTED', receivedAt: null, authorizedAt: null, arrivalFrom: null })
    expect((await post(`/${id}/swap`, { toProductId: 'jacket-L' })).status).toBe(200)
    const ret = await inside(() => shop.db.return.findUniqueOrThrow({ where: { id }, include: { items: true, order: true } }))
    const refund = { id: 990_001, order_id: ret.order!.channelOrderId, created_at: new Date().toISOString(), transactions: [{ kind: 'refund', status: 'success', amount: '100.00', currency: 'EUR' }], refund_line_items: [{ quantity: 1, subtotal: '100.00', line_item: { sku: ret.items[0].sku } }] }
    expect(await inside(() => handleRefundCreate(refund as never))).toEqual({ kind: 'duplicate', returnId: id })
    expect(await inside(() => shop.db.return.count({ where: { orderId: ret.orderId } }))).toBe(1)
    expect((await post(`/${id}/posted`, {}, null)).status).toBe(200)
    expect(await inside(() => swapsTick())).toMatchObject({ sent: 0, stopped: 1 })
    expect(await inside(() => shop.db.order.count({ where: { replacesReturnId: id } }))).toBe(0)
    expect(await stockOf('L')).toEqual(before)
  })
  it('🔴 a swap whose old size was never posted gives the piece back; so does "stop"', async () => {
    const before = await stockOf('L')
    const a = await jacketReturn('SHOPIFY', { status: 'REQUESTED', receivedAt: null, authorizedAt: null, arrivalFrom: null })
    expect((await post(`/${a.id}/swap`, { toProductId: 'jacket-L' })).status).toBe(200)
    expect((await stockOf('L')).free).toBe(before.free - 1)
    expect((await get<ReturnWindow>(`/${a.id}`)).swap!.words).toContain('is kept until')
    // 30 days: the 14 of the buyer, and the way back.
    expect(await inside(() => swapsTick(new Date(Date.now() + 20 * 86_400_000)))).toMatchObject({ over: 0 })
    expect(await inside(() => swapsTick(new Date(Date.now() + 31 * 86_400_000)))).toMatchObject({ over: 1 })
    expect(await stockOf('L')).toEqual(before)
    expect((await post(`/${a.id}/swap`, { toProductId: 'jacket-L' })).status).toBe(200)
    expect((await post(`/${a.id}/swap/stop`, {}, null)).status).toBe(200)
    expect(await stockOf('L')).toEqual(before)
    expect((await get<ReturnWindow>(`/${a.id}`)).swap).toBeNull()
    // The free way back went with the swap: a refund follows the rule again.
    expect((await shop.row(a.id)).labelPaidBy).toBeNull()
  })
  const ASKED = { status: 'REQUESTED', receivedAt: null, authorizedAt: null, arrivalFrom: null }
  const stop = (id: string) => post(`/${id}/swap/stop`, {}, null)
  it('🔴 "when it is here": a buyer who posted in time keeps the new size, however long the way takes; the sweep of old holds leaves it alone', async () => {
    const before = await stockOf('L')
    const a = await jacketReturn('SHOPIFY', ASKED)
    expect((await post(`/${a.id}/swap`, { toProductId: 'jacket-L', leaves: 'HERE' })).status).toBe(200)
    expect((await post(`/${a.id}/posted`, { tracking: 'TEST-1' })).status).toBe(200)
    expect((await get<ReturnWindow>(`/${a.id}`)).swap!.words).toBe('One L is kept: M is on its way.')
    expect(await inside(() => swapsTick(new Date(Date.now() + 45 * 86_400_000)))).toMatchObject({ over: 0 })
    const [hold] = await inside(() => shop.db.stockReservation.findMany({ where: { releasedAt: null, consumedAt: null, stockLevel: { productId: 'jacket-L' } } }))
    expect(hold.expiresAt.getTime()).toBeGreaterThan(Date.now() + 200 * 86_400_000)
    expect((await stockOf('L')).free).toBe(before.free - 1)
    expect((await stop(a.id)).status).toBe(200)
    expect(await stockOf('L')).toEqual(before)
    // The parcel is on its way: the yes is true and stays.
    expect((await shop.row(a.id)).status).toBe('IN_TRANSIT')
  })
  it('🔴 Undo of a swap takes its yes back too, while nobody heard it: the question is open again', async () => {
    const a = await jacketReturn('EBAY', { ...ASKED, channelReturnId: '5101' })
    expect((await post(`/${a.id}/swap`, { toProductId: 'jacket-L' })).status).toBe(200)
    expect((await shop.row(a.id)).status).toBe('AUTHORIZED')
    expect((await stop(a.id)).body.words).toBe('Size L can be sold again. The buyer waits for your answer again.')
    expect(await shop.row(a.id)).toMatchObject({ status: 'REQUESTED', authorizedAt: null })
    const window = await get<ReturnWindow>(`/${a.id}`)
    expect([window.row.step, window.told]).toEqual(['answer', []])
    // Agreed before the swap: that yes is not the swap's, and stays.
    const b = await jacketReturn('SHOPIFY', { ...ASKED, status: 'AUTHORIZED', authorizedAt: hours(20) })
    expect((await post(`/${b.id}/swap`, { toProductId: 'jacket-L' })).status).toBe(200)
    expect((await stop(b.id)).body.words).toBe('Size L can be sold again.')
    expect((await shop.row(b.id)).status).toBe('AUTHORIZED')
    // Yes, and at once a swap: the Undo of that first yes does not leave a kept piece behind.
    const c = await jacketReturn('SHOPIFY', ASKED)
    const yes = await post(`/${c.id}/approve`, { note: false })
    expect((await post(`/${c.id}/swap`, { toProductId: 'jacket-L', note: false, label: false })).status).toBe(200)
    expect(await post(`/${c.id}/decision/undo`, { stepId: yes.body.stepId }, null)).toMatchObject({ status: 409, body: { error: expect.stringContaining('Stop the swap first') } })
    expect((await stop(c.id)).status).toBe(200)
  })
  it('🔴 Undo of a swap in its 10 seconds: eBay hears no yes; after them the yes stays, and the words say it', async () => {
    process.env.NEXUS_ENABLE_EBAY_RETURN_ACTIONS = 'true'
    try {
      const later = new Date(Date.now() + 60_000)
      const stepOf = async (id: string) => (await inside(() => shop.db.returnChannelStep.findFirstOrThrow({ where: { returnId: id }, orderBy: { createdAt: 'desc' } })))
      const a = await jacketReturn('EBAY', { ...ASKED, channelReturnId: '5102' })
      expect((await post(`/${a.id}/swap`, { toProductId: 'jacket-L' })).status).toBe(200)
      expect((await stop(a.id)).status).toBe(200)
      expect(await inside(async () => deliverStep((await stepOf(a.id)).id, later))).toBe('not-mine')
      expect(ebay.returns).toEqual([])
      expect((await shop.row(a.id)).status).toBe('REQUESTED')
      // The Undo beside the yes in the window: the same, and no piece stays kept.
      const before = await stockOf('L')
      expect((await post(`/${a.id}/swap`, { toProductId: 'jacket-L' })).status).toBe(200)
      expect((await post(`/${a.id}/decision/undo`, { stepId: (await stepOf(a.id)).id }, null)).status).toBe(200)
      expect(await stockOf('L')).toEqual(before)
      expect((await get<ReturnWindow>(`/${a.id}`)).swap).toBeNull()
      // eBay has heard it: the piece is free, the yes stays.
      expect((await post(`/${a.id}/swap`, { toProductId: 'jacket-L' })).status).toBe(200)
      expect(await inside(async () => deliverStep((await stepOf(a.id)).id, later))).toBe('done')
      expect(ebay.returns).toHaveLength(1)
      expect((await stop(a.id)).body.words).toContain('The yes stays: it went out already.')
      expect((await shop.row(a.id)).status).toBe('AUTHORIZED')
      expect(await stockOf('L')).toEqual(before)
    } finally { delete process.env.NEXUS_ENABLE_EBAY_RETURN_ACTIONS }
  })
  it('Amazon has no swap, another product is no size', async () => {
    const a = await jacketReturn('AMAZON', { status: 'REQUESTED', receivedAt: null, authorizedAt: null }, { fulfillmentMethod: 'MFN' })
    expect(await post(`/${a.id}/swap`, { toProductId: 'jacket-L' })).toMatchObject({ status: 409, body: { error: expect.stringContaining('Amazon has no swap') } })
    const b = await jacketReturn('SHOPIFY', { status: 'REQUESTED', receivedAt: null, authorizedAt: null })
    expect(await post(`/${b.id}/swap`, { toProductId: 'test-product' })).toMatchObject({ status: 400, body: { code: 'NOT_A_SIZE' } })
  })
})

describe('a scan, and a parcel without a paper', () => {
  it('🔴 finds by our number, the order, both trackings, EAN and SKU', async () => {
    const { id, order } = await jacketReturn('EBAY', { returnTrackingNumber: 'WAYBACK123456' })
    await inside(() => shop.db.shipment.create({ data: { orderId: order.id, trackingNumber: 'WAYTHERE123456', status: 'DELIVERED', warehouseId: 'test-wh' } as never }))
    const number = (await shop.row(id)).rmaNumber!
    for (const code of [number, `#${order.number}`, 'WAYBACK123456', 'waythere123456', 'TEST-JACKET-M']) expect((await get<FindAnswer>(`/find?code=${encodeURIComponent(code)}`)).returns.map((r) => r.id), code).toContain(id)
    const row = (await get<ReturnWindow>(`/${id}`)).row
    expect((await get<FindAnswer>(`/find?code=${row.pieces[0].ean}`)).returns.map((r) => r.id)).toContain(id)
    expect((await get<FindAnswer>('/find?code=NOTHING-HAS-THIS')).words).toContain('knows no return')
  })
  it('🔴 a parcel without a paper waits, gets its order, and can be checked', async () => {
    const order = await shop.order({ channel: 'EBAY', totalPrice: '100.00', items: { create: [{ id: 'whose-line', sku: 'TEST-JACKET-M', productId: 'jacket-M', quantity: 1, price: '100.00' }] } })
    const made = await post('/parcel', { productId: 'jacket-M' }, 'parcel-key')
    expect((await post('/parcel', { productId: 'jacket-M' }, 'parcel-key')).body.id).toBe(made.body.id)
    const id = made.body.id as string
    expect((await get<ReturnWindow>(`/${id}`)).row).toMatchObject({ step: 'look', verb: { id: 'find_order' }, money: { words: 'Not known' } })
    const { orders } = await get<{ orders: FindAnswer['orders'] }>(`/${id}/orders`)
    expect(orders.find((o) => o.id === order.id)).toMatchObject({ held: null })
    expect((await post(`/${id}/order`, { orderId: order.id }, null)).status).toBe(200)
    expect(await shop.row(id)).toMatchObject({ orderId: order.id, channel: 'EBAY', items: [{ orderItemId: 'whose-line' }] })
    expect((await get<StationView>(`/${id}/station`)).held).toBeNull()
  })
  it('a return from an order: only what is left, and the same press makes one', async () => {
    const order = await shop.order({ channel: 'SHOPIFY', totalPrice: '100.00', items: { create: [{ id: 'hand-line', sku: 'TEST-JACKET-M', productId: 'jacket-M', quantity: 1, price: '100.00' }] } })
    const body = { orderId: order.id, items: [{ orderItemId: 'hand-line', quantity: 1 }], reasonId: 'small', here: true }
    const [a, b] = [await post('/from-order', body, 'hand-key'), await post('/from-order', body, 'hand-key')]
    expect([a.status, b.body.id]).toEqual([200, a.body.id])
    expect((await get<ReturnWindow>(`/${a.body.id}`)).row).toMatchObject({ step: 'check', reason: { id: 'small' } })
    expect(await post('/from-order', body)).toMatchObject({ status: 400, body: { code: 'TOO_MANY' } })
  })
})

describe('claims, rules, reasons, several at once', () => {
  it('🔴 "Ask again" after a no: the claim stays open with its own last day; the old no in Amazon\'s list is no answer, money is', async () => {
    const paidAt = hours(24 * 65)
    const { id } = await jacketReturn('AMAZON', { status: 'REFUNDED', refundStatus: 'REFUNDED', refundedAt: paidAt, receivedAt: hours(24 * 66), inspectedAt: hours(24 * 66), authorizedAt: hours(24 * 70) }, {}, { conditionGrade: 'DAMAGED', disposition: 'QUARANTINE' })
    await inside(() => shop.db.refund.create({ data: { returnId: id, amountCents: 10000, currencyCode: 'EUR', kind: 'CASH', channel: 'AMAZON', channelStatus: 'POSTED', channelPostedAt: paidAt, notes: 'Refunded at the channel, not from Nexus', confirmedHow: 'AMAZON_RECORD', confirmedAt: paidAt } as never }))
    await inside(() => findClaims(hours(24 * 60)))
    const claim = () => inside(() => shop.db.returnClaim.findFirstOrThrow({ where: { returnId: id } }))
    const { id: claimId } = await claim()
    const list = (data: Record<string, unknown>) => inside(() => shop.db.return.update({ where: { id }, data: { channelData: data as never } }))
    // Amazon's list says no.
    await list({ safeTClaimId: 'T-1', safeTClaimState: 'Denied', safeTReason: 'No photo' })
    await inside(() => shop.db.returnClaim.update({ where: { id: claimId }, data: { sentAt: hours(24 * 10) } }))
    await inside(() => findClaims(hours(24 * 2)))
    expect(await claim()).toMatchObject({ result: 'NO', resultWhy: 'No photo' })
    const again = await post(`/claims/${claimId}`, { act: 'again' }, null)
    expect(again.status).toBe(200)
    const { lastDay } = await claim()
    expect(lastDay!.getTime()).toBeGreaterThan(Date.now() + 80 * 86_400_000)
    // The daily look, and a check of the goods, change nothing: not the last day, not "sent", not the no.
    await inside(() => findClaims(new Date()))
    expect(await claim()).toMatchObject({ result: null, sentAt: null, lastDay })
    // Undo puts the no back; asked again and sent again, the old no still is no answer.
    expect((await post(`/claims/${claimId}/undo`, { before: again.body.undo }, null)).status).toBe(200)
    // The same Undo again, or one that comes after a newer answer, changes nothing.
    expect((await post(`/claims/${claimId}/undo`, { before: again.body.undo }, null))).toMatchObject({ status: 409, body: { code: 'CHANGED' } })
    expect(await claim()).toMatchObject({ result: 'NO' })
    await post(`/claims/${claimId}`, { act: 'again' }, null)
    expect((await post(`/claims/${claimId}`, { act: 'sent', caseNumber: 'T-2' }, null)).status).toBe(200)
    await inside(() => findClaims(new Date()))
    expect(await claim()).toMatchObject({ result: null, caseNumber: 'T-2', sentAt: expect.any(Date) })
    await list({ safeTClaimId: 'T-2', safeTClaimState: 'Granted', safeTReimbursement: '60.00' })
    await inside(() => findClaims(new Date()))
    expect(await claim()).toMatchObject({ result: 'PART', resultCents: 6000 })
  })
  it('🔴 Amazon paid in full and it came back worn: a claim with its last day; the finder makes it once', async () => {
    const { id, itemId } = await jacketReturn('AMAZON', {}, { fulfillmentMethod: 'MFN' })
    await inside(() => shop.db.refund.create({ data: { returnId: id, amountCents: 10000, currencyCode: 'EUR', channel: 'AMAZON', channelStatus: 'POSTED', channelPostedAt: hours(48), confirmedAt: hours(48), confirmedHow: 'AMAZON_REPORT', notes: 'Refunded at the channel' } as never }))
    await post(`/${id}/check`, oneGrade(itemId, 'UNUSABLE'))
    const mine = async () => (await get<ClaimsView>('/claims?state=send')).rows.filter((c) => c.returnId === id)
    expect(await mine()).toMatchObject([{ kind: 'SAFET', amount: { cents: 10000 } }])
    await inside(() => findClaims())
    const [claim] = await mine()
    expect(new Date(claim.lastDay!).getTime() - Date.now()).toBeCloseTo(58 * 86_400_000, -8)
    expect((await post(`/claims/${claim.id}`, { act: 'paid' }, null)).status).toBe(409)
    const sent = await post(`/claims/${claim.id}`, { act: 'sent', caseNumber: 'C-1' }, null)
    expect(sent.status).toBe(200)
    expect((await post(`/claims/${claim.id}`, { act: 'part', cents: 6000 }, null)).status).toBe(200)
    const view = await get<ClaimsView>('/claims?state=paid')
    expect(view.rows.find((c) => c.id === claim.id)).toMatchObject({ amount: { cents: 6000 } })
    expect((await get<ReturnWindow>(`/${id}`)).claims).toHaveLength(1)
  })
  it('🔴 a rule is saved, is what happens next, and Undo puts the old one back', async () => {
    const cell = async (line: string) => (await get<ReturnRules>('/rules')).lines.find((l) => l.id === line)!.cells.SHOPIFY as { value: unknown }
    expect((await cell('whoPays')).value).toBe('BUYER')
    const put = (path: string, body: unknown) => http.send('PUT', `${D}/rules/${path}`, body)
    const saved = await put('cell', { column: 'SHOPIFY', line: 'whoPays', value: 'US' })
    expect(saved.body.undo).toEqual({ column: 'SHOPIFY', line: 'whoPays', value: null })
    const { id } = await jacketReturn('SHOPIFY', { status: 'REQUESTED', receivedAt: null, authorizedAt: null })
    expect(await get(`/${id}/approve`)).toMatchObject({ wayBack: { by: 'US' } })
    await put('cell', saved.body.undo)
    expect(await get(`/${id}/approve`)).toMatchObject({ wayBack: { by: 'BUYER' } })
    expect(await put('cell', { column: 'AMAZON', line: 'whoPays', value: 'US' })).toMatchObject({ status: 409, body: { code: 'LOCKED' } })
    expect(await put('cell', { column: 'SHOPIFY', line: 'days', value: 7 })).toMatchObject({ status: 400 })
    // Nothing starts by itself while Nexus may not talk to the channel.
    expect(await put('cell', { column: 'EBAY', line: 'autoYes', value: true })).toMatchObject({ status: 409, body: { code: 'HELD' } })
    expect(await put('grades', { grade: 'DAMAGED', place: 'SELLABLE' })).toMatchObject({ status: 409 })
    expect(await put('texts', { kind: 'here', language: 'it', text: 'Ciao {name}, {iban}' })).toMatchObject({ status: 400, body: { code: 'UNKNOWN_FIELD' } })
    const exception = await http.send('POST', `${D}/rules/exceptions`, { name: 'Christmas', channels: ['SHOPIFY'], windowDays: 60 })
    expect(exception.status).toBe(200)
    const tried = await http.send('POST', `${D}/rules/try`, { channel: 'SHOPIFY', day: 40, reason: 'small', productId: 'jacket-M' })
    expect(JSON.stringify(tried.body.lines)).toContain('Christmas')
    expect((await http.send('DELETE', `${D}/rules/exceptions/${exception.body.id}`)).status).toBe(200)
  })
  it('🔴 a reason a person corrects counts in "Why they come back", and its numbers are those of Insights', async () => {
    const { id } = await jacketReturn('EBAY', { reason: 'does not fit' })
    const pieces = async (reason: string) => (await get<WhyView>('/why?days=90')).reasons.find((r) => r.id === reason)?.pieces ?? 0
    const large = await pieces('large')
    const changed = await post(`/${id}/reason`, { reasonId: 'large' }, null)
    expect(await pieces('large')).toBe(large + 1)
    await post(`/${id}/reason`, { reasonId: changed.body.undo }, null)
    expect(await pieces('large')).toBe(large)
    const why = await get<WhyView>('/why?days=90')
    const { readSizeMap } = await import('../services/numbers/sizes.js')
    const cells = (await inside(() => readSizeMap())).rows.flatMap((r) => r.cells)
    expect([why.totals.back, why.totals.sold]).toEqual([cells.reduce((n, c) => n + c.back, 0), cells.reduce((n, c) => n + c.soldLong, 0)])
    expect(why.totals.costKnown! + why.totals.costNotKnown!).toBeGreaterThan(0)
  })
  it('🔴 several at once: the question says how many it can do, and each pays its own amount', async () => {
    const [a, b, c] = [await jacketReturn('EBAY'), await jacketReturn('EBAY'), await jacketReturn('AMAZON', {}, { fulfillmentMethod: 'MFN' })]
    for (const x of [a, b, c]) await post(`/${x.id}/check`, oneGrade(x.itemId, 'NEW'))
    const ask = await get<{ can: number; lines: Array<{ id: string; held: string | null; amount: { cents: number } | null }>; totals: Array<{ cents: number }> }>(`/bulk?act=pay&ids=${[a, b, c].map((x) => x.id).join(',')}`)
    expect([ask.can, ask.totals[0].cents]).toEqual([2, 20000])
    const items = ask.lines.filter((l) => !l.held).map((l) => ({ id: l.id, expect: l.amount!.cents }))
    const paid = await post('/bulk/pay', { items: [...items, { id: c.id, expect: 10000 }] }, 'bulk-key')
    expect(paid.body).toMatchObject({ ok: 2 })
    await post('/bulk/pay', { items: [...items, { id: c.id, expect: 10000 }] }, 'bulk-key')
    expect(ebay.sent).toHaveLength(2)
  })
  it('🔴 a yes to many counts only where Nexus tells the channel: the others stay in Answer with their clock', async () => {
    const asks = { status: 'REQUESTED', receivedAt: null, authorizedAt: null, arrivalFrom: null }
    const amazon = await jacketReturn('AMAZON', { ...asks, channelReturnId: 'bulk-a' }, { fulfillmentMethod: 'MFN' }), ebayOne = await jacketReturn('EBAY', { ...asks, channelReturnId: 'bulk-e' })
    const items = [{ id: amazon.id }, { id: ebayOne.id }]
    const lines = async () => (await get<{ lines: Array<{ held: string | null }> }>(`/bulk?act=approve&ids=${amazon.id},${ebayOne.id}`)).lines.map((l) => l.held)
    expect(await lines()).toEqual([expect.stringContaining('Seller Central'), expect.stringContaining('may not talk to eBay')])
    expect((await post('/bulk/approve', { items })).body).toMatchObject({ ok: 0, results: [{ ok: false, code: 'HELD' }, { ok: false, code: 'HELD' }] })
    expect((await shop.row(amazon.id)).status).toBe('REQUESTED')
    process.env.NEXUS_ENABLE_EBAY_RETURN_ACTIONS = 'true'
    try {
      expect(await lines()).toEqual([expect.stringContaining('Seller Central'), null])
      const byHand = await jacketReturn('EBAY', asks)
      expect((await get<{ lines: Array<{ held: string | null; says: string | null }> }>(`/bulk?act=approve&ids=${byHand.id}`)).lines).toMatchObject([{ held: null, says: expect.stringContaining('Only noted here') }])
      expect((await post('/bulk/approve', { items })).body).toMatchObject({ ok: 1, results: [{ ok: false }, { ok: true, words: 'Agreed.' }] })
      expect([(await shop.row(amazon.id)).status, (await shop.row(ebayOne.id)).status]).toEqual(['REQUESTED', 'AUTHORIZED'])
    } finally { delete process.env.NEXUS_ENABLE_EBAY_RETURN_ACTIONS }
  })
  it('🔴 "Approve" for many names a buyer who wants another size: a yes to the return sends them no size, so a person says it', async () => {
    const asks = { status: 'REQUESTED', receivedAt: null, authorizedAt: null, arrivalFrom: null }
    const plain = await jacketReturn('SHOPIFY', asks), size = await jacketReturn('SHOPIFY', { ...asks, buyerComment: 'Vorrei la taglia L' })
    const lines = async (act: string) => (await get<{ lines: Array<{ held: string | null; ask: boolean; says: string | null }> }>(`/bulk?act=${act}&ids=${plain.id},${size.id}`)).lines
    expect(await lines('approve')).toMatchObject([{ held: null, ask: false }, { held: null, ask: true, says: expect.stringMatching(/^Wants size L\. A yes here takes the return, and sends no L/) }])
    expect(await lines('decline'), 'a no is the same for both').toMatchObject([{ ask: false }, { ask: false }])
  })
  it('closed without money leaves To do, and can be opened again; notes and history have names', async () => {
    const { id } = await jacketReturn('SHOPIFY', { status: 'AUTHORIZED', receivedAt: null })
    expect(await post(`/${id}/close`, {}, null)).toMatchObject({ status: 400 })
    expect((await post(`/${id}/close`, { why: 'Never sent' }, null)).status).toBe(200)
    expect((await get<ReturnWindow>(`/${id}`)).row).toMatchObject({ step: 'done', money: { words: 'Closed, not paid', sub: 'Never sent' } })
    expect((await post(`/${id}/reopen`, {}, null)).status).toBe(200)
    const note = await post(`/${id}/notes`, { text: 'Asked by phone' }, null)
    expect((await get<ReturnWindow>(`/${id}`)).notes).toMatchObject([{ by: PERSON.name, text: 'Asked by phone' }])
    expect((await http.send('DELETE', `${D}/${id}/notes/${note.body.id}`)).status).toBe(200)
    expect((await get<ReturnWindow>(`/${id}`)).notes).toEqual([])
    const { events } = await get<{ events: Array<{ who: string | null; words: string }> }>(`/${id}/history`)
    expect(events.slice(0, 2)).toMatchObject([{ who: PERSON.name, words: 'Opened again' }, { who: PERSON.name, words: 'Closed without money' }])
  })
})
