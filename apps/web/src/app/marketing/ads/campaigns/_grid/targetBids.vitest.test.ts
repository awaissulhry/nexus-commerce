/**
 * Editing correctness (group 3) — the ad group's Targets tab saves its bids in ONE request (bulk-bid, the Bid page's
 * route), not one PATCH per row fired all at once; a status stays its own write. Made-up ids.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { BID_NOT_A_NUMBER, eachOfSent, mergeEach, normalOf, splitTargetEdits } from './targetBids'

const tab = readFileSync(join(__dirname, '..', '[id]', 'ad-groups', '[agId]', 'tabs', 'TargetsTab.tsx'), 'utf8')

describe('the bid a grid shows and edits', () => {
  it('is the normal bid; while a stop holds the row low, the bid at Amazon is said beside it', () => {
    expect(normalOf(35, {})).toEqual({ cents: 35, lowNowCents: null })
    expect(normalOf(2, { suppressedFromBidCents: 35 })).toEqual({ cents: 35, lowNowCents: 2 })
    // The stop came in an hour with a +20 % bid (42): the bid that comes back is the one before that hour.
    expect(normalOf(2, { suppressedFromBidCents: 42, baseBidFromCents: 35 })).toEqual({ cents: 35, lowNowCents: 2 })
    // On its way back, or a person's own 2 cents: the bid is the bid.
    expect(normalOf(35, { suppressedFromBidCents: 35 })).toEqual({ cents: 35, lowNowCents: null })
    expect(normalOf(2, { suppressedFromBidCents: null })).toEqual({ cents: 2, lowNowCents: null })
  })
  it('the Targets tab and the Ad Groups tab both read it, in the cell and in the edit box', () => {
    const groups = readFileSync(join(__dirname, '..', '[id]', 'tabs', 'AdGroupsTab.tsx'), 'utf8')
    for (const [src, field] of [[tab, 'bidCents'], [groups, 'defaultBidCents']] as const) {
      expect(src).toContain(`<BidCell bidCents={r.${field}} row={r} />`)
      expect(src).toContain(`initial: (r) => (normalOf(r.${field}, r).cents / 100).toFixed(2)`)
    }
  })
})

describe('an Edit Targets save', () => {
  it('puts every bid in one list (cents), and each status apart', () => {
    const plan = splitTargetEdits([
      { id: 't-a', values: { bid: '0.45' } },
      { id: 't-b', values: { bid: '1,20', status: 'PAUSED' } },
      { id: 't-c', values: { status: 'ENABLED' } },
    ])
    expect(plan.bids).toEqual([{ id: 't-a', bidCents: 45 }, { id: 't-b', bidCents: 120 }])
    expect(plan.statuses).toEqual([{ id: 't-b', status: 'PAUSED' }, { id: 't-c', status: 'ENABLED' }])
    expect(plan.invalid).toEqual([])
  })
  it('a bid box with no bid sends nothing of that row, and says why', () => {
    const plan = splitTargetEdits([{ id: 't-a', values: { bid: 'abc', status: 'PAUSED' } }, { id: 't-b', values: { bid: '0' } }])
    expect(plan.bids).toEqual([])
    expect(plan.statuses).toEqual([])
    expect(plan.invalid).toEqual([{ id: 't-a', reason: BID_NOT_A_NUMBER }, { id: 't-b', reason: BID_NOT_A_NUMBER }])
  })
})

describe('the answers, row by row', () => {
  it('the bulk-bid answer: sent, saved, refused with the server\'s words', () => {
    expect(eachOfSent([
      { targetId: 't-a', ok: true, words: 'Sent', actionLogId: 'l1', queued: true },
      { targetId: 't-b', ok: true, words: 'Saved', actionLogId: 'l2', queued: false },
      { targetId: 't-c', ok: false, words: 'Nexus refuses bids under 5 cents.', actionLogId: null },
    ])).toEqual({ done: ['t-a', 't-b'], queued: 1, failed: [{ id: 't-c', reason: 'Nexus refuses bids under 5 cents.' }] })
  })
  it('a row changed only when each of its writes did; its first refusal says why', () => {
    const bids = { done: ['t-a', 't-b'], queued: 2, failed: [] }
    const statuses = { done: ['t-a'], queued: 1, failed: [{ id: 't-b', reason: 'Refused.' }] }
    const invalid = { done: [], queued: 0, failed: [{ id: 't-c', reason: BID_NOT_A_NUMBER }] }
    expect(mergeEach(invalid, bids, statuses)).toEqual({
      done: ['t-a'], queued: 1, failed: [{ id: 't-c', reason: BID_NOT_A_NUMBER }, { id: 't-b', reason: 'Refused.' }],
    })
  })
})

describe('the Targets tab sends its bids through bulk-bid', () => {
  it('Edit Targets: the bids in one bulkBid, each status its own write', () => {
    expect(tab).toContain("const bids = await bulkBid(plan.bids, 'Edit Targets inline')")
    expect(tab).not.toMatch(/body\.bidCents = /)
  })
  it('Adjust Bid: one bulkBid for the selection, never a PATCH per row', () => {
    expect(tab).toContain("bulkBid(ids.map((id) => ({ id, bidCents })), 'Bulk adjust bid')")
    expect(tab).not.toMatch(/patchEach\(adjustBid\.ids, \{ bidCents/)
  })
})
