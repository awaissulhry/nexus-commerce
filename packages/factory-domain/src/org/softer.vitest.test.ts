import { describe, expect, it } from 'vitest'
import { MESSAGE_TEMPLATES } from '../notifications/rules'
import { RULE_IDS } from './rules'
import { followsGroup, NEWS_OF_A_PART, ruleOfNews, softerRules, WATCHED_RULES } from './softer'

const change = (recordType: string, before: unknown, after: unknown, group: unknown = null) => softerRules({ recordType, before, after }, group)

describe('a rule of law, of safety or of money gets softer', () => {
  it('each watched rule is a rule of the list, with its sentence for the bell', () => {
    for (const rule of WATCHED_RULES) {
      expect(RULE_IDS).toContain(rule.id)
      expect(MESSAGE_TEMPLATES, rule.id).toHaveProperty([`notifications.rules.softer.${rule.id}`])
    }
    for (const [news, rule] of Object.entries(NEWS_OF_A_PART)) {
      expect(RULE_IDS).toContain(rule)
      expect(MESSAGE_TEMPLATES, news).toHaveProperty([`notifications.rules.softer.${news}`])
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

  it('a return’s fee stands in the history by another name, and an empty one follows the group’s', () => {
    const group = { returnRestockingFeePct: 20 }
    expect(change('SalesSettings', { restockingFeePct: '20' }, { restockingFeePct: '5' })).toEqual(['returnFee'])
    expect(change('SalesSettings', { restockingFeePct: null }, { restockingFeePct: '5' }, group)).toEqual(['returnFee'])
    expect(change('SalesSettings', { restockingFeePct: '10' }, { restockingFeePct: null }, group)).toEqual([])
    expect(change('SalesSettings', { restockingFeePct: '10' }, { restockingFeePct: null })).toEqual(['returnFee'])
  })

  it('the lowest margin of ONE role: lower than it was, or a first one under the company’s', () => {
    const floors = (value: unknown) => ({ marginFloorByRole: { $money: 'margin', value } })
    const now = { marginFloorPct: 20 }
    const softer = (before: unknown, after: unknown, group: unknown = null) => softerRules({ recordType: 'SalesSettings', before: floors(before), after: floors(after) }, group, now)
    expect(softer({ sales: '20' }, { sales: '0' })).toEqual(['quoteMarginRole'])
    expect(softer(null, { sales: '10' })).toEqual(['quoteMarginRole'])
    expect(softer(null, { sales: '30' })).toEqual([])
    expect(softer({ sales: '10' }, { sales: '15' })).toEqual([])
    // A company without floors of its own holds its roles to the group's.
    expect(softer(null, { sales: '10' }, { marginFloorByRole: { sales: '10' } })).toEqual([])
    expect(softer({ sales: '10' }, null, { marginFloorByRole: { sales: '5' } })).toEqual(['quoteMarginRole'])
    expect(ruleOfNews('quoteMarginRole')).toBe('quoteMargin')
  })

  it('a second person less often: a customer off the list, a case that no longer asks; what the card itself found softer counts', () => {
    const list = (before: string[], after: string[], group: unknown = null) => change('QualitySettings', { releaseFourEyes: null, secondPersonPartyIds: before }, { releaseFourEyes: null, secondPersonPartyIds: after }, group)
    expect(list(['a', 'b'], ['a'])).toEqual(['whoReleases'])
    expect(list(['a'], ['a', 'b'])).toEqual([])
    expect(list(['a'], [], { secondPersonPartyIds: ['a'] })).toEqual([])
    const duties = (loosened: string[]) => change('QualitySettings', { releaseFourEyes: null, fourEyesConditions: [], secondPersonPartyIds: ['a'], placerMayRelease: null }, { releaseFourEyes: null, fourEyesConditions: [], secondPersonPartyIds: [], placerMayRelease: null, loosened })
    expect(duties(['OVERRIDE_ALONE'])).toEqual(['whoReleases'])
    expect(duties(['PLACER_RELEASES', 'RELEASE_ALONE'])).toEqual(['whoReleases', 'whoLetsGo'])
    // The customers are not asked at all: taking one off changes nothing.
    expect(duties([])).toEqual([])
  })

  it('one more role sees the figures of one person', () => {
    const roles = (before: string[], after: string[]) => change('PeopleSettings', { minimumGroupSize: 5, figureRoleKeys: before }, { minimumGroupSize: 5, figureRoleKeys: after })
    expect(roles(['owner'], ['owner', 'planner'])).toEqual(['figureRoles'])
    expect(roles(['owner', 'planner'], ['owner'])).toEqual([])
    expect(ruleOfNews('figureRoles')).toBe('smallestGroup')
  })

  it('another card of the same row says nothing of it', () => {
    expect(change('QualitySettings', { defaultContainmentHours: 4 }, { defaultContainmentHours: 8 })).toEqual([])
    expect(change('Company', { discountLimitPct: 1 }, { discountLimitPct: 2 })).toEqual([])
  })
})

describe('which companies follow a rule for every company', () => {
  it('no row of its own, or a row that says nothing of this rule', () => {
    expect(followsGroup('countYes', 'InventorySettings', null)).toBe(true)
    expect(followsGroup('countYes', 'InventorySettings', { lowStockAlerts: false, counterNotApprover: null })).toBe(true)
    expect(followsGroup('countYes', 'InventorySettings', { counterNotApprover: true })).toBe(false)
    // One of two answers of a rule is its own: the other one still follows.
    expect(followsGroup('invoicePrice', 'PayablesSettings', { priceTolerancePct: '5', differenceToleranceAmount: null })).toBe(true)
    expect(followsGroup('invoicePrice', 'PayablesSettings', { priceTolerancePct: '5', differenceToleranceAmount: 100 })).toBe(false)
  })

  it('the quote rules hold whole in a company\'s own row, but for the return fee and the roles\' floors', () => {
    expect(followsGroup('quoteDiscount', 'SalesSettings', { discountLimitPct: null })).toBe(false)
    expect(followsGroup('returnFee', 'SalesSettings', { returnRestockingFeePct: null })).toBe(true)
    expect(followsGroup('returnFee', 'SalesSettings', { returnRestockingFeePct: '10' })).toBe(false)
    expect(followsGroup('quoteMarginRole', 'SalesSettings', { marginFloorByRole: null })).toBe(true)
    // The customers named for every company come on top of its own: always told.
    expect(followsGroup('whoReleases', 'QualitySettings', { releaseFourEyes: 'ALWAYS' })).toBe(true)
  })
})
