/**
 * HIST-3 — the roll back decision (rollback-check.ts): put back only what still holds the run's value.
 */
import { describe, expect, it } from 'vitest'
import { rollbackField, rollbackRefusal, rollbackVerdict, sameValue, STOCK_ROLLBACK_REFUSAL } from './rollback-check.js'

const job = (over: Partial<Parameters<typeof rollbackRefusal>[0]> = {}) => ({
  status: 'COMPLETED', rollbackJobId: null, isRollbackable: true, actionType: 'PRICING_UPDATE', ...over,
})

describe('which runs can be rolled back', () => {
  it('a finished price, status or attribute run can', () => {
    for (const actionType of ['PRICING_UPDATE', 'STATUS_UPDATE', 'ATTRIBUTE_UPDATE']) {
      expect(rollbackRefusal(job({ actionType })), actionType).toBeNull()
      expect(rollbackRefusal(job({ actionType, status: 'PARTIALLY_COMPLETED' })), actionType).toBeNull()
    }
  })

  it('🔴 a stock run never can: stock moved since — count it instead', () => {
    expect(rollbackRefusal(job({ actionType: 'INVENTORY_UPDATE' }))).toBe(STOCK_ROLLBACK_REFUSAL)
    expect(STOCK_ROLLBACK_REFUSAL).toBe('Stock moved since — count it instead.')
  })

  it('each other refusal says why in plain words', () => {
    expect(rollbackRefusal(job({ status: 'IN_PROGRESS' }))).toBe('Only a finished run can be rolled back.')
    expect(rollbackRefusal(job({ status: 'FAILED' }))).toBe('Only a finished run can be rolled back.')
    expect(rollbackRefusal(job({ rollbackJobId: 'bja_1' }))).toBe('This run was already rolled back.')
    expect(rollbackRefusal(job({ isRollbackable: false }))).toBe('A roll back cannot itself be rolled back.')
    expect(rollbackRefusal(job({ actionType: 'LISTING_SYNC' }))).toBe('This kind of run cannot be rolled back.')
    expect(rollbackRefusal(job({ actionType: 'MARKETPLACE_OVERRIDE_UPDATE' }))).toBe('This kind of run cannot be rolled back.')
  })
})

describe('one item: put back, or leave it and say why', () => {
  it('🔴 a price still at the value the run set goes back to the value it replaced', () => {
    expect(rollbackVerdict('PRICING_UPDATE', { basePrice: 18 }, { basePrice: 19.9 }, { basePrice: 19.9 }))
      .toEqual({ putBack: true, now: 19.9, value: 18, reason: null })
  })

  it('🔴 a price changed since the run is left as it is, with both values', () => {
    expect(rollbackVerdict('PRICING_UPDATE', { basePrice: 18 }, { basePrice: 19.9 }, { basePrice: 21.9 })).toEqual({
      putBack: false, now: 21.9, value: 18,
      reason: 'Changed since this run (now 21.90; the run set 19.90) — left as it is.',
    })
  })

  it('a price compares to the cent (a stored 19.90 is the 19.9 the run set)', () => {
    expect(rollbackVerdict('PRICING_UPDATE', { basePrice: 18 }, { basePrice: 19.9 }, { basePrice: '19.90' }).putBack).toBe(true)
    expect(sameValue('PRICING_UPDATE', 19.9, 19.904)).toBe(true)
    expect(sameValue('PRICING_UPDATE', 19.9, 19.91)).toBe(false)
    expect(sameValue('PRICING_UPDATE', null, null)).toBe(true)
    expect(sameValue('PRICING_UPDATE', 'x', 'x')).toBe(false)
  })

  it('a value already back at the old one needs nothing', () => {
    expect(rollbackVerdict('STATUS_UPDATE', { status: 'DRAFT' }, { status: 'ACTIVE' }, { status: 'DRAFT' }))
      .toMatchObject({ putBack: false, reason: 'It already holds the old value — nothing to put back.' })
  })

  it('a run that did not change the value has nothing to put back', () => {
    expect(rollbackVerdict('STATUS_UPDATE', { status: 'ACTIVE' }, { status: 'ACTIVE' }, { status: 'ACTIVE' }))
      .toMatchObject({ putBack: false, reason: 'This run did not change it — nothing to put back.' })
  })

  it('🔴 an item with no record of either value is left: nothing proves it still holds the run\'s value', () => {
    const noRecord = 'This run kept no record of the value it replaced — left as it is.'
    expect(rollbackVerdict('PRICING_UPDATE', null, { basePrice: 19.9 }, { basePrice: 19.9 })).toMatchObject({ putBack: false, reason: noRecord })
    expect(rollbackVerdict('PRICING_UPDATE', { basePrice: 18 }, null, { basePrice: 19.9 })).toMatchObject({ putBack: false, reason: noRecord })
    expect(rollbackVerdict('PRICING_UPDATE', { basePrice: 18 }, {}, { basePrice: 19.9 })).toMatchObject({ putBack: false, reason: noRecord })
  })

  it('a status reads in words; an attribute compares as canonical JSON under its own name', () => {
    expect(rollbackVerdict('STATUS_UPDATE', { status: 'DRAFT' }, { status: 'ACTIVE' }, { status: 'INACTIVE' }).reason)
      .toBe('Changed since this run (now Inactive; the run set Active) — left as it is.')
    const before = { attributeName: 'brand', kind: 'scalar', jsonKey: null, value: 'Old' }
    const after = { ...before, value: 'New' }
    expect(rollbackVerdict('ATTRIBUTE_UPDATE', before, after, { ...after })).toEqual({ putBack: true, now: 'New', value: 'Old', reason: null })
    expect(rollbackVerdict('ATTRIBUTE_UPDATE', before, after, { ...after, value: 'Other' }).reason)
      .toBe('Changed since this run (now Other; the run set New) — left as it is.')
    const objBefore = { attributeName: 'categoryAttributes.size', value: { a: 1, b: 2 } }
    const objAfter = { attributeName: 'categoryAttributes.size', value: { a: 1, b: 3 } }
    expect(rollbackVerdict('ATTRIBUTE_UPDATE', objBefore, objAfter, { attributeName: 'categoryAttributes.size', value: { b: 3, a: 1 } }).putBack).toBe(true)
  })

  it('an attribute item that names another field, or none, is left', () => {
    const reason = 'This run kept no record of the field it changed — left as it is.'
    expect(rollbackVerdict('ATTRIBUTE_UPDATE', { value: 'Old' }, { value: 'New' }, { value: 'New' })).toMatchObject({ putBack: false, reason })
    expect(rollbackVerdict('ATTRIBUTE_UPDATE', { attributeName: 'brand', value: 'Old' }, { attributeName: 'name', value: 'New' }, { value: 'New' }))
      .toMatchObject({ putBack: false, reason })
  })

  it('names the field a run changed', () => {
    expect(rollbackField('PRICING_UPDATE', null)).toBe('Base price')
    expect(rollbackField('STATUS_UPDATE', null)).toBe('Status')
    expect(rollbackField('ATTRIBUTE_UPDATE', { attributeName: 'brand' })).toBe('brand')
  })
})
