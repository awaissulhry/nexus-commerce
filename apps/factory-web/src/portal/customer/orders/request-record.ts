import { orderLifeOf, type LifeNote, type OrderLife } from '@nexus/factory-domain/sales/order-life'
import { newIdempotencyKey, type ApiClient } from '../../../lib/api/client'
import { isApiError } from '../../../lib/api/errors'
import { lifeOfStatus } from '../../../lib/order-cells/model'
import { lineCountOf } from '../../../lib/order-draft/model'
import { recordSchema, type DraftRecord } from '../../../lib/order-draft/schema'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { fetchRequest, fetchRequests } from '../requests/api' // next round B12: an e-mail request, for who reads orders but keeps no drafts

/**
 * owb-po5.2 (lead settle 2: ONE order page for both records) — a Draft or Sent request (`PortalOrderRequest`) drawn in the order's frame:
 * the same band and tabs as an order (Overview · Lines · Money · Shipments · Files; Money only with the price grain). Pure, but for the
 * two calls at the end. The record is the draft record (`GET /portal/order-requests/:id`, the ONE schema of lib/order-draft: picture,
 * own columns, removed lines and `may.takeBack` sit inside `request`). Never the office's series: the request's number is not the order's
 * (settle 3) — the band says "Your order · <subject>" until the factory confirms. owr-s2-22 (design core.js:352 `portalNo`, lead 14): a
 * SENT order says the customer's own number — "Your order 7 · <subject>" (`request.yourNumber`, given at its first Send; the order made
 * from it says the same); a draft none (D7).
 */

export const REQUEST_TABS = ['overview', 'lines', 'money', 'shipments', 'files'] as const
export type RequestTab = (typeof REQUEST_TABS)[number]

/** A decided request that became nothing: refused by the factory, or withdrawn. */
export const closedOf = (status: DraftRecord['request']['status']): 'refused' | 'withdrawn' | null => (status === 'REFUSED' ? 'refused' : status === 'WITHDRAWN' ? 'withdrawn' : null)

/** An offer in one of these is over: no order comes of it. */
const OVER: ReadonlySet<string> = new Set<NonNullable<DraftRecord['request']['offer']>['state']>(['DECLINED', 'EXPIRED', 'TAKEN_BACK'])

/** What the frame draws of a request. */
export interface RequestFrame {
  readonly id: string
  readonly version: number
  /** "Your order · <subject>" on a draft (D7); owr-s2-22: "Your order 7 · <subject>" once sent (the customer's own number). */
  readonly title: string
  /** owr-portal-fb (H7; P/rec.js:117-118 Order facts › Your order): the name alone — "Your order 7" once sent, "Your order" on a draft. */
  readonly name: string
  readonly subject: string | null
  readonly customerRef: string | null
  readonly life: OrderLife
  readonly note: LifeNote | null
  readonly status: DraftRecord['request']['status']
  /** The factory said no, or it was withdrawn: the order goes no further (its page says so, with the reason); null: a draft, sent or accepted. */
  readonly closed: 'refused' | 'withdrawn' | null
  /** Why the factory said no, in its own words; null: none is known. */
  readonly refuseReason: string | null
  /** The order it became (the page sends the person there): an accepted request. */
  readonly orderId: string | null
  /** The factory's offer that answers it, while no order came of it yet; null: none. */
  readonly offer: NonNullable<DraftRecord['request']['offer']> | null
  readonly lines: number
  readonly pieces: number
  readonly wanted: string | null
  readonly sentAt: string | null
  readonly seesPrices: boolean
  /** The ONE primary of the band (settle 2): Draft "Review and send…" · Sent "Take it back" · otherwise none. */
  readonly primary: 'send' | 'takeBack' | null
  /** What the reader may do (the record's `may`; an older answer: as before — send for who may order, never take back). */
  readonly may: { readonly send: boolean; readonly takeBack: boolean; readonly picture: boolean }
  readonly picture: { readonly fileId: string | null } | null
}

/**
 * The frame of a request in the reader's words (`orderName`: "Your order"; `locale`: the language of the customer's own number words,
 * English when not given).
 */
export function requestFrameOf(record: DraftRecord, words: { orderName: string; locale?: 'it' | 'en' }, rights: { mayOrder: boolean; mayDraft: boolean; preview: boolean }): RequestFrame {
  const request = record.request
  // Answered with an offer and no order made of it yet: nothing is confirmed; the list says the same ("Sent · A quote", "Quote closed").
  const offer = request.status === 'ACCEPTED' && !request.salesOrder ? (request.offer ?? null) : null
  const life = offer ? orderLifeOf({ request: { status: 'ACCEPTED', acceptedAs: 'QUOTE', quoteOver: OVER.has(offer.state) } }) : lifeOfStatus(request.status)
  const subject = request.subject?.trim() ? request.subject.trim() : null
  // owr-s2-22: a sent order's own number ("Your order 7"); a draft none (D7: the server sends none, and a draft never draws one).
  const name = request.status !== 'DRAFT' && request.yourNumber ? request.yourNumber.words[words.locale ?? 'en'] : words.orderName
  const may = {
    send: !rights.preview && request.status === 'DRAFT' && (request.may?.send ?? rights.mayOrder),
    takeBack: !rights.preview && request.status === 'SENT' && (request.may?.takeBack ?? false),
    // One right for every portal picture route (portal.orderDrafts.edit), before and after Send; never once decided.
    picture: !rights.preview && rights.mayDraft && (request.status === 'DRAFT' || request.status === 'SENT'),
  }
  return {
    id: request.id,
    version: request.version,
    title: subject ? `${name} · ${subject}` : name,
    name,
    subject,
    customerRef: request.customerRef,
    life: life.life,
    note: life.note,
    status: request.status,
    closed: closedOf(request.status),
    refuseReason: request.status === 'REFUSED' ? request.refuseReason?.trim() || null : null,
    orderId: request.status === 'ACCEPTED' ? (request.salesOrder?.id ?? null) : null,
    offer,
    lines: lineCountOf(request),
    pieces: request.summary.pieces,
    wanted: request.requestedDate,
    sentAt: request.sentAt,
    seesPrices: record.seesPrices,
    primary: request.status === 'DRAFT' ? 'send' : request.status === 'SENT' ? 'takeBack' : null,
    may,
    picture: request.picture ? { fileId: request.picture.fileId } : null,
  }
}

/** Where the request stands for "Can it still change?" (view/AsksChangesWindow ChangeStage). */
export const changesStageOf = (frame: Pick<RequestFrame, 'status' | 'closed'>, designStarted: boolean): 'draft' | 'pre' | 'started' | 'refused' | 'withdrawn' => frame.closed ?? (frame.status === 'DRAFT' ? 'draft' : designStarted ? 'started' : 'pre')

/** The tabs of an order that goes no further: no price and no parcel will come, so nothing is said of them. */
export const CLOSED_TABS: readonly RequestTab[] = ['overview', 'lines', 'files']

/** The tab a person lands on (Money only with the price grain; a closed order: CLOSED_TABS; old `status` / `documents` land on Overview / Files). */
export function requestTabOf(value: string | null | undefined, seesPrices: boolean, closed = false): RequestTab {
  const asked = value === 'status' ? 'overview' : value === 'documents' ? 'files' : value
  const tab = (REQUEST_TABS as readonly string[]).includes(asked ?? '') ? (asked as RequestTab) : 'overview'
  return (tab === 'money' && !seesPrices) || (closed && !CLOSED_TABS.includes(tab)) ? 'overview' : tab
}

/**
 * Why Take it back was refused, as a key of our own words (the app never shows the API's text): the factory already started work on it
 * (owb-po1.2: work begun), already answered it (accepted or refused), the page was stale, or another failure.
 */
export function takeBackRefusal(error: unknown): 'takeBack.started' | 'takeBack.answered' | 'takeBack.stale' | 'takeBack.failed' {
  if (!isApiError(error)) return 'takeBack.failed'
  if (error.kind === 'conflict' && /started/i.test(error.message)) return 'takeBack.started'
  if (error.kind === 'conflict' && /answered/i.test(error.message)) return 'takeBack.answered'
  if (error.status === 409) return 'takeBack.stale'
  return 'takeBack.failed'
}

// ── the two calls (the page's own API client) ────────────────────────────────────────────────────────────────────────────────
const path = (id: string) => `/portal/order-requests/${encodeURIComponent(id)}`

/** The draft record; a 404 (not a request of this customer, or an e-mail request's id) answers null: the route shows the e-mail page. */
export async function fetchRequestRecord(api: ApiClient, id: string, signal?: AbortSignal): Promise<DraftRecord | null> {
  try {
    return await api.get(path(id), { schema: recordSchema, signal })
  } catch (error) {
    if (isApiError(error) && error.kind === 'not_found') return null
    throw error
  }
}

/** One list read holds this many e-mail requests (GET /portal/inquiries' most). */
export const EMAIL_LIST_LIMIT = 200

/**
 * Next round 2026-12-18 (B12, Owner D5 = A): what the request route draws. A Draft or Sent order is read with the drafts right
 * (portal.orderDrafts.edit: GET /portal/order-requests/:id answers 403 without it, whatever the id) — so without that right the draft read is
 * never made: an e-mail request is still theirs to read (portal.salesOrders.view), anything else is honestly "not part of your access" (never
 * "could not be read · Try again": trying again never helps). Neither right: the e-mail page, which says the same in its own words.
 *   draft     the draft record (a Draft or Sent order)
 *   email     an e-mail request (the draft read knows no such id, or the e-mail read found it, or the address names none at all)
 *   noAccess  a Draft or Sent order this person may not open (403, or no drafts right and no e-mail request of that id)
 * Another failure (the network, the server) is thrown: the page says it could not read and offers Try again.
 * Next round look fault (row 11): without the drafts right the e-mail requests are LISTED (GET /portal/inquiries, the reader's own list,
 * every state, as the Orders page reads them beside the orders) and the id looked for there — never asked one by one, where a Draft or
 * Sent order's id answers 404 (a console error on every open). Only a list cut short (more than one page of e-mail requests) still asks the
 * one read; an address that names no request at all goes to the e-mail page, which says so.
 * FR-10 (fix round 2026-12-21, R2 #3): `email` — the address says the row is an e-mail request (`?k=email`, ../requests/model.ts
 * EMAIL_KIND): the e-mail page at once, nothing read here (it reads GET /portal/inquiries/:id itself; another customer's id answers 404
 * there, its neutral "not one of yours" words). Before, a person with the drafts right asked the draft read first: a 404 every open.
 */
export type RequestRouteRead = { readonly kind: 'draft'; readonly record: DraftRecord } | { readonly kind: 'email' } | { readonly kind: 'noAccess' }

export async function readRequestRoute(api: ApiClient, id: string, rights: { readonly mayDraft: boolean; readonly reads: boolean; readonly email?: boolean }, signal?: AbortSignal): Promise<RequestRouteRead> {
  if (rights.email) return { kind: 'email' } // FR-10 (R2 #3): the e-mail page reads it, and only it
  if (rights.mayDraft) {
    try {
      const record = await fetchRequestRecord(api, id, signal)
      return record ? { kind: 'draft', record } : { kind: 'email' }
    } catch (error) {
      if (isApiError(error) && error.kind === 'forbidden') return { kind: 'noAccess' }
      throw error
    }
  }
  if (!rights.reads || !isUuid(id)) return { kind: 'email' }
  const list = await fetchRequests(api, { state: 'ALL', limit: EMAIL_LIST_LIMIT }, signal)
  if (list.rows.some((row) => row.id === id)) return { kind: 'email' }
  if (list.complete) return { kind: 'noAccess' }
  try {
    await fetchRequest(api, id, signal)
    return { kind: 'email' }
  } catch (error) {
    // No e-mail request of that id that they may read: a Draft or Sent order of theirs, which the drafts right opens.
    if (isApiError(error) && (error.kind === 'not_found' || error.kind === 'forbidden')) return { kind: 'noAccess' }
    // An address that names no request at all: the e-mail page says so in its own words.
    if (isApiError(error) && error.kind === 'invalid') return { kind: 'email' }
    throw error
  }
}

/** Take it back (owb-po1.2): SENT → DRAFT, the number kept; answers the draft record. 409 in words (decided, work started). */
export const takeBackRequest = (api: ApiClient, id: string, version: number, idempotencyKey: string = newIdempotencyKey()): Promise<DraftRecord> =>
  api.post(`${path(id)}/take-back`, { body: { version }, schema: recordSchema, idempotencyKey })
