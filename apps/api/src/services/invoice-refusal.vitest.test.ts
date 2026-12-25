/**
 * Which orders may take an invoice number, the stamp duty, why a line has no VAT, and the electronic invoice of a buyer in
 * another country. Real PostgreSQL (PGlite); every shop, buyer and number is invented.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../test-support/formula-database.js'

vi.setConfig({ testTimeout: 60_000, hookTimeout: 120_000 })
let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../db.js', async () => {
  const { contextualDatabase } = await import('../lib/database-context.js')
  let wrapped: object | null = null
  return { default: new Proxy({}, { get: (_t, key) => Reflect.get((wrapped ??= contextualDatabase(database.client as never)), key) }) }
})
import { inside, NOT_MARKED, numbers, paperShop, TEST_ISSUER, words, type TestLine } from '../test-support/paper-shop.js'
import { assignCreditNoteNumber } from './credit-note.service.js'
import { taxMissing, readTaxData } from './customers/tax-data.js'
import { taxPapers } from './numbers/tax.js'

const db = () => database.client as any
const { order, refund, htmlOf, xmlOf, creditOf, invoicesOf, make } = paperShop(db)
const LINE: TestLine[] = [{ quantity: 1, price: '122.00' }]
const free = (nature?: string, price = '200.00'): TestLine[] => [{ quantity: 1, price, itVatRatePct: '0', ...(nature ? { itVatNature: nature } : {}) }]
const seat = (country: string, more: object = {}) => ({ shippingAddress: { fullName: 'Prova GmbH', addressLine1: 'Prüfweg 4', city: 'Prüfstadt', postalCode: '50667', stateOrProvince: 'NW', countryCode: country }, ...more })

beforeAll(async () => {
  for (const [key, value] of Object.entries(TEST_ISSUER)) vi.stubEnv(`NEXUS_ISSUER_${key}`, value)
  database = await formulaDatabase()
})
afterAll(async () => { vi.unstubAllEnvs(); await database?.close() })

describe('an order that may not have a number takes none, on every way', () => {
  it.each([
    ['cancelled', { status: 'CANCELLED' }, 'is cancelled'], ['not paid', { status: 'AWAITING_PAYMENT' }, 'not paid yet'], ['pending', { status: 'PENDING' }, 'not paid yet'],
    ['in the trash', { deletedAt: new Date() }, 'in the trash'], ['paid back', { status: 'REFUNDED' }, 'All the money went back'],
    ['a company without its tax data', { partitaIva: null }, 'no tax code yet'], ['a company without SDI code and PEC', { codiceDestinatario: null, pecEmail: null }, 'no tax code yet'],
    ['a foreign Amazon market', { channel: 'AMAZON', marketplace: 'DE', ...NOT_MARKED }, 'stays a draft'],
  ])('🔴 %s', async (_name, more, why) => {
    const { id } = await order('SHOPIFY', '122.00', LINE, more)
    await expect(make(id)).rejects.toThrow(why)
    expect(await invoicesOf(id)).toEqual([])
  })
  it('🔴 0 euro, and all the money paid back in parts', async () => {
    const nothing = await order('MANUAL', '0', [{ quantity: 1, price: '0' }])
    await expect(make(nothing.id)).rejects.toThrow(/No number was taken/)
    const { id } = await order('SHOPIFY', '122.00', LINE)
    for (const cents of [6100, 6100]) await inside(async () => db().refund.update({ where: { id: (await refund(id, cents)).id }, data: { channelStatus: 'POSTED' } }))
    await expect(make(id)).rejects.toThrow('All the money went back')
  })
  it('🔴 a swap parcel says so, not that a total is missing', async () => {
    const first = await order('SHOPIFY', '122.00', LINE)
    const { returnId } = await inside(() => refund(first.id, 100)) as unknown as { returnId: string }
    const swap = await order('MANUAL', '0', [{ quantity: 1, price: '122.00' }], { replacesReturnId: returnId })
    await expect(make(swap.id)).rejects.toThrow('swap parcel has no invoice')
  })
  it('a part paid back, or a refund that failed, is no reason', async () => {
    const { id } = await order('SHOPIFY', '122.00', LINE)
    await inside(async () => db().refund.update({ where: { id: (await refund(id, 6100)).id }, data: { channelStatus: 'POSTED' } }))
    await inside(async () => db().refund.update({ where: { id: (await refund(id, 12200)).id }, data: { channelStatus: 'FAILED' } }))
    expect((await make(id)).invoiceNumber).toMatch(/^\d{5}\//)
  })
  it('🔴 a line with 0 % and no reason', async () => {
    const { id } = await order('SHOPIFY', '200.00', free())
    await expect(make(id)).rejects.toThrow('nobody said why')
  })
})

describe('stamp duty of 2 euro', () => {
  it.each([['N3.1', false], ['N3.2', false], ['N7', false], ['N2.1', true], ['N2.2', true], ['N3.5', true]])('🔴 %s: owed = %s; the total is what the buyer paid', async (nature, owed) => {
    const { id } = await order('SHOPIFY', '200.00', free(nature))
    await make(id)
    const { html, total } = await htmlOf(id)
    expect(total).toBe(200)
    expect(html.includes('Imposta di bollo')).toBe(owed)
    const { xml } = await xmlOf(id)
    expect([numbers(xml, 'ImportoBollo'), numbers(xml, 'ImportoTotaleDocumento')]).toEqual([owed ? [2] : [], [200]])
  })
  it('🔴 not under 77.47, and never while nobody chose a reason', async () => {
    const small = await order('SHOPIFY', '77.47', free('N2.2', '77.47'))
    expect((await htmlOf(small.id)).html).not.toContain('Imposta di bollo')
    const open = await htmlOf((await order('SHOPIFY', '200.00', free())).id)
    expect(open.html).not.toContain('Imposta di bollo')
    expect(open.html).toContain('nessuno ha ancora scelto il motivo')
    expect(open.total).toBe(200)
  })
  it('a number from before keeps the 2 euro on top, and says no reason', async () => {
    const { id } = await order('SHOPIFY', '200.00', free('N3.1'))
    await inside(() => db().fiscalInvoice.create({ data: { orderId: id, fiscalYear: 2026, sequenceNumber: 970, invoiceNumber: '00970/2026', issuedAt: new Date('2026-12-20T10:00:00Z') } }))
    const { html, total } = await htmlOf(id)
    expect(total).toBe(202)
    expect(html).not.toContain('esportazioni')
    expect(numbers((await xmlOf(id)).xml, 'ImportoTotaleDocumento')).toEqual([202])
  })
})

describe('how the sums stand on the page', () => {
  it('🔴 "1.249,50 €" has its point, and the price of a piece says that it holds the VAT; a number from before keeps its words', async () => {
    const { id } = await order('SHOPIFY', '1249.50', [{ quantity: 1, price: '1249.50' }])
    const now = (await htmlOf(id)).html
    expect(now).toContain('1.249,50\u00a0€')
    expect(now).toContain('Prezzo unit. IVA inclusa')
    const free0 = await order('SHOPIFY', '200.00', free('N3.2'))
    expect((await htmlOf(free0.id)).html).not.toContain('IVA inclusa')
    await inside(() => db().fiscalInvoice.create({ data: { orderId: id, fiscalYear: 2026, sequenceNumber: 990, invoiceNumber: '00990/2026', issuedAt: new Date('2026-12-20T10:00:00Z') } }))
    expect((await htmlOf(id)).html).not.toContain('IVA inclusa')
  })
})

describe('why there is no VAT', () => {
  it('🔴 the printed invoice says the reason with its law', async () => {
    const { id } = await order('SHOPIFY', '200.00', free('N3.2'))
    await make(id)
    expect((await htmlOf(id)).html).toContain('IVA 0%: Non imponibile - cessioni intracomunitarie (art. 41 DL 331/93).')
    expect(words((await xmlOf(id)).xml, 'RiferimentoNormativo')).toEqual(['Non imponibile - cessioni intracomunitarie (art. 41 DL 331/93)'])
  })
})

describe('the electronic invoice of a buyer in another country', () => {
  const buyerOf = (xml: string) => {
    const block = xml.slice(xml.indexOf('<CessionarioCommittente>'), xml.indexOf('</CessionarioCommittente>'))
    return { sdi: words(xml, 'CodiceDestinatario'), pec: words(xml, 'PECDestinatario'), country: words(block, 'IdPaese'), code: words(block, 'IdCodice'), cap: words(block, 'CAP'), street: words(block, 'Indirizzo'), province: words(block, 'Provincia'), nation: words(block, 'Nazione') }
  }
  it('🔴 a German company: its own letters, XXXXXXX, five zeros, no province; the credit note too', async () => {
    const { id } = await order('SHOPIFY', '200.00', free('N3.2'), seat('DE', { partitaIva: 'DE123456789', codiceDestinatario: null, pecEmail: null }))
    await make(id)
    const right = { sdi: ['XXXXXXX'], pec: [], country: ['DE'], code: ['123456789'], cap: ['00000'], street: ['50667 Prüfweg 4'], province: [], nation: ['DE'] }
    expect(buyerOf((await xmlOf(id)).xml)).toEqual(right)
    const back = (await refund(id, 10000)).id
    await inside(() => assignCreditNoteNumber(back))
    const credit = (await creditOf(back)).xml
    expect(buyerOf(credit)).toEqual(right)
    // The file knows only the letters of Western Europe.
    expect(credit.replace(/^<\?xml[^>]*>/, '')).toMatch(/^[\n\x20-\x7e\xa0-\xff]*$/)
  })
  it('🔴 a private buyer abroad: seven zeros; a private buyer in Italy is refused in words', async () => {
    const abroad = await order('SHOPIFY', '122.00', [{ quantity: 1, price: '122.00', itVatRatePct: '22' }], { ...seat('FR'), fiscalKind: 'B2C', partitaIva: null })
    await make(abroad.id)
    expect(buyerOf((await xmlOf(abroad.id)).xml)).toMatchObject({ sdi: ['XXXXXXX'], country: ['FR'], code: ['0000000'], nation: ['FR'] })
    const home = await order('SHOPIFY', '122.00', LINE, { ...seat('IT'), fiscalKind: 'B2C', partitaIva: null })
    await make(home.id)
    await expect(xmlOf(home.id)).rejects.toThrow('private person in Italy')
  })
  it('an Italian company: as it was, its PEC only when it has no seven signs', async () => {
    const pec = await order('SHOPIFY', '122.00', LINE, { ...seat('IT'), codiceDestinatario: null, pecEmail: 'prova@pec.example.test' })
    const code = await order('SHOPIFY', '122.00', LINE, { ...seat('IT'), codiceDestinatario: 'ABC1234', pecEmail: 'prova@pec.example.test' })
    for (const { id } of [pec, code]) await make(id)
    expect(buyerOf((await xmlOf(pec.id)).xml)).toMatchObject({ sdi: ['0000000'], pec: ['prova@pec.example.test'], country: ['IT'], code: ['01234567890'], cap: ['50667'], province: ['NW'] })
    expect(buyerOf((await xmlOf(code.id)).xml)).toMatchObject({ sdi: ['ABC1234'], pec: [] })
  })
  it('🔴 the limits of the file: street 60 (the second line only when both fit), name 80, town 60, a province of two letters', async () => {
    const long = (n: number) => 'Via Prova Lunga '.repeat(10).slice(0, n - 1) + '1'
    const fileOf = async (address: object) => {
      const { id } = await order('SHOPIFY', '122.00', LINE, { shippingAddress: { fullName: 'Prova Uno', addressLine1: 'Via Prova 1', city: 'Testville', postalCode: '10000', countryCode: 'IT', ...address } })
      await make(id)
      const [{ xml }, { html }] = [await xmlOf(id), await htmlOf(id)]
      return { ...buyerOf(xml), name: words(xml, 'Denominazione').at(-1), town: words(xml, 'Comune').at(-1), html }
    }
    expect((await fileOf({ addressLine1: long(50), addressLine2: 'Scala B', stateOrProvince: 'ts' }))).toMatchObject({ street: [`${long(50)}, Scala B`], province: ['TS'] })
    const cut = await fileOf({ addressLine1: long(50), addressLine2: 'Scala B, 3rd floor', stateOrProvince: 'Napoli', company: long(90), city: long(70) })
    expect(cut).toMatchObject({ street: [long(50)], province: [], name: long(90).slice(0, 80).trim(), town: long(70).slice(0, 60).trim() })
    expect(cut.html).toContain(`${long(50)}, Scala B, 3rd floor`)
    expect((await fileOf({ addressLine1: long(70) })).street[0]).toHaveLength(60)
  })
  it('🔴 its VAT number can be typed, and it needs no Italian address', () => {
    expect(readTaxData({ fiscalKind: 'B2B', partitaIva: 'de 123456789' })).toMatchObject({ partitaIva: 'DE123456789' })
    expect(taxMissing({ partitaIva: 'DE123456789' }, true)).toEqual([])
    expect(taxMissing({ partitaIva: 'IT01234567890' }, true)).toEqual(['invoiceAddress'])
    expect(readTaxData({ partitaIva: 'IT123' })).toMatchObject({ field: 'partitaIva' })
  })
})

describe('the list for the accountant says what stands on the paper', () => {
  const listed = (firstDay: string, lastDay = firstDay) => inside(() => taxPapers({ firstDay, lastDay }))
  const numbered = (orderId: string, sequenceNumber: number, at: string) => inside(() => db().fiscalInvoice.create({ data: { orderId, fiscalYear: 2026, sequenceNumber, invoiceNumber: `00${sequenceNumber}/2026`, issuedAt: new Date(at) } }))
  it('🔴 goods of 100 with 22 paid for shipping, and a company abroad: the sums of the invoice, not of the sale', async () => {
    const home = await order('EBAY', '122.00', [{ quantity: 1, price: '100.00' }])
    const abroad = await order('SHOPIFY', '122.00', LINE, seat('DE', { partitaIva: 'DE123456789' }))
    await numbered(home.id, 980, '2026-10-05T10:00:00Z')
    await numbered(abroad.id, 981, '2026-10-05T10:00:00Z')
    const { invoices } = await listed('2026-10-05')
    for (const [id, net, vat] of [[home.id, 8197, 1803], [abroad.id, 10000, 2200]] as const) {
      expect(invoices.find((i) => i.orderId === id)).toMatchObject({ net, vat, currency: 'EUR' })
      const xml = (await xmlOf(id)).xml
      expect([numbers(xml, 'ImponibileImporto')[0], numbers(xml, 'Imposta')[0]]).toEqual([net / 100, vat / 100])
    }
    const back = (await refund(home.id, 5000)).id
    await inside(() => assignCreditNoteNumber(back, { at: new Date('2026-10-06T10:00:00Z') }))
    expect((await listed('2026-10-06')).creditNotes).toMatchObject([{ net: 4098 }])
  })
  it('🔴 late in the evening: the list has the invoice on the day that is printed on it', async () => {
    const { id } = await order('SHOPIFY', '122.00', LINE)
    await numbered(id, 982, '2026-03-31T22:30:00Z')
    expect((await listed('2026-01-01', '2026-03-31')).invoices).toMatchObject([{ number: '00982/2026', day: '2026-03-31' }])
    expect((await listed('2026-04-01', '2026-06-30')).invoices).toEqual([])
    expect((await htmlOf(id)).html).toContain('31/03/2026')
    expect(words((await xmlOf(id)).xml, 'Data')).toEqual(['2026-03-31'])
  })
})
