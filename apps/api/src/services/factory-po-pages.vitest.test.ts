/**
 * The order to a supplier stands on as few pages as it needs, and nothing on it is torn. Until 25 December 2026 a size table that
 * reached the foot of the page broke into one page for each number: three products made 12 pages, six made 18, and the note and
 * the signature stood in a narrow strip at the right. All names are invented.
 */
import { inflateSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { renderFactoryPoPdf, type FactoryPoInput } from './factory-po-pdf.service.js'

interface Text { x: number; words: string }
/** The texts of each page, in the order they were drawn, with the place at which each begins. */
function pagesOf(pdf: Buffer): Text[][] {
  const raw = pdf.toString('latin1')
  return [...raw.matchAll(/stream\r?\n/g)].flatMap((m) => {
    let page: string
    try { page = inflateSync(pdf.subarray(m.index! + m[0].length)).toString('latin1') } catch { return [] }
    if (!page.includes(' Tm')) return []
    let x = 0
    const texts: Text[] = []
    for (const [, left, drawn] of page.matchAll(/1 0 0 1 (-?[\d.]+) -?[\d.]+ Tm|\[(.*?)\] TJ/g)) {
      if (left !== undefined) { x = Number(left); continue }
      const words = [...drawn.matchAll(/<([0-9a-f]+)>/gi)].map((hex) => Buffer.from(hex[1], 'hex').toString('latin1')).join('').trim()
      if (words) texts.push({ x, words })
    }
    return [texts]
  })
}

const COLOURS = ['Nero', 'Rosso rubino metallizzato', 'Schwarz/Anthrazit', 'Blu notte', 'Verde militare opaco', 'Bianco ghiaccio perla', 'Grigio pietra', 'Arancione', 'Giallo fluo', 'Marrone']
const SIZES = ['XS', 'S', 'M', 'L', 'XL', 'XXL', '3XL', '46/48 lang']
const NOTE = 'Consegna solo di mattina, con avviso telefonico un giorno prima. '
const order = (products: number, colours: number, more: Partial<FactoryPoInput> = {}, signer = ''): FactoryPoInput => ({
  poNumber: 'PO-1', status: 'APPROVED', expectedDeliveryDate: new Date('2027-01-20'), notes: null, createdAt: new Date('2026-12-24'), locale: 'it',
  brand: { companyName: 'Prova Moto', addressLines: ['Via Inventata 1'], taxId: null, contactEmail: null, contactPhone: null, websiteUrl: null, logoUrl: null, signatureBlockText: signer || null, defaultPoNotes: null, piva: 'IT00000000000' },
  supplier: { id: 's', name: 'Fornitore Prova' }, totalUnits: 1, currencyCode: 'EUR', totalNetCents: 406_800,
  groups: Array.from({ length: products }, (_, p) => ({
    productId: `p${p}`, productName: `Giacca ${p}`,
    lines: COLOURS.slice(0, colours).flatMap((Color, c) => SIZES.map((Size, s) => ({ sku: `A-${p}-${c}-${s}`, quantity: 1000 + c * 10 + s, variationAttributes: { Size, Color } }))),
  })),
  ...more,
})
const cases = [1, 3, 6, 12].flatMap((products) => [2, 3, 5, 7, 10].map((colours) => [products, colours] as const))

describe('the pages of an order to a supplier', () => {
  it.each(cases)('🔴 %s products in %s colours: no page nearly empty, no number lost or broken, heads on every page', async (products, colours) => {
    const pages = pagesOf(await renderFactoryPoPdf(order(products, colours, { notes: NOTE.repeat(8) }, 'Ufficio acquisti Prova Moto')))
    const words = pages.flat().map((text) => text.words)
    // One product takes at most two thirds of a page with three colours, one page and a bit with ten.
    expect(pages.length).toBeLessThanOrEqual(Math.ceil(products * (colours > 5 ? 1 : 0.6)) + 1)
    for (const page of pages) expect(page.length).toBeGreaterThanOrEqual(5)
    for (let p = 0; p < products; p++) expect(words.filter((one) => one === `Giacca ${p}`)).toHaveLength(1)
    for (let c = 0; c < colours; c++) for (let s = 0; s < SIZES.length; s++) expect(words.filter((one) => one === String(1000 + c * 10 + s))).toHaveLength(products)
    // A page that begins inside a table begins with its heads, never with a row.
    for (const page of pages.slice(1)) expect(SIZES).not.toContain(page[0].words)
  })

  it.each([200, 1_500, 4_000, 9_000])('🔴 a note of %s letters begins at the left edge and never leaves the signature alone', async (letters) => {
    for (const products of [1, 2, 3]) {
      const signer = 'Ufficio acquisti Prova Moto, responsabile degli acquisti e della qualità. '.repeat(4).trim()
      const input = order(products, 3, { notes: NOTE.repeat(Math.ceil(letters / NOTE.length)) }, signer)
      input.brand.defaultPoNotes = 'Grazie.'
      const pages = pagesOf(await renderFactoryPoPdf(input))
      const last = pages.at(-1)!
      expect(pages.flat().find((text) => text.words.startsWith('Note:'))!.x).toBe(50)
      expect(last.find((text) => /^(Signature|Firma): _+ +(Date|Data): _+$/.test(text.words))?.x).toBe(50)
      expect(last.length).toBeGreaterThanOrEqual(5)
      expect(pages.flat().map((text) => text.words).join(' ').match(/Consegna\s+solo/g)).toHaveLength(Math.ceil(letters / NOTE.length))
    }
  })

  it('🔴 terms of a whole page, one line for each product: nothing stands alone', async () => {
    for (const products of [1, 4, 9, 14]) {
      const input = order(products, 1)
      input.brand.defaultPoNotes = NOTE.repeat(120)
      input.groups.forEach((group) => { group.lines = group.lines.slice(0, 1) })
      const pages = pagesOf(await renderFactoryPoPdf(input))
      for (const page of pages) expect(page.length).toBeGreaterThanOrEqual(5)
      expect(pages.flat().map((text) => text.words).join(' ').match(/Consegna\s+solo/g)).toHaveLength(120)
    }
  })

  it('a long number and a long title do not lie on each other, and big sums stay whole', async () => {
    const texts = pagesOf(await renderFactoryPoPdf(order(1, 2, { poNumber: 'PO-2026-00001234-REV-12-NACHLIEFERUNG', totalNetCents: 123_456_789_012 }))).flat()
    expect(texts.find((text) => text.words.startsWith('PO-2026'))!.x).toBeGreaterThan(300)
    expect(texts.some((text) => /^(.1,234,567,890\.12|1\.234\.567\.890,12\s.)$/.test(text.words))).toBe(true)
  })
})
