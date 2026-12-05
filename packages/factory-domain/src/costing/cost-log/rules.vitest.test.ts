import { describe, expect, it } from 'vitest'
import type { HistoryRow } from '../../product/history/rules'
import { costLogOf, COST_LOG_SHOWN, foldEfficiency, materialCostLines, otherCostLines, overheadLines, rateLines, standardCostLines, type CostLogLine } from './rules'

/**
 * owr-s5-f5 (PRODUCTS row 11; prototype cost.js:84 + :88, cost.js:40 `clog`): the last changes of a price or a rate — one line per
 * change, newest first, the newest five; who through the history's ONE allow-list. Every name is made up.
 */

const cost = (value: string | null) => ({ $money: 'cost', value })
const row = (over: Partial<HistoryRow> & Pick<HistoryRow, 'action'>): HistoryRow => ({ recordType: 'Style', recordId: 'r-1', at: '2026-11-20T08:00:00.000Z', by: 'Olivia Owner', audience: 'OFFICE', actorId: 'u-1', after: null, ...over })

describe('materialCostLines — a material\'s price per unit typed (mat.js:66)', () => {
  it('its name, before → after in the row\'s currency; the same price is no line; another action is none', () => {
    const lines = materialCostLines(
      [
        row({ action: 'product.materials.setStandardCost', recordType: 'Item', recordId: 'item-1', before: { standardCost: cost('3.2'), currency: 'EUR' }, after: { standardCost: cost('3.5'), currency: 'EUR' } }),
        row({ action: 'product.materials.setStandardCost', recordType: 'Item', recordId: 'item-1', before: { standardCost: cost('3.50') }, after: { standardCost: cost('3.5'), currency: 'EUR' } }),
        row({ action: 'product.materials.update', recordType: 'Item', recordId: 'item-1', after: { name: 'Other' } }),
      ],
      (id) => (id === 'item-1' ? 'Cowhide 1.2 mm' : null),
    )
    expect(lines).toEqual([{ code: 'MATERIAL_COST', subject: 'Cowhide 1.2 mm', from: '3.2', to: '3.5', currency: 'EUR', at: '2026-11-20T08:00:00.000Z', source: 'OFFICE', by: 'Olivia Owner' }])
  })
})

describe('standardCostLines — a standard cost kept (cost.js:118)', () => {
  it('the previous kept version of the same series → its own; the first from nothing; who kept it', () => {
    const lines = standardCostLines([
      { key: 'S', sheetVersion: 3, approvedAt: '2026-11-03T08:00:00.000Z', by: 'Olivia Owner', baseCost: '182.40', currency: 'EUR' },
      { key: 'S', sheetVersion: 1, approvedAt: '2026-10-01T08:00:00.000Z', by: null, baseCost: '170.00', currency: 'EUR' },
      { key: 'T', sheetVersion: 1, approvedAt: '2026-10-05T08:00:00.000Z', by: 'Fiona Finance', baseCost: '90.00', currency: 'EUR' },
    ])
    expect(lines.map((line) => [line.from, line.to, line.source, line.by])).toEqual([
      [null, '170.00', 'SYSTEM', null],
      ['170.00', '182.40', 'OFFICE', 'Olivia Owner'],
      [null, '90.00', 'OFFICE', 'Fiona Finance'],
    ])
  })
})

describe('otherCostLines — another cost (cost.js:122/125/126)', () => {
  it('added, changed and taken out by name with the amounts; an unchanged amount is no line', () => {
    const lines = otherCostLines(
      [
        row({ action: 'costing.addOtherCost', recordType: 'StyleOtherCost', recordId: 'oc-1', after: { styleId: 's', name: 'Freight', amount: cost('16') } }),
        row({ action: 'costing.changeOtherCost', recordType: 'StyleOtherCost', recordId: 'oc-1', before: { name: 'Freight', amount: cost('16') }, after: { name: 'Freight to the port', amount: cost('16') } }),
        row({ action: 'costing.removeOtherCost', recordType: 'StyleOtherCost', recordId: 'oc-1', before: { name: 'Freight to the port', amount: cost('16') }, after: null }),
      ],
      () => 'EUR',
    )
    expect(lines.map((line) => [line.subject, line.from, line.to, line.currency])).toEqual([
      ['Freight', null, '16', 'EUR'],
      ['Freight to the port', '16', null, 'EUR'],
    ])
  })
})

describe('rateLines — the factory\'s rates (cost.js:135)', () => {
  const departmentOf = (id: string) => ({ 'rate-cut': 'Cutting', 'rate-sew': 'Sewing' })[id] ?? null
  it('a department\'s cost of one minute changed or made (from nothing); the efficiency of one save is ONE line', () => {
    const lines = rateLines(
      [
        row({ action: 'costing.updateRate', recordType: 'LabourRate', recordId: 'rate-cut', at: '2026-11-21T08:00:00.000Z', before: { costPerMinute: cost('0.08'), plannedEfficiencyPct: '70' }, after: { costPerMinute: cost('0.09'), plannedEfficiencyPct: '75' } }),
        row({ action: 'costing.updateRate', recordType: 'LabourRate', recordId: 'rate-sew', at: '2026-11-21T08:00:02.000Z', before: { plannedEfficiencyPct: '70' }, after: { plannedEfficiencyPct: '75' } }),
        row({ action: 'costing.createRate', recordType: 'LabourRate', recordId: 'rate-sew', at: '2026-11-19T08:00:00.000Z', after: { costPerMinute: cost('0.06'), currency: 'EUR', plannedEfficiencyPct: '70' } }),
        row({ action: 'costing.updateRate', recordType: 'LabourRate', recordId: 'rate-cut', at: '2026-11-22T08:00:00.000Z', before: {}, after: {} }),
        row({ action: 'costing.archiveRate', recordType: 'LabourRate', recordId: 'rate-cut', after: { status: 'ARCHIVED' } }),
      ],
      departmentOf,
      () => 'EUR',
    )
    expect(lines.map((line) => [line.code, line.subject, line.from, line.to, line.currency])).toEqual([
      ['EFFICIENCY', null, '70', '75', null],
      ['RATE', 'Cutting', '0.08', '0.09', 'EUR'],
      ['RATE', 'Sewing', null, '0.06', 'EUR'],
    ])
  })
  it('the fold joins only one person, one new value, within a minute', () => {
    const eff = (at: string, by: string, to: string): CostLogLine => ({ code: 'EFFICIENCY', subject: null, from: '70', to, currency: null, at, source: 'OFFICE', by })
    const folded = foldEfficiency([eff('2026-11-21T08:00:00.000Z', 'A', '75'), eff('2026-11-21T08:00:30.000Z', 'A', '75'), eff('2026-11-21T08:05:00.000Z', 'A', '75'), eff('2026-11-21T08:00:10.000Z', 'B', '75'), eff('2026-11-21T08:00:20.000Z', 'A', '80')])
    expect(folded.map((line) => [line.at.slice(11, 19), line.by, line.to])).toEqual([
      ['08:05:00', 'A', '75'],
      ['08:00:30', 'A', '75'],
      ['08:00:20', 'A', '80'],
      ['08:00:10', 'B', '75'],
    ])
  })
})

describe('overheadLines and the newest five', () => {
  it('the overhead only when it changed (a new row from nothing); the newest five, newest first', () => {
    const overhead = overheadLines([
      row({ action: 'costing.saveSettings', recordType: 'CostingSettings', at: '2026-11-01T08:00:00.000Z', after: { overheadPct: '60' } }),
      row({ action: 'costing.saveSettings', recordType: 'CostingSettings', at: '2026-11-02T08:00:00.000Z', before: { overheadPct: '60' }, after: { overheadPct: '55' } }),
      row({ action: 'costing.saveSettings', recordType: 'CostingSettings', at: '2026-11-03T08:00:00.000Z', before: { overheadPct: '55', oneKeeperAllowed: false }, after: { overheadPct: '55', oneKeeperAllowed: true } }),
    ])
    expect(overhead.map((line) => [line.from, line.to])).toEqual([
      [null, '60'],
      ['60', '55'],
    ])
    // owr-b-81/b-82: a percent marked as a cost in the audit row reads the same
    const marked = overheadLines([row({ action: 'costing.saveSettings', recordType: 'CostingSettings', before: { overheadPct: cost('55') }, after: { overheadPct: cost('50') } })])
    expect(marked.map((line) => [line.from, line.to])).toEqual([['55', '50']])
    const efficiency = rateLines([row({ action: 'costing.updateRate', recordType: 'LabourRate', recordId: 'rate-x', before: { plannedEfficiencyPct: cost('80') }, after: { plannedEfficiencyPct: cost('85') } })], () => null, () => null)
    expect(efficiency.map((line) => [line.code, line.from, line.to])).toEqual([['EFFICIENCY', '80', '85']])
    const many = Array.from({ length: 7 }, (_, index): CostLogLine => ({ code: 'OVERHEAD', subject: null, from: null, to: String(index), currency: null, at: `2026-11-0${index + 1}T08:00:00.000Z`, source: 'OFFICE', by: null }))
    expect(costLogOf(many).map((line) => line.to)).toEqual(['6', '5', '4', '3', '2'])
    expect(COST_LOG_SHOWN).toBe(5)
  })
  it('a floor or customer row never names a person (the ONE allow-list)', () => {
    const [line] = overheadLines([row({ action: 'costing.saveSettings', recordType: 'CostingSettings', audience: 'FLOOR', by: 'Somebody', after: { overheadPct: '50' } })])
    expect(line).toMatchObject({ source: 'FLOOR', by: null })
  })
})
