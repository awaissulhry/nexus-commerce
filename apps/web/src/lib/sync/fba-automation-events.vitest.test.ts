import { describe, expect, it } from 'vitest'

import { fbaAutomationInvalidations } from './use-listing-events'

/** Outbound visual pass B5d: the FBA automation's two events reach the FBA home as one narrow invalidation. */
describe('fba.automation_run / fba.proposal_changed → fba.automation_changed', () => {
  it('a run: one invalidation, id = the run', () => {
    expect(fbaAutomationInvalidations({ type: 'fba.automation_run', runId: 'r1', ruleId: 'u1', status: 'DONE' })).toEqual([
      { type: 'fba.automation_changed', id: 'r1', meta: { source: 'sse', subtype: 'fba-run', ruleId: 'u1', status: 'DONE', planId: null } },
    ])
  })

  it('a proposal approved into a draft: the proposal, and the draft plan for the board', () => {
    const out = fbaAutomationInvalidations({ type: 'fba.proposal_changed', proposalId: 'p1', ruleId: 'u1', status: 'APPROVED', planId: 'plan1', productIds: ['a'] })
    expect(out[0]).toMatchObject({ type: 'fba.automation_changed', id: 'p1', meta: { subtype: 'fba-proposal', status: 'APPROVED', planId: 'plan1' } })
    expect(out[1]).toMatchObject({ type: 'inventory.stock_changed', id: 'a', meta: { subtype: 'fba-plan', planId: 'plan1' } })
  })

  it('no id → nothing', () => {
    expect(fbaAutomationInvalidations({ type: 'fba.proposal_changed', proposalId: '' })).toEqual([])
  })
})
