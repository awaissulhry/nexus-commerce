import { actionKeyOf } from '../../../../../lib/change-log/model'
import type { OrderLogAction } from '@nexus/factory-domain/sales/order-log/faces'

/**
 * owb-of6 step 2 (design plan § 5l "What changed": chips All · Asks · Lines · Dates · Design · Status) — which chip a row of the ONE
 * order log belongs to, by its action (the base's allow-list keys, D/sales/order-log/faces). A kind no chip names (people, other)
 * shows under All only. Pure.
 */
export const LOG_CHIPS = ['all', 'asks', 'lines', 'dates', 'design', 'status'] as const
export type LogChip = (typeof LOG_CHIPS)[number]

const CHIP_OF: Readonly<Partial<Record<OrderLogAction, Exclude<LogChip, 'all'>>>> = Object.freeze({
  CHANGE_ACCEPTED: 'asks',
  // s2-lines-tabs: the new lines the customer asks for after Confirm.
  LINE_ASKED: 'asks',
  LINE_ASK_CHANGED: 'asks',
  LINE_ASK_WITHDRAWN: 'asks',
  LINE_ASK_CONFIRMED: 'asks',
  LINE_ASK_REFUSED: 'asks',
  // What we asked the customer, and what became of it.
  CUSTOMER_ASKED: 'asks',
  CUSTOMER_ANSWERED: 'asks',
  CUSTOMER_SAID_YES: 'asks',
  CUSTOMER_SAID_YES_CHANGES: 'asks',
  CUSTOMER_SAID_NO: 'asks',
  CUSTOMER_YES_WRITTEN: 'asks',
  CUSTOMER_NO_WRITTEN: 'asks',
  CUSTOMER_ANSWER_TAKEN_BACK: 'asks',
  CUSTOMER_ANSWER_COUNTS: 'asks',
  QUESTION_TAKEN_BACK: 'asks',
  DRAFT_CHANGED: 'lines',
  DRAFT_DELETED: 'lines',
  DRAFT_BROUGHT_BACK: 'lines',
  LINES_ADDED: 'lines',
  LINE_CHANGED: 'lines',
  LINE_TAKEN_OUT: 'lines',
  LINE_PUT_BACK: 'lines', // s2-sent-lines
  PRICES_TAKEN: 'lines',
  PIECES_CHANGED: 'lines',
  LINES_CLOSED: 'lines',
  LINES_REOPENED: 'lines',
  CHARGE_ADDED: 'lines',
  PROMISE_MOVED: 'dates',
  DELIVER_TO: 'dates',
  FILE_ADDED: 'design',
  FILE_RENAMED: 'design', // s3-files (N11): a file renamed, replaced, removed or put back
  FILE_REPLACED: 'design',
  FILE_REMOVED: 'design',
  FILE_PUT_BACK: 'design',
  ARTWORK_SHARED: 'design',
  PICTURE_SET: 'design',
  DESIGN_ON_FLOOR: 'design',
  FILE_READERS_CHANGED: 'design',
  DRAFT_STARTED: 'status',
  SENT: 'status',
  OFFER_MADE: 'status',
  TAKEN_BACK: 'status',
  WITHDRAWN: 'status',
  REFUSED: 'status',
  CONFIRMED: 'status',
  READY: 'status',
  CANCELLED: 'status',
  CLOSED: 'status',
  SHIPPED: 'status',
  AT_OUR_WAREHOUSE: 'status',
  LABEL_RECEIVED: 'status',
  SENT_ON: 'status',
  DELIVERED: 'status',
})

/** A row's before / after value: only its kind matters here (a life, a department, a day …). */
type LogValueKind = { readonly kind: string } | null | undefined

/**
 * The chip of one log row (an audit action or the log's own key); null: All only. owr-s2-4 (M-48): a row whose action names no chip ("A
 * change", OTHER) but whose before → after is the order's life (Confirmed → In production) is a status move — it counts under Status, as
 * the prototype counts it; a moved day under Dates.
 */
export const logChipOf = (action: string, row?: { readonly from?: LogValueKind; readonly to?: LogValueKind }): Exclude<LogChip, 'all'> | null => {
  const named = CHIP_OF[actionKeyOf(action)]
  if (named) return named
  const kinds = [row?.from?.kind, row?.to?.kind]
  if (kinds.includes('LIFE')) return 'status'
  if (kinds.includes('DATE')) return 'dates'
  return null
}

/** The rows a chip shows (All: every row). */
export function rowsOfChip<T extends { readonly action: string; readonly from?: LogValueKind; readonly to?: LogValueKind }>(rows: readonly T[], chip: LogChip): readonly T[] {
  return chip === 'all' ? rows : rows.filter((row) => logChipOf(row.action, row) === chip)
}

/** Each chip's count over the rows read so far. */
export function logChipCounts(rows: readonly { readonly action: string; readonly from?: LogValueKind; readonly to?: LogValueKind }[]): Record<LogChip, number> {
  const counts = Object.fromEntries(LOG_CHIPS.map((chip) => [chip, 0])) as Record<LogChip, number>
  counts.all = rows.length
  for (const row of rows) {
    const chip = logChipOf(row.action, row)
    if (chip) counts[chip] += 1
  }
  return counts
}
