import { recordAddress } from '../../../lib/records/record-links'
import { OFFICE_PAGES } from '../../../shell/nav/office-nav'
import { csvText } from '../../quality/ncr/model'
import { BOARD_STATUSES } from '@nexus/factory-domain/compliance/status/board' // N33
import { GATE_FEED_FILTERS, STATUS_BOARD_FILTERS } from '@nexus/factory-domain/views/filters/lists/compliance'
import { withAsk } from '@nexus/factory-domain/views/filters/spec'
import { termOfAddress, valuesIn, withOlder, withoutField } from '../../../list-frame/filters/model'
import { CELL_STATES, GAP_TYPES, GATES, type ActionLine, type BoardRow, type CellState, type FeedState, type FixPlace, type Gate, type GateEvent, type Market } from './api'
import { SERVER_DAY_ZONE } from '../../../lib/i18n/clock'
import { sizedCsv } from '../../../lib/size'

/**
 * The pure rules of Compliance › Status board (B-W2b-266, SCR-119; the print window SCR-314): what this person may open (from the
 * session's permissions; the API checks each read and the override again), the address (markets, brand, gap, status, search, the
 * refusals' filter), where every number, blocker, evidence and refusal leads (a page only once built and in the role, else the
 * words say why), the cell walk (J / K), the override's limits and the files. Nothing here names a person.
 */

export { csvText }

// ---- rights ------------------------------------------------------------------------------------------------------------------

export interface StatusCan {
  /** compliance.certificates.view: the page and every read of it. */
  view: boolean
  /** compliance.gates.override: the door; each refusal's `mayOverride` says whether the requirement names the role. */
  override: boolean
  /** The pages a number, a fix or a refusal opens (their own view permission). */
  lots: boolean
  workOrders: boolean
  shipments: boolean
  styles: boolean
}

export function statusCan(permissions: readonly string[]): StatusCan {
  const held = new Set(permissions)
  return {
    view: held.has('compliance.certificates.view'),
    override: held.has('compliance.gates.override'),
    lots: held.has('quality.lots.view'),
    workOrders: held.has('workorders.view'),
    shipments: held.has('shipping.view'),
    styles: held.has('product.styles.view'),
  }
}

// ---- the address -------------------------------------------------------------------------------------------------------------

const FEED_FILTERS = ['all', 'blocked', 'cleared', 'overridden'] as const
/** The refusals' window: the design's 7 days; 30 for the "shipments held" tile (what it counts). */
export const FEED_DAYS = [7, 30] as const
export type FeedDays = (typeof FEED_DAYS)[number]

/**
 * `?f=&q=&f2=&days=` (N33): `f` the filter bar of the board (markets, brands, products, gap types, the rows' state: it narrows the tiles
 * and "Needs action" too), `f2` the one of the refusals, `q` what both search. An older link's words (`markets=IT,DE&brand=&gap=&status=`,
 * `gate=&feed=`) are read into them.
 */
export interface StatusAddress {
  readonly f: string
  readonly q: string
  /** `?gap=crVi` (B-W2b-272's gap bars): Cr VI evidence is per lot, not per style × market cell; the page says where the lots are. */
  readonly crVi: boolean
  readonly f2: string
  readonly days: FeedDays
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const oneOf = <T extends string>(list: readonly T[], value: string | null | undefined): T | null => (value && (list as readonly string[]).includes(value) ? (value as T) : null)

export const EMPTY_ADDRESS: StatusAddress = Object.freeze({ f: '', q: '', crVi: false, f2: '', days: 7 })

const FEED_STATE: Readonly<Record<(typeof FEED_FILTERS)[number], FeedState | null>> = { all: null, blocked: 'BLOCKED', cleared: 'CLEARED', overridden: 'OVERRIDDEN' }

export function statusAddressOf(params: { get(name: string): string | null } | null | undefined): StatusAddress {
  const get = (name: string) => params?.get(name) ?? null
  const markets = [...new Set((get('markets') ?? '').split(',').map((code) => code.trim().toUpperCase()).filter((code) => /^[A-Z]{2,3}$/.test(code)))]
  const brand = get('brand') ?? ''
  const days = Number(get('days') ?? '')
  const term = termOfAddress(params)
  const asked = markets.length > 0 && valuesIn(STATUS_BOARD_FILTERS, term, 'market').length === 0 ? withAsk(term, 'market', { kind: 'choice', values: markets }) : term
  const gap = oneOf(GAP_TYPES, get('gap'))
  return {
    f: withOlder(STATUS_BOARD_FILTERS, asked, { brand: UUID.test(brand) ? brand : null, gap: gap === 'crVi' ? null : gap, status: oneOf(BOARD_STATUSES, get('status')) }),
    q: (get('q') ?? '').slice(0, 100),
    crVi: gap === 'crVi',
    f2: withOlder(GATE_FEED_FILTERS, termOfAddress(params, 'f2'), { gate: oneOf(GATES, get('gate')), state: FEED_STATE[oneOf(FEED_FILTERS, get('feed')) ?? 'all'] }),
    days: (FEED_DAYS as readonly number[]).includes(days) ? (days as FeedDays) : 7,
  }
}

export function statusAddressText(address: StatusAddress): string {
  const terms = new URLSearchParams()
  if (address.f) terms.set('f', address.f)
  if (address.q.trim()) terms.set('q', address.q.trim())
  if (address.crVi) terms.set('gap', 'crVi')
  if (address.f2) terms.set('f2', address.f2)
  if (address.days !== 7) terms.set('days', String(address.days))
  const text = terms.toString()
  return text ? `?${text}` : ''
}

/** What the board's bar asks, value by value (the hints, the print window). */
export function boardAsked(address: StatusAddress): { readonly markets: readonly string[]; readonly brands: readonly string[]; readonly products: readonly string[]; readonly gaps: readonly string[]; readonly statuses: readonly string[] } {
  const of = (field: string) => valuesIn(STATUS_BOARD_FILTERS, address.f, field)
  return { markets: of('market'), brands: of('brand'), products: of('product'), gaps: of('gap'), statuses: of('status') }
}

/** What the board is asked (the API decides every filter: the rows it answers are the rows shown), and what the refusals are. */
export const boardQueryOf = (address: StatusAddress) => ({ f: address.f || null, q: address.q.trim() || null })
export const feedQueryOf = (address: StatusAddress) => ({ days: address.days, f: address.f2 || null, q: address.q.trim() || null })

// ---- the matrix --------------------------------------------------------------------------------------------------------------

/** The tone of a cell's state (always drawn with its word and icon). */
export const CELL_TONE: Readonly<Record<CellState, 'success' | 'warning' | 'danger' | 'info' | 'neutral'>> = { READY: 'success', MISSING: 'warning', BLOCKED: 'danger', EXPIRING: 'info', /* B-W2b-288 */ NOT_SOLD: 'neutral' }

/** Market codes that are not the ISO region's (the market profiles' UK and EL). */
const REGION_OF: Readonly<Record<string, string>> = { UK: 'GB', EL: 'GR' }

/**
 * "DE" → "Germania" / "Germany": the country's name in the page's language (Intl), else the market's own name as the API holds
 * it, else the code.
 */
export function marketName(code: string, markets: readonly Pick<Market, 'code' | 'name'>[], locale?: string): string {
  if (locale && /^[A-Z]{2}$/.test(code)) {
    try {
      const name = new Intl.DisplayNames([locale], { type: 'region' }).of(REGION_OF[code] ?? code)
      if (name && name !== code) return name
    } catch {
      // An engine without region names: the API's name.
    }
  }
  return markets.find((market) => market.code === code)?.name ?? code
}

export interface CellRef {
  readonly styleId: string
  readonly market: string
}

/**
 * The cell modal's walk (design cs-cell "J / K walk cells in the row, ⇧J / ⇧K rows"): the next and previous cell in the row and
 * the same market in the next and previous row of what is shown.
 */
export function cellWalk(rows: readonly BoardRow[], markets: readonly string[], at: CellRef): { next: CellRef | null; prev: CellRef | null; down: CellRef | null; up: CellRef | null } {
  const row = rows.findIndex((entry) => entry.style.id === at.styleId)
  const column = markets.indexOf(at.market)
  if (row < 0 || column < 0) return { next: null, prev: null, down: null, up: null }
  const cell = (r: number, c: number): CellRef | null => (r >= 0 && r < rows.length && c >= 0 && c < markets.length ? { styleId: rows[r]!.style.id, market: markets[c]! } : null)
  return { next: cell(row, column + 1), prev: cell(row, column - 1), down: cell(row + 1, column), up: cell(row - 1, column) }
}

/** The cell Enter on a row opens: its first blocked, else missing, else expiring cell, else its first. */
export function firstCellOf(row: BoardRow): CellRef | null {
  const rank: Readonly<Record<CellState, number>> = { BLOCKED: 0, MISSING: 1, EXPIRING: 2, READY: 3, /* B-W2b-288: last */ NOT_SOLD: 4 }
  const cell = [...row.cells].sort((a, b) => rank[a.state] - rank[b.state])[0]
  return cell ? { styleId: row.style.id, market: cell.marketCode } : null
}

// ---- where things lead -------------------------------------------------------------------------------------------------------

/** The office page of each fix place (B-W2b-254's FIX_PLACES); Declarations and Rules & markets come with their steps. */
export const FIX_PAGE: Readonly<Record<FixPlace, string>> = {
  certificates: '/compliance/certificates',
  declarations: '/compliance/declarations',
  labels: '/compliance/labels',
  operators: '/compliance/settings',
  tests: '/compliance/tests',
  markets: '/compliance/settings',
  requirements: '/compliance/settings',
}

/** The page where a blocker is fixed, once built and in the role; null otherwise (`fixHeld` says why). */
export function fixHref(place: FixPlace, prefix: string, can: StatusCan, built: ReadonlySet<string> = OFFICE_PAGES): string | null {
  const page = FIX_PAGE[place]
  if (!built.has(page)) return null
  if (place === 'tests' && !can.lots) return null
  return `${prefix}${page}`
}

/** Why a Fix button is held (a message key), or null when it opens its page. */
export function fixHeld(place: FixPlace, can: StatusCan, built: ReadonlySet<string> = OFFICE_PAGES): string | null {
  if (!built.has(FIX_PAGE[place])) return place === 'declarations' ? 'fix.held.declarations' : 'fix.held.settings'
  if (place === 'tests' && !can.lots) return 'fix.held.role'
  return null
}

/** A record's own page (or its panels while its page is not built). */
export const recordHref = (record: { readonly recordType: string; readonly recordId: string; readonly label?: string | null }, prefix: string, built: ReadonlySet<string> = OFFICE_PAGES): string =>
  `${prefix}${recordAddress({ type: record.recordType, id: record.recordId, label: record.label ?? undefined }, built)}`

/** The record a refusal stopped (a work order or a shipment), when the person may open its page. */
export function subjectHref(event: Pick<GateEvent, 'subject'>, prefix: string, can: StatusCan, built: ReadonlySet<string> = OFFICE_PAGES): string | null {
  const type = event.subject.type
  if (type === 'WorkOrder' && !can.workOrders) return null
  if (type === 'Shipment' && !can.shipments) return null
  return recordHref({ recordType: type, recordId: event.subject.id, label: event.subject.number }, prefix, built)
}

/** A style's record (Products › Styles), when built and in the role. */
export const styleHref = (styleId: string, prefix: string, can: StatusCan, built: ReadonlySet<string> = OFFICE_PAGES): string | null =>
  can.styles && built.has('/products/styles/[id]') ? `${prefix}/products/styles/${encodeURIComponent(styleId)}` : null

export type TileKey = 'stylesReady' | 'stylesBlocked' | 'certificatesExpiring90' | 'lotsWithoutCrVi' | 'missingLanguages' | 'shipmentsHeld'
export const TILE_KEYS: readonly TileKey[] = ['stylesReady', 'stylesBlocked', 'certificatesExpiring90', 'lotsWithoutCrVi', 'missingLanguages', 'shipmentsHeld']

/**
 * What a tile does (design cs-kpi "Tile = filter on the matrix below (chip)"): the styles' tiles and the languages are a filter of the
 * board's bar, "shipments held" of the refusals' one; the certificates and the lots open their lists (they are records, not cells).
 */
export type TileAct = { kind: 'filter' } | { kind: 'link'; href: string } | { kind: 'none'; held: string }

export function tileAct(key: TileKey, prefix: string, can: StatusCan, built: ReadonlySet<string> = OFFICE_PAGES): TileAct {
  if (key === 'certificatesExpiring90') return built.has('/compliance/certificates') ? { kind: 'link', href: `${prefix}/compliance/certificates?view=expiring90` } : { kind: 'none', held: 'tile.held.noList' }
  if (key === 'lotsWithoutCrVi') return can.lots && built.has('/compliance/tests') ? { kind: 'link', href: `${prefix}/compliance/tests?view=waiting` } : { kind: 'none', held: 'tile.held.role' }
  return { kind: 'filter' }
}

/** The one field and value of the board's bar a tile is; a row's state and its gap type take each other's place. */
const TILE_PICK: Readonly<Partial<Record<TileKey, readonly [field: 'status' | 'gap', value: string]>>> = { stylesReady: ['status', 'ready'], stylesBlocked: ['status', 'blocked'], missingLanguages: ['gap', 'docLanguage'] }
const HELD = { gate: 'SHIPMENT', state: 'BLOCKED' } as const
const isOnly = (values: readonly string[], value: string) => values.length === 1 && values[0] === value

/** N33: the number of a tile as it is said: with a "+" while there are styles the board has not read (its press reads on). */
export const tileNumber = (key: TileKey, count: string, board: { readonly tilesAtLeast: boolean }): string => (TILE_PICK[key] && board.tilesAtLeast ? `${count}+` : count)

/** Whether a filter tile is the one engaged now. */
export function tileActive(key: TileKey, address: StatusAddress): boolean {
  const pick = TILE_PICK[key]
  if (pick) return isOnly(valuesIn(STATUS_BOARD_FILTERS, address.f, pick[0]), pick[1])
  return key === 'shipmentsHeld' && address.days === 30 && isOnly(valuesIn(GATE_FEED_FILTERS, address.f2, 'gate'), HELD.gate) && isOnly(valuesIn(GATE_FEED_FILTERS, address.f2, 'state'), HELD.state) && withoutField(withoutField(address.f2, 'gate'), 'state') === ''
}

/** Pressing a filter tile: the bar's terms (pressed again, it clears what it set). */
export function tileToggle(key: TileKey, address: StatusAddress): Partial<StatusAddress> {
  const on = !tileActive(key, address)
  const pick = TILE_PICK[key]
  if (pick) {
    const rest = withoutField(withoutField(address.f, 'status'), 'gap')
    return { f: on ? withOlder(STATUS_BOARD_FILTERS, rest, { [pick[0]]: pick[1] }) : rest, crVi: false }
  }
  if (key !== 'shipmentsHeld') return {}
  // Its number is of every product and market: its press shows them all.
  return on ? { f2: withOlder(GATE_FEED_FILTERS, '', HELD), days: 30 } : { f2: '', days: 7 }
}

/** The lots a Cr VI gap opens (Tests & substances, waiting for evidence): Cr VI is per lot, never a style × market cell. */
export const crViHref = (prefix: string, can: StatusCan, built: ReadonlySet<string> = OFFICE_PAGES): string | null => (can.lots && built.has('/compliance/tests') ? `${prefix}/compliance/tests?view=waiting` : null)

// ---- gate refusals ------------------------------------------------------------------------------------------------------------

/** The tone of a refusal's state (with its word). */
export const FEED_TONE: Readonly<Record<FeedState, 'danger' | 'success' | 'warning' | 'neutral'>> = { BLOCKED: 'danger', CLEARED: 'success', OVERRIDDEN: 'warning', OVERRIDE: 'neutral' }

/** A subject's requirement at a gate (an override lifts exactly that). */
export const overrideKeyOf = (event: Pick<GateEvent, 'gate' | 'subject' | 'requirement'>): string => `${event.gate}|${event.subject.id}|${event.requirement.id}`

/**
 * The gate × subject × requirement keys with an override in force now, from every row of the feed (an override row, or a
 * refusal's overrides): another refusal of the same key cannot be overridden again until it ends (the API's IN_FORCE).
 */
export function overridesInForce(events: readonly GateEvent[], now: Date): Set<string> {
  const keys = new Set<string>()
  for (const event of events) {
    if (event.overrides.some((entry) => entry.inForce)) keys.add(overrideKeyOf(event))
    if (event.outcome === 'OVERRIDDEN' && event.overrideUntil && new Date(event.overrideUntil).getTime() > now.getTime()) keys.add(overrideKeyOf(event))
  }
  return keys
}

/** Why "Override…" is held on a refusal (a message key), or null when the person may override it now. */
export function overrideHeld(event: GateEvent, can: StatusCan, offline: boolean, inForce: ReadonlySet<string> = new Set()): string | null {
  if (event.outcome !== 'REFUSED') return 'override.held.notRefusal'
  if (event.state !== 'BLOCKED') return `override.held.state.${event.state}`
  if (inForce.has(overrideKeyOf(event))) return 'override.held.state.OVERRIDDEN'
  if (event.requirement.locked) return 'override.held.locked'
  if (event.requirement.overrideRoleKeys.length === 0) return 'override.held.noRole'
  if (!can.override || !event.mayOverride) return 'override.held.role'
  if (offline) return 'override.held.offline'
  return null
}

// ---- the override (cs-override) ------------------------------------------------------------------------------------------------

/** The API's limits (factory-domain compliance/gates/override): a reason of 10 to 2000 characters; at most 7 days. */
export const OVERRIDE_REASON_MIN = 10
export const OVERRIDE_REASON_MAX = 2000
export const OVERRIDE_DAYS_MAX = 7
const DAY_MS = 24 * 60 * 60 * 1000

/** The latest end an override may have now: the requirement's days, at most 7 (`latestUntil`). */
export const latestUntil = (now: Date, maxDays: number): Date => new Date(now.getTime() + Math.min(Math.max(maxDays, 0), OVERRIDE_DAYS_MAX) * DAY_MS)

/** A business day as YYYY-MM-DD in Rome (the site's zone). */
export const romeDay = (instant: Date): string => new Intl.DateTimeFormat('en-CA', { timeZone: SERVER_DAY_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(instant)

/** The end of a day in Rome as an instant (23:59:59 there). */
export function endOfRomeDay(day: string): Date {
  // Rome is UTC+1 or UTC+2: the later of the two candidates that is still that day in Rome.
  for (const offset of [1, 2]) {
    const candidate = new Date(`${day}T23:59:59.000+0${offset}:00`)
    if (romeDay(candidate) === day) return candidate
  }
  return new Date(`${day}T22:59:59.000Z`)
}

/** The override's end for a picked day: the end of that day in Rome, never later than the latest allowed. */
export function untilOf(day: string, now: Date, maxDays: number): Date {
  const latest = latestUntil(now, maxDays)
  const end = endOfRomeDay(day)
  return end.getTime() > latest.getTime() ? latest : end
}

export interface OverrideDraft {
  reason: string
  /** The last day it holds (YYYY-MM-DD, Rome). */
  day: string
}

/** The first day offered: tomorrow, or today when the requirement allows less than a day. */
export function defaultOverrideDay(now: Date, maxDays: number): string {
  const latest = latestUntil(now, maxDays)
  const tomorrow = romeDay(new Date(now.getTime() + DAY_MS))
  return romeDay(latest) < tomorrow ? romeDay(latest) : tomorrow
}

/** What is wrong with a draft (message keys by field), as the API would refuse it. */
export function overrideProblems(draft: OverrideDraft, now: Date, maxDays: number): { reason?: string; day?: string } {
  const problems: { reason?: string; day?: string } = {}
  const reason = draft.reason.trim()
  if (reason.length < OVERRIDE_REASON_MIN) problems.reason = 'override.problem.reasonShort'
  else if (reason.length > OVERRIDE_REASON_MAX) problems.reason = 'override.problem.reasonLong'
  if (!/^\d{4}-\d{2}-\d{2}$/.test(draft.day)) problems.day = 'override.problem.day'
  else if (draft.day < romeDay(now)) problems.day = 'override.problem.past'
  else if (draft.day > romeDay(latestUntil(now, maxDays))) problems.day = 'override.problem.tooLong'
  else if (untilOf(draft.day, now, maxDays).getTime() <= now.getTime()) problems.day = 'override.problem.past'
  return problems
}

/** Why the override's primary is held (a message key), or null. */
export function overrideSendHeld(draft: OverrideDraft, now: Date, maxDays: number, busy: boolean): string | null {
  if (busy) return 'override.held.busy'
  const problems = overrideProblems(draft, now, maxDays)
  return problems.reason ?? problems.day ?? null
}

/** The words of an API refusal of the override (our own words per kind; the feed re-read shows the state). */
export function overrideRefusalKey(kind: string): string {
  if (kind === 'forbidden') return 'override.refused.role'
  if (kind === 'conflict') return 'override.refused.conflict'
  if (kind === 'invalid') return 'override.refused.invalid'
  if (kind === 'not_found') return 'override.refused.gone'
  return 'override.refused.unavailable'
}

// ---- files and the print window -------------------------------------------------------------------------------------------------

/** The matrix as rows of a file: style, name, brand, then each market's state in words. */
export function boardCsvRows(rows: readonly BoardRow[], markets: readonly string[], words: (state: CellState, missing: number) => string): (string | number | null)[][] {
  return rows.map((row) => [row.style.code, row.style.name, row.style.brand ? `${row.style.brand.code} · ${row.style.brand.name}` : null, ...markets.map((code) => {
    const cell = row.cells.find((entry) => entry.marketCode === code)
    return cell ? `${words(cell.state, cell.missing)}${cell.first ? ` (${cell.first.code})` : ''}` : null
  })])
}

/** A sentence the server has for both readers, in the reader's own. */
export const inOwn = (words: { readonly en: string; readonly it: string }, locale: string | undefined): string => (locale === 'it' ? words.it : words.en)
/** Why, in the reader's language; what a person wrote stays as written. */
export const reasonOf = (event: Pick<GateEvent, 'reason' | 'said'>, locale: string | undefined): string => (event.said ? inOwn(event.said, locale) : event.reason)

/** The refusals as rows of a file (no person on a refusal; an override's office person stays out of the file too). */
export const feedCsvRows = (events: readonly GateEvent[], words: { gate: (gate: Gate) => string; state: (state: FeedState) => string; locale?: string }): (string | number | null)[][] =>
  events.map((event) => [event.at, words.gate(event.gate), event.subject.number ?? event.subject.id, event.style?.code ?? null, event.colourway, sizedCsv(event.size), event.marketCode, event.requirement.code, words.state(event.state), reasonOf(event, words.locale)])

export const actionsCsvRows = (lines: readonly ActionLine[], words: (line: ActionLine) => string = (line) => line.words): (string | number | null)[][] => lines.map((line) => [line.severity, line.styleCode, line.marketCode, line.requirementCode, line.who, words(line)])

/** The print window's address (a new tab; the filters of the board go with it). */
export const printAddress = (prefix: string, address: StatusAddress): string => `${prefix}/compliance/status/print${statusAddressText({ ...address, f2: '', days: 7 })}`

/** The file name of a part's export. */
export const csvName = (part: 'board' | 'refusals' | 'actions', day: string): string => `compliance-status-${part}-${day}.csv`

/** Every cell state in the order the legend reads. */
export const CELL_ORDER: readonly CellState[] = CELL_STATES
