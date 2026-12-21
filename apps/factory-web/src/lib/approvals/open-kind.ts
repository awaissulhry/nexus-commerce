/**
 * FR-6 (fix round 21 Dec, R2 #11): what an id Home › Approvals opens is, said by its door. `?open=<id>` alone is asked as an
 * engine task, a customer request, a batch and a work-order change, in that order (an old or typed address); a door that knows
 * what it opens adds `&as=<kind>` and the inbox asks only that one — one read, never a 404 for the kinds it is not. The id goes
 * first, so an older check of a link (`?open=`) still holds. No imports: the doors of other areas take it without the inbox. It lives
 * in src/lib (FR-EC-W): the Links view's quick office sign-in (links/approve/office) opens the same address, and a view never imports
 * another's (scripts/factory/check-view-boundaries.mjs).
 *
 *   task     an approval engine request (a second person's grant, a held receipt line, the bell's "waits for your yes")
 *   request  a customer's request (the work order's Customer card)
 *   batch    a customer's batch of requests (only as a row the id was listed as)
 *   change   a work-order change (the order's Changes tab, What happens next)
 *   quote    a quote approval (the bell, the mailed link): it opens from its listed row; never read by its id
 */
export const OPEN_KINDS = ['task', 'request', 'batch', 'change', 'quote'] as const
export type OpenKind = (typeof OPEN_KINDS)[number]

/** The address word that says it. */
export const OPEN_KIND_PARAM = 'as'

/** The kind an address says, or null (none, or a word that is no kind). */
export const openKindOf = (asked: string | null | undefined): OpenKind | null => ((OPEN_KINDS as readonly string[]).includes(asked ?? '') ? (asked as OpenKind) : null)

/** Home › Approvals with one request open, as its door knows it (with the company prefix the caller gives, or none). */
export const approvalsOpenHref = (prefix: string, id: string, as: OpenKind): string => `${prefix}/home/approvals?open=${encodeURIComponent(id)}&${OPEN_KIND_PARAM}=${as}`

/** An approval notification (the bell, the mailed link: `approval:<id>`) says what it opens by its record: an engine request, a quote's approval. */
export const openKindOfRecord = (recordType: string): OpenKind | null => (recordType === 'ApprovalTask' ? 'task' : recordType === 'Quote' ? 'quote' : null)

/** Home › Approvals for an approval notification: with its kind when the record says it, else the old address (asked in order). */
export function approvalNoticeHref(prefix: string, id: string, recordType: string): string {
  const as = openKindOfRecord(recordType)
  return as ? approvalsOpenHref(prefix, id, as) : `${prefix}/home/approvals?open=${encodeURIComponent(id)}`
}
