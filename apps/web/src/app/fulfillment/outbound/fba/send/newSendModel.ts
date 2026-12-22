/**
 * Outbound › FBA — "New draft" (easy send, slice 9): the SKUs picked become a send in one step. Pure and tested; the
 * picker and the requests are `NewSend.tsx`.
 *
 * Each SKU comes in with what Amazon needs of it (from-need, the "Send 36 units" press). A SKU Amazon needs none of, or
 * whose Amazon number is not read, was picked on purpose: it comes in at 0 units and the person types the number. A SKU
 * that cannot go at all stays out, and the window says why. From, To and the units are changed in the window.
 */
import type { FbaDraftFromNeedAnswer, FbaNeedLeftOutCode, FbaPlanView, FbaSendDraft, FbaSendLine } from '@nexus/shared/fba-send'

import { addedSkus, draftMarket, linesOfPlan, linesWithAdded, marketHeld } from '../fbaShipments'
import type { NeedRead } from './fromNeed'

export interface StartSendCalls {
  /** GET send-draft: the usual warehouse and market, and the picked SKUs' free units. */
  facts: (productIds: readonly string[]) => Promise<FbaSendDraft>
  /** POST drafts/from-need. */
  need: (ask: { productIds: readonly string[]; from: string; market: string }) => Promise<NeedRead>
  /** The ONE open draft of a From + To, made when there is none. */
  emptyDraft: (from: string, market: string) => Promise<{ ok: true; planId: string } | { ok: false; message: string }>
  plan: (planId: string) => Promise<Pick<FbaPlanView, 'lines'> | null>
  /** PATCH the draft's lines. */
  save: (planId: string, lines: FbaSendLine[]) => Promise<{ ok: boolean }>
}
export type Started = { ok: true; planId: string; skus: number; answer: FbaDraftFromNeedAnswer } | { ok: false; words: string }

/** Left out by the need only: a person may still send them by hand. */
const BY_HAND: ReadonlySet<FbaNeedLeftOutCode> = new Set<FbaNeedLeftOutCode>(['NO_NEED', 'NOT_READ', 'NO_CASE'])

export async function startSend(picked: readonly string[], calls: StartSendCalls): Promise<Started> {
  try {
    const facts = await calls.facts(picked)
    const market = draftMarket(facts, '')
    const held = marketHeld(facts, market)
    if (held) return { ok: false, words: held }
    if (!facts.from) return { ok: false, words: 'No active warehouse to send from' }
    const from = facts.from.code
    const read = await calls.need({ productIds: picked, from, market })
    const answer = read.answer
    if (!answer) return { ok: false, words: read.ok ? 'No draft was made.' : read.words }

    const byHand = new Set(answer.leftOut.filter((l) => BY_HAND.has(l.code)).map((l) => l.productId))
    const extra = addedSkus(facts.skus, picked, new Set(answer.lines.map((l) => l.productId))).filter((s) => byHand.has(s.productId))
    const added = new Set(extra.map((s) => s.productId))
    let planId = answer.planId
    if (extra.length === 0) {
      return planId
        ? { ok: true, planId, skus: answer.lines.length, answer }
        : { ok: false, words: [answer.message ?? 'No draft was made.', ...answer.leftOut.map((l) => l.words)].join(' ') }
    }
    if (!planId) {
      const made = await calls.emptyDraft(from, market)
      if (!made.ok) return { ok: false, words: made.message }
      planId = made.planId
    }
    const plan = await calls.plan(planId)
    const saved = plan ? (await calls.save(planId, linesWithAdded(linesOfPlan(plan), extra))).ok : false
    // The needed SKUs are in the draft already: it opens, and the window says which stay out.
    return saved
      ? { ok: true, planId, skus: answer.lines.length + extra.length, answer: { ...answer, planId, leftOut: answer.leftOut.filter((l) => !added.has(l.productId)) } }
      : { ok: true, planId, skus: answer.lines.length, answer: { ...answer, planId } }
  } catch (e) {
    return { ok: false, words: e instanceof Error ? e.message : String(e) }
  }
}
