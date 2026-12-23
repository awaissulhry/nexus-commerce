import { saidReturn } from '@nexus/factory-domain/sales/returns/find'
import { parseScanId, SCAN_TYPES, splitAsPrinted, type ScanIdProblem, type ScanType } from '@nexus/factory-domain/numbering/scan-id'
import type { SearchMatch } from '@nexus/factory-domain/search/contracts'
import { findAmong, foldWords, type FindText } from './find-list'

/**
 * What the command palette (SCR-004; PLT-153, PLT-155, PLT-161) finds for what the person typed or scanned. Pure: the
 * view draws it, the tests hold it. Groups in the design's order (shell.search/sec:palette):
 *
 *  - LABELS: a scanned (or typed) label code — `HD-7K-0003RJ-M` — read by the domain's scannable-id parser
 *    (factory-domain numbering/scan-id: type, tenant tag, reference, check symbol) and said in words: what kind of
 *    thing it is, or why the code was refused (a typo, another factory's label). When the search index has a record
 *    with that code as its number (a hide's tag), the label opens it.
 *  - EXACT NUMBER (B-W2a-32): a document number typed or pasted whole (`ORD-2026-00042`) opens its record at once —
 *    "ORD-2026-00042 · Order · Pista Racing · In production". While the search answers, the number is "being looked
 *    for"; when no record has it, the palette says so.
 *  - RECORDS (B-W2a-32): the person's records by number and name, typos forgiven (GET /search), at most 8, then "See
 *    all results" → the All results page. Only records the person may open; never money. While the next query loads, the
 *    last answer's rows stay on screen, inert, under a small busy hint (the skeleton only before the first answer).
 *  - DO: what the person may start from here ("New brand…"), by plain words of both languages (find-list ACTS). First when they typed a
 *    verb or nothing; after what was found when their word only touches an act, so Enter never opens a window nobody asked for.
 *  - SETTINGS: the settings they may open, by the same plain words (find-list SETTINGS).
 *  - PAGES: every page of the Office navigation the person may open, matched on its name and its area's name; not the one a setting in
 *    the list opens already.
 */

/** An act or a setting (find-list), in the reader's words. */
export interface PaletteFind extends FindText {
  readonly id: string
  readonly kind: 'act' | 'setting'
  /** What an act makes; where a setting stands. */
  readonly detail: string
  /** The full address (with `/w/<company>`). */
  readonly href: string
}

export interface PalettePage {
  id: string
  label: string
  /** The area's name. */
  area: string
  /** The full address (with `/w/<company>`). */
  href: string
  /** Other words a person types for it; matched last, never shown. */
  words?: string | undefined
}

/** A record the search found, ready to open (its full address). Type and status are codes; the view says them. */
export interface PaletteRecord {
  recordType: string
  recordId: string
  number: string | null
  title: string
  subtitle: string | null
  status: string | null
  match: SearchMatch
  href: string
}

/** What the search answered for the palette (the container keeps it; the view only reads it). */
export interface PaletteRecords {
  /** The query this answers (trimmed); results of an older query are not shown. */
  query: string
  /** idle: nothing asked (empty or too short) · loading · slow (still loading after about a second) · error · ready */
  state: 'idle' | 'loading' | 'slow' | 'error' | 'ready'
  hits: readonly PaletteRecord[]
  /** Every match of the query (the results page's count). */
  total: number
  /** The All results page for the query, or null. */
  allHref: string | null
  /**
   * While this query loads (loading · slow): the last answer the palette showed, for an earlier query. Its rows stay on
   * screen, inert, until this query answers (stale-while-loading: the list no longer empties to a skeleton at every key,
   * video look OFF-02). Absent or null: nothing was answered since the field was last too short — the skeleton shows.
   */
  last?: PaletteLastAnswer | null
}

/** An earlier query's answer, kept on screen while the next one loads. */
export interface PaletteLastAnswer {
  query: string
  hits: readonly PaletteRecord[]
  total: number
  allHref: string | null
}

/** What stays on screen when the search moves on from `records` to a new query: its answer, or the one it still kept. */
export function lastAnswerOf(records: PaletteRecords): PaletteLastAnswer | null {
  if (records.state === 'ready') return { query: records.query, hits: records.hits, total: records.total, allHref: records.allHref }
  return records.state === 'loading' || records.state === 'slow' ? (records.last ?? null) : null
}

export type PaletteResult =
  | { kind: 'page'; id: string; page: PalettePage }
  | { kind: 'label'; id: string; type: ScanType; text: string; ref: number; record: PaletteRecord | null; looking: boolean }
  | { kind: 'label-refused'; id: string; problem: ScanIdProblem; text: string; type: ScanType | null }
  | { kind: 'number'; id: string; text: string; looking: boolean }
  // `stale`: an earlier query's row, shown while this query loads — drawn, never opened (an Enter waits for the answer).
  | { kind: 'record'; id: string; record: PaletteRecord; group: 'exact' | 'records'; stale?: true }
  | { kind: 'records-state'; id: string; state: 'loading' | 'slow' | 'error' }
  | { kind: 'all'; id: string; query: string; total: number; href: string; stale?: true }
  | { kind: 'find'; id: string; find: PaletteFind }

export type PaletteGroup = 'labels' | 'exact' | 'do' | 'records' | 'settings' | 'pages'

const GROUP_OF: Readonly<Record<Exclude<PaletteResult['kind'], 'find'>, PaletteGroup>> = Object.freeze({
  label: 'labels',
  'label-refused': 'labels',
  number: 'exact',
  record: 'records',
  'records-state': 'records',
  all: 'records',
  page: 'pages',
})

/** The group a result is drawn in (an exact-number record sits under Exact number). */
export const groupOf = (result: PaletteResult): PaletteGroup => (result.kind === 'record' ? result.group : result.kind === 'find' ? (result.find.kind === 'act' ? 'do' : 'settings') : GROUP_OF[result.kind])

/** The groups in the order they stand on screen (the results' own order). */
export const groupsOf = (results: readonly PaletteResult[]): PaletteGroup[] => [...new Set(results.map(groupOf))]

/** How many acts and settings stand on screen: more words find the others. */
const MOST = 5
/** The first word of an act, in both languages of the office: who types one wants to start something. */
const VERBS = ['new', 'add', 'give', 'invite', 'make', 'create', 'nuovo', 'nuova', 'aggiungi', 'dai', 'invita', 'crea']
/** Nothing typed yet, or a verb (from three letters on). */
export function startsAct(query: string): boolean {
  const [first] = foldWords(query)
  return first === undefined || (first.length >= 3 && VERBS.some((verb) => verb.startsWith(first)))
}

export interface PaletteSource {
  pages: readonly PalettePage[]
  /** The signed-in tenant's tag (`tenantTag(tenantId)`): a label of another factory is refused. Null: not checked. */
  tenantTag: string | null
  /** The search's answer (absent: no record search here, as in W0's design cases). */
  records?: PaletteRecords | null
  /** The acts and the settings of this person (absent: none). */
  finds?: readonly PaletteFind[]
}

const TYPE_BY_CODE: ReadonlyMap<string, ScanType> = new Map(Object.entries(SCAN_TYPES).map(([type, code]) => [code, type as ScanType]))

/** The query as a label code would be read: upper case, no spaces or hyphens. */
const compactOf = (query: string) => query.toUpperCase().replace(/[\s-]+/g, '')

/**
 * Whether the query is shaped like a label code: two letters that name a label type, then 9 to 11 Crockford symbols
 * (tag 2 + reference 6–8 + check 1), its hyphens where a label prints them. Only then is it read as one; anything else is a page
 * search or a number (`WO-2026-03942` holds as many signs, and its record opens).
 */
export function looksLikeLabel(query: string): boolean {
  const compact = compactOf(query)
  return splitAsPrinted(query.toUpperCase().replace(/\s+/g, '')) && /^[A-Z]{2}[0-9A-Z]{9,11}$/.test(compact) && TYPE_BY_CODE.has(compact.slice(0, 2))
}

const fold = (text: string) => text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase()

/** Pages whose name, area or other words match every word of the query; the page with exactly this name first, then names that start with it. Empty query: all pages. */
export function matchPages(pages: readonly PalettePage[], query: string): PalettePage[] {
  const words = fold(query).split(/\s+/).filter(Boolean)
  if (words.length === 0) return [...pages]
  const scored = pages.flatMap((page) => {
    const label = fold(page.label)
    const haystack = `${label} ${fold(page.area)} ${fold(page.words ?? '')}`
    if (!words.every((word) => haystack.includes(word))) return []
    const typed = words.join(' ')
    const score = label === typed ? -1 : label.startsWith(typed) ? 0 : words.every((word) => label.includes(word)) ? 1 : 2
    return [{ page, score }]
  })
  return scored.sort((a, b) => a.score - b.score).map((entry) => entry.page)
}

/** The search's answer for this query, or null while it answers another (or none was asked). */
function recordsFor(source: PaletteSource, trimmed: string): PaletteRecords | null {
  const records = source.records
  if (!records || records.state === 'idle' || trimmed === '') return null
  return records.query === trimmed ? records : { ...records, state: records.state === 'slow' ? 'slow' : 'loading', hits: [], total: 0, last: lastAnswerOf(records) }
}

const sameNumber = (record: PaletteRecord, text: string) => record.number !== null && record.number.toUpperCase() === text.toUpperCase()
const compactSame = (record: PaletteRecord, text: string) => record.number !== null && compactOf(record.number) === compactOf(text)

/** Everything the palette shows for a query, in the order shown: label, exact number, what to do, records, all results, settings, pages. */
export function paletteResults(query: string, source: PaletteSource): PaletteResult[] {
  const trimmed = query.trim()
  const records = recordsFor(source, trimmed)
  const waiting = records !== null && (records.state === 'loading' || records.state === 'slow')
  const results: PaletteResult[] = []
  if (trimmed !== '' && looksLikeLabel(trimmed)) {
    const read = parseScanId(trimmed, source.tenantTag ? { tenantTag: source.tenantTag } : {})
    if (read.ok) {
      const record = records?.state === 'ready' ? (records.hits.find((hit) => compactSame(hit, read.text)) ?? null) : null
      results.push({ kind: 'label', id: `label:${read.text}`, type: read.type, text: read.text, ref: read.ref, record, looking: waiting })
    } else results.push({ kind: 'label-refused', id: `label:${compactOf(trimmed)}`, problem: read.problem, text: trimmed.toUpperCase(), type: TYPE_BY_CODE.get(compactOf(trimmed).slice(0, 2)) ?? null })
    return results
  }
  const exact = records?.state === 'ready' ? records.hits.filter((hit) => hit.match === 'number' && (sameNumber(hit, trimmed) || (hit.recordType === 'ReturnAuthorisation' && saidReturn(trimmed) !== null /* "Return #4", as its parcel says */))) : []
  if (exact.length > 0) for (const record of exact) results.push({ kind: 'record', id: `record:${record.recordType}:${record.recordId}`, record, group: 'exact' })
  // A number nobody has is said only once it was looked for (or where the palette has no record search at all).
  else if (/\d/.test(trimmed) && (source.records == null || waiting || records?.state === 'ready')) results.push({ kind: 'number', id: `number:${trimmed}`, text: trimmed, looking: waiting })
  const finds = source.finds ?? []
  const found = (kind: PaletteFind['kind']): PaletteResult[] => {
    const own = finds.filter((entry) => entry.kind === kind)
    return (trimmed === '' ? (kind === 'act' ? own : []) : findAmong(trimmed, own, (entry) => entry)).slice(0, MOST).map((find) => ({ kind: 'find', id: `${kind}:${find.id}`, find }))
  }
  const acts = found('act')
  const settings = found('setting')
  const first = startsAct(trimmed)
  if (first) results.push(...acts)
  if (records) {
    // The last answer's rows stay while this query loads (same ids: the rows stay in place); the skeleton only before any.
    const kept = waiting && records.last && records.last.hits.length > 0 ? records.last : null
    if (kept) {
      for (const record of kept.hits) results.push({ kind: 'record', id: `record:${record.recordType}:${record.recordId}`, record, group: 'records', stale: true })
      if (kept.allHref && kept.total > 0) results.push({ kind: 'all', id: 'records:all', query: kept.query, total: kept.total, href: kept.allHref, stale: true })
    } else if (records.state === 'loading' || records.state === 'slow' || records.state === 'error') results.push({ kind: 'records-state', id: 'records:state', state: records.state })
    else {
      const shown = new Set(exact.map((record) => record.recordId))
      for (const record of records.hits) if (!shown.has(record.recordId)) results.push({ kind: 'record', id: `record:${record.recordType}:${record.recordId}`, record, group: 'records' })
      if (records.allHref && records.total > 0) results.push({ kind: 'all', id: 'records:all', query: trimmed, total: records.total, href: records.allHref })
    }
  }
  const opened = new Set(settings.map((entry) => hrefOf(entry)))
  const pages = matchPages(source.pages, trimmed).filter((page) => !opened.has(page.href)).map((page): PaletteResult => ({ kind: 'page', id: `page:${page.id}`, page }))
  // A page called by its own name stands before the settings that only touch the word.
  const named = pages.length > 0 && trimmed !== '' && fold((pages[0] as { page: PalettePage }).page.label).startsWith(fold(trimmed))
  results.push(...(named ? [...pages, ...settings] : [...settings, ...pages]))
  if (!first) results.push(...acts)
  return results
}

/** The address a result opens, or null when it is said, not opened (a label or number without its record, a state). */
export function hrefOf(result: PaletteResult): string | null {
  switch (result.kind) {
    case 'page':
      return result.page.href
    case 'record':
      return result.stale ? null : result.record.href
    case 'all':
      return result.stale ? null : result.href
    case 'label':
      return result.record?.href ?? null
    case 'find':
      return result.find.href
    default:
      return null
  }
}

/** Results a person can open now. */
export function isOpenable(result: PaletteResult): boolean {
  return hrefOf(result) !== null
}

/** An earlier query's row kept on screen while this query loads. */
export const isStale = (result: PaletteResult): boolean => (result.kind === 'record' || result.kind === 'all') && result.stale === true

/** The next highlighted index for an arrow key, wrapping; -1 when there is nothing. */
export function moveHighlight(current: number, count: number, step: 1 | -1): number {
  if (count === 0) return -1
  if (current < 0) return step === 1 ? 0 : count - 1
  return (current + step + count) % count
}

/** Tab: the first result of the next group (Shift+Tab: of the previous one), wrapping; -1 when there is nothing. */
export function nextGroupStart(results: readonly PaletteResult[], current: number, step: 1 | -1): number {
  if (results.length === 0) return -1
  const starts: number[] = []
  results.forEach((result, index) => {
    if (index === 0 || groupOf(results[index - 1]!) !== groupOf(result)) starts.push(index)
  })
  const currentGroup = starts.filter((start) => start <= Math.max(current, 0)).length - 1
  const next = (currentGroup + step + starts.length) % starts.length
  return starts[next]!
}
