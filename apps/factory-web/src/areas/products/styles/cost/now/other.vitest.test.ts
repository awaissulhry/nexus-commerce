import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { asMoney } from '@nexus/factory-domain/money/marked'
import { LOCALES } from '../../../../../lib/i18n/locales'
import { CATALOGUE } from '../../../../../lib/i18n/messages'
import { render, textOf } from '../../../../../lib/record-thread/parts/testing'
import { OTHER_COST_KINDS, otherCostsAnswer, type OtherCostRow } from './api'
import { costOfOne, howOf, type ComponentLine } from './model'
import { addRefusalOf, amountOf, amountShown, EMPTY_OTHER, isOtherCostLine, kindOf, OTHER_COST_NOTE, otherRefusalOf, rowChangeOf } from './other'
import { CostNowCard, type CostNowModel } from './view/CostNowCard'
import type { OtherCostsActions, OtherCostsModel } from './view/OtherCosts'

/**
 * owb-pd-lm6 (S4 look match; prototype cost.js otherOf, costX, costXAdd, costXDel; walk 101) — the product's other costs of one piece on
 * "Cost of one piece, now": the server's answer (owb-pd-lm7s) read with this web's zod, the prototype's rules and words for a new cost and
 * a change of a row, a line of the live components that is an other cost drawn once (as its row), the rows and "Add a cost" drawn (fields
 * with costing.sheets.manage, plain words without), and the head's buttons Materials · Route. Made-up data only.
 */

const HERE = dirname(fileURLToPath(import.meta.url))
const words = (locale: (typeof LOCALES)[number]) => CATALOGUE[locale]['products-cost'] ?? {}
const has = (locale: (typeof LOCALES)[number], key: string) => key in words(locale) || (`${key}_one` in words(locale) && `${key}_other` in words(locale))

const FREIGHT: OtherCostRow = { id: '00000000-0000-4000-8000-0000000000a1', name: 'Freight to the port', category: 'FREIGHT', amount: '7', version: 1 }
const TEST: OtherCostRow = { id: '00000000-0000-4000-8000-0000000000a2', name: 'Demo test and papers, the share of one piece', category: 'OTHER', amount: '5', version: 3 }
const ROWS = [FREIGHT, TEST]

describe('the server\'s answer (owb-pd-lm7s)', () => {
  it('every call answers the whole list; a kind this web does not know yet is drawn as Other', () => {
    const answer = otherCostsAnswer.parse({ otherCosts: [{ ...FREIGHT, amount: '6.5' }, { ...TEST, category: 'TOOLING' }] })
    expect(answer.otherCosts).toHaveLength(2)
    expect(kindOf(answer.otherCosts[1]!.category)).toBe('OTHER')
    expect(OTHER_COST_KINDS).toEqual(['FREIGHT', 'DUTY', 'PACKAGING', 'COMMISSION', 'SUBCONTRACT', 'OTHER'])
  })
})

describe('the prototype\'s rules', () => {
  it('an amount above 0, up to 99999; a comma or a € is read; two decimals sent', () => {
    expect(amountOf('6.5')).toBe('6.50')
    expect(amountOf('6,50')).toBe('6.50')
    expect(amountOf('€ 12')).toBe('12.00')
    expect(amountOf('0.125')).toBe('0.125')
    for (const bad of ['', '0', '-3', '100000', 'abc', '1.2.3']) expect(amountOf(bad), bad).toBeNull()
    expect(amountShown('7')).toBe('7.00')
  })
  it('Add a cost: the name first, a name in the list (whatever its case), then the amount — in the prototype\'s words', () => {
    expect(addRefusalOf(EMPTY_OTHER, ROWS)).toEqual({ key: 'other.bad.name' })
    expect(addRefusalOf({ ...EMPTY_OTHER, name: 'freight TO the port', amount: '3' }, ROWS)).toEqual({ key: 'other.bad.dupNew' })
    expect(addRefusalOf({ ...EMPTY_OTHER, name: 'Agent’s commission', amount: '0' }, ROWS)).toEqual({ key: 'other.bad.amount' })
    expect(addRefusalOf({ name: 'Agent’s commission', category: 'COMMISSION', amount: '6.5' }, ROWS)).toBeNull()
  })
  it('a row: an empty name or a name in the list keeps the old one; a bad amount keeps the old one; the same value sends nothing', () => {
    expect(rowChangeOf(FREIGHT, 'name', '  ', ROWS)).toEqual({ refused: { key: 'other.bad.nameKept' } })
    expect(rowChangeOf(FREIGHT, 'name', TEST.name.toUpperCase(), ROWS)).toEqual({ refused: { key: 'other.bad.dupKept' } })
    expect(rowChangeOf(FREIGHT, 'name', 'Freight to the port', ROWS)).toBeNull()
    expect(rowChangeOf(FREIGHT, 'name', 'Sea freight', ROWS)).toEqual({ patch: { name: 'Sea freight' } })
    expect(rowChangeOf(FREIGHT, 'category', 'DUTY', ROWS)).toEqual({ patch: { category: 'DUTY' } })
    expect(rowChangeOf(FREIGHT, 'category', 'FREIGHT', ROWS)).toBeNull()
    expect(rowChangeOf(FREIGHT, 'amount', '7.00', ROWS)).toBeNull()
    expect(rowChangeOf(FREIGHT, 'amount', '7.5', ROWS)).toEqual({ patch: { amount: '7.50' } })
    expect(rowChangeOf(FREIGHT, 'amount', '0', ROWS)).toEqual({ refused: { key: 'other.bad.amountKept', params: { name: 'Freight to the port' } } })
  })
  it('the server\'s refusals in words: a name taken, a stale version, an amount, no cost right', () => {
    expect(otherRefusalOf({ kind: 'conflict', issues: [{ path: 'body/name' }] })).toEqual({ key: 'other.bad.dupNew' })
    expect(otherRefusalOf({ kind: 'conflict', issues: [] })).toEqual({ key: 'other.bad.stale' })
    expect(otherRefusalOf({ kind: 'invalid', issues: [{ path: 'body/amount' }] })).toEqual({ key: 'other.bad.amount' })
    expect(otherRefusalOf({ kind: 'forbidden' })).toEqual({ key: 'other.bad.forbidden' })
    expect(otherRefusalOf(new Error('boom'))).toEqual({ key: 'other.bad.failed' })
  })
  it('a line of the live components that is an other cost (its note, or a typed line with its name) is drawn once, as its row', () => {
    const base = { source: 'TYPED' as const, label: 'Freight to the port', note: OTHER_COST_NOTE }
    expect(isOtherCostLine(base, ROWS)).toBe(true)
    expect(isOtherCostLine({ ...base, note: null }, ROWS)).toBe(true)
    expect(isOtherCostLine({ source: 'UPLIFT', label: 'Freight on the material', note: null }, ROWS)).toBe(false)
  })
})

describe('the rows and "Add a cost" on the card of the cost now', () => {
  const amount = (value: string) => asMoney('cost', value)
  const line = (over: Partial<ComponentLine>): ComponentLine => ({ seq: null, category: 'MATERIAL', source: 'BOM_LINE', sourceRecordType: null, sourceRecordId: null, itemId: null, workCentreKind: null, label: null, size: null, quantity: '1', uom: null, unitCost: amount('1'), cost: amount('1'), pct: amount(null as unknown as string), note: null, ...over })
  const SPLIT = [{ size: '52', categories: [{ category: 'MATERIAL' as const, amount: amount('40') }, { category: 'LABOUR' as const, amount: amount('30') }, { category: 'FREIGHT' as const, amount: amount('7') }, { category: 'COMMISSION' as const, amount: amount('5') }], knownTotal: amount('82'), total: amount('82'), complete: true }]
  const LINES = [line({ category: 'FREIGHT', source: 'TYPED', label: FREIGHT.name, note: OTHER_COST_NOTE, cost: amount('7') }), line({ category: 'COMMISSION', source: 'TYPED', label: TEST.name, note: OTHER_COST_NOTE, cost: amount('5') })]
  const cost = costOfOne({ split: SPLIT }, '52')!
  const model: CostNowModel = {
    state: 'ready',
    problem: null,
    cost,
    rows: cost.parts.map((part) => ({ part: part.part, amount: part.amount, share: part.share, how: howOf({ lines: LINES }, '52', part.part), lines: [], more: part.part === 'materials' ? 4 : 0 })),
    missing: 0,
    money: (value) => (value ? `€${value}` : '—'),
    keepHeld: null,
    tabs: { materials: '/w/c1/products/styles/s1?tab=bom', route: '/w/c1/products/styles/s1?tab=routing' },
  }
  const other: OtherCostsModel = { state: 'ready', rows: ROWS, change: true, draft: EMPTY_OTHER, busy: false, problem: null, money: (value) => (value ? `€${value}` : '—') }
  const actions: OtherCostsActions = { onDraft: () => undefined, onAdd: () => undefined, onChange: () => 'same', onRemove: () => undefined, onRetry: () => undefined }
  const draw = (over: Partial<OtherCostsModel> = {}) => render(createElement(CostNowCard, { model, onKeep: () => undefined, onRetry: () => undefined, other: { model: { ...other, ...over }, actions } }))

  it('one row per cost under "Other costs": name · kind · € amount · Take <name> out; then the add row', () => {
    const html = draw()
    expect(html).toContain('value="Freight to the port"')
    expect(html).toContain('aria-label="Freight to the port: the kind of cost"')
    expect(html).toContain('value="7.00"')
    expect(html).toContain('aria-label="Take Freight to the port out"')
    expect(html).toContain('placeholder="Another cost of one piece, for example: Agent’s commission"')
    expect(html).toContain('placeholder="0.00"')
    const text = textOf(html)
    for (const part of ['Other costs', '2 lines', 'Add a cost', 'Freight', 'Outside work']) expect(text, part).toContain(part)
  })
  it('without costing.sheets.manage the rows are words and there is no add row', () => {
    const html = draw({ change: false })
    expect(textOf(html)).toContain('Freight to the port')
    expect(textOf(html)).toContain('€7')
    expect(html).not.toContain('placeholder="Another cost of one piece')
    expect(html).not.toContain('aria-label="Take Freight to the port out"')
  })
  it('a refused press says why in the prototype\'s words; what is typed stays', () => {
    const html = draw({ draft: { name: 'Agent', category: 'COMMISSION', amount: '0' }, problem: { key: 'other.bad.amount' } })
    expect(html).toContain('value="Agent"')
    expect(textOf(html)).toContain('Type an amount above 0, up to 99999, for example 12.50.')
  })
  it('the head carries Materials · Route (the record\'s tabs); the Materials group says "and n more lines on the Materials tab"', () => {
    const html = draw()
    expect(html).toContain('href="/w/c1/products/styles/s1?tab=bom"')
    expect(html).toContain('href="/w/c1/products/styles/s1?tab=routing"')
    expect(textOf(html)).toContain('and 4 more lines on the Materials tab')
  })
})

describe('words', () => {
  it('every key the other costs name exists in both languages', () => {
    const sources = ['other.ts', 'view/OtherCosts.tsx', 'view/CostNowCard.tsx', '../page/CostPage.tsx'].map((file) => readFileSync(join(HERE, file), 'utf8')).join('\n')
    const keys = [...sources.matchAll(/['"`]((?:other|now)\.[A-Za-z_.]+[A-Za-z_])['"`]/g)].map((match) => match[1]!)
    const named = [...new Set([...keys, ...OTHER_COST_KINDS.map((kind) => `other.kind.${kind}`)])]
    expect(named.length).toBeGreaterThan(25)
    for (const locale of LOCALES) expect(named.filter((key) => !has(locale, key)), locale).toEqual([])
  })
})
