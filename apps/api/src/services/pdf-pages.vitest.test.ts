/**
 * Nothing lies on anything on the PDFs we draw ourselves, whatever is long or many: the table all of them use, the problems of a
 * delivery and the review card. The order to a supplier has its own test (factory-po-pages). All names are invented.
 */
import { inflateSync } from 'node:zlib'
import PDFDocument from 'pdfkit'
import { describe, expect, it, vi } from 'vitest'
import { renderExport } from './export/renderers.js'
import { renderInboundDiscrepancyPdf } from './inbound-discrepancy-pdf.service.js'
import { pdfTable } from './pdf-table.js'
import { buildReviewInsertPdf } from './reviews/review-insert-pdf.service.js'

vi.mock('./pim/market-languages.js', () => ({ marketLanguages: async (_channel: string, market: string) => [({ DE: 'de', FR: 'fr', ES: 'es', IT: 'it' } as Record<string, string>)[market] ?? 'en'] }))

interface Text { x: number; y: number; words: string }
/** The texts of each page with their places; `y` counts from the top of the paper. Pictures: the place of each. */
function pagesOf(pdf: Buffer, height: number): Array<{ texts: Text[]; pictures: Array<{ y: number; size: number }> }> {
  const raw = pdf.toString('latin1')
  return [...raw.matchAll(/stream\r?\n/g)].flatMap((m) => {
    let page: string
    try { page = inflateSync(pdf.subarray(m.index! + m[0].length)).toString('latin1') } catch { return [] }
    if (!page.includes(' Tm')) return []
    let x = 0, y = 0
    const texts: Text[] = []
    for (const [, left, top, drawn] of page.matchAll(/1 0 0 1 (-?[\d.]+) (-?[\d.]+) Tm|\[(.*?)\] TJ/g)) {
      if (left !== undefined) { x = Number(left); y = height - Number(top); continue }
      const words = [...drawn.matchAll(/<([0-9a-f]+)>/gi)].map((hex) => Buffer.from(hex[1], 'hex').toString('latin1')).join('').trim()
      if (words) texts.push({ x, y, words })
    }
    const pictures = [...page.matchAll(/([\d.]+) 0 0 -([\d.]+) [\d.]+ ([\d.]+) cm\s*\/I\d+ Do/g)].map(([, size, high, bottom]) => ({ y: Number(bottom) - Number(high), size: Number(size) }))
    return [{ texts, pictures }]
  })
}
async function document(draw: (doc: PDFKit.PDFDocument) => void): Promise<string[][]> {
  const doc = new PDFDocument({ size: 'A4', margin: 50 }), parts: Buffer[] = []
  const done = new Promise<Buffer>((resolve) => { doc.on('data', (b: Buffer) => parts.push(b)); doc.on('end', () => resolve(Buffer.concat(parts))) })
  draw(doc); doc.end()
  return pagesOf(await done, 842).map((page) => page.texts.map((text) => text.words))
}
const LONG = 'Süddeutsche Motorradbekleidungs- und Zubehörvertriebsgesellschaft mbH & Co. KG'

describe('a table in a PDF', () => {
  const rows = Array.from({ length: 60 }, (_, i) => [`Row ${i}`, i % 7 ? 'short' : `${LONG} ${LONG}`, '1.234.567,89'])
  const table = (columns = [100, 200, 60]) => document((doc) => pdfTable(doc, { x: 50, columns: columns.map((width) => ({ width })), heads: ['Name', 'Zubehörvertriebsgesellschaft', 'Sum'], rows, foot: ['Total', '', '9'] }))
  it('🔴 the heads stand on every page, no page holds a single cell, every row is there once', async () => {
    const pages = await table()
    expect(pages.length).toBeGreaterThan(1)
    for (const page of pages) { expect(page.slice(0, 3)).toEqual(['Name', 'Zubehörvertriebsgesellschaft', 'Sum']); expect(page.length).toBeGreaterThan(6) }
    expect(pages.flat().filter((words) => /^Row \d+$/.test(words))).toHaveLength(60)
  })
  it('🔴 a number and the word of a head get smaller, they are never broken', async () => {
    const words = (await table([100, 110, 44])).flat()
    expect(words).toContain('Zubehörvertriebsgesellschaft')
    expect(words.filter((one) => one === '1.234.567,89')).toHaveLength(60)
  })
  it('the sums stay with the last row', async () => {
    const last = (await table()).at(-1)!
    expect(last).toContain('Row 59')
    expect(last.indexOf('Total')).toBeGreaterThan(last.indexOf('Row 59'))
  })
})

describe('an export as PDF', () => {
  const pages = async (columns: number, long: string) => {
    const { bytes } = await renderExport({ format: 'pdf', filename: 'Export', columns: Array.from({ length: columns }, (_, i) => ({ id: `c${i}`, label: i ? `Column ${i}` : 'SKU' })), rows: Array.from({ length: 40 }, (_, r) => Object.fromEntries(Array.from({ length: columns }, (_c, i) => [`c${i}`, i === 0 ? `SKU-${r}` : i === 1 ? long : `v${r}`]))) })
    return pagesOf(Buffer.from(bytes), 595).map((page) => page.texts)
  }
  it('🔴 long cells push the next row down, and every page begins with the heads', async () => {
    const all = await pages(6, `${LONG} ${LONG}`)
    all.forEach((page, i) => { expect(page.map((text) => text.words).indexOf('SKU')).toBe(i ? 0 : 2); expect(page.length).toBeGreaterThan(6) })
    for (const page of all) {
      const rows = page.filter((text) => /^SKU-/.test(text.words)).map((text) => text.y)
      for (let i = 1; i < rows.length; i++) expect(rows[i] - rows[i - 1]).toBeGreaterThan(16)
    }
  })
  it('more columns than fit stand in further tables, each with the first column again', async () => {
    const words = (await pages(30, 'short')).flat().map((text) => text.words)
    expect(new Set(words.filter((one) => /^Column \d+$/.test(one))).size).toBe(29)
    expect(words.filter((one) => one === 'SKU-7').length).toBeGreaterThan(1)
  })
  it('a text longer than a page ends with a sign that there is more', async () => {
    const all = await pages(3, `${LONG} `.repeat(200))
    expect(all.length).toBeLessThanOrEqual(41)
    expect(all.flat().some((text) => /[\x85…]$/.test(text.words))).toBe(true)
  })
})

describe('the problems of a delivery', () => {
  it('🔴 a name of many lines pushes the next row down, and nothing of it is lost', async () => {
    const name = `${LONG} `.repeat(4).trim()
    const [{ texts }] = pagesOf(await renderInboundDiscrepancyPdf({ language: 'en', brand: { name: 'Prova' }, currencyCode: 'EUR', shipment: { id: 'x', reference: name, type: 'SUPPLIER', status: 'RECEIVING', expectedAt: null, arrivedAt: null, supplierName: 'Fornitore Prova' }, discrepancies: [] }), 842)
    const supplier = texts.find((text) => text.words === 'Supplier')!
    const lines = texts.filter((text) => text.x === 50 && text.y < supplier.y).map((text) => text.words).join(' ')
    expect(lines.match(/Zubehörvertriebsgesellschaft/g)).toHaveLength(4)
  })
})

describe('the review card', () => {
  it.each(['Prova Moto', 'Süddeutsche Motorradbekleidung Mustermann', `${LONG} ${LONG}`])('🔴 "%s": one page for each card, and the code stands under the words, always as big', async (brand) => {
    const products = ['DE', 'FR', 'ES', 'IT', 'UK'].map((marketplace) => ({ name: LONG, asin: 'B0TEST0001', marketplace }))
    const pages = pagesOf(await buildReviewInsertPdf({ brand, marketplace: 'DE', products }), 419.53)
    expect(pages).toHaveLength(5)
    for (const { texts, pictures: [code] } of pages) {
      expect(code.size).toBe(132)
      const places = texts.map((text) => text.y)
      expect(places).toEqual([...places].sort((a, b) => a - b))
      const under = texts.filter((text) => text.y > code.y + 132)
      expect(under).toHaveLength(3)
      for (const text of texts.slice(0, -3)) expect(text.y).toBeLessThan(code.y)
    }
  })
})
