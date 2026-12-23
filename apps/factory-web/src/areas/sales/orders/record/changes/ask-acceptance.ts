import type { Phrase } from '../../model'
import type { AgreementState } from './agreement'

/**
 * owr-s2-9w G2 (walks 44, 50; prototype rec.js:566-569 orderAskAccept, :590-592 changesTab › Customer's agreement) — "Ask <customer> to
 * accept", without a screen. The design draws the button in the head of Customer's agreement only when something changed since the
 * customer's last yes and nothing waits for the customer yet (`canAsk`); a press asks at once (no window, no "…"). The server says the
 * same on the Changes tab's read (GET …/amendments `askAcceptance { may, held, heldCode }`, walk-gaps-contract.ts, #2313, #2353):
 *
 *   may                            the button, pressable (orders.manage over the order, and nothing holds it)
 *   heldCode noBuyer               the button HELD with its words — the one reason the design would still draw it (a person must add
 *                                  the buyer on the customer first)
 *   heldCode second · secondNo     the same: a second person of the factory is asked about the price first, or said no to it
 *   heldCode closed · nothingSaved no button: the design draws none (nothing to accept; the tag already says agreed or waiting)
 *   · accepted · waiting
 *   no `may`, no `held`            no right (no orders.manage): no button
 *
 * A latest change saved WITH the tick and never asked keeps its own door in the revision line (TheirYes' "Ask <customer>…", L5): ONE
 * path for one job, so the head's button stands back while the agreement says notAsked, waiting or saidNo.
 */

export interface AskAcceptanceView {
  readonly may: boolean
  readonly held: string | null
  /** owr-s2-9c (#2353, walk-gaps-contract.ts ACCEPTANCE_HELD_CODES): what holds it, as a code (null exactly when `held` is null). */
  readonly heldCode?: AcceptanceHeldCode | null
}

/**
 * owr-s2-16 (owr-s2-9c's read): the server's held codes (apps/factory-api/src/modules/sales/orders/walk-gaps-contract.ts
 * ACCEPTANCE_HELD_CODES) — the web words each one; the English sentence is no longer matched.
 */
export const ACCEPTANCE_HELD_CODES = ['closed', 'nothingSaved', 'accepted', 'waiting', 'second', 'secondNo', 'noBuyer'] as const
export type AcceptanceHeldCode = (typeof ACCEPTANCE_HELD_CODES)[number]

const NOTHING_TO_ASK: readonly AcceptanceHeldCode[] = ['closed', 'nothingSaved', 'accepted', 'waiting']
const REVISION_DOOR: readonly AgreementState['kind'][] = ['notAsked', 'waiting', 'saidNo', 'cancelled', 'afterApproval']

export type AskAcceptanceDoor = { readonly kind: 'ask' } | { readonly kind: 'held'; readonly words: Phrase | string }

/** The head's button of Customer's agreement, or null (no button). */
export function askAcceptanceDoorOf(input: { readonly state: AskAcceptanceView | null | undefined; readonly agreement: AgreementState['kind']; readonly manage: boolean }): AskAcceptanceDoor | null {
  const state = input.state
  if (!state || !input.manage) return null
  if (REVISION_DOOR.includes(input.agreement)) return null
  if (state.may) return { kind: 'ask' }
  if (state.held === null) return null
  const code = state.heldCode ?? null
  if (code === 'noBuyer' || code === 'second' || code === 'secondNo') return { kind: 'held', words: { key: `owr.accept.${code}` } }
  if (code !== null && NOTHING_TO_ASK.includes(code)) return null
  // No code (an older answer) or a refusal this page does not know yet: the server's own words (never a silent button that refuses on press).
  return { kind: 'held', words: state.held }
}
