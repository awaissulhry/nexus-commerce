/** The units to send of a SKU whose FBA rule has its own numbers: the status and the run say the same n (audit, 15 Dec). */
import { describe, expect, it } from 'vitest'
import { FBA_SEND_DEFAULTS, fbaRuleSettings, fbaSendQty } from '@nexus/shared/fba-send-qty'
import type { FbaSendQtyRow } from '../replenishment/fba-send-qty.service.js'
import { inputOf, sendUnderRule, type ScopeRule } from './rule-shape.js'

const row = {
  productId: 'p1', sku: 'GALE-M', fbaAvailable: 0, amazonInTransit: 0, fbaInTransitStale: false, markedShipped: 0, inOpenPlans: 0, inDrafts: 0,
  speed: 1, ownChannelsPerDay: 0, fromAvailable: 500, inOpenDraftsFromHere: 0, fromFreeSealed: [], flags: [], basis: null,
} as unknown as FbaSendQtyRow
const rule = (o: Partial<ScopeRule> & { overrides: unknown }) => ({
  id: 'r1', name: 'Rule', level: 'PROPOSE', scope: 'BUSINESS', market: 'IT', brands: [], productTypes: [], productIds: [], createdAt: new Date('2026-01-01'), ...o,
})
const facts = { id: 'p1', brand: 'XAVIA', productType: 'JACKET', parentId: null }
const more = { targetCoverDays: FBA_SEND_DEFAULTS.targetCoverDays + 20 }

describe('sendUnderRule', () => {
  it('a rule with its own numbers: the run\'s own maths, not the business\'s', () => {
    const got = sendUnderRule(row, FBA_SEND_DEFAULTS, [rule({ overrides: more })], facts)
    expect(got?.ours?.units).toBe(fbaSendQty(inputOf(row, fbaRuleSettings(FBA_SEND_DEFAULTS, more))).ours?.units)
    expect(got!.ours!.units).toBe(fbaSendQty(inputOf(row, FBA_SEND_DEFAULTS)).ours!.units + 20)
  })
  it('no own numbers, no rule, or an unknown product: null, the reader\'s answer stands', () => {
    expect(sendUnderRule(row, FBA_SEND_DEFAULTS, [rule({ overrides: null })], facts)).toBeNull()
    expect(sendUnderRule(row, FBA_SEND_DEFAULTS, [], facts)).toBeNull()
    expect(sendUnderRule(row, FBA_SEND_DEFAULTS, [rule({ overrides: more })], undefined)).toBeNull()
  })
  it('the narrower rule owns the SKU: a business rule\'s numbers do not reach it', () => {
    const rules = [rule({ overrides: more }), rule({ id: 'r2', scope: 'BRAND', brands: ['Xavia'], overrides: null })]
    expect(sendUnderRule(row, FBA_SEND_DEFAULTS, rules, facts)).toBeNull()
  })
})
