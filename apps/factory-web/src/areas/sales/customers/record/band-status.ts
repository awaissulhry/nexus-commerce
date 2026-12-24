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

// ---- owr-b-5a (the base lead's Decide 2 b; prototype rec.js `needChips`): the band's need chips after the ONE status ------------------
/**
 * What waits, as the design's chips after the status — each only when above 0, in the design's order: "2 to confirm" (blue: the
 * customer's sent orders we have not confirmed — the page's ONE count read, its portal orders To answer), "1 ask" (yellow: the
 * customer's requests waiting on us — the Work band's "Requests to answer", the same read), "1 late" (red: its late orders — the Work
 * band's Late, the same board read). null: not read yet, or the reader has no right of it (no chip, never a guess).
 * owr-s4-f3 (PRODUCTS row 13; design rec.js:171 `ch(n.priceAsks, 'price asked', 'yellow', 'tag')`): + "1 price asked" (yellow: the customer's
 * open agreed-price asks — the page's ONE count read's `priceAsks`, null for a reader without the price grain: no chip, never 0).
 * Not drawn (no read of them on main): the design's "problems" (open basket problems per customer: read per work order only).
 */
export type NeedKind = 'toConfirm' | 'asks' | 'priceAsks' | 'late'
export interface NeedChip {
  readonly kind: NeedKind
  readonly count: number
}
export interface CustomerNeeds {
  readonly toConfirm: number | null
  readonly asks: number | null
  /** owr-s4-f3 (row 13): open agreed-price asks — only for a price holder (null: none drawn). Absent: not read here. */
  readonly priceAsks?: number | null
  readonly late: number | null
}
/** The design's order: to confirm · asks · price asked · late · (problems). */
export const NEED_ORDER: readonly NeedKind[] = ['toConfirm', 'asks', 'priceAsks', 'late']

export function needChipsOf(needs: CustomerNeeds | null | undefined): readonly NeedChip[] {
  if (!needs) return []
  return NEED_ORDER.flatMap((kind) => {
    const count = needs[kind] ?? null
    return count !== null && count > 0 ? [{ kind, count }] : []
  })
}
// ---- end owr-b-5a

/** Whether an order is started for this customer: active, and no hold in force (one still being read holds nothing; the server decides). */
export const takesOrders = (status: PartyStatus, onHold: boolean | null): boolean => customerBandStatusOf(status, onHold) === 'ACTIVE'
