/**
 * What the Allocation Map sends. A new lowest budget sent `maxCents: null` beside it, which clears the highest one the
 * campaign has: only the side that was staged may be in the change.
 */
import { describe, expect, it } from 'vitest'
import { buildChanges } from './scenarioChanges'

const PLANS = [{ marketplace: 'IT', campaigns: [{ id: 'c1' }] }]
const limit = (staged: Parameters<typeof buildChanges>[0][string]) => buildChanges({ c1: staged }, PLANS).find((c) => c.kind === 'limit')

describe('a staged budget limit', () => {
  it('a lowest budget alone leaves the highest out of the change', () => {
    const change = limit({ entityType: 'campaign', minCents: 600 })
    expect(change).toEqual({ entityType: 'campaign', entityId: 'c1', campaignId: 'c1', marketplace: 'IT', kind: 'limit', minCents: 600 })
    expect(JSON.stringify(change)).not.toContain('maxCents')
  })
  it('a highest budget alone leaves the lowest out', () => {
    expect(limit({ entityType: 'campaign', maxCents: 9_000 })).toEqual({ entityType: 'campaign', entityId: 'c1', campaignId: 'c1', marketplace: 'IT', kind: 'limit', maxCents: 9_000 })
  })
  it('a pinned budget sends both, and no limit is sent when none was staged', () => {
    expect(limit({ entityType: 'campaign', budgetCents: 1_000, minCents: 1_000, maxCents: 1_000 })).toMatchObject({ minCents: 1_000, maxCents: 1_000 })
    expect(limit({ entityType: 'campaign', budgetCents: 1_000 })).toBeUndefined()
  })
})
