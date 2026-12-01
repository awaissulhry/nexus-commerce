import { orderTitleWith } from '../../../../lib/order-cells/order-title'

/**
 * owr-s2-39a step 1 (look round 7 "No-subject": the Confirm window and the Sent page band said "SEED-RQ-0001 · SEED-JKT-01 Seed leather
 * jacket", the first line's style as the subject; P/office.js:148 `${officeNo(o)} · ${esc(o.subject)}`, rec.js:80 `o.subject || 'New order'`)
 * — the Draft / Sent order's ONE title, through the ONE rule (`lib/order-cells/order-title.ts`): the band, the Confirm window's card and
 * the picture window say "SEED-RQ-0001 · <subject>", no subject "SEED-RQ-0001 · New order". A draft has no number (D7): its name in the
 * number's place ("Draft order · Race kit 2027"). The first line's style is never the title. Pure.
 */
export function requestTitleOf(request: { readonly number: string | null; readonly subject?: string | null }, words: { readonly draft: string; readonly newOrder: string }): string {
  return orderTitleWith(request.number ?? words.draft, request.subject, words.newOrder)
}
