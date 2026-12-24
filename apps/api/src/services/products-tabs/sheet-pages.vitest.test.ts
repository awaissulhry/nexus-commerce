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
