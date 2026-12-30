import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { inWords, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { mayOpenPriced, seesPrices } from '@nexus/factory-domain/files/priced'
import { grainPermission } from '@nexus/factory-domain/auth/grains/grains'
import { can, type Actor } from '@nexus/factory-domain/core/permissions'
import { MARGIN_TARGET_ACTION } from '@nexus/factory-domain/costing/margins/hand-lines'
import { PARTNERS_APPROVALS_ASK, PARTNERS_APPROVALS_VIEW } from '@nexus/factory-domain/approvals-out/permissions'
import { ORDERS_VIEW } from '@nexus/factory-domain/sales/orders/permissions'
import { isFactoryDesigner, seesDesignAnswer } from '@nexus/factory-domain/threads/designer/contact'
import { DRAWING_PAGES_ACTION } from '@nexus/factory-domain/production/print-start/pages'
import { buildOrderLog, decodeLogCursor, encodeLogCursor, type LogAuditRow, type LogContext, type OrderLogRow } from '@nexus/factory-domain/sales/order-log/build'
import type { OrderLogAnswerView } from '@nexus/factory-domain/sales/order-log/contract'
import { ORDER_OF_QUOTE_ACTION, SILENT_ACTIONS, type FaceGate, type LogAudience, type LogDoor } from '@nexus/factory-domain/sales/order-log/faces'
import { PAYMENT_ACT_STARTS, reasonOfMoney } from '@nexus/factory-domain/sales/order-log/payments'
import { QUESTION_ACTIONS, QUESTION_RECORD, questionIdOf, questionReason, questionSaid, signedBy, TAKEN_BACK_PATH, type QuestionRead } from '@nexus/factory-domain/sales/order-log/questions'
import type { CommandCaller, CommandTx } from '../../../core/command'
import { actorOf, type OfficeContext } from '../../../core/context'
import { nameInstead } from '../../brand-privacy/facts'
import { typedIn } from '../../brand-privacy/mask'
import { workerGatesFor } from '../../people/privacy/worker-gate'
import { reasonsOfMoneyChanges } from '../../../platform/audit/money-changes'
import { hearsWaitsOf, readsPriceWords } from './money-waits'
import { DESIGN_KINDS, wordsOfDesign } from '../../../platform/approvals-out/office'
import { passedChanges } from '../../../platform/threads/designer/passes'
import { readsCustomerWords } from '../../../platform/threads/records'
import { assertSees, officeContextOf } from './access' // owb-of1a: the designer reads the log of an order it is on (R20)
import { notFound } from './not-found'

/**
 * The ONE order log (owb- order workflow, b3.1; research R-base D; the Shapes of owb-b23.md): the AuditLog rows of ONE order's
 * records, through the per-record audit index (AuditLog @@index tenantId, recordType, recordId, at), built by the pure builder
 * (factory-domain sales/order-log/build) with the reader's face (sales/order-log/faces).
 *
 *   GET /sales/orders/:orderId/log            office, orders.view over the order's company AND customer (the brand wall: out of
 *                                             reach is 404 "Sales order not found."): the order, its lines, the request it came
 *                                             from and that request's lines, its shipments (its own and those carrying its
 *                                             lines), the files of all of them, and what we asked the customer about it
 *   GET /sales/order-requests/:requestId/log  office, orders.view over the request's company AND customer (404 "Order request not
 *                                             found."): a Draft or Sent order — the request, its lines, their files; `?lineId=`
 *                                             the rows of ONE line of it, taken out or not (aboutLine)
 *
 * The portal's two reads are ../portal-orders/log.ts (the same records, read in the tenant's scope after the partner read found
 * the record; the customer's face and the allow-list). S5's basket read uses floorFaceOf (faces.ts); no floor route here.
 * Names: an office person's and a customer person's by name in the office; a floor worker's only where the site's PERFORMANCE
 * gate is open (people/privacy worker-gate), else the department. Values are typed (a life word, a date, a count, a picture),
 * never a raw `after`: no price reaches a log value, whatever the reader's grains. `?cursor=` pages newest first.
 * What we ask the customer (the design, a new date, the price) and what became of it stands on the question itself, once for each act: the office's log
 * reads those rows with the order's (withQuestions); the portal's reads have none of them. The words of a question that can hold an amount are for who
 * reads prices or has the order in hand; that it was asked and answered is for everybody who reads the order.
 * The history follows the price right (files/priced, the ONE rule): a reader who does not see prices gets no row of a priced file — none of
 * the file's own, none that names it on another record — and the page is cut after that, so it is never short.
 */

export type Reader = FactoryClient | CommandTx

/** The records of one order's log: per audit record type, the ids; and the label of each record. */
export interface LogRecords {
  readonly ids: ReadonlyMap<string, readonly string[]>
  readonly labels: ReadonlyMap<string, string>
  /** The files among them (StoredFile ids): the portal keeps only those shared with the customer. */
  readonly fileIds: readonly string[]
  /** Whether the reader sees prices: without it no priced file is among them, and no row that names one is read (readLogPage). */
  readonly seesPrices: boolean
  /** What we asked the customer about it, by the question's id (the office's log alone: withQuestions). */
  readonly questions?: ReadonlyMap<string, QuestionRead>
}

const FILE_PARENTS = ['SalesOrder', 'SalesOrderLine', 'PortalOrderRequest', 'PortalOrderRequestLine', 'Shipment'] as const

/** The records of a request (Draft or Sent): the request, its lines, their files. */
export async function requestRecordsOf(db: Reader, requestId: string, sees: boolean): Promise<LogRecords> {
  const request = await db.portalOrderRequest.findUnique({ where: { id: requestId }, select: { id: true, number: true } })
  if (!request) return { ids: new Map(), labels: new Map(), fileIds: [], seesPrices: sees }
  const lines = await db.portalOrderRequestLine.findMany({ where: { requestId }, select: { id: true, seq: true } })
  return withFiles(db, new Map([['PortalOrderRequest', [request.id]], ['PortalOrderRequestLine', lines.map((line) => line.id)]]), new Map([...(request.number ? [[request.id, request.number] as const] : []), ...lines.map((line) => [line.id, `Line ${line.seq}`] as const)]), sees)
}

/**
 * The records of ONE line of a request: the line, its own files, and the request (a Draft or Sent line's changes are audited on the
 * request: readLogPage reads only the rows that name the line, aboutLine). Null: no line of this request.
 */
async function requestLineRecordsOf(db: Reader, requestId: string, lineId: string, sees: boolean): Promise<LogRecords | null> {
  const line = await db.portalOrderRequestLine.findFirst({ where: { id: lineId, requestId }, select: { id: true, seq: true, request: { select: { number: true } } } })
  if (!line) return null
  const own = await withFiles(db, new Map([['PortalOrderRequestLine', [line.id]]]), new Map([...(line.request.number ? [[requestId, line.request.number] as const] : []), [line.id, `Line ${line.seq}`] as const]), sees)
  return { ...own, ids: new Map<string, readonly string[]>([['PortalOrderRequest', [requestId]], ...own.ids]) }
}

/**
 * A request's audit rows that are about one of its lines, by the ids they keep (session 2 PR 4). A row of ONE line keeps its id (`lineId`,
 * before or after; a new line: `added`); a row of SEVERAL names each of them: lines added (`added`, a list), sizes a copy or an upload added
 * to a line (`merged`), today's prices taken (`prices`, marked money: its `value`), empty rows dropped at the send (`takenOut`). A line a
 * copy or an upload left as it was (`kept`) and a line copied FROM (`copyOf`) did not change: not their rows.
 */
const aboutLine = (lineId: string): Prisma.AuditLogWhereInput[] => [
  { after: { path: ['lineId'], equals: lineId } },
  { before: { path: ['lineId'], equals: lineId } },
  { after: { path: ['added'], equals: lineId } },
  { after: { path: ['added'], array_contains: [lineId] } },
  ...[['merged'], ['prices', 'value'], ['takenOut']].map((path) => ({ after: { path, array_contains: [{ lineId }] } })),
]

/** The records of an order: the order, its lines, its request and that request's lines, its shipments, the files of all of them. */
export async function orderRecordsOf(db: Reader, orderId: string, sees: boolean): Promise<LogRecords> {
  const order = await db.salesOrder.findUnique({ where: { id: orderId }, select: { id: true, number: true } })
  if (!order) return { ids: new Map(), labels: new Map(), fileIds: [], seesPrices: sees }
  const lines = await db.salesOrderLine.findMany({ where: { orderId }, select: { id: true, seq: true } })
  const requests = await db.portalOrderRequest.findMany({ where: { salesOrderId: orderId }, select: { id: true, number: true } })
  const requestLines = requests.length > 0 ? await db.portalOrderRequestLine.findMany({ where: { requestId: { in: requests.map((row) => row.id) } }, select: { id: true, seq: true } }) : []
  const lineIds = lines.map((line) => line.id)
  const carrying = lineIds.length > 0 ? await db.shipmentLine.findMany({ where: { salesOrderLineId: { in: lineIds } }, select: { shipmentId: true }, distinct: ['shipmentId'] }) : []
  const shipments = await db.shipment.findMany({ where: { OR: [{ salesOrderId: orderId }, { id: { in: carrying.map((row) => row.shipmentId) } }] }, select: { id: true, number: true } })
  const ids = new Map<string, readonly string[]>([
    ['SalesOrder', [order.id]],
    ['SalesOrderLine', lineIds],
    ['PortalOrderRequest', requests.map((row) => row.id)],
    ['PortalOrderRequestLine', requestLines.map((line) => line.id)],
    ['Shipment', shipments.map((row) => row.id)],
  ])
  const labels = new Map<string, string>([
    [order.id, order.number],
    ...lines.map((line) => [line.id, `Line ${line.seq}`] as const),
    ...requests.flatMap((row) => (row.number ? [[row.id, row.number] as const] : [])),
    ...requestLines.map((line) => [line.id, `Line ${line.seq}`] as const),
    ...shipments.map((row) => [row.id, row.number] as const),
  ])
  return withFiles(db, ids, labels, sees)
}

/** The records' files (their labels: the file's name), added as StoredFile records; a priced one only for a reader who sees prices. */
async function withFiles(db: Reader, ids: Map<string, readonly string[]>, labels: Map<string, string>, sees: boolean): Promise<LogRecords> {
  const parents = FILE_PARENTS.flatMap((recordType) => ((ids.get(recordType) ?? []).length > 0 ? [{ recordType, recordId: { in: [...(ids.get(recordType) ?? [])] } }] : []))
  const files = (parents.length > 0 ? await db.storedFile.findMany({ where: { OR: parents }, select: { id: true, originalName: true, priced: true } }) : []).filter((file) => mayOpenPriced(file, sees))
  ids.set('StoredFile', files.map((file) => file.id))
  for (const file of files) labels.set(file.id, file.originalName)
  return { ids, labels, fileIds: files.map((file) => file.id), seesPrices: sees }
}

/**
 * The records with the questions to this customer about them: the order or the sent order, its lines, its changes. For the office, each person what
 * their own read of approvals gives (platform/approvals-out/office recordRequests, the same functions):
 *
 *   partners.approvals.view   every question with its words, the customer's words and why we did what we did
 *   without it                that it was asked, of what kind, and what became of it: no word (as the order's production read says it)
 *   a factory designer        the design's questions only; one that the customer refused or wants changed not before the office passed it on; the
 *                             customer's words where the office lets them read those, or passed them on
 */
async function withQuestions(db: Reader, context: OfficeContext, place: LogPlace, records: LogRecords): Promise<LogRecords> {
  const actor = actorOf(context)
  const designer = isFactoryDesigner(actor, place)
  if (designer && !can(actor, PARTNERS_APPROVALS_ASK, place)) return records
  const reads = !designer && can(actor, PARTNERS_APPROVALS_VIEW, place)
  const of = (recordType: string) => [...(records.ids.get(recordType) ?? [])]
  const orders = of('SalesOrder')
  const amendments = orders.length > 0 ? await db.salesOrderAmendment.findMany({ where: { orderId: { in: orders } }, select: { id: true } }) : []
  const changes = orders.length > 0 ? await db.orderChangeRequest.findMany({ where: { orderId: { in: orders } }, select: { id: true } }) : []
  const about = [
    ...['SalesOrder', 'SalesOrderLine', 'PortalOrderRequest'].map((recordType) => ({ recordType, ids: of(recordType) })),
    { recordType: 'SalesOrderAmendment', ids: amendments.map((row) => row.id) },
    { recordType: 'OrderChangeRequest', ids: changes.map((row) => row.id) },
  ].filter(({ ids }) => ids.length > 0)
  if (about.length === 0) return records
  const asked = await db.approvalRequest.findMany({
    where: {
      companyId: place.companyId,
      partyId: place.partyId,
      ...(designer ? { kind: { in: [...DESIGN_KINDS] } } : {}),
      OR: about.map(({ recordType, ids }) => ({ recordType, recordId: { in: ids } })),
    },
    select: { id: true, kind: true, recordType: true, recordId: true, question: true, answer: true, status: true },
  })
  const wall = designer ? await wordsOfDesign(db, orders.length > 0 ? 'SalesOrder' : 'PortalOrderRequest', place.recordId, place) : null
  const words = wall ? readsCustomerWords(actor, wall.type, wall.scope) : reads
  const passed = designer && !words ? await passedChanges(db, context.actorId, asked.map((row) => row.id)) : new Set<string>()
  // One that the designer does not read yet is not among the records at all: no row, and no page that is short of one.
  const seen = designer ? asked.filter((row) => seesDesignAnswer(row.status, { words, passed: passed.has(row.id) })) : asked
  const onLines = seen.flatMap((row) => (row.recordType === 'SalesOrderLine' ? [row.recordId] : []))
  const seqs = new Map(onLines.length > 0 ? (await db.salesOrderLine.findMany({ where: { id: { in: onLines } }, select: { id: true, seq: true } })).map((line) => [line.id, line.seq] as const) : [])
  const questions = new Map(
    seen.map((row): [string, QuestionRead] => [
      row.id,
      { kind: row.kind, line: seqs.get(row.recordId) ?? null, question: designer || reads ? row.question : null, answer: words || passed.has(row.id) ? row.answer : null, why: designer || reads, open: row.status === 'OPEN' },
    ]),
  )
  return { ...records, ids: new Map([...records.ids, [QUESTION_RECORD, [...questions.keys()]]]), questions }
}
/** Of a question only the acts that the log says: the others would be empty rows. */
const SAID_OF_QUESTION: Prisma.AuditLogWhereInput = { OR: [{ action: { in: [...QUESTION_ACTIONS] } }, { after: TAKEN_BACK_PATH }] }

/** Where a row of another record names a file by its id: the file it is about, the order's picture. */
const FILE_KEYS = ['fileId', 'pictureFileId'] as const
/** The files a row names by their ids, before and after. */
export const filesNamedBy = (row: { readonly before: unknown; readonly after: unknown }): string[] =>
  [row.before, row.after].flatMap((side) => (side !== null && typeof side === 'object' ? FILE_KEYS.map((key) => (side as Record<string, unknown>)[key]) : [])).filter((value): value is string => typeof value === 'string' && isUuid(value))

/** Of these audit rows the ids of those that name a priced file (Today's changes and the customer's last news ask it too). */
export async function rowsNamingPriced(db: Reader, rows: readonly { readonly id: string; readonly before: unknown; readonly after: unknown }[]): Promise<ReadonlySet<string>> {
  const named = new Map(rows.map((row) => [row.id, filesNamedBy(row)]))
  const fileIds = [...new Set([...named.values()].flat())]
  const files = fileIds.length > 0 ? await db.storedFile.findMany({ where: { id: { in: fileIds } }, select: { id: true, priced: true } }) : []
  const priced = new Set(files.filter((file) => !mayOpenPriced(file, false)).map((file) => file.id))
  return new Set([...named].filter(([, ids]) => ids.some((id) => priced.has(id))).map(([id]) => id))
}

/** An audit row as the log reads it (its site: the worker gate). */
type AuditRead = LogAuditRow & { readonly siteId: string | null }

/** Which rows a page reads (the portal: only allowed actions of customer record types; the builder filters again). */
export interface LogPageFilter {
  readonly actions?: readonly string[]
  readonly recordTypes?: ReadonlySet<string>
  /** true: this person does not hear that an order waits for money: no row that tells of a payment (factory-domain order-log/payments). */
  readonly noPayments?: boolean
  /** Of a request's own rows only those about this line of it (aboutLine). */
  readonly lineId?: string | undefined
}

/** One page of the records' audit rows, newest first, after the cursor; and the cursor of the next page. */
export async function readLogPage(db: Reader, records: LogRecords, query: { readonly cursor?: string | undefined; readonly limit: number }, filter: LogPageFilter = {}): Promise<{ rows: AuditRead[]; nextCursor: string | null }> {
  const after = query.cursor === undefined ? null : decodeLogCursor(query.cursor)
  if (query.cursor !== undefined && !after) throw new ValidationError('This page of the history is not one we gave: read the history again from the top.', [{ path: 'querystring/cursor', ...inWords('Not a page of this history.', 'Non è una pagina di questa cronologia.') }], 'Questa pagina della cronologia non è valida: rileggi la cronologia dall’inizio.')
  const which = [...records.ids.entries()].filter(([recordType, list]) => list.length > 0 && (filter.recordTypes?.has(recordType) ?? true)).map(([recordType, list]) => ({ recordType, recordId: { in: [...list] }, ...(filter.lineId !== undefined && recordType === 'PortalOrderRequest' ? { OR: aboutLine(filter.lineId) } : {}), ...(recordType === QUESTION_RECORD ? SAID_OF_QUESTION : {}) }))
  if (which.length === 0) return { rows: [], nextCursor: null }
  // Without the price right: the rows that name a priced file, left out before the page is cut.
  const naming = records.seesPrices ? [] : await db.auditLog.findMany({ where: { AND: [{ OR: which }, { OR: FILE_KEYS.flatMap((key) => [{ after: { path: [key], string_starts_with: '' } }, { before: { path: [key], string_starts_with: '' } }]) }] }, select: { id: true, before: true, after: true } })
  const priced = [...(await rowsNamingPriced(db, naming))]
  const where: Prisma.AuditLogWhereInput = {
    AND: [
      { OR: which },
      ...(priced.length > 0 ? [{ id: { notIn: priced } }] : []),
      // The order of a quote named on the sent order it answered: the order's own first row says it already. And no step of the machine alone.
      filter.actions ? { action: { in: [...filter.actions] } } : { action: { notIn: [ORDER_OF_QUOTE_ACTION, ...SILENT_ACTIONS] } },
      // The window of the pages writes one row on the order, and one on each file for the print itself: a person reads the first.
      { NOT: { action: DRAWING_PAGES_ACTION, recordType: 'StoredFile' } },
      ...(filter.noPayments ? [{ NOT: { OR: PAYMENT_ACT_STARTS.map((start) => ({ action: { startsWith: start } })) } }] : []),
      ...(after ? [{ OR: [{ at: { lt: after.at } }, { at: after.at, id: { lt: after.id } }] }] : []),
    ],
  }
  const found = await db.auditLog.findMany({
    where,
    orderBy: [{ at: 'desc' }, { id: 'desc' }],
    take: query.limit + 1,
    select: { id: true, at: true, audience: true, actorId: true, action: true, recordType: true, recordId: true, before: true, after: true, reason: true, siteId: true },
  })
  const page = found.slice(0, query.limit)
  const rows = page.map((row): AuditRead => ({ id: row.id, at: toUtcIso(row.at), audience: row.audience as LogAudience, actorId: row.actorId, action: row.action, recordType: row.recordType, recordId: row.recordId, before: row.before, after: row.after, reason: row.reason, siteId: row.siteId }))
  const last = rows[rows.length - 1]
  return { rows, nextCursor: found.length > query.limit && last ? encodeLogCursor(last) : null }
}

/**
 * The names and parties of a page's actors: office users and customer people (User.displayName, their party); a floor worker's
 * name only on a row whose site's PERFORMANCE gate is open (the other rows are named in `hiddenWorkerRows`: never a name).
 */
export async function peopleOf(db: Reader, rows: readonly AuditRead[], door: LogDoor): Promise<Pick<LogContext, 'names' | 'actorParties' | 'hiddenWorkerRows'>> {
  const userIds = [...new Set(rows.filter((row) => row.audience === 'OFFICE' || row.audience === 'PARTNER' || row.audience === 'LINK').map((row) => row.actorId))]
  const users = userIds.length > 0 ? await db.user.findMany({ where: { id: { in: userIds } }, select: { id: true, displayName: true, partyId: true } }) : []
  const names = new Map<string, string>(users.map((user) => [user.id, user.displayName]))
  const actorParties = new Map<string, string>(users.flatMap((user) => (user.partyId ? [[user.id, user.partyId] as const] : [])))
  const floor = rows.filter((row) => row.audience === 'FLOOR')
  const hiddenWorkerRows = new Set<string>()
  if (floor.length > 0) {
    // The office alone may ever name a worker; the portal and the floor never read a worker's name (faces.ts).
    const gates = door === 'office' ? await workerGatesFor(db, floor.map((row) => row.siteId)) : null
    const open = floor.filter((row) => gates?.at(row.siteId).open === true)
    for (const row of floor) if (!open.includes(row)) hiddenWorkerRows.add(row.id)
    const workerIds = [...new Set(open.map((row) => row.actorId))]
    if (workerIds.length > 0) for (const worker of await db.worker.findMany({ where: { id: { in: workerIds } }, select: { id: true, displayName: true } })) names.set(worker.id, worker.displayName)
  }
  return { names, actorParties, hiddenWorkerRows }
}

/** The order, or the sent order, a row of the log is about, and whose it is. */
export interface LogPlace {
  readonly companyId: string
  readonly partyId: string
  readonly recordId: string
}

/**
 * The built rows as this person of the office reads them. To the factory's designer who may not write to the customer there, a person of the
 * customer is the customer, and what was typed (a line, an ask, a reason, a file's name) holds no way to a person. Anybody else: as they are.
 */
export async function officeRows(db: Reader, actor: Actor, read: readonly Pick<AuditRead, 'id' | 'audience'>[], rows: readonly OrderLogRow[], placeOf: (rowId: string) => LogPlace): Promise<OrderLogRow[]> {
  const theirs = new Set(read.filter((row) => row.audience === 'PARTNER' || row.audience === 'LINK').map((row) => row.id))
  const instead = new Map<string, string | null>()
  for (const row of rows) {
    const place = placeOf(row.id)
    if (!instead.has(place.recordId)) instead.set(place.recordId, await nameInstead(db, actor, place, place.recordId))
  }
  return rows.map((row) => {
    const place = placeOf(row.id)
    const name = theirs.has(row.id) ? (instead.get(place.recordId) ?? null) : null
    return typedIn(actor, place, name === null ? row : { ...row, who: { ...row.who, name } })
  })
}

/**
 * A row as this person reads it; the row itself stays. What was typed about a price, a payment or the credit is for who reads prices or has the order
 * in hand; why an order aims at another margin only for who reads margins (platform/audit/money-words asks the same for the log of everything).
 */
export function forReader<T extends LogAuditRow>(actor: Actor, place: LogPlace, row: T, /** Why an order was changed, by row, where the change is about money (platform/audit/money-changes). */ changes: ReadonlyMap<string, string | null>): T {
  if (row.reason === null) return row
  const kept = changes.get(row.id)
  if (kept !== undefined && !readsPriceWords(actor, place)) return { ...row, reason: kept }
  const reads = row.action === MARGIN_TARGET_ACTION ? can(actor, grainPermission('margin'), place) : !reasonOfMoney(row) || readsPriceWords(actor, place)
  return reads ? row : { ...row, reason: null }
}

/** One page of the log, as the office reads it. */
async function officeAnswer(db: Reader, actor: Actor, place: LogPlace, records: LogRecords, query: { readonly cursor?: string | undefined; readonly limit: number }, filter: LogPageFilter = {}): Promise<OrderLogAnswerView> {
  const page = await readLogPage(db, records, query, { ...filter, noPayments: !hearsWaitsOf(actor, place) })
  const readsPrices = readsPriceWords(actor, place)
  const changes = readsPrices ? new Map<string, string | null>() : await reasonsOfMoneyChanges(db, page.rows)
  const questionOf = (row: AuditRead) => records.questions?.get(questionIdOf(row) ?? '')
  const read = page.rows.map((row) => {
    const question = questionOf(row)
    return question ? { ...row, reason: questionReason(row, question, readsPrices) } : forReader(actor, place, row, changes)
  })
  const people = await peopleOf(db, page.rows, 'office')
  const rowNames = new Map(page.rows.flatMap((row) => { const name = signedBy(row); return name ? [[row.id, name] as const] : [] }))
  const questions = new Map([...(records.questions ?? [])].map(([id, question]) => [id, questionSaid(question, readsPrices)]))
  const gate: FaceGate = { workerNamesOpen: true }
  const rows = buildOrderLog(read, { door: 'office', gate, ...people, rowNames, labels: records.labels, questions })
  return { rows: await officeRows(db, actor, page.rows, rows, () => place), nextCursor: page.nextCursor }
}

/** GET /sales/orders/:orderId/log (see the file's head). */
export async function officeOrderLog(caller: CommandCaller, orderId: string, query: { readonly cursor?: string | undefined; readonly limit: number }): Promise<OrderLogAnswerView> {
  const context = officeContextOf(caller)
  return caller.withClient(async (client) => {
    const order = isUuid(orderId) ? await client.salesOrder.findUnique({ where: { id: orderId }, select: { companyId: true, partyId: true } }) : null
    const { companyId, partyId } = await assertSees(client, context, ORDERS_VIEW, order, { salesOrderId: orderId }, 'Sales order')
    const actor = actorOf(context)
    return officeAnswer(client, actor, { companyId, partyId, recordId: orderId }, await withQuestions(client, context, { companyId, partyId, recordId: orderId }, await orderRecordsOf(client, orderId, seesPrices(actor))), query)
  })
}

/** GET /sales/order-requests/:requestId/log (see the file's head). */
export async function officeRequestLog(caller: CommandCaller, requestId: string, query: { readonly cursor?: string | undefined; readonly limit: number; readonly lineId?: string | undefined }): Promise<OrderLogAnswerView> {
  const context = officeContextOf(caller)
  return caller.withClient(async (client) => {
    const request = isUuid(requestId) ? await client.portalOrderRequest.findUnique({ where: { id: requestId }, select: { companyId: true, partyId: true } }) : null
    if (!request) throw notFound('Order request')
    await assertSees(client, context, ORDERS_VIEW, request, { requestId }, 'Order request')
    const actor = actorOf(context)
    const place = { ...request, recordId: requestId }
    const sees = seesPrices(actor)
    if (query.lineId === undefined) return officeAnswer(client, actor, place, await withQuestions(client, context, place, await requestRecordsOf(client, requestId, sees)), query)
    const line = await requestLineRecordsOf(client, requestId, query.lineId, sees)
    if (!line) throw new NotFoundError('Line not found.')
    return officeAnswer(client, actor, place, line, query, { lineId: query.lineId })
  })
}
