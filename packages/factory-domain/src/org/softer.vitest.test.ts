import { describe, expect, it } from 'vitest'
import { MESSAGE_TEMPLATES } from '../notifications/rules'
import { RULE_IDS } from './rules'
import { softerRules, WATCHED_RULES } from './softer'

const change = (recordType: string, before: unknown, after: unknown, group: unknown = null) => softerRules({ recordType, before, after }, group)

describe('a rule of law, of safety or of money gets softer', () => {
  it('each watched rule is a rule of the list, with its sentence for the bell', () => {
    for (const rule of WATCHED_RULES) {
      expect(RULE_IDS).toContain(rule.id)
      expect(MESSAGE_TEMPLATES, rule.id).toHaveProperty([`notifications.rules.softer.${rule.id}`])
    }
  })

  it('a higher or a lower figure, a switch, a choice: only towards what lets more through', () => {
    expect(change('SalesSettings', { discountLimitPct: '15.0000' }, { discountLimitPct: '25' })).toEqual(['quoteDiscount'])
    expect(change('SalesSettings', { discountLimitPct: '15.0000' }, { discountLimitPct: '15' })).toEqual([])
    expect(change('SalesSettings', { marginFloorPct: { $money: 'margin', value: '20' } }, { marginFloorPct: { $money: 'margin', value: '10' } })).toEqual(['quoteMargin'])
    expect(change('SalesSettings', { marginFloorPct: { $money: 'margin', value: '20' } }, { marginFloorPct: { $money: 'margin', value: '30' } })).toEqual([])
    expect(change('InventorySettings', { counterNotApprover: true, receiverNotMatcher: true }, { counterNotApprover: false, receiverNotMatcher: true })).toEqual(['countYes'])
    expect(change('InventorySettings', { counterNotApprover: false }, { counterNotApprover: true })).toEqual([])
    expect(change('ProductionSettings', { qualificationRule: 'STRICT' }, { qualificationRule: 'WARN' })).toEqual(['noSkill'])
    expect(change('QualitySettings', { crViEvidenceRule: 'SUPPLIER_REPORT_ACCEPTED' }, { crViEvidenceRule: 'LOT_REPORT_REQUIRED' })).toEqual([])
  })

  it('"nothing set" is no limit for a day or a sum that needs a yes, and nothing for a fee', () => {
    expect(change('InventorySettings', { backDatingDays: 3 }, { backDatingDays: null })).toEqual(['backDays'])
    expect(change('InventorySettings', { backDatingDays: null }, { backDatingDays: 3 })).toEqual([])
    expect(change('SalesSettings', { cancelFeePct: '10' }, { cancelFeePct: null })).toEqual(['cancelFee'])
    expect(change('SalesSettings', { cancelFeePct: null }, { cancelFeePct: '10' })).toEqual([])
  })

  it('a company without an answer follows the group: its first own one is held against the group’s', () => {
    const group = { quantityTolerancePct: 5, priceTolerancePct: null }
    expect(change('PayablesSettings', null, { quantityTolerancePct: '3', priceTolerancePct: null }, group)).toEqual([])
    expect(change('PayablesSettings', { quantityTolerancePct: null }, { quantityTolerancePct: '8' }, group)).toEqual(['invoiceQuantity'])
    expect(change('PayablesSettings', { quantityTolerancePct: '3' }, { quantityTolerancePct: null }, group)).toEqual(['invoiceQuantity'])
    expect(change('PayablesSettings', null, { priceTolerancePct: '1' }, group)).toEqual(['invoicePrice'])
    // The selling rules of a company hold whole: an empty deposit there is no deposit.
    expect(change('SalesSettings', null, { discountLimitPct: '20', defaultDepositPct: null }, { discountLimitPct: 20, defaultDepositPct: 30 })).toEqual(['quoteDeposit'])
    expect(change('SalesSettings', null, { discountLimitPct: '20', defaultDepositPct: '30' }, { discountLimitPct: 20, defaultDepositPct: 30 })).toEqual([])
  })

  it('another card of the same row says nothing of it', () => {
    expect(change('QualitySettings', { defaultContainmentHours: 4 }, { defaultContainmentHours: 8 })).toEqual([])
    expect(change('Company', { discountLimitPct: 1 }, { discountLimitPct: 2 })).toEqual([])
  })
})
