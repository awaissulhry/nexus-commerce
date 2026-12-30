import { BUSINESS_TIME_ZONE, businessDate, type BusinessDate } from '@nexus/factory-domain/core/time'
import type { Grain } from '@nexus/factory-domain/auth/grains/grains'
// B-PR-09: the customer term of a list's address, and the refusal of a view that mixes customers.
import { inWords, said, ValidationError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { EVERY_PARTY_WORDS, reachesEveryParty, type Actor, type Permission } from '@nexus/factory-domain/core/permissions'
import { can, type ScopedRecord } from '@nexus/factory-domain/core/permissions' // B-SA-020
import type { AskedColumn } from '@nexus/factory-domain/views/exports' // B-SA-020
import type { CellValue } from '@nexus/factory-domain/imports/cells'
import type { ExportCell, ExportFormat, ExportLocale } from '@nexus/factory-domain/views/exports'
import { LIST_KEY } from '@nexus/factory-domain/views/state'
import { readTerm, withAsk, type ListFilterSpec } from '@nexus/factory-domain/views/filters/spec' // N33
import { FILTER_TERM } from '@nexus/factory-domain/views/filters/term'
import type { CommandCaller } from '../../core/command'
import { zoneToSay, type GroupToday } from '../../core/today'

/**
 * The lists that can be exported (B-W2a-23; PLT-179): one export source per list, in `sources/` (one file per list,
 * listed in sources/index.ts), named by the list's page id (`sales.orders`) as the web's list frame names it. A source
 * says how to read its list as the person who asked — through the list's OWN read (the module's list function), so the
 * file holds exactly the rows the screen shows that person, with the same filters and scopes — and what each of the
 * screen's columns holds:
 *
 *   permission  the list's own view permission (asked over the screen's company, beside views.export)
 *   query       the list's address terms (the frame sends the screen's address: `late=true&q=rossi`) → its read's query;
 *               unknown terms are ignored, a bad one is a ValidationError (the list itself would refuse it)
 *   read        one page of rows in the list's order and the cursor of the next page
 *   columns     by the frame's column id: the cell (factory-domain views/exports ExportCell) and, for money, its grain:
 *               a column of a grain the person does not hold is never read into the file (it is named instead)
 *   words       the words of the codes a cell names (statuses), per language (the file is in the person's language)
 *   formats     CSV and XLSX by default (+ XLSX_REIMPORT when the source names its importer, below)
 *
 * W2b (B-W2b-11; PLT-184) adds, each optional:
 *   page        the list's address under /w/<company> (`/sales/orders`; default: the list key with `/` for its dots):
 *               the link of the e-mail that says the file is ready (`?export=<job>` opens the job on its list)
 *   refusal     why the person may not export it beyond `permission`, in words (a report they may not run), or null;
 *               B-SA-021: it reads the view's query too (a term only some may use: Sales › Orders' rider, `profile=`)
 *   count       how many rows the view holds, read before the run (JobProgress "38 of 61"); without it the worker
 *               counts by reading the list once without writing (factory-domain views/export/progress.ts)
 *   reimport    "Full file for re-import (XLSX)": the importer (platform/imports registry key) whose layout the file
 *               has and the key of each row (the importer's key columns). The worker reads every importer column the
 *               person may see (money only with its grain) through the importer's own load, so the file reads back
 *               through the same importer as UNCHANGED rows until someone edits a cell.
 *
 * B-W2b-13 (Z16:02), optional:
 *   idOf        a row's id as the web list frame names the row (its rowId); default the row's `id`. An export of the
 *               SELECTED rows (the selection row's Export N) keeps the view's rows whose id was selected.
 *
 * B-TH-008 (screen = file), optional:
 *   title       what the file and its Excel tab are named after when the list knows better than the screen's title (a
 *               customer's sheet: "Orders - <customer>", or the saved view's name), with the rows it holds; read once the
 *               rows are written, as the person who asked (a name they may not see is never written). null: the screen's
 *               title, as before.
 *
 * B-SA-020 (sales page plan N7), optional per column:
 *   permission  a right the column needs beyond the list's own (over the screen's company): a person without it gets no such
 *               column — left out and named above the header like a money column of a grain they lack, never an empty column
 *               (Sales › Orders' Riders: sales.measurements.view, the riders are body data)
 *
 * A list without a source shows no Export ▾ (its own "Export N" of the selected rows stays). Tests set their own
 * sources with useExportSources([...]).
 */

/** Where a row is of: its plant (work, stock), else its company (papers). */
export interface RowPlace {
  readonly companyId?: string | null | undefined
  readonly siteId?: string | null | undefined
}
/** The day of a moment at a row's plant or company; without one, on the clock all companies share. */
export type FileClock = (at: Date | string, place?: RowPlace) => BusinessDate

/** The company the screen of the export works in (`/w/<company>`), when it has one. */
export const screenCompany = (caller: Pick<CommandCaller, 'factoryContext'>): string | undefined => (caller.factoryContext?.audience === 'office' ? caller.factoryContext.companyId : undefined)

export const fileClock =
  (companies: GroupToday, sites: GroupToday): FileClock =>
  (at, place = {}) =>
    businessDate(new Date(at), place.siteId ? sites.zone(place.siteId) : zoneToSay(companies, place.companyId))

/** A moment as the file says it: its day where the row is of (outside a run of the worker: in Italy). */
export const dayOfRow = (clock: FileClock | undefined, at: Date | string, place?: RowPlace): BusinessDate => (clock ? clock(at, place) : businessDate(new Date(at), BUSINESS_TIME_ZONE))

export interface ExportColumn<Row> {
  /** The money grain of the column; absent: not money. */
  readonly grain?: Grain
  /** B-SA-020: a right the column needs beyond the list's (see above); absent: the list's own right is enough. */
  readonly permission?: Permission
  /** The cell of a row. `words(code)` gives a code's words in the file's language (the source's `words`); `clock` the day of a moment (dayOfRow). */
  value(row: Row, words: (code: string) => string, clock?: FileClock): ExportCell
}

export interface ExportPage<Row> {
  readonly rows: readonly Row[]
  readonly next: string | null
}

/** What a read may need beyond its query: the file's language (a report's words that a record keeps in both). */
export interface ExportReadOptions {
  readonly locale: ExportLocale
}

export interface ExportReimport<Row> {
  /** The importer's key (`product.materials`): its layout, its key columns, its load. */
  readonly importer: string
  /** The row's key, by the importer's key column names (`{ code: 'PEL-001' }`). */
  key(row: Row): Readonly<Record<string, CellValue>>
}

// ── B-TH-008 ──
/** What a file is named after (source.title): its name, and the rows it holds in words ("42 orders"), kept on the Excel tab. */
export interface ExportTitle {
  readonly name: string
  readonly rows: string
}

/** What a source's title may use: the file's language, the saved view the person exported (null: none), the rows written. */
export interface ExportTitleFacts {
  readonly locale: ExportLocale
  readonly viewName: string | null
  readonly rows: number
}

/** The file's title: the source's name and rows ("Orders - Brand Alpha - 42 orders"), else the screen's. */
export const titleText = (named: ExportTitle | null, screen: string): string => (named ? `${named.name} - ${named.rows}` : screen)
// ── end B-TH-008 ──

export interface ExportSource<Query, Row> {
  readonly listKey: string
  readonly permission: Permission
  query(address: URLSearchParams): Query
  read(caller: CommandCaller, query: Query, cursor: string | null, limit: number, options?: ExportReadOptions): Promise<ExportPage<Row>>
  readonly columns: Readonly<Record<string, ExportColumn<Row>>>
  readonly words?: Readonly<Record<ExportLocale, Readonly<Record<string, string>>>>
  readonly formats?: readonly ExportFormat[]
  readonly page?: string
  refusal?(actor: Actor, query: Query): string | null // B-SA-021: + the view's query
  count?(caller: CommandCaller, query: Query): Promise<number>
  readonly reimport?: ExportReimport<Row>
  idOf?(row: Row): string
  /** B-TH-008: the file's title from what it holds (see above); null: the screen's title. */
  title?(caller: CommandCaller, query: Query, facts: ExportTitleFacts): Promise<ExportTitle | null>
}

// ── B-PR-09 ──
/**
 * B-PR-09 (production plan §2, the brand wall): the screen's customer filter in the address (`?party=`, else the API's own
 * `partyId`; B-PR-03's word, as Sales › Orders' file): one customer's id, or undefined (none). A malformed one is refused in
 * words, never dropped: a file of every customer for one customer's screen. The list's own read walls it (a customer the person
 * does not reach gives no row).
 */
export function partyTerm(address: URLSearchParams): string | undefined {
  for (const name of ['party', 'partyId']) {
    const value = address.get(name)?.trim()
    if (!value) continue
    if (!isUuid(value)) throw new ValidationError('Not a customer: the file would hold more than the screen.', [{ path: `query/${name}`, ...inWords('An id.', 'Scegli dall’elenco.') }], 'Non è un cliente: il file avrebbe più righe dello schermo.')
    return value
  }
  return undefined
}

// ── N33 ──
/**
 * The filter bar's term in the address, checked against the list's description, so a filter the file cannot follow is an error in
 * words and never a file with more rows than the screen. The list's own read refuses a field the person may not use.
 */
export function barTerm(address: URLSearchParams, spec: ListFilterSpec, name = FILTER_TERM): string | undefined {
  const term = address.get(name)?.trim() || undefined
  const { problems } = readTerm(spec, term, () => true)
  if (problems.length > 0) throw new ValidationError('The file cannot follow this list: one of its filters is not known.', problems, 'Il file non può seguire questo elenco: uno dei suoi filtri non c’è.')
  return term
}

/**
 * The same, with the list's older single terms of the address (`?site=`, `?status=`, `?from=&to=`) read into it, as its screen does
 * (`addressBar`): an old link, a saved view and a scheduled file keep their rows. A field the term asks already keeps the term's ask.
 */
export function barTermWith(address: URLSearchParams, spec: ListFilterSpec, older: Readonly<Record<string, string | { readonly from: string | null; readonly to: string | null } | null | undefined>>, name = FILTER_TERM): string | undefined {
  let term = barTerm(address, spec, name) ?? ''
  const { asks } = readTerm(spec, term, () => true)
  for (const [key, value] of Object.entries(older)) {
    if (!value || asks.has(key)) continue
    if (typeof value === 'string') term = withAsk(term, key, { kind: 'choice', values: [value.trim()] })
    else if (value.from || value.to) term = withAsk(term, key, { kind: 'day', words: [], from: value.from, to: value.to })
  }
  return barTerm(new URLSearchParams({ [FILTER_TERM]: term }), spec)
}
// ── end N33 ──

/**
 * B-PR-09: the `refusal` of a list that adds up every customer's work (capacity, the material plan, the master schedule, a report
 * of line totals): a person whose grants of the list's permission reach every customer nowhere may not export it — the words name
 * no customer (B-PR-07's screens answer the same 403).
 */
export const everyCustomerRefusal =
  (permission: Permission) =>
  (actor: Actor): string | null =>
    reachesEveryParty(actor, permission) ? null : said(EVERY_PARTY_WORDS.en, EVERY_PARTY_WORDS.it)
// ── end B-PR-09 ──

// ── B-SA-020 ──
/** Whether the person lacks the right a column of the source needs beyond the list's (an unknown or plain column: false). */
export function lacksColumnRight(source: Pick<AnyExportSource, 'columns'>, key: string, actor: Actor, scope: ScopedRecord): boolean {
  const permission = Object.hasOwn(source.columns, key) ? source.columns[key]?.permission : undefined
  return permission !== undefined && !can(actor, permission, scope)
}

/** The picked columns with those whose right the person lacks moved to the omitted ones (named in the job and the file). */
export function withColumnRights<P extends { readonly columns: readonly AskedColumn[]; readonly omitted: readonly AskedColumn[] }>(source: Pick<AnyExportSource, 'columns'>, picked: P, actor: Actor, scope: ScopedRecord): P {
  const lacking = picked.columns.filter((column) => lacksColumnRight(source, column.key, actor, scope))
  if (lacking.length === 0) return picked
  return { ...picked, columns: picked.columns.filter((column) => !lacking.includes(column)), omitted: [...picked.omitted, ...lacking.map(({ key, label }) => ({ key, label }))] }
}
// ── end B-SA-020 ──

/** A source with its types erased, as the registry and the worker hold it. */
export type AnyExportSource = ExportSource<unknown, unknown>

export class ExportSourceError extends Error {
  override name = 'ExportSourceError'
}

/** A row's id as the list frame names it: the source's idOf, else the row's own `id` (null: the row has none). */
export function rowIdOf(source: Pick<AnyExportSource, 'idOf'>, row: unknown): string | null {
  if (source.idOf) return source.idOf(row)
  const id = (row as { id?: unknown } | null)?.id
  return typeof id === 'string' ? id : null
}

/** The list's address under /w/<company>: the source's page, else its key with `/` for its dots. */
export const pageOf = (source: Pick<AnyExportSource, 'listKey' | 'page'>): string => source.page ?? `/${source.listKey.split('.').join('/')}`

/** The formats a source writes: its own, else CSV and XLSX, + XLSX_REIMPORT when it names an importer. */
export const formatsOf = (source: Pick<AnyExportSource, 'formats' | 'reimport'>): ExportFormat[] => [...(source.formats ?? (source.reimport ? ['CSV', 'XLSX', 'XLSX_REIMPORT'] : ['CSV', 'XLSX']))]

/** Declares a list's export. A bad list key, no column or a column id the frame could not name throws at import. */
export function defineExportSource<Query, Row>(source: ExportSource<Query, Row>): AnyExportSource {
  if (!LIST_KEY.test(source.listKey)) throw new ExportSourceError(`${source.listKey}: not a list key (a page id with dots)`)
  const keys = Object.keys(source.columns)
  if (keys.length === 0) throw new ExportSourceError(`${source.listKey}: an export needs a column`)
  for (const key of keys) if (!/^[A-Za-z0-9_.:-]+$/.test(key)) throw new ExportSourceError(`${source.listKey}: "${key}" is not a column id`)
  if (source.formats?.includes('XLSX_REIMPORT') && !source.reimport) throw new ExportSourceError(`${source.listKey}: a file for re-import needs the importer it reads back through`)
  if (source.page !== undefined && !/^\/[a-z0-9/._-]*$/.test(source.page)) throw new ExportSourceError(`${source.listKey}: "${source.page}" is not a page address`)
  return Object.freeze({ ...source }) as unknown as AnyExportSource
}
