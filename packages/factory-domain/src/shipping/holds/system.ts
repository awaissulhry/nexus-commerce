import type { ShipmentHoldReason, HoldFacts } from './holds'
import { inForce } from './holds'

/**
 * The holds the system places and lifts by itself (B-W2b-386; FIN-079 and follow-up LQ1:01), pure. For a shipment that has
 * not left (DRAFT or PACKED) the system wants a hold while its cause stands:
 *
 *   BALANCE_UNPAID   FIN-079: the order's payment terms ask the balance before shipping (an OPEN BEFORE_SHIPPING step of
 *                    its payment schedule). owb- (order workflow, S3 ss1 step 1.4; settle L2, Owner R39 (a), plan.md § 5 A
 *                    "warn only where you already said yes"): NO LONGER PLACED. A payment due is a warning in words at the
 *                    moment the goods leave to the customer (modules/shipping: ship, and a warehouse leg's Send on; the base's
 *                    PAYMENT_DUE_AT_SHIP), never a hold that stops packing. The reason stays (the enum value, a person's own
 *                    hold, the words below); the sync lifts the system's open BALANCE_UNPAID holds with LIFT_WORDS.
 *   CREDIT           LQ1:01: the credit check of a shipment leaving would hold it now (over the limit where the company's
 *                    rules hold) and no yes let this shipment through
 *   QUALITY, OTHER   owr-s2-21 (the Owner, 2026-11-30 13:02, "Follow the design": a customer hold stops only NEW orders; running
 *                    orders go on and ship): NO LONGER PLACED. The customer's account hold (parties/holds, any reason, credit
 *                    too) no longer holds a shipment; the sync lifts the system's open QUALITY and OTHER holds with LIFT_WORDS.
 *                    The credit check reads a credit account hold as one of its findings (sales/credit), unchanged.
 *
 * so a shipment drafted before the credit hold came can no longer be packed or leave (W1 only stopped it leaving). The system
 * lifts only its own holds (placedById null) when their cause is gone; a person's hold stays until a person releases it.
 * A yes to the credit of this shipment lets it go: the credit check lets it through from then on, so the system lifts the hold.
 * A person who released the system's hold by hand (before a yes took the place of that) let the shipment go too: the system
 * does not place that reason again until a new cause comes (a cause newer than that release).
 */

export interface SystemHoldFacts {
  readonly customerCode: string
  readonly orderNumber: string
  /**
   * The order's OPEN before-shipping steps: since when the earliest is due (its step was made); null: none open. owb- (S3 ss1):
   * read for the words only — the system no longer holds for it (R39 (a): a warning when the goods leave).
   */
  readonly balanceOpenSince: Date | null
  /** The credit check of the shipment leaving would hold it now, since when (its newest HOLD check; null: no check yet); null: it would not. */
  readonly creditHeld: { readonly since: Date | null } | null
  /** The shipment's holds, every one (in force and released). */
  readonly holds: readonly HoldFacts[]
}

export interface WantedHold {
  readonly reason: ShipmentHoldReason
  /** Since when its cause stands (a person's release after it lets the shipment go). */
  readonly since: Date
  readonly words: string
}

const EPOCH = new Date(0)

/** The holds the system wants on the shipment now, one per reason. */
export function wantedHolds(facts: SystemHoldFacts): WantedHold[] {
  // owb- (order workflow, S3 ss1 step 1.4, R39 (a)): no BALANCE_UNPAID any more — the payment due is a warning when the goods leave to
  // the customer (apps/factory-api modules/shipping/warehouse-leg/payment.ts), so a shipment is never held for it. owr-s2-21: no QUALITY
  // or OTHER either — a customer's account hold stops only new orders (running orders ship). CREDIT stays (R0 E-34), from the credit
  // check alone; DEPOSIT is a person's.
  if (!facts.creditHeld) return []
  return [{ reason: 'CREDIT', since: facts.creditHeld.since ?? EPOCH, words: `${facts.customerCode} is over the credit limit: the shipment waits until finance lets it go, and the hold lifts itself when the credit allows it.` }]
}

/** Why the system lifts its hold of a reason whose cause is gone. */
export const LIFT_WORDS: Readonly<Record<ShipmentHoldReason, string>> = Object.freeze({
  CREDIT: "The customer's credit allows the shipment now: the account hold for credit is released and the credit check lets it go.",
  DEPOSIT: 'The deposit is paid or no longer due.',
  // owb- (S3 ss1, R39 (a)): the system lifts its old balance holds because a payment due no longer holds a shipment.
  BALANCE_UNPAID: 'A payment due before shipping no longer holds the shipment: whoever sends the goods sees it as a warning.',
  // owr-s2-21: the system lifts its old account-hold holds because a customer's hold no longer holds a shipment (running orders ship).
  QUALITY: "A customer's account hold no longer holds a shipment: only new orders wait, running orders ship.",
  CUSTOMER_REQUEST: "The customer's request is over.",
  OTHER: "A customer's account hold no longer holds a shipment: only new orders wait, running orders ship.",
})

/** Why the hold for credit went, when somebody said yes; `whoSaidYes` reads the name back, for a screen to say it in its reader's words. */
export const yesWords = (name: string): string => `${name} said yes.`
export const whoSaidYes = (words: string | null): string | null => /^(.+) said yes\.$/.exec(words ?? '')?.[1] ?? null

/**
 * A yes covers what was there when it was said (./covers.ts). Pieces that a person adds afterwards need a new one: the system holds the shipment
 * again and its words say how many. Taken off again, the first yes stands as before (`OFF_AGAIN_WORDS`): fewer pieces never need a yes.
 */
export const addedWords = (pieces: number): string => `${pieces} added after the yes: a new yes is needed.`
export const addedAfterYes = (words: string | null): number | null => {
  const count = /^(\d+) added after the yes: a new yes is needed\.$/.exec(words ?? '')?.[1]
  return count === undefined ? null : Number(count)
}
export const OFF_AGAIN_WORDS = 'What was added after the yes is off again: the yes stands.'
export const COUNTED_AGAIN_WORDS = 'What was added after the yes is counted again.'
export const TAKEN_BACK_WORDS = 'The yes was taken back.'

export interface SystemHoldPlan {
  readonly place: readonly WantedHold[]
  /** The system's holds in force whose cause is gone. */
  readonly lift: readonly HoldFacts[]
}

/**
 * What the system writes now: each wanted reason not in force (by anyone) and not let go by a person since its cause
 * stands; each of its own holds in force whose reason is no longer wanted.
 */
export function systemHoldPlan(facts: SystemHoldFacts): SystemHoldPlan {
  const wanted = wantedHolds(facts)
  const place = wanted.filter((hold) => {
    if (facts.holds.some((row) => inForce(row) && row.reason === hold.reason)) return false
    const letGo = facts.holds.some((row) => row.reason === hold.reason && row.releasedAt !== null && row.releasedById !== null && row.releasedAt.getTime() >= hold.since.getTime())
    return !letGo
  })
  const reasons = new Set(wanted.map((hold) => hold.reason))
  const lift = facts.holds.filter((row) => inForce(row) && row.placedById === null && !reasons.has(row.reason))
  return { place, lift }
}
