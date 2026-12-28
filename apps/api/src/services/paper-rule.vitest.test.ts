/**
 * "New invoices and takings count shipping and discounts" (paper-rule.ts). OFF until a person turns it on: then a new paper says,
 * to the cent, what the released code said on 24 December 2026. `live` below is that code's own arithmetic, written again from
 * the release, not from the services under test. Real PostgreSQL (PGlite), no real names.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'

vi.setConfig({ testTimeout: 60_000, hookTimeout: 120_000 })
let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../db.js', async () => {
  const { contextualDatabase } = await import('../lib/database-context.js')
  let wrapped: object | null = null
  return { default: new Proxy({}, { get: (_t, key) => Reflect.get((wrapped ??= contextualDatabase(database.client as never)), key) }) }
})
import { inside, NOT_MARKED, paperShop, TEST_ISSUER, type TestLine } from '../test-support/paper-shop.js'
import { generateCorrispettiviDaily } from './corrispettivi.service.js'
import { generateFatturaPaXml } from './fattura-pa.service.js'
import { invoiceHtml } from './fiscal-pdf.service.js'
import { nextTakingsDay, paperRuleLook, setPaperRule } from './insights/paper-rule-switch.js'
import { takingsByDay } from './insights/takings.js'
import { papersFix, wrongPapers } from './insights/wrong-papers.js'
import { paperRule } from './paper-rule.js'

const db = () => database.client as any
const { order, refund, invoicesOf, make, made: { htmlOf, xmlOf, creditOf } } = paperShop(db)
const business = () => db().workspace.findUnique({ where: { id: LEGACY_WORKSPACE_ID } })
const reset = () => db().workspace.update({ where: { id: LEGACY_WORKSPACE_ID }, data: { takingsRuleFrom: null, takingsRulePast: null } })
/** Turns it on or off at a moment, the way the page does: with the day of the look. */
const turn = (on: boolean, at = new Date()) => inside(async () => setPaperRule({ on, nextDay: (await paperRuleLook(at)).nextDay }, at))

beforeAll(async () => {
  for (const [key, value] of Object.entries(TEST_ISSUER)) vi.stubEnv(`NEXUS_ISSUER_${key}`, value)
  database = await formulaDatabase()
})
beforeEach(reset)
afterAll(async () => { vi.unstubAllEnvs(); await database?.close() })

// ── the released arithmetic ─────────────────────────────────────────────────────────────────────────────────────

const VAT = (l: TestLine) => (l.itVatRatePct === undefined ? 22 : Number(l.itVatRatePct))
/** One piece: an eBay line holds the price of all its pieces, every other channel the price of one. */
const piece = (channel: string, l: TestLine) => (channel === 'EBAY' ? Number(l.price) / l.quantity : Number(l.price))
const two = (n: number) => Number(n.toFixed(2))
function live(channel: string, lines: TestLine[], paidBack?: number) {
  const goods = lines.reduce((s, l) => s + piece(channel, l) * l.quantity, 0)
  const part = paidBack === undefined ? 1 : paidBack / goods
  const net = lines.map((l) => (piece(channel, l) * l.quantity * part) / (1 + VAT(l) / 100))
  const bases = new Map<number, number>()
  lines.forEach((l, i) => bases.set(VAT(l), (bases.get(VAT(l)) ?? 0) + net[i]))
  const vat = [...bases].map(([rate, base]) => (base * rate) / 100)
  return {
    total: two(net.reduce((a, b) => a + b, 0) + vat.reduce((a, b) => a + b, 0)), net: [...bases.values()].map(two), vat: vat.map(two),
    lines: net.map(two), each: lines.map((l, i) => two(net[i] / l.quantity)), pieces: lines.map((l) => l.quantity),
  }
}

type Case = [name: string, channel: string, total: string, lines: TestLine[], more?: object]
const shop = (shipping: string) => ({ shopifyMetadata: { shipping_lines: [{ price: shipping }], line_items: [] } })
const CASES: Case[] = [
  ['eBay, one piece', 'EBAY', '50.00', [{ quantity: 1, price: '50.00' }]],
  ['eBay, two pieces with shipping', 'EBAY', '108.90', [{ quantity: 2, price: '100.00' }]],
  ['eBay, a discount on a line, and two lines', 'EBAY', '120.00', [{ quantity: 2, price: '100.00', ebayMetadata: { discountAmount: 10 } }, { quantity: 1, price: '30.00' }]],
  ['eBay, three pieces that do not divide', 'EBAY', '104.10', [{ quantity: 3, price: '100.00' }]],
  ['Amazon, shipping named', 'AMAZON', '105.90', [{ quantity: 2, price: '50.00', amazonMetadata: { ItemPrice: { Amount: '100.00' }, ShippingPrice: { Amount: '5.90' } } }]],
  ['Amazon, a promotion', 'AMAZON', '90.00', [{ quantity: 2, price: '50.00', amazonMetadata: { ItemPrice: { Amount: '100.00' }, PromotionDiscount: { Amount: '10.00' } } }]],
  ['Amazon, a rounded piece', 'AMAZON', '100.00', [{ quantity: 3, price: '33.33', amazonMetadata: { ItemPrice: { Amount: '100.00' } } }]],
  ['shop, two rates with shipping', 'SHOPIFY', '236.00', [{ quantity: 1, price: '122.00' }, { quantity: 1, price: '110.00', itVatRatePct: '10' }], shop('4.00')],
  ['shop, shared discount and shipping', 'SHOPIFY', '217.76', [{ quantity: 3, price: '33.33' }, { quantity: 7, price: '19.99', itVatRatePct: '10' }], shop('7.77')],
  ['Etsy, three rates', 'ETSY', '150.00', [{ quantity: 2, price: '17.45' }, { quantity: 3, price: '21.10', itVatRatePct: '4' }, { quantity: 1, price: '60.00', itVatRatePct: '10' }]],
  // Since 25 December 2026 the stamp duty is not in the total any more (invoice-refusal.vitest.test.ts).
  ['typed in, a line without VAT', 'MANUAL', '333.00', [{ quantity: 2, price: '100.00', itVatRatePct: '0', itVatNature: 'N3.1' }, { quantity: 1, price: '122.00' }]],
]

describe('while nobody turned it on', () => {
  it('🔴 it is off, also for a business that is made later', async () => {
    expect(await inside(() => paperRule())).toEqual({ on: false, takingsFrom: null, past: [] })
    await db().workspace.create({ data: { id: 'test_later_business', name: 'Test later', createdByUserId: 'test', creationKey: 'test-later' } })
    const later = () => withWorkspace({ workspaceId: 'test_later_business', actorUserId: null, membershipId: null, roleKeys: [] }, () => paperRule())
    expect((await later()).on).toBe(false)
    // One business turns it on for itself alone.
    await turn(true)
    expect((await inside(() => paperRule())).on).toBe(true)
    expect((await later()).on).toBe(false)
  })

  it.each(CASES)('🔴 %s: invoice, XML and credit note say what the released code says', async (_name, channel, total, lines, more) => {
    const { id } = await order(channel, total, lines, more)
    const said = live(channel, lines)
    const html = await htmlOf(id)
    expect(html.lines.map((l) => l.all)).toEqual(lines.map((l) => two(piece(channel, l) * l.quantity)))
    expect(html.lines.map((l) => l.each)).toEqual(lines.map((l) => two(piece(channel, l))))
    expect(html.total).toBe(said.total)
    expect(html.html).not.toMatch(/Spedi|Sconto/)
    expect(await xmlOf(id)).toMatchObject(said)
    // The number keeps nothing, and no note says that something stands on the invoice.
    expect((await invoicesOf(id)).map((i) => i.sums)).toEqual([null])
    expect(await inside(() => db().orderNote.count({ where: { orderId: id } }))).toBe(0)
    const back = 1734
    expect(await creditOf((await refund(id, back)).id)).toMatchObject(live(channel, lines, back / 100))
  })

  it('an order without a total takes no number; one paid in pounds gets its paper as before', async () => {
    const free = await order('EBAY', '0.00', [{ quantity: 2, price: '100.00' }])
    await expect(make(free.id)).rejects.toThrow('sent no total')
    const pounds = await order('EBAY', '108.00', [{ quantity: 2, price: '100.00' }], { currencyCode: 'GBP' })
    expect((await htmlOf(pounds.id)).html).toContain('100,00\u00a0€')
    expect((await xmlOf(pounds.id)).total).toBe(100)
  })
})

describe('turned on, and off again', () => {
  const sold = () => order('EBAY', '108.90', [{ quantity: 2, price: '100.00' }])
  const both = async (id: string) => [await make(id).then(() => inside(() => invoiceHtml(id))), (await inside(() => generateFatturaPaXml(id))).xml]

  it('🔴 a number never changes, whatever the setting does later', async () => {
    const [before, during, after] = [await sold(), await sold(), await sold()]
    const first = await both(before.id)
    await turn(true)
    const second = await both(during.id)
    expect((await htmlOf(during.id)).total).toBe(108.9)
    expect(await both(before.id)).toEqual(first)
    await turn(false)
    expect((await htmlOf(after.id)).total).toBe(100)
    expect(await both(during.id)).toEqual(second)
    expect(await both(before.id)).toEqual(first)
    expect((await Promise.all([before, during, after].map((o) => invoicesOf(o.id)))).map(([i]) => i.sums !== null)).toEqual([false, true, false])
  })

  it('🔴 a credit note says the lines of its invoice, also when the setting changed in between', async () => {
    await turn(true)
    const { id } = await order('SHOPIFY', '236.00', CASES[7][3], CASES[7][4])
    await htmlOf(id)
    await turn(false)
    const note = await creditOf((await refund(id, 23600)).id)
    expect(note.total).toBe(236)
    expect(note.lines).toHaveLength(4)
  })

  it('🔴 takings change from the next day on, and the days between keep their sums', async () => {
    const day = (d: string) => order('SHOPIFY', '95.00', [{ quantity: 2, price: '50.00' }], { ...NOT_MARKED, purchaseDate: new Date(`${d}T10:00:00Z`) })
    const DAYS = ['2026-03-01', '2026-03-02', '2026-03-03', '2026-03-04', '2026-03-05', '2026-03-06', '2026-03-07']
    for (const d of DAYS) await day(d)
    const sums = async () => Object.fromEntries(await Promise.all(DAYS.map(async (d) => [d.slice(-1), (await inside(() => generateCorrispettiviDaily(d))).grandTotal])))
    expect(new Set(Object.values(await sums()))).toEqual(new Set([100]))
    // On in the afternoon of the 2nd: the 2nd is not mixed. Off on the 4th: the 4th still counts, the 5th does not.
    await turn(true, new Date('2026-03-02T14:00:00Z'))
    expect(await sums()).toEqual({ 1: 100, 2: 100, 3: 95, 4: 95, 5: 95, 6: 95, 7: 95 })
    await turn(false, new Date('2026-03-04T09:00:00Z'))
    expect(await sums()).toEqual({ 1: 100, 2: 100, 3: 95, 4: 95, 5: 100, 6: 100, 7: 100 })
    // Once more, and off on the same day: nothing of it is left.
    await turn(true, new Date('2026-03-06T09:00:00Z'))
    await turn(false, new Date('2026-03-06T10:00:00Z'))
    expect(await sums()).toEqual({ 1: 100, 2: 100, 3: 95, 4: 95, 5: 100, 6: 100, 7: 100 })
    expect((await business()).takingsRulePast).toEqual([{ from: '2026-03-03', until: '2026-03-05' }])
    // The page says the same as the file, for both sides, and always what the buyers paid.
    await order('EBAY', '108.90', [{ quantity: 2, price: '100.00' }], { ...NOT_MARKED, marketplace: 'EBAY-GLOBAL', purchaseDate: new Date('2026-03-02T10:00:00Z') })
    await order('EBAY', '108.90', [{ quantity: 2, price: '100.00' }], { ...NOT_MARKED, marketplace: 'EBAY-GLOBAL', purchaseDate: new Date('2026-03-03T10:00:00Z') })
    const { days } = await inside(() => takingsByDay({ firstDay: '2026-03-02', lastDay: '2026-03-03', from: new Date('2026-03-01T23:00:00Z'), to: new Date('2026-03-03T23:00:00Z'), timeZone: 'Europe/Rome' }))
    expect(days).toMatchObject([
      { day: '2026-03-02', goodsOnly: true, file: { sum: 10000, buyersPaid: 9500 }, ebay: { sum: 10000, buyersPaid: 10890, byRate: [{ rate: 22, net: 8197, vat: 1803 }] } },
      { day: '2026-03-03', goodsOnly: false, file: { sum: 9500, buyersPaid: 9500 }, ebay: { sum: 10890, buyersPaid: 10890 } },
    ])
  })

  it('🔴 the next day is one that no clock has begun: neither the one of the file (UTC) nor the one of the business', () => {
    const at = (time: string, zone: string) => nextTakingsDay(new Date(time), zone)
    expect(at('2026-12-24T14:00:00Z', 'Europe/Rome')).toBe('2026-12-25')
    // Half past midnight in Italy: the 25th has begun there.
    expect(at('2026-12-24T23:30:00Z', 'Europe/Rome')).toBe('2026-12-26')
    // Evening of the 24th in New York, the 25th in the file.
    expect(at('2026-12-25T01:00:00Z', 'America/New_York')).toBe('2026-12-26')
  })
})

describe('the look and the press', () => {
  it('🔴 the look shows a real order with both sums, the way the papers say them', async () => {
    const { id, channelOrderId } = await order('EBAY', '118.90', [{ quantity: 2, price: '100.00', ebayMetadata: { discountAmount: 10 } }, { quantity: 1, price: '20.00' }], { purchaseDate: new Date('2027-01-05T10:00:00Z') })
    const look = await inside(() => paperRuleLook(new Date('2027-01-06T10:00:00Z')))
    expect(look).toMatchObject({ on: false, takingsFrom: null, nextDay: '2027-01-07', example: { id, number: channelOrderId, channel: 'eBay', day: '2027-01-05', goods: 12000, paid: 11890 } })
    expect(look.example!.lines.map((l) => [l.kind, l.goods, l.paid])).toEqual([['ITEM', 10000, 9000], ['ITEM', 2000, 2000], ['OTHER', null, 890]])
    expect((await htmlOf(id)).total * 100).toBe(look.example!.goods)
  })
  it('🔴 a press after midnight must look again; the same press twice changes nothing; the change stands in the history', async () => {
    const at = new Date('2026-12-24T14:00:00Z')
    await expect(inside(() => setPaperRule({ on: true, nextDay: '2026-12-24' }, at))).rejects.toThrow('Look at the days again')
    expect((await business()).takingsRuleFrom).toBeNull()
    const rows = () => inside(() => db().auditLog.findMany({ where: { entityType: 'Settings', entityId: 'paper-rule' }, orderBy: { createdAt: 'asc' } })) as Promise<Array<{ before: object; after: object }>>
    const known = (await rows()).length
    expect(await inside(() => setPaperRule({ on: true, nextDay: '2026-12-25' }, at))).toEqual({ changed: true, on: true, takingsFrom: '2026-12-25' })
    expect(await inside(() => setPaperRule({ on: true, nextDay: '2026-12-25' }, at))).toEqual({ changed: false, on: true, takingsFrom: '2026-12-25' })
    expect((await rows()).slice(known)).toMatchObject([{ before: { paidCounts: false, takingsFrom: null }, after: { paidCounts: true, takingsFrom: '2026-12-25' } }])
  })
})

describe('the two lists for the accountant', () => {
  const numbered = (orderId: string, sequenceNumber: number, issuedAt: string) => inside(() => db().fiscalInvoice.create({ data: { orderId, fiscalYear: 2026, sequenceNumber, invoiceNumber: `00${sequenceNumber}/2026`, issuedAt: new Date(issuedAt) } }))
  const list = () => inside(() => wrongPapers())
  const mine = (rows: Array<{ number: string }>) => rows.filter((p) => /^009\d\d\//.test(p.number))

  it('🔴 what Nexus counted wrong stands apart from what is only without shipping and discount, in both states', async () => {
    const twice = await order('EBAY', '108.90', [{ quantity: 2, price: '100.00' }])
    const bare = await order('EBAY', '108.90', [{ quantity: 2, price: '100.00' }])
    const promo = await order('SHOPIFY', '90.00', [{ quantity: 2, price: '50.00' }])
    const plain = await order('SHOPIFY', '100.00', [{ quantity: 2, price: '50.00' }])
    const pounds = await order('EBAY', '100.00', [{ quantity: 1, price: '100.00' }], { currencyCode: 'GBP' })
    await numbered(twice.id, 920, '2026-12-01T10:00:00Z')
    await numbered(bare.id, 921, '2026-12-24T13:00:00Z')
    await numbered(promo.id, 922, '2026-12-01T10:00:00Z')
    await numbered(plain.id, 923, '2026-12-01T10:00:00Z')
    await numbered(pounds.id, 924, '2026-12-24T13:00:00Z')
    const off = await list()
    expect(off.on).toBe(false)
    expect(mine(off.papers)).toMatchObject([
      { number: '00920/2026', onPaper: 20000, right: 10000, difference: 10000, why: 'a line with 2 or more pieces was counted more than once' },
      { number: '00924/2026', onPaper: 10000, right: 10000, difference: null, why: 'the buyer paid in GBP, the paper says €' },
    ])
    expect(mine(off.goodsOnly)).toMatchObject([
      { number: '00922/2026', onPaper: 10000, right: 9000, difference: 1000, why: 'without the discount' },
      { number: '00921/2026', onPaper: 10000, right: 10890, difference: -890, why: 'without the shipping' },
    ])
    await turn(true)
    const on = await list()
    expect(on.on).toBe(true)
    // The mistake is the same one; the right sum is now the one that counts.
    expect(mine(on.papers)).toMatchObject([{ number: '00920/2026', onPaper: 20000, right: 10890, why: 'a line with 2 or more pieces was counted more than once; without the shipping' }, { number: '00924/2026' }])
    expect(mine(on.goodsOnly).map((p) => p.number)).toEqual(['00922/2026', '00921/2026'])
  })
  it('🔴 papers without shipping and discount alone give no red line', async () => {
    const answer = await list()
    expect(answer.goodsOnly.length).toBeGreaterThan(0)
    expect(papersFix({ ...answer, papers: [], ebayOrders: [] })).toBeNull()
    expect(papersFix(answer)!.orders).toBe(answer.papers.length)
  })
})
