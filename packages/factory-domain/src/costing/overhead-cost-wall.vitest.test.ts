import { describe, expect, it } from 'vitest'
import { GRAINS, type Grain } from '../auth/grains/grains'
import { filterForGrains } from '../money/filter'
import { MONEY_FIELDS } from '../money/marked'
import { cellCostView, costingSettingsView, labourLineView, labourRateUsedView, labourRateView, overheadUsedView, settingsListView } from './contracts'
import { inForceView } from './overhead-rules/contracts'

/**
 * owr-b-81 (the lead, 12-05; a money-wall tightening): the overhead percent is cost information. Every contract field that carries it
 * is `money.cost`, as every other cost figure — the cost sheet's overhead block, the overhead the sheet used, the costing settings
 * (GET /costing/settings needs only costing.view, which Sales holds) and the in-force answer's fallback — so the API's serializer
 * drops it for a caller without the cost grain. Pure: no database; every id and figure is made up.
 */

const held = (...grains: Grain[]): ReadonlySet<Grain> => new Set(grains)
const ALL = held(...GRAINS)
/** Sales: the price and margin grains, never cost. */
const SALES = held('price', 'margin')

const cellOverhead = cellCostView.shape.overhead.unwrap()
const fallback = inForceView.shape.fallback.unwrap()

const ID = '0190a000-0000-7000-8000-00000000b081'
const ROW = { id: ID, companyId: null, overheadPct: '12', overheadFromTenant: false, version: 3, updatedAt: '2026-12-01T08:00:00.000Z' }

describe('owr-b-81: the overhead percent is money.cost wherever a contract carries it', () => {
  it('the four fields are marked with the cost grain (and optional: the serializer leaves them out)', () => {
    for (const field of [cellOverhead.shape.overheadPct, overheadUsedView.shape.overheadPct, costingSettingsView.shape.overheadPct, fallback.shape.overheadPct]) {
      expect(MONEY_FIELDS.get(field as never)).toEqual({ grain: 'cost' })
      expect(field.safeParse(undefined).success).toBe(true)
    }
  })

  it('a reader without the cost grain reads the costing settings without the percent; the cost grain reads it', () => {
    const settings = { tenant: ROW, company: null, inForce: ID }
    const { overheadPct: _hidden, ...rest } = ROW
    expect(filterForGrains(settingsListView, settings, SALES)).toEqual({ tenant: rest, company: null, inForce: ID })
    expect(filterForGrains(settingsListView, settings, held('cost'))).toEqual(settings)
    expect(filterForGrains(settingsListView, settings, ALL)).toEqual(settings)
  })

  it("the cost sheet's overhead keeps no figure at all without the cost grain (null stays null: no overhead rule)", () => {
    const overhead = { overheadPct: '12', base: '263.05', amount: '31.566' }
    expect(filterForGrains(cellCostView.shape.overhead, overhead, SALES)).toEqual({})
    expect(filterForGrains(cellCostView.shape.overhead, null, SALES)).toBeNull()
    expect(filterForGrains(cellCostView.shape.overhead, overhead, held('cost'))).toEqual(overhead)
  })

  it('the overhead the sheet used says where it came from, never its percent, without the cost grain', () => {
    const used = { source: 'OVERHEAD_RULE', ruleId: ID, companyId: null, overheadPct: '12', updatedAt: null }
    expect(filterForGrains(overheadUsedView, used, SALES)).toEqual({ source: 'OVERHEAD_RULE', ruleId: ID, companyId: null, updatedAt: null })
    expect(filterForGrains(overheadUsedView, used, held('cost'))).toEqual(used)
  })

  it("the in-force answer's fallback names its settings row, never its percent, without the cost grain", () => {
    expect(filterForGrains(fallback, { settingsId: ID, overheadPct: '0' }, SALES)).toEqual({ settingsId: ID })
    expect(filterForGrains(fallback, { settingsId: ID, overheadPct: '0' }, held('cost'))).toEqual({ settingsId: ID, overheadPct: '0' })
  })
})

/**
 * owr-b-82 (the lead, 12-05; the same money-wall rule): the planned efficiency of a labour rate divides its cost per minute (ledger
 * perMinuteOf) — cost information. A cost sheet's labour line, the rate the sheet used and the labour rate itself (GET /costing/rates
 * needs only costing.view) mark it `money.cost`; the request bodies stay plain, as the overhead's write.
 */
describe('owr-b-82: the planned efficiency of a labour rate is money.cost wherever a contract carries it', () => {
  it('the three fields are marked with the cost grain (and optional: the serializer leaves them out)', () => {
    for (const field of [labourLineView.shape.plannedEfficiencyPct, labourRateUsedView.shape.plannedEfficiencyPct, labourRateView.shape.plannedEfficiencyPct]) {
      expect(MONEY_FIELDS.get(field as never)).toEqual({ grain: 'cost' })
      expect(field.safeParse(undefined).success).toBe(true)
    }
  })

  it('a reader without the cost grain reads a labour line, the rate used and the labour rate without the efficiency (null too)', () => {
    const line = { workCentreKind: 'SEWING', steps: 3, minutes: '64', costPerMinute: '0.55', plannedEfficiencyPct: '80', amount: '44' }
    expect(filterForGrains(labourLineView, line, SALES)).toEqual({ workCentreKind: 'SEWING', steps: 3, minutes: '64' })
    expect(filterForGrains(labourLineView, line, held('cost'))).toEqual(line)
    const used = { workCentreKind: 'SEWING', steps: 3, minutes: '64', source: 'LABOUR_RATE', rateId: ID, companyId: null, costPerMinute: '0.55', currency: 'EUR', plannedEfficiencyPct: '80', validFrom: '2026-01-01' }
    expect(filterForGrains(labourRateUsedView, used, SALES)).toEqual({ workCentreKind: 'SEWING', steps: 3, minutes: '64', source: 'LABOUR_RATE', rateId: ID, companyId: null, currency: 'EUR', validFrom: '2026-01-01' })
    expect(filterForGrains(labourRateUsedView, { ...used, source: 'NONE', rateId: null, costPerMinute: null, plannedEfficiencyPct: null }, SALES)).not.toHaveProperty('plannedEfficiencyPct')
    const rate = { id: ID, companyId: null, workCentreKind: 'SEWING', costPerMinute: '0.55', currency: 'EUR', plannedEfficiencyPct: '80', validFrom: '2026-01-01', note: null, status: 'ACTIVE', inForce: true, version: 1, createdAt: '2026-01-01T08:00:00.000Z', updatedAt: '2026-01-01T08:00:00.000Z' }
    const { costPerMinute: _cost, plannedEfficiencyPct: _efficiency, ...seen } = rate
    expect(filterForGrains(labourRateView, rate, SALES)).toEqual(seen)
    expect(filterForGrains(labourRateView, rate, ALL)).toEqual(rate)
  })
})
