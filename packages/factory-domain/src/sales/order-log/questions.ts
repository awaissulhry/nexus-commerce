import { KIND_RULES, type ApprovalKind } from '../../approvals-out/kinds'
import type { OrderLogAction } from './faces'

/**
 * What we ask the customer about an order (an ApprovalRequest: the design, a sample, a new date, the price), as rows of the order's log: who asked, the
 * customer's yes or no, a yes that we wrote down for them, one that was taken back and why, and one that counts again. Each act stands once in the
 * audit, on the question itself. The office reads them; no other door does (./build). Pure.
 */

/** The audit record of a question. */
export const QUESTION_RECORD = 'ApprovalRequest'
/** The office's answer to a change the customer asked for is asked as a question too; its asking is written on the order. */
export const COUNTER_ASKED_ACTION = 'orders.changeRequestCountered'

/**
 * The acts of a question that the log says, by their audit action. One more is known by what it did: a question goes back with whatever ended it (its own
 * press, a cancelled order, a newer question), so its action is of many names and its status says it (`isTakenBack`). What is not here (an answer
 * that waits for its Undo, a colleague asked, a receipt) is no row of the log.
 */
export const QUESTION_ACTIONS = ['partners.approvals.ask', 'approvalsOut.answer', 'approvalsOut.decideForParty', 'approvalsOut.reverse', 'approvalsOut.undoReverse'] as const
const STATUS_TAKEN_BACK = 'WITHDRAWN'
/** Where the row of a question that was taken back says so: in `after`. */
export const TAKEN_BACK_PATH = { path: ['status'], equals: STATUS_TAKEN_BACK } as const

interface ActRow {
  readonly action: string
  readonly recordType: string
  readonly recordId: string
  readonly after: unknown
}
const field = (value: unknown, name: string): unknown => (value !== null && typeof value === 'object' ? (value as Record<string, unknown>)[name] : undefined)

/** The question a row of the audit is about, or null: the row is about no question. */
export function questionIdOf(row: ActRow): string | null {
  if (row.recordType === QUESTION_RECORD) return row.recordId
  const asked = row.action === COUNTER_ASKED_ACTION ? field(row.after, 'approvalRequestId') : null
  return typeof asked === 'string' ? asked : null
}

/** The word of a question's row; null: the log does not say it. */
export function questionActOf(row: ActRow): OrderLogAction | null {
  if (row.recordType !== QUESTION_RECORD) return row.action === COUNTER_ASKED_ACTION ? 'CUSTOMER_ASKED' : null
  const status = field(row.after, 'status')
  switch (row.action) {
    case 'partners.approvals.ask':
      return 'CUSTOMER_ASKED'
    case 'approvalsOut.answer':
      return status === 'APPROVED' ? 'CUSTOMER_SAID_YES' : status === 'APPROVED_WITH_CHANGES' ? 'CUSTOMER_SAID_YES_CHANGES' : status === 'REFUSED' ? 'CUSTOMER_SAID_NO' : 'CUSTOMER_ANSWERED'
    case 'approvalsOut.decideForParty':
      return status === 'REFUSED' ? 'CUSTOMER_NO_WRITTEN' : 'CUSTOMER_YES_WRITTEN'
    case 'approvalsOut.reverse':
      return 'CUSTOMER_ANSWER_TAKEN_BACK'
    case 'approvalsOut.undoReverse':
      return 'CUSTOMER_ANSWER_COUNTS'
    default:
      return status === STATUS_TAKEN_BACK ? 'QUESTION_TAKEN_BACK' : null
  }
}

/** The name somebody typed to sign an answer: who came by a link has no account that names them. */
export function signedBy(row: ActRow): string | null {
  const name = row.recordType === QUESTION_RECORD && row.action === 'approvalsOut.answer' ? field(row.after, 'typedName') : null
  return typeof name === 'string' && name.trim() !== '' ? name.trim() : null
}

/** Whether the words of such a question can hold an amount: the price, a changed order, a fee for a change. */
export const tellsOfMoney = (kind: ApprovalKind): boolean => KIND_RULES[kind].price || kind === 'COUNTER_OFFER'

/**
 * A question as the API read it for ONE person. That it was asked and what became of it is for everybody who reads the order; its words have a right of
 * their own (the list of approvals has the same), and a factory designer reads of an answer what the office passed on.
 */
export interface QuestionRead {
  readonly kind: ApprovalKind
  /** The order's line it is about; null: the whole order. */
  readonly line: number | null
  /** What was asked, in its words; null: not for this person. */
  readonly question: string | null
  /** The customer's own words on it; null: none, or not for this person. */
  readonly answer: string | null
  /** This person reads what the office typed at its acts: why it answered for the customer, why it took an answer back. */
  readonly why: boolean
  readonly open: boolean
}

/** A question as a row of the log says it. */
export interface LogQuestion {
  readonly kind: ApprovalKind
  readonly line: number | null
  /** What was asked, in its words; null: they can hold an amount and this person reads none. */
  readonly words: string | null
  /** Nobody answered it yet: it still waits for the customer. */
  readonly open: boolean
}

const WORDS_MOST = 200
const short = (words: string | null): string | null => {
  const said = (words ?? '').trim().replace(/\s+/g, ' ')
  return said === '' ? null : said.length > WORDS_MOST ? `${said.slice(0, WORDS_MOST - 1).trimEnd()}…` : said
}

export const questionSaid = (read: QuestionRead, readsPrices: boolean): LogQuestion => ({ kind: read.kind, line: read.line, words: tellsOfMoney(read.kind) && !readsPrices ? null : short(read.question), open: read.open })

/**
 * Why, on a question's row: what the office typed at the act, else on an answer the customer's own words, each where this person reads it. Without the
 * right to prices none that can hold an amount.
 */
export function questionReason(row: ActRow & { readonly reason: string | null }, read: QuestionRead, readsPrices: boolean): string | null {
  if (tellsOfMoney(read.kind) && !readsPrices) return null
  if (row.reason) return read.why ? row.reason : null
  return (row.action === 'approvalsOut.answer' || row.action === 'approvalsOut.decideForParty') && read.answer ? short(read.answer) : null
}
