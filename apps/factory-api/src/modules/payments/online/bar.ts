import type { Actor } from '@nexus/factory-domain/core/permissions'
import type { BusinessDate } from '@nexus/factory-domain/core/time'
import { PORTAL_TO_PAY_FILTERS, TO_PAY_KINDS } from '@nexus/factory-domain/views/filters/lists/portal'
import { rowTest, type Ask } from '@nexus/factory-domain/views/filters/spec'
import { asksOf } from '../../../platform/list-filters/where'

/**
 * N33 — the filter bar of the customer's To pay (GET /portal/payments/open-items?f=). The open items are read whole for the session's
 * party, so the bar keeps them here, before the counts and the totals: what is late or open is said of the rows the list shows.
 * Without a term the answer is as before (Waiting for you, the order page and the invoice lookup read it so).
 */

export type ToPayKind = (typeof TO_PAY_KINDS)[number]

/** What the bar reads of one open item. A deposit has no issue day and no e-invoice state. */
export interface ToPayBarRow {
  readonly kind: ToPayKind
  readonly due: BusinessDate | string
  readonly issued: BusinessDate | string | null
  readonly sdi: string | null
}

/** What the term asks (400: a field the list does not have; 403: a field the person may not use). */
export const toPayAsks = (actor: Actor, term: string | undefined): ReadonlyMap<string, Ask> => asksOf(actor, PORTAL_TO_PAY_FILTERS, term)

const INVOICE_KINDS: ReadonlySet<string> = new Set(['TD01', 'TD02', 'TD04', 'TD24'])
/** An invoice's kind: its fiscal type, OTHER for one without words of its own (as the screen's `docTypeKey`). */
export const invoiceKindOf = (docType: string | null): ToPayKind => (docType !== null && INVOICE_KINDS.has(docType) ? (docType as ToPayKind) : 'OTHER')

/** The test of an open item: true when it meets every ask. Every item is open, so a due day before today is late. */
export const toPayKeeps = (asks: ReadonlyMap<string, Ask>, today: BusinessDate): ((row: ToPayBarRow) => boolean) =>
  rowTest(PORTAL_TO_PAY_FILTERS, asks, { kind: (row) => row.kind, due: (row) => ({ day: row.due, open: true }), issued: (row) => row.issued, sdi: (row) => row.sdi }, today)
