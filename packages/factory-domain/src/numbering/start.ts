import { defaultPattern, isDocumentKind, isFiscalKind, type DocumentKind, type NumberKind, type NumberReset } from './kinds'

/**
 * The number series a factory starts with: the papers one order needs from the quote to the invoice, then what buying and receiving its
 * material need, each in the order of the work. Without an active
 * series of its company a paper of the law is refused at its first use, so one press makes the missing ones ("Fill in the usual things",
 * platform/admin/setup; POST /numbering/series/missing). Pure.
 *
 *   the order    QUOTE · SALES_ORDER (typed, or from the customer's own request: PORTAL_REQUEST) · WORK_ORDER and the BATCH of its
 *                release · SHIPMENT with its DDT · INVOICE (deposit invoices and credit notes take it too while they have none)
 *   the check    INSPECTION and the RELEASE after it; HOLD and NCR when a piece does not pass
 *
 *   buying       PURCHASE_ORDER · GOODS_RECEIPT (the delivery) and a LOT for what came · INCOMING_INSPECTION when the material waits for
 *                quality · CLAIM when the delivery is bad · COUNT to count what lies on the shelf
 *
 * Every other paper (a return, a complaint, a ship notice, the report of an accident) needs no press: its first use makes its series (makesItself). The shape is the "New series" window's
 * proposal: the code MAIN, the kind's own prefix, a new count every year; a batch and a lot count on for ever.
 */
export const START_KINDS = ['QUOTE', 'PORTAL_REQUEST', 'SALES_ORDER', 'WORK_ORDER', 'BATCH', 'INSPECTION', 'RELEASE', 'HOLD', 'NCR', 'SHIPMENT', 'DDT', 'INVOICE', 'PURCHASE_ORDER', 'GOODS_RECEIPT', 'LOT', 'INCOMING_INSPECTION', 'CLAIM', 'COUNT'] as const satisfies readonly DocumentKind[]
export type StartKind = (typeof START_KINDS)[number]

/** Those whose first number a person sees before it is made: after the first paper of the year it is fixed (the law's gapless count). */
export const START_FISCAL_KINDS: readonly StartKind[] = Object.freeze(START_KINDS.filter((kind) => isFiscalKind(kind)))

/** When the count of a new series of this kind starts again: every year, except for lots and batches. */
export const usualReset = (kind: DocumentKind): NumberReset => (kind === 'LOT' || kind === 'BATCH' ? 'NEVER' : 'YEARLY')
export const usualPattern = (kind: DocumentKind): string => defaultPattern(kind, usualReset(kind))

/** The kinds of START_KINDS the company has no series of at all (one that is closed is the company's own choice: never made again here). */
export function missingStartKinds(series: readonly { readonly kind: string }[]): StartKind[] {
  const own = new Set(series.map((row) => row.kind))
  return START_KINDS.filter((kind) => !own.has(kind))
}

/**
 * The kinds whose series is made by the first paper that needs a number, when the company has none of that kind at all: every document kind but the
 * papers of the law and the PPE register. There a person says the first number (a paper booklet or another program may have used the first ones), and it
 * is fixed after the first paper.
 */
export const makesItself = (kind: NumberKind): kind is DocumentKind => isDocumentKind(kind) && !isFiscalKind(kind) && kind !== 'PPE_REGISTER'
