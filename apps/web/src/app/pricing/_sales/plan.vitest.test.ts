import { describe, expect, it } from 'vitest'
import type { PlanLine, PriceRow } from '../_lib/answers'
import { findSkus, joinProducts, pickedOf } from './ProductPicker'
import { formProblem, groupLines, seenLines, type SaleForm } from './plan'

const line = (size: string, over: Partial<PlanLine> = {}): PlanLine => ({ listingId: size, productId: size, sku: size, name: 'Track Boots', colour: 'Nero', size, column: 'AMAZON:FR', way: 'AMAZON', currency: 'EUR', nowCents: 10990, saleCents: 8790, keepCents: 1533, margin: 21, oldCents: 10990, shownPercent: 20, ok: true, ...over })

describe('the lines of a sale', () => {
  it('sizes that get the same are one line; a size that is left out stands alone and is named', () => {
    const groups = groupLines([line('42'), line('43'), line('44', { ok: false, words: 'Under the floor of €90.00' }), line('S', { name: 'Gloves' })])
    expect(groups.map((g) => [g.name, g.sizes, g.lines.length])).toEqual([['Track Boots', ['42', '43'], 2], ['Track Boots', ['44'], 1], ['Gloves', null, 1]])
  })
  it('🔴 the same product left out in two markets is two lines', () => {
    expect(seenLines([line('42'), line('43'), line('42', { column: 'AMAZON:IT' }), line('44', { ok: false, words: 'x' })])).toBe(3)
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
