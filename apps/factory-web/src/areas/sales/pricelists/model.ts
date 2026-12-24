import { addDays } from '@nexus/factory-domain/sales/quotes/quotes'
import { activationPlan, marginPctOf, raiseByPct, type VersionFacts } from '@nexus/factory-domain/sales/pricelists/pricelists'
import { isCurrencyCode } from '@nexus/factory-domain/core/money'
import { parsePrice } from '../quotes/model'
import { PRICE_LIST_FILTERS } from '@nexus/factory-domain/views/filters/lists/sales' // N33
import { addressBar, termOfAddress, valuesIn } from '../../../list-frame/filters/model' // N33
import { formatNumber } from '../../../lib/i18n/format'
import type { Locale } from '../../../lib/i18n/locales'
import { PRICE_LIST_KINDS, type PriceEntry, type PriceListDetail, type PriceListKind, type PriceListRow, type PriceListState, type PriceVersion } from './api'
import { SERVER_DAY_ZONE } from '../../../lib/i18n/clock'

/**
 * Sales › Price lists & contracts (SCR-106; design sales.pricelists and its record "Price list"): the pure rules the
 * screens draw — what a person may do (and why not, in words), the saved rows and tiles as ONE filter model kept in the
 * address, which version the Prices tab shows, the New price list checks, the activation's plan and its held reasons
 * (factory-domain's own `activationPlan`), and "Raise by %" (factory-domain `raiseByPct`, to the currency's minor unit).
 * No fetching, no React: the tests hold them.
 */

export type Tone = 'neutral' | 'info' | 'success' | 'warning' | 'danger'

/** A sentence of the `pricelists` catalogue with its values. */
export interface Phrase {
  key: string
  params?: Record<string, string | number>
}

export interface PriceListAbilities {
  view: boolean
  manage: boolean
  /** On one list (`onList`): why it is not theirs to change, a key of `held`; left out: their role keeps no list. */
  manageHeld?: 'everyCustomer' | 'notTheirs' | undefined
  /** On one list: they give it to a customer (left out: as `manage`). */
  give?: boolean | undefined
  /** Giving a list to customers also needs parties.manage on each (the API checks every party). */
  partiesManage: boolean
  partiesView: boolean
  /** The style picker (Add a price). */
  styles: boolean
  threads: boolean
  price: boolean
  cost: boolean
  margin: boolean
}

export function abilitiesOf(permissions: readonly string[]): PriceListAbilities {
  const held = new Set(permissions)
  return {
    view: held.has('pricelists.view'),
    manage: held.has('pricelists.manage'),
    partiesManage: held.has('parties.manage'),
    partiesView: held.has('parties.view'),
    styles: held.has('product.styles.view'),
    threads: held.has('threads.read'),
    price: held.has('money.price'),
    cost: held.has('money.cost'),
    margin: held.has('money.margin'),
  }
}

/** The same on one list: who is kept to some customers keeps the lists of theirs alone, and the API says which one is not. */
export function onList(can: PriceListAbilities, list: Pick<PriceListDetail, 'changeHeld' | 'giveHeld'> | null): PriceListAbilities {
  if (!list || !can.manage || (!list.changeHeld && !list.giveHeld)) return can
  return { ...can, manage: !list.changeHeld, manageHeld: (list.changeHeld ?? list.giveHeld) === 'EVERY_CUSTOMER' ? 'everyCustomer' : 'notTheirs', give: !list.giveHeld }
}
/** Why this person changes nothing here (a key; the prices' and the rules' catalogues both have it). */
export const manageHeldKey = (can: Pick<PriceListAbilities, 'manageHeld'>): string => `held.${can.manageHeld ?? 'noManage'}`

/** Today in Rome (the sites' default zone), as YYYY-MM-DD. */
export function romeToday(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: SERVER_DAY_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)
}

export const STATE_TONE: Record<PriceListState, Tone> = { DRAFT: 'neutral', SCHEDULED: 'info', IN_FORCE: 'success', EXPIRED: 'warning', ARCHIVED: 'neutral' }
export const VERSION_TONE: Record<PriceVersion['status'], Tone> = { DRAFT: 'neutral', ACTIVE: 'success' }

// ---- the list: saved rows, tiles, filters (one filter model, in the address) ----------------------------------------------

/** Rows ▾ (design savedRows Active · Drafts · Expired · All, + Archived to reach an archived list again). */
export const LIST_ROWS = ['active', 'drafts', 'expired', 'all', 'archived'] as const
export type ListRows = (typeof LIST_ROWS)[number]
/** The tiles (design: Active · Starting in 30 days · Expiring in 30 days; Contracts is Later). */
export const LIST_TILES = ['active', 'starting', 'ending'] as const
export type ListTile = (typeof LIST_TILES)[number]

export interface ListFilters {
  rows: ListRows
  /** A tile pressed for the two date tiles (Active is a saved row). */
  soon: 'starting' | 'ending' | null
  /** An older link's kind (N33: the filter bar's now; a change of the bar takes it out of the address). */
  kind: PriceListKind | null
  q: string
  /** N33: the filter bar's term. */
  f: string
}

export const NO_FILTERS: ListFilters = { rows: 'all', soon: null, kind: null, q: '', f: '' }

/** N33: the filter bar and the address: a saved row of one state is the bar's state; the two date tiles filter beside it. */
const BAR = addressBar<typeof PRICE_LIST_FILTERS, ListFilters>(PRICE_LIST_FILTERS, {
  views: { key: 'rows', field: 'state', states: { active: 'IN_FORCE', drafts: 'DRAFT', expired: 'EXPIRED', archived: 'ARCHIVED' }, all: 'all', base: 'all' },
  older: { kind: (filters) => filters.kind },
  cleared: { kind: null },
})
export const barTerm = BAR.term
export const barChange = (filters: ListFilters, term: string): ListFilters => {
  // "Starting" holds only lists that start later, "Ending" only active ones: another state looks in every list.
  const states = valuesIn(PRICE_LIST_FILTERS, term, 'state')
  const kept = states.length === 0 || (filters.soon !== null && states.includes(filters.soon === 'starting' ? 'SCHEDULED' : 'IN_FORCE'))
  return { ...filters, ...BAR.change(filters, term), soon: kept ? filters.soon : null }
}
/** A saved row (Rows ▾) or a date tile: the bar's state goes, two states at once would show no row. */
export const rowsPicked = (filters: ListFilters, rows: ListRows, soon: ListFilters['soon'] = null): ListFilters => ({ ...filters, ...BAR.view(filters, rows), soon })
/** What the API is asked beside the saved row's state. */
export const barAsked = (filters: ListFilters): string => BAR.term({ ...filters, rows: 'all' })

/** The state the API filters by for a saved row (null: every list that is not archived). */
export function stateOfRows(rows: ListRows): PriceListState | null {
  return rows === 'active' ? 'IN_FORCE' : rows === 'drafts' ? 'DRAFT' : rows === 'expired' ? 'EXPIRED' : rows === 'archived' ? 'ARCHIVED' : null
}

/** The filters in the address (`?rows=drafts&soon=ending&kind=CUSTOMER&q=…`), so a filtered list can be shared. */
export function filtersOf(params: Pick<URLSearchParams, 'get'> | null): ListFilters {
  const rows = params?.get('rows') ?? ''
  const soon = params?.get('soon') ?? ''
  const kind = params?.get('kind') ?? ''
  return {
    rows: (LIST_ROWS as readonly string[]).includes(rows) ? (rows as ListRows) : 'all',
    soon: soon === 'starting' || soon === 'ending' ? soon : null,
    kind: (PRICE_LIST_KINDS as readonly string[]).includes(kind) ? (kind as PriceListKind) : null,
    q: params?.get('q') ?? '',
    f: termOfAddress(params),
  }
}

export function searchOf(filters: ListFilters): string {
  const search = new URLSearchParams()
  if (filters.rows !== 'all') search.set('rows', filters.rows)
  if (filters.soon) search.set('soon', filters.soon)
  if (filters.kind) search.set('kind', filters.kind)
  if (filters.q.trim()) search.set('q', filters.q.trim())
  if (filters.f) search.set('f', filters.f)
  const text = search.toString()
  return text ? `?${text}` : ''
}

/** A tile is a named saved filter: pressing it filters (Active as the bar's state, a date tile as its chip); pressing it again takes it away. */
export function filtersOfTile(tile: ListTile, current: ListFilters): ListFilters {
  if (tile === 'active') return rowsPicked(current, current.rows === 'active' && !current.soon ? 'all' : 'active')
  return current.soon === tile ? { ...current, soon: null } : rowsPicked(current, 'all', tile)
}

export function tileOf(filters: ListFilters): ListTile | null {
  if (filters.soon) return filters.soon
  return filters.rows === 'active' ? 'active' : null
}

/** What filters beside the bar (a date tile, the search): its own chips, and an empty list's own words. */
export function besideBar(filters: ListFilters): number {
  return (filters.soon ? 1 : 0) + (filters.q.trim() ? 1 : 0)
}

/** The rows a date tile keeps (the API answers the lists by state; starting / ending are its row flags). */
export function rowsShown(rows: readonly PriceListRow[] | null, filters: ListFilters): PriceListRow[] | null {
  if (!rows) return null
  if (filters.soon === 'starting') return rows.filter((row) => row.startsSoon)
  if (filters.soon === 'ending') return rows.filter((row) => row.endsSoon)
  return [...rows]
}

/** A tile's number: the list's total under that filter; unknown is '—', never 0. */
export function tileValue(tiles: { inForce: number; startingIn30Days: number; endingIn30Days: number } | null, tile: ListTile): string {
  if (!tiles) return '—'
  return String(tile === 'active' ? tiles.inForce : tile === 'starting' ? tiles.startingIn30Days : tiles.endingIn30Days)
}

/** The bulk reach of "Archive N": lists that are not archived and price nobody (the API refuses the others; said before the click). */
export function archiveReach(rows: readonly PriceListRow[]): { reach: PriceListRow[]; skipped: PriceListRow[] } {
  const reach = rows.filter((row) => row.status === 'ACTIVE' && row.customers === 0)
  return { reach, skipped: rows.filter((row) => !reach.includes(row)) }
}

// ---- New price list ------------------------------------------------------------------------------------------------------

export interface NewListDraft {
  companyId: string
  code: string
  name: string
  kind: PriceListKind
  currency: string
  baseListId: string
  validFrom: string
  validTo: string
  note: string
}

/** "Every company" in the New price list's company choice (sent as null). */
export const EVERY_COMPANY = 'every-company'

/** `kind`: what the door asks for ("Get the factory ready": the list for everybody). */
export function emptyNewList(companyId: string, kind: string | null = null): NewListDraft {
  return { companyId, code: '', name: '', kind: kind === 'BASE' ? 'BASE' : 'CUSTOMER', currency: 'EUR', baseListId: '', validFrom: '', validTo: '', note: '' }
}

const CODE = /^[A-Z0-9][A-Z0-9._-]*$/

/** What stops Create draft, per field (message keys), checked as the API will. */
export function newListProblems(draft: NewListDraft, today: string): Partial<Record<keyof NewListDraft, string>> {
  const problems: Partial<Record<keyof NewListDraft, string>> = {}
  const code = draft.code.trim().toUpperCase()
  if (code === '') problems.code = 'new.problem.codeMissing'
  else if (code.length > 40 || !CODE.test(code)) problems.code = 'new.problem.code'
  if (draft.name.trim() === '') problems.name = 'new.problem.nameMissing'
  else if (draft.name.trim().length > 200) problems.name = 'new.problem.nameLong'
  if (!isCurrencyCode(draft.currency.trim().toUpperCase())) problems.currency = 'new.problem.currency'
  if (draft.kind === 'BASE' && draft.baseListId) problems.baseListId = 'new.problem.baseOfBase'
  if (draft.validFrom && draft.validFrom < today) problems.validFrom = 'new.problem.fromPast'
  if (draft.validFrom && draft.validTo && draft.validTo < draft.validFrom) problems.validTo = 'new.problem.toBefore'
  if (draft.note.trim().length > 2000) problems.note = 'new.problem.noteLong'
  return problems
}

export function newListBody(draft: NewListDraft) {
  const text = (value: string) => (value.trim() === '' ? null : value.trim())
  return {
    companyId: draft.companyId === EVERY_COMPANY || draft.companyId === '' ? null : draft.companyId,
    code: draft.code.trim().toUpperCase(),
    name: draft.name.trim(),
    kind: draft.kind,
    currency: draft.currency.trim().toUpperCase(),
    baseListId: draft.kind === 'BASE' ? null : text(draft.baseListId),
    note: text(draft.note),
    validFrom: text(draft.validFrom),
    validTo: text(draft.validTo),
  }
}

/** The lists a new one may fall back to: active, of its company or every company, in its currency, not itself. */
export function baseChoices(lists: readonly PriceListRow[], companyId: string | null, currency: string, except?: string): PriceListRow[] {
  return lists.filter((list) => list.status === 'ACTIVE' && list.id !== except && list.currency === currency.trim().toUpperCase() && (list.companyId === null || list.companyId === companyId))
}

// ---- the record ----------------------------------------------------------------------------------------------------------

// B-W2b-343: Breaks & surcharges after Prices.
// B-TH-258 (the rule of picture 38, the tabs of 08-tabs.tsv): 5 → 4 — Activity goes (its tools in the docked thread's "⋯", R-ACT).
export const RECORD_TABS = ['prices', 'breaks', 'customers', 'versions'] as const
export type RecordTab = (typeof RECORD_TABS)[number]

/** B-TH-258: every old ?tab= keeps working (R-8): activity → Prices with the thread opened (RecordFrame reads the address on arrival). */
export const MERGED_TABS: Readonly<Record<string, RecordTab>> = { activity: 'prices' }

/** The tab an address asks for: one of the four, an old one's new home, else Prices. */
export function tabOf(asked: string | null | undefined): RecordTab {
  const value = asked ?? ''
  return (RECORD_TABS as readonly string[]).includes(value) ? (value as RecordTab) : (Object.hasOwn(MERGED_TABS, value) ? MERGED_TABS[value]! : 'prices') // TH-6 part B: never a name of Object's own (?tab=constructor)
}

/** B-TH-258: a tab whose body is a wide grid (the prices, the size surcharges): the docked thread takes one third under 1600 px (PL1, R-18). */
export const isWideTab = (tab: RecordTab): boolean => tab === 'prices' || tab === 'breaks'

/** The version the Prices tab shows: the one asked (`?version=`), else the draft being edited, else the one in force. */
export function versionToShow(list: Pick<PriceListDetail, 'versions' | 'draftVersionId' | 'shownVersion'>, asked: string | null | undefined): PriceVersion | null {
  const byId = (id: string | null | undefined) => (id ? (list.versions.find((version) => version.id === id) ?? null) : null)
  return byId(asked) ?? byId(list.draftVersionId) ?? byId(list.shownVersion?.id) ?? list.versions[0] ?? null
}

/** Why the shown prices cannot be changed (a message key), or null when they can (autosave per cell). */
export function pricesHeld(list: Pick<PriceListDetail, 'status' | 'draftVersionId'>, version: Pick<PriceVersion, 'status'> | null, can: Pick<PriceListAbilities, 'manage' | 'manageHeld' | 'price'>): string | null {
  if (!can.price) return 'held.noPrice'
  if (list.status === 'ARCHIVED') return 'held.archived'
  if (!can.manage) return manageHeldKey(can)
  if (!version) return 'held.noVersion'
  if (version.status !== 'DRAFT') return list.draftVersionId ? 'held.activeHasDraft' : 'held.activeVersion'
  return null
}

/** Why Make next version is held, or null. One draft at a time. */
export function nextVersionHeld(list: Pick<PriceListDetail, 'status' | 'draftVersionId'>, can: Pick<PriceListAbilities, 'manage' | 'manageHeld'>): string | null {
  if (!can.manage) return manageHeldKey(can)
  if (list.status === 'ARCHIVED') return 'held.archived'
  if (list.draftVersionId) return 'held.oneDraft'
  return null
}

/** Why customers cannot be added or removed here, or null. */
export function customersHeld(list: Pick<PriceListDetail, 'status' | 'kind'>, can: Pick<PriceListAbilities, 'manage' | 'manageHeld' | 'give' | 'partiesManage'>): string | null {
  if (!(can.give ?? can.manage)) return manageHeldKey(can)
  if (!can.partiesManage) return 'held.noPartiesManage'
  if (list.status === 'ARCHIVED') return 'held.archived'
  return null
}

/** Why Archive is held, or null (the API refuses while customers are priced from it or a list falls back to it). */
export function archiveHeld(list: Pick<PriceListDetail, 'status' | 'customers' | 'fallbackOf'>, can: Pick<PriceListAbilities, 'manage' | 'manageHeld'>): Phrase | null {
  if (!can.manage) return { key: manageHeldKey(can) }
  if (list.status === 'ARCHIVED') return { key: 'held.archived' }
  if (list.customers.length > 0) return { key: 'held.archiveCustomers', params: { count: list.customers.length } }
  const active = list.fallbackOf.filter((other) => other.status === 'ACTIVE')
  if (active.length > 0) return { key: 'held.archiveFallback', params: { lists: active.map((other) => other.code).join(', ') } }
  return null
}

// ---- Activate version ------------------------------------------------------------------------------------------------------

export interface ActivateCheck {
  /** Why Activate is held (in words), or null. */
  held: Phrase | null
  /** The version in force at the new start, ended the day before. */
  ends: { revision: number; validTo: string } | null
}

/** The activation's plan from factory-domain's own rule, in this screen's words: back in time, a later version cut away. */
export function activateCheck(versions: readonly PriceVersion[], draftId: string, validFrom: string, validTo: string, today: string): ActivateCheck {
  if (!validFrom) return { held: { key: 'activate.held.from' }, ends: null }
  if (validFrom < today) return { held: { key: 'activate.held.past', params: { today } }, ends: null }
  if (validTo && validTo < validFrom) return { held: { key: 'activate.held.order' }, ends: null }
  const facts: VersionFacts[] = versions.map((version) => ({ id: version.id, revision: version.revision, status: version.status, validFrom: version.validFrom, validTo: version.validTo }))
  const later = versions.find((version) => version.status === 'ACTIVE' && version.validFrom !== null && version.validFrom >= validFrom && version.validFrom <= (validTo || '9999-12-31'))
  if (later) return { held: { key: 'activate.held.later', params: { revision: later.revision, date: later.validFrom! } }, ends: null }
  const plan = activationPlan(facts, draftId, validFrom, validTo || null, today)
  if (!plan.ok) return { held: { key: 'activate.held.other' }, ends: null }
  const end = plan.plan.end
  return { held: null, ends: end ? { revision: end.revision, validTo: end.validTo } : null }
}

/** The activation's first day by default: the draft's planned day when still ahead, else today. */
export function defaultActivationDay(version: Pick<PriceVersion, 'validFrom'>, today: string): string {
  return version.validFrom && version.validFrom >= today ? version.validFrom : today
}

/** The day before (YYYY-MM-DD). */
export const dayBefore = (day: string): string => addDays(day, -1)

// ---- prices --------------------------------------------------------------------------------------------------------------

/** A typed percent for "Raise by %" ("5", "-3", "2,5"); null when it is not one (above -100, at most 4 places). */
export function parseRaisePct(text: string): string | null {
  const normalised = text.trim().replace(',', '.').replace(/%$/, '').trim()
  if (!/^[+-]?\d{1,4}(\.\d{1,4})?$/.test(normalised)) return null
  const value = Number(normalised)
  if (!Number.isFinite(value) || value <= -100 || value === 0) return null
  return normalised.replace(/^\+/, '')
}

export interface RaiseRow {
  entry: PriceEntry
  now: string
  next: string
  /** The margin at the new price (only with the cost and margin grains and a known cost). */
  marginNext: string | null
}

/** "Raise by %" over the chosen rows: each price × (1 + pct ÷ 100), rounded to the minor unit, with its new margin. */
export function raisePlan(entries: readonly PriceEntry[], ids: readonly string[], pct: string, currency: string): RaiseRow[] {
  const code = isCurrencyCode(currency) ? currency : 'EUR'
  return entries
    .filter((entry) => ids.includes(entry.id) && entry.unitPrice !== undefined)
    .map((entry) => {
      const next = raiseByPct(entry.unitPrice!, pct, code)
      return { entry, now: entry.unitPrice!, next, marginNext: entry.standardCost !== undefined ? marginPctOf(next, entry.standardCost ?? null) : null }
    })
}

/** A typed list price as the API takes it (either language's way); null when it is not one or not above 0. */
export function parseListPrice(text: string): string | null {
  const parsed = parsePrice(text)
  return parsed !== null && Number(parsed) > 0 ? parsed : null
}

/** The Prices grid's columns by grain: the price with money.price, the standard cost with money.cost, the margin with money.margin. */
export function priceColumnIds(can: Pick<PriceListAbilities, 'price' | 'cost' | 'margin'>): string[] {
  return ['style', 'colour', ...(can.price ? ['price'] : []), ...(can.cost ? ['cost'] : []), ...(can.margin ? ['margin'] : [])]
}

/** The rows of the Prices grid, ordered by style code, the style's own price ("every colourway") first. */
export function sortedEntries(entries: readonly PriceEntry[]): PriceEntry[] {
  return [...entries].sort((a, b) => (a.style.code === b.style.code ? (a.colourway?.code ?? '').localeCompare(b.colourway?.code ?? '') : a.style.code.localeCompare(b.style.code)))
}

/** The entries a search keeps (style code or name, colourway code or name). */
export function entriesMatching(entries: readonly PriceEntry[], q: string): PriceEntry[] {
  const query = q.trim().toLowerCase()
  if (!query) return [...entries]
  return entries.filter((entry) => [entry.style.code, entry.style.name, entry.colourway?.code ?? '', entry.colourway?.name ?? ''].some((text) => text.toLowerCase().includes(query)))
}

/** "Add a price": a style (and a colourway or every one) not priced yet in this version. */
export function alreadyPriced(entries: readonly PriceEntry[], styleId: string, colourwayId: string | null): boolean {
  return entries.some((entry) => entry.styleId === styleId && entry.colourwayId === colourwayId)
}

// ---- export ---------------------------------------------------------------------------------------------------------------

const csvCell = (value: string | number | null | undefined): string => {
  const text = value === null || value === undefined ? '' : String(value)
  return /[",;\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

/** Export N / This view (CSV): the lists as the grid shows them (no price: a list's prices are its record's). */
export function listsCsv(rows: readonly PriceListRow[], words: { header: (key: string) => string; kind: (kind: PriceListKind) => string; state: (state: PriceListState) => string }): string {
  const head = ['code', 'name', 'kind', 'currency', 'customers', 'validFrom', 'validTo', 'styles', 'version', 'state'].map((key) => csvCell(words.header(`csv.${key}`)))
  const body = rows.map((row) =>
    [row.code, row.name, words.kind(row.kind), row.currency, row.customers, row.shownVersion?.validFrom ?? '', row.shownVersion?.validTo ?? '', row.stylesPriced, row.shownVersion?.revision ?? '', words.state(row.state)].map(csvCell).join(';'),
  )
  return [head.join(';'), ...body].join('\n')
}

/**
 * gh-s1-visual (glitch hunt 12-07, V03-P26): a standard cost shown as money — two decimals ("€ 290.44"), never the three or four a unit
 * price may carry ("€ 290.439" beside "€ 450" read as a typo). The cost sheet keeps its own figure; this is only how the column says it.
 */
export function costMoney(value: string | null | undefined, currency: string, locale: Locale): string {
  if (value === null || value === undefined || value === '') return '—'
  const number = Number(value)
  if (!Number.isFinite(number)) return '—'
  return formatNumber(number, locale, { style: 'currency', currency, minimumFractionDigits: 2, maximumFractionDigits: 2 })
}
