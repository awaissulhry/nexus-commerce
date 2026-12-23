import { hearsMoneyWaits } from '@nexus/factory-domain/sales/orders/money-waits'
import { printIsNext, type BeforePrint } from '../before-print/model'
import { countedRows, oneNumberOf, waitFaceOf } from '../../../../../lib/order-waits/model' // N14; next round B1: oneNumberOf
import type { OrderWait, OrderWaitCounts, OrderWaits } from '../../../../../lib/order-waits/schema'
import type { HealthInput, HealthState } from '../../../../../lib/production/model'
import type { DepositRequest, Order } from '../../api'
import type { Phrase } from '../../model'
import type { BrandHealth, Dates, Headline, OrderProduction, WaitingOn, Words } from './api'
// ---- F-OP-103: the ONE waiting list's inputs (the customer's requests as read, the order's open yes, Still to do) ----
import type { BrandRequest } from '../../../../home/approvals/requests/api'
import type { OpenApproval } from '../../api'
import { stillRowsOf, type StillRowOf } from '../changes/model'
import { yesDoorOf } from '../../depth/model' // F-OP-117: the Changes dot
import { waitsForMe } from '../../../../home/approvals/requests/model' // F-OP-117
// F-OO-202: ONE place per waiting row, decided by the domain (B-OO-011) — the web stamps it, never a second map
import { BLOCKER_KINDS, ORDER_YES_KINDS, placeOf, YES_PLACE, type BlockerKind, type BlockerPlace, type OrderYesKind } from '@nexus/factory-domain/production-brand/waiting'
// ---- owr-s2-f3 (F3a): P's rows of "What waits" (./waits.ts) and the page's facts they come from ----
import { byP, DEFAULT_WAIT_MAY, pOfBlocker, pWaitsOf, type CustomerOwnAsk, type WaitFacts, type WaitIcon, type WaitMay } from './waits'
import { hearsMoneyOf, recordTabs, type OrderAbilities } from '../../model'
import { lifeOfOrder, type OrderFlowModel } from '../band/model'
import { printAgainShownOf } from '../print/model'
import { basketNameOf } from '../../../../../lib/production/basket-name'
import type { FloorAsk } from '../production/floor-asks'
import type { FileAsk } from '../../../../../lib/record-thread/files-view/model'
import type { LinksModel } from '../links/model'
import { lateOfOrder } from '../../../../../lib/production/late'
// ---- end owr-s2-f3

/**
 * F-SA-232 (sales page plan N2, picks P2, P3, P4, P15, R9; 10-order-page §2.1 O1, O2; review OW-6, OW-7) — Overview's rules, without
 * a screen. Every figure is the production read's (B-SA-031: the order's own cells); nothing here names another customer, a
 * worker or a station. Words are `orders` keys (`overview.*`) and the production parts' own (`parts.*`).
 *
 * F-OO-100 (order overview lane: one file per section): each section's own rules live in its file — where.ts, progress.ts,
 * people.ts, dates.ts, linked.ts, facts.ts. This file keeps what more than one place reads: the API's words, the health chip (the
 * band too), the read's state, the requested date's field id (Lines too) and the ONE waiting list (the header, the cards and the
 * Changes tab; F-OO-202: each row with its place — Where it is now, Next dates or Requests & changes).
 */

const phrase = (key: string, params?: Record<string, string | number>): Phrase => (params ? { key, params } : { key })

/** The API's own words in the page's language. */
export const say = (words: Words, locale: string): string => (locale === 'it' ? words.it : words.en)

/** The keeper's health → the parts' chip states. */
const HEALTH: Readonly<Record<BrandHealth, HealthState>> = Object.freeze({ LATE: 'LATE', AT_RISK: 'AT_RISK', NO_DATE: 'NOT_PROMISED', ON_TRACK: 'ON_TIME' })

// ---- O1 "Where it is now" ------------------------------------------------------------------------------------------------------

/** The statuses after production (the headline's words and the health's lateness read them; F-OO-100: where.ts too). */
export const AFTER: readonly Order['status'][] = ['SHIPPED', 'DELIVERED', 'CLOSED', 'CANCELLED']

/**
 * The health chip's input: the keeper's health and a person's raise (its note only for the office, workorders.view); no state kept
 * yet: the order read's own lateness (its days: the chip's why; owr-a-f8d), else not known.
 */
export function healthInputOf(order: Pick<Order, 'daysLate' | 'late' | 'promiseDate' | 'status'>, headline: Headline | null | undefined, dates?: Dates | null): HealthInput {
  const health = headline?.health ?? null
  const late = AFTER.includes(order.status) ? null : lateOfOrder(order)
  const daysLate = late?.why === 'DAY_OVER' ? late.days : null
  const floorSays = late?.why === 'FLOOR_SAYS' ? late.days : null
  if (!health) return { computed: late ? 'LATE' : undefined, daysLate, floorSays, promise: order.promiseDate, plan: dates?.planned.finish ?? null }
  const raise = health.raise
  return {
    computed: late ? 'LATE' : HEALTH[health.computed ?? health.code],
    daysLate,
    floorSays,
    raised: raise ? { reason: raise.reasonCode as NonNullable<HealthInput['raised']>['reason'], note: raise.note, by: raise.by?.name ?? null, at: raise.at } : null,
    promise: order.promiseDate,
    plan: dates?.planned.finish ?? null,
  }
}

/** The band draws the chip only when it matters: Late or At risk (never "On track", never "No date yet"). */
export function bandHealthOf(input: HealthInput): boolean {
  return input.computed === 'LATE' || input.computed === 'AT_RISK' || !!input.raised
}

// F-OO-202 (review F14): "Who acts next" is gone from the office page — `whoActsNextOf` and the state's `next` with it (nobody drew
// them after F-OO-103). The keeper's `waitingOn` (the domain's production-brand/waiting) stays the ONE rule of who the order waits on,
// read by the orders list and the portal; the office page groups the requests by who waits instead (Requests & changes).

// ---- the read's state (loading, failed, withheld) ------------------------------------------------------------------------------

/** The order's production read on the page: still read, read (with its time), or failed (only this part says so). */
export type ProductionState = { readonly status: 'loading' } | { readonly status: 'ready'; readonly read: OrderProduction } | { readonly status: 'failed'; readonly problem: string }

/** The read once it is there. */
export const readOf = (state: ProductionState | null | undefined): OrderProduction | null => (state?.status === 'ready' ? state.read : null)

/**
 * A re-read of some parts put into the read the page holds: the parts read again replace theirs (and their withheld keys); the rest
 * stay as they were. The time is the newest read's.
 */
export function mergeRead(known: OrderProduction | null, next: OrderProduction): OrderProduction {
  if (!known) return next
  const reread = new Set(next.parts)
  const keep = known.withheld.filter((key) => !reread.has(key.split('.')[0] as never))
  return {
    ...known,
    ...Object.fromEntries(next.parts.map((part) => [part, next[part]])),
    order: next.order,
    asOf: next.asOf,
    refreshSeconds: next.refreshSeconds,
    parts: [...new Set([...known.parts, ...next.parts])],
    withheld: [...new Set([...keep, ...next.withheld])],
  }
}

// ── F-SA-233 (sales page plan N2, picks P2, P3, P16; 10-order-page §2.1 O3–O8; review C-20) ──────────────────────────────────────

// ---- F-OP-103 (order page plan N1; 10-order-page §3.2; 13-backend B4; review R-21, R-22): the ONE waiting list ----------------------
/**
 * The order's waiting list, ONE source for Overview's cards and the Changes badge (R-22; the dock does not read it, R-21): each blocker
 * of the production read (`headline.waiting.blockers[]`, its `ref` and `sub`) and each open yes of the order (the order read's
 * `openApprovals`, B-OP-020) is ONE row — who it waits on, since when, its words, its place (F-OO-202) and ONE door:
 *
 *   BRAND_REQUEST · REQUEST / COUNTER     Answer… (the ONE review window on this page, `?open=`) — an agreed or lapsed counter waits on us
 *   BRAND_REQUEST · PROBLEM               Reply in the thread (This order's conversation at the message it was raised with)
 *   BRAND_REQUEST · REPROMISE             Production › #dates — never drawn as such: Next dates draws the row with Decide… (F-OO-143)
 *   an open yes of the order              Confirm / Refuse… for an approver who did not ask; held for the asker; who decides (F-OP-101)
 *   APPROVAL of our counter-offer         Open… (F-OO-204: the ONE review window, `?open=`: our counter and Decide for <customer>)
 *   APPROVAL · PARTNER_TASK               Their turn (F-OO-204: what we asked the customer — it answers; no door of ours)
 *   DEPOSIT                               Record the payment (payments.record, the request open) or Money ›
 *   BRAND_PAUSE                           Lift the customer's pause… in place (F-OP-116: the shared Lift; no ref: Production › #holds)
 *   holds · quality · work                Production › #holds
 *   MATERIAL_SHORT · GATE                 Production › #dates
 *
 * Oldest first (a row with no known start last). Nothing here names another customer: every row is this order's own read.
 *
 * F-OO-202 (review F15; plan §9): each row is stamped with ONE place by the domain (`placeOf` keyed on kind + sub, `YES_PLACE` for an
 * open yes — B-OO-011): HOLD (Where it is now's strips), DATE (Next dates; a refused new date too, F3) or REQUEST (Requests & changes).
 * A kind this page does not know yet is a REQUEST: it stays on the card, never hidden.
 */
export type WaitingDoor =
  | { readonly kind: 'answer'; readonly requestId: string; readonly request: BrandRequest | null }
  | { readonly kind: 'reply'; readonly messageId: string | null }
  | { readonly kind: 'yes'; readonly task: OpenApproval }
  | { readonly kind: 'tab'; readonly tab: 'production' | 'money'; readonly anchor: string | null }
  /** F-OP-116: the customer's pause on a work order this reader reaches: "Lift the customer's pause…" (the shared Lift, F-OP-114). */
  | { readonly kind: 'lift'; readonly workOrderId: string }
  // ---- F-OO-204 (11-design §5.3, §5.4): no dead "Changes ›" door on what waits on the customer ----
  /** Our counter-offer still open: Open… the ONE review window (it shows our counter and "Decide for <customer>"); it only opens. */
  | { readonly kind: 'open'; readonly requestId: string; readonly request: BrandRequest | null }
  /**
   * What we asked the customer (a yes, an approval, a task on its portal): theirs to answer — "Their turn", no button. owr-buildc-ns3
   * (no-stops S3, lead 43's yes; the Owner 12-05 "the workflow must not stop"): on rows 9 / 10 (the design ask, a design proof, the
   * changed order: DECIDE_FOR_ASKS) `requestId` names it, and "Decide for <customer>…" records the answer they gave us by mail.
   */
  | { readonly kind: 'their'; readonly requestId?: string }
  // ---- end F-OO-204
  // ---- F-OC-102 (18-lead-settles L11): the customer said no to the order's latest revision while its wait still stands — it waits on
  // us (restore it as before, or change it again): its row opens the revision's own row in Changes › What changed (`#change-<id>`).
  | { readonly kind: 'refused'; readonly amendmentId: string }
  // ---- end F-OC-102
  // ---- owr-s2-f3 (P rec.js:498-532): P's doors — ONE plain button each, drawn only for who may (`none`: nothing drawn) ----
  /** "Open Production" · "Open Money" · "Open Files" · "Open Shipments" (P's tab doors; owr-s2-f3 row 14: Record a payment stays in Money). */
  | { readonly kind: 'go'; readonly tab: 'production' | 'money' | 'files' | 'shipments' | 'lines'; readonly anchor: string | null }
  /** The page's own windows: Send the design for approval · Print and start the work… · Print again… · Ship…. */
  | { readonly kind: 'act'; readonly act: WaitAct }
  /** A designer's floor ask: "Done — tell the worker…" (the design desk's answer, production.calls.answer). */
  | { readonly kind: 'floorDone'; readonly callId: string }
  /** A worker asks the designer and no designer is on the order: "Give it to <designer>" puts them on it, and the question is theirs. */
  | { readonly kind: 'giveDesigner'; readonly person: { readonly id: string; readonly name: string } }
  /** A draft or packed shipment of the order: "Open…" its row on Shipments. */
  | { readonly kind: 'shipment'; readonly shipmentId: string }
  /** No door for this reader (P: a door this reader may not use is not drawn). */
  | { readonly kind: 'none' }
  /** N14 (Session 3): a wait of the header's own list that has no row of its own here: the window's door for it. */
  | { readonly kind: 'wait'; readonly wait: OrderWait }
  // ---- end owr-s2-f3

/** owr-s2-f3: the windows a waiting row opens on the page (the band's own: S3's Print and Ship windows, Print again, the design's send). */
export type WaitAct = 'sendDesign' | 'printStart' | 'printAgain' | 'ship'

/** A row's words: the API's own (it + en), or the page's phrase (its `{customer}` and the request's kind as `{what}` filled in: rowWordsOf). */
export type WaitingWords =
  | { readonly kind: 'api'; readonly words: Words }
  | {
      readonly kind: 'phrase'
      readonly phrase: Phrase
      readonly requestKind?: string | null
      /** owr-s2-f3: a value that is itself a word of a catalogue (the floor's "designer", "Logo missing": `flow` = order-record-flow). */
      readonly nested?: Readonly<Record<string, { readonly ns: 'flow' | 'orders'; readonly key: string }>>
    }

export interface WaitingRow {
  readonly key: string
  /** The blocker's kind, or YES for an open yes of the order. */
  readonly kind: string
  readonly sub: string | null
  /** F-OP-301 (walk #1): the record it is about (the Changes tab names an approval we asked by its own question); null: none. */
  readonly ref: { readonly type: string; readonly id: string } | null
  readonly on: WaitingOn
  readonly since: string | null
  readonly words: WaitingWords
  readonly door: WaitingDoor
  /** F-OO-202: where the page shows it — HOLD: Where it is now · DATE: Next dates · REQUEST: Requests & changes (and the Changes tab). */
  readonly place: BlockerPlace
  // ---- F-OC-103 (B-OC-004): by when the customer answers, and what a portal task asks; absent: not read (an older answer) ----
  readonly due?: string | null
  readonly task?: { readonly kind: string; readonly label: string } | null
  // ---- end F-OC-103
  // ---- owr-s2-f3: P's row number (the order inside its group: P's rows first), P's "Still to do" group, and P's `turn` ----
  readonly p?: number
  /** `todo`: P's "Still to do" (print, a lost page, how it ships, a shipment) — the card's third group, before the accepted-change steps. */
  readonly group?: 'todo'
  /** Your turn: the row's door is this reader's (P waitingGroups `mine`). */
  readonly mine?: boolean
  // ---- end owr-s2-f3
  /** owr-s2-waits2 (L-6): P's icon of the row (./waits.ts waitIconOf reads it; absent: by its kind). */
  readonly icon?: WaitIcon
}

const HOLD_KINDS: ReadonlySet<string> = new Set(['BRAND_PAUSE', 'QUALITY_HOLD', 'NO_MOVE', 'NONCONFORMANCE', 'RELEASE_CHECK', 'SUBCONTRACT', 'CUSTOMER_MATERIAL'])
const DATE_KINDS: ReadonlySet<string> = new Set(['MATERIAL_SHORT', 'GATE'])

interface WaitingInputs {
  /** The customer's requests of this order as read (the review window's door needs the request); null: not read. */
  readonly requests: readonly BrandRequest[] | null | undefined
  /** The order's open requests for a yes (the order read's, B-OP-020). */
  readonly approvals: readonly OpenApproval[] | null | undefined
  /** May record a payment (payments.record). */
  readonly recordPayment: boolean
  /** owr-s2-f15dep: the order's deposit requests (the order read's chain): each open step waits on the customer. */
  readonly deposits?: readonly DepositRequest[] | null
  /** false: the reader reads no price; a payment that is open is said without its name or sum, and who knows more. */
  readonly readsPrices?: boolean
  /** The page's language (an open yes names its kind in it). */
  readonly locale: string
  // ---- owr-s2-f3: the facts P's rows come from (./waits.ts; absent: none read) and who may use each door (absent: no act, every tab) ----
  readonly facts?: WaitFacts | null
  readonly may?: Partial<WaitMay> | null
  // ---- end owr-s2-f3
  /** owr-s2-waits (L-5): the approvals we asked the customer, as read (id + kind: rows 9 / 10's place); absent or null: not read. */
  readonly asked?: readonly { readonly id: string; readonly kind: string }[] | null
}

type Blocker = Headline['waiting']['blockers'][number]

/**
 * owr-buildc-ns3 (no-stops S3): the asks of rows 9 / 10 the office may answer for the customer with the answer it gave by mail or on a
 * PDF — the order's design (ARTWORK), a design proof (PROOF: the OWN_WORD warning first) and the changed order (REVISED_ORDER: the same).
 * The server decides again (platform/approvals-out/override.ts); a concession or a signature is never decided for them.
 */
export const DECIDE_FOR_ASKS: readonly string[] = Object.freeze(['ARTWORK', 'PROOF', 'REVISED_ORDER'])

function doorOf(blocker: Blocker, inputs: WaitingInputs): WaitingDoor {
  const ref = blocker.ref ?? null
  // F-OC-102 (L11): a revision the customer said no to (the waiting read names the amendment), whatever kind the read calls it.
  if (ref?.type === 'SalesOrderAmendment' && blocker.on === 'US') return { kind: 'refused', amendmentId: ref.id }
  if (blocker.kind === 'BRAND_REQUEST') {
    if ((blocker.sub === 'REQUEST' || blocker.sub === 'COUNTER') && ref) return { kind: 'answer', requestId: ref.id, request: (inputs.requests ?? []).find((request) => request.id === ref.id) ?? null }
    if (blocker.sub === 'PROBLEM') return { kind: 'reply', messageId: ref?.messageId ?? null }
    return { kind: 'tab', tab: 'production', anchor: 'dates' }
  }
  // F-OO-204: our open counter-offer opens the ONE review window; anything else we asked the customer is theirs to answer.
  if (blocker.kind === 'APPROVAL' && ref?.type === 'OrderChangeRequest') return { kind: 'open', requestId: ref.id, request: (inputs.requests ?? []).find((request) => request.id === ref.id) ?? null }
  // owr-buildc-ns3 (no-stops S3): the design's and the changed order's ask (rows 9 / 10) carry their request for "Decide for <customer>…".
  if (blocker.kind === 'APPROVAL' && ref?.type === 'ApprovalRequest') {
    const asked = (inputs.asked ?? []).find((entry) => entry.id === ref.id)?.kind ?? null
    if (asked !== null && DECIDE_FOR_ASKS.includes(asked)) return { kind: 'their', requestId: ref.id }
  }
  if (blocker.kind === 'APPROVAL' || blocker.kind === 'PARTNER_TASK') return { kind: 'their' }
  // F-OP-116: the customer's pause is lifted in place (a work order the reader does not reach has no ref: Production › holds).
  if (blocker.kind === 'BRAND_PAUSE' && ref?.type === 'WorkOrder') return { kind: 'lift', workOrderId: ref.id }
  // F-PT-301 (10-design §6): each door lands where the thing is answered — the subcontractor's work on its work order's row, the
  // customer's goods and what we buy short on Materials.
  const place = PLACE_OF[blocker.kind]
  if (place) return { kind: 'tab', tab: 'production', anchor: place }
  if (DATE_KINDS.has(blocker.kind)) return { kind: 'tab', tab: 'production', anchor: 'dates' }
  return { kind: 'tab', tab: 'production', anchor: HOLD_KINDS.has(blocker.kind) ? 'holds' : null }
}
/** F-PT-301: the blockers whose door lands on another section of Production than Problems & holds. */
const PLACE_OF: Readonly<Record<string, string>> = Object.freeze({ SUBCONTRACT: 'work-orders', CUSTOMER_MATERIAL: 'materials', MATERIAL_SHORT: 'materials' })

function wordsOf(blocker: Blocker, inputs: WaitingInputs): WaitingWords {
  const api: WaitingWords = { kind: 'api', words: blocker.words }
  const request = blocker.ref ? ((inputs.requests ?? []).find((entry) => entry.id === blocker.ref!.id) ?? null) : null
  // F-OO-204: our open counter-offer, by the request it answers ("Our counter-offer: Change · line 20 · L 2 → 3"); never its fee.
  if (blocker.kind === 'APPROVAL' && blocker.ref?.type === 'OrderChangeRequest') return request ? { kind: 'phrase', phrase: phrase('waiting.counterOpen'), requestKind: request.kind } : api
  if (blocker.kind !== 'BRAND_REQUEST') return api
  // owr-s2-f3 (row 1): an open ask says P's words — "The customer asks: {what}" / "… to cancel the order" (./waits.ts pOfBlocker).
  // F-OO-204: an agreed or lapsed counter names the request too (its `{what}`).
  if (blocker.sub === 'COUNTER') return request?.counter?.state === 'AGREED' ? { kind: 'phrase', phrase: phrase('waiting.counterAgreed'), requestKind: request.kind } : request?.counter?.state === 'LAPSED' ? { kind: 'phrase', phrase: phrase('waiting.counterLapsed'), requestKind: request.kind } : api
  if (blocker.sub === 'PROBLEM') return { kind: 'phrase', phrase: phrase('waiting.problem') }
  if (blocker.sub === 'REPROMISE') return { kind: 'phrase', phrase: phrase('waiting.repromise') }
  return api
}

// ---- F-OO-202: the domain's place of a row (B-OO-011), never a web map of its own ----
const KNOWN_KINDS: ReadonlySet<string> = new Set<string>(BLOCKER_KINDS)
const YES_KINDS: ReadonlySet<string> = new Set<string>(ORDER_YES_KINDS)
/** A blocker's place: its kind and, for a customer request, its sub (a refused new date is a DATE); an unknown kind: a REQUEST. */
const blockerPlaceOf = (blocker: Blocker): BlockerPlace => (KNOWN_KINDS.has(blocker.kind) ? placeOf({ kind: blocker.kind as BlockerKind, sub: blocker.sub ?? null }) : 'REQUEST')
/** An open yes's place: the order's own yes and its credit hold stop the order (HOLD); an old change's yes is a REQUEST. */
const yesPlaceOf = (kind: string): BlockerPlace => (YES_KINDS.has(kind) ? YES_PLACE[kind as OrderYesKind] : 'REQUEST')
// ---- end F-OO-202

const byOldest = (a: WaitingRow, b: WaitingRow): number => (a.since === null ? 1 : 0) - (b.since === null ? 1 : 0) || (a.since ?? '').localeCompare(b.since ?? '')

export function waitingOf(read: Pick<OrderProduction, 'headline'> | null | undefined, inputs: WaitingInputs): WaitingRow[] {
  const blockers = read?.headline?.waiting.blockers ?? []
  const rows: WaitingRow[] = blockers.map((blocker, index) => ({
    key: `${blocker.kind}:${blocker.ref?.type ?? '-'}:${blocker.ref?.id ?? index}`,
    kind: blocker.kind,
    sub: blocker.sub ?? null,
    ref: blocker.ref ? { type: blocker.ref.type, id: blocker.ref.id } : null, // F-OP-301
    on: blocker.on,
    since: blocker.since,
    words: wordsOf(blocker, inputs),
    door: doorOf(blocker, inputs),
    place: blockerPlaceOf(blocker), // F-OO-202
    due: blocker.due ?? null, // F-OC-103
    task: blocker.task ?? null, // F-OC-103
  }))
  // An open yes of the order waits on us (an office person decides it): its own row with the yes in place.
  for (const task of inputs.approvals ?? []) {
    rows.push({ key: `YES:${task.taskId}`, kind: 'YES', sub: null, ref: null, on: 'US', since: task.requestedAt, words: { kind: 'phrase', phrase: phrase('waiting.yes', { kind: inputs.locale === 'en' ? task.kindLabel.en : task.kindLabel.it }) }, door: { kind: 'yes', task }, place: yesPlaceOf(task.kind) /* F-OO-202 */ })
  }
  // owr-s2-f15dep (the Owner's word 2026-12-03, "Follow the prototype": rec.js:458 an open deposit stops nothing; rec.js:519): each payment
  // step still open waits on the customer — "The deposit is open" / "The rest of the payment is open" ("… is part paid") — a request row,
  // never a hold. Its door: owr-s2-f3 (row 14) "Open Money" for who has the Money tab (Record a payment stays in Money).
  for (const request of inputs.deposits ?? []) {
    if (request.status !== 'OPEN') continue
    const step = request.stepKind === 'BEFORE_SHIPPING' ? 'rest' : 'deposit'
    const part = (request.paidAmount ?? 0) > 0 && (request.amount === undefined || (request.paidAmount ?? 0) < request.amount)
    rows.push({
      key: `${step === 'rest' ? 'REST' : 'DEPOSIT'}:${request.id}`,
      kind: step === 'rest' ? 'REST' : 'DEPOSIT',
      sub: null,
      ref: { type: 'DepositRequest', id: request.id },
      on: 'BRAND',
      since: request.createdAt,
      words: { kind: 'phrase', phrase: phrase(inputs.readsPrices === false ? 'waiting.payment' : `waiting.${step}.${part ? 'part' : 'open'}`) },
      // owr-s2-f3 (row 14; P rec.js:519 `toMoney`): "Open Money" (pOfBlocker below) — Record a payment stays in Money.
      door: { kind: 'tab', tab: 'money', anchor: 'payments' },
      place: 'REQUEST',
    })
  }
  // ---- owr-s2-f3 (F3a): today's rows that are P's take P's words and doors (pOfBlocker); P's other rows from the page's facts. ----
  // `recordPayment` (payments.record) is P's `turn` of an "I paid" notice.
  const may: WaitMay = { ...DEFAULT_WAIT_MAY, ...(inputs.may ?? {}), recordPayment: inputs.recordPayment }
  const askedKindOf = (row: WaitingRow): string | null => (row.ref?.type === 'ApprovalRequest' ? ((inputs.asked ?? []).find((entry) => entry.id === row.ref!.id)?.kind ?? null) : null) // owr-s2-waits (L-5)
  const all = [...rows.map((row) => pOfBlocker(row, may, row.door.kind === 'answer' ? row.door.request : null, askedKindOf(row))), ...(inputs.facts ? pWaitsOf(inputs.facts, may) : [])]
  // ---- end owr-s2-f3
  // Rows of the same start keep the read's order.
  return all.map((row, index) => ({ row, index })).sort((a, b) => byOldest(a.row, b.row) || a.index - b.index).map((entry) => entry.row)
}

/**
 * A row's words in the page's language: the API's own, or the phrase with the customer's name and the request's kind in words.
 * F-OO-204 (11-design §5.2): with `askWords`, a request the page read is said whole — its kind and each size asked old → new, as the
 * band notice says it ("<Customer> asks: Change · line 10 · M 40 → 36").
 */
export function rowWordsOf(
  row: Pick<WaitingRow, 'words' | 'door'>,
  say: {
    readonly t: (key: string, params?: Record<string, string | number>) => string
    readonly kindWords: (kind: string) => string
    readonly locale: string
    readonly customer: string
    readonly askWords?: (request: BrandRequest) => string
    /** owr-s2-f3: the order-record-flow words a P row names (the floor's "designer", "Logo missing"). */
    readonly flow?: (key: string, params?: Record<string, string | number>) => string
  },
): string {
  if (row.words.kind === 'api') return row.words.words[say.locale === 'en' ? 'en' : 'it']
  const { phrase: words, requestKind, nested } = row.words
  const request = row.door.kind === 'answer' || row.door.kind === 'open' ? row.door.request : null // F-OO-204
  const what = request && say.askWords ? say.askWords(request) : requestKind ? say.kindWords(requestKind) : null
  // owr-s2-f3: a value that is a word of its own catalogue, said first.
  const values = Object.fromEntries(Object.entries(nested ?? {}).map(([name, word]) => [name, word.ns === 'flow' ? (say.flow ? say.flow(word.key) : word.key) : say.t(word.key)]))
  return say.t(words.key, { ...(words.params ?? {}), customer: say.customer, ...(what !== null ? { what } : {}), ...values })
}

/**
 * "Requests & changes": Waiting on us N · Waiting on <Customer> N · Still to do N; "nothing" only when all three are empty.
 * F-OO-202: its two lists hold the REQUEST rows only — holds are Where it is now's, dates Next dates' — so the Changes badge, its dot
 * and the Changes tab (which read this card) count requests and Still to do, nothing twice (D8). F-OO-205: no "latest change" any
 * more (Changes › History tells it), so the card reads nothing of the order itself.
 */
export interface WaitingCard {
  readonly onUs: readonly WaitingRow[]
  readonly onCustomer: readonly WaitingRow[]
  /** owr-s2-f3: P's "Still to do" rows (print, a lost page, how it ships, a shipment), drawn first in Still to do. */
  readonly todo: readonly WaitingRow[]
  readonly still: readonly StillRowOf[]
  /** N14: what the page's header does not count (a hold, a return, the lines without a mockup …): said with its door, without a number. */
  readonly also: readonly WaitingRow[]
  readonly nothing: boolean
}

/** N14: a row stands for a wait when it names its record (a blocker's, a revision's, else the id its key ends with). */
const standsFor = (row: WaitingRow, { door }: OrderWait): boolean => row.ref?.id === door.id || (row.door.kind === 'refused' && row.door.amendmentId === door.id) || row.key.endsWith(`:${door.id}`)
/** … a question from the floor is named by its message here and by its task there. */
const asksTheSame = (row: WaitingRow, { kind }: OrderWait): boolean => kind === 'QUESTION' && row.kind === 'PARTNER_TASK' && row.task?.kind === 'ANSWER_MESSAGE'
const waitRowOf = (wait: OrderWait, on: 'US' | 'BRAND'): WaitingRow => ({
  key: `WAIT:${wait.kind}:${wait.door.id}`,
  kind: wait.kind,
  sub: null,
  ref: null,
  on,
  since: wait.since,
  words: { kind: 'api', words: wait.label },
  door: { kind: 'wait', wait },
  place: 'REQUEST',
  mine: on === 'US',
  icon: WAIT_ICON[waitFaceOf(wait.kind).icon] ?? 'hourglass',
})
const WAIT_ICON: Readonly<Record<string, WaitIcon>> = { image: 'image', swap: 'swap', file: 'file', truck: 'truck', money: 'bank', check: 'check', alert: 'alert', message: 'usercheck', task: 'usercheck' }

/**
 * N14 (owner round 2026-12-17, Session 3 PR 2; "One number everywhere"): with `waits` the two groups are the header's own list — each wait
 * with this page's row where one stands for it — and every other request row goes under `also`. null: an older read, as before.
 */
export function waitingCardOf(rows: readonly WaitingRow[], read: OrderProduction | null | undefined, waits: OrderWaits | null = null): WaitingCard {
  const requests = rows.filter((row) => row.place === 'REQUEST') // F-OO-202
  if (waits) {
    const { counted, rest } = countedRows([...waits.forYou, ...waits.onOther], requests.filter((row) => row.group !== 'todo'), standsFor, asksTheSame)
    const all = counted.map(({ wait, row }, index) => (row && wait.kind !== 'QUESTION' ? row : waitRowOf(wait, index < waits.forYou.length ? 'US' : 'BRAND')))
    const card = { onUs: all.slice(0, waits.forYou.length), onCustomer: all.slice(waits.forYou.length), todo: requests.filter((row) => row.group === 'todo').sort(byP), still: stillRowsOf(read), also: [...rest].sort(byP) }
    return { ...card, nothing: Object.values(card).every((group) => group.length === 0) }
  }
  // owr-s2-f3 (P rec.js:527 waitingGroups): P's rows first in each group, in P's order; every other row after them, oldest first.
  const onUs = requests.filter((row) => row.on === 'US' && row.group !== 'todo').sort(byP)
  const onCustomer = requests.filter((row) => row.on === 'BRAND').sort(byP)
  const todo = requests.filter((row) => row.group === 'todo').sort(byP)
  const still = stillRowsOf(read)
  return { onUs, onCustomer, todo, still, also: [], nothing: onUs.length === 0 && onCustomer.length === 0 && todo.length === 0 && still.length === 0 }
}

/**
 * R-22: the Changes tab's badge counts the card's own rows (waiting on us, on the customer, still to do) — never a second rule.
 * F-OO-202 (D8): the card's rows are requests now, so the badge is request rows + Still to do (SEED-SO-0002: 5 → 3).
 * owr-s2-f3 (P rec.js:57 `W.all.length`): + P's Still to do rows — the card, the badge, Open points and Changes say ONE number.
 */
export const changesBadgeOf = (card: Pick<WaitingCard, 'onUs' | 'onCustomer' | 'still'> & { readonly todo?: readonly WaitingRow[] }): number => card.onUs.length + card.onCustomer.length + (card.todo ?? []).length + card.still.length

/**
 * N14 (owner round 2026-12-17, Session 3; "One number everywhere"): the order page's ONE number — the Changes tab's badge, the Asks &
 * changes card's count and the Where card's "Open". With the order's own waits (the header's list): those for this reader, else those
 * on the other side — "Still to do" and "Also open" are no waits. An older read without them: the card's own rows (changesBadgeOf).
 */
export const orderNumberOf = (waits: OrderWaitCounts | null, card: Parameters<typeof changesBadgeOf>[0] | null): number | null =>
  waits ? oneNumberOf(waits) : card ? changesBadgeOf(card) : null // next round B1 (Q3 = A): the ONE helper of both doors

/** The shipment that holds the ready pieces and has not left; null: none, or some ready piece stands on no shipment yet (then somebody still chooses how it ships). */
export function openShipmentOf(order: { readonly progress: { readonly readyNow?: number | null | undefined }; readonly chain: { readonly shipments: readonly { readonly number: string; readonly status: string }[] } }): { readonly number: string; readonly packed: boolean } | null {
  if ((order.progress.readyNow ?? 0) > 0) return null
  const open = order.chain.shipments.find((shipment) => shipment.status === 'PACKED') ?? order.chain.shipments.find((shipment) => shipment.status === 'DRAFT') ?? null
  return open ? { number: open.number, packed: open.status === 'PACKED' } : null
}

/** An order of which some pieces left: how many, how many are still here (what was closed short comes no more), and whether some of those can go now. Null: none is here. */
export function partlyGoneOf(progress: { readonly ordered: number; readonly shipped: number; readonly released: number; readonly closedShort: number }): { readonly left: number; readonly still: number; readonly here: 'READY' | 'MAKING' } | null {
  const still = progress.ordered - progress.closedShort - progress.shipped
  return still > 0 ? { left: progress.shipped, still, here: progress.released > progress.shipped ? 'READY' : 'MAKING' } : null
}

/** How many pieces are through each of the last steps, of how many. */
export interface StepsThrough {
  readonly QUALITY: number
  readonly PACKED: number
  readonly SHIPPED: number
  readonly of: number
}
/**
 * An order of which only some pieces left: a step is done when all its pieces are through it, and says how many are until then. What Quality
 * released; what left, with what stands on a packed shipment (not while another one is still open: nobody knows then how many are packed).
 */
export function stepsThroughOf(order: { readonly progress: Parameters<typeof partlyGoneOf>[0] & { readonly planned?: number | null | undefined }; readonly chain: { readonly shipments: readonly { readonly status: string }[] } }): StepsThrough | null {
  const gone = partlyGoneOf(order.progress)
  if (!gone || gone.left === 0) return null
  const of = gone.left + gone.still
  const open = order.chain.shipments.filter((shipment) => shipment.status === 'DRAFT' || shipment.status === 'PACKED')
  const packed = open.length > 0 && open.every((shipment) => shipment.status === 'PACKED') ? (order.progress.planned ?? 0) : 0
  const most = (count: number): number => Math.min(of, Math.max(gone.left, count))
  return { QUALITY: most(order.progress.released), PACKED: most(gone.left + packed), SHIPPED: gone.left, of }
}

/**
 * "Open points": what somebody asked (the number of Changes), the steps still to do, what is open beside them, and what the first print waits
 * for — each once: the print itself is not counted beside the points that stop it, nor a missing price or the sizes that come later twice.
 */
export function openPointsOf(asked: number | null, card: { readonly todo: readonly { readonly kind: string }[]; readonly still: readonly unknown[]; readonly also: readonly { readonly kind: string }[]; readonly onUs?: readonly { readonly kind: string }[] } | null, before: Pick<BeforePrint, 'rows' | 'stops'> | null | undefined): number | null {
  if (asked === null || card === null) return asked
  const steps = [...card.todo, ...card.also]
  const priceSaid = [...steps, ...(card.onUs ?? [])].some((row) => row.kind === 'NO_PRICE')
  const linesSaid = steps.some((row) => row.kind === 'LINES_WAIT')
  const print = (before?.rows ?? []).filter((row) => !(row.code === 'PRICE' && priceSaid) && !(row.code === 'SIZES_TO_FOLLOW' && linesSaid)).length
  return asked + steps.filter((row) => !(row.kind === 'NOT_PRINTED' && print > 0)).length + card.still.length + print
}

/** A row of the card that waits on THIS reader: a yes they decide, a request their team answers, a P row whose door is theirs (P `turn`). */
export const mineRowOf = (row: WaitingRow): boolean => row.mine === true || (row.door.kind === 'yes' && yesDoorOf(row.door.task).kind === 'decide') || (row.door.kind === 'answer' && !!row.door.request && waitsForMe(row.door.request))

/**
 * F-OP-117 (10-order-page §6): the Changes tab's dot — one of the card's rows waits on THIS reader: a yes they decide, a request
 * their team answers, a Still to do row that is their turn (owr-s2-f3: or a P row whose door is theirs).
 */
export function changesDotOf(card: Pick<WaitingCard, 'onUs' | 'still'> & { readonly todo?: readonly WaitingRow[] }): boolean {
  if (card.still.some((row) => row.mayAct)) return true
  return card.onUs.some(mineRowOf) || (card.todo ?? []).some(mineRowOf)
}
/** owb-of-lm2 (prototype rec.js waitingGroups `mine`): how many rows of the card are this reader's turn (the dot's rows, counted). */
export function changesMineOf(card: Pick<WaitingCard, 'onUs' | 'still'> & { readonly todo?: readonly WaitingRow[] }): number {
  return card.still.filter((row) => row.mayAct).length + card.onUs.filter(mineRowOf).length + (card.todo ?? []).filter(mineRowOf).length
}
// ---- end F-OP-103

// ---- F-OP-301 (walk #1, #2, #3; plan N1 "Waiting": the header, the card and the Changes badge use the same list) -----------------
/**
 * The ONE call every reader of the waiting list makes — Overview's cards, the Changes badge and dot, and the Changes tab's "Waiting on
 * us" / "Waiting on the customer" — so they cannot disagree (the walk saw badge 4, Overview 3 + 1, Changes 1 and "Nothing waits on the
 * customer" on one order). While the production read is not in, nothing is claimed (`loading`: never "Nothing waits" before it); a
 * failed read says so. No production read on the page at all (a design case): the order's own open yes only.
 * F-OO-202: the same call hands each section its own rows by their place — `card` the requests (Requests & changes, the badge, the
 * Changes tab), `holds` Where it is now's (its strips group them, F-OO-104), `dates` Next dates' — each row in exactly one of them.
 */
export type WaitingState =
  | { readonly status: 'loading' }
  | { readonly status: 'failed'; readonly problem: string }
  | { readonly status: 'ready'; readonly rows: readonly WaitingRow[]; readonly card: WaitingCard; readonly holds: readonly WaitingRow[]; readonly dates: readonly WaitingRow[] }

interface WaitingPage {
  readonly production?: ProductionState | null
  readonly requests?: { readonly value: readonly BrandRequest[] | null } | null
  readonly can: { readonly recordPayment: boolean } & Partial<Pick<OrderAbilities, 'manage' | 'margin' | 'price' | 'viewPayments' | 'viewOwn' | 'viewWorkOrders' | 'holdWork' | 'printStart' | 'createShipment' | 'planShipping' | 'answerFloor'>>
  // ---- owr-s2-f3: the page's other reads P's rows come from (absent or not read: no row of theirs) ----
  readonly flow?: Pick<OrderFlowModel, 'legs' | 'design' | 'notices' | 'baskets'> | null
  readonly floorAsks?: { readonly asks: { readonly value: readonly FloorAsk[] | null } } | null
  readonly files?: { readonly read: { readonly asks?: readonly FileAsk[]; readonly fromCustomer?: readonly CustomerOwnAsk[] } | null; readonly problem: string | null } | null
  readonly links?: LinksModel | null
  // ---- end owr-s2-f3
  /** owr-s2-waits (L-5): the approvals we asked the customer (partners.approvals.view; the row of each says its kind). */
  readonly askedOfCustomer?: { readonly value: readonly { readonly id: string; readonly kind: string }[] | null } | null
  /** N14: what the header counts (the order read's `waits`). */
  readonly page?: { readonly waits: { readonly rows: OrderWaits | null } } | null
  /** What the first print waits for: the row of the print says it. */
  readonly beforePrint?: BeforePrint | null
}

/** owr-s2-f3: what the order read gives P's rows (each part optional: a design case's or an older caller's order lacks it). */
type WaitingOrder = Pick<Order, 'openApprovals'> & {
  readonly chain?: Pick<Order['chain'], 'depositRequests'> & Partial<Pick<Order['chain'], 'printedAt' | 'shipments'>>
  readonly status?: Order['status']
  readonly progress?: Pick<Order['progress'], 'shipped' | 'ordered' | 'readyNow'>
  readonly lines?: Order['lines']
  readonly depositRequired?: Order['depositRequired']
}

/**
 * owr-s2-f3 (F3a): the facts and the doors of P's rows from what the page read — the order, the production read's hold, the flow's
 * reads (design, notices, legs, baskets), the floor's asks, the files read's asks and the order's complaints and returns.
 */
function waitFactsOf(order: WaitingOrder, page: WaitingPage, read: OrderProduction | null, locale: string): { readonly facts: WaitFacts; readonly may: Partial<WaitMay> } {
  const flow = page.flow ?? null
  const headline = read?.headline ?? null
  const note = headline?.holdNotes?.[0] ?? null
  const hold = headline?.holds?.[0] ?? null // an older read (or a design case) may lack the hold's parts
  const files = page.files && !page.files.problem ? page.files.read : null
  const links = page.links?.state === 'ready' ? page.links.links : null
  const life = order.status && order.progress ? lifeOfOrder({ status: order.status, progress: order.progress }, flow?.legs ?? null).life : null
  const facts: WaitFacts = {
    life,
    status: order.status ?? null,
    ...(order.chain && 'printedAt' in order.chain ? { printedAt: order.chain.printedAt ?? null } : {}),
    readyNow: order.progress?.readyNow ?? null,
    print: page.beforePrint ? { stops: page.beforePrint.stops, next: printIsNext(page.beforePrint) } : null,
    lines: order.lines ?? null,
    shipments: order.chain?.shipments ?? null,
    hold: headline ? { held: !!headline.held, why: note?.note ?? (hold ? say(hold.words, locale) : null), since: note?.since ?? hold?.since ?? null } : null,
    design: flow ? { state: flow.design.state, reads: !!flow.design.reads } : null,
    floorAsks: page.floorAsks?.asks.value ?? null,
    fileAsks: files?.asks ?? null,
    fromCustomer: files?.fromCustomer ?? null,
    notices: flow?.notices.rows ?? null,
    complaints: links?.complaints ?? null,
    returns: links?.returns ?? null,
    legs: flow?.legs ?? null,
    lostPages: flow?.baskets ? flow.baskets.filter((entry) => entry.card.flags?.problem?.typeCode === 'PAPER').map((entry) => ({ bundleId: entry.card.bundleId, basket: entry.card.code ? basketNameOf(entry.card.code) : (entry.card.label ?? '') })) : null,
  }
  const can = page.can
  const tabs = recordTabs({ ...can, margin: !!can.margin, viewOwn: can.viewOwn, viewWorkOrders: !!can.viewWorkOrders }, order)
  const may: Partial<WaitMay> = {
    production: tabs.includes('production'),
    money: tabs.includes('money'),
    shipments: tabs.includes('shipments'),
    holdWork: !!can.holdWork,
    sendDesign: !!flow?.design.may,
    answerFloor: !!can.answerFloor,
    prices: !!can.price, // owr-s2-waits2 (L-7)
    hearsWaits: hearsMoneyOf(can, order),
    setPrice: !!can.price && !!can.manage, // owr-s2-waits2 (L-7): P's `turn` otto
    manage: !!can.manage,
    print: !!can.printStart,
    printAgain: !!order.status && printAgainShownOf({ status: order.status, printedAt: order.chain?.printedAt ?? null }, !!can.printStart),
    ship: !!can.createShipment || !!can.planShipping,
  }
  return { facts, may }
}

// Z02 cleanup (W08's note): the call reads the order's open yeses only (the amendments left the card with F-OO-205).
export function orderWaitingOf(order: WaitingOrder, page: WaitingPage, locale: string): WaitingState {
  const state = page.production ?? null
  if (state?.status === 'loading') return { status: 'loading' }
  if (state?.status === 'failed') return { status: 'failed', problem: state.problem }
  const read = readOf(state)
  const p = waitFactsOf(order, page, read, locale) // owr-s2-f3
  const rows = waitingOf(read, { requests: page.requests?.value ?? null, approvals: order.openApprovals, recordPayment: page.can.recordPayment, deposits: hearsMoneyWaits(page.can) || page.can.price === undefined ? (order.chain?.depositRequests ?? null) : null, readsPrices: page.can.price !== false, locale, facts: p.facts, may: p.may, asked: page.askedOfCustomer?.value ?? null })
  const card = waitingCardOf(rows, read, page.page?.waits.rows ?? null) // F-OO-205: no latest change
  // F-OO-202: oldest first in each place, as in the list (no folding here: F-OO-104 groups the holds into one strip per kind).
  return { status: 'ready', rows, card, holds: rows.filter((row) => row.place === 'HOLD'), dates: rows.filter((row) => row.place === 'DATE') }
}
// ---- end F-OP-301

// ── end F-SA-233
