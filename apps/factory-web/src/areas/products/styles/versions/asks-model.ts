import { CHANGE_LIMITS, type ChangeRequestStatus } from '@nexus/factory-domain/product/changes/rules'
import type { CreateRequestBody } from '@nexus/factory-domain/product/changes/contracts'
import type { RequestRow } from '../../changes/api'
import { personPhrase, raisedByPhrase, rowOfRequest, type Phrase } from '../../changes/model'
import type { Read } from './model'

/**
 * owr-s4-8 step 3 (G4, walks 64 and 66; design prototype prod.js prodChanges) — "Changes asked" on Versions & changes, pure: who reads,
 * asks and marks; the style's asks as rows (the words, who and when, Open / Done); "What must change?" → "Ask for the change" (the change
 * ask's reason field, S4 lead: one field as the design); "Mark as done" (lead 68's answer 3: only for people who hold today's change
 * right — product.changes.manage — mapped to today's transition: OPEN / IN_REVIEW → ACCEPTED; no new right, no new status; DONE stays
 * the change order's release). A change request names people by id only: a row says "You" / "A colleague", as Products › Changes does.
 */

// ---- who may do what ---------------------------------------------------------------------------------------------------------

export interface AsksCan {
  /** Read the style's change requests (product.changes.view). */
  view: boolean
  /** Ask for a change from the office (product.changes.request). */
  request: boolean
  /** Today's change right (product.changes.manage): triage a request — "Mark as done" moves it to ACCEPTED. */
  manage: boolean
}

export function asksCan(permissions: readonly string[]): AsksCan {
  const held = new Set(permissions)
  return { view: held.has('product.changes.view'), request: held.has('product.changes.request'), manage: held.has('product.changes.manage') }
}

// ---- the tab's part ------------------------------------------------------------------------------------------------------------

/** The field and the request's title share one limit (the design's field: 200 characters; CHANGE_LIMITS.title). */
export const ASK_MAX = CHANGE_LIMITS.title

export interface StyleAsks {
  rows: readonly RequestRow[]
  /** The list read whole (the API stops at its limit). */
  complete: boolean
}

export interface AsksModel {
  can: AsksCan
  /** The person reading (a row's "You" / "A colleague"; one's own ask is never marked done by oneself). */
  me: string
  /** The style's change requests; idle without the read right. `problem` is a key of products-changes. */
  part: Read<StyleAsks>
  /** What is typed in "What must change?". */
  text: string
  /** The field's problem (`overview`: a key of products-overview) or a refused write (`changes`: a key of products-changes). */
  problem: { ns: 'overview' | 'changes'; key: string } | null
  /** A write is on its way (the buttons wait). */
  busy: boolean
  /** The last write in words (a key of products-overview), for the section's status line. */
  said: string | null
}

export interface AsksActions {
  onText?: (text: string) => void
  onAsk?: () => void
  onDone?: (requestId: string) => void
  onRetry?: () => void
}

// ---- the rows ------------------------------------------------------------------------------------------------------------------

/** The design's two flags (Open yellow, Done emerald); a rejected ask says so (honest UI: it is not done). */
export type AskState = 'open' | 'done' | 'rejected'
export const ASK_STATE: Readonly<Record<ChangeRequestStatus, AskState>> = Object.freeze({ OPEN: 'open', IN_REVIEW: 'open', ACCEPTED: 'done', DONE: 'done', REJECTED: 'rejected' })
export const ASK_TONE: Readonly<Record<AskState, 'warning' | 'success' | 'neutral'>> = Object.freeze({ open: 'warning', done: 'success', rejected: 'neutral' })

export interface AskLine {
  id: string
  /** The ask's words (its title: an ask made here has the same words as its reason). */
  text: string
  /** Who asked: "You" / "A colleague" for the office; the customer, the supplier, the sample round or the floor otherwise. */
  who: Phrase
  at: string
  state: AskState
  version: number
  /** The reader asked it (four eyes: another person marks it as done). */
  mine: boolean
}

export function askLinesOf(rows: readonly RequestRow[], me: string): AskLine[] {
  return [...rows]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id))
    .map((row) => ({
      id: row.id,
      text: row.title,
      who: row.source === 'OFFICE' ? personPhrase(row.createdById, me) : raisedByPhrase(rowOfRequest(row), me),
      at: row.createdAt,
      state: ASK_STATE[row.status],
      version: row.version,
      mine: row.createdById !== null && row.createdById === me,
    }))
}

/** The open asks of the style — the tab's yellow count "A change is asked" (prototype prodTabs). */
export const openAsksOf = (rows: readonly Pick<RequestRow, 'status'>[]): number => rows.filter((row) => ASK_STATE[row.status] === 'open').length

/** The tab's count from the record's part: the open asks, or null while not read (unknown is not zero). */
export const askedCountOf = (asks: Pick<AsksModel, 'part'> | undefined): number | null => (asks?.part.status === 'ready' ? openAsksOf(asks.part.value.rows) || null : null)

// ---- asking and marking ----------------------------------------------------------------------------------------------------------

/** Why the ask is not sent yet (a key of products-overview), or null: the prototype's "Write what must change first." */
export function askProblemOf(text: string): string | null {
  const words = text.trim()
  if (!words) return 'versions.asks.empty'
  if (words.length > ASK_MAX) return 'versions.asks.long'
  return null
}

/**
 * The office's ask (POST /product/change-requests): the words are the reason (what must change) and its title (the same words, at most
 * 200 characters, as the row says it); about the product as it is (no revision named); a style of every company is numbered in the
 * page's company.
 */
export function askBodyOf(style: { id: string; companyId: string | null }, companyId: string | null, text: string): CreateRequestBody {
  const words = text.trim()
  return { styleId: style.id, ...(style.companyId === null && companyId ? { companyId } : {}), source: 'OFFICE', title: words.slice(0, ASK_MAX), reason: words }
}

/**
 * "Mark as done" on a row: drawn only for today's change right on an open ask; held for one's own ask (four eyes: the server refuses
 * ACCEPT_OWN_REQUEST) and while a write is on its way. `hidden` draws no button.
 */
export function markDoneOf(line: Pick<AskLine, 'state' | 'mine'>, can: Pick<AsksCan, 'manage'>, busy: boolean): 'hidden' | 'own' | 'busy' | 'ready' {
  if (!can.manage || line.state !== 'open') return 'hidden'
  if (line.mine) return 'own'
  return busy ? 'busy' : 'ready'
}
