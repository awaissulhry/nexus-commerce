import type { CostHistoryLineView, HistoryLineView, ProductHistoryView } from '@nexus/factory-domain/product/history/contracts'
import { HISTORY_SHOWN } from '@nexus/factory-domain/product/history/rules'
import { formatDayTime, formatMoney } from '../../../../lib/i18n/format'
import type { Read } from './model'

/**
 * owr-s4-14b item 14 (SP-22 / SP-23; design prototype prod.js:114-131 `prodHist` + `prodHistSec`) — "What changed" on Versions &
 * changes, pure: the product's history (GET /product/styles/:id/history) as the design's rows — newest first, the owner's money
 * lines among them with "only you see it" (prod.js:123, 128), at most 12 and "n older lines are kept" (prod.js:130); each row its
 * icon (prod.js:127), its bold words, "from → to" (prod.js:128), "<who> · <17/10 08:00>". The API's English never shows: every code
 * has its words in products-overview (`versions.history.*`, en + it). The dates as the design: "17/10" on a revision and an ask
 * (prod.js:109, 136 `fmtT(...).slice(0, 5)`), "17/10 08:00" on a history row (prod.js:128 `fmtT`).
 */

export type { ProductHistoryView }
export { HISTORY_SHOWN }

export interface HistoryModel {
  part: Read<ProductHistoryView>
}

export interface HistoryActions {
  onRetry?: () => void
}

/** The design's icons (prod.js:127): a cost the bank, a material or CE the layers, the route, a size or protector the ruler, an ask the swap. */
export type HistoryIcon = 'bank' | 'layers' | 'route' | 'ruler' | 'swap' | 'history'

const ICON: Readonly<Record<string, HistoryIcon>> = {
  MATERIALS: 'layers',
  LEATHERS: 'layers',
  CE_CLASS: 'layers',
  CE_CHECKED: 'layers', // owr-s5-f5 (row 8; prod.js:127 "a material or CE the layers")
  ROUTE: 'route',
  SIZES: 'ruler',
  SIZES_CHANGED: 'ruler',
  SIZED: 'ruler',
  PROTECTORS: 'ruler',
  CHANGE_ASKED: 'swap',
  CHANGE_DONE: 'swap',
  CHANGE_REJECTED: 'swap',
}

export const historyIcon = (row: { code: string; money: boolean }): HistoryIcon => (row.money ? 'bank' : (ICON[row.code] ?? 'history'))

/** One row of the card: a product line or (the owner's) a cost line. */
export interface HistoryRow {
  key: string
  code: string
  money: boolean
  subject: string | null
  from: string | null
  to: string | null
  currency: string | null
  at: string
  source: HistoryLineView['source']
  by: string | null
}

/** The lines and the owner's cost lines together, newest first (prod.js:124: `sort((a, b) => b.t - a.t || b.i - a.i)`). */
export function historyRowsOf(view: Pick<ProductHistoryView, 'lines'> & { costLines?: readonly CostHistoryLineView[] }): HistoryRow[] {
  const lines: HistoryRow[] = view.lines.map((line, index) => ({ key: `l${index}`, ...line, money: false, currency: null }))
  const costs: HistoryRow[] = (view.costLines ?? []).map((line, index) => ({ key: `c${index}`, ...line, money: true }))
  return [...lines, ...costs].map((row, index) => ({ row, index })).sort((a, b) => (a.row.at < b.row.at ? 1 : a.row.at > b.row.at ? -1 : a.index - b.index)).map((entry) => entry.row)
}

/** The rows shown (the newest 12) and how many older ones are kept (prod.js:130). */
export function shownRows(rows: readonly HistoryRow[]): { shown: HistoryRow[]; older: number } {
  return { shown: rows.slice(0, HISTORY_SHOWN), older: Math.max(0, rows.length - HISTORY_SHOWN) }
}

/** A key of products-overview and its params, or a text already in words (data). */
export type HistoryWords = { key: string; params?: Record<string, string | number> } | { text: string }

/** The codes whose subject says a number in words ("Rev 2 draft", "version 2", "pins 2, 3"). */
const SUBJECT_DETAIL = new Set(['REVISION_STARTED', 'REVISION_RELEASED', 'DRAFT_DROPPED', 'TECH_PACK_PDF', 'PINS', 'STANDARD_COST_KEPT', 'STANDARD_COST_ASKED', 'COST_SHEET_MADE', 'COST_SHEET_APPROVED', 'COST_SHEET_CHANGED'])
/** The codes whose subject is a name (data): a logo. */
const SUBJECT_TEXT = new Set(['LOGO_ADDED', 'LOGO_CHANGED', 'LOGO_TAKEN_OUT', 'LOGO_PUT_BACK'])

const none = (value: string | null | undefined): boolean => value === null || value === undefined || value === '' || value === '—'

/** The bold words of a row: the code's words; an other cost by its own name (prod.js:122-125 `clog(p, c.name, …)`). */
export function historyWhat(row: Pick<HistoryRow, 'code' | 'subject'>): HistoryWords {
  if (row.code === 'OTHER_COST' && row.subject) return { text: row.subject }
  return { key: `versions.history.code.${row.code}` }
}

/**
 * The words after the bold ones (prod.js:128): "from → to" when both, else the one there is; an ask "its words → Done"; a number in
 * words; a value that is a code (how it is sized, a status) in words; an amount in money. Null: nothing after the bold words.
 */
export function historyDetail(row: Pick<HistoryRow, 'code' | 'subject' | 'from' | 'to' | 'currency' | 'money'>, locale: 'it' | 'en'): Array<HistoryWords> | null {
  if (SUBJECT_DETAIL.has(row.code)) return row.subject ? [{ key: `versions.history.detail.${row.code}`, params: { subject: row.subject } }] : null
  if (SUBJECT_TEXT.has(row.code)) return row.subject ? [{ text: row.subject }] : null
  if (row.code === 'CHANGE_DONE' || row.code === 'CHANGE_REJECTED') {
    // prod.js:182 `plog(p, 'Change asked', c.text, 'Done')`: "Change asked · A wider collar → Done".
    const end: HistoryWords = { key: row.code === 'CHANGE_DONE' ? 'versions.history.done' : 'versions.history.rejected' }
    return none(row.from) ? [end] : [{ text: row.from! }, end]
  }
  const value = (raw: string | null): HistoryWords | null => {
    if (none(raw)) return null
    if (row.code === 'SIZED') return { key: `versions.history.sized.${raw}` }
    // owr-s5-f5 (row 8; mat.js:75 `mlog(p, 'CE certificate', 'Check again', 'Checked')`): both values in words.
    if (row.code === 'CE_CHECKED') return { key: `versions.history.ce.${raw}` }
    if (row.code === 'STATUS') return { key: `status.${raw}` }
    if (row.money && row.currency && Number.isFinite(Number(raw))) return { text: formatMoney(Number(raw), row.currency, locale) }
    return { text: raw! }
  }
  const from = value(row.from)
  const to = value(row.to)
  if (from && to) return [from, to]
  return from ? [from] : to ? [to] : null
}

/** "17/10 08:00" — a history row's moment (prod.js:128 `fmtT(l.t)`: day/month and the time, no year). */
export const historyWhen = (at: string, locale: 'it' | 'en'): string => formatDayTime(at, { locale })

/** "17/10" — a revision's or an ask's day (prod.js:109, 136 `fmtT(r.t).slice(0, 5)`: day/month, no year). */
export const shortDay = (at: string | null | undefined, locale: 'it' | 'en'): string => (at ? formatDayTime(at, { locale }).slice(0, 5) : '—')

/** Who wrote it, through ONE allow-list: an office person by name (else "A colleague"), the floor, the customer, a job. */
export function historyWho(row: Pick<HistoryRow, 'source' | 'by'>): HistoryWords {
  if (row.source === 'OFFICE') return row.by ? { text: row.by } : { key: 'versions.history.who.colleague' }
  return { key: `versions.history.who.${row.source}` }
}

/** The office people of the style's revisions by id (the history's `people`): a revision row says the name (SP-23). */
export function peopleOf(part: Read<ProductHistoryView> | undefined): ReadonlyMap<string, string> {
  return new Map(part?.status === 'ready' ? part.value.people.map((person) => [person.id, person.name]) : [])
}
