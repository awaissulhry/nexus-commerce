/**
 * What a paper for the tax office says once the business counts what the buyer paid (24 December 2026: an eBay line with 2
 * pieces stood twice on the invoice, and no paper knew a discount or the shipping). The setting is ON in this file, takings
 * included; while it is off, and the change between the two: paper-rule.vitest.test.ts. Real PostgreSQL (PGlite), no real names.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'

vi.setConfig({ testTimeout: 60_000, hookTimeout: 120_000 })
let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../db.js', async () => {
  const { contextualDatabase } = await import('../lib/database-context.js')
  let wrapped: object | null = null
  return { default: new Proxy({}, { get: (_t, key) => Reflect.get((wrapped ??= contextualDatabase(database.client as never)), key) }) }
})
import { generateCorrispettiviDaily } from './corrispettivi.service.js'
import { assignCreditNoteNumber } from './credit-note.service.js'
import { generateCreditNoteXml, generateFatturaPaXml } from './fattura-pa.service.js'
import { assignInvoiceNumber } from './fiscal-invoice.service.js'
import { invoiceHtml } from './fiscal-pdf.service.js'
import { taxFile } from './insights/tab-files.js'
import { takingsByDay } from './insights/takings.js'
import { forgetWrongPapers, papersFix, typedDaysOf, wrongPapers } from './insights/wrong-papers.js'

const inside = <T,>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }, work)
const db = () => database.client as any
type Line = { sku?: string; quantity: number; price: string; itVatRatePct?: string; amazonMetadata?: object; ebayMetadata?: object; externalLineItemId?: string }
let n = 0
const order = (channel: string, totalPrice: string, items: Line[], more: object = {}) => inside(() => db().order.create({
  data: {
    channel, marketplace: 'IT', channelOrderId: `TEST-${++n}`, status: 'SHIPPED', totalPrice, currencyCode: 'EUR', customerName: 'Test Company', customerEmail: 'test@example.test', fiscalKind: 'B2B', partitaIva: 'IT01234567890', codiceDestinatario: '0000000',
    shippingAddress: { fullName: 'Test Company', line1: 'Test Street 1', city: 'Testville', postalCode: '10000', countryCode: 'IT' }, purchaseDate: new Date('2026-12-10T10:00:00Z'),
    items: { create: items.map((l, i) => ({ sku: `TEST-SKU-${i + 1}`, externalLineItemId: `${n}-${i + 1}`, createdAt: new Date(Date.UTC(2026, 11, 10, 10, 0, i)), ...l })) }, ...more,
  }, include: { items: true },
})) as Promise<{ id: string; items: Array<{ id: string }> }>

const euro = (text: string) => Number(text.replace(/[^\d,-]/g, '').replace(',', '.'))
/** A person presses "Make now": only that takes a number. */
const make = (id: string) => inside(() => assignInvoiceNumber(id))
const htmlOf = async (id: string) => {
  await make(id)
  const html = await inside(() => invoiceHtml(id))
  const rows = html.slice(html.indexOf('<h2>Dettaglio'), html.indexOf('<h2>Riepilogo')).split('<tr>').slice(2).map((r) => [...r.matchAll(/<td[^>]*>([^<]*)</g)].map((m) => m[1]))
  return { html, total: euro(html.match(/Totale fattura<\/td><td class="num">([^<]+)</)![1]), lines: rows.map((r) => ({ name: r[1], pieces: Number(r[2]), each: euro(r[3]), all: euro(r[7]) })) }
}
const numbers = (xml: string, tag: string) => [...xml.matchAll(new RegExp(`<${tag}>([^<]+)</${tag}>`, 'g'))].map((m) => Number(m[1]))
const xmlOf = async (id: string) => {
  await make(id)
  const { xml } = await inside(() => generateFatturaPaXml(id))
  return { xml, total: numbers(xml, 'ImportoTotaleDocumento')[0], net: numbers(xml, 'ImponibileImporto'), vat: numbers(xml, 'Imposta'), lines: numbers(xml, 'PrezzoTotale'), each: numbers(xml, 'PrezzoUnitario'), pieces: numbers(xml, 'Quantita') }
}

/** The setting is on, and the takings follow it from this day on. */
const countsPaidFrom = (day: string) => db().workspace.update({ where: { id: LEGACY_WORKSPACE_ID }, data: { takingsRuleFrom: new Date(`${day}T00:00:00Z`) } })

beforeAll(async () => {
  for (const [key, value] of Object.entries({ NAME: 'Test Issuer', ADDRESS: 'Test Road 1', POSTAL: '10000', CITY: 'Testville', COUNTRY: 'IT', PROVINCE: 'TS', VAT: 'IT11111111111', CF: '11111111111', REGIME: 'RF01', EMAIL: 'issuer@example.test', PHONE: '000' })) vi.stubEnv(`NEXUS_ISSUER_${key}`, value)
  database = await formulaDatabase()
  await countsPaidFrom('2026-01-01')
})
afterAll(async () => { vi.unstubAllEnvs(); await database?.close() })

describe('an invoice says what the buyer paid', () => {
  it.each([1, 2, 3])('🔴 eBay, %i pieces of €50: the line stands once', async (pieces) => {
    const { id } = await order('EBAY', `${pieces * 50}.00`, [{ quantity: pieces, price: `${pieces * 50}.00` }])
    expect(await htmlOf(id)).toMatchObject({ total: pieces * 50, lines: [{ pieces, each: 50, all: pieces * 50 }] })
    const xml = await xmlOf(id)
    expect(xml.total).toBe(pieces * 50)
    expect(xml.net[0] + xml.vat[0]).toBeCloseTo(pieces * 50, 2)
  })
  it.each([1, 2, 3])('Amazon, %i pieces of €50: as before', async (pieces) => {
    const { id } = await order('AMAZON', `${pieces * 50}.00`, [{ quantity: pieces, price: '50.00' }])
    expect(await htmlOf(id)).toMatchObject({ total: pieces * 50, lines: [{ pieces, each: 50, all: pieces * 50 }] })
  })
  it('🔴 two eBay lines, one with 2 pieces', async () => {
    const { id } = await order('EBAY', '130.00', [{ quantity: 2, price: '100.00' }, { quantity: 1, price: '30.00' }])
    expect(await htmlOf(id)).toMatchObject({ total: 130, lines: [{ all: 100 }, { all: 30 }] })
    expect((await xmlOf(id)).total).toBe(130)
  })
  it('🔴 three pieces for €100.00: the paper says 100.00, not 99.99, and piece × pieces fits in the XML', async () => {
    const { id } = await order('AMAZON', '100.00', [{ quantity: 3, price: '33.33', amazonMetadata: { ItemPrice: { Amount: '100.00' } } }])
    expect((await htmlOf(id)).total).toBe(100)
    const xml = await xmlOf(id)
    expect(xml.total).toBe(100)
    expect(Math.abs(xml.each[0] * xml.pieces[0] - xml.lines[0])).toBeLessThan(0.005)
  })
  it('🔴 shipping stands as its own line: with its name when the channel says so, else as "other amounts"', async () => {
    const amazon = await order('AMAZON', '105.90', [{ quantity: 2, price: '50.00', amazonMetadata: { ItemPrice: { Amount: '100.00' }, ShippingPrice: { Amount: '5.90' } } }])
    expect(await htmlOf(amazon.id)).toMatchObject({ total: 105.9, lines: [{ all: 100 }, { name: 'Spese di spedizione', all: 5.9 }] })
    const ebay = await order('EBAY', '108.90', [{ quantity: 2, price: '100.00' }])
    expect(await htmlOf(ebay.id)).toMatchObject({ total: 108.9, lines: [{ all: 100 }, { name: 'Spedizione e altri importi', all: 8.9 }] })
    expect((await xmlOf(ebay.id)).total).toBe(108.9)
  })
  it('🔴 a promotion: on its line when the channel names it, else shared by value', async () => {
    const ebay = await order('EBAY', '120.00', [{ quantity: 2, price: '100.00', ebayMetadata: { discountAmount: 10 } }, { quantity: 1, price: '30.00', ebayMetadata: { discountAmount: 0 } }])
    expect(await htmlOf(ebay.id)).toMatchObject({ total: 120, lines: [{ each: 50, all: 90 }, { all: 30 }] })
    const shop = await order('SHOPIFY', '117.00', [{ quantity: 2, price: '50.00' }, { quantity: 1, price: '30.00' }])
    const paper = await htmlOf(shop.id)
    expect(paper).toMatchObject({ total: 117, lines: [{ all: 90 }, { all: 27 }] })
    expect(paper.html).toContain('Sconto già detratto')
    expect(paper.html).toContain('<small class="one">Sconto: −10,00\u00a0€</small>')
    expect(paper.html).toContain('<small class="one">Sconto: −3,00\u00a0€</small>')
    expect((await xmlOf(shop.id)).total).toBe(117)
  })
  it('two VAT rates: each has its own sum, and the shipping is shared over them', async () => {
    const { id } = await order('SHOPIFY', '236.00', [{ quantity: 1, price: '122.00', itVatRatePct: '22' }, { quantity: 1, price: '110.00', itVatRatePct: '10' }], { shopifyMetadata: { shipping_lines: [{ price: '4.00' }], line_items: [] } })
    const xml = await xmlOf(id)
    expect(xml.total).toBe(236)
    expect(xml.net.reduce((a, b) => a + b, 0) + xml.vat.reduce((a, b) => a + b, 0)).toBeCloseTo(236, 2)
    expect(xml.net).toHaveLength(2)
  })
  it('🔴 an order in pounds is not printed as euros, and gets no XML', async () => {
    const { id } = await order('EBAY', '100.00', [{ quantity: 2, price: '100.00' }], { currencyCode: 'GBP' })
    await make(id)
    await expect(inside(() => generateFatturaPaXml(id))).rejects.toThrow('must be in euro')
    const html = await inside(() => invoiceHtml(id))
    expect(html).toContain('100,00\u00a0£')
    expect(html.slice(html.indexOf('<h2>Dettaglio'))).not.toContain('€')
  })
  it('an order without a line still says its sum', async () => {
    const { id } = await order('MANUAL', '30.00', [])
    expect(await htmlOf(id)).toMatchObject({ total: 30, lines: [{ all: 30 }] })
    expect((await xmlOf(id)).lines).toEqual([24.59])
  })
  it('🔴 the XML holds the rules of the exchange: the line, the sum of a rate, the VAT, and the order of the elements', async () => {
    const shop = { shopifyMetadata: { shipping_lines: [{ price: '7.77' }], line_items: [] } }
    const orders = [
      await order('SHOPIFY', '217.76', [{ quantity: 3, price: '33.33' }, { quantity: 7, price: '19.99', itVatRatePct: '10' }], shop),
      await order('EBAY', '101.03', [{ quantity: 3, price: '100.00', ebayMetadata: { discountAmount: 7.77 } }]),
      await order('EBAY', '0.99', [{ quantity: 2, price: '0.99' }]), await order('MANUAL', '999.99', [{ quantity: 7, price: '153.11' }]),
    ]
    for (const { id } of orders) {
      const { xml } = await xmlOf(id)
      const lines = xml.split('<DettaglioLinee>').slice(1).map((l) => l.split('</DettaglioLinee>')[0])
      const sums = new Map<number, number>()
      for (const line of lines) {
        const [pieces, each, all, rate] = ['Quantita', 'PrezzoUnitario', 'PrezzoTotale', 'AliquotaIVA'].map((tag) => numbers(line, tag)[0])
        const off = numbers(line, 'Importo')[0] ?? 0
        expect(Math.abs((each - off) * pieces - all)).toBeLessThan(0.0051) // 00423
        expect(each).toBeGreaterThanOrEqual(off)
        expect(line).toMatch(/<PrezzoUnitario>\d+\.\d{2,8}<\/PrezzoUnitario>\s*(<ScontoMaggiorazione>\s*<Tipo>SC<\/Tipo>\s*<Importo>\d+\.\d{2,8}<\/Importo>\s*<\/ScontoMaggiorazione>\s*)?<PrezzoTotale>\d+\.\d{2}<\/PrezzoTotale>\s*<AliquotaIVA>/)
        sums.set(rate, (sums.get(rate) ?? 0) + all)
      }
      const riepilogo = xml.split('<DatiRiepilogo>').slice(1)
      expect(riepilogo.map((r) => numbers(r, 'AliquotaIVA')[0]).sort()).toEqual([...sums.keys()].sort()) // 00443
      let total = 0
      for (const r of riepilogo) {
        const [rate, net, vat] = ['AliquotaIVA', 'ImponibileImporto', 'Imposta'].map((tag) => numbers(r, tag)[0])
        expect(net).toBeCloseTo(sums.get(rate)!, 6) // 00422
        expect(Math.abs(vat - Math.round(net * rate) / 100)).toBeLessThan(0.0101) // 00421
        total += net + vat
      }
      expect(numbers(xml, 'ImportoTotaleDocumento')[0]).toBeCloseTo(total, 6)
    }
  })
  it('🔴 what the channel left open stands as a note on the order; when nothing is open there is none', async () => {
    const notes = (orderId: string) => inside(() => db().orderNote.findMany({ where: { orderId } })) as Promise<Array<{ body: string }>>
    const ebay = await order('EBAY', '108.90', [{ quantity: 2, price: '100.00' }])
    await htmlOf(ebay.id); await xmlOf(ebay.id)
    const [note, ...more] = await notes(ebay.id)
    expect(more).toEqual([])
    expect(note.body).toMatch(/^Invoice \d{5}\/\d{4}: The buyer paid 8\.90 EUR more than the pieces\. The channel did not say what it is/)
    const shop = await order('SHOPIFY', '117.00', [{ quantity: 2, price: '50.00' }, { quantity: 1, price: '30.00' }])
    await htmlOf(shop.id)
    expect((await notes(shop.id))[0].body).toContain('The buyer got 13.00 EUR off. The channel did not say on which piece')
    const plain = await order('EBAY', '100.00', [{ quantity: 2, price: '100.00' }])
    await htmlOf(plain.id)
    expect(await notes(plain.id)).toEqual([])
  })
  it('🔴 without a total nothing is guessed: no number is taken', async () => {
    const { id } = await order('EBAY', '0.00', [{ quantity: 2, price: '100.00' }])
    await expect(make(id)).rejects.toThrow('sent no total')
    expect(await inside(() => db().fiscalInvoice.count({ where: { orderId: id } }))).toBe(0)
  })
})

describe('what was issued stays as it is', () => {
  it('🔴 an invoice with a number from before keeps its sum at every new download', async () => {
    const { id } = await order('EBAY', '100.00', [{ quantity: 2, price: '100.00' }])
    await inside(() => db().fiscalInvoice.create({ data: { orderId: id, fiscalYear: 2026, sequenceNumber: 900, invoiceNumber: '00900/2026', issuedAt: new Date('2026-12-01T10:00:00Z') } }))
    expect((await htmlOf(id)).total).toBe(200)
    expect((await xmlOf(id)).total).toBe(200)
  })
  it('🔴 one numbered while the business counted the goods only says what it said then: the eBay line once, no shipping', async () => {
    const { id } = await order('EBAY', '108.90', [{ quantity: 2, price: '100.00' }])
    await inside(() => db().fiscalInvoice.create({ data: { orderId: id, fiscalYear: 2026, sequenceNumber: 901, invoiceNumber: '00901/2026', issuedAt: new Date('2026-12-24T12:00:00Z') } }))
    expect(await htmlOf(id)).toMatchObject({ total: 100, lines: [{ each: 50, all: 100 }] })
    expect((await xmlOf(id)).total).toBe(100)
    forgetWrongPapers()
    expect((await inside(() => wrongPapers())).goodsOnly.find((p) => p.number === '00901/2026')).toMatchObject({ onPaper: 10000, right: 10890, difference: -890, why: 'without the shipping' })
  })
  it('🔴 an invoice of today keeps its sum when the order changes later', async () => {
    const { id, items } = await order('EBAY', '100.00', [{ quantity: 2, price: '100.00' }])
    expect((await htmlOf(id)).total).toBe(100)
    await inside(async () => { await db().order.update({ where: { id }, data: { totalPrice: '60.00' } }); await db().orderItem.update({ where: { id: items[0].id }, data: { sku: 'TEST-OTHER-SIZE', itVatRatePct: '10' } }) })
    const paper = await htmlOf(id)
    expect(paper).toMatchObject({ total: 100, lines: [{ name: 'TEST-SKU-1' }] })
    expect((await xmlOf(id)).total).toBe(100)
  })
})

describe('a credit note', () => {
  const refund = async (orderId: string, amountCents: number) => inside(async () => {
    const ret = await db().return.create({ data: { orderId, channel: 'EBAY', status: 'REFUNDED', refundStatus: 'REFUNDED' } })
    return db().refund.create({ data: { returnId: ret.id, amountCents, channel: 'EBAY' } }) as Promise<{ id: string }>
  })
  it('🔴 shares the refund over the lines as they were paid', async () => {
    const { id } = await order('EBAY', '130.00', [{ quantity: 2, price: '100.00' }, { quantity: 1, price: '30.00' }])
    await make(id)
    const refundId = (await refund(id, 6500)).id
    await inside(() => assignCreditNoteNumber(refundId))
    const { xml } = await inside(() => generateCreditNoteXml(refundId))
    expect(numbers(xml, 'ImportoTotaleDocumento')[0]).toBe(65)
    const lines = numbers(xml, 'PrezzoTotale')
    expect(lines[0] * 1.22).toBeCloseTo(50, 1)
    expect(lines[1] * 1.22).toBeCloseTo(15, 1)
  })
})

describe('the takings of a day', () => {
  const shop = (day: string, totalPrice: string, items: Line[], more: object = {}) => order('SHOPIFY', totalPrice, items, { fiscalKind: 'B2C', partitaIva: null, purchaseDate: new Date(`${day}T10:00:00Z`), ...more })
  it('🔴 are what the buyers paid: less the discounts, with the shipping', async () => {
    await shop('2026-12-11', '95.00', [{ quantity: 2, price: '50.00' }], { shopifyMetadata: { shipping_lines: [{ price: '5.00' }], line_items: [] } })
    await shop('2026-12-11', '30.00', [{ quantity: 1, price: '30.00', itVatRatePct: '10' }])
    const day = await inside(() => generateCorrispettiviDaily('2026-12-11'))
    expect(day).toMatchObject({ orderCount: 2, grandTotal: 125 })
    expect(day.byRate.map((r) => [r.rate, Math.round((r.imponibile + r.imposta) * 100) / 100])).toEqual([[22, 95], [10, 30]])
    expect(day.xml).toContain('<TotaleGenerale>125.00</TotaleGenerale>')
  })
  it('🔴 a day before the setting keeps its old sum; the first day of it has what the buyers paid', async () => {
    for (const day of ['2026-12-12', '2026-12-13']) await shop(day, '80.00', [{ quantity: 2, price: '50.00' }])
    await countsPaidFrom('2026-12-13')
    expect((await inside(() => generateCorrispettiviDaily('2026-12-12'))).grandTotal).toBe(100)
    expect((await inside(() => generateCorrispettiviDaily('2026-12-13'))).grandTotal).toBe(80)
    await countsPaidFrom('2026-01-01')
  })
  it('an order without a total is named, never left out in silence', async () => {
    const { id } = await shop('2026-12-14', '0.00', [{ quantity: 1, price: '30.00' }])
    expect((await inside(() => generateCorrispettiviDaily('2026-12-14')))).toMatchObject({ grandTotal: 30, toCheck: [{ orderId: id }] })
  })
})

describe('the list for the accountant', () => {
  const old = async (orderId: string, sequenceNumber: number) => inside(() => db().fiscalInvoice.create({ data: { orderId, fiscalYear: 2026, sequenceNumber, invoiceNumber: `00${sequenceNumber}/2026`, issuedAt: new Date('2026-12-01T10:00:00Z') } }))
  const list = async () => { forgetWrongPapers(); return inside(() => wrongPapers()) }

  it('🔴 names every paper of before that says another sum, with both sums, and no right one', async () => {
    const before = await list()
    const two = await order('EBAY', '100.00', [{ quantity: 2, price: '100.00' }])
    const three = await order('EBAY', '185.90', [{ quantity: 3, price: '150.00' }, { quantity: 1, price: '30.00' }])
    const promo = await order('SHOPIFY', '90.00', [{ quantity: 2, price: '50.00' }])
    const right = await order('EBAY', '50.00', [{ quantity: 1, price: '50.00' }])
    const lost = await order('EBAY', '0.00', [{ quantity: 2, price: '80.00' }])
    for (const [i, o] of [two, three, promo, right, lost].entries()) await old(o.id, 910 + i)
    const papers = (await list()).papers.filter((p) => !before.papers.some((b) => b.number === p.number))
    expect(papers.map((p) => [p.kind, p.number, p.onPaper, p.right, p.difference, p.why])).toEqual([
      ['INVOICE', '00910/2026', 20000, 10000, 10000, 'a line with 2 or more pieces was counted more than once'],
      ['INVOICE', '00911/2026', 48000, 18590, 29410, 'a line with 2 or more pieces was counted more than once; without the shipping'],
      ['INVOICE', '00914/2026', 16000, null, null, 'a line with 2 or more pieces was counted more than once; the channel sent no total: look at the order there'],
    ])
    expect(papers[0]).toMatchObject({ vatOnPaper: 3607, vatRight: 1803, order: { id: two.id, channel: 'EBAY' } })
    // Whoever typed the eBay sums of that day from these two invoices typed at most this much too much.
    expect((await list()).typedDays.find((d) => d.day === '2026-12-10')).toMatchObject({ day: '2026-12-10', invoices: expect.any(Number) })
    expect(papers.map((p) => p.saleDay)).toEqual(['2026-12-10', '2026-12-10', '2026-12-10'])
    // A discount that is not on it is no mistake of Nexus: that paper stands in the other list.
    expect((await list()).goodsOnly.find((p) => p.number === '00912/2026')).toMatchObject({ onPaper: 10000, right: 9000, difference: 1000, why: 'without the discount' })
    // The sum in the list is the sum a new download prints.
    expect((await htmlOf(two.id)).total * 100).toBe(papers[0].onPaper)
  })
  it('🔴 days of takings before the setting stand apart, and the eBay orders that no takings ever held', async () => {
    const shop = (day: string, total: string, items: Line[]) => order('SHOPIFY', total, items, { fiscalKind: 'B2C', partitaIva: null, purchaseDate: new Date(`${day}T10:00:00Z`) })
    await shop('2026-11-20', '80.00', [{ quantity: 2, price: '50.00' }])
    await shop('2026-11-21', '100.00', [{ quantity: 2, price: '50.00' }])
    const ebay = await order('EBAY', '105.00', [{ quantity: 2, price: '100.00' }], { fiscalKind: 'B2C', partitaIva: null, purchaseDate: new Date('2026-11-20T10:00:00Z') })
    expect((await list()).goodsOnlyCounts.days).toBe(0)
    await countsPaidFrom('2026-12-01')
    const answer = await list()
    await countsPaidFrom('2026-01-01')
    expect(answer.goodsOnly.filter((p) => p.kind === 'DAY').map((p) => [p.number, p.onPaper, p.right, p.why])).toEqual([['2026-11-20', 10000, 8000, 'without the discount']])
    expect(answer.ebayOrders.find((o) => o.id === ebay.id)).toMatchObject({ shown: 20000, right: 10000, difference: 10000, paid: 10500 })
  })
  it('🔴 by how much a day typed by hand can be too high: per day of the sale, never below zero, only euros', () => {
    const paper = (saleDay: string | null, difference: number | null) => ({ saleDay, difference }) as never
    const shown = (day: string, shownCents: number, paid: number | null, currency = 'EUR') => ({ id: '', number: '', day, currency, shown: shownCents, right: 10000, difference: 0, paid })
    expect(typedDaysOf([paper('2026-10-02', 5000), paper('2026-10-02', -300), paper(null, 900), paper('2026-10-01', null)], [shown('2026-10-02', 20000, 10500), shown('2026-10-03', 20000, null), shown('2026-10-03', 20000, 10000, 'GBP')], true))
      .toEqual([{ day: '2026-10-02', invoices: 1, orders: 1, tooHigh: 14500 }, { day: '2026-10-03', invoices: 0, orders: 1, tooHigh: 10000 }])
  })
  it('an invoice made now never comes into the list, and the line says how many', async () => {
    const before = (await list()).papers.length
    const now = await order('EBAY', '100.00', [{ quantity: 2, price: '100.00' }])
    await htmlOf(now.id)
    const answer = await list()
    expect(answer.papers).toHaveLength(before)
    expect(papersFix(answer)).toMatchObject({ kind: 'WRONG_PAPERS', orders: before, title: expect.stringContaining(`${before} papers show`), detail: expect.stringContaining('Your accountant must see them.') })
    const one = answer.papers.filter((p) => p.number === '00910/2026')
    expect(papersFix({ ...answer, papers: one, tooMuch: 1, counts: { invoices: 1, creditNotes: 0 } })).toMatchObject({ title: '1 paper shows too much', detail: '1 invoice. Your accountant must see them.' })
    expect(papersFix({ ...answer, papers: [], ebayOrders: answer.ebayOrders.slice(0, 1) })).toMatchObject({ kind: 'WRONG_PAPERS', title: '1 eBay order showed too much' })
    expect(papersFix({ ...answer, papers: [], ebayOrders: [] })).toBeNull()
  })
})

describe('takings by day, with eBay beside them', () => {
  const period = { firstDay: '2026-11-10', lastDay: '2026-11-12', from: new Date('2026-11-09T23:00:00Z'), to: new Date('2026-11-12T23:00:00Z'), timeZone: 'Europe/Rome' }
  const sold = (channel: string, at: string, total: string, items: Line[], more: object = {}) => order(channel, total, items, { fiscalKind: 'B2C', partitaIva: null, marketplace: channel === 'EBAY' ? 'EBAY-GLOBAL' : 'IT', purchaseDate: new Date(at), ...more })

  it('🔴 the file has no eBay order; eBay stands beside it with what the buyers paid, by VAT rate', async () => {
    await sold('SHOPIFY', '2026-11-10T10:00:00Z', '95.00', [{ quantity: 2, price: '50.00' }])
    const two = await sold('EBAY', '2026-11-10T11:00:00Z', '108.90', [{ quantity: 2, price: '100.00' }])
    await make(two.id)
    await sold('EBAY', '2026-11-10T12:00:00Z', '110.00', [{ quantity: 1, price: '110.00', itVatRatePct: '10' }])
    // Not in the sum: cancelled, a company, another country; named to look at: no total, pounds, no country.
    await sold('EBAY', '2026-11-10T13:00:00Z', '999.00', [{ quantity: 1, price: '999.00' }], { status: 'CANCELLED' })
    await sold('EBAY', '2026-11-10T13:00:00Z', '999.00', [{ quantity: 1, price: '999.00' }], { fiscalKind: 'B2B', partitaIva: 'IT01234567890' })
    await sold('EBAY', '2026-11-10T13:00:00Z', '999.00', [{ quantity: 1, price: '999.00' }], { shippingAddress: { countryCode: 'DE' } })
    await sold('EBAY', '2026-11-10T13:00:00Z', '0.00', [{ quantity: 1, price: '999.00' }], { channelOrderId: 'TEST-NO-TOTAL' })
    await sold('EBAY', '2026-11-10T13:00:00Z', '999.00', [{ quantity: 1, price: '999.00' }], { channelOrderId: 'TEST-POUNDS', currencyCode: 'GBP' })
    await sold('EBAY', '2026-11-10T13:00:00Z', '999.00', [{ quantity: 1, price: '999.00' }], { channelOrderId: 'TEST-NO-COUNTRY', shippingAddress: {} })
    // 23:30 UTC is the next day in Italy.
    await sold('EBAY', '2026-11-11T23:30:00Z', '40.00', [{ quantity: 2, price: '40.00' }], { status: 'REFUNDED' })
    const { days, apart } = await inside(() => takingsByDay(period))
    expect(apart).toEqual({ companies: 1, abroad: 1 })
    expect(days.map((d) => d.day)).toEqual(['2026-11-10', '2026-11-12'])
    expect(days[0]).toMatchObject({ goodsOnly: false, file: { orders: 1, sum: 9500, buyersPaid: 9500 } })
    expect(days[0].ebay).toMatchObject({ orders: 2, sum: 21890, buyersPaid: 21890, byRate: [{ rate: 22, net: 8926, vat: 1964 }, { rate: 10, net: 10000, vat: 1000 }], withInvoice: { orders: 1, sum: 10890 }, paidBack: 0 })
    expect([...days[0].ebay.toCheck].sort()).toEqual(['TEST-NO-COUNTRY', 'TEST-NO-TOTAL', 'TEST-POUNDS'])
    expect(days[1].ebay).toMatchObject({ orders: 1, sum: 4000 })
    // The file itself did not change.
    expect((await inside(() => generateCorrispettiviDaily('2026-11-10')))).toMatchObject({ orderCount: 1, grandTotal: 95 })
  })
  it('🔴 money paid back stands apart, on the day it went back', async () => {
    const { id } = await sold('EBAY', '2026-11-10T09:00:00Z', '60.00', [{ quantity: 1, price: '60.00' }])
    await inside(async () => {
      const ret = await db().return.create({ data: { orderId: id, channel: 'EBAY', status: 'REFUNDED', refundStatus: 'REFUNDED', refundedAt: new Date('2026-11-11T10:00:00Z') } })
      await db().refund.create({ data: { returnId: ret.id, amountCents: 6000, channel: 'EBAY', channelStatus: 'POSTED', channelPostedAt: new Date('2026-11-11T10:00:00Z') } })
    })
    const { days } = await inside(() => takingsByDay(period))
    expect(days.find((d) => d.day === '2026-11-11')!.ebay).toMatchObject({ orders: 0, sum: 0, paidBack: 6000 })
    expect(days.find((d) => d.day === '2026-11-10')!.ebay).toMatchObject({ orders: 3, sum: 27890, paidBack: 0 })
    const { body } = await inside(() => taxFile({ period, filter: { channels: [], markets: [], brands: [] }, fresh: true } as never, 'takings'))
    expect(body).toContain('2026-11-10,In the file of the day,1,22,77.87,17.13,95.00,')
    expect(body).toContain('2026-11-10,Not inside: eBay,3,10,100.00,10.00,110.00,')
    expect(body).toContain('"eBay, paid back on this day"')
    expect(body).toContain('TEST-POUNDS: no total')
  })
})
