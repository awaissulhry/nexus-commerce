import type { MenuItemDef } from '@nexus/ui/components'
import type { Locale } from '../../../lib/i18n/locales'
import type { Translate } from '../../../lib/i18n/messages'
import type { ColumnId, SheetCase, SheetLine, SheetRead, Tab } from '../../../lib/returns-grid'
import { amountDraft, isTab, OPTIONAL_COLUMNS, say as inLanguage } from '../../../lib/returns-grid/model'
import { csvOf } from '../../_shared/stock/model'
import { FINAL_REPAIR_STAGES, OPEN_REPAIR_STAGES } from '@nexus/factory-domain/sales/repairs/rules'
import { FINAL_RETURN_STATUSES, OPEN_RETURN_STATUSES } from '@nexus/factory-domain/sales/returns/rules'
import { RETURNS_FILTERS } from '@nexus/factory-domain/views/filters/lists/sales'
import { formatTerm, parseTerm } from '@nexus/factory-domain/views/filters/term'
import { addressBar, valuesIn, withoutField } from '../../../list-frame/filters/model'
import type { RepairCounts, RepairRow, ReturnCounts } from './api'
import { lateRowsOf } from './depth/model'
import { repairHref, STAGE_TONE, type ReturnsCan } from './model'
import { sizedCsv } from '../../../lib/size'

/**
 * s4 (N28) — Sales › Returns on THE RETURNS SHEET (lib/returns-grid): the list's own rules without a screen. Its address (a tab, one
 * view the server names inside Open, the filter bar's term — every old `?view=` link still opens its rows), the repairs as read-only
 * lines of the sheet, the cases a view keeps, the five tiles, a case's ⋯, the CSV, and the columns a person hid. Pure: no React, no API client. Words are message
 * keys of `sales-returns` (`depth:` for the W2b parts').
 */

// ---- the address: a tab, one view, the search, the filter bar ------------------------------------------------------------------

/**
 * The views the server names (`?view=`), each a part of the Open tab: the tiles' To inspect and Arrived after the deadline, and an older
 * link's Replacement to send. The other old views are what the filter bar says now (N33): an old link opens them in the bar.
 */
export const SHEET_VIEWS = ['toInspect', 'replacement', 'arrivedLate'] as const
export type SheetView = (typeof SHEET_VIEWS)[number]
const TAB_OF_OLD_VIEW: ReadonlyMap<string, Tab> = new Map([
  ['open', 'OPEN'],
  ['all', 'ALL'],
  ['closed', 'CLOSED'],
])

/** Waiting for the goods: a return authorised, a repair waiting for its garment (the tile). */
export const WAITING_STATES = ['AUTHORISED', 'AWAITING_GOODS'] as const
/** The old views the bar says now; who reads no repair opens "Open returns" as every open case (a repair is nobody's term then). */
const BAR_OF_OLD_VIEW: Readonly<Partial<Record<string, (repairs: boolean) => string>>> = {
  waiting: () => `status:${WAITING_STATES.join(',')}`,
  late: () => 'due:late',
  inRepair: () => 'status:IN_REPAIR',
  openReturns: (repairs) => (repairs ? 'kind:RETURN' : ''),
  openRepairs: () => 'kind:REPAIR,ALTERATION',
}

export interface ListAddress {
  readonly tab: Tab
  readonly view: SheetView | null
  readonly q: string
  /** B-TH-201: one customer's returns and repairs (`?party=<id>`; Sales › Reports' drill sends it), or null. The bar's one customer. */
  readonly party: string | null
  /** N33: the filter bar's term (`?f=`), without its one customer. */
  readonly f: string
}

export const HOME: ListAddress = Object.freeze({ tab: 'OPEN', view: null, q: '', party: null, f: '' })

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** N33: the bar of the page; its one customer stays `?party=` (Sales › Reports and the customer page link so). */
export const returnsBar = addressBar<typeof RETURNS_FILTERS, ListAddress>(RETURNS_FILTERS, { single: { customer: 'party' } })

/** A term with the fields of another that it does not ask yet. */
const withTerm = (term: string, more: string): string => {
  const asked = parseTerm(term).clauses
  return formatTerm([...asked, ...parseTerm(more).clauses.filter((clause) => !asked.some((entry) => entry.key === clause.key))])
}

/** `?tab=` first, else the tab of `?view=`. "Amounts differ" is nobody's tab without the price right (the server refuses it). */
export function addressOf(params: { get(name: string): string | null } | null, price: boolean, repairs = true): ListAddress {
  const of = (name: string) => params?.get(name)?.trim() ?? ''
  const view = of('view')
  const asked = of('tab')
  // Own keys only: `?view=constructor` is no view.
  const old = Object.hasOwn(BAR_OF_OLD_VIEW, view) ? BAR_OF_OLD_VIEW[view] : undefined
  const named = isTab('office', asked) ? asked : (TAB_OF_OLD_VIEW.get(view) ?? HOME.tab)
  const tab = named === 'NOT_EQUAL' && !price ? HOME.tab : named
  // `?partyId=`: the customer page's Money overview writes its link so.
  const party = of('party') || of('partyId')
  return {
    tab,
    view: tab === 'OPEN' && (SHEET_VIEWS as readonly string[]).includes(view) ? (view as SheetView) : null,
    q: params?.get('q') ?? '',
    party: UUID.test(party) ? party.toLowerCase() : null,
    f: old && tab === 'OPEN' ? withTerm(of('f'), old(repairs)) : of('f'),
  }
}

/** The address's query (the Open tab, no view, no filter and an empty search are left out). */
export function queryOf(address: ListAddress, extra: Readonly<Record<string, string | null | undefined>> = {}): string {
  const search = new URLSearchParams()
  if (address.tab !== HOME.tab) search.set('tab', address.tab)
  if (address.view) search.set('view', address.view)
  if (address.party) search.set('party', address.party) // B-TH-201
  if (address.f) search.set('f', address.f) // N33
  if (address.q.trim()) search.set('q', address.q.trim())
  for (const [name, value] of Object.entries(extra)) if (value) search.set(name, value)
  const text = search.toString()
  return text ? `?${text}` : ''
}

/** The states of the bar's Status, in the term of an address (its one customer aside). */
const statesOf = (f: string): readonly string[] => valuesIn(RETURNS_FILTERS, f, 'status')
/** The states each tab can show; "Amounts differ" any. */
const TAB_STATES: Partial<Record<Tab, readonly string[]>> = {
  OPEN: [...OPEN_RETURN_STATUSES, ...OPEN_REPAIR_STAGES],
  ASKED: ['REQUESTED'],
  CLOSED: [...FINAL_RETURN_STATUSES, ...FINAL_REPAIR_STAGES],
}
const holds = (tab: Tab, states: readonly string[]): boolean => TAB_STATES[tab] === undefined || states.every((state) => TAB_STATES[tab]!.includes(state))

/**
 * The address after a press. A view is a part of Open and speaks of the states itself: the bar's Status goes. Another tab drops the view,
 * and the bar's states it can never show (two that cannot meet would show no row).
 */
export function movedTo(address: ListAddress, patch: Partial<ListAddress>): ListAddress {
  const next: ListAddress = {
    ...address,
    ...patch,
    tab: patch.view ? 'OPEN' : (patch.tab ?? address.tab),
    view: patch.view !== undefined ? patch.view : patch.tab !== undefined ? null : address.view,
  }
  if (next.view) return { ...next, f: withoutField(next.f, 'status') }
  const states = statesOf(next.f)
  return states.length > 0 && !states.some((state) => holds(next.tab, [state])) ? { ...next, f: withoutField(next.f, 'status') } : next
}

/**
 * N33: the bar changed. A state picked in the bar takes the view's place, and looks in every case when the tab cannot show it all (a
 * closed state picked on Open).
 */
export function barMoved(address: ListAddress, term: string): ListAddress {
  const next: ListAddress = { ...address, ...returnsBar.change(address, term) }
  const states = statesOf(next.f)
  if (states.length === 0) return next
  return { ...next, view: null, tab: holds(next.tab, states) ? next.tab : 'ALL' }
}

/** N33: what the tiles count under: every field of the bar but its states (each tile picks its own, as its press does). */
export const countedUnder = (address: ListAddress): string => withoutField(returnsBar.term(address), 'status')

/** The link of the notice "n returns are late": the late ones under the same filters as its count. */
export const lateOf = (address: ListAddress): ListAddress => ({ ...HOME, party: address.party, f: withTerm('due:late', withoutField(withoutField(address.f, 'status'), 'due')) })

/** The words of a view's chip. B-W2b-352: "Arrived after the deadline" is the W2b catalogue's. */
export const viewKeyOf = (view: SheetView): string => (view === 'arrivedLate' ? 'depth:late.tile' : `view.${view}`)

// ---- the repairs: read-only lines of the sheet ---------------------------------------------------------------------------------

/** The repairs of both lists (null: not read yet, or the role sees none). */
export interface SheetRepairs {
  readonly open: readonly SheetCase[]
  readonly closed: readonly SheetCase[]
  readonly truncated: boolean
}
export const NO_REPAIRS: SheetRepairs = Object.freeze({ open: [], closed: [], truncated: false })

/** A tab's repairs: All shows every one, Open and Closed their own; nobody asks us for a repair, and a repair has no amounts. */
export function repairsIn(tab: Tab, repairs: SheetRepairs): readonly SheetCase[] {
  if (tab === 'ALL') return [...repairs.open, ...repairs.closed]
  return tab === 'OPEN' ? repairs.open : tab === 'CLOSED' ? repairs.closed : []
}

/** What a repair waits for now, as the sheet's Next step says it of a return; null once it ended. */
export function repairNextOf(row: Pick<RepairRow, 'stage' | 'safety' | 'workOrder'>): string | null {
  switch (row.stage) {
    case 'SHIPPED':
    case 'CANCELLED':
      return null
    case 'RECEIVED':
    case 'APPROVED':
      return row.workOrder && row.workOrder.status !== 'CANCELLED' ? 'next.START' : `next.${row.stage}`
    case 'REPAIRED':
      return row.safety === 'FAILED' ? 'next.FAILED' : row.safety === 'NOT_CHECKED' || row.safety === 'OUTDATED' ? 'next.CHECK' : 'next.SEND'
    default:
      return `next.${row.stage}`
  }
}

const latestOf = (moments: readonly (string | null)[]): string => moments.reduce<string>((latest, at) => (at !== null && at > latest ? at : latest), '')

/** A repair as the sheet draws it: one line that opens its own page, with no money and nothing to type. */
export function repairCaseOf(row: RepairRow, { prefix, people, t }: { prefix: string; people: ReadonlyMap<string, string>; t: Translate }): SheetCase {
  // The page's words are in the reader's language already.
  const words = (text: string) => ({ en: text, it: text })
  const held = words(t('held.isRepair'))
  const next = repairNextOf(row)
  const status = { code: row.stage, words: words(t(`stagePill.${row.stage}`)), tone: STAGE_TONE[row.stage] }
  const line: SheetLine = {
    id: row.id,
    place: 1,
    free: false,
    item: { description: row.style?.name ?? t('row.garment'), order: null, style: null, colourway: null, size: row.size },
    pieces: 1,
    received: row.receivedAt ? 1 : 0,
    reason: { code: row.kind, words: words(row.kind === 'ALTERATION' ? `${t('kind.ALTERATION')}: ${row.problem}` : row.problem) },
    reasonNote: null,
    wish: { code: null, words: words('') },
    state: status.words,
    photos: [],
    productUrl: null,
    decision: null,
    money: null,
    removed: null,
    may: { change: held, takeOut: held, putBack: held, amount: held, photos: held },
  }
  return {
    key: `REPAIR:${row.id}`,
    kind: 'REPAIR',
    id: row.id,
    number: row.number,
    yourRef: null,
    customer: { id: row.party.id, name: row.party.legalName, code: row.party.code },
    channel: null,
    wish: null,
    note: null,
    status,
    next: next === null ? null : { words: words(t(next)), yours: false },
    owner: row.ownerId === null ? null : (people.get(row.ownerId) ?? null),
    late: false,
    readOnly: true,
    href: repairHref(prefix, row.id),
    version: 0,
    opened: row.createdAt,
    lastUpdate: latestOf([row.createdAt, row.receivedAt, row.repairedAt, row.shippedAt]),
    photos: [],
    pictureUrl: null,
    lines: [line],
    out: [],
    may: { addRows: held, addPhotos: held, cancel: held },
  }
}

// ---- what the sheet shows ------------------------------------------------------------------------------------------------------

/** The returns a view names (the server's own lists): their status alone would show graded and already replaced ones too. */
export interface NamedReturns {
  readonly ids: readonly string[]
  readonly truncated: boolean
}

/**
 * The read as the page shows it: the view's cases only, the tabs' counts with the repairs (the sheet counts the returns), and "only the
 * first are shown" when any of its reads was cut. Null while a view's named returns are not read: never all the open ones under its chip.
 */
export function shownRead(read: SheetRead, { view, named, q, repairs }: { view: SheetView | null; named: NamedReturns | null; q: string; repairs: SheetRepairs }): SheetRead | null {
  const tabs = read.tabs.map((tab) => ({ ...tab, count: tab.count + repairsIn(tab.id, repairs).length }))
  const cut = read.truncated || repairs.truncated
  if (view === null) return { ...read, tabs, truncated: cut }
  if (named === null) return null
  const ids = new Set(named.ids)
  const late = lateRowsOf(read.cases, { rows: named.ids.map((id) => ({ id })), truncated: named.truncated })
  // With a search a named return that is not here was searched away, not cut.
  return { ...read, tabs, truncated: cut || (q.trim() === '' ? late.truncated : named.truncated), cases: read.cases.filter((item) => item.kind === 'RETURN' && ids.has(item.id)) }
}

// ---- the tiles -----------------------------------------------------------------------------------------------------------------

export type TileKey = 'asked' | 'waiting' | 'toInspect' | 'notEqual' | 'arrivedLate'
export interface Tile {
  readonly key: TileKey
  /** Null: not read, or its read failed: "—", never 0. */
  readonly count: number | null
  readonly pressed: boolean
  /** Where a press goes; pressed already: back to every open case. Only "Waiting for goods" says the bar's term (its two states). */
  readonly to: Pick<ListAddress, 'tab' | 'view'> & { readonly f?: string }
}
export interface TileCounts {
  readonly returns: ReturnCounts | null
  readonly repairs: RepairCounts | null
  readonly arrivedLate: number | null
}

/** The five tiles, in order. Money wall: without the price right there is no "Amounts differ" tile at all. */
export function tilesOf(counts: TileCounts, read: SheetRead | null, address: ListAddress, price: boolean): Tile[] {
  const states = statesOf(address.f)
  const waiting = address.tab === 'OPEN' && address.view === null && states.length === WAITING_STATES.length && WAITING_STATES.every((state) => states.includes(state))
  const tile = (key: TileKey, count: number | null, to: Pick<ListAddress, 'tab' | 'view'>): Tile => {
    if (key === 'waiting') {
      const rest = withoutField(address.f, 'status')
      return { key, count, pressed: waiting, to: waiting ? { tab: HOME.tab, view: HOME.view, f: rest } : { ...to, f: withTerm(`status:${WAITING_STATES.join(',')}`, rest) } }
    }
    const pressed = address.tab === to.tab && address.view === to.view
    return { key, count, pressed, to: pressed ? { tab: HOME.tab, view: HOME.view } : to }
  }
  const { returns, repairs } = counts
  return [
    tile('asked', returns?.asked ?? null, { tab: 'ASKED', view: null }),
    tile('waiting', returns ? returns.waiting + (repairs?.awaiting ?? 0) : null, { tab: 'OPEN', view: null }),
    tile('toInspect', returns?.toInspect ?? null, { tab: 'OPEN', view: 'toInspect' }),
    ...(price ? [tile('notEqual', read?.tabs.find((tab) => tab.id === 'NOT_EQUAL')?.count ?? null, { tab: 'NOT_EQUAL', view: null })] : []),
    tile('arrivedLate', counts.arrivedLate, { tab: 'OPEN', view: 'arrivedLate' }),
  ]
}

// ---- a case's ⋯ (after Open) ---------------------------------------------------------------------------------------------------

const OPEN_STATUSES: readonly string[] = ['REQUESTED', 'AUTHORISED', 'RECEIVED', 'INSPECTED']

/** The page's own acts of a case. A held one stays in the list and says why under its name. */
export function caseItemsOf(item: SheetCase, can: ReturnsCan, t: Translate, hands: { readonly onClose: (item: SheetCase) => void; readonly onCopy: (text: string) => void }): MenuItemDef[] {
  const repair = item.kind === 'REPAIR'
  const status = item.status.code
  const receiveHeld = !(repair ? can.repairsReceive : can.receive)
    ? t(repair ? 'held.right.repairsReceive' : 'held.right.receive')
    : status !== (repair ? 'AWAITING_GOODS' : 'AUTHORISED')
      ? t('held.notWaiting')
      : null
  const repairHeld = repair ? t('held.isRepair') : !can.repairsManage ? t('held.right.repairsManage') : null
  const closeHeld = repair ? t('held.repairsNoClose') : !can.manage ? t('held.right.manage') : !OPEN_STATUSES.includes(status) ? t('held.notOpen') : null
  const act = (id: string, label: string, held: string | null, go: Pick<MenuItemDef, 'href' | 'onSelect' | 'description'>): MenuItemDef => (held === null ? { id, label, ...go } : { id, label, disabled: true, description: held })
  return [
    { id: 'tab', label: t('row.openNewTab'), href: item.href, target: '_blank' },
    act('receive', t('row.markReceived'), receiveHeld, { href: `${item.href}?do=receive` }),
    act('repair', t('row.makeRepair'), repairHeld, { href: `${item.href}?tab=inspection`, description: t('row.makeRepairHint') }),
    act('close', t('row.close'), closeHeld, { onSelect: () => hands.onClose(item) }),
    { id: 'copy', label: t('row.copy'), onSelect: () => hands.onCopy(item.number) },
  ]
}

// ---- Export (CSV) --------------------------------------------------------------------------------------------------------------

const CSV_COLUMNS = ['case', 'customer', 'theirRef', 'order', 'item', 'size', 'pieces', 'received', 'reason', 'wish', 'status', 'decision', 'owner'] as const
const CSV_MONEY = ['currency', 'brand', 'factory'] as const

/**
 * The cases as CSV, one line per row (a repair is one line). Money wall: the two amounts and their currency are columns only with the
 * price right, as plain amounts ("480.00"), the form the sheet's own money field opens.
 */
export function casesCsv(cases: readonly SheetCase[], price: boolean, t: Translate, locale: Locale): string {
  const rows = cases.flatMap((item) =>
    (item.lines.length > 0 ? item.lines : [null]).map((line) => [
      item.number,
      item.customer?.name,
      item.yourRef,
      line?.item.order ? inLanguage(line.item.order.label, locale) : null,
      line?.item.description,
      sizedCsv(line?.item.size),
      line?.pieces,
      line?.received,
      line ? [inLanguage(line.reason.words, locale), line.reasonNote].filter(Boolean).join(': ') : null,
      line ? inLanguage(line.wish.words, locale) : null,
      inLanguage(item.status.words, locale),
      line?.decision ? inLanguage(line.decision, locale) : null,
      item.owner,
      ...(price ? [line?.money?.currency, amountDraft(line?.money?.brand ?? null), amountDraft(line?.money?.factory ?? null)] : []),
    ]),
  )
  return csvOf([...CSV_COLUMNS, ...(price ? CSV_MONEY : [])].map((column) => t(`csv.${column}`)), rows)
}

// ---- the columns a person hid --------------------------------------------------------------------------------------------------

/** Kept in this browser, per person (as the orders sheet keeps its own columns). */
export const hiddenKeyOf = (person: string): string => `fw.returns-sheet.hidden.${person}`

/** The stored columns that may be hidden; nothing stored, or a bad value: every column is shown. */
export function hiddenFromStore(raw: string | null): ReadonlySet<ColumnId> {
  try {
    const value: unknown = JSON.parse(raw ?? '[]')
    return new Set(Array.isArray(value) ? OPTIONAL_COLUMNS.filter((column) => value.includes(column)) : [])
  } catch {
    return new Set()
  }
}

export function hiddenAfter(hidden: ReadonlySet<ColumnId>, column: ColumnId, shown: boolean): ReadonlySet<ColumnId> {
  const next = new Set(hidden)
  if (shown) next.delete(column)
  else next.add(column)
  return next
}
