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

/**
 * owr-s2-42 (item 3, look round 8 S2-17; prototype chat.js:28 the chat's title `${officeNo(o)} · ${o.subject || 'New order'}`) — the
 * number and the subject a Draft / Sent order is named by: the band read's (its number once Sent, its subject), else the draft's own.
 * ONE source for the band's title (OfficeDraftView) AND the order chat's title (OfficeDraftPage's thread), so they never disagree. Pure.
 */
export function requestHeadOf(band: { readonly number: string | null; readonly subject: string | null } | null | undefined, request: { readonly number: string | null; readonly subject?: string | null } | null | undefined): { readonly number: string | null; readonly subject: string | null } {
  return { number: band?.number ?? request?.number ?? null, subject: band ? band.subject : (request?.subject ?? null) }
}
