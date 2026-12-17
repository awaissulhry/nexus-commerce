import type { ApiClient } from '../../../lib/api/client'
import { floorQuestionsSchema, type FloorQuestion } from '../../../lib/chat-panel/bridge/schemas'
import { askerOf, questionTarget } from '../../../lib/chat-panel/bridge/model'
import type { Translate } from '../../../lib/i18n/messages'
import type { WaitingPage, WaitingRow } from './api'
import type { Phrase } from './model'

/**
 * Session 5 of the Owner round 2026-12-17 (N24) — the floor's QUESTIONS in "Customer replies", the office's one waiting list: a question
 * a floor person marked in "Floor · everybody", a team's room, a basket's chat or a chat with the customer, until a person of the office
 * answers it (GET /threads/floor-questions, oldest first). They stand before the customers' conversations; a chat (no page of its own)
 * opens in the office's chat panel. Never on a customer's own list: a question belongs to no customer.
 */
export function listFloorQuestions(api: ApiClient, query: { companyId?: string | null }, options: { signal?: AbortSignal } = {}): Promise<FloorQuestions> {
  return api.get('/threads/floor-questions', { query: { companyId: query.companyId ?? undefined, limit: 100 }, schema: floorQuestionsSchema, signal: options.signal })
}
/**
 * Do the floor's questions stand in this list? Only where nothing narrows it: not on a customer's own tab (`locked`), not with a customer
 * asked (one or several), not with any other term of the filter bar (`bar`) — a question has no customer, so a narrowed list never shows one.
 */
export const floorQuestionsIn = (ask: { readonly partyId?: string | null; readonly partyIds?: readonly string[]; readonly bar: string }, locked: boolean): boolean => !locked && !ask.partyId && !ask.partyIds?.length && ask.bar === ''

export interface FloorQuestions {
  readonly rows: readonly FloorQuestion[]
  readonly count: number
  readonly complete: boolean
}

/** A row of "Customer replies": a conversation of a customer, or (`question`) a question of the floor. */
export type ReplyRow = WaitingRow & { readonly question?: true }

const NO_CUSTOMER = { id: '', code: '', name: '' }

export function questionRowOf(question: FloorQuestion, t: Translate): ReplyRow {
  return {
    recordType: question.recordType,
    recordId: question.recordId,
    label: questionTarget(question, t).label,
    companyId: question.companyId ?? null,
    party: NO_CUSTOMER,
    lastMessage: { id: question.messageId, at: question.at, channel: 'APP', authorName: askerOf(question, t), excerpt: question.excerpt },
    waiting: { since: question.at, workingMinutes: question.minutes, calendar: false, amber: false, thresholdDays: 0 },
    question: true,
  }
}

/** The floor's questions first (someone stands at a machine and waits), then the customers' conversations. null: not read yet. */
export function replyRowsOf(waiting: WaitingPage | null | undefined, questions: FloorQuestions | null | undefined, t: Translate): ReplyRow[] | null {
  if (!waiting) return null
  return [...(questions?.rows ?? []).map((question) => questionRowOf(question, t)), ...waiting.rows]
}

/** A chat can hold more than one question, and a customer's line: the question's message tells the rows apart. */
export const replyRowId = (row: ReplyRow): string => (row.question ? `question:${row.lastMessage.id}` : `${row.recordType}:${row.recordId}`)

/** The chats without a page of their own: they open in the office's chat panel. */
export const opensInPanel = (recordType: string): boolean => recordType === 'ChatGroup' || recordType === 'FloorRoom' || recordType === 'TeamRoom'

/** How long a question waits, on the clock ("25 min", "3 h", "2 d"). */
export function askedFor(minutes: number): Phrase {
  const whole = Math.max(0, Math.round(minutes))
  if (whole < 60) return { key: 'time.minutes', params: { n: whole } }
  return whole < 24 * 60 ? { key: 'replies.askedHours', params: { n: Math.floor(whole / 60) } } : { key: 'replies.askedDays', params: { n: Math.floor(whole / (24 * 60)) } }
}
