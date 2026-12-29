import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { CellSaveTracker } from '@/design-system/grid'
import { coerceTyped, numberCommitText } from '@/design-system/grid'
import { isMoneyColumn, literalOf, moneyRefusal, moneyText, readMoney } from './moneyFields'
import { buildMasterColumns } from './master/columns'
import { buildChannelColumns } from './master/channelColumns'

describe('money in a sheet number cell', () => {
  it('takes the price keys of the master and the channels, and nothing else', () => {
    for (const key of ['basePrice', 'costPrice', 'minPrice', 'maxPrice', 'list_price', 'purchasable_offer__our_price', 'purchasable_offer__map_price',
      'purchasable_offer__minimum_seller_allowed_price', 'purchasable_offer__discounted_price__value_with_tax', 'price', 'compare_at_price', 'bestOfferFloor', 'bestOfferCeiling']) {
      expect(isMoneyColumn({ key, kind: 'number' }), key).toBe(true)
    }
    for (const key of ['minMargin', 'totalStock', 'lowStockThreshold', 'weightValue', 'max_order_quantity', 'purchasable_offer__automated_pricing_merchandising_rule_plan']) {
      expect(isMoneyColumn({ key, kind: 'number' }), key).toBe(false)
    }
    expect(isMoneyColumn({ key: 'basePrice', kind: 'text' })).toBe(false)
  })

  it('draws two decimals, groups thousands the same in every browser, and never hides stored precision', () => {
    expect(moneyText(105)).toBe('105.00')
    expect(moneyText(99.75)).toBe('99.75')
    expect(moneyText(0)).toBe('0.00')
    expect(moneyText(1234.5)).toBe('1,234.50')
    expect(moneyText('89.9')).toBe('89.90')
    expect(moneyText(99.999)).toBe('99.999')
    expect(moneyText(-12)).toBe('-12.00')
  })

  it('leaves what is not a number to the caller', () => {
    for (const v of [null, undefined, '', 'abc', Number.NaN, {}]) expect(moneyText(v)).toBeNull()
  })
})

/** What AG does with a pasted text: the column's parser, then its setter. */
const paste = (def: any, row: any, text: string) => def.valueSetter({ data: row, newValue: def.valueParser({ newValue: text, oldValue: null }) })

describe('a price pasted into a cell', () => {
  it('🔴 "1.200" is never 1.2: the cell keeps its price and the page says why', () => {
    const said: string[] = []
    const column = { key: 'basePrice', writeField: 'basePrice', group: 'Price', defaultVisible: true, label: 'Base price', kind: 'number', storage: 'column', scope: 'global', requiredBy: [], editable: true } as any
    const [master] = buildMasterColumns({ columns: [column], tracker: new CellSaveTracker(), locale: 'it', onValueRefused: (reason) => said.push(reason) }, { current: [] })
    const row = { id: 'p', values: { basePrice: { value: 1150 } } }
    expect(paste(master, row, '1.200')).toBe(false)
    expect(row.values.basePrice.value).toBe(1150)
    expect(said).toEqual(['1.200 can be 1200 or 1,2. Type 1200 or 1,2.'])
    for (const [text, value] of [['1.234,56', 1234.56], ['1,234.50', 1234.5], ['€ 129,90', 129.9], ['1200', 1200]] as const) {
      expect(paste(master, row, text), text).toBe(true)
      expect(row.values.basePrice.value, text).toBe(value)
    }
  })
  it('🔴 the same on a channel', () => {
    const said: string[] = []
    const column = { key: 'list_price', group: 'Offer', defaultVisible: true, label: 'List price', kind: 'number', scope: 'channel', requiredBy: [], editable: true } as any
    const [def] = buildChannelColumns({
      data: { scope: { channel: 'AMAZON', marketplace: 'IT', label: 'Amazon IT' } }, gridColumns: [column], formulaWiring: {}, productLevelOnly: false, refusedReasonFor: () => null,
      tracker: new CellSaveTracker(), activeCellsRef: { current: null }, viewCtx: {}, mediaEditor: {}, shopifyEditor: {}, auth: { has: () => true }, onValueRefused: (reason: string) => said.push(reason),
    } as any)
    const row = { rowId: 'r', rowKind: 'child', values: { list_price: { value: 1150, writable: true } } }
    expect(paste(def, row, '1,200')).toBe(false)
    expect(row.values.list_price.value).toBe(1150)
    expect(said).toHaveLength(1)
    expect(paste(def, row, '1200,00')).toBe(true)
    expect(row.values.list_price.value).toBe(1200)
  })
  it('a weight or a stock is no money: three decimals are three decimals there', () => {
    expect(moneyRefusal({ key: 'weightValue', kind: 'number' }, '1.205')).toBeNull()
    expect(readMoney('=basePrice * 2')).toBe('=basePrice * 2')
  })
})

/** What a cell gets when a person types: the editor reads the text, the setter takes what the editor gives. */
const typeInto = (def: any, row: any, text: string) => def.valueSetter({ data: row, newValue: coerceTyped(numberCommitText(text), 'number') })

describe('a number typed into a cell', () => {
  const master = (key: string, said: string[]) => buildMasterColumns({
    columns: [{ key, writeField: key, group: 'Price', defaultVisible: true, label: key, kind: 'number', storage: 'column', scope: 'global', requiredBy: [], editable: true } as any],
    tracker: new CellSaveTracker(), locale: 'it', onValueRefused: (reason) => said.push(reason),
  }, { current: [] })[0]

  it('🔴 "1.200" in a price cell asks, as a pasted one does: it became 1.20 euro', () => {
    const said: string[] = [], def = master('basePrice', said)
    const row = { id: 'p', values: { basePrice: { value: 1150 } } }
    for (const text of ['1.200', '1,200']) expect(typeInto(def, row, text), text).toBe(false)
    expect(row.values.basePrice.value).toBe(1150)
    expect(said).toHaveLength(2)
    expect(said[0]).toBe('1.200 can be 1200 or 1,2. Type 1200 or 1,2.')
    for (const [text, value] of [['1200', 1200], ['1,2', 1.2], ['1.2', 1.2], ['1.200,00', 1200], ['129,90', 129.9]] as const) {
      expect(typeInto(def, row, text), text).toBe(true)
      expect(row.values.basePrice.value, text).toBe(value)
    }
  })
  it('🔴 "auto-accept from 1.200" asks: eBay would have sold for 1.20', () => {
    expect(moneyRefusal({ key: 'bestOfferCeiling', kind: 'number' }, '1.200')).toBe('1.200 can be 1200 or 1,2. Type 1200 or 1,2.')
    expect(literalOf({ key: 'bestOfferFloor', kind: 'number' }, '1,200')).toHaveProperty('refusal')
    expect(literalOf({ key: 'packageLength', kind: 'number' }, '1.200')).toEqual({ value: 1.2 })
  })
  it('a weight still reads 1.2, as a number', () => {
    const said: string[] = [], def = master('weightValue', said)
    const row = { id: 'p', values: { weightValue: { value: 3 } } }
    for (const text of ['1.200', '1,200']) {
      expect(typeInto(def, row, text), text).toBe(true)
      expect(row.values.weightValue.value, text).toBe(1.2)
    }
    expect(said).toEqual([])
  })
  it('over a formula, where no setter reads it, the same rule holds', () => {
    expect(literalOf({ key: 'basePrice', kind: 'number' }, '1.200')).toEqual({ refusal: '1.200 can be 1200 or 1,2. Type 1200 or 1,2.' })
    expect(literalOf({ key: 'basePrice', kind: 'number' }, 1200)).toEqual({ value: 1200 })
    expect(literalOf({ key: 'weightValue', kind: 'number' }, '1.200')).toEqual({ value: 1.2 })
    expect(literalOf({ key: 'basePrice', kind: 'number' }, '')).toEqual({ value: '' })
    expect(literalOf({ key: 'item_name', kind: 'text' }, '1.200')).toEqual({ value: '1.200' })
  })
  it.each([
    'master/useMasterSheetAdapter.tsx', 'channel/useChannelSheetAdapter.tsx',
    '../../../../../bulk-operations/_sheet/useCatalogueSheetAdapter.tsx', '../../../../../bulk-operations/_sheet/useCatalogueChannelAdapter.tsx',
  ])('%s says why a price was not taken: a refusal is never silent', (file) => {
    const src = readFileSync(join(__dirname, file), 'utf8')
    expect(src).toMatch(/const onValueRefused = useMemo\(\(\) => refusedCells\(/)
    expect(src.slice(src.indexOf('buildSheetColumns('))).toMatch(/\bonValueRefused\b/)
  })
})
