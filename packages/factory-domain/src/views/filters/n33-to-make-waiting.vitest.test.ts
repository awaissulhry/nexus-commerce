import { describe, expect, it } from 'vitest'
import { newId } from '../../core/ids'
import { MRP_MAKE_FILTERS, MRP_MAKE_VALUES, MRP_MESSAGE_FILTERS, MRP_MESSAGE_VALUES, type MessageFacts, type PlannedFacts } from './lists/planning'
import { SMV_WAITING_FILTERS, SMV_WAITING_VALUES, type SmvWaitingFacts } from './lists/products'
import { readTerm, rowTest } from './spec'

/** N33 — the bars of To make, of the action messages and of the SMV changes waiting: which row passes which ask. */

const TODAY = '2026-12-17'
const [CUSTOMER, OTHER, ORDER, STYLE, LINE, PERSON] = Array.from({ length: 6 }, () => newId()) as [string, string, string, string, string, string]

describe('To make', () => {
  const row = (over: Partial<PlannedFacts> = {}): PlannedFacts => ({ kind: 'MAKE', open: true, styleId: STYLE, orderIds: [ORDER], customerIds: [CUSTOMER, OTHER], laneId: LINE, firm: false, protectedFields: [], startDate: '2026-12-16', dueDate: '2026-12-20', materialLate: null, ...over })
  const passes = (term: string, over: Partial<PlannedFacts> = {}) => {
    const read = readTerm(MRP_MAKE_FILTERS, term, () => true)
    expect([...read.problems, ...read.refused]).toEqual([])
    return rowTest<typeof MRP_MAKE_FILTERS, PlannedFacts>(MRP_MAKE_FILTERS, read.asks, MRP_MAKE_VALUES, TODAY)(row(over))
  }

  it('a planned order is of every customer and order behind it, and of its line or workshop', () => {
    expect(passes(`customer:${OTHER};order:${ORDER};product:${STYLE};lane:${LINE};kind:MAKE`)).toBe(true)
    expect(passes(`customer:${OTHER}`, { customerIds: [] })).toBe(false)
    expect(passes(`lane:${LINE}`, { laneId: null })).toBe(false)
    expect(passes('kind:SUBCONTRACT')).toBe(false)
  })

  it('late is a day before today of an order not made real yet', () => {
    expect(passes('start:late')).toBe(true)
    expect(passes('start:late', { startDate: TODAY })).toBe(false)
    expect(passes('start:late', { open: false })).toBe(false)
    expect(passes('due:late')).toBe(false)
    expect(passes('due:this-week')).toBe(true)
  })

  it('a firm order may also keep fields; one that is neither is proposed', () => {
    const states = (over: Partial<PlannedFacts>) => ['PROPOSED', 'FIRM', 'PROTECTED'].filter((state) => passes(`state:${state}`, over))
    expect(states({})).toEqual(['PROPOSED'])
    expect(states({ firm: true })).toEqual(['FIRM'])
    expect(states({ firm: true, protectedFields: ['dueDate'] })).toEqual(['FIRM', 'PROTECTED'])
  })

  it('a material too late is asked only where it is known', () => {
    expect(passes('materialLate:yes', { materialLate: true })).toBe(true)
    expect(passes('materialLate:no', { materialLate: false })).toBe(true)
    expect(passes('materialLate:no', { materialLate: null })).toBe(false)
  })
})

describe('the action messages', () => {
  const passes = (term: string, over: Partial<MessageFacts> = {}) =>
    rowTest<typeof MRP_MESSAGE_FILTERS, MessageFacts>(MRP_MESSAGE_FILTERS, readTerm(MRP_MESSAGE_FILTERS, term, () => true).asks, MRP_MESSAGE_VALUES, '')({ action: 'EXPEDITE', recordType: 'PurchaseOrderLine', material: 'PELLE, NAPPA BLK', status: 'OPEN', ...over })

  it('by action, record, material (also one with a comma) and decision', () => {
    expect(passes('action:EXPEDITE,CANCEL;recordType:PurchaseOrderLine;material:PELLE%2C NAPPA BLK')).toBe(true)
    expect(passes('material:PELLE%2C NAPPA BLK', { material: null })).toBe(false)
    expect(passes('status:DONE')).toBe(false)
    expect(passes('status:DONE,IGNORED', { status: 'IGNORED' })).toBe(true)
    expect(readTerm(MRP_MESSAGE_FILTERS, 'status:OPEN', () => true).problems).toHaveLength(1)
  })
})

describe('the SMV changes waiting', () => {
  const passes = (term: string, over: Partial<SmvWaitingFacts> = {}) =>
    rowTest<typeof SMV_WAITING_FILTERS, SmvWaitingFacts>(SMV_WAITING_FILTERS, readTerm(SMV_WAITING_FILTERS, term, () => true).asks, SMV_WAITING_VALUES, TODAY)({ operationId: STYLE, proposedById: PERSON, raised: '2026-12-15', effectiveFrom: '2026-12-16', oldMinutes: 4300, newMinutes: 4200, ...over })

  it('the size of a change is without its sign, the direction says which way', () => {
    expect(passes('change>=0.1;change<=0.1;direction:FEWER')).toBe(true)
    expect(passes('change>=0.11')).toBe(false)
    expect(passes('direction:MORE', { newMinutes: 4301 })).toBe(true)
    expect(passes('direction:SAME;change<=0', { newMinutes: 4300 })).toBe(true)
  })

  it('by operation, by who proposed it and by its days', () => {
    expect(passes(`operation:${STYLE};askedBy:${PERSON};raised:this-week;effective:late`)).toBe(true)
    expect(passes(`askedBy:${OTHER}`)).toBe(false)
    expect(passes('effective:late', { effectiveFrom: TODAY })).toBe(false)
  })
})
