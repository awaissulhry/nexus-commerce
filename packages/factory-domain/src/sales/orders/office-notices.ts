import type { ApprovalDecision, ApprovalKind } from '../../approvals-out/kinds'
import type { MessageKey } from '../../notifications/rules'
import type { PartnerTaskKind } from '../../portal/tasks/kinds'
import { approvalOfficeNotice, noticeRequestIds, type OfficeNotice } from '../../production-brand/office-notices'

/**
 * owr-s3-asks (Owner round 2026-12-17, N14 "The asks that break", items 2, 4, 5 and 8) — the office hears a customer's answer, pure:
 * which office notice an act of a customer on one of its orders makes. The API's fan-out rule (apps/factory-api
 * platform/notifications/rules/customer-answers.ts) reads the records and decides who is told (who may act on the customer's orders:
 * orders.manage over its company and customer, and the office person who asked; "I paid": who records payments and sees prices):
 *
 *   approval_request.answered     the answers production's own notices leave out (production-brand/office-notices
 *                                 approvalOfficeNotice is null: the two never tell one answer twice): a design (ARTWORK, PROOF), a
 *                                 changed order (REVISED_ORDER), a price for one order (ORDER_PRICE), a sample that is no production round, a colour, a leather
 *   payment_notice.sent           "I paid": it waits for our answer
 *   quote.accepted                yes to our quote, when something holds its order back: the order waits for us
 *   partner_task.closed           the customer marked done what an office person asked it by hand
 *   customer_file_ask.asked       the customer asks us for a file, or asks again for one
 *   customer_file_ask.withdrawn   next round PR-11b (D3 = A): the customer cancelled that ask — its notice is settled (no line of its own)
 *
 * Never an amount, a person of the customer or a word it typed: the customer's name and our order's number only.
 */

const notice = (key: MessageKey, category: OfficeNotice['category']): OfficeNotice => Object.freeze({ key, category })

type Answers = Readonly<Record<ApprovalDecision, MessageKey>>

const DESIGN: Answers = { APPROVED: 'notifications.orders.customerApprovedDesign', APPROVED_WITH_CHANGES: 'notifications.orders.customerApprovedDesignChanges', REFUSED: 'notifications.orders.customerRefusedDesign' }

/** The sentences of an answer, by what was asked. A changed order is accepted or refused (never "with changes"). */
export const ANSWER_OFFICE_KEYS = Object.freeze({
  ARTWORK: DESIGN,
  PROOF: DESIGN,
  REVISED_ORDER: { APPROVED: 'notifications.orders.customerAcceptedChange', APPROVED_WITH_CHANGES: 'notifications.orders.customerAcceptedChange', REFUSED: 'notifications.orders.customerRefusedChange' },
  // A price for one order is accepted or found too high (never "with changes").
  ORDER_PRICE: { APPROVED: 'notifications.orders.customerAcceptedPrice', APPROVED_WITH_CHANGES: 'notifications.orders.customerAcceptedPrice', REFUSED: 'notifications.orders.customerRefusedPrice' },
  SAMPLE: { APPROVED: 'notifications.orders.customerApprovedSample', APPROVED_WITH_CHANGES: 'notifications.orders.customerApprovedSampleChanges', REFUSED: 'notifications.orders.customerRefusedSample' },
  COLOUR: { APPROVED: 'notifications.orders.customerApprovedColour', APPROVED_WITH_CHANGES: 'notifications.orders.customerApprovedColourChanges', REFUSED: 'notifications.orders.customerRefusedColour' },
  LEATHER: { APPROVED: 'notifications.orders.customerApprovedLeather', APPROVED_WITH_CHANGES: 'notifications.orders.customerApprovedLeatherChanges', REFUSED: 'notifications.orders.customerRefusedLeather' },
} as const satisfies Readonly<Partial<Record<ApprovalKind, Answers>>>)

type ToldKind = keyof typeof ANSWER_OFFICE_KEYS
const isToldKind = (kind: ApprovalKind): kind is ToldKind => Object.hasOwn(ANSWER_OFFICE_KEYS, kind)

/** The sentences that tell a decision of the customer (the person's matrix row "approval decided"). */
export const ANSWER_DECIDED_KEYS: readonly MessageKey[] = Object.freeze([...new Set(Object.values(ANSWER_OFFICE_KEYS).flatMap((answers: Answers) => Object.values(answers)))])

/**
 * The notice of an answered approval request, or null: production's own notice tells it (a production sample round, a fabric, a trim,
 * a refused new date), or it is not one of these kinds. `sampleKind`: the round's kind when the request is about a sample round.
 */
export function answerOfficeNotice(request: { readonly kind: ApprovalKind; readonly recordType: string; readonly sampleKind: string | null; readonly status: ApprovalDecision }): OfficeNotice | null {
  if (!isToldKind(request.kind) || approvalOfficeNotice(request) !== null) return null
  return notice(ANSWER_OFFICE_KEYS[request.kind][request.status], 'APPROVAL')
}

/** "I paid": the office answers it (recorded, or not found). */
export const PAID_OFFICE_KEY = 'notifications.orders.customerPaid' satisfies MessageKey
export const paidOfficeNotice = (): OfficeNotice => notice(PAID_OFFICE_KEY, 'ASSIGNMENT')

/** Yes to our quote, and its order waits: it is made by hand, on the quote. */
export const YES_WAITS_OFFICE_KEY = 'notifications.orders.customerSaidYes' satisfies MessageKey
export const yesWaitsOfficeNotice = (): OfficeNotice => notice(YES_WAITS_OFFICE_KEY, 'ASSIGNMENT')

/** The customer's ask for a file: the first time, or again. */
export const FILE_ASK_OFFICE_KEYS = Object.freeze({ first: 'notifications.orders.customerAskedFile', again: 'notifications.orders.customerAskedFileAgain' } as const satisfies Readonly<Record<'first' | 'again', MessageKey>>)
export const fileAskOfficeNotice = (again: boolean): OfficeNotice => notice(again ? FILE_ASK_OFFICE_KEYS.again : FILE_ASK_OFFICE_KEYS.first, 'ASSIGNMENT')

// ---- next round PR-11b (the Owner's answer D3 = A, 2026-12-18): after a customer cancels its ask for a file, the office bell goes down by
// 1 — the ask's own notice is settled (done), as production's asks are (production-brand/office-notices askNoticeSettled). File asks have
// no "withdrew" line: nothing new is told. Pure here; the API's fan-out (rules/customer-answers.ts `settles`) reads and writes.

/** The words of a file ask's notice and the ask it tells (`requestIds`: its own id, as an ask of production names its requests). */
export const fileAskNoticeParams = (customer: string, askId: string): { readonly customer: string; readonly requestIds: string[] } => ({ customer, requestIds: [askId] })

/** Does the cancelled ask `askId` settle this file-ask notice? Only the notice that names it; one made before asks were named: never. */
export const fileAskNoticeSettled = (params: unknown, askId: string): boolean => noticeRequestIds(params)?.includes(askId) ?? false
// ---- end PR-11b

/** What an office person asked by hand, marked done by the customer: a document, measurements, an answer — anything else in general words. */
export const TASK_DONE_OFFICE_KEYS = Object.freeze({
  UPLOAD_DOCUMENT: 'notifications.orders.customerSentDocument',
  SEND_MEASUREMENTS: 'notifications.orders.customerSentMeasurements',
  ANSWER_MESSAGE: 'notifications.orders.customerAnsweredMessage',
} as const satisfies Readonly<Partial<Record<PartnerTaskKind, MessageKey>>>)
export const TASK_DONE_OFFICE_KEY = 'notifications.orders.customerDidTask' satisfies MessageKey
export const taskDoneOfficeNotice = (kind: PartnerTaskKind): OfficeNotice => notice(Object.hasOwn(TASK_DONE_OFFICE_KEYS, kind) ? TASK_DONE_OFFICE_KEYS[kind as keyof typeof TASK_DONE_OFFICE_KEYS] : TASK_DONE_OFFICE_KEY, 'FOLLOWING')
