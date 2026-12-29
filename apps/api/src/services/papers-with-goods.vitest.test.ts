/**
 * The papers beside the invoice: the withdrawal form, the packing slip and the customs paper. Each says who and what in words a
 * person can read, and never a nickname, a made-up mail address or a guessed weight. Real PostgreSQL (PGlite); all invented.
 */
import { inflateSync } from 'node:zlib'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../test-support/formula-database.js'

vi.setConfig({ testTimeout: 60_000, hookTimeout: 120_000 })
let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../db.js', async () => {
  const { contextualDatabase } = await import('../lib/database-context.js')
  let wrapped: object | null = null
  return { default: new Proxy({}, { get: (_t, key) => Reflect.get((wrapped ??= contextualDatabase(database.client as never)), key) }) }
})
import { inside, NOT_MARKED, paperShop, TEST_ISSUER } from '../test-support/paper-shop.js'
import { customsDeclarationHtml, goodsWords } from './customs-declaration.service.js'
import { packingSlipHtml } from './fiscal-pdf.service.js'
import { withVariant } from './orders/piece-names.js'
import { withdrawalFormOf, withdrawalHeld } from './return-comms/withdrawal-form.js'

const db = () => database.client as any
const { order } = paperShop(db)
const EBAY = { ...NOT_MARKED, customerName: 'fast_rider_77', customerEmail: 'fast_rider_77@buyer.ebay.invalid', ebayMetadata: { buyer: { username: 'fast_rider_77' } }, shippingAddress: { fullName: 'Prova Uno', company: 'Officina Prova', addressLine1: 'Via Prova 1', addressLine2: 'Scala B', city: 'Testville', postalCode: '10000', countryCode: 'IT' } }
/** The words and the number of pages of a PDF made with pdfkit. */
function read(pdf: Buffer): { pages: number; text: string } {
  const raw = pdf.toString('latin1')
  const parts = [...raw.matchAll(/stream\r?\n/g)].flatMap((m) => { try { return [inflateSync(pdf.subarray(m.index! + m[0].length)).toString('latin1')] } catch { return [] } })
  const words = parts.join('\n').split('\n').map((line) => [...line.matchAll(/<([0-9a-f]+)>/gi)].map((m) => Buffer.from(m[1], 'hex').toString('latin1')).join('')).filter(Boolean)
  return { pages: (raw.match(/\/Type \/Page\b(?!s)/g) ?? []).length, text: words.join('\n') }
}
async function withLine(channel: string, more: object, product = 'jacket-m') {
  const made = await order(channel, '122.00', [{ sku: product, quantity: 1, price: '122.00' }], more)
  await inside(() => db().orderItem.update({ where: { id: made.items[0].id }, data: { productId: product } }))
  return made
}

beforeAll(async () => {
  for (const [key, value] of Object.entries(TEST_ISSUER)) vi.stubEnv(`NEXUS_ISSUER_${key}`, value)
  database = await formulaDatabase()
  await inside(async () => {
    await db().warehouse.create({ data: { id: 'wh', code: 'WH', name: 'Test' } })
    await db().product.create({ data: { id: 'jacket', sku: 'jacket', name: 'Giacca Prova', basePrice: '1', isParent: true, productType: 'JACKET', translations: { create: [{ language: 'it', name: 'Giacca moto Prova' }, { language: 'en', name: 'Prova motorcycle jacket' }] } } })
    await db().product.create({ data: { id: 'jacket-m', sku: 'jacket-m', name: 'Giacca Prova M', basePrice: '1', parentId: 'jacket', variantAttributes: { Taglia: 'M', Colore: 'Nero' }, weightValue: '1.2', weightUnit: 'kg' } })
    await db().product.create({ data: { id: 'glove', sku: 'glove', name: 'Guanto Prova', basePrice: '1' } })
  })
})
afterAll(async () => { vi.unstubAllEnvs(); await database?.close() })

describe('the withdrawal form', () => {
  const form = async (orderId: string, items = 1) => {
    const ret = await inside(() => db().return.create({ data: { orderId, channel: 'EBAY', status: 'REQUESTED', rmaNumber: `RMA-${orderId}`.slice(0, 20), items: { create: Array.from({ length: items }, () => ({ sku: 'jacket-m', productId: 'jacket-m', quantity: 1 })) } } })) as { id: string }
    return read((await inside(() => withdrawalFormOf(ret.id)))!.pdf)
  }
  it('🔴 eBay: the real name and the whole address, no nickname, no made-up mail, one page', async () => {
    const { pages, text } = await form((await withLine('EBAY', EBAY)).id)
    expect(pages).toBe(1)
    for (const words of ['Modulo di recesso tipo', 'Model withdrawal form', 'Prova Uno', 'Via Prova 1, Scala B', '10000 Testville IT', 'Giacca moto Prova']) expect(text).toContain(words)
    expect(text).not.toMatch(/fast_rider|invalid/)
  })
  it('🔴 a shop order: the street too', async () => {
    const { text } = await form((await withLine('SHOPIFY', { ...NOT_MARKED, customerName: 'Prova Uno', shippingAddress: { name: 'Prova Uno', address1: 'Via Prova 1', city: 'Testville', zip: '10000', country: 'Italy', country_code: 'IT' } })).id)
    expect(text).toContain('Via Prova 1')
    expect(text).toContain('10000 Testville IT')
  })
  it('🔴 nobody knows the name: a line to fill in, never the channel\'s stand-in', async () => {
    const { text } = await form((await withLine('AMAZON', { ...NOT_MARKED, customerName: 'Amazon customer', customerEmail: '', shippingAddress: { City: 'Testville', PostalCode: '10000', CountryCode: 'IT' } })).id)
    expect(text).toContain('Name of consumer(s): ____')
    expect(text).not.toContain('Amazon customer')
  })
  it('🔴 a company gets none, and the words say why', async () => {
    const { id } = await withLine('EBAY', { ...EBAY, fiscalKind: 'B2B', partitaIva: 'IT01234567890' })
    await expect(form(id)).rejects.toThrow('for private buyers only')
    expect([withdrawalHeld(null), withdrawalHeld({ fiscalKind: null, partitaIva: null })]).toEqual(['There is no order for it yet.', null])
  })
  it('🔴 thirty-five pieces: the heads of the table stand on every page, and nothing stands under the foot', async () => {
    const { pages, text } = await form((await withLine('EBAY', EBAY)).id, 35)
    expect(pages).toBeGreaterThan(1)
    expect(text.split('Articolo / Item')).toHaveLength(pages + 1)
  })
  it('🔴 twelve pieces with long names stay on one page', async () => {
    expect((await form((await withLine('EBAY', EBAY)).id, 12)).pages).toBe(1)
  })
})

describe('the packing slip', () => {
  it('🔴 the company, the second line of the address, and the name of the piece with colour and size', async () => {
    const html = await inside(async () => packingSlipHtml((await withLine('EBAY', EBAY)).id))
    const to = html.slice(html.indexOf('Ship to'), html.indexOf('<table>'))
    expect([...to.matchAll(/<div>(?:<strong>)?([^<]+)/g)].map((m) => m[1].trim()).filter(Boolean)).toEqual(['Prova Uno', 'Officina Prova', 'Via Prova 1', 'Scala B', '10000 Testville (IT)'])
    expect(html).toContain('Giacca moto Prova · Nero · M')
    expect(html).not.toMatch(/fast_rider/)
  })
  it('colour and size are said once', () => {
    expect([withVariant('Giacca Storm Nero M', 'Nero · M'), withVariant('Giacca Storm Nero', 'Nero · M'), withVariant('Giacca', null)]).toEqual(['Giacca Storm Nero M', 'Giacca Storm Nero · M', 'Giacca'])
  })
})

describe('the customs paper', () => {
  const customs = async (product: string, shipment: object = {}) => inside(async () => {
    const { id } = await withLine('EBAY', { ...EBAY, shippingAddress: { ...EBAY.shippingAddress, countryCode: 'GB' } }, product)
    return customsDeclarationHtml((await db().shipment.create({ data: { orderId: id, warehouseId: 'wh', carrierCode: 'MANUAL', status: 'PACKED', ...shipment } })).id)
  })
  it('🔴 the kind of goods in English and French, the English title, and the weight of the pieces', async () => {
    const { html, totalWeightGrams } = await customs('jacket-m')
    expect(html).toContain('Motorcycle jacket / Blouson de moto<br>Prova motorcycle jacket<br>')
    expect(totalWeightGrams).toBe(1200)
  })
  it('🔴 a weight nobody knows is never 1500 g, and a name without English is a line to fill in', async () => {
    const { html, totalWeightGrams } = await customs('glove')
    expect(totalWeightGrams).toBeNull()
    expect(html).toContain('Not known / Inconnu')
    expect(html).not.toContain('1500 g')
    expect(html).toContain('Nexus has no English name for it')
    expect([goodsWords('OUTERWEAR'), goodsWords('PROTECTIVE_GEAR'), goodsWords('RAIN_SUIT'), goodsWords('E2E_THING')]).toEqual(['Motorcycle clothing / Vêtement de moto', 'Body protector for motorcyclists / Protection pour motocycliste', 'Rain suit for motorcyclists / Combinaison de pluie pour motocycliste', null])
  })
  it('🔴 it names the order and its channel, never our own id', async () => {
    const { html } = await customs('glove')
    expect(html).toMatch(/Order: eBay TEST-\d+/)
    expect(html).not.toContain('Shipment:')
  })
  it('a weighed parcel says its weight', async () => {
    expect((await customs('glove', { weightGrams: 640 })).totalWeightGrams).toBe(640)
  })
})
