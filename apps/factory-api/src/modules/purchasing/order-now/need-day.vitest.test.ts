import { describe, expect, it } from 'vitest'
import type { Reader } from '../store'
import { needDaysOf } from './need-day'

const day = (value: string) => new Date(`${value}T00:00:00.000Z`)
/** Styles made outside only, so no calendar of the plant is asked: how long each is away. */
function db(pegs: readonly { readonly style: string; readonly promised: string; readonly undated?: boolean }[], away: Readonly<Record<string, number>>, firm = false): Reader {
  const steps = Object.entries(away).map(([style, transitDays]) => ({ revisionId: `r-${style}`, seq: 10, workCentreKind: 'SUBCONTRACT', supplierId: 's-1', transitDays, departmentId: null, operation: null }))
  return {
    materialRequirement: { findMany: async () => (firm ? [] : [{ id: 'need-1' }]) },
    requirementPegging: { findMany: async () => pegs.map((peg) => ({ requirementId: 'need-1', demandDate: day(peg.promised), workOrder: { styleId: peg.style, styleRevisionId: `r-${peg.style}`, dueDate: peg.undated ? null : day(peg.promised) }, salesOrderLine: null })) },
    routingOperation: { findMany: async () => steps },
    department: { findMany: async () => [] },
  } as unknown as Reader
}
const need = [{ requirementId: 'need-1', day: '2027-01-28' as never }]

describe('the day the material has to be here', () => {
  it('the garment that leaves later and is long outside may need it first', async () => {
    const found = await needDaysOf(db([{ style: 'a', promised: '2027-01-28' }, { style: 'b', promised: '2027-02-01' }], { a: 2, b: 12 }), 'site-1', need)
    expect(found.get('need-1')).toEqual({ day: '2027-01-20', promised: '2027-02-01', days: 12 })
  })
  it('garments whose need is covered already are not asked', async () => {
    const found = await needDaysOf(db([{ style: 'b', promised: '2027-01-10' }, { style: 'a', promised: '2027-01-28' }], { a: 2, b: 12 }), 'site-1', need)
    expect(found.get('need-1')).toEqual({ day: '2027-01-26', promised: '2027-01-28', days: 2 })
  })
  it('an order without a day is promised for none: nothing is counted back from it', async () => {
    expect((await needDaysOf(db([{ style: 'a', promised: '2027-01-28', undated: true }], { a: 2 }), 'site-1', need)).size).toBe(0)
  })
  it('a day a planner set, and a way nobody knows, stay as they are', async () => {
    expect((await needDaysOf(db([{ style: 'a', promised: '2027-01-28' }], { a: 2 }, true), 'site-1', need)).size).toBe(0)
    expect((await needDaysOf(db([{ style: 'a', promised: '2027-01-28' }], {}), 'site-1', need)).size).toBe(0)
  })
})
