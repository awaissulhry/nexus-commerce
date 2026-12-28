import { describe, expect, it } from 'vitest'
import type { PlanLine, PriceRow } from '../_lib/answers'
import { findSkus, joinProducts, pickedOf } from './ProductPicker'
import { formProblem, groupLines, lowWords, sameAsSaved, seenLines, type SaleForm } from './plan'

const line = (size: string, over: Partial<PlanLine> = {}): PlanLine => ({ listingId: size, productId: size, sku: size, name: 'Track Boots', colour: 'Nero', size, column: 'AMAZON:FR', way: 'AMAZON', currency: 'EUR', nowCents: 10990, saleCents: 8790, keepCents: 1533, margin: 21, oldCents: 10990, shownPercent: 20, ok: true, ...over })

describe('the lines of a sale', () => {
  it('sizes that get the same are one line; a size that is left out stands alone and is named', () => {
    const groups = groupLines([line('42'), line('43'), line('44', { ok: false, words: 'Under the floor of €90.00' }), line('S', { name: 'Gloves' })])
    expect(groups.map((g) => [g.name, g.sizes, g.lines.length])).toEqual([['Track Boots', ['42', '43'], 2], ['Track Boots', ['44'], 1], ['Gloves', null, 1]])
  })
  it('🔴 the same product left out in two markets is two lines', () => {
    expect(seenLines([line('42'), line('43'), line('42', { column: 'AMAZON:IT' }), line('44', { ok: false, words: 'x' })])).toBe(3)
  })
  it('🔴 what goes although Nexus asks says why: a loss, 15 %, the floor in other money, no rate', () => {
    const low = (keepCents: number | null, over: Partial<PlanLine> = {}) => line('42', { ask: 'x', keepCents, ...over })
    expect(lowWords([low(-100)])).toBe('loses money')
    expect(lowWords([low(100), low(-100)])).toBe('leave less than 15 %, 1 of them loses money,')
    expect(lowWords([low(900, { limitsAsk: true })])).toBe('is under your floor with the rate of today')
    expect(lowWords([low(900, { noRate: true }), low(900, { noRate: true })])).toBe('have a floor nobody could look at')
    expect(lowWords([low(900, { limitsAsk: true }), low(100)])).toBe('are under a floor')
  })
  it('🔴 a sale that is opened and not changed is not sent again; every change counts', () => {
    const ask = { name: 'Winter', how: 'PERCENT' as const, value: 15, currency: null, endsIn90: true, firstDay: '2027-01-05', lastDay: '2027-01-20', productIds: ['p'], where: ['EBAY:IT', 'AMAZON:IT'], own: { l1: 9990 } }
    const form: SaleForm = { name: 'Winter', how: 'PERCENT', amount: '15', endsIn90: true, firstDay: '2027-01-05', lastDay: '2027-01-20', where: ['AMAZON:IT', 'EBAY:IT'], own: { l1: 9990 } }
    expect([sameAsSaved(form, 15, ask), sameAsSaved({ ...form, own: {} }, 15, { ...ask, own: undefined })]).toEqual([true, true])
    const changes: Array<Partial<SaleForm>> = [{ name: 'Spring' }, { how: 'AMOUNT' }, { endsIn90: false }, { firstDay: '2027-01-06' }, { lastDay: '2027-01-21' }, { where: ['EBAY:IT'] }, { own: {} }, { own: { l1: 9000 } }]
    expect(changes.map((change) => sameAsSaved({ ...form, ...change }, 15, ask))).toEqual(changes.map(() => false))
    expect(sameAsSaved(form, 20, ask)).toBe(false)
  })
  it('the button says what is missing', () => {
    const form: SaleForm = { name: '', how: 'PERCENT', amount: '20', endsIn90: true, firstDay: '2027-01-08', lastDay: '2027-02-02', where: ['AMAZON:FR'], own: {} }
    expect(formProblem(form, 0, 20)).toBe('Add products first')
    expect(formProblem(form, 1, null)).toBe('Type how much')
    expect(formProblem({ ...form, lastDay: '2027-01-01' }, 1, 20)).toMatch(/last day/)
    expect(formProblem({ ...form, where: [] }, 1, 20)).toBe('Tick where')
    expect(formProblem(form, 1, 20)).toBeNull()
  })
  it('a pasted list of SKUs finds sizes and products, and names what is not here; a whole product takes the place of its size', () => {
    const rows = [{ key: 'boots', familyId: 'boots', name: 'Track Boots', colour: 'Nero', sku: 'TB', photo: null, type: null, brand: null, sold: 0, sizes: ['42', '43'].map((size) => ({ productId: `b${size}`, sku: `TB-${size}`, size, cells: {} })) }] as unknown as PriceRow[]
    const list = findSkus({ rows }, 'tb-42\nTB-43;  nope')
    expect([list.found.map((p) => [p.id, p.size]), list.missing]).toEqual([[['b42', '42'], ['b43', '43']], ['nope']])
    expect(joinProducts(list.found, [pickedOf(rows[0])], rows).map((p) => p.id)).toEqual(['boots'])
  })
})
