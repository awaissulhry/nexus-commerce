/** Suppliers — the address, To order, costs that are typed, and price lists. All names are invented. */
import { describe, expect, it } from 'vitest'
import { typedCents } from '@/lib/typed-money'
import type { PlanBlock, SupplierRow } from '../_buying/types'
import { compareList, parsePriceList } from './priceList'
import { compareFactories, fullRows, type Candidate } from './projectTypes'
import { pickSuppliers, suppliersCsv } from './supplierColumns'
import { changedRows, effectOf, toCostRows, typeInto } from './supplierProductModel'
import type { SupplierProductRow, SupplierSize } from './supplierTypes'
import { parseSuppliers, supplierWindowOf, suppliersQuery, withSupplier } from './suppliersParams'
import { bandsOf, byWords, toOrderCsv } from './toOrderModel'

describe('the address', () => {
  it('old links of By supplier, Suppliers and Development lead to the right view', () => {
    expect([parseSuppliers('').view, parseSuppliers('view=in-house').view, parseSuppliers('view=suppliers').view, parseSuppliers('q=x').view, parseSuppliers('project=1').view]).toEqual(['order', 'made', 'order', 'all', 'new'])
    expect(supplierWindowOf('supplier=s1')).toMatchObject({ id: 's1' })
    expect(supplierWindowOf('view=new&project=p1&tab=spec')).toEqual({ id: null, project: 'p1', tab: 'spec' })
    const s = { view: 'all' as const, q: 'lea', country: ['IT', 'PK'], state: 'new' as const, sort: 'late' as const }
    expect(parseSuppliers(suppliersQuery(s, 'id=1&tab=score'))).toEqual(s)
    expect(withSupplier('view=all&id=1&tab=score', {})).toBe('view=all')
  })
})

const cell = (label: string, quantity: number, over = {}) => ({ productId: label, sku: `T-${label}`, label, quantity, unitCostCents: 1000, sold: 10, here: 5, way: 0, ...over })
const block = (name: string, cells: ReturnType<typeof cell>[]): PlanBlock => ({ key: name, order: null, supplier: { id: name, name, country: null, contact: null, active: true, days: 30 }, currency: 'EUR', warehouseId: null, date: null, emailTo: null, language: 'en', notes: null, shipToAddress: null, loose: [], waiting: [], suggestions: [], more: [], rows: [{ key: name, name: 'Test glove', colour: 'Black', sku: 'T', photoUrl: null, unitCostCents: 1000, cells }] })

describe('To order', () => {
  it('the most urgent supplier first; the worst level with its sizes; only the sizes to order count', () => {
    const urgent = new Map([['M', { productId: 'M', level: 'CRITICAL' as const, orderByInDays: -2, orderByDate: null }], ['L', { productId: 'L', level: 'LOW' as const, orderByInDays: 5, orderByDate: null }], ['X', { productId: 'X', level: 'LOW' as const, orderByInDays: 3, orderByDate: null }]])
    const bands = bandsOf([block('B', [cell('X', 4)]), block('A', [cell('S', 0), cell('M', 10), cell('L', 5)]), block('C', [cell('Z', 0)])], urgent)
    expect(bands.map((b) => [b.block.key, b.pieces, b.byDays])).toEqual([['A', 15, -2], ['B', 4, 3]])
    expect(bands[0].rows[0]).toMatchObject({ level: 'CRITICAL', levelSizes: 'size M', sizes: 'M: 10 · L: 5', sold: 20, here: 10, lasts: 15 })
    expect(toOrderCsv(bands, urgent).split('\n').slice(1, 3)).toEqual(['A,T-M,Test glove,Black,M,Critical,,10,10.00,EUR,,,10,5,0', 'A,T-L,Test glove,Black,L,Low,,5,10.00,EUR,,,10,5,0'])
    expect([byWords(-1).words, byWords(0).words, byWords(null).words, byWords(5, new Date('2027-01-07T08:00:00Z')).words]).toEqual(['Passed', 'Today', 'Not known', 'Tue 12 Jan'])
  })
})

const size = (label: string, over: Partial<SupplierSize> = {}): SupplierSize => ({ productId: `p-${label}`, sku: `T-${label}`, label, supplierSku: 'F-1', factoryName: null, factorySize: null, costCents: 6140, moq: 50, casePack: 10, leadTimeDaysOverride: null, productionTimeDaysOverride: null, productionUnitsPerDayOverride: null, shippingTimeDaysOverride: null, isPrimary: true, ...over })
const product = (over: Partial<SupplierProductRow> = {}): SupplierProductRow => ({ key: 'k', name: 'Test jacket', colour: 'Black', sku: 'T', photoUrl: null, productIds: ['p-S', 'p-M'], sizes: { first: 'S', last: 'M', count: 2 }, theirNumber: 'F-1', costCents: 6140, costPerSize: false, costIn: 'USD', costSince: null, lastOrders: [], realCostCents: 5981, onTopCents: 688, sale: { priceCents: 16_990, beforeCostCents: 10_398, profitCents: 4417 }, each: [size('S'), size('M')], minimum: 50, casePack: 10, days: 45, main: true, ...over })

describe('costs that are typed', () => {
  it('a new cost moves the real cost by its step, and the profit against it', () => {
    const edits = typeInto({}, product().each, { costCents: 6350 })
    expect(effectOf(product(), edits, 1.16)).toEqual({ real: 6162, profit: 4236, before: 4417, diff: 210 })
    expect(effectOf(product(), {}, 1.16)).toMatchObject({ real: 5981, profit: 4417, diff: 0 })
    expect(effectOf(product(), edits, null)).toMatchObject({ real: null, profit: null, diff: 210 }) // no rate: not known, never a guess
    expect(effectOf(product({ costCents: undefined, realCostCents: undefined, onTopCents: undefined, sale: { priceCents: 1 } }), {}, 1.16)).toEqual({ real: undefined, profit: undefined, before: undefined, diff: undefined })
  })
  it('typing the old value again is no change; sizes with one change go together', () => {
    let edits = typeInto({}, product().each, { costCents: 6350 })
    expect(changedRows([product()], edits)).toEqual([{ key: 'k', fields: ['cost'] }])
    expect(toCostRows([product()], edits)).toEqual([{ productIds: ['p-S', 'p-M'], costCents: 6350 }])
    edits = typeInto(edits, [size('M')], { factorySize: '50' })
    expect(toCostRows([product()], edits)).toEqual([{ productIds: ['p-S'], costCents: 6350 }, { productIds: ['p-M'], costCents: 6350, factorySize: '50' }])
    edits = typeInto(typeInto(edits, product().each, { costCents: 6140 }), [size('M')], { factorySize: '' })
    expect([changedRows([product()], edits), Object.keys(edits)]).toEqual([[], []])
  })
  it('a price list: by our SKU, by their number for the whole colour, and what is new', () => {
    const rows = [product()]
    const byTheirs = compareList(parsePriceList('Prices 2027,,\nSupplier SKU,Cost,Minimum\nF-1,"63,50",50\nF-9,10,1'), rows, typedCents)
    expect(byTheirs).toMatchObject({ found: 1, lines: 1, changes: [{ productIds: ['p-S', 'p-M'], fromCents: 6140, toCents: 6350 }], unknown: [{ supplierSku: 'F-9' }] })
    expect(compareList(parsePriceList('sku,cost\nT-S,61.40\nt-m,70'), rows, typedCents)).toMatchObject({ found: 1, lines: 2, changes: [{ productIds: ['p-M'], toCents: 7000 }], unknown: [] })
  })
})

describe('the list and new products', () => {
  const s = (name: string, over: Partial<SupplierRow> = {}): SupplierRow => ({ id: name, name, countryCode: 'IT', country: 'Italy', currency: 'EUR', language: 'it', contact: null, email: null, days: 10, finished: 0, onTimePercent: null, lateByDays: null, spend: { byCurrency: [], months: 12 }, openOrders: { count: 0, byCurrency: [], late: false }, products: [], productCount: 0, followUp: null, state: 'active', toOrder: false, ...over })
  it('filters and sorts what the server gave; spend keeps its order', () => {
    const rows = [s('B', { lateByDays: 2 }), s('A', { countryCode: 'PK', state: 'new', contact: 'Lea' }), s('C', { lateByDays: 6 })]
    const pick = (f: object) => pickSuppliers(rows, { q: '', country: [], state: '', sort: 'spend', ...f }).map((r) => r.name)
    expect([pick({}), pick({ sort: 'name' }), pick({ sort: 'late' }), pick({ q: 'lea' }), pick({ country: ['PK'] }), pick({ state: 'active' })]).toEqual([['B', 'A', 'C'], ['A', 'B', 'C'], ['C', 'B', 'A'], ['A'], ['A'], ['B', 'C']])
    expect(suppliersCsv([s('=1+1, "x"')]).split('\n')[1]).toMatch(/^"'=1\+1, ""x"""/)
    expect(suppliersCsv([s('=1+1')]).split('\n')[1]).toMatch(/^'=1\+1,/)
  })
  it('factories are compared only when there is something to compare', () => {
    const c = (id: string, quotedCostCents: number | null, days: number) => ({ id, quotedCostCents, supplier: { leadTimeDays: days } }) as unknown as Candidate
    expect([...compareFactories([c('a', 4000, 30), c('b', 4800, 20)], 4200)]).toEqual([['a', ['Cheapest']], ['b', ['Quickest', 'Over the target']]])
    expect([...compareFactories([c('a', 4000, 30)], null)]).toEqual([['a', []]])
    expect(fullRows([{ name: '', pantone: '', hex: '#000000' }, { name: 'Red', pantone: '', hex: '#f00' }])).toHaveLength(1)
  })
})
