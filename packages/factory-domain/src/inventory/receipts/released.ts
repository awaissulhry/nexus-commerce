/**
 * A goods receipt that has every yes it waited for and could not be posted: what stopped it. The goods stand there and are in no stock. It is said on
 * the receipt and on the page Today, and the worker asks again until it goes (apps/factory-api modules/inventory/receiving/released.ts).
 */
export const RECEIPT_STOPS = ['MONTH', 'RIGHT', 'PLACE', 'COUNT', 'MORE_CAME', 'ORDER', 'LATE', 'OTHER'] as const
export type ReceiptStop = (typeof RECEIPT_STOPS)[number]

/** The path of the refusal when more of a line was posted since the receipt was recorded: its yes was for less (receipts/record.ts). */
export const MORE_CAME = 'moreCame'
/** And when the place was counted since it was recorded: the count may have taken these very goods in. */
export const COUNTED_SINCE = 'countedSince'

/**
 * `name`, `code`, `paths`: the refusal's (core/errors): its class, its code, the places its issues name. `mayReceive`: who recorded it may still
 * receive goods there (then a "you may not" is about something else). `counted`: the place it names is blocked by a count.
 */
export function receiptStopOf(refusal: { readonly name: string; readonly code: string; readonly paths: readonly string[]; readonly mayReceive?: boolean; readonly counted?: boolean }): ReceiptStop {
  const any = (pattern: RegExp): boolean => refusal.paths.some((path) => pattern.test(path))
  if (refusal.name === 'PeriodLockedError' || refusal.name === 'SoftLockedError' || any(/^period\/|(^|\/)moves\/\d+\/occurredAt$|^body\/receivedAt$/)) return 'MONTH'
  if (any(/(^|\/)moreCame$/)) return 'MORE_CAME'
  if (any(/(^|\/)countedSince$/)) return 'COUNT'
  if (refusal.code === 'forbidden') return refusal.mayReceive === true ? 'OTHER' : 'RIGHT'
  if (any(/locationId$/i) || any(/(^|\/)LOCATION_/)) return refusal.counted === true ? 'COUNT' : 'PLACE'
  if (refusal.code === 'invalid_state' || any(/purchaseOrder|^override\/RECEIVE_ORDER/)) return 'ORDER'
  return 'OTHER'
}

/**
 * The worker asks again by itself. Not where time alone would make it pass and be wrong: a closed month (into which month the goods come is a
 * person's word), a count (it may have found these very goods), more of the same that came since (the yes was for less).
 */
const PERSONS: readonly ReceiptStop[] = ['MONTH', 'COUNT', 'MORE_CAME']
export const receiptAskedAgain = (stop: ReceiptStop | null): boolean => stop === null || !PERSONS.includes(stop)
