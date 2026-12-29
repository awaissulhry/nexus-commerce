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
describe('nothing leaves its place', () => {
  const long = 'Giacca da moto Donaudampfschifffahrtsgesellschaft Storm Touring Impermeabile con Protezioni Omologate CE Livello 2'
  const loaded = (prices: number): SheetProduct => ({
    ...product({ Nero: Object.fromEntries(Array.from({ length: 12 }, (_, i) => [i === 11 ? '46/48 lang' : `T${i}`, 12_345_678 + Math.min(i, prices) * 100])), 'Nero/Antracite/Giallo fluo': Object.fromEntries(Array.from({ length: 12 }, (_, i) => [i === 11 ? '46/48 lang' : `T${i}`, 12_345_678 + Math.min(i, prices) * 100])) }, 12_345_678),
    name: same(long), lead: same(`${long}. ${long}.`), bullets: { it: Array(6).fill(long), en: Array(6).fill(long), de: Array(6).fill(long), fr: Array(6).fill(long), es: Array(6).fill(long) }, url: 'https://x.example', boxes: Array.from({ length: 4 }, () => ({ head: same('Protezione certificata'), sub: same('EN 17092-3') })),
  })
  it('🔴 eleven other prices, a long name and six points: nothing runs over the boxes, the code, the foot or the edge', () => {
    for (const who of ['PUBLIC', 'SHOPS'] as const) for (const prices of [3, 11]) for (const lang of ['it', 'fr'] as const) {
      const pages = sheetPages([loaded(prices)], { ...ASK, kind: 'SHEET', who, lang }, { name: 'Testa', mail: 'a@b.example', logo: null }, measure, qr, new Date('2026-12-25T10:00:00Z'))
      const said = pages.flatMap((p) => p.marks.flatMap((m) => (m.k === 'text' ? [m.t] : [])))
      for (let i = 1; i <= Math.min(prices, 10); i++) expect(said.some((t) => new RegExp(`(^|, )T${i}[ ,]`).test(t)), `T${i}`).toBe(true)
      for (const page of pages) {
        const texts = page.marks.flatMap((m) => (m.k === 'text' ? [m] : [])), foot = Math.max(...texts.map((m) => m.y)), code = page.marks.find((m) => m.k === 'qr')
        for (const m of page.marks) if ((m.k === 'box' || m.k === 'photo' || m.k === 'bars') && m.h < page.h) expect(m.y + m.h).toBeLessThanOrEqual(foot)
        expect(texts.filter((m) => m.y > foot - 8 && m.y < foot - 0.01).map((m) => m.t)).toEqual([])
        // Two lines of the same column never closer than their letters are high.
        for (const [i, a] of texts.entries()) for (const b of texts.slice(i + 1)) if (Math.abs(a.x - b.x) < 1 && !a.a && !b.a) expect(Math.abs(a.y - b.y), `${a.t} / ${b.t}`).toBeGreaterThan(Math.min(a.z, b.z) * 0.9)
        if (code && code.k === 'qr') for (const m of page.marks) if (m.k === 'box' && m.w < 400) expect(m.y + m.h <= code.y || m.x + m.w <= code.x).toBe(true)
      }
    }
  })
  it('🔴 on the inside list a long size never lies on the pieces beside it', () => {
    const p = loaded(0); for (const c of p.colours) for (const z of c.sizes) z.here = 12_345
    const pages = sheetPages([p], { ...ASK, who: 'INSIDE' }, { name: 'Testa', mail: null, logo: null }, measure, qr, new Date('2026-12-25T10:00:00Z'))
    const texts = pages.flatMap((page) => page.marks.flatMap((m) => (m.k === 'text' ? [m] : []))), sizes = texts.filter((m) => m.t.startsWith('46/48'))
    expect(sizes.length).toBeGreaterThan(0)
    for (const m of sizes) { const beside = texts.filter((o) => o.t === '12345' && Math.abs(o.y - m.y) < 0.5 && o.x > m.x).sort((a, b) => a.x - b.x)[0]; expect(m.t).toBe('46/48 lang'); expect(m.x + measure(m.t, m.z, true)).toBeLessThan(beside.x - measure('12345', beside.z, false)) }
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
