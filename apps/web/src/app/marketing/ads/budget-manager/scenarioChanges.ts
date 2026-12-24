/**
 * What the Allocation Map sends when it commits: one change per staged value, for `POST /budget-manager/scenario/commit`.
 * Pure: `scenarioChanges.vitest.test.ts`.
 */
import type { StagedChange } from './AllocationCanvas'

export function buildChanges(scenario: Record<string, StagedChange>, plans: ReadonlyArray<{ marketplace: string; campaigns: ReadonlyArray<{ id: string }> }>): Array<Record<string, unknown>> {
  const changes: Array<Record<string, unknown>> = []
  for (const [id, s] of Object.entries(scenario)) {
    const et = s.entityType ?? 'campaign'
    if (et === 'campaign') {
      const mp = plans.find((p) => p.campaigns.some((c) => c.id === id))?.marketplace
      if (s.budgetCents != null) changes.push({ entityType: 'campaign', entityId: id, campaignId: id, kind: 'budget', budgetCents: s.budgetCents })
      // Only the side that was staged: `null` would clear the other one (a new lowest budget deleted the highest).
      if (s.minCents != null || s.maxCents != null) {
        changes.push({
          entityType: 'campaign', entityId: id, campaignId: id, marketplace: mp, kind: 'limit',
          ...(s.minCents != null ? { minCents: s.minCents } : {}), ...(s.maxCents != null ? { maxCents: s.maxCents } : {}),
        })
      }
      if (s.suppress === true) changes.push({ entityType: 'campaign', entityId: id, campaignId: id, kind: 'suppress' })
      if (s.suppress === false) changes.push({ entityType: 'campaign', entityId: id, campaignId: id, kind: 'restore' })
      if (s.biddingStrategy) changes.push({ entityType: 'campaign', entityId: id, campaignId: id, kind: 'biddingStrategy', biddingStrategy: s.biddingStrategy })
      if (s.targetAcos != null) changes.push({ entityType: 'campaign', entityId: id, campaignId: id, kind: 'targetAcos', targetAcos: s.targetAcos })
      if (s.placements) changes.push({ entityType: 'campaign', entityId: id, campaignId: id, kind: 'placement', placements: s.placements })
    } else {
      if (s.bidCents != null) changes.push({ entityType: et, entityId: id, kind: et === 'adgroup' ? 'adgroupBid' : 'targetBid', bidCents: s.bidCents })
      if (s.status) changes.push({ entityType: et, entityId: id, kind: et === 'adgroup' ? 'adgroupStatus' : 'targetStatus', status: s.status })
    }
  }
  return changes
}
