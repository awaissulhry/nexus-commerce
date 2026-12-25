/**
 * BID BRAIN BB-6 — a person's bid on a campaign the brain owns becomes an explicit hold (BidHold), so the brain leaves
 * it alone for the days a person's bid is his today, and the read tool and auto-undo can say who holds it until when.
 *
 *   who       a person's own edit, and a Claude request a person approved (`manual`, as the write gate reads it —
 *             never the free-text actor): PERSON, or CLAUDE when the write names its request (its change set)
 *   replaces  the target's earlier open PERSON / CLAUDE hold ends when a newer one starts
 *   handBack  a request that hands the bid back (evidence.handBack): the target's open holds end, none starts
 *   Manual    KAPI-B — a person's own switch of ONE keyword to Manual (POST /api/advertising/bids/:targetId/mode): a PERSON
 *             hold with no end (`until` null: "until handed back"), kept by his later bids on it (a new person's hold
 *             there keeps no end), until he switches it back to Auto
 *   Auto      KAPI-B — his switch back: the keyword's open PIN / PERSON / CLAUDE holds end and a hand-back mark is stored
 *             (a HANDBACK row, ended as it is written, so no open-hold read ever sees it); a person's bid of the last 60
 *             days from before the mark no longer holds the keyword (bid-grid.service.ts personBidTargetIds: the brain,
 *             auto-bid and the Bid page's owner read it)
 *
 * Only on a campaign the brain owns now (bid-brain/live.ts). recordBrainHold never fails the write that called it.
 */
import prisma from '../../../db.js'
import { logger } from '../../../utils/logger.js'
import { brainOwnedCampaignIds } from './live.js'
import { STRATEGY_HOLD_KIND } from './facts.js'

/** Days a person's bid holds — the same 60 as bid-grid.service.ts PERSON_BID_HOLD_DAYS (a test keeps them equal). */
export const BRAIN_HOLD_DAYS = 60

export type BrainHoldOutcome = 'held' | 'released' | null

/** Noted on the queued write: stopped in time, the hold it set goes and the ones it ended hold again (stop-writes.ts holdsBack). */
async function noteOnWrite(queueId: string | null | undefined, note: { made: string | null; ended: string[]; at: string }): Promise<void> {
  if (!queueId || (!note.made && !note.ended.length)) return
  await prisma.$executeRawUnsafe('UPDATE "OutboundSyncQueue" SET payload = payload || $2::jsonb WHERE id = $1', queueId, JSON.stringify({ brainHold: note }))
}

export async function recordBrainHold(args: {
  campaignId: string | null | undefined
  targetId: string
  actor: string
  /** The write gate's person mark (isPersonEdit): a person's own edit or a request a person approved. */
  manual: boolean
  changeSetId?: string | null
  handBack?: boolean
  reason?: string | null
  /** The queued write it belongs to (noteOnWrite). */
  queueId?: string | null
  now?: Date
}): Promise<BrainHoldOutcome> {
  if (!args.manual || !args.campaignId) return null
  try {
    const owned = await brainOwnedCampaignIds([args.campaignId])
    if (!owned.has(args.campaignId)) return null
    const now = args.now ?? new Date()
    // KAPI-B — a keyword the person switched to Manual (an open PERSON hold with no end) stays Manual through his later bids.
    const manual = args.handBack ? null : await prisma.bidHold.findFirst({
      where: { campaignId: args.campaignId, targetId: args.targetId, endedAt: null, kind: 'PERSON', until: null },
      select: { id: true },
    })
    const open = { campaignId: args.campaignId, targetId: args.targetId, endedAt: null, kind: { in: ['PERSON', 'CLAUDE'] } }
    const ended = args.queueId ? (await prisma.bidHold.findMany({ where: open, select: { id: true } })).map((h) => h.id) : []
    await prisma.bidHold.updateMany({ where: open, data: { endedAt: now, endedBy: args.actor } })
    if (args.handBack) { await noteOnWrite(args.queueId, { made: null, ended, at: now.toISOString() }); return 'released' }
    const made = await prisma.bidHold.create({
      select: { id: true },
      data: {
        campaignId: args.campaignId,
        targetId: args.targetId,
        kind: args.changeSetId ? 'CLAUDE' : 'PERSON',
        until: manual ? null : new Date(now.getTime() + BRAIN_HOLD_DAYS * 86_400_000),
        by: args.actor,
        reason: args.reason?.trim() ? args.reason.trim().slice(0, 500) : null,
      },
    })
    await noteOnWrite(args.queueId, { made: made?.id ?? null, ended, at: now.toISOString() })
    return 'held'
  } catch (err) {
    logger.warn('[bid-brain] could not record a person\'s hold — the 60-day person bid still holds it', { campaignId: args.campaignId, targetId: args.targetId, error: err instanceof Error ? err.message : String(err) })
    return null
  }
}

/**
 * ONE BRAIN AB-17 — the agent run key of the bidding-strategy lever's requests (brain/bidding-mode-run.ts): a switch the brain
 * asked for, which a person approves. The request runs as that person, but the switch is the brain's own (its switchback
 * test), never a person's own strategy.
 */
export const BRAIN_STRATEGY_AGENT_KEY = 'ads-brain-strategy'

/** AB-17 — the change set is a request the brain's bidding-strategy lever asked for (its approval's run). */
async function isBrainStrategyRequest(changeSetId: string | null | undefined): Promise<boolean> {
  if (!changeSetId) return false
  return !!(await prisma.agentApproval.findFirst({ where: { id: changeSetId, agentRun: { agentKey: BRAIN_STRATEGY_AGENT_KEY } }, select: { id: true } }))
}

/**
 * ONE BRAIN AB-2 — a person's own bidding strategy on a campaign the brain owns (his edit, or a Claude request he approved:
 * `manual`) becomes a STRATEGY hold for BRAIN_HOLD_DAYS, as his bid does (design §2.10): the stop recipe leaves the
 * strategy alone — no switch to down only — until it ends (stop-recipe.ts). A newer one replaces the open one. Only on a
 * campaign the brain owns now; it never fails the write that called it.
 * AB-17 — a switch the brain's bidding-strategy lever asked for (`changeSetId` its approval) is the brain's own, not a
 * person's strategy: no hold (else the stop recipe would leave an up-and-down campaign up and down through its stops).
 */
export async function recordStrategyHold(args: { campaignId: string; actor: string; manual: boolean; reason?: string | null; changeSetId?: string | null; /** The queued write it belongs to (noteOnWrite). */ queueId?: string | null; now?: Date }): Promise<BrainHoldOutcome> {
  if (!args.manual) return null
  try {
    const owned = await brainOwnedCampaignIds([args.campaignId])
    if (!owned.has(args.campaignId)) return null
    if (await isBrainStrategyRequest(args.changeSetId)) return null
    const now = args.now ?? new Date()
    const open = { campaignId: args.campaignId, targetId: null, kind: STRATEGY_HOLD_KIND, endedAt: null }
    const ended = args.queueId ? (await prisma.bidHold.findMany({ where: open, select: { id: true } })).map((h) => h.id) : []
    await prisma.bidHold.updateMany({ where: open, data: { endedAt: now, endedBy: args.actor } })
    const made = await prisma.bidHold.create({
      select: { id: true },
      data: {
        campaignId: args.campaignId, targetId: null, kind: STRATEGY_HOLD_KIND, until: new Date(now.getTime() + BRAIN_HOLD_DAYS * 86_400_000), by: args.actor,
        reason: args.reason?.trim() ? args.reason.trim().slice(0, 500) : 'a person\'s own bidding strategy',
      },
    })
    await noteOnWrite(args.queueId, { made: made?.id ?? null, ended, at: now.toISOString() })
    return 'held'
  } catch (err) {
    logger.warn('[bid-brain] could not record a person\'s bidding-strategy hold', { campaignId: args.campaignId, error: err instanceof Error ? err.message : String(err) })
    return null
  }
}

// ── KAPI-B — one keyword's Auto / Manual (POST /api/advertising/bids/:targetId/mode) ──────────────────────────────────

/** The hold kinds a person (or his approved Claude request) holds a bid with: what Auto ends (auto-undo's own pin stays). */
export const PERSON_HOLD_KINDS = ['PIN', 'PERSON', 'CLAUDE'] as const
/** KAPI-B — the mark a switch back to Auto leaves (a BidHold row ended as it is written: never an open hold). */
export const HANDBACK_KIND = 'HANDBACK'

/**
 * KAPI-B — Manual: a PERSON hold with no end on one keyword of a campaign the brain owns (the caller checked). An open
 * no-end PERSON hold already there: nothing changes (`already`). Any other open PERSON / CLAUDE hold of the keyword (a
 * 60-day one) ends: the no-end hold replaces it. Returns the hold and the holds it ended, for the Undo.
 */
export async function holdKeywordManual(args: { campaignId: string; targetId: string; actor: string; reason?: string | null; now?: Date }): Promise<{ holdId: string; already: boolean; ended: string[] }> {
  const now = args.now ?? new Date()
  const open = await prisma.bidHold.findFirst({ where: { campaignId: args.campaignId, targetId: args.targetId, endedAt: null, kind: 'PERSON', until: null }, select: { id: true } })
  if (open) return { holdId: open.id, already: true, ended: [] }
  const replaced = await prisma.bidHold.findMany({ where: { campaignId: args.campaignId, targetId: args.targetId, endedAt: null, kind: { in: ['PERSON', 'CLAUDE'] } }, select: { id: true } })
  if (replaced.length) await prisma.bidHold.updateMany({ where: { id: { in: replaced.map((h) => h.id) } }, data: { endedAt: now, endedBy: args.actor } })
  const hold = await prisma.bidHold.create({
    data: { campaignId: args.campaignId, targetId: args.targetId, kind: 'PERSON', until: null, by: args.actor, reason: args.reason?.trim() ? args.reason.trim().slice(0, 500) : 'Manual: the person bids this keyword himself', createdAt: now },
    select: { id: true },
  })
  return { holdId: hold.id, already: false, ended: replaced.map((h) => h.id) }
}

/**
 * KAPI-B — Auto: the keyword's open PIN / PERSON / CLAUDE holds end, and a hand-back mark is stored (HANDBACK, ended as it
 * is written) so a person's bid of the last 60 days from before it no longer holds the keyword (personBidTargetIds).
 * Returns the holds it ended (the Undo opens them again) and the mark.
 */
export async function handBackKeyword(args: { campaignId: string; targetId: string; actor: string; now?: Date }): Promise<{ ended: Array<{ id: string; kind: string; until: string | null }>; markId: string }> {
  const now = args.now ?? new Date()
  const open = await prisma.bidHold.findMany({
    where: { campaignId: args.campaignId, targetId: args.targetId, endedAt: null, kind: { in: [...PERSON_HOLD_KINDS] } },
    select: { id: true, kind: true, until: true },
  })
  if (open.length) await prisma.bidHold.updateMany({ where: { id: { in: open.map((h) => h.id) } }, data: { endedAt: now, endedBy: args.actor } })
  const mark = await prisma.bidHold.create({
    data: { campaignId: args.campaignId, targetId: args.targetId, kind: HANDBACK_KIND, until: now, by: args.actor, reason: 'Auto: handed back to the bid brain', endedAt: now, endedBy: args.actor, createdAt: now },
    select: { id: true },
  })
  return { ended: open.map((h) => ({ id: h.id, kind: h.kind, until: h.until ? h.until.toISOString() : null })), markId: mark.id }
}
