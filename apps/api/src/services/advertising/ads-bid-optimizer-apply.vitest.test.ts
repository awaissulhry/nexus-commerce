/**
 * Pre-F fix (NAF V9): applyBidOptimization must speak
 * bulkUpdateAdTargetBids' actual contract ({entries: [{adTargetId,
 * bidCents}]}, namespaced AdsActor) — the old call passed {updates}
 * under `as never` and crashed on entries.length before writing.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../db.js', () => ({ default: {} }))
vi.mock('./ads-mutation.service.js', () => ({
  bulkUpdateAdTargetBids: vi.fn(),
}))

import { bulkUpdateAdTargetBids } from './ads-mutation.service.js'
import { applyBidOptimization, currentDataDay } from './ads-bid-optimizer.service.js'

const bulk = vi.mocked(bulkUpdateAdTargetBids)

beforeEach(() => {
  vi.clearAllMocks()
  bulk.mockResolvedValue({ applied: 2, skipped: 0, failed: 0, outcomes: [], chunks: 1 } as never)
})

describe('applyBidOptimization', () => {
  it('maps changes into the bulk contract and namespaces the actor', async () => {
    const out = await applyBidOptimization({
      changes: [
        { targetId: 't1', proposedBidCents: 30 },
        { targetId: 't2', proposedBidCents: 45 },
      ],
    })
    // Review 2026-10-08 (B) — every entry carries the settled data day it was decided on (today's, without its own).
    const dataDay = currentDataDay()
    expect(bulk).toHaveBeenCalledWith({
      entries: [
        { adTargetId: 't1', bidCents: 30, evidence: { dataDay } },
        { adTargetId: 't2', bidCents: 45, evidence: { dataDay } },
      ],
      actor: 'automation:bid-optimizer',
      reason: 'AX.8 target-ACOS optimization',
      // SG.10 — the batch's change-set id. `null` here is the CORRECT value for a caller that
      // passes none: only the autopilot bid branch groups its writes into one reversible set,
      // and everyone else keeps a set per write. Asserted exactly rather than through
      // objectContaining, because pinning this call's whole shape is what this suite is for.
      changeSetId: null,
    })
    // SG.10 — the receipts this function used to discard. Empty here because the mocked bulk
    // outcome carries no rows; the autopilot path reads actionLogIds[0] as its undo handle.
    expect(out).toEqual({ applied: 2, dryRun: false, actionLogIds: [], outboundQueueIds: [] })
  })

  it('names each line that changed nothing, with its reason or none when the bid was that already', async () => {
    const line = (o: object) => ({ ok: true, outboundQueueId: null, bidHistoryIds: [], actionLogId: null, error: null, ...o })
    bulk.mockResolvedValue({ applied: 2, skipped: 1, failed: 1, chunks: 1, outcomes: [line({ outboundQueueId: 'q1' }), line({ error: 'no_changes' }), line({ ok: false, error: 'writes are off' }), line({ keptForAfterStop: true })] } as never)
    const out = await applyBidOptimization({ changes: ['t1', 't2', 't3', 't4'].map((targetId) => ({ targetId, proposedBidCents: 30 })) })
    expect(out).toMatchObject({ applied: 2, notSent: 1, stayed: [{ targetId: 't2', why: null }, { targetId: 't3', why: 'writes are off' }] })
  })

  it('W1-5 — a proposal\'s sources ride on its entry as evidence (which level supplied each number)', async () => {
    const sources = { targetAcosPct: { level: 'campaign', value: 25 }, maxBidCents: { level: 'market', value: 90, label: 'Test market (IT)', version: 2 } }
    await applyBidOptimization({ changes: [{ targetId: 't1', proposedBidCents: 30, sources }, { targetId: 't2', proposedBidCents: 45 }] })
    const dataDay = currentDataDay()
    expect(bulk.mock.calls[0]![0]!.entries).toEqual([{ adTargetId: 't1', bidCents: 30, evidence: { sources, dataDay } }, { adTargetId: 't2', bidCents: 45, evidence: { dataDay } }])
  })

  it("review 2026-10-08 (B) — a proposal's own data day rides on its entry; one without it gets today's", async () => {
    await applyBidOptimization({ changes: [{ targetId: 't1', proposedBidCents: 30, dataDay: '2026-09-30' }, { targetId: 't2', proposedBidCents: 45 }] })
    expect(bulk.mock.calls[0]![0]!.entries.map((e) => e.evidence)).toEqual([{ dataDay: '2026-09-30' }, { dataDay: currentDataDay() }])
  })

  it('passes a user: actor through untouched', async () => {
    await applyBidOptimization({
      changes: [{ targetId: 't1', proposedBidCents: 30 }],
      actor: 'user:u42',
    })
    expect(bulk.mock.calls[0]![0]!.actor).toBe('user:u42')
  })

  /**
   * R2 (MCP full control, part 06 gap 11) — callers that already pass a namespaced engine or rule actor were
   * prefixed AGAIN: auto-bid wrote `automation:automation:auto-bid`, `bid_to_target_acos` wrote
   * `automation:automation:<ruleId>` and an autopilot plan `automation:automation:autopilot-<planId>`. So the
   * Control Room's auto-bid evidence (it looks for `automation:auto-bid`), a rule's daily write cap and its
   * "wrote" column (they count `automation:<ruleId>`) and the change feed's rule attribution never saw them.
   */
  it('never prefixes an automation: actor twice (auto-bid, a rule, an autopilot plan)', async () => {
    for (const actor of ['automation:auto-bid', 'automation:cmehif9xk0001s6mvabcd1234', 'automation:autopilot-plan1']) {
      bulk.mockClear()
      await applyBidOptimization({ changes: [{ targetId: 't1', proposedBidCents: 30 }], actor })
      expect(bulk.mock.calls[0]![0]!.actor).toBe(actor)
    }
  })

  it('namespaces a bare engine name once', async () => {
    await applyBidOptimization({ changes: [{ targetId: 't1', proposedBidCents: 30 }], actor: 'autopilot' })
    expect(bulk.mock.calls[0]![0]!.actor).toBe('automation:autopilot')
  })

  it('dry-run writes nothing', async () => {
    const out = await applyBidOptimization({
      changes: [{ targetId: 't1', proposedBidCents: 30 }],
      dryRun: true,
    })
    // the dry-run path returns BEFORE the bulk call, so it carries no receipts at all
    expect(out).toEqual({ applied: 0, dryRun: true })
    expect(bulk).not.toHaveBeenCalled()
  })

  it('honest writes — askGate rides to the bulk write; what it refused is counted not sent, each reason once', async () => {
    const refused = (error: string) => ({ ok: false, outboundQueueId: null, bidHistoryIds: [], actionLogId: null, error })
    bulk.mockResolvedValue({
      applied: 1, skipped: 0, failed: 3, chunks: 1,
      outcomes: [
        { ok: true, outboundQueueId: 'q1', bidHistoryIds: [], actionLogId: 'a1', error: null },
        refused('Not sent to Amazon: campaign c1 is not on the live-write allowlist'),
        refused('Not sent to Amazon: campaign c1 is not on the live-write allowlist'),
        refused('entity_orphaned'),
      ],
    } as never)
    const out = await applyBidOptimization({ changes: [{ targetId: 't1', proposedBidCents: 30 }], actor: 'automation:auto-bid', askGate: true })
    expect(bulk.mock.calls[0]![0]!).toMatchObject({ askGate: true })
    expect(out).toMatchObject({ applied: 1, notSent: 3, notSentReasons: ['Not sent to Amazon: campaign c1 is not on the live-write allowlist', 'entity_orphaned'] })
    // Without it, the bulk write is asked as before (no askGate key at all).
    bulk.mockClear()
    await applyBidOptimization({ changes: [{ targetId: 't1', proposedBidCents: 30 }] })
    expect(bulk.mock.calls[0]![0]!).not.toHaveProperty('askGate')
  })

  it('reports the gate-verdict counts, not the request size', async () => {
    bulk.mockResolvedValue({ applied: 1, skipped: 1, failed: 0, outcomes: [], chunks: 1 } as never)
    const out = await applyBidOptimization({
      changes: [
        { targetId: 't1', proposedBidCents: 30 },
        { targetId: 't2', proposedBidCents: 45 },
      ],
    })
    expect(out.applied).toBe(1)
  })
})
