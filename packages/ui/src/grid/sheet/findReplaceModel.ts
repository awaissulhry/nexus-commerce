/**
 * Find and replace in the product sheet's titles (Bulk operations DS-5, 2026-12-08; board "Find and replace in titles",
 * `docs/bulk-operations/design/project/Win-find-replace.dc.html`). Pure: what matches, the new value, the changed words to
 * mark, which new titles go over a channel's limit, and every word the panel and its review say.
 */
import type { SheetCellChange } from './sheetUndo'

export interface FindReplaceQuery {
  find: string
  replace: string
  /** On by default (the board). */
  matchCase: boolean
  /** On by default (the board): "Giacca" does not match inside "Giaccata". */
  wholeWord: boolean
}

export const DEFAULT_FIND_REPLACE_QUERY: FindReplaceQuery = { find: '', replace: '', matchCase: true, wholeWord: true }

/** A column set the person can search in: "Title · IT", "All languages on screen". */
export interface FindReplaceTarget {
  id: string
  label: string
  /** The grid's column ids it searches. */
  colIds: readonly string[]
}

/** A channel's length limit for a column: a new title over it is kept out unless the person includes it. */
export interface FindReplaceCap {
  max: number
  /** Whose limit, for the words ("eBay"); without it: "the 80-character limit". */
  from?: string
}

/** One cell the search reads: its row, its column and what it holds now. */
export interface FindReplaceCell {
  rowId: string
  colId: string
  /** The row as the person knows it: its SKU. */
  where: string
  /** The column: "Title · IT". */
  what: string
  value: string
  /** The cell can be written here; a match in a cell that cannot is counted as held, never changed. */
  editable: boolean
  cap?: FindReplaceCap | null
}

/** A run of a value: `marked` = the words the replace takes out (in "Now") or puts in (in "New"). */
export interface MarkedPart { text: string; marked: boolean }

export interface FindReplaceLine {
  id: string
  rowId: string
  colId: string
  where: string
  what: string
  before: string
  after: string
  beforeParts: MarkedPart[]
  afterParts: MarkedPart[]
  /** The new value's length, in characters. */
  length: number
  /** The new value is over this limit: kept out unless the person includes it. */
  over: FindReplaceCap | null
}

export interface FindReplacePlan {
  lines: FindReplaceLine[]
  /** Matches in cells that cannot be written here. */
  held: number
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** The search as a pattern, or null while there is nothing to find. A whole word is bounded by non-letters, in any script. */
export function findPattern(q: Pick<FindReplaceQuery, 'find' | 'matchCase' | 'wholeWord'>): RegExp | null {
  if (!q.find) return null
  const core = escape(q.find)
  const source = q.wholeWord ? `(?<![\\p{L}\\p{N}_])${core}(?![\\p{L}\\p{N}_])` : core
  return new RegExp(source, `gu${q.matchCase ? '' : 'i'}`)
}

/** The value with every match replaced, and both sides cut into marked and plain runs; null when nothing matches. */
export function replaceIn(value: string, q: FindReplaceQuery): { after: string; beforeParts: MarkedPart[]; afterParts: MarkedPart[] } | null {
  const pattern = findPattern(q)
  if (!pattern) return null
  const beforeParts: MarkedPart[] = []
  const afterParts: MarkedPart[] = []
  let last = 0
  let found = false
  for (const match of value.matchAll(pattern)) {
    found = true
    const at = match.index ?? 0
    if (at > last) { beforeParts.push({ text: value.slice(last, at), marked: false }); afterParts.push({ text: value.slice(last, at), marked: false }) }
    beforeParts.push({ text: match[0], marked: true })
    if (q.replace) afterParts.push({ text: q.replace, marked: true })
    last = at + match[0].length
  }
  if (!found) return null
  if (last < value.length) { beforeParts.push({ text: value.slice(last), marked: false }); afterParts.push({ text: value.slice(last), marked: false }) }
  return { after: afterParts.map((p) => p.text).join(''), beforeParts, afterParts }
}

const length = (text: string) => [...text].length

/** Every matching cell, in the order given. A cell whose value would not change is left out. */
export function planFindReplace(cells: readonly FindReplaceCell[], q: FindReplaceQuery): FindReplacePlan {
  const lines: FindReplaceLine[] = []
  let held = 0
  for (const cell of cells) {
    const result = replaceIn(cell.value, q)
    if (!result || result.after === cell.value) continue
    if (!cell.editable) { held++; continue }
    const size = length(result.after)
    const over = cell.cap && size > cell.cap.max ? cell.cap : null
    lines.push({
      id: `${cell.rowId}::${cell.colId}`, rowId: cell.rowId, colId: cell.colId, where: cell.where, what: cell.what,
      before: cell.value, after: result.after, beforeParts: result.beforeParts, afterParts: result.afterParts, length: size, over,
    })
  }
  return { lines, held }
}

/** What Replace writes: every line, except the ones over a limit unless the person included them. */
export function findReplaceChanges(lines: readonly FindReplaceLine[], includeOver: boolean): SheetCellChange[] {
  return lines.filter((line) => includeOver || !line.over).map((line) => ({ rowId: line.rowId, colId: line.colId, before: line.before, after: line.after }))
}

/* ── words ─────────────────────────────────────────────────────────────────────────────────── */

const n = (count: number) => count.toLocaleString('en')
const titles = (count: number) => `${n(count)} ${count === 1 ? 'title' : 'titles'}`

/** "41 titles match", "No title matches". */
export function matchCountLabel(count: number): string {
  return count === 0 ? 'No title matches' : `${titles(count)} ${count === 1 ? 'matches' : 'match'}`
}

/** The panel's button: "Review 41 changes". */
export function reviewButtonLabel(count: number): string {
  return `Review ${n(count)} ${count === 1 ? 'change' : 'changes'}`
}

/** The review's Save: "Replace in 38 titles". */
export function replaceButtonLabel(count: number): string {
  return `Replace in ${titles(count)}`
}

/** Why the panel's button waits, or null when it can run. */
export function reviewHeldReason(q: FindReplaceQuery, count: number): string | null {
  if (!q.find) return 'Type what to find'
  if (count === 0) return 'Nothing to change: no title matches'
  return null
}

/** The review's title: "Replace “Giacca” with “Giubbotto”"; an empty replace takes the words out. */
export function reviewTitleWords(q: FindReplaceQuery): string {
  return q.replace ? `Replace “${q.find}” with “${q.replace}”` : `Take “${q.find}” out`
}

const limitWords = (cap: FindReplaceCap) => (cap.from ? `${cap.from}’s ${n(cap.max)} characters` : `the ${n(cap.max)}-character limit`)

/** The review's warning for new titles over a limit: "3 new titles are over eBay’s 80 characters, so they are kept out unless you include them." */
export function overLimitSentence(lines: readonly FindReplaceLine[]): string | null {
  const over = lines.filter((line) => line.over)
  if (!over.length) return null
  const caps = [...new Map(over.map((line) => [`${line.over!.from ?? ''}:${line.over!.max}`, line.over!])).values()]
  const limit = caps.length === 1 ? limitWords(caps[0]) : 'a channel’s limit'
  return over.length === 1
    ? `1 new title is over ${limit}, so it is kept out unless you include it.`
    : `${n(over.length)} new titles are over ${limit}, so they are kept out unless you include them.`
}

/** The tick that includes them: "Include them — eBay cuts each title at 80 characters". */
export function includeOverLabel(lines: readonly FindReplaceLine[]): string {
  const over = lines.filter((line) => line.over)
  const cap = over[0]?.over
  const one = over.length === 1
  if (!cap) return 'Include them'
  const from = new Set(over.map((line) => `${line.over!.from ?? ''}:${line.over!.max}`)).size === 1 && cap.from
  return from
    ? `Include ${one ? 'it' : 'them'} — ${cap.from} cuts ${one ? 'the title' : 'each title'} at ${n(cap.max)} characters`
    : `Include ${one ? 'it' : 'them'} — the channel cuts ${one ? 'it' : 'each one'} at its limit`
}

/** A line's note: "62 characters", or "82 characters. Over eBay’s 80 characters — kept out unless you include it". */
export function lineNote(line: FindReplaceLine, includeOver: boolean): string {
  const size = `${n(line.length)} characters`
  if (!line.over) return size
  const cut = line.over.from ? `${line.over.from} cuts it at ${n(line.over.max)}` : `it is cut at ${n(line.over.max)}`
  return `${size}. Over ${limitWords(line.over)} — ${includeOver ? `included; ${cut}` : 'kept out unless you include it'}`
}

/**
 * The review's line under its title: "Title · IT on 44 ticked products." The Shared product adds when the listings get it.
 * `rows` names the rows searched ("44 ticked products", "this page").
 */
export function reviewSummary(what: string, rows: string, scope: 'master' | 'channel'): string {
  const where = `${what} on ${rows}.`
  return scope === 'master' ? `${where} Listings that follow the shared title get the new one in about 30 seconds.` : where
}

/** The line above the table: "41 titles match · 2 held". */
export function reviewLine(plan: FindReplacePlan): string {
  return [matchCountLabel(plan.lines.length), ...(plan.held ? [`${n(plan.held)} held — they cannot be changed here`] : [])].join(' · ')
}
