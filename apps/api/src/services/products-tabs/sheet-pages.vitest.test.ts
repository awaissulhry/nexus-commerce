/** The pages of a price list and of product sheets: nothing leaves the paper, nothing is lost. Every name is invented. */
import { describe, expect, it } from 'vitest'
import { eanBits, eanOf } from './ean13.js'
import { colourIn, firstWords, kindIn, type SheetProduct } from './sheet-data.js'
import { seasonOf, sheetPages, shopPrice, type SheetAsk } from './sheet-pages.js'

const ASK: SheetAsk = { kind: 'LIST', who: 'SHOPS', lang: 'it', photo: true, price: true, codes: true, papers: true, percent: 40, paper: 'A4', title: '', until: null, minOrder: '', delivery: '' }
const measure = (t: string, z: number, b: boolean) => t.length * z * (b ? 0.6 : 0.55), qr = () => ({ n: 21, bits: '1'.repeat(441) })
const product = (id: string, colours: number, sizes: number): SheetProduct => ({ id, name: { it: `Giacca ${id} con un nome molto lungo per la strada e per il viaggio`, en: `Jacket ${id}` }, sku: `T-${id}`, kind: { it: 'Giacca', en: 'Jacket' }, photo: 'https://x.example/a.jpg', priceCents: 16_990, costCents: 5_000, vat: 22, ce: 'CE EN 17092-3, AA', url: 'https://x.example/p',
  colours: Array.from({ length: colours }, (_, c) => ({ name: { it: `Colore${c}`, en: `Colour${c}` }, photo: null, sizes: Array.from({ length: sizes }, (_, z) => ({ size: `${z + 40}`, sku: `T-${id}-${c}-${z}`, code: '4006381333931', here: 3 })) })),
  lead: { it: 'Una giacca.', en: 'A jacket.' }, bullets: { it: ['Uno', 'Due'], en: ['One', 'Two'] }, boxes: [{ head: { it: 'Classe AA', en: 'Class AA' }, sub: { it: 'EN 17092-3', en: 'EN 17092-3' } }], lacks: [] })
const draw = (products: SheetProduct[], more: Partial<SheetAsk> = {}) => sheetPages(products, { ...ASK, ...more }, { name: 'Testa', mail: 'a@b.example', logo: null }, measure, qr, new Date('2026-12-24T10:00:00Z'))

describe('the pages', () => {
  it('🔴 every size of every product is on the paper, and nothing stands outside of it', () => {
    const many = [product('a', 1, 4), product('b', 2, 13), product('c', 8, 13), product('d', 1, 1)], sizes = 4 + 26 + 104 + 1
    for (const more of [{}, { paper: 'LETTER' as const }, { kind: 'SHEET' as const }, { kind: 'SHEET' as const, who: 'PUBLIC' as const }, { kind: 'SHEET' as const, who: 'INSIDE' as const, photo: false }]) {
      const pages = draw(many, more)
      expect(pages.flatMap((p) => p.marks.filter((m) => m.k === 'bars'))).toHaveLength(sizes)
      for (const p of pages) for (const m of p.marks) { const h = 'h' in m ? m.h : 0, w = 'w' in m ? m.w : 0; expect(m.x >= 0 && m.y >= 0 && m.x + w <= p.w + 0.01 && m.y + h <= p.h + 0.01).toBe(true) }
      // Words end above the line of the foot, but for the foot itself.
      for (const p of pages) { const foot = Math.max(...p.marks.flatMap((m) => (m.k === 'text' ? [m.y] : []))); expect(p.marks.filter((m) => m.k === 'text' && m.y > foot - 8 && m.y < foot - 0.01)).toEqual([]) }
    }
  })
  it('without bar codes the sizes are words; both languages are two lists; A5 is the same page', () => {
    const both = draw([product('a', 1, 3)], { lang: 'both', codes: false })
    expect(both.map((p) => p.lang)).toEqual(['it', 'it', 'en', 'en']); expect(both[1].marks.some((m) => m.k === 'bars')).toBe(false)
    expect(both[1].marks.some((m) => m.k === 'text' && m.t === 'Colore0: 40 · 41 · 42')).toBe(true)
    expect(draw([product('a', 1, 3)], { paper: 'A5' })[0]).toMatchObject({ w: 419.53, h: 595.28 })
  })
  it('🔴 the price for the shop: without VAT, less 40 %, to 10 cents', () => expect([shopPrice(16_990, 22, 40), shopPrice(10_990, 22, 40), shopPrice(12_200, 22, 0)]).toEqual([8_360, 5_400, 10_000]))
  it('seasons, colours, kinds, first words', () => {
    expect([seasonOf(new Date('2026-12-24'), 'it'), seasonOf(new Date('2027-02-01'), 'en'), seasonOf(new Date('2027-07-01'), 'en')]).toEqual(['Inverno 2027', 'Winter 2027', 'Summer 2027'])
    expect([colourIn('Nero/Rosso').en, colourIn('Black').it, colourIn('Petrolio').en, kindIn('GLOVES')?.it, kindIn('X')]).toEqual(['Black/Red', 'Nero', 'Petrolio', 'Guanti', null])
    expect(firstWords('<p>Una frase breve. Una seconda frase che è molto più lunga di quella prima.</p>', 30)).toBe('Una frase breve.')
  })
})
describe('EAN-13', () => {
  it('🔴 reads back what it wrote; a wrong last number and an odd code have no bars', () => {
    const R = ['1110010', '1100110', '1101100', '1000010', '1011100', '1001110', '1010000', '1000100', '1001000', '1110100'], bits = eanBits('4006381333931')
    expect(bits).toHaveLength(95); expect([bits.slice(0, 3), bits.slice(45, 50), bits.slice(92)]).toEqual(['101', '01010', '101'])
    expect(Array.from({ length: 6 }, (_, i) => R.indexOf(bits.slice(50 + i * 7, 57 + i * 7))).join('')).toBe('333931')
    expect([eanOf('4006381333931'), eanOf('4006381333932'), eanOf('036000291452'), eanOf('abc'), eanOf(null)]).toEqual(['4006381333931', null, '0036000291452', null, null])
  })
})
describe('a price list fills its pages', () => {
  const cards = (pages: ReturnType<typeof draw>) => pages.slice(1).map((p) => p.marks.flatMap((m) => (m.k === 'box' && m.line ? [m] : [])))
  /** Which cards stand on a page, read back from their SKUs from top to bottom, left to right. */
  const order = (pages: ReturnType<typeof draw>) => pages.slice(1).flatMap((p) => p.marks.flatMap((m) => (m.k === 'text' && m.t.includes('T-') ? [m] : [])).map((m) => m.t.split('T-')[1]))
  it('🔴 1, 3, 12, 18 and 40 sizes: a card is never cut, never over another one, never out of order; A5 is the same', () => {
    const shapes: Array<[number, number]> = [[1, 1], [1, 3], [2, 6], [3, 6], [1, 40], [2, 6], [1, 3], [3, 6], [2, 6], [4, 10], [1, 1]], many = shapes.map(([c, n], i) => product(`${i}`, c, n))
    for (const more of [{}, { paper: 'LETTER' as const }, { paper: 'A5' as const }, { codes: false }, { photo: false, price: false }]) {
      const pages = draw(many, more), boxes = cards(pages)
      expect(boxes.flat()).toHaveLength(many.length); expect(order(pages)).toEqual(many.map((p) => p.id))
      if (!('codes' in more)) expect(pages.flatMap((p) => p.marks.filter((m) => m.k === 'bars'))).toHaveLength(shapes.reduce((n, [c, z]) => n + c * z, 0))
      for (const [n, page] of boxes.entries()) {
        for (const [i, a] of page.entries()) for (const b of page.slice(i + 1)) expect(a.x + a.w <= b.x + 0.01 || b.x + b.w <= a.x + 0.01 || a.y + a.h <= b.y + 0.01 || b.y + b.h <= a.y + 0.01).toBe(true)
        // What a card holds stays inside of it.
        for (const m of pages[n + 1].marks) if (m.k === 'bars') expect(page.some((c) => m.x >= c.x && m.y >= c.y && m.x + m.w <= c.x + c.w && m.y + m.h <= c.y + c.h)).toBe(true)
      }
    }
  })
  it('🔴 small families stand four on a page, in straight rows of one height', () => {
    const boxes = cards(draw(Array.from({ length: 8 }, (_, i) => product(`${i}`, 2, 6))))
    expect(boxes.map((b) => b.length)).toEqual([4, 4]); expect(new Set(boxes.flat().map((b) => Math.round(b.h))).size).toBe(1); expect(new Set(boxes[0].map((b) => Math.round(b.y))).size).toBe(2)
  })
  it('three families of 18 sizes fill a page: the third one lies below over the whole width', () => {
    const [first] = cards(draw(Array.from({ length: 6 }, (_, i) => product(`${i}`, 3, 6))))
    expect(first).toHaveLength(3); expect(first[2].w).toBeGreaterThan(first[0].w * 2)
  })
  it('only a family higher than a whole page goes on in a second card, with its name again', () => {
    const pages = draw([product('big', 8, 13)]); expect(cards(pages).flat().length).toBeGreaterThan(1)
    expect(pages.slice(1).every((p) => p.marks.some((m) => m.k === 'text' && m.t.includes('T-big')))).toBe(true)
  })
})
