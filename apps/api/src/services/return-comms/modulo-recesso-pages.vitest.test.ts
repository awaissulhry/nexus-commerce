/**
 * The withdrawal form stands on one page for a few pieces, and nothing on it is torn. Until 25 December 2026 it always made two
 * pages (the English law text alone on the second), the buyer stood in a narrow strip at the right, and 34 pieces made 30 pages.
 * All names are invented.
 */
import { inflateSync } from 'node:zlib'
import { describe, expect, it, vi } from 'vitest'

vi.mock('../business-identity.service.js', () => ({ requireCompanyIdentity: async () => ({ name: 'Prova Moto S.r.l.', postalLines: ['Via Inventata 1', '36100 Testville', 'IT'], email: 'shop@example.test' }) }))
const { buildModuloRecessoPdf } = await import('./modulo-recesso.service.js')

interface Text { x: number; y: number; words: string }
/** The texts of each page with their places; `y` counts from the top of the paper. */
function pagesOf(pdf: Buffer): Text[][] {
  const raw = pdf.toString('latin1')
  return [...raw.matchAll(/stream\r?\n/g)].flatMap((m) => {
    let page: string
    try { page = inflateSync(pdf.subarray(m.index! + m[0].length)).toString('latin1') } catch { return [] }
    if (!page.includes(' Tm')) return []
    let x = 0, y = 0
    const texts: Text[] = []
    for (const [, left, top, drawn] of page.matchAll(/1 0 0 1 (-?[\d.]+) (-?[\d.]+) Tm|\[(.*?)\] TJ/g)) {
      if (left !== undefined) { x = Number(left); y = 842 - Number(top); continue }
      const words = [...drawn.matchAll(/<([0-9a-f]+)>/gi)].map((hex) => Buffer.from(hex[1], 'hex').toString('latin1')).join('').trim()
      if (words) texts.push({ x, y, words })
    }
    return [texts]
  })
}
const form = async (pieces: number, productName: string | null = null) => pagesOf(await buildModuloRecessoPdf({
  rmaNumber: 'RMA-1', channelOrderId: 'T-1', orderDate: new Date('2026-12-01'), deliveredAt: new Date('2026-12-10'), timeZone: 'Europe/Rome',
  customerName: 'Maria Prova', customerEmail: 'buyer@example.test', shippingAddress: { street: 'Via Inventata 2', postalCode: '36100', city: 'Testville', country: 'IT' },
  buyer: { name: 'Maria Prova', email: 'buyer@example.test', address: ['Via Inventata 2', '36100 Testville', 'IT'] },
  items: Array.from({ length: pieces }, (_, i) => ({ sku: `SKU-${i}`, quantity: 100 + i, productName })),
} as never))

describe('the pages of the withdrawal form', () => {
  it.each([[1, 1], [3, 1], [25, 2], [34, 2], [90, 4]])('🔴 %s pieces: at most %s pages, the heads on each, every piece once', async (pieces, most) => {
    const pages = await form(pieces)
    expect(pages.length).toBeLessThanOrEqual(most)
    for (const page of pages) {
      expect(page.length).toBeGreaterThanOrEqual(5)
      expect(page.some((text) => text.words === 'SKU')).toBe(true)
      expect(Math.max(...page.map((text) => text.y))).toBeLessThan(842 - 40)
    }
    const words = pages.flat().map((text) => text.words)
    for (let i = 0; i < pieces; i++) expect(words.filter((one) => one === String(100 + i))).toHaveLength(1)
  })
  it.each([1, 3, 25, 34])('🔴 %s pieces: the buyer stands at the left edge over the whole width, with the signature and the law on the last page', async (pieces) => {
    const last = (await form(pieces)).at(-1)!
    const place = (start: RegExp) => last.find((text) => start.test(text.words))
    expect(place(/^Nome .*Maria Prova$/)?.x).toBe(56)
    expect(place(/^Email: buyer@example\.test$/)?.x).toBe(56)
    expect(place(/^Indirizzo .*Via Inventata 2/)?.x).toBe(56)
    const signature = place(/^Firma /)!
    expect(signature.y).toBeGreaterThan(place(/^Indirizzo /)!.y + 20)
    const law = last.filter((text) => text.y > signature.y + 9).map((text) => text.words).join(' ')
    expect(law).toMatch(/recesso/)
    expect(law).toMatch(/withdrawal|Delete as appropriate/i)
  })
  it('🔴 a long name takes the lines it needs, the next piece starts under it', async () => {
    const name = 'Giacca da moto Donaudampfschifffahrtsgesellschaft Storm Touring impermeabile con protezioni omologate'
    const texts = (await form(5, name)).flat()
    const rows = texts.filter((text) => /^SKU-/.test(text.words)).map((text) => text.y)
    expect(texts.filter((text) => text.words.startsWith('Giacca da moto'))).toHaveLength(5)
    for (let i = 1; i < rows.length; i++) expect(rows[i] - rows[i - 1]).toBeGreaterThan(24)
  })
})
