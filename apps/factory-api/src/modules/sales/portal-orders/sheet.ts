import { offersFor } from '../portal-ordering/offers'
import { namedFor } from '../../../platform/portal/product-name'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { orderDepartmentsOf, type OrderDepartment } from './departments' // owb-po-lms1 (item 12); owr-s2-21: + the type
import { requestDepartmentsOf } from './request-departments' // owr-s2-1 P8: the Draft and Sent rows' bar, every department to come
import { lastNewsOf } from './last-news' // owr-s2-2 (web A's ask, P2): the List's "Last news"
import { businessDate } from '@nexus/factory-domain/core/time'
import { isMarkedJson } from '@nexus/factory-domain/money/marked'
import { pageStatusWords, type OrderChip } from '@nexus/factory-domain/sales/portal-orders/status'
import { bandCounts, type BandRow } from '@nexus/factory-domain/sales/portal-orders/status' // pg-s1 S1.2
import type { ExportCell, ExportLocale } from '@nexus/factory-domain/views/exports'
import { writeExport } from '../../../platform/exports/writer'
import { portalRowValues, type PortalCell, type PortalColumn } from '../../../platform/fields/portal-rows'
import { portalReader } from './access'
import { listOrders, type ListQuery } from './orders'
import { listOrdersWithRows } from './orders' // pg-s1 S1.2
import { shares } from '@nexus/factory-domain/production-brand/levels' // owr-s2-21: the share level gates the departments
import { shareLevelOf } from './store' // owr-s2-21
import { can } from '@nexus/factory-domain/core/permissions'
import { PORTAL_PRODUCTION_VIEW } from '@nexus/factory-domain/production-brand/permissions'
import { boardStagesOf } from '../../production/brand-portal/stage'
import { inquiryStyleIds, requestStatesOf } from '../portal-requests/views' // pg-s1 S1.2: the party's own requests, by the partner read
import type { FilterChoice } from '../../../platform/list-filters/source' // N33
import { keptByBar, portalOrdersAsks, sheetBarRow } from './bar' // N33
import { isDraftKeeper } from './access' // N33: the product choices
import { draftRequests, readLines, readOrders, sentRequests } from './store' // N33
// owb- po1.1 (order workflow): the order as ONE thing — drafts as rows, each row's page, life, lines, own columns, waits and acts.
import { closedRows, draftRows, sheetFacts, type SheetItem } from './sheet-rows'
import { DRAFT_ROW_WORDS } from '@nexus/factory-domain/sales/portal-orders/sheet-rows' // owr-s2-fl3: KIND_WORDS names a DRAFT row too

/**
 * The customer's own sheet in its portal (B-TH-061; threads plan TH-4, SHEET-G10, Owner decision 13; design SHEET.portal-sheet,
 * P-CUS-ORD-LIST.list; wall W10, W17, W39 / T39):
 *
 *   GET /portal/sales-orders/sheet            the rows of Portal › Orders (the same chips, search and page as GET
 *                                             /portal/sales-orders) with the columns the office ticked for the portal: the
 *                                             portal-shown custom values of each order (platform/fields/portal-rows: every
 *                                             customer's fields and this customer's own, never another's); pg-s1: and the
 *                                             band's numbers (`groups`, `open`, `needsYou`: factory-domain bandCounts over
 *                                             the party's own orders, catalogue requests and requests, before the search)
 *                                             owb- po1.1: + with `drafts=true` the party's DRAFT orders on the first page of the OPEN
 *                                             and ALL chips (kind DRAFT, status null; never counted in `count`, the chips or the band:
 *                                             the band has no group for them), and every row's `page`, `life`, `lifeNote`, `lines`,
 *                                             `ownColumnIds`, `waits`, `may`; the answer's `ownColumns` (./sheet-rows.ts)
 *   GET /portal/sales-orders/sheet/download   "Download all (Excel)": EVERY row of the chip and search (not only the loaded page),
 *                                             written by the server here, in the partner's own scope, as Excel or CSV in the
 *                                             customer's language — never through the export job (Owner decision 13: no job, no
 *                                             office route, no stored file)
 *
 * Both read the partner's rows only (its party's row-level security, the portal's company), then its own orders' custom values;
 * so the sheet and its file hold only the customer's own rows and columns (T39). Counts do not leak (plan §0.5): the customer reads
 * its OWN order numbers ("Your order 7"), never the office's series — the sheet answers no office number for an order and the file
 * writes none. A price only with the price grain (a role without it: no value column, and the file says so).
 */

const DOWNLOAD_MAX_ROWS = 100_000

type Words = { readonly it: string; readonly en: string }

/** The file's headings in the customer's language (the portal speaks Italian and English). */
const HEADINGS = {
  yourOrder: { it: 'Il vostro ordine n.', en: 'Your order no.' },
  kind: { it: 'Tipo', en: 'Kind' },
  customerRef: { it: 'Vostro riferimento (PO)', en: 'Your reference (PO)' },
  orderedOn: { it: 'Ordinato il', en: 'Ordered on' },
  status: { it: 'Stato', en: 'Status' },
  requestedDate: { it: 'Data richiesta', en: 'Requested date' },
  promiseDate: { it: 'Data promessa', en: 'Promised date' },
  firstPromise: { it: 'Prima data promessa', en: 'First promised date' },
  ordered: { it: 'Pezzi ordinati', en: 'Pieces ordered' },
  shipped: { it: 'Pezzi spediti', en: 'Pieces shipped' },
  open: { it: 'Pezzi da spedire', en: 'Pieces still to ship' },
  value: { it: 'Valore netto', en: 'Net value' },
  nextShipment: { it: 'Prossima spedizione', en: 'Next shipment' },
} as const satisfies Record<string, Words>
// owr-s2-fl3: every kind of the list's rows names itself; the file is read without the drafts option, so a DRAFT row is never in it.
const KIND_WORDS = { ORDER: { it: 'Ordine', en: 'Order' }, REQUEST: { it: 'Richiesta', en: 'Request' }, DRAFT: DRAFT_ROW_WORDS } as const satisfies Record<string, Words>
const TITLE: Words = { it: 'I vostri ordini', en: 'Your orders' }
const NO_PRICES: Words = { it: 'I prezzi non fanno parte del vostro accesso: il valore non è nel file.', en: 'Prices are not part of your access: the value is not in this file.' }
const ROWS_WORDS = (count: number): Words => ({ it: `${count} ${count === 1 ? 'riga' : 'righe'}`, en: `${count} ${count === 1 ? 'row' : 'rows'}` })

/** GET /portal/sales-orders/sheet: the page of Portal › Orders with its portal columns (see the module's head). */
export async function orderSheet(app: FastifyInstance, request: FastifyRequest, query: ListQuery, now: Date) {
  const reader = portalReader(app, request)
  // owr-s2-fl3: the list's rows WITHOUT its drafts option — the sheet adds its drafts its own way below (draftRows: never counted).
  const { answer: list, everyRow } = await listOrdersWithRows(app, request, { ...query, drafts: 'false' }, now)
  const { columns, rows } = await portalRowValues(request, 'ORDER', list.items.filter((item) => item.kind === 'ORDER').map((item) => item.id), reader.session.company.id)
  // ---- pg-s1 S1.2 (portal grid Z3, H4): the band's numbers, made here over the party's OWN rows — its orders and catalogue
  // requests (the partner read above) and its requests (the partner read of GET /portal/inquiries) — before the search and the
  // chip, so a search never moves them. Never a tenant read "by party", never a count summed in the browser.
  const states = await requestStatesOf(app, request, { f: query.f, today: businessDate(now) }) // N33: under the bar's term too
  const band = bandCounts([...everyRow.map((row): BandRow => ({ kind: 'ROW', status: row.status, needsYou: row.needsYou })), ...states.map((state): BandRow => ({ kind: 'INQUIRY', state }))])
  // ---- end pg-s1 S1.2
  // ---- owb- po1.1: the drafts (asked with drafts=true: an older web reads no DRAFT kind), then every row's facts.
  const withDrafts = query.drafts === 'true' && query.offset === 0 && (query.chip === 'OPEN' || query.chip === 'ALL')
  const drafts = withDrafts ? await draftRows(app, request, reader, query.q) : { rows: [], facts: new Map() }
  // N33: the drafts under the bar's term too (their products: the partner's own read of their lines, only when the term asks one).
  const asks = portalOrdersAsks(reader.actor, query.f)
  const draftStyles = asks.has('product') && drafts.rows.length > 0 ? new Map((await request.withClient((client) => draftRequests(client, { companyId: reader.session.company.id, partyId: reader.session.partyId }))).map((row) => [row.id, row.styleIds])) : new Map<string, string[]>()
  const keptDrafts = await keptByBar(reader, asks, businessDate(now), drafts.rows, (row) => sheetBarRow(row, draftStyles.get(row.id) ?? []))
  // ---- PR-16 (video build 2026-12-20, CUS-04; design R1 § W4 "Withdrawn orders are kept, but hidden"): asked with withdrawn=true (the
  // Orders page: its ‹Withdrawn n› chip shows them), the party's withdrawn and refused requests on the first page of ALL, last — under the
  // bar's term and the search as every row, never counted in `count`, the chips or the band (as the drafts). Home and the list never ask.
  const withClosed = query.withdrawn === 'true' && query.offset === 0 && query.chip === 'ALL'
  const closed = withClosed ? await closedRows(request, reader, query.q) : { rows: [], styles: new Map<string, string[]>() }
  const keptClosed = await keptByBar(reader, asks, businessDate(now), closed.rows, (row) => sheetBarRow(row, closed.styles.get(row.id) ?? []))
  const closedIds = new Set(keptClosed.map((row) => row.id))
  // ---- end PR-16
  const items: SheetItem[] = [...keptDrafts, ...list.items, ...keptClosed]
  const { facts, ownColumns } = await sheetFacts(request, reader, items, drafts.facts, businessDate(now))
  // ---- end owb- po1.1
  // owr-s2-21 (owr-s2-15's ask; prototype ui.js deptBar / lifeChip0, round 36 W2-23): a customer whose share level is "Status" reads no
  // department — no bar, no dot, no department in "Where it is" (the web's chip falls back to the life word), as its order page; the
  // departments from PROGRESS on (production-brand/levels shares(level, 'progress'): the share level's ONE rule, store.ts shareLevelOf).
  const seesDepartments = shares(await reader.inTenant((client) => shareLevelOf(client, reader.session.partyId)), 'progress')
  // owb-po-lms1 (item 12): each ORDER row's department bar (numbers and states only; ./departments.ts).
  const departments = seesDepartments ? await orderDepartmentsOf(reader, items.filter((item) => item.kind === 'ORDER').map((item) => item.id), now) : new Map<string, OrderDepartment[] | null>()
  // owr-s2-1 P8: each DRAFT and REQUEST (Sent) row's bar — its lines' products' route, every department TO_COME (a true "not
  // started"); null: no line names a product, or none has a route (./request-departments.ts). Numbers only.
  // PR-16: a withdrawn or refused request has no route ahead (no bar).
  const requestDepartments = seesDepartments ? await requestDepartmentsOf(reader, items.filter((item) => item.kind !== 'ORDER' && !closedIds.has(item.id)).map((item) => item.id)) : new Map<string, OrderDepartment[] | null>()
  // Who may open the board reads its word for an order in the work here too, from the same read ("Cutting"). With departments shown the bar
  // says it.
  const inWork = !seesDepartments && can(reader.actor, PORTAL_PRODUCTION_VIEW, { companyId: reader.session.company.id, partyId: reader.session.partyId }) ? items.filter((item) => item.kind === 'ORDER' && (item.status === 'CONFIRMED' || item.status === 'IN_PRODUCTION')).map((item) => item.id) : []
  const stages = inWork.length > 0 ? await boardStagesOf(reader, request, inWork, now) : new Map<string, { readonly words: Words }>()
  // owr-s2-2 (web A's ask, P2): each row's newest log line the customer may read (./last-news.ts: the ONE faces allow-list).
  const news = await lastNewsOf(reader, items)
  return {
    ...list,
    ...band, // pg-s1 S1.2: groups, open, needsYou
    // The contract's arrays are mutable; the shared read's are readonly (copied at this boundary).
    columns: columns.map((column) => ({ ...column, options: column.options && [...column.options] })),
    // Plan §0.5: a row shows the customer's own number only (`yourNumber`), never the office's series (pg-s1 S1.3: the list answers
    // `number: null` for an order and a request alike). owb- po1.1: + a draft's row (number null too) and every row's facts.
    items: items.map((item) => ({ ...item, values: rows.get(item.id) ?? {}, ...facts.get(item.id)!, departments: (item.kind === 'ORDER' ? departments.get(item.id) : requestDepartments.get(item.id)) ?? null, stage: stages.get(item.id)?.words ?? null, lastNews: news.get(item.id) ?? null })),
    ownColumns, // owb- po1.1
  }
}

/** A value as stored, without its grain mark (platform/fields markedValue marks a money field's value and its amount). */
const unmarked = (value: unknown): unknown => (isMarkedJson(value) ? value.value : value)

/** A custom value as one cell of the file: a number as a number, a day as a day, an amount with its currency, else its words. */
function cellOf(column: PortalColumn, cell: PortalCell | undefined, locale: ExportLocale): ExportCell {
  if (!cell) return null
  const words = locale === 'it' ? cell.wordsIt : cell.wordsEn
  if (words !== null) return words
  const raw = unmarked(cell.value)
  if (column.type === 'MONEY') {
    const money = raw !== null && typeof raw === 'object' ? (raw as { amount?: unknown; currency?: unknown }) : null
    const amount = unmarked(money?.amount)
    return typeof amount === 'number' ? { minor: amount, currency: typeof money?.currency === 'string' ? money.currency : null } : null
  }
  if (column.type === 'DATE' && typeof raw === 'string') return { day: raw }
  if (column.type === 'YES_NO' && typeof raw === 'boolean') return raw ? (locale === 'it' ? 'Sì' : 'Yes') : 'No'
  if (typeof raw === 'number' || typeof raw === 'string') return raw
  return null
}

/** GET /portal/sales-orders/sheet/download: every row of the chip and search, as a file written here (see the module's head). */
export async function orderSheetFile(app: FastifyInstance, request: FastifyRequest, query: { readonly chip: OrderChip; readonly q?: string | undefined; readonly f?: string | undefined; readonly format: 'XLSX' | 'CSV'; readonly locale?: ExportLocale | undefined }, now: Date): Promise<{ bytes: Uint8Array; fileName: string; contentType: string }> {
  const reader = portalReader(app, request)
  const locale: ExportLocale = query.locale ?? (reader.session.person.locale === 'it' ? 'it' : 'en')
  const list = await listOrders(app, request, { chip: query.chip, q: query.q, f: query.f, progress: 'false', limit: DOWNLOAD_MAX_ROWS, offset: 0 }, now)
  const { columns, rows } = await portalRowValues(request, 'ORDER', list.items.filter((item) => item.kind === 'ORDER').map((item) => item.id), reader.session.company.id)
  const prices = reader.seesPrices
  const say = (words: Words) => words[locale]
  const headings = [
    say(HEADINGS.yourOrder),
    say(HEADINGS.kind),
    say(HEADINGS.customerRef),
    say(HEADINGS.orderedOn),
    say(HEADINGS.status),
    say(HEADINGS.requestedDate),
    say(HEADINGS.promiseDate),
    say(HEADINGS.firstPromise),
    say(HEADINGS.ordered),
    say(HEADINGS.shipped),
    say(HEADINGS.open),
    ...(prices ? [say(HEADINGS.value)] : []),
    say(HEADINGS.nextShipment),
    ...columns.map((column) => (locale === 'it' ? column.labelIt : column.labelEn) + (column.unit ? ` (${column.unit})` : '')),
  ]
  const day = (value: string | null): ExportCell => (value ? { day: value } : null)
  const body: ExportCell[][] = list.items.map((item) => [
    item.yourNumber?.seq ?? null,
    say(KIND_WORDS[item.kind]),
    item.customerRef,
    day(item.orderedOn),
    say(item.kind === 'DRAFT' ? item.words : pageStatusWords(item.status, item.pieces)),
    day(item.requestedDate),
    // A promise is said once the order is accepted, as on the page.
    item.status === 'REQUESTED' ? null : day(item.promiseDate),
    item.promiseMoved && item.status !== 'REQUESTED' ? day(item.originalPromiseDate) : null,
    item.pieces.ordered,
    item.pieces.shipped,
    item.pieces.open,
    ...(prices ? [item.netAmount === null || item.netAmount === undefined ? null : { minor: Number(item.netAmount), currency: item.currency }] : []),
    item.nextShipment ? `${say(item.nextShipment.words)}${item.nextShipment.date ? ` · ${item.nextShipment.date}` : ''}` : null,
    ...columns.map((column) => cellOf(column, rows.get(item.id)?.[column.columnId], locale)),
  ])
  const bytes = await writeExport({ format: query.format, locale, title: say(TITLE), note: prices ? null : say(NO_PRICES), headings, rows: body, tail: say(ROWS_WORDS(body.length)) })
  const stamp = businessDate(now)
  const extension = query.format === 'XLSX' ? 'xlsx' : 'csv'
  return {
    bytes,
    fileName: `${say(TITLE)} ${stamp}.${extension}`,
    contentType: query.format === 'XLSX' ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : 'text/csv; charset=utf-8',
  }
}

/**
 * The product choices: the styles the party's own orders, Sent orders, drafts (a reader who keeps drafts) and requests name — the
 * partner's own reads — named through the sheet's brand wall (a style of the customer's own label or of our own collection only).
 */
export async function orderProducts(app: FastifyInstance, request: FastifyRequest): Promise<FilterChoice[]> {
  const reader = portalReader(app, request)
  const companyId = reader.session.company.id
  const partyId = reader.session.partyId
  const own = await request.withClient(async (client) => {
    const orders = await readOrders(client, companyId)
    const lines = await readLines(client, orders.map((order) => order.id))
    const sent = await sentRequests(client, companyId, offersFor(reader))
    const drafts = isDraftKeeper(reader) ? await draftRequests(client, { companyId, partyId }) : []
    return [...lines.map((line) => line.styleId), ...sent.flatMap((row) => row.styleIds), ...drafts.flatMap((row) => row.styleIds)]
  })
  const ids = [...new Set([...own, ...(await inquiryStyleIds(request, companyId))])]
  if (ids.length === 0) return []
  const styles = await reader.inTenant(async (client) =>
    namedFor(client, await client.style.findMany({ where: { id: { in: ids }, OR: [{ brandPartyId: null }, { brandPartyId: partyId }] }, select: { id: true, code: true, name: true }, orderBy: [{ code: 'asc' }, { id: 'asc' }] }), reader.locale),
  )
  return styles.map((style) => ({ value: style.id, label: `${style.code} · ${style.name}` }))
}
