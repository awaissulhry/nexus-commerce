import type { PartyStatus } from '../../../parties/_shared/api'

/**
 * owr-b-5a (plan § 3 D12, sample band 1; R2 § 3 F2; prototype rec.js `custBand`) — the customer band's own facts, pure: its ONE status
 * (the design's "On hold" / "Active"; the record's other states keep their own word), the letter of its picture, and which live hint
 * reads the hold again. No React, no call.
 */

/** The band's ONE status: "On hold" while a hold is in force on an active customer; else the customer's own state. */
export type CustomerBandStatus = 'ON_HOLD' | PartyStatus

/**
 * "On hold" only for an ACTIVE customer with a hold in force (the Terms tab's Hold: a person's, or a credit check's). A prospect, a
 * blocked or an archived customer keeps its own word (the design draws only Active and On hold: the other states are the record's
 * truth). `onHold` null (the holds not read yet, a failed read): the customer's own state, never a guess.
 */
export function customerBandStatusOf(status: PartyStatus, onHold: boolean | null): CustomerBandStatus {
  return status === 'ACTIVE' && onHold === true ? 'ON_HOLD' : status
}

/** The picture's letter (prototype ui.js `avatar` of `custFace`: the name's first letter): its first letter or digit, upper case; "·" with none. */
export function customerLetterOf(name: string): string {
  const first = [...name].find((char) => /\p{L}|\p{N}/u.test(char))
  return first ? first.toLocaleUpperCase() : '·'
}

/**
 * A live hint after which the band reads the hold again: a hold placed or released (party.hold_placed / party.hold_released), or a
 * credit change (a credit check may place one) — of THIS customer, or naming none (as the customer's depth reads, use-depth.ts).
 */
export function bandHoldMoved(change: { readonly type: string; readonly fields: Readonly<Record<string, unknown>> }, partyId: string): boolean {
  if (!/^(party\.hold_|credit_)/.test(change.type)) return false
  const about = change.fields.partyId ?? change.fields.customerId
  return typeof about !== 'string' || about === partyId
}
