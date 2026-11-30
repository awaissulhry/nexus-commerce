import type { Phrase } from '../../model'
import type { AgreementState } from './agreement'

/**
 * owr-s2-9w G2 (walks 44, 50; prototype rec.js:566-569 orderAskAccept, :590-592 changesTab › Customer's agreement) — "Ask <customer> to
 * accept", without a screen. The design draws the button in the head of Customer's agreement only when something changed since the
 * customer's last yes and nothing waits for the customer yet (`canAsk`); a press asks at once (no window, no "…"). The server says the
 * same on the Changes tab's read (GET …/amendments `askAcceptance { may, held }`, walk-gaps-contract.ts, #2313):
 *
 *   may                            the button, pressable (orders.manage over the order, and nothing holds it)
 *   held "no buyer with an e-mail" the button HELD with its words — the one reason the design would still draw it (a person must add
 *                                  the buyer on the customer first)
 *   held closed · nothing saved ·  no button: the design draws none (nothing to accept; the tag already says agreed or waiting)
 *   accepted · asked already
 *   no `may`, no `held`            no right (no orders.manage): no button
 *
 * A latest change saved WITH the tick and never asked keeps its own door in the revision line (TheirYes' "Ask <customer>…", L5): ONE
 * path for one job, so the head's button stands back while the agreement says notAsked, waiting or saidNo.
 */

export interface AskAcceptanceView {
  readonly may: boolean
  readonly held: string | null
}

/** The server's held sentences (apps/factory-api/src/modules/sales/orders/acceptance-state.ts ACCEPTANCE_HELD), by what they mean here. */
export const SERVER_HELD = Object.freeze({
  closed: 'The order is closed or cancelled: there is nothing to accept.',
  nothingSaved: 'No change was saved on this order: there is nothing for the customer to accept.',
  accepted: 'The customer accepted this version already.',
  waiting: 'The customer was asked already: the request waits for the answer.',
  noBuyer: 'The customer has no buyer with an e-mail: add one on the customer (the Orders role).',
})

const NOTHING_TO_ASK: readonly string[] = [SERVER_HELD.closed, SERVER_HELD.nothingSaved, SERVER_HELD.accepted, SERVER_HELD.waiting]
const REVISION_DOOR: readonly AgreementState['kind'][] = ['notAsked', 'waiting', 'saidNo', 'cancelled', 'afterApproval']

export type AskAcceptanceDoor = { readonly kind: 'ask' } | { readonly kind: 'held'; readonly words: Phrase | string }

/** The head's button of Customer's agreement, or null (no button). */
export function askAcceptanceDoorOf(input: { readonly state: AskAcceptanceView | null | undefined; readonly agreement: AgreementState['kind']; readonly manage: boolean }): AskAcceptanceDoor | null {
  const state = input.state
  if (!state || !input.manage) return null
  if (REVISION_DOOR.includes(input.agreement)) return null
  if (state.may) return { kind: 'ask' }
  if (state.held === null) return null
  if (state.held === SERVER_HELD.noBuyer) return { kind: 'held', words: { key: 'owr.accept.noBuyer' } }
  if (NOTHING_TO_ASK.includes(state.held)) return null
  // A refusal this page does not know yet: the server's own words (never a silent button that refuses on press).
  return { kind: 'held', words: state.held }
}
