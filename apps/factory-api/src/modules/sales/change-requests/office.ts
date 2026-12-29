import { countedPrices, linesAsCounted } from '../order-price/counted'
import type { Prisma } from '@nexus/factory-db'
import { saidOf, inWords, DomainError, InvalidStateError, NotFoundError, ValidationError, type Issue, said, saidAlways } from '@nexus/factory-domain/core/errors'
import { reachesEveryParty, scopeWhere } from '@nexus/factory-domain/core/permissions'
import { WORKORDERS_VIEW } from '@nexus/factory-domain/production/work-orders/permissions' // B-SA-042
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { customerAsked, stillToAccept, type AmendLineInput, amendStateProblem } from '@nexus/factory-domain/sales/amendments/amendments'
import { cancelFeeFor, type CancelFee } from '@nexus/factory-domain/sales/change-requests/fee'
import { amendmentLinesOf, answerProblems, linesFixedWords, ORDER_REQUEST_KIND_WORDS, rulesOf, type AskedCell, type OrderRequestKind, type Words } from '@nexus/factory-domain/sales/change-requests/rules'
// B-PR-27a: a line in another colourway (a new line, the old one closed short).
import { colourCutWords, colourKeepsTotal, colourLinesOf } from '@nexus/factory-domain/sales/change-requests/rules'
// owr-ov-b4 (BLOCKS B49; the override kit): a colour already cut, accepted anyway with a reason.
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import { passChecks } from '../../../platform/overrides/overrides'
// B-SA-042 (P6', R1): Accept runs the commercial change at once; the gap to the work orders is proposed in the same command.
import { CHANGE_WORDS, extraOf as extraOfPlanned, type ExtraOutcome, type PlannedChange } from '@nexus/factory-domain/order-apply/rules'
import { gapOf, proposeGapsInCommand, storedGapLines, workCellsOf } from '../../production/work-order-changes/propose'
// B-OP-012 (order page plan N2, D1; review R-17): Accept's work orders follow in its command where the accepter may.
import { withAutoApply } from '../../production/work-order-changes/auto'
import { plannedGap } from '../orders/amend' // B-SA-045
// B-SA-047 (R3): a design change accepted only for the customer's own private label, raising the product change request per style.
import { designHeldOf, designHeldWords, designTitleOf, type DesignHeld } from '@nexus/factory-domain/sales/change-requests/apply-plan'
import { ASK_RULES } from '@nexus/factory-domain/sales/change-requests/rules'
import { raiseCustomerRequestInCommand } from '../../product/changes/requests'
// B-PR-27b: ship what is ready is accepted here too (the order ships as ready, the first part's date proposed to sales).
import { ACCEPT_DONE_WORDS, isProductionAccept } from '@nexus/factory-domain/production-brand/accept'
import { acceptProposals, proposeInCommand, type AcceptProposals } from '../../planning/promise-keep/repromise'
import { markMoney } from '@nexus/factory-domain/money/marked'
import { cancelImpact, closeShortPlan } from '@nexus/factory-domain/sales/orders/daily'
import { MAX_REASON } from '@nexus/factory-domain/sales/orders/orders'
import { ORDERS_MANAGE, ORDERS_VIEW } from '@nexus/factory-domain/sales/orders/permissions'
import { isIssueList } from '@nexus/factory-domain/sales/quotes/quotes'
import { shipToSnapshot } from '@nexus/factory-domain/sales/quotes/send'
import type { LineShipTo } from '@nexus/factory-domain/sales/portal-ordering/grid' // s2-lines-tabs
// B-OP-015: an address the customer added in the portal waits for our check before the office uses it.
import { addressUseProblem } from '@nexus/factory-domain/parties/address-approval'
import { COMMAND_SETTINGS, runCommand, StaleVersionError, type CommandCaller, type CommandTools } from '../../../core/command'
import type { Clock } from '../../../core/time'
import { actorOf } from '../../../core/context'
import { amendInCommand, diffView, planAmendment, type AmendBody } from '../orders/amend'
import { SEES_NOTHING, type DesignerSees } from '@nexus/factory-domain/brand-privacy/rules' // N22 (session 6)
import { officeSees } from '../../brand-privacy/facts' // N22
import { changeRequestFor, refFor } from '../../brand-privacy/mask' // N22
import { assertMay, mayOn, officeContextOf } from '../orders/access'
import { closeLinesInCommand, shortLinesOf } from '../orders/close-lines'
import { impactView, readCancelFacts } from '../orders/impact'
import { cancelOrderInCommand } from '../orders/moves'
import { LEFT, lockOrder, readLines, readOrder, readOrderFacts, type LineRecord, type OrderRow } from '../orders/store'
import { addressUnreadError, approveReadAddresses, waitingAddresses } from '../portal-ordering/address-check'
// B-PR-26: our counter-offer (the accept of an agreed one carries it out with the counter); a partly shipped order's cancel.
import { acceptedWithCounter, officeAnswersOf, type CounterState } from '@nexus/factory-domain/sales/change-requests/counter'
import type { RequestStatus } from '@nexus/factory-domain/sales/change-requests/rules'
import { agreedDateOf, answerableIn, counterOfRow, counterStateIn } from './counter'
import { askRevisedInCommand, deliverRevisedAsk, prepareRevisedAsk, type AskMailer, type RevisedAsked } from '../orders/ask-revised' // owr-s3-asks (D3)
import { customerYesOf } from './customer-yes' // owr-s3-asks (D3)
import { agreedCounterToPutBack, noStepUp, putBackAgreedInCommand } from './refuse-agreed' // owr-s3-asks (N14 item 10)
// B-CP-026: a priced counter-offer the customer agreed is accepted by a price holder only.
import { grainPermission } from '@nexus/factory-domain/auth/grains/grains'
import { can, type Permission } from '@nexus/factory-domain/core/permissions'
import { blindPriceHeld } from '@nexus/factory-domain/sales/blind-price'
import { requestReasonWords } from '@nexus/factory-domain/sales/amendments/reasons' // B-OC-012
import { counterPriced } from '@nexus/factory-domain/sales/change-requests/counter'
import {
  readCounterFacts, // B-OC-003: + when each counter-offer lapses
  askedColourwayNames, // B-PR-27a
  addressesOf,
  dayOrNull,
  feeLinesOf,
  feeView,
  LIVE_EVENTS,
  lockRequest,
  OFFICE_REQUEST_COLUMNS,
  readCatalogue,
  readCells,
  readCuts,
  readCutoffs,
  reasonWordsOf,
  requestView,
  ruleLinesOf,
  type OfficeRequestRow,
  type Reader,
} from './store'
// s2-lines-tabs (session 2 PR 3, plan item 8): what a change asks of a line as a whole, written on the line at the accept.
import type { AddressRead, AddressShown } from '@nexus/factory-domain/parties/address-approval'
import { lineFieldAsksOf, lineFieldsLeft, NO_LINE_FIELDS } from '@nexus/factory-domain/sales/change-requests/line-fields'
import { detailsOfAsk, writeLineDetails } from '../orders/line-details'
import { readLineFields } from './store'
// B-OP-043 (order page N6, lines-derived): an order's shipments through their lines.
import { shipmentsOfOrderWhere } from '../../shipping/shipments/orders-of'
import { companyDay } from '../../../core/zones'
import { readsPriceWords } from '../orders/money-waits'

/**
 * The office's side (B-W2b-183; SAL-077, SAL-078; design home.approvals "one inbox for every request that needs my yes",
 * portal.customer.orders conn "Office: sales.orders › Changes (the change request lands there)"): orders.view over the
 * order's company and customer to read, orders.manage to answer (W2a's amendment and cancel permission).
 *
 *   list     GET  /sales/change-requests?status=OPEN|…|ALL&orderId&partyId&companyId (OPEN oldest first: the queue)
 *   record   GET  /sales/change-requests/:requestId: what was asked (cells before → asked, date, address, reason, their
 *            words), what the cut-off rules say of each line now, and for a reader who may answer an OPEN request what
 *            accepting does (W2a's amendment preview: lines and sizes old → new, money by grain, whether the customer must
 *            accept again; or the whole order's cancel impact; or why it cannot be applied, in words)
 *   accept   POST …/:requestId/accept {version, answer?, reason?}: ONE command — the request row locked (FOR UPDATE) and
 *            still OPEN at the version read; a change (or a partial cancel) through W2a's amendment (`amendInCommand`:
 *            prices again; a moved net total marks the order for the customer's re-acceptance, W2a's own rule, which
 *            B-W2b-184 asks for), at the order's version read in the same transaction (a parallel amendment is a 409, never
 *            an overwrite); a new delivery address written on the order (refused while a shipment is being prepared for
 *            the old one); a whole-order cancel by W2a's cancel (`cancelOrderInCommand`, its impact check under the locks);
 *            a cancel of some lines by W2a's close of lines (`closeLinesInCommand`, with the request's CANCEL code);
 *            then the request ACCEPTED naming the amendment, audit rows on the request and the order, and
 *            `order_change_request.answered` (the customer is told by e-mail through the portal notifications)
 *   refuse   POST …/:requestId/refuse {version, answer}: REFUSED with the words the customer reads
 * Who answered is the office's: the customer's reads never carry it.
 * B-W2b-F14: a cancel's fee (SalesSettings.cancelFeePct) on a waiting cancel's view and in the accept's answer (also on its
 * audit rows); shown only — the request has no column for it and no money moves.
 */

const LIST_MAX = 200

const blankToNull = (value: string | null | undefined): string | null => (typeof value === 'string' && value.trim() !== '' ? value.trim() : null)

/** The office's views of these requests (one query per table, whatever the count). B-PR-26: production/brand-requests reads them too. */
export async function officeViews(db: Reader, context: ReturnType<typeof officeContextOf>, rows: readonly OfficeRequestRow[]) {
  if (rows.length === 0) return []
  const orderIds = [...new Set(rows.map((row) => row.orderId))]
  const orders = new Map((await db.salesOrder.findMany({ where: { id: { in: orderIds } }, select: { id: true, number: true, customerRef: true, currency: true } })).map((row) => [row.id, row]))
  const parties = new Map((await db.party.findMany({ where: { id: { in: [...new Set(rows.map((row) => row.partyId))] } }, select: { id: true, code: true, legalName: true } })).map((row) => [row.id, row]))
  const lines = await db.salesOrderLine.findMany({ where: { orderId: { in: orderIds } }, select: { id: true, orderId: true, seq: true, styleId: true, colourwayId: true, netAmount: true, closedShortQuantity: true } })
  const catalogue = await readCatalogue(db, lines)
  const styles = new Map<string, { code: string; name: string }>()
  const colourways = new Map<string, { code: string; name: string }>()
  for (const line of lines) {
    const entry = catalogue.get(line.id)
    if (entry?.style) styles.set(line.styleId, entry.style)
    if (entry?.colourway) colourways.set(line.colourwayId, entry.colourway)
  }
  const cells = await readCells(db, rows.map((row) => row.id))
  const fields = await readLineFields(db, [...new Set([...cells.values()].flatMap((list) => lineFieldAsksOf(list).map((ask) => ask.lineId)))]) // s2-lines-tabs
  // B-PR-27a: the colourways the changes ask, by name.
  for (const [colourwayId, name] of await askedColourwayNames(db, cells.values())) colourways.set(colourwayId, name)
  const addresses = await addressesOf(db, rows.map((row) => row.shipToAddressId))
  const reasons = await reasonWordsOf(db, rows.flatMap((row) => (row.reasonCode ? [row.reasonCode] : [])))
  const people = [...new Set(rows.flatMap((row) => [row.createdById, row.answeredById]).filter((id): id is string => id !== null))]
  const names = new Map((people.length > 0 ? await db.user.findMany({ where: { id: { in: people } }, select: { id: true, displayName: true } }) : []).map((row) => [row.id, row.displayName]))
  const amendmentIds = rows.flatMap((row) => (row.amendmentId ? [row.amendmentId] : []))
  const amendments = new Map((amendmentIds.length > 0 ? await db.salesOrderAmendment.findMany({ where: { id: { in: amendmentIds } }, select: { id: true, revision: true } }) : []).map((row) => [row.id, row]))
  // B-PR-26: where each counter-offer stands (its approval's status).
  // B-OC-003: + when each lapses (its approval's due time), from the same read.
  const { states: counters, dues: counterDues } = await readCounterFacts(db, rows)
  // B-W2b-F14: the cancel fee in force per company, for the waiting cancels.
  const feeCompanies = [...new Set(rows.filter((row) => row.kind === 'CANCEL' && row.status === 'OPEN').map((row) => row.companyId))]
  const feePct = new Map<string, string | null>()
  for (const companyId of feeCompanies) feePct.set(companyId, (await readCutoffs(db, context.tenantId, companyId)).cancelFeePct)
  // The fee is a share of the prices the customer knows, as their own page counts it.
  const counted = await countedPrices(db, [...new Set(rows.filter((row) => feePct.has(row.companyId)).map((row) => row.orderId))])
  // N22 (session 6): what this reader sees of each order (a read only for the factory's designer).
  const seen = new Map<string, DesignerSees>()
  for (const row of rows) if (!seen.has(row.orderId)) seen.set(row.orderId, await officeSees(db, context, row, { salesOrderId: row.orderId }))
  const left = await piecesLeft(db, rows.filter((row) => row.shipToAddressId !== null || row.shipToTyped !== null).map((row) => row.orderId))
  // The delivery addresses the customer added that an Accept is the yes to: only where this reader may see where the order goes.
  const newAddresses = new Map<string, AddressShown[]>()
  for (const row of rows) {
    if (row.kind !== 'CHANGE' || !['OPEN', 'COUNTERED'].includes(row.status) || seen.get(row.orderId)?.address !== true) continue
    newAddresses.set(row.id, await waitingAddresses(db, row.partyId, addressIdsAsked(row, cells.get(row.id) ?? [])))
  }
  return rows.map((row) => {
    const order = orders.get(row.orderId)
    const party = parties.get(row.partyId)
    const facts = {
      orderNumber: order?.number ?? '',
      customerRef: refFor(actorOf(context), row, order?.customerRef ?? null),
      lines: new Map(lines.filter((line) => line.orderId === row.orderId).map((line) => [line.id, line])),
      fields, // s2-lines-tabs
      names: { styles, colourways },
      addresses,
      reasons,
      fee: feePct.has(row.companyId) ? { pct: feePct.get(row.companyId) ?? null, currency: order?.currency ?? 'EUR', lines: feeLinesOf(linesAsCounted(lines.filter((line) => line.orderId === row.orderId), counted.get(row.orderId))) } : null,
      // B-PR-26
      counters,
      counterDues, // B-OC-003
      audience: 'office' as const,
      readsPrices: readsPriceWords(actorOf(context), row) || row.counteredById === context.actorId, // who typed our offer reads it back
    }
    // B-PR-26: an OPEN request, or a COUNTERED one the customer said yes to (accept) or whose counter lapsed (refuse).
    const answers = officeAnswersOf({ kind: row.kind as OrderRequestKind, status: row.status as RequestStatus }, counterStateOfView(row, counters))
    return {
      ...changeRequestFor(requestView(row, cells.get(row.id) ?? [], facts), seen.get(row.orderId) ?? SEES_NOTHING),
      ...(seen.get(row.orderId)?.people === false ? { note: null } : {}), // the designer's wall: what the customer wrote with its ask is for the office
      // Another address for the order: what has left already went to the old one, and the answer says so.
      ...(row.shipToAddressId || row.shipToTyped !== null ? { leftAlready: left.get(row.orderId) ?? 0 } : {}),
      companyId: row.companyId,
      party: { id: row.partyId, code: party?.code ?? '', name: party?.legalName ?? '' },
      askedBy: row.createdById ? (names.get(row.createdById) ?? null) : null,
      newAddresses: newAddresses.get(row.id) ?? [],
      answeredBy: row.answeredById ? (names.get(row.answeredById) ?? null) : null,
      amendment: row.amendmentId ? (amendments.get(row.amendmentId) ?? null) : null,
      // B-PR-23: Sales answers CHANGE and CANCEL; a production ask is read here and answered in Home › Approvals (B-PR-26).
      // B-PR-27b: and ship what is ready (SPLIT_SHIPMENT: orders.manage, accepted here).
      mayAnswer: (answers.accept || answers.refuse) /* owr-s3-asks: an agreed counter is accepted, or refused by who may put its yes back */ && !isProductionAccept(row.kind) && mayOn(context, ORDERS_MANAGE, { companyId: row.companyId, partyId: row.partyId }),
    }
  })
}

/** The pieces of these orders that have left already, by order. */
async function piecesLeft(db: Reader, orderIds: readonly string[]): Promise<ReadonlyMap<string, number>> {
  if (orderIds.length === 0) return new Map()
  const lines = await db.shipmentLine.findMany({ where: { salesOrderLine: { is: { orderId: { in: [...new Set(orderIds)] } } }, shipment: { is: { status: { in: [...LEFT] } } } }, select: { quantity: true, salesOrderLine: { select: { orderId: true } } } })
  const out = new Map<string, number>()
  for (const line of lines) if (line.salesOrderLine) out.set(line.salesOrderLine.orderId, (out.get(line.salesOrderLine.orderId) ?? 0) + line.quantity)
  return out
}

/** B-PR-26: where a request's counter stands, from the states read with the views (null: never countered). */
const counterStateOfView = (row: Pick<OfficeRequestRow, 'counterApprovalId'>, counters: ReadonlyMap<string, CounterState>): CounterState | null =>
  row.counterApprovalId ? (counters.get(row.counterApprovalId) ?? 'LAPSED') : null

export interface ListQuery {
  readonly status: 'OPEN' | 'ACCEPTED' | 'REFUSED' | 'WITHDRAWN' | 'COUNTERED' | 'ALL'
  readonly orderId?: string | undefined
  readonly partyId?: string | undefined
  readonly companyId?: string | undefined
  readonly limit: number
  readonly offset: number
}

export async function officeList(caller: CommandCaller, query: ListQuery, now: Date) {
  const context = officeContextOf(caller)
  const scope = scopeWhere(actorOf(context), ORDERS_VIEW, { company: 'companyId', party: 'partyId' }) as Prisma.OrderChangeRequestWhereInput
  const filters: Prisma.OrderChangeRequestWhereInput[] = [scope]
  if (query.orderId) filters.push({ orderId: query.orderId })
  if (query.partyId) filters.push({ partyId: query.partyId })
  if (query.companyId) filters.push({ companyId: query.companyId })
  const where: Prisma.OrderChangeRequestWhereInput = { AND: query.status === 'ALL' ? filters : [...filters, { status: query.status }] }
  return caller.withClient(async (client) => {
    const grouped = await client.orderChangeRequest.groupBy({ by: ['status'], where: { AND: filters }, _count: { _all: true } })
    const countOf = (status: string) => grouped.find((row) => row.status === status)?._count._all ?? 0
    const count = query.status === 'ALL' ? grouped.reduce((total, row) => total + row._count._all, 0) : countOf(query.status)
    // The queue waits oldest first; the answered ones newest first.
    const order = query.status === 'OPEN' ? 'asc' : 'desc'
    const rows = await client.orderChangeRequest.findMany({ where, select: OFFICE_REQUEST_COLUMNS, orderBy: [{ createdAt: order }, { id: order }], take: Math.min(query.limit, LIST_MAX), skip: query.offset })
    return {
      asOf: toUtcIso(now),
      items: await officeViews(client, context, rows),
      count,
      counts: { OPEN: countOf('OPEN'), ACCEPTED: countOf('ACCEPTED'), REFUSED: countOf('REFUSED'), WITHDRAWN: countOf('WITHDRAWN'), COUNTERED: countOf('COUNTERED') },
      live: { events: [...LIVE_EVENTS] },
    }
  })
}

/** The request the office may see (else 404), with its order. */
export async function officeRequest(db: Reader, context: ReturnType<typeof officeContextOf>, requestId: string): Promise<{ row: OfficeRequestRow; order: OrderRow }> {
  const row = await db.orderChangeRequest.findUnique({ where: { id: requestId }, select: OFFICE_REQUEST_COLUMNS })
  const order = row ? await readOrder(db, row.orderId) : null
  if (!row || !order || !mayOn(context, ORDERS_VIEW, order)) throw new NotFoundError('Change request not found.', 'Questa richiesta di modifica non si trova.')
  return { row, order }
}

/**
 * The amendment's reason (kept with the order): the office's own, else the request said in a sentence. B-OC-012: the sentence is the
 * domain's template (requestReasonWords), which its recognizer serverReasonOf reads back as REQUEST — one source.
 */
async function reasonOf(db: Reader, row: OfficeRequestRow, given: string | undefined): Promise<string> {
  if (given !== undefined && given.trim() !== '') return given.trim()
  return requestReasonWords({ kind: row.kind, reasonCode: row.reasonCode, askedOn: await companyDay(db, row.companyId, row.createdAt), reason: row.reason }).slice(0, MAX_REASON)
}

/**
 * The amendment an accepted change makes (W2a's body: every line named, the asked ones as asked), at the order's version
 * read with its lines; null when no line and no date change (an address alone, or nothing left to change).
 */
function amendmentOf(row: OfficeRequestRow, cells: readonly AskedCell[], order: OrderRow, lines: readonly LineRecord[], reason: string): AmendBody | null {
  const { lines: amendLines, changed } = amendmentLinesOf(cells, lines)
  // B-PR-26: a request the customer agreed with our counter-offer is carried out with the counter's date.
  const asked = row.status === 'COUNTERED' ? acceptedWithCounter({ requestedDate: dayOrNull(row.requestedDate) }, counterOfRow(row)).date : dayOrNull(row.requestedDate)
  const dateChanges = asked !== null && asked !== dayOrNull(order.requestedDate)
  if (!changed && !dateChanges) return null
  // B-PR-27a: a line asked in another colourway: a new line of its style in that colourway, the sizes asked, at the old line's
  // prices (the old line is closed short after the amendment: a line a request names is never removed).
  const byId = new Map(lines.map((line) => [line.id, line]))
  for (const colour of colourLinesOf(cells)) {
    const from = byId.get(colour.fromLineId)
    if (!from || colour.sizes.length === 0) continue
    const own = new Map(from.sizes.map((size) => [size.size, size.unitPrice === null ? null : size.unitPrice.toString()]))
    amendLines.push({ comesFrom: from.id, styleId: from.styleId, colourwayId: colour.colourwayId, unitPrice: from.unitPrice.toString(), sizes: colour.sizes.map((size) => ({ size: size.size, quantity: size.quantity, unitPrice: own.get(size.size) ?? null })), description: from.description, note: from.note })
  }
  const body: { version: number; reason: string; lines: AmendLineInput[]; requestedDate?: string } = { version: order.version, reason, lines: amendLines }
  if (dateChanges) body.requestedDate = asked
  return body
}

/** owr-ov-b4 (BLOCKS B49): the kit's code of a colour change accepted with pieces of the line already cut. */
export const COLOUR_CUT = 'COLOUR_CUT'

/**
 * B-PR-27a, B-SA-042 (P6', R1): why a line asked in another colourway does not simply change now — something of it is already CUT (a
 * cut piece never changes colour; the database's floor of its cells, work orders not cancelled): "Already cut in Black: 40 pieces.
 * Suggest something else or refuse." owr-ov-b4 (BLOCKS B49): a warning — 409 `override/COLOUR_CUT` until "Accept anyway" gives a
 * reason. While nothing is cut it is accepted: the old line is closed short and its cells are proposed lowered in the same change.
 * Null when every such line is free.
 */
async function colourCutProblem(db: Reader, tenantId: string, cells: readonly AskedCell[]): Promise<(Issue & { readonly words: { readonly en: string; readonly it: string } }) | null> {
  const words = await colourCutOf(db, tenantId, cells)
  return words ? { path: 'request/COLOUR_CUT', message: words.en, words } : null
}

/** The words in both languages (B-SA-045). */
async function colourCutOf(db: Reader, tenantId: string, cells: readonly AskedCell[]): Promise<Words | null> {
  const asked = colourLinesOf(cells).map((colour) => colour.fromLineId)
  if (asked.length === 0) return null
  const made = (await workCellsOf(db, tenantId, asked)).filter((cell) => cell.status !== 'CANCELLED')
  for (const lineId of asked) {
    const cut = made.filter((cell) => cell.salesOrderLineId === lineId).reduce((sum, cell) => sum + cell.cut, 0)
    if (cut === 0) continue
    const line = await db.salesOrderLine.findUnique({ where: { id: lineId }, select: { colourwayId: true } })
    const colour = line ? await db.colourway.findUnique({ where: { id: line.colourwayId }, select: { code: true, name: true } }) : null
    return colourCutWords(colour?.name || colour?.code || '?', cut)
  }
  return null
}

/**
 * Who asks for a new delivery address: the customer's request (accepted here) or, B-OP-015, the office's own amendment
 * (sales/orders/amend.ts) — the same rules, each in its own words.
 */
export type ShipToAsker = 'REQUEST' | 'OFFICE'

/** B-OP-015: the office's words (the same for an unknown id and another customer's address: the wall). */
const OFFICE_SHIP_TO_WORDS = {
  notOurs: saidAlways('Not an active delivery address of this customer.', 'Questo non è un indirizzo di consegna attivo di questo cliente.'),
  prepared: (number: string) => said(`Shipment ${number} is being prepared for the order's address: change it on the shipment first.`, `La spedizione ${number} si prepara già per l’indirizzo dell’ordine: prima cambialo sulla spedizione.`),
} as const

/**
 * Why the delivery address cannot be written on the order now; null when it can: an ACTIVE delivery address of the order's own
 * customer (B-OP-015, the office: one we approved), and no shipment being prepared for the order's address (DRAFT or
 * PACKED; B-OP-043: made for the order or carrying its garments).
 */
export async function shipToProblem(db: Reader, order: Pick<OrderRow, 'id' | 'partyId'>, addressId: string, asker: ShipToAsker = 'REQUEST'): Promise<Issue | null> {
  const address = await db.partyAddress.findUnique({ where: { id: addressId }, select: { partyId: true, status: true, kinds: true, approvalStatus: true } })
  if (!address || address.partyId !== order.partyId || address.status !== 'ACTIVE' || !address.kinds.includes('SHIP_TO')) {
    return asker === 'OFFICE'
      ? { path: 'body/shipToAddressId', message: OFFICE_SHIP_TO_WORDS.notOurs }
      : { path: 'request/shipToAddressId/ADDRESS_GONE', ...inWords('The delivery address asked is no longer in use: refuse the request, or ask the customer for another address.', 'L’indirizzo di consegna chiesto non si usa più: rifiuta la richiesta, o chiedi al cliente un altro indirizzo.') }
  }
  // B-OP-015: an address the customer added in the portal waits for our check (a request's Accept approves its own one).
  const waits = asker === 'OFFICE' ? addressUseProblem(address.approvalStatus) : null
  if (waits) return { path: 'body/shipToAddressId', message: waits }
  // B-OP-043 (order page N6, lines-derived): a shipment being prepared made for the order or carrying its garments.
  const busy = await db.shipment.findFirst({ where: { ...shipmentsOfOrderWhere(order.id), status: { in: ['DRAFT', 'PACKED'] } }, select: { number: true }, orderBy: { createdAt: 'asc' } })
  if (busy) {
    return asker === 'OFFICE'
      ? { path: 'body/shipToAddressId/SHIPMENT_PREPARED', message: OFFICE_SHIP_TO_WORDS.prepared(busy.number) }
      : { path: 'request/shipToAddressId/SHIPMENT_PREPARED', ...inWords(`Shipment ${busy.number} is being prepared for the order's address: change it there first, or refuse the request.`, `La spedizione ${busy.number} si sta preparando per l’indirizzo dell’ordine: prima cambialo lì, oppure rifiuta la richiesta.`) }
  }
  return null
}

/** Why an address typed for the whole order cannot be written now: a shipment is being prepared for the address the order has; null when it can. */
async function preparedProblem(db: Reader, order: Pick<OrderRow, 'id'>): Promise<Issue | null> {
  const busy = await db.shipment.findFirst({ where: { ...shipmentsOfOrderWhere(order.id), status: { in: ['DRAFT', 'PACKED'] } }, select: { number: true }, orderBy: { createdAt: 'asc' } })
  return busy ? { path: 'request/shipTo/SHIPMENT_PREPARED', ...inWords(`Shipment ${busy.number} is being prepared for the order's address: change it there first, or refuse the request.`, `La spedizione ${busy.number} si sta preparando per l’indirizzo dell’ordine: prima cambialo lì, oppure rifiuta la richiesta.`) } : null
}

/**
 * The address the customer typed for the whole order, written on the ORDER (its row already locked by the caller): the delivery note, the
 * customs papers and the next line all read this one. A line with an address of its own keeps it; what has left keeps the address of its
 * shipment. It joins no address book.
 */
async function moveShipToTyped(tools: CommandTools, order: OrderRow, typed: LineShipTo, reason: string): Promise<void> {
  const { tx, now } = tools
  const problem = await preparedProblem(tx, order)
  if (problem) throw new DomainError('invalid_state', problem.message, [problem])
  const before = (await tx.salesOrder.findUniqueOrThrow({ where: { id: order.id }, select: { shipTo: true } })).shipTo
  await tx.salesOrder.update({ where: { id: order.id }, data: { shipTo: typed as unknown as Prisma.InputJsonValue, updatedAt: now, version: { increment: 1 } }, select: { id: true } })
  tools.audit({ action: 'orders.changeShipTo', recordType: 'SalesOrder', recordId: order.id, companyId: order.companyId, before: { shipTo: before }, after: { shipTo: typed, addressId: null }, reason })
}

export async function officeRecord(caller: CommandCaller, requestId: string, now: Date) {
  const context = officeContextOf(caller)
  return caller.withClient(async (client) => {
    const { row, order } = await officeRequest(client, context, requestId)
    const [view] = await officeViews(client, context, [row])
    const lines = await readLines(client, order.id)
    const cuts = await readCuts(client, lines.map((line) => line.id))
    const { cutoffs } = await readCutoffs(client, context.tenantId, order.companyId)
    const today = await companyDay(client, order.companyId, now)
    // The request itself is not "another one waiting": the rules are read as if none waited.
    const rules = rulesOf({ status: order.status, promiseDate: dayOrNull(order.promiseDate), lines: ruleLinesOf(lines, cuts), openRequestDay: null }, cutoffs, today)
    let preview = null
    // B-PR-26: what accepting does, while it may be accepted (OPEN, or the customer said yes to our counter-offer).
    const accepts = officeAnswersOf({ kind: row.kind as OrderRequestKind, status: row.status as RequestStatus }, await counterStateIn(client, row)).accept
    if (view!.mayAnswer && accepts) {
      // B-SA-045: the same read as the apply plan's (acceptPreviewOf).
      const { problems, amendment, cancel, closes, changes } = await acceptPreviewOf(client, context.tenantId, row, order, now)
      // B-SA-042 (R1, Round 4): the extra pieces accepting would leave (cut beyond the new figures), shown before Accept; Accept
      // stays held until their outcome is chosen.
      const extra = extraOfPlanned(changes)
      const workOrders = { extra: extra.map((entry) => ({ ...entry, words: CHANGE_WORDS.extra(entry.count, entry.size) })), needsOutcome: extra.length > 0, words: extra.length > 0 ? CHANGE_WORDS.chooseExtra(extra.reduce((sum, entry) => sum + entry.count, 0)) : null }
      preview = { ok: problems.length === 0, problems, amendment, cancel, closes, workOrders }
    }
    return {
      asOf: toUtcIso(now),
      request: view!,
      rulesNow: rules.lines.map((line) => ({ lineId: line.lineId, seq: line.seq, change: line.change, cancel: line.cancel })),
      preview,
      live: { events: [...LIVE_EVENTS] },
    }
  })
}

/** Inside the command: the request locked, OPEN (B-PR-26: or COUNTERED, as its counter lets this answer), at the version read. */
async function openRequestIn(tools: CommandTools, requestId: string, version: number, answer: 'ACCEPTED' | 'REFUSED'): Promise<OfficeRequestRow> {
  await lockRequest(tools.tx, requestId)
  const row = await tools.tx.orderChangeRequest.findUnique({ where: { id: requestId }, select: OFFICE_REQUEST_COLUMNS })
  if (!row) throw new NotFoundError('Change request not found.', 'Questa richiesta di modifica non si trova.')
  // B-PR-23: a production ask is answered in Home › Approvals (B-PR-26, B-PR-27a/b), never through Sales' accept or refuse.
  // B-PR-27b: but ship what is ready (SPLIT_SHIPMENT) is Sales' to accept (orders.manage).
  if (isProductionAccept(row.kind)) {
    const words = ORDER_REQUEST_KIND_WORDS[row.kind as OrderRequestKind]
    throw new DomainError('invalid_state', `This is a production ask ("${words.en}"): it is answered in Today › Approvals, not here.`, [{ path: 'request/PRODUCTION_ASK', ...inWords('A production ask is answered in Today › Approvals.', 'A una richiesta per la produzione si risponde in Oggi › Approvazioni.') }], { en: `This is a production ask ("${words.en}"): it is answered in Today › Approvals, not here.`, it: `Questa è una richiesta per la produzione («${words.it}»): si risponde in Oggi › Approvazioni, non qui.` })
  }
  // B-PR-26: a countered request is accepted once the customer said yes (carried out with the counter), refused once it lapsed.
  if (row.status === 'COUNTERED') return (await answerableIn(tools, requestId, version, answer)).row
  if (row.status !== 'OPEN') throw new DomainError('invalid_state', row.status === 'WITHDRAWN' ? 'This request is withdrawn.' : 'This request is already answered.', [{ path: `request/${row.status}`, ...inWords(`The request is ${row.status}.`, 'Questa richiesta non aspetta più una risposta.') }], { en: row.status === 'WITHDRAWN' ? 'This request is withdrawn.' : 'This request is already answered.', it: row.status === 'WITHDRAWN' ? 'Questa richiesta è stata ritirata.' : 'Questa richiesta ha già una risposta.' })
  if (row.version !== version) throw new StaleVersionError('OrderChangeRequest', requestId, row.version, version)
  return row
}

/**
 * The new delivery address written on the order (its row already locked by the caller). B-OP-015: also the office's own amendment's
 * (`asker` OFFICE: an address that is not the customer's own active one is a 400 in the words of an unknown id; a shipment being
 * prepared a 409, as for a request).
 */
export async function moveShipTo(tools: CommandTools, order: OrderRow, addressId: string, reason: string, asker: ShipToAsker = 'REQUEST'): Promise<void> {
  const { tx, now } = tools
  const problem = await shipToProblem(tx, order, addressId, asker)
  if (problem && asker === 'OFFICE' && problem.path === 'body/shipToAddressId') throw new ValidationError(problem.message, [problem])
  if (problem) throw new DomainError('invalid_state', problem.message, [problem])
  const address = await tx.partyAddress.findUniqueOrThrow({ where: { id: addressId }, select: { name: true, line1: true, line2: true, postalCode: true, city: true, province: true, country: true, contactName: true, phone: true } })
  const before = (await tx.salesOrder.findUniqueOrThrow({ where: { id: order.id }, select: { shipTo: true } })).shipTo
  const after = shipToSnapshot(address)
  await tx.salesOrder.update({ where: { id: order.id }, data: { shipTo: after as unknown as Prisma.InputJsonValue, updatedAt: now, version: { increment: 1 } }, select: { id: true } })
  tools.audit({ action: 'orders.changeShipTo', recordType: 'SalesOrder', recordId: order.id, companyId: order.companyId, before: { shipTo: before }, after: { shipTo: after, addressId }, reason })
}

/** s2-lines-tabs: what an accepted change still writes on lines as a whole (the parts the line does not say already). */
async function lineFieldsToWrite(db: Reader, cells: readonly AskedCell[]) {
  const asks = lineFieldAsksOf(cells)
  if (asks.length === 0) return []
  const now = await readLineFields(db, asks.map((ask) => ask.lineId))
  return asks.flatMap((ask) => {
    const left = lineFieldsLeft(ask, now.get(ask.lineId) ?? NO_LINE_FIELDS)
    return left ? [left] : []
  })
}

export interface AcceptBody {
  readonly version: number
  readonly answer?: string | null | undefined
  readonly reason?: string | undefined
  /** B-SA-042 (R1): what happens to pieces already cut beyond the new figures; required when the change leaves some. */
  readonly extraOutcome?: ExtraOutcome | null | undefined
  /** owr-ov-b4 (BLOCKS B49): a colour already cut, accepted anyway — the reason (COLOUR_CUT; the override kit). */
  readonly override?: OverrideInput | undefined
  /** The new delivery addresses the window showed, each at the version it showed: this yes is the yes to them, and to no other. */
  readonly addressesRead?: readonly AddressRead[] | undefined
}

/** The delivery addresses a change asks: the order's, and its lines' own. */
const addressIdsAsked = (row: { readonly shipToAddressId: string | null }, cells: readonly AskedCell[]): (string | null)[] => [
  row.shipToAddressId,
  ...lineFieldAsksOf(cells).map((ask) => (ask.shipTo === undefined || ask.shipTo === 'AS_ORDER' ? null : (ask.shipTo.addressId ?? null))),
]

// ── B-SA-045 (sales page plan P5, P6', R1; 13-backend B4a): what accepting would do, read before Accept — the record's preview and
// the apply plan (./apply-plan.ts) read the SAME facts: the problems that hold Accept, the amendment's diff, a cancel's impact, the
// lines a cancel closes, and the work-order changes the Accept would propose (factory-domain order-apply planChanges, as
// proposeGapsInCommand runs it at the Accept's end). Nothing is written. ──

/** A cancel's lines closed (or the rest of a partly shipped order). */
type Closing = { lineId: string; seq: number; closedShortQuantity: number }

export interface AcceptPreview {
  readonly cells: AskedCell[]
  readonly problems: Issue[]
  readonly amendment: ReturnType<typeof diffView> | null
  readonly cancel: ReturnType<typeof impactView> | null
  readonly closes: Closing[] | null
  /** The work-order changes the Accept would propose (their extra pieces: the outcome Accept asks for). */
  readonly changes: PlannedChange[]
  /** The problems in words, both languages where the rule has them (else the API's sentence in both): the apply plan's "why". */
  readonly held: Words[]
}

export async function acceptPreviewOf(db: Reader, tenantId: string, row: OfficeRequestRow, order: OrderRow, now: Date): Promise<AcceptPreview> {
  const cells = (await readCells(db, [row.id])).get(row.id) ?? []
  const lines = await readLines(db, order.id)
  const problems: Issue[] = []
  let amendment: AcceptPreview['amendment'] = null
  let cancel: AcceptPreview['cancel'] = null
  let closes: Closing[] | null = null
  let changes: PlannedChange[] = []
  const known = new Map<string, Words>()
  if (row.kind === 'SPLIT_SHIPMENT') {
    // B-PR-27b: ship what is ready changes no line: the order ships as ready, the first part's date goes to sales as a re-promise.
  } else if (row.kind === 'CANCEL' && cells.length === 0 && order.status === 'PARTLY_SHIPPED') {
    // B-PR-26: a partly shipped order's "whole order" is what is still to ship: those lines are closed short.
    const plan = closeShortPlan(order.status, shortLinesOf(await readOrderFacts(db, order)), [])
    if (Array.isArray(plan)) problems.push(...plan)
    else closes = plan.close.map((line) => ({ lineId: line.id, seq: line.seq, closedShortQuantity: line.closedShortQuantity }))
  } else if (row.kind === 'CANCEL' && cells.length === 0) {
    const impact = cancelImpact(await readCancelFacts(db, order, await readOrderFacts(db, order)))
    cancel = impactView(impact)
    problems.push(...impact.blocks.map((item) => ({ path: `cancel/${item.code}`, ...saidOf(item) })))
  } else if (row.kind === 'CANCEL') {
    const plan = closeShortPlan(order.status, shortLinesOf(await readOrderFacts(db, order)), cells.map((cell) => cell.orderLineId))
    if (Array.isArray(plan)) problems.push(...plan)
    else closes = plan.close.map((line) => ({ lineId: line.id, seq: line.seq, closedShortQuantity: line.closedShortQuantity }))
  } else if (row.kind === 'CHANGE') {
    // B-PR-27a, B-SA-042: a line asked in another colourway changes while nothing of it is cut. owr-ov-b4 (BLOCKS B49): with pieces cut
    // it no longer holds Accept — the press asks why ("Accept anyway", the override kit), and the cut pieces are the extra pieces whose
    // outcome Accept asks for (`changes` below).
    const body = amendmentOf(row, cells, order, lines, await reasonOf(db, row, undefined))
    if (body) {
      const facts = await readOrderFacts(db, order)
      const plan = await planAmendment(db, order, order.status, facts, body, now)
      // The order's state speaks alone, before any line: the office reads it in its own language, not as a code in English.
      const fixed = amendStateProblem(order.status) === null ? null : linesFixedWords(order.status)
      if (fixed) {
        problems.push({ path: 'request/LINES_FIXED', ...inWords(fixed.en, fixed.it) })
        known.set('request/LINES_FIXED', fixed)
      } else if (isIssueList(plan)) problems.push(...plan)
      else {
        // owr-s3-asks (D3): the preview says what Accept does — the same rule as Accept's amendInCommand: a colour that keeps the total
        // asks nobody; else asked only when what the customer pays goes up, and not when the customer said yes already (the person who
        // asked sees prices, or agreed our priced counter-offer). Accept adds no fee of ours here.
        const yes = colourKeepsTotal(cells) ? null : await customerYesOf(db, tenantId, row, now)
        const asks = !colourKeepsTotal(cells) && stillToAccept(customerAsked(body.askCustomer, { netBefore: plan.diff.netBefore, netAfter: plan.diff.netAfter, feeAmount: null }), yes !== null, null)
        amendment = { ...diffView(plan.diff), reacceptanceNeeded: asks }
        // The old line of a colourway change is closed short after the amendment (it wants what shipped of it).
        const coloured = colourLinesOf(cells).filter((colour) => colour.sizes.length > 0).map((colour) => colour.fromLineId)
        const closing = coloured.length > 0 ? await storedGapLines(db, order, coloured, new Set(coloured)) : []
        changes = (await plannedGap(db, tenantId, order, plan, facts.lines, closing)).changes
      }
    }
    if (row.shipToAddressId) {
      const problem = await shipToProblem(db, order, row.shipToAddressId)
      if (problem) problems.push(problem)
    }
    // s2-lines-tabs: a line's note, material or own address is written beside the amendment, or alone.
    const typedAddress = row.shipToTyped === null ? null : await preparedProblem(db, order)
    if (typedAddress) problems.push(typedAddress)
    if (!body && !row.shipToAddressId && row.shipToTyped === null && (await lineFieldsToWrite(db, cells)).length === 0) problems.push({ path: 'request', ...inWords('Nothing is left to change: the order already looks like this.', 'Non resta niente da cambiare: l’ordine è già così.') })
  } else if (row.kind === 'DESIGN') {
    // B-SA-047 (R3): only a style of the customer's own private label takes the change; the order still in work.
    for (const style of await designStylesOf(db, tenantId, order, cells)) {
      if (style.held === null) continue
      const words = designHeldWords(style.held, style.inWork)
      const path = `request/${style.held}`
      if (!known.has(path)) {
        problems.push({ path, ...inWords(words.en, words.it) })
        known.set(path, words)
      }
    }
    const moved = designMovedOn(order)
    if (moved) {
      problems.push({ path: 'request/NOT_ASKABLE', ...inWords(moved.en, moved.it) })
      known.set('request/NOT_ASKABLE', moved)
    }
  }
  if (row.kind === 'CANCEL') {
    // A cancel of lines (or of what is left of a partly shipped order): those lines closed (they want what shipped); a whole
    // cancel: every line wants none.
    const whole = cells.length === 0 && closes === null
    const lineIds = whole ? undefined : (closes ?? []).map((line) => line.lineId)
    const gapLines = await storedGapLines(db, { id: order.id, status: whole ? 'CANCELLED' : order.status }, lineIds, whole ? undefined : new Set(lineIds))
    changes = gapOf(gapLines, await workCellsOf(db, tenantId, gapLines.map((line) => line.id)), new Map())
  }
  const held = problems.map((problem) => known.get(problem.path) ?? { en: problem.message, it: problem.message })
  return { cells, problems, amendment, cancel, closes, changes, held }
}
// ── end B-SA-045 ──

// ── B-SA-047 (sales page plan R3, P7; 13-backend B5; review BW-2, BW-3, BW-9): the styles a design change names ──

/** One style a design change names: whether it takes the change (only the customer's own private label) and whether it is in work. */
export interface DesignStyle {
  readonly styleId: string
  readonly code: string
  readonly name: string
  /** The company the style is numbered in (null: every company's — the order's then). */
  readonly companyId: string | null
  /** Its lines' numbers on the order. */
  readonly seqs: number[]
  /** Why it takes no change (null: it does). Another label is never named. */
  readonly held: DesignHeld | null
  /** A live work order makes one of its lines (the line's options can no longer change). */
  readonly inWork: boolean
}

/** The styles of the lines a design change names, in the order's line order. */
export async function designStylesOf(db: Reader, tenantId: string, order: Pick<OrderRow, 'id' | 'partyId'>, cells: readonly AskedCell[]): Promise<DesignStyle[]> {
  const lineIds = [...new Set(cells.map((cell) => cell.orderLineId))]
  if (lineIds.length === 0) return []
  const lines = await db.salesOrderLine.findMany({ where: { id: { in: lineIds }, orderId: order.id }, select: { id: true, seq: true, styleId: true }, orderBy: { seq: 'asc' } })
  const styles = new Map((await db.style.findMany({ where: { id: { in: [...new Set(lines.map((line) => line.styleId))] } }, select: { id: true, code: true, name: true, companyId: true, brandPartyId: true } })).map((style) => [style.id, style]))
  const work = new Set((await workCellsOf(db, tenantId, lineIds)).filter((cell) => cell.status !== 'CANCELLED').map((cell) => cell.salesOrderLineId))
  const out: DesignStyle[] = []
  for (const line of lines) {
    const known = out.find((entry) => entry.styleId === line.styleId)
    if (known) {
      known.seqs.push(line.seq)
      continue
    }
    const style = styles.get(line.styleId)
    out.push({ styleId: line.styleId, code: style?.code ?? '', name: style?.name ?? '', companyId: style?.companyId ?? null, seqs: [line.seq], held: designHeldOf({ brandPartyId: style?.brandPartyId ?? null }, order.partyId), inWork: false })
  }
  return out.map((entry) => ({ ...entry, inWork: lines.some((line) => line.styleId === entry.styleId && work.has(line.id)) }))
}

/** A design change of an order that moved on (shipped, closed, cancelled): no style change is raised from it any more. */
function designMovedOn(order: Pick<OrderRow, 'status'>): Words | null {
  if ((ASK_RULES.DESIGN.statuses as readonly string[]).includes(order.status)) return null
  return { en: `The order is ${order.status.toLowerCase().replace(/_/g, ' ')} now: refuse the request with a word to the customer instead.`, it: "L'ordine non è più in lavorazione: rifiuta la richiesta con una parola al cliente." }
}
// ── end B-SA-047 ──

/** B-PR-27b: what ship what is ready did, as the accept's contract sends it (fix-pr-4: its own arrays, not read-only ones). */
type SplitDone = {
  shipComplete: boolean
  proposals: { id: string; orderLineId: string; seq: number; sizes: { size: string | null; from: string | null; to: string }[] }[]
  skipped: AcceptProposals['skipped'][number][]
  words: { it: string; en: string }
}

export async function acceptRequest(caller: CommandCaller, requestId: string, body: AcceptBody, idempotencyKey: string | undefined, clock: Clock, mailer: AskMailer | null = null /* owr-s3-asks */) {
  const context = officeContextOf(caller)
  const { order } = await caller.withClient((client) => officeRequest(client, context, requestId))
  assertMay(context, ORDERS_MANAGE, order, 'Change request')
  const problems = answerProblems('ACCEPTED', body.answer)
  if (problems.length > 0) throw new ValidationError(problems[0]!.message, problems)
  // B-PR-27b: ship what is ready — the first part's date (asked, or our counter's) proposed to sales for its sizes promised later,
  // read before the command (planning/promise-keep acceptProposals). fix-pr-5 (lead decision): the accept is the decision, so the
  // proposal is made in its command under the accepter's orders.manage (asserted above), not planning.promise.manage (byAccept).
  const asked = await caller.withClient((client) => client.orderChangeRequest.findUnique({ where: { id: requestId }, select: OFFICE_REQUEST_COLUMNS }))
  // ── B-CP-026 (Owner answer A, the money wall): the customer said yes to a counter-offer that carries a price (its fee):
  // accepting it carries the price out, so a person who does not see prices is held in words (nothing changes); a price holder
  // accepts it. A counter of a date or words only is accepted as before. The counter is written once (OPEN → COUNTERED).
  if (asked && asked.status === 'COUNTERED' && counterPriced(counterOfRow(asked)) && !can(actorOf(context), grainPermission('price') as Permission, { companyId: order.companyId, partyId: order.partyId })) throw blindPriceHeld('request/counterFee')
  // ── end B-CP-026 ──
  // ---- owr-s3-asks (D3, N14 item 1): the customer's own change: its yes already (who asked sees prices, or the priced counter it agreed),
  // else the new total is asked in this accept's command — an order never waits for a yes nobody was asked for.
  const customerYes = asked ? await caller.withClient((client) => customerYesOf(client, context.tenantId, asked, clock.now())) : null
  const revisedAsk = await prepareRevisedAsk(caller, context, order, mailer)
  let revisedAsked: RevisedAsked | null = null
  // ---- end owr-s3-asks
  const splitProposals: AcceptProposals | null =
    asked?.kind === 'SPLIT_SHIPMENT'
      ? await caller.withClient(async (client) => {
          const only = new Map<string, Set<string>>()
          for (const cell of (await readCells(client, [requestId])).get(requestId) ?? []) if (cell.size !== null) only.set(cell.orderLineId, (only.get(cell.orderLineId) ?? new Set<string>()).add(cell.size))
          return acceptProposals(client, context, { orderId: asked.orderId, date: agreedDateOf(asked), only, now: clock.now(), byAccept: true })
        })
      : null
  const { result } = await withAutoApply((autoApply) => runCommand(caller, { name: 'orders.acceptChangeRequest', idempotencyKey, input: { requestId, ...body } }, async (tools) => {
    const { tx } = tools
    const row = await openRequestIn(tools, requestId, body.version, 'ACCEPTED')
    const cells = (await readCells(tx, [requestId])).get(requestId) ?? []
    const reason = await reasonOf(tx, row, body.reason)
    let handedOn = reason // the amendment's own word on it, when there is one
    let amendmentId: string | null = null
    let orderCancelled = false
    // B-PR-27b: what ship what is ready did.
    let split: SplitDone | null = null
    // B-SA-047: the product change requests a design change raised (one per style of the customer's own label).
    const styleChanges: { id: string; number: string; style: { id: string; code: string; name: string } }[] = []
    // B-W2b-F14: a cancel's fee as it stands now (before its lines close), kept on the audit rows and shown in the answer:
    // the request has no column for it, and no money moves.
    let cancelFee: CancelFee | null = null
    if (row.kind === 'CANCEL') {
      const orderLines = await tx.salesOrderLine.findMany({ where: { orderId: order.id }, select: { id: true, seq: true, netAmount: true, closedShortQuantity: true } })
      cancelFee = cancelFeeFor(feeLinesOf(linesAsCounted(orderLines, (await countedPrices(tx, [order.id])).get(order.id))), cells.map((cell) => cell.orderLineId), (await readCutoffs(tx, context.tenantId, order.companyId)).cancelFeePct, order.currency)
    }
    const feeAudit = cancelFee ? { cancelFee: { pct: markMoney('price', cancelFee.pct), currency: cancelFee.currency, lines: cancelFee.lines.map((line) => ({ lineId: line.lineId, seq: line.seq, fee: markMoney('price', line.fee) })), totalFee: markMoney('price', cancelFee.totalFee) } } : {}
    // B-PR-26: a partly shipped order's "whole order" is what is still to ship: those lines are closed short (the order is not
    // cancelled: some of it shipped).
    const partlyShipped = row.kind === 'CANCEL' && cells.length === 0 && (await readOrder(tx, order.id))?.status === 'PARTLY_SHIPPED'
    // B-SA-042: the lines this Accept changes (and their sizes before), whose gap to the work orders is proposed once at its end.
    const later = { workOrders: 'later' } as const
    const touched = new Set<string>()
    let before = new Map<string, Map<string, number>>()
    if (row.kind === 'SPLIT_SHIPMENT') {
      // B-PR-27b: the order ships as ready (its row locked, its version moved), then the first part's date proposed to sales.
      await lockOrder(tx, order.id)
      const before = await tx.salesOrder.findUniqueOrThrow({ where: { id: order.id }, select: { shipComplete: true } })
      if (before.shipComplete) {
        await tx.salesOrder.update({ where: { id: order.id }, data: { shipComplete: false, updatedAt: tools.now, version: { increment: 1 } }, select: { id: true } })
        tools.audit({ action: 'orders.shipAsReady', recordType: 'SalesOrder', recordId: order.id, companyId: order.companyId, before: { shipComplete: true }, after: { shipComplete: false, requestId }, reason })
      }
      const proposals: SplitDone['proposals'] = []
      for (const checked of splitProposals?.checked ?? []) {
        const made = await proposeInCommand(tools, checked)
        proposals.push({ id: made.proposalId, orderLineId: checked.line.id, seq: checked.line.seq, sizes: made.sizes.map((size) => ({ size: size.size, from: size.from, to: size.to })) })
      }
      const words = [ACCEPT_DONE_WORDS.shipsAsReady, ACCEPT_DONE_WORDS.repromised(proposals.length)]
      split = { shipComplete: false, proposals, skipped: [...(splitProposals?.skipped ?? [])], words: { it: words.map((entry) => entry.it).join(' '), en: words.map((entry) => entry.en).join(' ') } }
    } else if (partlyShipped) {
      for (const line of (await closeLinesInCommand(tools, context, order, { reason, reasonCode: row.reasonCode ?? undefined, lineIds: [] }, later)).closed) touched.add(line.lineId)
    } else if (row.kind === 'CANCEL' && cells.length === 0) {
      // gh-s1-cancel-requests: this request is answered by its own accept; the cancel closes the others that still wait.
      // The office sees the cancel's own window before it says yes, so its draft work orders are the same warning here as there: cancelled
      // with the order when the person says why.
      await cancelOrderInCommand(tools, context.tenantId, order, { reason }, { ...later, answering: requestId, drafts: { override: body.override ?? null } })
      for (const line of await tx.salesOrderLine.findMany({ where: { orderId: order.id }, select: { id: true } })) touched.add(line.id)
      orderCancelled = true
    } else if (row.kind === 'CANCEL') {
      // Some lines: closed short with the request's CANCEL code (nothing more is made or shipped of them; never removed).
      for (const line of (await closeLinesInCommand(tools, context, order, { reason, reasonCode: row.reasonCode ?? undefined, lineIds: cells.map((cell) => cell.orderLineId) }, later)).closed) touched.add(line.lineId)
    } else if (row.kind === 'DESIGN') {
      // B-SA-047 (R3): ONE command — the request ACCEPTED and one product change request per style of the customer's own private
      // label, each naming the request; a style of our own collection or of another label holds Accept in words (the database
      // refuses it too); nothing of the order or its work orders changes here — accepting never holds a work order (BW-9: the change
      // order's work-in-progress lines are decided by a person of every customer); the customer's files stay on the request.
      const moved = designMovedOn((await readOrder(tx, order.id))!)
      if (moved) throw new InvalidStateError(moved.en, moved.it)
      const styles = await designStylesOf(tx, context.tenantId, order, cells)
      const stop = styles.find((style) => style.held !== null)
      if (stop) {
        const words = designHeldWords(stop.held!, stop.inWork)
        throw new DomainError('invalid_state', words.en, [{ path: `request/${stop.held}`, ...inWords(words.en, words.it) }], words)
      }
      const words = row.reason ?? ''
      for (const style of styles) {
        const raised = await raiseCustomerRequestInCommand(tools, { companyId: style.companyId ?? order.companyId, partyId: row.partyId, styleId: style.styleId, title: designTitleOf(words), reason: words, orderChangeRequestId: requestId })
        styleChanges.push({ id: raised.id, number: raised.number, style: { id: style.styleId, code: style.code, name: style.name } })
      }
    } else {
      // The order and its lines as they are, read in this transaction: the amendment locks the order at this version.
      const fresh = (await readOrder(tx, order.id))!
      const freshLines = await readLines(tx, order.id)
      // B-PR-27a, B-SA-042: a line asked in another colourway: while nothing of it is cut. owr-ov-b4 (BLOCKS B49; the override kit): with
      // pieces cut, "Accept anyway" with a reason (409 `override/COLOUR_CUT` without one); the cut pieces are extra pieces of its work
      // orders, with the outcome the accepter names (extraOutcome, as any accept that leaves pieces cut beyond the new figures).
      const inWork = await colourCutProblem(tx, context.tenantId, cells)
      if (inWork) await passChecks(tools, [{ code: COLOUR_CUT, words: inWork.message, said: inWork.words, overridable: true }], body.override)
      const asked = amendmentOf(row, cells, fresh, freshLines, reason)
      // B-SA-042 (R1): the extra pieces' outcome goes with the amendment (CHARGE makes it a priced change).
      const amend = asked ? { ...asked, extraOutcome: body.extraOutcome ?? null } : null
      const addedLineIds: string[] = [] // s2-lines-tabs: the new lines of another colour
      // B-PR-27a: the same pieces in another colourway at the old line's prices move no money: no re-acceptance (as a split).
      if (amend) {
        const done = await amendInCommand(tools, context.tenantId, fresh, amend, { ...(colourKeepsTotal(cells) ? { reacceptance: false } : {}), customerSaidYes: customerYes !== null /* owr-s3-asks (D3) */, requestId, ...later })
        amendmentId = done.amendmentId
        handedOn = done.handedOn
        for (const lineId of done.changedLineIds) touched.add(lineId)
        const added = done.lineChanges.filter((line) => line.change === 'ADDED').map((line) => line.lineId)
        // In the order the amendment numbered them: the order they were asked in (colourLinesOf).
        if (added.length > 0) addedLineIds.push(...(await tx.salesOrderLine.findMany({ where: { id: { in: added } }, select: { id: true }, orderBy: { seq: 'asc' } })).map((line) => line.id))
        before = done.before
      }
      // B-PR-27a: then each old line closed short (a line a request names is never removed: W2a's close, with our reason); B-SA-042:
      // while nothing of it is cut, its cells are proposed lowered with this change.
      const coloured = colourLinesOf(cells).filter((colour) => colour.sizes.length > 0).map((colour) => colour.fromLineId)
      if (coloured.length > 0) for (const line of (await closeLinesInCommand(tools, context, (await readOrder(tx, order.id))!, { reason: handedOn, lineIds: coloured }, later)).closed) touched.add(line.lineId)
      // B-W2b-F13b: a delivery address the customer added for this request waits for our check: accepting approves it, as it was read.
      const sayYesTo = async (addressIds: readonly (string | null)[]): Promise<void> => {
        const { unread } = await approveReadAddresses(tools, { partyId: order.partyId, addressIds, read: body.addressesRead, because: { type: 'OrderChangeRequest', id: requestId, number: null } })
        if (unread.length > 0) throw addressUnreadError(unread)
      }
      if (row.shipToAddressId) {
        if (!amend) await lockOrder(tx, order.id, fresh.version)
        await sayYesTo(addressIdsAsked(row, cells))
        await moveShipTo(tools, fresh, row.shipToAddressId, handedOn)
      }
      if (row.shipToTyped !== null) {
        if (!amend) await lockOrder(tx, order.id, fresh.version)
        await moveShipToTyped(tools, fresh, row.shipToTyped as unknown as LineShipTo, handedOn)
      }
      // s2-lines-tabs (plan item 8): the note, material and own address of its lines. A line asked in another colour: its new line takes the
      // old one's words, address and size in words, then what this change asks of it.
      const fields = await lineFieldsToWrite(tx, cells)
      const newLineOf = new Map(colourLinesOf(cells).filter((colour) => colour.sizes.length > 0).flatMap((colour, index) => (addedLineIds[index] ? [[colour.fromLineId, addedLineIds[index]] as const] : [])))
      const asks = fields.map((ask) => detailsOfAsk(ask))
      const details = asks.filter((line) => !newLineOf.has(line.lineId))
      for (const [fromLineId, lineId] of newLineOf) {
        const from = freshLines.find((line) => line.id === fromLineId)!
        if (from.sizeText !== null) await tx.salesOrderLine.update({ where: { id: lineId }, data: { sizeText: from.sizeText }, select: { id: true } })
        const asked = asks.find((line) => line.lineId === fromLineId)
        details.push({ customerNote: from.customerNote, materialText: from.materialText, shipTo: from.shipTo === null ? null : { copy: from.shipTo as unknown as LineShipTo, addressId: from.shipToAddressId }, ...asked, lineId })
      }
      if (details.length > 0) {
        if (!amend && !row.shipToAddressId && row.shipToTyped === null) await lockOrder(tx, order.id, fresh.version)
        await sayYesTo(details.map((line) => line.shipTo?.addressId ?? null))
        await writeLineDetails(tools, order, details, { reason: handedOn, requestId, quiet: new Set(addedLineIds) })
      }
      if (!amend && !row.shipToAddressId && row.shipToTyped === null && fields.length === 0) throw new InvalidStateError('Nothing is left to change: the order already looks like this. Refuse the request with a word to the customer instead.', 'Non resta niente da cambiare: l’ordine è già così. Rifiuta la richiesta e scrivi due parole al cliente.')
    }
    // B-SA-042 (P6', R1): Accept is the commercial decision; the gap it leaves on the order's work orders is proposed in this command
    // (a WorkOrderChange per work order, held for who manages it), and Accept stays held while extra pieces have no outcome.
    // B-OP-012: and carried out where the accepter may (applied[]: the review window never applies them again, R-17).
    const gap = await proposeGapsInCommand(tools, { order: (await readOrder(tx, order.id))!, requestId, amendmentId, reason: handedOn, extraOutcome: body.extraOutcome ?? null, requireOutcome: true, lineIds: [...touched], before }, autoApply)
    revisedAsked = amendmentId ? await askRevisedInCommand(tools, context, order.id, revisedAsk) : null // owr-s3-asks (D3)
    const yesAudit = amendmentId ? { customerYes: customerYes ?? null, ...(revisedAsked ? { askedToAccept: revisedAsked.requestId } : {}) } : {} // owr-s3-asks: whose yes it was
    await tx.orderChangeRequest.update({
      where: { id: requestId },
      data: { status: 'ACCEPTED', answer: blankToNull(body.answer), answeredAt: tools.now, answeredById: context.actorId, amendmentId, updatedAt: tools.now, version: { increment: 1 } },
      select: { id: true },
    })
    tools.audit({ action: 'orders.acceptChangeRequest', recordType: 'OrderChangeRequest', recordId: requestId, companyId: row.companyId, before: { status: row.status }, after: { status: 'ACCEPTED', amendmentId, orderCancelled, answer: blankToNull(body.answer), ...feeAudit, /* B-PR-26 */ ...(row.status === 'COUNTERED' ? { withCounter: row.counterApprovalId } : {}), ...(partlyShipped ? { closedRest: true } : {}), /* B-SA-047 */ ...(styleChanges.length > 0 ? { changeRequestIds: styleChanges.map((change) => change.id) } : {}) } })
    tools.audit({ action: 'orders.changeRequestAccepted', recordType: 'SalesOrder', recordId: order.id, companyId: order.companyId, after: { requestId, kind: row.kind, amendmentId, orderCancelled, ...feeAudit, ...yesAudit } })
    tools.emit({ type: 'order_change_request.answered', subject: requestId, companyId: row.companyId, payload: { requestId, orderId: order.id, partyId: row.partyId, kind: row.kind, answer: 'ACCEPTED', amendmentId, orderCancelled, /* B-SA-047 */ ...(styleChanges.length > 0 ? { changeRequestIds: styleChanges.map((change) => change.id) } : {}) } })
    // The wall (R7): a mixed work order made before the one-customer rule is named only to people who reach every customer.
    const named = gap.proposed.flatMap((change) => (change.workOrderId ? [change.workOrderId] : []))
    const mixed = new Set((named.length > 0 ? await tx.workOrder.findMany({ where: { id: { in: named }, partyId: null }, select: { id: true } }) : []).map((entry) => entry.id))
    const everyCustomer = reachesEveryParty(actorOf(context), WORKORDERS_VIEW, { companyId: order.companyId })
    const workOrders = { proposed: gap.proposed.map((change) => ({ id: change.id, kind: change.kind, workOrderId: change.workOrderId, number: change.workOrderId && mixed.has(change.workOrderId) && !everyCustomer ? null : change.number })), extra: gap.extra.map((entry) => ({ ...entry, words: CHANGE_WORDS.extra(entry.count, entry.size) })), extraOutcome: gap.extra.length > 0 ? (body.extraOutcome ?? null) : null, /* B-OP-012 */ applied: gap.applied, waiting: gap.waiting }
    return { orderCancelled, cancelFee, split, workOrders, styleChanges }
  }, { ...COMMAND_SETTINGS, clock }))
  await deliverRevisedAsk(context, revisedAsk, revisedAsked, mailer, clock) // owr-s3-asks (a repeat answers from its receipt: nothing is sent twice)
  return { request: await viewAfter(caller, requestId), orderCancelled: result.orderCancelled, cancelFee: result.cancelFee ? feeView(result.cancelFee) : null, /* B-PR-27b */ split: result.split, /* B-SA-042 */ workOrders: result.workOrders, /* B-SA-047 */ styleChanges: result.styleChanges }
}

export async function refuseRequest(caller: CommandCaller, requestId: string, body: { readonly version: number; readonly answer: string }, idempotencyKey: string | undefined, clock: Clock, stepUp: () => void = noStepUp /* owr-s3-asks */) {
  const context = officeContextOf(caller)
  const { order, row: found } = await caller.withClient((client) => officeRequest(client, context, requestId))
  assertMay(context, ORDERS_MANAGE, order, 'Change request')
  const problems = answerProblems('REFUSED', body.answer)
  if (problems.length > 0) throw new ValidationError(problems[0]!.message, problems)
  const agreed = await agreedCounterToPutBack(caller, actorOf(context), found, stepUp) // owr-s3-asks (N14 item 10)
  await runCommand(caller, { name: 'orders.refuseChangeRequest', idempotencyKey, input: { requestId, ...body } }, async (tools) => {
    const row = await openRequestIn(tools, requestId, body.version, 'REFUSED')
    const answer = body.answer.trim()
    const putBack = await putBackAgreedInCommand(tools, row, agreed, context.actorId, answer) // owr-s3-asks: one step
    await tools.tx.orderChangeRequest.update({ where: { id: requestId }, data: { status: 'REFUSED', answer, answeredAt: tools.now, answeredById: context.actorId, updatedAt: tools.now, version: { increment: 1 } }, select: { id: true } })
    tools.audit({ action: 'orders.refuseChangeRequest', recordType: 'OrderChangeRequest', recordId: requestId, companyId: row.companyId, before: { status: row.status }, after: { status: 'REFUSED', answer, ...(putBack ? { counterPutBack: true } : {}) } })
    tools.audit({ action: 'orders.changeRequestRefused', recordType: 'SalesOrder', recordId: order.id, companyId: order.companyId, after: { requestId, kind: row.kind } })
    tools.emit({ type: 'order_change_request.answered', subject: requestId, companyId: row.companyId, payload: { requestId, orderId: order.id, partyId: row.partyId, kind: row.kind, answer: 'REFUSED', amendmentId: null, orderCancelled: false } })
    return null
  }, { ...COMMAND_SETTINGS, clock })
  return { request: await viewAfter(caller, requestId) }
}

async function viewAfter(caller: CommandCaller, requestId: string) {
  const context = officeContextOf(caller)
  return caller.withClient(async (client) => {
    const { row } = await officeRequest(client, context, requestId)
    return (await officeViews(client, context, [row]))[0]!
  })
}

