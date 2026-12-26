/**
 * One question gets one answer. A yes read "it waits", wrote the bid, and marked the question after that: two people within a tenth
 * of a second both read "it waits", and the bid was raised twice. So a yes takes the card FIRST, and only one can:
 *
 *   take      `pending` → `applied` in one statement, with a token of its own. Nothing is written yet. Who comes second hears it.
 *   write     the bid, the budget or the places are saved in one transaction with "this card is still mine" (`stillMine`, called by
 *             ads-mutation.service.ts for every line it queues), and the card notes the line there. So a card never says "yes" with
 *             nothing behind it because the process ended in between, and a yes whose card was given back writes nothing any more.
 *             A place that goes to Amazon at once (Claude, a team rule: no 20 seconds) has no line. It asks "still mine" before it is sent
 *             (`stillInHand`), and its new percent and the note on the card are saved together (`noteWritten`).
 *   done      the answer replaces the token (the caller, through markAnswered).
 *   give back it was refused, or it fell: the question waits again as it was.
 *   left      the process ended between `take` and `done`: the minute sweep gives the card back, or, when a line of it stands, says
 *             that it was answered (`settleLeftCards`). Nothing else holds the card, so no lock and no second connection is needed.
 *
 * A yes on eBay is taken the same way (marketing/ebay-ads-automation.service.ts decideProposals).
 * The proposals of AI goals (AutopilotDecision) have no field for a note of their own: the token stands in `executionId`, which is
 * empty until the answer is known, and the line in `outboundQueueId`.
 */
import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'
import { Prisma } from '@nexus/database'
import prisma from '../../db.js'
import { logger } from '../../utils/logger.js'
import type { Tx } from './ads-mutation.service.js'

export interface CardInHand { of: 'suggestion' | 'decision'; id: string; token: string; /** What stood on the card before it was taken. */ before: Prisma.InputJsonValue | null }
const hand = new AsyncLocalStorage<CardInHand>()
/** Every line queued in `work` belongs to this card, and is saved only while the card is ours. */
export const withCard = <T>(card: CardInHand, work: () => Promise<T>): Promise<T> => hand.run(card, work)

export const CARD_GONE = 'Nothing was changed: this question went back to the list before the change was saved. Look at it again.'
export class CardGone extends Error { constructor() { super(CARD_GONE) } }
const DECISION = 'taken:'
const mine = (card: Pick<CardInHand, 'id' | 'token'>) => ({ id: card.id, status: 'applied', appliedResult: { path: ['taken', 'id'], equals: card.token } })

/** Null: somebody else answered it, or it is gone. `by`: who says yes, when that is known. */
export async function takeSuggestion(id: string, decidedBy: string, before: unknown, by?: string | null): Promise<CardInHand | null> {
  const token = randomUUID(), had = (before ?? null) as Prisma.InputJsonValue | null
  const { count } = await prisma.adsRuleSuggestion.updateMany({
    where: { id, status: 'pending' },
    data: { status: 'applied', decidedAt: new Date(), decidedBy, appliedResult: { taken: { id: token, ...(by ? { by } : {}), before: had } } as Prisma.InputJsonValue },
  })
  return count ? { of: 'suggestion', id, token, before: had } : null
}
export async function takeDecision(id: string): Promise<CardInHand | null> {
  const token = `${DECISION}${Date.now()}:${randomUUID()}`
  const { count } = await prisma.autopilotDecision.updateMany({ where: { id, status: 'PROPOSED' }, data: { status: 'APPLIED', executionId: token, outboundQueueId: null } })
  return count ? { of: 'decision', id, token, before: null } : null
}

/** In the transaction of a line: the card is still ours, and notes the line. Throws CardGone, and nothing of the transaction is saved. */
export async function stillMine(tx: Tx, outboundQueueId: string): Promise<void> {
  if (!(await noteWritten(tx, outboundQueueId))) throw new CardGone()
}
/** The note alone: for a change that Amazon has already, so it is saved whoever holds the card. False: the card is not ours any more. */
export async function noteWritten(tx: Tx, outboundQueueId: string): Promise<boolean> {
  const card = hand.getStore()
  if (!card) return true
  const n = card.of === 'decision'
    ? (await tx.autopilotDecision.updateMany({ where: { id: card.id, status: 'APPLIED', executionId: card.token }, data: { outboundQueueId } })).count
    : await tx.$executeRawUnsafe(`UPDATE "AdsRuleSuggestion" SET "appliedResult" = jsonb_set("appliedResult", '{queued}', COALESCE("appliedResult"->'queued', '[]'::jsonb) || jsonb_build_array(jsonb_build_object('outboundQueueId', $3::text)))
      WHERE id = $1 AND status = 'applied' AND "appliedResult"->'taken'->>'id' = $2`, card.id, card.token, outboundQueueId)
  return n > 0
}
/** Before something is sent at once: is the card of this yes still ours? True as well when there is no card. */
export async function stillInHand(): Promise<boolean> {
  const card = hand.getStore()
  if (!card) return true
  return (card.of === 'decision' ? await prisma.autopilotDecision.count({ where: { id: card.id, status: 'APPLIED', executionId: card.token } }) : await prisma.adsRuleSuggestion.count({ where: mine(card) })) > 0
}

/** The same for a proposal of the Keyword Tracker (kt7-apply.service.ts): PROPOSED → APPLIED with a token, or null when somebody was first. */
export async function takeProposal(id: string): Promise<string | null> {
  const token = `${DECISION}${Date.now()}:${randomUUID()}`
  return (await prisma.keywordBidProposal.updateMany({ where: { id, status: 'PROPOSED' }, data: { status: 'APPLIED', executionId: token } })).count ? token : null
}
/** It waits again, when it is still only taken: an answer has written its own mark over the token. */
export const giveProposalBack = (id: string, token: string): Promise<unknown> => prisma.keywordBidProposal.updateMany({ where: { id, status: 'APPLIED', executionId: token }, data: { status: 'PROPOSED', executionId: null, decidedAt: null, decidedBy: null } })

/** The yes did nothing: the question waits again, with what stood on it before. Nothing when it is not ours any more (a stop, the sweep). */
export async function giveBack(card: CardInHand): Promise<void> {
  if (card.of === 'decision') { await prisma.autopilotDecision.updateMany({ where: { id: card.id, status: 'APPLIED', executionId: card.token }, data: { status: 'PROPOSED', executionId: null, outboundQueueId: null } }); return }
  await prisma.adsRuleSuggestion.updateMany({ where: mine(card), data: { status: 'pending', decidedAt: null, decidedBy: null, appliedResult: card.before ?? Prisma.DbNull } })
}
/** The filter of the answer: only while the card is ours. */
export const whileMine = mine

/** Has a line of this yes been saved? Then it was answered, whatever fell after that. */
export async function wroteSomething(card: CardInHand): Promise<boolean> {
  if (card.of === 'decision') return (await prisma.autopilotDecision.count({ where: { id: card.id, status: 'APPLIED', executionId: card.token, outboundQueueId: { not: null } } })) > 0
  const row = await prisma.adsRuleSuggestion.findFirst({ where: mine(card), select: { appliedResult: true } })
  return !!(row?.appliedResult as { queued?: unknown[] } | null)?.queued?.length
}

/** A process that is alive writes long before that; a slow one finds its card gone. */
const LEFT_AFTER_MS = 3 * 60_000
const LEFT = 'Nexus was restarted in the middle of your yes. Look at the value first: when it is the old one, nothing was changed, and you can say yes again.'

/** Cards whose yes never came to its end: the process ended. Looked at every minute (workers/ads-sync.worker.ts), after the presses that were left. */
export async function settleLeftCards(now: Date = new Date()): Promise<{ back: number; done: number }> {
  const old = new Date(now.getTime() - LEFT_AFTER_MS), out = { back: 0, done: 0 }
  const cards = await prisma.adsRuleSuggestion.findMany({ where: { status: 'applied', decidedAt: { lt: old }, appliedResult: { path: ['taken', 'id'], not: Prisma.AnyNull } }, select: { id: true, appliedResult: true }, take: 200 })
  for (const c of cards) {
    const r = c.appliedResult as { taken: { id: string }; queued?: Prisma.InputJsonValue[] }
    const { count } = await prisma.adsRuleSuggestion.updateMany({
      // Exactly as it was read: a line that is saved in this very moment makes it another one, and then it was answered.
      where: { id: c.id, status: 'applied', appliedResult: { equals: c.appliedResult as Prisma.InputJsonValue } }, data: r.queued?.length ? { appliedResult: { ok: true, queued: r.queued, note: 'Nexus was restarted right after this was saved.' } } : { status: 'pending', decidedAt: null, decidedBy: null, appliedResult: { ok: false, error: LEFT } },
    })
    out[r.queued?.length ? 'done' : 'back'] += count
  }
  const proposals = await prisma.autopilotDecision.findMany({ where: { status: 'APPLIED', executionId: { startsWith: DECISION } }, select: { id: true, executionId: true, outboundQueueId: true }, take: 200 })
  for (const p of proposals) {
    if (Number(p.executionId!.split(':')[1]) >= old.getTime()) continue
    const { count } = await prisma.autopilotDecision.updateMany({ where: { id: p.id, executionId: p.executionId, outboundQueueId: p.outboundQueueId }, data: p.outboundQueueId ? { executionId: null } : { status: 'PROPOSED', executionId: null } })
    out[p.outboundQueueId ? 'done' : 'back'] += count
  }
  // A proposal of the Keyword Tracker sets a fixed bid: asked again, it sets the same one.
  const kept = await prisma.keywordBidProposal.findMany({ where: { status: 'APPLIED', executionId: { startsWith: DECISION } }, select: { id: true, executionId: true }, take: 200 })
  for (const k of kept) if (Number(k.executionId!.split(':')[1]) < old.getTime()) out.back += ((await giveProposalBack(k.id, k.executionId!)) as { count: number }).count
  // eBay is asked at once and keeps no line here: nobody knows whether it was done, so the question waits again and says to look first.
  const ebay = await prisma.ebayAdsProposal.updateMany({ where: { status: 'APPLIED', decidedAt: { lt: old }, appliedResult: { path: ['taken', 'id'], not: Prisma.AnyNull } }, data: { status: 'PENDING', decidedBy: null, decidedAt: null, appliedResult: { error: LEFT } } })
  out.back += ebay.count
  if (out.back || out.done) logger.warn('[yes-taken] questions whose yes never came to its end', out)
  return out
}
