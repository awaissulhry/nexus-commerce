/**
 * A goods receipt that has every yes it waited for and could not be posted: what stopped it. The goods stand there and are in no stock. It is said on
 * the receipt and on the page Today, and the worker asks again until it goes (apps/factory-api modules/inventory/receiving/released.ts).
 */
export const RECEIPT_STOPS = ['MONTH', 'RIGHT', 'PLACE', 'ORDER', 'OTHER'] as const
export type ReceiptStop = (typeof RECEIPT_STOPS)[number]

/** `name`, `code`, `paths`: the refusal's (core/errors): its class, its code, the places its issues name. */
export function receiptStopOf(refusal: { readonly name: string; readonly code: string; readonly paths: readonly string[] }): ReceiptStop {
  if (refusal.name === 'PeriodLockedError' || refusal.name === 'SoftLockedError' || refusal.paths.some((path) => path.startsWith('period/') || /^moves\/\d+\/occurredAt$/.test(path))) return 'MONTH'
  if (refusal.code === 'forbidden') return 'RIGHT'
  if (refusal.paths.some((path) => /locationId$/.test(path) || path.startsWith('override/LOCATION'))) return 'PLACE'
  if (refusal.code === 'invalid_state' || refusal.paths.some((path) => /purchaseOrder|^override\/RECEIVE_ORDER/.test(path))) return 'ORDER'
  return 'OTHER'
}

/** The worker asks again by itself. Not when a closed month stopped it: into which month the goods come is a person's word. */
export const receiptAskedAgain = (stop: ReceiptStop | null): boolean => stop !== 'MONTH'
