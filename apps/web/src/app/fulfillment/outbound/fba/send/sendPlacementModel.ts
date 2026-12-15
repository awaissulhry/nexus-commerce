/**
 * Outbound › FBA — the send window's step 4, Placement (FBA v3 FW-31, board F53FbaSendPlacement). Pure and tested.
 *
 * The option cards, their cost bars on one scale and the countdown to Amazon's expiry are F09's (fbaPlanNowModel), kept
 * as they are; F53 adds the fee pill per card ("No fee" / "Fee €38.40 → a person decides"), the note under the cards, the
 * rail's "options in since 10:42", the footer's "Ask Amazon again" and what Auto within limits did with the pick.
 *
 * Picking is final at Amazon (it cannot be undone): the window asks once, and nothing here ever picks by itself.
 */
import type { FbaPlanDecision, FbaPlanView } from '@nexus/shared/fba-send'

import { moneyWords } from '../../../_lib/money'
import { optionCards } from '../fbaPlanNowModel'
import { checkLabel, checkValue } from '../views/today/todayModel'
import { optionName, timeOrDay } from './sendFrameModel'

const TIME_ZONE = 'Europe/Rome'

export const PLACEMENT_COPY = {
  askAgain: 'Ask Amazon again',
} as const

/**
 * Why the footer's "Ask Amazon again" waits, or null when it may be pressed (POST …/retry). While the options still stand
 * the window asks once (`askAgainAsk`): they are replaced.
 */
export function askAgainHeld(plan: Pick<FbaPlanView, 'status' | 'can'>): string | null {
  return plan.status === 'WAITING_FOR_CHOICE' && (plan.can.askAgain || plan.can.newOptions) ? null : 'There are no placement options to ask again for'
}

/** The confirm of "Ask Amazon again" while options stand; null = they ended, so nothing is lost and nothing is asked. */
export function askAgainAsk(plan: Pick<FbaPlanView, 'can' | 'options'>, when: (iso: string) => string): { title: string; subtitle: string; aside: string } | null {
  if (plan.can.newOptions) return null
  const n = plan.options?.placements.length ?? 0
  const ends = plan.options?.expiresAt ?? null
  return {
    title: 'Ask Amazon for new options?',
    subtitle: `The ${n === 1 ? 'option' : `${n} options`} you see now ${n === 1 ? 'goes' : 'go'} away${ends ? ` (they stand until ${when(ends)})` : ''}.`,
    aside: 'Amazon works out new ones in a few minutes. Its fees and carrier prices may be higher or lower. Nothing is confirmed and no money is spent.',
  }
}

/**
 * Auto within limits picked the placement (board F53, third state): the plan was confirmed by Auto (`confirmedBy`
 * 'auto:<decision>', written only after a PASS over every limit, fee €0) and Amazon is confirming it now.
 * "Option A picked by Nexus at 02:12 · €231.40, no fee". null for a person's pick or any other step.
 */
export function autoPicked(plan: Pick<FbaPlanView, 'status' | 'confirmedBy' | 'confirmedAt' | 'options' | 'choice' | 'costs'>, opts: { now: number; timeZone?: string }): { title: string; text: string } | null {
  if (plan.status !== 'CONFIRMING' || !plan.confirmedBy?.startsWith('auto:') || !plan.confirmedAt) return null
  const at = timeOrDay(plan.confirmedAt, opts.now, opts.timeZone)
  const c = plan.costs
  const cur = c?.currency ?? 'EUR'
  const fee = c && c.placementFees != null ? c.placementFees - (c.placementDiscounts ?? 0) : null
  const parts = [
    `${optionName(plan) ?? 'The placement'} picked by Nexus ${at.includes(' ') ? 'on' : 'at'} ${at}`,
    [c?.total != null ? moneyWords(c.total, cur) : null, fee === null ? null : fee > 0 ? `fee ${moneyWords(fee, cur)}` : 'no fee'].filter(Boolean).join(', ') || null,
  ]
  return {
    title: parts.filter(Boolean).join(' · '),
    text: 'Auto within limits picked it: every limit held. Amazon is confirming it now.',
  }
}

/* ── what Auto decided about this send (FB-21 `plan.decision`, board F53 second and third state, F54 fifth) ── */

/**
 * The run's decision while it counts: at Auto within limits, with its checks, made for the options that stand now (an
 * earlier decision was about options that are gone), on a send a person picks for or Auto is confirming. Else null.
 */
export function autoDecision(plan: Pick<FbaPlanView, 'status' | 'decision' | 'options' | 'confirmedBy'>): FbaPlanDecision | null {
  const d = plan.decision
  if (!d || d.decidedBy !== 'AUTO' || d.level !== 'AUTO' || !d.checks.length) return null
  if (plan.status !== 'WAITING_FOR_CHOICE' && !(plan.status === 'CONFIRMING' && plan.confirmedBy?.startsWith('auto:'))) return null
  const readAt = plan.options?.readAt
  return readAt && Date.parse(d.decidedAt) < Date.parse(readAt) ? null : d
}

/** "Anna Rossi stopped the run for this plan · 14:12"; null = nobody did, or the server did not say. */
export function runStoppedTitle(plan: Pick<FbaPlanView, 'runStopped'>, now: number, timeZone = TIME_ZONE): string | null {
  const stop = plan.runStopped
  return stop ? `${stop.byName ?? 'A person'} stopped the run for this plan · ${timeOrDay(stop.at, now, timeZone)}` : null
}

/** A person stopped the run before anything went to Amazon: the plan waits for a pick. */
export function runStoppedPick(plan: Pick<FbaPlanView, 'runStopped' | 'status'>, now: number): { title: string; text: string } | null {
  const title = plan.status === 'WAITING_FOR_CHOICE' ? runStoppedTitle(plan, now) : null
  return title ? { title, text: 'Nothing is booked, and the run does not take this plan again. Pick an option to send it yourself.' } : null
}

/** "Stopped for a person: every option Amazon gave has a fee" (F53), or the limit that stopped it in the server's words. */
export function autoStopped(plan: FbaPlanView): { title: string; text: string } | null {
  const d = plan.status === 'WAITING_FOR_CHOICE' ? autoDecision(plan) : null
  if (!d || d.verdict === 'PASS') return null
  const failed = d.checks.filter((c) => c.pass === false)
  const open = d.checks.filter((c) => c.pass === null)
  const cards = optionCards(plan)
  const fees = cards.filter((c) => c.fee?.tone === 'warning')
  if (failed.some((c) => c.code === 'AMAZON_FEE') && cards.length > 0 && fees.length === cards.length) {
    return {
      title: 'Stopped for a person: every option Amazon gave has a fee',
      text: 'Auto within limits picks only an option with no fee. Pick one, or ask Amazon again later.',
    }
  }
  const why = failed.length ? failed : open
  if (!why.length) return { title: 'Stopped for a person', text: 'The run left this send to a person. Pick an option.' }
  return {
    title: `Stopped for a person: ${why[0].words}`,
    text: [...why.slice(1).map((c) => `${c.words}.`), 'Pick an option to send it yourself.'].join(' '),
  }
}

export interface LimitLine { code: string; label: string; value: string; state: 'held' | 'stopped' | 'unknown' }

/** "€231.40 of €250"; a limit with no number of its own (capacity, data age) is said in the server's words. */
export function limitLines(d: Pick<FbaPlanDecision, 'checks'>): LimitLine[] {
  const counted = (code: string) => !['CAPACITY', 'OWN_FLOOR', 'DATA_FRESH', 'AMAZON_FEE'].includes(code)
  return d.checks.map((c) => ({
    code: c.code, label: checkLabel(c.code),
    value: counted(c.code) && c.value !== null && c.limit !== null ? `${checkValue(c.code, c.value)} of ${checkValue(c.code, c.limit)}` : c.words,
    state: c.pass === true ? 'held' : c.pass === false ? 'stopped' : 'unknown',
  }))
}

/** "stopped 02:12 by the run": Placement's note on the rail while a person has to pick. */
export const stoppedNote = (plan: FbaPlanView, now: number, timeZone = TIME_ZONE): string | null => {
  const d = autoStopped(plan) ? plan.decision : null
  return d ? `stopped ${timeOrDay(d.decidedAt, now, timeZone)} by the run` : null
}
