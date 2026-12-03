import type { CheckResult } from '../../core/overrides'
import type { PurchaseOrderStatus } from '../../purchasing/orders'
import { receivingProblem } from './rules'

/**
 * owr-ov-fmig — the stops of a goods receipt a person passes with a reason (design/finish-audit-2026-12-03 BLOCKS F14, F16, F20,
 * F39; the Owner 2026-12-04: "in manufacturing, everything should be able to be overridden"). The override kit
 * (core/overrides.ts): each one a warning passed with "Do it anyway…" and a reason, kept on the receipt's audit rows; the
 * owr_ov_f_overrides_guards triggers read the same codes. The office records it; the goods-in tablet keeps today's refusals
 * until the floor's form of the window lands.
 *
 *   RECEIVE_ORDER_CHANGES_PROPOSED  F14  the supplier's proposal is still open: received anyway by whoever receives
 *                                        (inventory.receive). Accepting or refusing it then moves the order on.
 *   RECEIVE_ORDER_DECLINED | _RECEIVED | _CLOSED
 *                                   F16  received anyway by a holder of inventory.receive.override; the order stays as it is
 *                                        (the Owner's decision 5: received goods never reopen it).
 *   RECEIVE_LINE_ENDED              F16  a line cancelled or closed short takes goods anyway (inventory.receive.override); it
 *                                        stays ended (it counts as complete).
 *   RECEIVE_OTHER_ARTICLE | RECEIVE_OTHER_COLOUR
 *                                   F20  another article (of the line's base unit) or another colour of the line's article,
 *                                        received against the line as a substitute (inventory.receive.override); the buyer
 *                                        reads it on the order.
 *   PPE_CERTIFICATE_NOT_BY_LOT      F39  a PPE line whose certificate no longer holds, of a material not received by lot:
 *                                        received anyway into the site's quarantine place, which is blocked in the same
 *                                        command until quality checked it (inventory.receive).
 *
 * Never passed: a CANCELLED order, a first revision never sent (a draft, or waiting for its first yes: the four eyes), another
 * supplier's or another order's line, another base unit.
 */
export const RECEIVE_ORDER_CODES: Readonly<Partial<Record<PurchaseOrderStatus, string>>> = Object.freeze({
  CHANGES_PROPOSED: 'RECEIVE_ORDER_CHANGES_PROPOSED',
  DECLINED: 'RECEIVE_ORDER_DECLINED',
  RECEIVED: 'RECEIVE_ORDER_RECEIVED',
  CLOSED: 'RECEIVE_ORDER_CLOSED',
})
export const RECEIVE_LINE_ENDED = 'RECEIVE_LINE_ENDED'
export const RECEIVE_OTHER_ARTICLE = 'RECEIVE_OTHER_ARTICLE'
export const RECEIVE_OTHER_COLOUR = 'RECEIVE_OTHER_COLOUR'
export const PPE_CERTIFICATE_NOT_BY_LOT = 'PPE_CERTIFICATE_NOT_BY_LOT'

/** What the person may pass: `office` false on the goods-in tablet (no window yet); `override` = inventory.receive.override. */
export interface ReceiveMay {
  readonly office: boolean
  readonly override: boolean
}

/**
 * The order's state as a receipt meets it: null when goods are received against it as it is; else a check with today's words —
 * a warning when this person may pass it with a reason, a hard stop otherwise (the caller refuses it as today).
 */
export function receiveOrderCheck(order: { readonly status: PurchaseOrderStatus; readonly revision: number }, may: ReceiveMay): CheckResult | null {
  const words = receivingProblem(order.status, order.revision)
  if (words === null) return null
  const code = RECEIVE_ORDER_CODES[order.status]
  if (code === undefined) return { code: 'ORDER_NOT_RECEIVING', words, overridable: false }
  return { code, words, overridable: may.office && (order.status === 'CHANGES_PROPOSED' || may.override) }
}

/** May a line cancelled or closed short take goods with a reason? */
export const mayReceiveEndedLine = (may: ReceiveMay): boolean => may.office && may.override

/** The words of an ended line (today's refusal). */
export const endedLineWords = (seq: number, cancelled: boolean): string => `Order line ${seq} was ${cancelled ? 'cancelled' : 'closed short'}: it receives nothing more. Record extra goods against a new order.`

/** The words of a substitute received against an order line (F20). */
export function substituteWords(label: string, came: { readonly item: string; readonly colour: string | null }, ordered: { readonly item: string; readonly colour: string | null }): string {
  const named = (entry: { readonly item: string; readonly colour: string | null }) => `${entry.item}${entry.colour ? ` ${entry.colour}` : ''}`
  return came.item === ordered.item
    ? `${label}: the goods came in colour ${came.colour ?? 'none'}, not the order line's ${ordered.colour ?? 'none'}: received against the line only as a substitute, with a reason.`
    : `${label}: ${named(came)} came, not the order line's ${named(ordered)}: received against the line only as a substitute, with a reason.`
}

/** The words of a PPE line whose certificate no longer holds, of a material not received by lot (F39). */
export const notByLotWords = (hold: string): string =>
  `${hold} The material is not received by lot, so it cannot wait in quarantine as a lot: receive it into the quarantine place, which is blocked until quality has checked it (with a reason), or ask quality before receiving it.`
