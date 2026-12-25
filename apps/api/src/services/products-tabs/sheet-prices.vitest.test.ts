/** What a price list says about a family whose sizes do not all cost the same. Every name is invented. */
import { describe, expect, it } from 'vitest'
import { familyPrice, onlyTicked, type SheetProduct } from './sheet-data.js'
import { pricesBeside, sheetPages, type SheetAsk } from './sheet-pages.js'

const ASK: SheetAsk = { kind: 'LIST', who: 'SHOPS', lang: 'it', photo: true, price: true, codes: true, papers: true, percent: 40, paper: 'A4', title: '', until: null, minOrder: '', delivery: '' }
const measure = (t: string, z: number, b: boolean) => t.length * z * (b ? 0.6 : 0.55), qr = () => ({ n: 21, bits: '1'.repeat(441) })
const same = (t: string) => ({ it: t, en: t, de: t, fr: t, es: t })
/** `prices`: colour → size → cents. */
const product = (prices: Record<string, Record<string, number | null>>, priceCents = 16_990): SheetProduct => ({
  id: 'a', name: same('Giacca Prova'), sku: 'T-A', kind: same('Giacca'), photo: null, priceCents, costCents: 6_508, vat: 22, ce: null, lead: same(''), bullets: { it: [], en: [], de: [], fr: [], es: [] }, boxes: [], url: null, lacks: [],
  colours: Object.entries(prices).map(([name, sizes]) => ({ name: same(name), photo: null, sizes: Object.entries(sizes).map(([size, cents]) => ({ size, sku: `T-A-${name}-${size}`, code: null, here: 1, priceCents: cents })) })),
})
const words = (p: SheetProduct, more: Partial<SheetAsk>) => sheetPages([p], { ...ASK, ...more }, { name: 'Testa', mail: null, logo: null }, measure, qr, new Date('2026-12-25T10:00:00Z')).flatMap((page) => page.marks.flatMap((m) => (m.k === 'text' ? [m.t] : [])))
const STORM = product({ Nero: { M: 16_990, L: 16_990, '3XL': 17_990 }, Giallo: { M: 16_990, L: 16_990, '3XL': 17_990 } })

describe('a family whose sizes cost different money', () => {
  it('🔴 the dearer size stands beside the price of the family, for the shop and for buyers, on the list and on the sheet', () => {
    for (const kind of ['LIST', 'SHEET'] as const) {
      const shop = words(STORM, { kind }).join(' | ')
      expect(shop, kind).toContain('169,90 €'); expect(shop, kind).toContain('83,60 €')
      expect(shop, kind).toContain('3XL 88,50 €'); expect(shop, kind).toContain('179,90 €')
      const all = words(STORM, { kind, who: 'PUBLIC' }).join(' | ')
      expect(all, kind).toContain('3XL 179,90 €'); expect(all, kind).not.toContain('88,50')
    }
  })
  it('🔴 a size is named with its colour only where the colours differ; cheaper ones too; each price once', () => {
    expect(pricesBeside(STORM, 'it')).toEqual([{ cents: 17_990, sizes: ['3XL'] }])
    expect(pricesBeside(product({ Nero: { M: 16_990, XL: 17_990 }, Giallo: { M: 15_990, XL: 16_990 } }), 'it')).toEqual([{ cents: 15_990, sizes: ['Giallo M'] }, { cents: 17_990, sizes: ['Nero XL'] }])
    expect(pricesBeside(product({ Nero: { S: 16_990, XXL: 17_990, '3XL': 17_990 } }), 'it')).toEqual([{ cents: 17_990, sizes: ['XXL', '3XL'] }])
  })
  it('one price for all, or a size without a price: nothing is added', () => {
    expect(pricesBeside(product({ Nero: { M: 16_990, L: null } }), 'it')).toEqual([])
    expect(words(product({ Nero: { M: 16_990 } }), {}).filter((t) => t.includes('€'))).toEqual(['83,60 €', '169,90 €'])
  })
  it('cost and pieces ("Inside") stay as they were: no price for buyers there', () => {
    expect(words(STORM, { who: 'INSIDE' }).filter((t) => t.includes('€'))).toEqual(['65,08 €'])
  })
  it('🔴 many dearer sizes all stand on the page, whole, and inside their card', () => {
    const many = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`${100 + i}`, i < 4 ? 16_990 : 17_990])), pages = sheetPages([product({ Nero: many })], ASK, { name: 'Testa', mail: null, logo: null }, measure, qr, new Date('2026-12-25T10:00:00Z')), text = pages.flatMap((p) => p.marks.flatMap((m) => (m.k === 'text' ? [m.t] : []))).join(' ')
    for (let i = 4; i < 30; i++) expect(text.split(`${100 + i}`).length - 1, `${100 + i}`).toBeGreaterThanOrEqual(2)
    for (const p of pages) for (const m of p.marks) expect(m.y >= 0 && m.y + ('h' in m ? m.h : 0) <= p.h + 0.01).toBe(true)
  })
})
describe('the price of the family', () => {
  it('🔴 it is a price that a size really has: the one of the main product, else the most frequent, the lower of two', () => {
    expect(familyPrice(16_990, [16_990, 17_990])).toBe(16_990)
    expect(familyPrice(1_000, [1_200, 1_200, 1_300])).toBe(1_200)
    expect(familyPrice(1_000, [1_300, 1_200])).toBe(1_200)
    expect(familyPrice(1_000, [null, null])).toBe(1_000)
    expect(familyPrice(null, [])).toBeNull()
  })
  it('🔴 one size of a family was ticked: the sheet is about that size, with its own price; with the family ticked all of it is there', () => {
    const family = { id: 'f', kind: 'family' as const, sizes: [{ id: 'm', priceCents: 16_990 }, { id: '3xl', priceCents: 17_990 }] as never[] }, wanted = (...ids: string[]) => new Map(ids.map((id, i) => [id, i]))
    expect(onlyTicked(family, wanted('3xl')).sizes).toEqual([{ id: '3xl', priceCents: 17_990 }])
    expect(familyPrice(16_990, [17_990])).toBe(17_990)
    expect([onlyTicked(family, wanted('3xl', 'f')).sizes, onlyTicked({ ...family, kind: 'loose' as const }, wanted('m')).sizes]).toEqual([family.sizes, family.sizes])
  })
})
