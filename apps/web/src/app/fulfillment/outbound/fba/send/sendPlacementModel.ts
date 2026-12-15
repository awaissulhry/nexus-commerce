/**
 * Outbound › FBA — the send window's step 4, Placement (FBA v3 FW-31, board F53FbaSendPlacement). Pure and tested.
 *
 * The option cards, their cost bars on one scale and the countdown to Amazon's expiry are F09's (fbaPlanNowModel), kept
 * as they are; F53 adds the fee pill per card ("No fee" / "Fee €38.40 → a person decides"), the note under the cards, the
 * rail's "options in since 10:42", the footer's "Ask Amazon again" and what Auto within limits did with the pick.
 *
 * Picking is final at Amazon (it cannot be undone): the window asks once, and nothing here ever picks by itself.
 */
import type { FbaPlanView } from '@nexus/shared/fba-send'

import { moneyWords } from '../../../_lib/money'
import { optionName } from './sendFrameModel'

const TIME_ZONE = 'Europe/Rome'
const time = (iso: string, timeZone = TIME_ZONE) =>
  new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone }).format(Date.parse(iso))

export const PLACEMENT_COPY = {
  askAgain: 'Ask Amazon again',
} as const

/**
 * Why the footer's "Ask Amazon again" waits, or null when it may be pressed. The server asks Amazon again only after the
 * options ended (`can.newOptions`, POST …/retry); asking while they still stand has no server step yet (NEED F).
 */
export function askAgainHeld(plan: Pick<FbaPlanView, 'status' | 'can' | 'options'>, when: (iso: string) => string): string | null {
  if (plan.status !== 'WAITING_FOR_CHOICE') return 'There are no placement options to ask again for'
  if (plan.can.newOptions) return null
  const ends = plan.options?.expiresAt ?? null
  return `Coming later: new options while these stand${ends ? ` (they end ${when(ends)})` : ''}`
}

/**
 * Auto within limits picked the placement (board F53, third state): the plan was confirmed by Auto (`confirmedBy`
 * 'auto:<decision>', written only after a PASS over every limit, fee €0) and Amazon is confirming it now.
 * "Option A picked by Nexus at 02:12 · €231.40, no fee". null for a person's pick or any other step.
 */
export function autoPicked(plan: Pick<FbaPlanView, 'status' | 'confirmedBy' | 'confirmedAt' | 'options' | 'choice' | 'costs'>, opts: { timeZone?: string } = {}): { title: string; text: string } | null {
  if (plan.status !== 'CONFIRMING' || !plan.confirmedBy?.startsWith('auto:') || !plan.confirmedAt) return null
  const c = plan.costs
  const cur = c?.currency ?? 'EUR'
  const fee = c && c.placementFees != null ? c.placementFees - (c.placementDiscounts ?? 0) : null
  const parts = [
    `${optionName(plan) ?? 'The placement'} picked by Nexus at ${time(plan.confirmedAt, opts.timeZone)}`,
    [c?.total != null ? moneyWords(c.total, cur) : null, fee === null ? null : fee > 0 ? `fee ${moneyWords(fee, cur)}` : 'no fee'].filter(Boolean).join(', ') || null,
  ]
  return {
    title: parts.filter(Boolean).join(' · '),
    text: 'Auto within limits picked it: every limit held. Amazon is confirming it now.',
  }
}
