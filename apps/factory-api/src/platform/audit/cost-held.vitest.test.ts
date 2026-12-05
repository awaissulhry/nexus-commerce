import { describe, expect, it } from 'vitest'
import type { Actor, Permission } from '@nexus/factory-domain/core/permissions'
import { COST_HELD_RECORDS, seesCostChanges } from './cost-held'

/** owr-s5-f5 (PRODUCTS row 11): the ONE rule of who reads cost and rate changes — the cost grain. Every name is made up. */
const office = (permissions: readonly string[]): Actor => ({ audience: 'office', tenantId: '00000000-0000-4000-8000-000000000001', grants: [{ permissions: [...permissions] as Permission[], companies: 'all', sites: 'all', parties: 'all' }] })

describe('seesCostChanges', () => {
  it('the cost grain sees them; costing.view alone, another grain or no grant does not', () => {
    expect(seesCostChanges(office(['costing.view', 'money.cost']))).toBe(true)
    expect(seesCostChanges(office(['money.cost']))).toBe(true)
    expect(seesCostChanges(office(['costing.view']))).toBe(false)
    expect(seesCostChanges(office(['costing.view', 'money.price', 'money.margin']))).toBe(false)
    expect(seesCostChanges({ audience: 'office', tenantId: '00000000-0000-4000-8000-000000000001', grants: [] })).toBe(false)
  })

  it('names the cost and rate records the cost log reads, never a material as a whole (its history is not all cost)', () => {
    for (const recordType of ['StyleOtherCost', 'LabourRate', 'CostingSettings', 'CostSheet']) expect(COST_HELD_RECORDS, recordType).toContain(recordType)
    expect(COST_HELD_RECORDS).not.toContain('Item')
  })
})
