import { draftsKept, withoutOurEmpty } from './empty-drafts'
import { offersOf } from './offers'
import { namedFor } from '../../../platform/portal/product-name'
import { countedPrices, type CountedOrder } from '../order-price/counted'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { FactoryClient } from '@nexus/factory-db'
import { startWithLastColumns, startWithLastLayout } from '../own-columns/carry' // owb-po-lms3: a new draft starts with the last order's own columns; s2-grid: and layout
// owb-po-lms2: the lines' small pictures — the portal order record's read and rule (lms1, B-SA-046d's shape).
import { linePictureKey, portalLinePictureFiles, smallAddresses } from '../../product/images/small-pictures'
import { systemCallerOf as linePictureCaller } from '../../../platform/files/files'
import { linePairsFor } from '../portal-orders/line-pictures' // owr-s2-1 P11 c: the front + back pair (the portal's walled read)
import { materialsOf } from './materials' // owr-s2-9 (web C's ask, walk 106): the leathers a New line may pick
import { remakesOf } from '../portal-orders/remakes' // owr-s2-2 P4: the past order a draft remakes (the ONE rule)
import { graphicsHelpWaiting } from '../orders/graphics-help'
import { designerHelpsOf } from '../orders/designer-helps' // owr-s1-p2 (FINISH PORTAL H9): "The designer helps" on a Draft / Sent order
import { shareLevelOf } from '../portal-orders/store' // owr-s1-p4 (owr-portal-fb's ask): the customer's share level, the order read's own rule
import { said, inWords, DomainError, ForbiddenError, InvalidStateError, NotFoundError, ValidationError, type Issue, saidAlways } from '@nexus/factory-domain/core/errors'
import type { CheckResult, OverrideInput } from '@nexus/factory-domain/core/overrides' // owr-s2-ov1a
import { passChecks } from '../../../platform/overrides/overrides' // owr-s2-ov1a
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { type BusinessDate } from '@nexus/factory-domain/core/time'
import { asMoney, markMoney } from '@nexus/factory-domain/money/marked'
import { approvalView } from '@nexus/factory-domain/parties/address-approval'
import { withdrawProblem } from '@nexus/factory-domain/sales/portal-ordering/office'
import { reorderPlan, type PastLine } from '@nexus/factory-domain/sales/portal-ordering/reorder'
import { isGoodsLine } from '@nexus/factory-domain/sales/quotes/quotes'
import {
  draftTotals,
  headerProblems,
  heldWords,
  lineAmount,
  lineProblems,
  lineShapeProblems,
  ORDERING_LIMITS,
  piecesOfSizes,
  priceShown,
  REQUEST_NOTICE,
  REQUEST_STATUS_WORDS,
  type LineInput,
  type Problem,
  type RequestSource,
  type RequestStatus,
  type SizeAsk,
} from '@nexus/factory-domain/sales/portal-ordering/rules'
import type { CommandTools, CommandTx } from '../../../core/command'
import { allocateNumber } from '../../../platform/numbering/allocate'
import { portalOf } from '../../../platform/auth/portal/service'
import { appClock, commandOn } from '../../../platform/portal/tasks/clock'
import { portalReader } from '../portal-orders/access'
import { nameInstead } from '../../brand-privacy/facts' // the designer's wall
import { lineAddressFor } from '../../brand-privacy/mask' // N22 (session 6)
import { withoutPerson } from '@nexus/factory-domain/brand-privacy/rules' // the designer's wall
import { answerWithoutContacts } from '@nexus/factory-domain/threads/designer/no-contacts'
import { draftPrivacy } from '../../brand-privacy/portal' // N22
import { factsOf, factsOfLine, namedByCustomer, readCatalogue, type CustomerCatalogue } from './catalogue'
import { choiceLeatherOf, requestLineLeathersOf } from './choice-leather' // owr-b-78: the line's leather from its material choice; owr-b-83 (F16, S7): its name
// owr-s4-1 (S4's price swap, S2's yes 2026-11-30): a line's price is the ONE price function's (its leather, the pieces of its key).
import { requestLinePricesOf, requestLineUnitPricesOf, type LinePrice } from '../../pricing/portal'
// od-s s.2 (order start, 13-backend § 2): every draft command takes ONE writer (the portal's session, or an office person over the
// draft's company and customer); the party reads name the writer's party (W1); who saved it (W2); who stamps the price (W4).
import { portalWriter, type DraftWriter, draftDay } from './writer'
import { FILES_UPLOAD } from '@nexus/factory-domain/auth/permissions/catalogue'
import { ORDERS_MANAGE } from '@nexus/factory-domain/sales/orders/permissions'
import { SALES_MEASUREMENTS_VIEW } from '@nexus/factory-domain/sales/measure-link/permissions'
import { officeDraftStaleWords, OFFICE_DRAFT_WORDS } from '@nexus/factory-domain/sales/portal-ordering/rules'
// od-s s.4 (order start; addendum R1–R3): Send holds only on an invalid value; Still open; a row's sizing and open choices.
import { holdsSend } from '@nexus/factory-domain/sales/portal-ordering/rules'
import { choiceProblems, choicesOf, type DraftChoice } from '@nexus/factory-domain/sales/portal-ordering/choices'
import { draftStillOpen, shipToInUseOf, writeChoices } from './people'
import { dayText, dayValue, DRAFT_FILE_COLUMNS, iso, lockRequest, priceOrNull, readDraftFiles, readLines, readRequest, removedDraftFilesWhere, REQUEST_COLUMNS, type DraftFileRow, type LineRow, type Reader, type RequestRow } from './store'
import { catalogueLines, isCatalogueLine, ownWordsOf, type CatalogueLineRow } from './store' // B-CP-005
import { gridFieldsOf } from './store' // s2-grid
import { dropEmptyRowsInCommand } from './empty-rows' // s2-grid
import { layoutView } from './grid-schemas' // s2-grid
// B-TH-304: the customer's own order numbers in the catalogue door (pick A).
import { customerNumberOf, type CustomerNumber } from '@nexus/factory-domain/sales/customer-numbers'
import { requestYourNumber } from './your-number' // owr-s2-22: a sent request's "Your order n" (the ONE rule)
// B-CP-070 (D11): who sends and who discards a draft.
import { can } from '@nexus/factory-domain/core/permissions'
import { PORTAL_APPROVALS_VIEW } from '@nexus/factory-domain/approvals-out/permissions' // owr-s1-r5-4: the design waits for you (approvals readers)
import { ORDERS_VIEW } from '@nexus/factory-domain/sales/orders/permissions' // owr-buildc-f5f6s (row 13): the office names a seen order only
import { PORTAL_ORDER_REQUESTS_MANAGE } from '@nexus/factory-domain/sales/portal-ordering/permissions'
// B-CP-072: the draft's files by part, and whether files may go up here now (the outside-upload gate, D14).
import { draftFilesByPart } from '@nexus/factory-domain/sales/portal-ordering/draft-files'
import { PORTAL_UPLOAD } from '@nexus/factory-domain/auth/partners/permissions'
import { portalUploadWords } from '@nexus/factory-domain/threads/partner/uploads'
import { outsideUploadsWords, outsideUploadsWordsIn } from '../../../platform/files/multipart/outside'
// B-CP-075: every kind of line, the people of a by-person line, the parts sent later, who saved it last, a 409 that names them.
import { answeredBefore, StaleVersionError } from '../../../core/command'
import { isBlankPerson, PEOPLE_LIMITS, PEOPLE_WORDS, personRow, personShapeProblems, type PersonInput } from '@nexus/factory-domain/sales/portal-ordering/people'
import { customLineProblems, draftStaleWords, MTM_CLOSED_WORDS, type CustomLineInput, type CustomLineKind } from '@nexus/factory-domain/sales/portal-ordering/rules'
import { markEdited, PERSON_COLUMNS, readPeople, type PersonRow } from './store'
import { missingOf } from './missing'
import { checkCustomLine, colleagueNameOf, customLineData, customLineFactsOf, customLineView, insertCustomLine, isCustomLine, isDraftSheet, madeToMeasureOf, piecesOfLine, problemView, readsPeople, sheetLinesOf, sheetNamesOf, sheetsOnTheOrder, type MadeToMeasure } from './people'
// B-CP-076 (customer page plan 11 §1.3 D3): "Your price" — the customer's own net unit price per line, the price grain.
import { ownPriceView, type OwnPriced } from './people'
import { priceNowOf } from './price-now' // s2-lines-tabs (PR 4)
// owb- po1.2 (order workflow, "Take it back"): the base's audit action (order-log faces) and the customer's words.
import { SENT_LINE_ADDED_ACTION, TAKE_BACK_ACTION } from '@nexus/factory-domain/sales/order-log/faces' // owb-of-wf3: + the office's line on a SENT order
import { SENT_HEADER_CHANGED_ACTION, SENT_LINE_CHANGED_ACTION, SENT_LINE_PUT_BACK_ACTION, SENT_LINE_REMOVED_ACTION, SENT_PEOPLE_CHANGED_ACTION /* s2-sent-lines: + put back, people */ } from '@nexus/factory-domain/sales/order-log/faces' // owb-of-wf5
import { takeBackCodeOf, takeBackProblem, TAKE_BACK_WORDS, type TakeBackRefusal } from '@nexus/factory-domain/sales/portal-ordering/take-back'
// owb- po1.3 (order workflow): copy a line, take it out (soft), put it back; a line's material (settle 4: its choices or colourway).
import { LINE_MOVE_WORDS, materialOf, removedLineWords } from '@nexus/factory-domain/sales/portal-ordering/line-moves'
import { nextLineSeq, readAllLines, readRemovedLines } from './store'
import { choicesData } from './people'
// owb- po1.4 (order workflow): the customer's own columns on the draft (the ONE reader).
import { NO_OWN_COLUMNS, ownColumnsOf } from '../own-columns/read'
import { requestFileActsOf, requestRemovedFilesOf } from '../file-acts/acts' // s3-files (N11, N31)
import { contentWalledFor } from '../../../platform/files/content-wall' // s3-files
import { hiddenFilesOf } from './shown-files' // s2-request-files
import { messageOf, pictureSetOf } from '../orders/message' // s3-page (N9, N32)
import { openAboutBefore } from '../../../platform/approvals-out/picture-before'
import { orderWaitsOf, waitsView, writerWaitsReader } from '../orders/waits' // s3-page (N14)
import { companyDay } from '../../../core/zones'
import { sizeShown } from '@nexus/factory-domain/product/sizes/shown'

/**
 * The customer's order requests in the portal (B-W2b-190; SAL-074 "portal orders arrive as requests", the draft of
 * SAL-071/072/073; design portal.customer.neworder). Partner sessions inside their party (row-level security) and the
 * portal's company. B-CP-070 (customer page plan D11): a draft is kept with portal.orderDrafts.edit — the Buyer and the
 * Designer (the Admin follows) start it, fill it and discard one THEY started; sending and withdrawing stay
 * portal.orderRequests.manage (the Buyer, the Admin: one who may order also discards any draft). A role without the price
 * grain (the Designer) is shown and sends no price: the grain filter drops every marked field. `may` says what the reader may
 * do with the request now (held, never hidden: the page names who can).
 *
 *   GET    /portal/order-requests                    the party's requests (drafts first, then the newest)
 *   POST   /portal/order-requests                    a new DRAFT (how it starts: PICKER, REORDER, UPLOAD; the header)
 *   GET    /portal/order-requests/:id                the request: header, lines with their sizes, prices shown and now,
 *                                                    a reorder line's differences from the order it came from, the
 *                                                    problems that hold the send, totals, the delivery addresses
 *   PATCH  /portal/order-requests/:id                the header of a DRAFT (autosave: their PO, ship-to, date, note)
 *   POST   /portal/order-requests/:id/lines          styles picked (one line per style and colour, its size run)
 *   PUT    /portal/order-requests/:id/lines/:lineId  a line's sizes, note or colour
 *   DELETE /portal/order-requests/:id/lines/:lineId  a line taken out (owb- po1.3: soft — it keeps its sizes, choices, people,
 *                                                    files and own values; it counts nowhere until it is put back)
 *   POST   /portal/order-requests/:id/lines/:lineId/copy      owb- po1.3: a line copied whole at the end
 *   POST   /portal/order-requests/:id/lines/:lineId/put-back  owb- po1.3: a line taken out comes back as it was
 *   POST   /portal/order-requests/:id/prices         take today's prices on every line (after "Prices changed")
 *   DELETE /portal/order-requests/:id                discard the draft (it has no number)
 *   POST   /portal/order-requests/:id/send           the request goes to the office: numbered from the company's
 *                                                    PORTAL_REQUEST series in the tenant's office scope as the person
 *                                                    (the partner role has no numbering grant), SENT, Home › Approvals
 *   POST   /portal/order-requests/:id/withdraw       a SENT request back, before the office decided
 *   POST   /portal/order-requests/:id/take-back      owb- po1.2: a SENT request back to its DRAFT, before the office decided and
 *                                                    before it started work on it (no style draft made for it); its number
 *                                                    stays, and the next Send sends it under the same number
 *
 * Every line is checked against the customer's catalogue today before it is written (./catalogue: the tenant's scope as
 * the person); a draft's line that the catalogue no longer holds as it was is named as a problem when the draft is read,
 * and the send is held until none is left. The price a line shows is the customer's list price the day it was added
 * (price grain only); a change since is a problem the customer accepts with /prices before sending: what is sent is what
 * was shown, and the office prices again when it makes the order.
 *
 * B-CP-076 (customer page plan 11 §1.3 D3): every line also keeps "Your price" (`brandUnitPrice`), the customer's own net unit
 * price, written with the line (add, change; a described or made-to-measure line too) by a person with the price grain — the
 * Buyer, the Admin; a Designer sends none (the grain filter refuses the field, 403) and reads none — frozen at Send with the line.
 * Accepted as an order, the office's accept carries it onto the order by its line map (OrderBrandPrice, source PORTAL).
 *
 * od-s s.2 (order start, Owner yes 1a): the office fills the SAME draft through the SAME commands (./writer.ts: the office writer
 * over the draft's company and customer, orders.manage). The office starts a customer's draft, changes its header, lines, people
 * and files, and discards a draft (owr-s2-ov1a: one the customer started with a reason, BLOCKS A4); it never types the customer's own price (`brandUnitPrice`: 400,
 * the office routes refuse it). The portal says "the factory" for every office save, never a worker's name (W2).
 */

const LIST_MAX = 200
/** od-s s.3 (addendum R2): a draft's subject, as a mail's (the database holds 1 to 200 trimmed). */
export const SUBJECT_MAX = 200

const blankToNull = (value: string | null | undefined): string | null => (value === undefined || value === null || value.trim() === '' ? null : value.trim())

// ---- reads -----------------------------------------------------------------------------------------------------------

/**
 * The draft's request of the writer: of its company, read in its scope (portal: the party's rows by row-level security; od-s s.2
 * office: the tenant's, so the customer is checked here — another customer's draft is not found, as a wrong id), or 404.
 */
export async function ownRequest(writer: DraftWriter, requestId: string): Promise<RequestRow> {
  const row = await ownRequestAsKept(writer, requestId)
  if (writer.door === 'portal' && row.discardAt !== null) throw new NotFoundError('Order request not found.', 'La richiesta d’ordine non si trova.') // deleted by its people: gone for them
  return row
}

/** `ownRequest`, a draft its person deleted a moment ago too (./discard-held.ts brings it back). */
export async function ownRequestAsKept(writer: DraftWriter, requestId: string): Promise<RequestRow> {
  const row = await writer.scoped((client) => readRequest(client, requestId))
  if (!row || row.companyId !== writer.companyId || row.partyId !== writer.partyId) throw new NotFoundError('Order request not found.', 'La richiesta d’ordine non si trova.')
  return row
}

// ---- od-s s.2 (W2): who saved the draft, said from the reader's side ------------------------------------------------------------
/**
 * "Saved 10:52 by …": YOU (the reader), COLLEAGUE (a person of the draft's customer), FACTORY (an office person). The portal never
 * names a factory worker (FACTORY: name always null); the office names every person (a customer's person: the page adds the
 * customer). null id (a draft saved before the column): COLLEAGUE with no name.
 */
export interface SavedBy {
  readonly who: 'YOU' | 'COLLEAGUE' | 'FACTORY'
  readonly name: string | null
}

/** Who saved (or started) a draft of `partyId`, for each of these people, read once (see SavedBy). */
export async function savedByAll(writer: DraftWriter, partyId: string, userIds: readonly (string | null)[]): Promise<(userId: string | null) => SavedBy> {
  const ids = [...new Set(userIds.filter((id): id is string => id !== null && isUuid(id)))]
  const users = ids.length === 0 ? new Map<string, { displayName: string; audience: string; partyId: string | null }>() : await writer.inTenant(async (db) => new Map((await db.user.findMany({ where: { id: { in: ids } }, select: { id: true, displayName: true, audience: true, partyId: true } })).map((user) => [user.id, user])))
  return (userId) => {
    if (userId === null || !isUuid(userId)) return { who: 'COLLEAGUE', name: null }
    const user = users.get(userId)
    const customer = user !== undefined && user.audience === 'PARTNER' && user.partyId === partyId
    if (writer.door === 'portal') {
      if (!customer) return { who: 'FACTORY', name: null }
      return { who: userId === writer.userId ? 'YOU' : 'COLLEAGUE', name: user.displayName }
    }
    if (userId === writer.userId) return { who: 'YOU', name: user?.displayName ?? null }
    return { who: customer ? 'COLLEAGUE' : 'FACTORY', name: user?.displayName ?? null }
  }
}

export async function savedByOf(writer: DraftWriter, partyId: string, userId: string | null): Promise<SavedBy> {
  return (await savedByAll(writer, partyId, [userId]))(userId)
}

/**
 * od-s s.3 (L5): whether the factory made a style draft for the request (`styleIds` not empty) — read in the tenant's scope as the
 * person (the partner role has no grant on the column), answered as a yes/no only: no style id reaches the portal.
 */
export async function designStartedOf(writer: DraftWriter, requestId: string): Promise<boolean> {
  const row = await writer.inTenant((db) => db.portalOrderRequest.findFirst({ where: { id: requestId, partyId: writer.partyId }, select: { styleIds: true } }))
  return (row?.styleIds.length ?? 0) > 0
}

/**
 * owr-s4-23 (S2's yes, 2026-12-01) — the od-s s.2 rule (Owner yes 1a: the office discards only a draft an office person started) for many
 * drafts at once: the ids among `createdIds` that are office people, in ONE read (`user.findMany`, id in the ids AND audience OFFICE). A
 * null or non-uuid id (a draft saved before the column, a system writer) is skipped: never an office person. The Prices read's office
 * door asks it for the drafts it shows (pricing/prices.ts `mayDiscard`); `startedByOffice` below asks it for one draft — ONE rule.
 */
export async function officeStartedIds(db: Pick<FactoryClient, 'user'>, createdIds: readonly (string | null)[]): Promise<Set<string>> {
  const ids = [...new Set(createdIds.filter((id): id is string => id !== null && isUuid(id)))]
  if (ids.length === 0) return new Set()
  return new Set((await db.user.findMany({ where: { id: { in: ids }, audience: 'OFFICE' }, select: { id: true } })).map((user) => user.id))
}

/** Whether an office person started the draft (od-s s.2, Owner yes 1a: the office discards only such a draft) — `officeStartedIds` for one. */
async function startedByOffice(writer: DraftWriter, createdById: string | null): Promise<boolean> {
  if (createdById === null) return false
  return (await writer.inTenant((db) => officeStartedIds(db, [createdById]))).has(createdById)
}
// ---- end od-s s.2

export interface SourceFacts {
  readonly orderLineId: string
  readonly orderId: string
  readonly orderNumber: string
  /** B-TH-304: the customer's own number of the order ("Your order 12"; pick A). */
  readonly yourNumber: CustomerNumber | null
  readonly customerRef: string | null
  readonly orderDate: string
  readonly line: PastLine
}

/** The order lines reorder lines came from (the partner's own: price grain, never cost), with their revision number. */
/**
 * owr-s2-9 (the portal series wall; owr-s2-2 finding): a past order's `number` as the portal may read it — the customer's own number
 * words ("Your order 12"; English: the web draws `yourNumber` in the reader's language), else its PO, else '' — never the office's series.
 * owr-s2-9b: moved here from ./reorder.ts (which re-exports it) so the request record reads the same rule.
 */
export const ownNumberWords = (customerSeq: number | null, customerRef: string | null): string => customerNumberOf('ORDER', customerSeq)?.words.en ?? customerRef ?? ''

/**
 * owr-s2-9c (the portal series wall; owr-s2-9b finding): a request's own number as the reader's door reads it — the office its RQ- series,
 * the portal NONE (a request has no customer number of its own: D7 "Your order" until Confirm, then the order's own words).
 */
export const requestNumberFor = (door: DraftWriter['door'], row: { readonly number: string | null }): string | null => (door === 'portal' ? null : row.number)


/** owr-s2-9b (the portal series wall): an order's number as the reader's door reads it — the portal the customer's own words, the office its series. */
const orderNumberFor = (door: DraftWriter['door'], order: { readonly number: string; readonly customerSeq: number | null; readonly customerRef: string | null }): string =>
  door === 'portal' ? ownNumberWords(order.customerSeq, order.customerRef) : order.number

const priceThen = (line: { readonly unitPrice: { toString(): string }; readonly priceToFollow: boolean }): string | null => (line.priceToFollow ? null : line.unitPrice.toString())

async function sourcesOf(writer: DraftWriter, lines: readonly LineRow[]): Promise<Map<string, SourceFacts>> {
  const ids = [...new Set(lines.flatMap((line) => (line.sourceOrderLineId ? [line.sourceOrderLineId] : [])))]
  if (ids.length === 0) return new Map()
  // od-s s.2 (W1): the draft's party's own order lines only (the office scope reads every customer's).
  const rows = await writer.scoped((client) =>
    client.salesOrderLine.findMany({
      where: { id: { in: ids }, order: { partyId: writer.partyId } },
      select: { id: true, kind: true, unitPrice: true, priceToFollow: true, styleRevisionId: true, order: { select: { id: true, number: true, customerRef: true, orderDate: true, customerSeq: true /* B-TH-304 */ } }, sizes: { select: { size: true, quantity: true } } },
    }),
  )
  // At the customer's door the price of then is the one they know (sales/order-price/counted).
  const counted = writer.door === 'portal' ? await writer.inTenant((db) => countedPrices(db, [...new Set(rows.map((row) => row.order.id))])) : new Map<string, CountedOrder>()
  const revisionIds = [...new Set(rows.flatMap((row) => (row.styleRevisionId ? [row.styleRevisionId] : [])))]
  const revisions = revisionIds.length === 0 ? new Map<string, number>() : await writer.inTenant(async (db) => new Map((await db.styleRevision.findMany({ where: { id: { in: revisionIds } }, select: { id: true, revision: true } })).map((row) => [row.id, row.revision])))
  // W2b-5 (B-W2b-280): a fee line is never a reorder's source.
  return new Map(
    rows.filter(isGoodsLine).map((row) => [
      row.id,
      {
        orderLineId: row.id,
        orderId: row.order.id,
        orderNumber: orderNumberFor(writer.door, row.order), // owr-s2-9b: never the SO- series to the portal
        yourNumber: customerNumberOf('ORDER', row.order.customerSeq), // B-TH-304
        customerRef: row.order.customerRef,
        orderDate: dayText(row.order.orderDate)!,
        line: {
          kind: row.kind,
          unitPrice: priceThen(counted.get(row.order.id)?.lines.get(row.id) ?? row),
          revision: row.styleRevisionId ? (revisions.get(row.styleRevisionId) ?? null) : null,
          sizes: row.sizes.filter((size) => size.size !== null && size.quantity > 0).map((size) => ({ size: size.size!, quantity: size.quantity })),
        },
      },
    ]),
  )
}

/**
 * The party's delivery addresses: every SHIP_TO one, active first. od-s s.2 (W1, 13-backend § 2): the writer's party by name — the
 * partner scope keeps to it by itself, the office scope would read EVERY customer's addresses onto the draft's page.
 */
export async function shipToAddresses(writer: DraftWriter) {
  const rows = await writer.scoped((client) =>
    client.partyAddress.findMany({
      where: { partyId: writer.partyId, kinds: { has: 'SHIP_TO' } },
      select: { id: true, name: true, line1: true, line2: true, postalCode: true, city: true, province: true, country: true, contactName: true, phone: true, deliveryNotes: true, isDefaultShipTo: true, status: true, approvalStatus: true, refuseReason: true, version: true },
      orderBy: [{ status: 'asc' }, { isDefaultShipTo: 'desc' }, { createdAt: 'asc' }, { id: 'asc' }],
    }),
  )
  return rows
}

const sizesOf = (line: LineRow): SizeAsk[] => line.sizes.map((row) => ({ size: row.size, quantity: row.quantity }))

/** What only the office reads of a line's price: the names of the price lists the prices stand in. */
interface OfficePrices {
  readonly lists: ReadonlyMap<string, string>
}
const listNameOf = (office: OfficePrices, source: string | null, price: LinePrice | null | undefined): string | null => (source === 'LIST' && price?.listId ? (office.lists.get(price.listId) ?? null) : null)
async function officePricesOf(writer: DraftWriter, prices: Iterable<LinePrice | null>): Promise<OfficePrices | undefined> {
  if (writer.door !== 'office') return undefined
  const ids = [...new Set([...prices].flatMap((price) => (price?.listId ? [price.listId] : [])))]
  const rows = ids.length > 0 ? await writer.inTenant((db) => db.priceList.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })) : []
  return { lists: new Map(rows.map((row) => [row.id, row.name])) }
}

/** One line as the customer sees it. */
// B-CP-005: a catalogue line (its style, colourway, sizes offered and list price); the other kinds are B-CP-075's.
// owr-s4-1: `price` = the line's price from the one price function (its leather, the pieces of its key over the request).
// s2-lines-tabs (PR 4): + where that price comes from (./price-now).
function lineView(line: CatalogueLineRow, catalogue: CustomerCatalogue, source: SourceFacts | null, seesPrices: boolean, price?: LinePrice | null, office?: OfficePrices) {
  const facts = factsOfLine(catalogue, line.styleId, line.colourwayId, price === undefined ? undefined : (price?.unitPrice ?? null))
  // The office reads the price that its Confirm takes, also of a product this customer is not offered yet; the customer's own page only what it is offered.
  const now = priceNowOf(price, office ? (price?.unitPrice ?? null) : (facts?.priceNow ?? null))
  const style = catalogue.styles.get(line.styleId)
  const code = catalogue.codes.get(line.styleId)
  const colourway = catalogue.colourways.get(line.colourwayId)
  const sizes = sizesOf(line)
  const shown = priceOrNull(line.unitPriceShown)
  const pieces = piecesOfSizes(sizes)
  const range = style?.range ?? []
  const ordered = [...sizes].sort((a, b) => (range.indexOf(a.size) === -1 ? 999 : range.indexOf(a.size)) - (range.indexOf(b.size) === -1 ? 999 : range.indexOf(b.size)))
  return {
    ...gridFieldsOf(line), // s2-grid: the row key and the line's own delivery address
    id: line.id,
    seq: line.seq,
    version: line.version,
    kind: 'CATALOGUE' as const, // B-CP-075
    style: { id: line.styleId, code: code?.code ?? '', name: code?.name ?? '' },
    colourway: { id: line.colourwayId, code: colourway?.code ?? '', name: colourway?.name ?? '' },
    sizes: ordered.map((row) => ({ size: row.size, quantity: row.quantity, offered: facts?.offered.includes(row.size) ?? false })),
    /** The sizes the colourway offers today (the grid's columns), in range order. */
    offered: [...(facts?.offered ?? [])],
    /** The style's other colours the customer may choose (a discontinued colour). */
    colours: style ? style.colourways.filter((entry) => entry.available).map((entry) => ({ id: entry.id, code: entry.code, name: entry.name })) : [],
    pieces,
    unitPriceShown: asMoney('price', shown === null ? null : priceShown(shown)),
    priceNow: asMoney('price', now.priceNow),
    priceSource: asMoney('price', now.priceSource), // s2-lines-tabs (PR 4)
    ...(office ? { priceList: asMoney('price', listNameOf(office, now.priceSource, price)) } : {}),
    amount: asMoney('price', lineAmount(shown, pieces)),
    note: line.note,
    source: source ? { orderLineId: source.orderLineId, orderId: source.orderId, orderNumber: source.orderNumber, yourNumber: source.yourNumber /* B-TH-304 */, customerRef: source.customerRef, orderDate: source.orderDate } : null,
    /** A reorder line's differences from the order it came from (named again whenever the draft is read). */
    notices: source ? [...reorderPlan(source.line, facts, seesPrices).notices] : [],
    problems: lineProblems({ id: line.id, sizes, unitPriceShown: shown }, facts, seesPrices).map(problemView),
    brandUnitPrice: ownPriceView(line), // B-CP-076
    sizing: line.sizing, // od-s s.4: null = not decided yet
    choices: choicesOf(line.choices), // od-s s.4: null = none
    // owb- po1.3 (settle 4): the line's material in words — its "Material" choice's pick, else the colourway's name.
    material: materialOf({ choices: choicesOf(line.choices), colourwayName: colourway?.name ?? null }),
  }
}

// B-CP-075: problemView (./people.ts) also names the part of the checklist and the person a problem is on.
const NO_MTM: MadeToMeasure = { open: false, garmentTypes: [] }

/**
 * The request as the customer reads it (any status). od-s s.2: the SAME answer for the office's draft page (the office writer):
 * grain-filtered alike; a measurement sheet named only with sales.measurements.view; who saved it from the reader's side.
 */
export async function requestView(writer: DraftWriter, row: RequestRow) {
  const day = await draftDay(writer)
  const { sees, seesPrices } = await draftPrivacy(writer, { requestId: row.id, salesOrderId: row.salesOrderId }) // N22 (session 6): a designer's view
  const lines = await writer.scoped((client) => readLines(client, [row.id]))
  // B-CP-005: the catalogue lines are read with the catalogue; a described or made-to-measure line is shown by its kind
  // (B-CP-075: `customLines`), not as a style it does not have (it still counts in the header and the totals).
  const listed = catalogueLines(lines)
  const draft = row.status === 'DRAFT'
  // owr-s1-f4s (G2, S2's "Add a line" on a Sent order): where a line may still be added — a draft, or a SENT request on the office's door
  // (the office adds there; the customer changes nothing of a sent one): its read carries the garment types and the leathers to pick.
  const officeAdds = draft || (row.status === 'SENT' && writer.door === 'office')
  // ---- B-CP-075: the lines of the customer's own kinds and their people; made to measure for it, who saved it last (the tenant's
  // scope: the catalogue, the measurement templates, the portal settings and the colleague's name are the office's rows).
  const custom = lines.filter(isCustomLine)
  const people = await writer.scoped((client) => readPeople(client, [row.id]))
  const styleIds = [...listed.map((line) => line.styleId), ...custom.flatMap((line) => (line.styleId ? [line.styleId] : []))]
  const { catalogue, mtm, editedBy } = await writer.inTenant(async (db) => ({
    catalogue: await readCatalogue(db, { companyId: row.companyId, partyId: row.partyId, day, styleIds, locale: writer.door === 'portal' ? writer.locale : null }),
    mtm: officeAdds || custom.length > 0 ? await madeToMeasureOf(db, row.companyId, row.partyId) : NO_MTM,
    editedBy: await colleagueNameOf(db, row.partyId, row.lastEditedById),
  }))
  // ---- end B-CP-075
  // od-s s.2 (W2): who saved it, from the reader's side (the portal never names a factory worker; the office names every person).
  const saver = await savedByOf(writer, row.partyId, row.lastEditedById)
  const instead = writer.door === 'office' && saver.who === 'COLLEAGUE' && saver.name !== null ? await writer.inTenant((db) => nameInstead(db, writer.actor, row, row.id)) : null // the designer's wall
  const savedBy = instead === null ? saver : { ...saver, name: instead }
  const sources = await sourcesOf(writer, lines)
  const addresses = await shipToAddresses(writer)
  // owr-s4-1: each line's price from the one price function — drafts and SENT requests read it live (R16 a).
  const linePrices = await writer.inTenant((db) => requestLineUnitPricesOf(db, row, day, catalogue.chain.levels, listed))
  // owr-b-83 (F16, S7): each line's LEATHER by name, read as Confirm reads it (its written leather, else its material choice for its own
  // style: ./choice-leather requestLineLeathersOf) — in the tenant's scope (the partner role cannot read option values), for this request's
  // own lines only (read above). `material` stays as it was (settle 4: the choice, else the colourway). s2-lines-tabs (PR 4): + its value's id,
  // which the customer's agreed prices name it by already ("Ask for a price": pricing/portal-agreed.ts `ref`).
  const leathers = await writer.inTenant((db) => requestLineLeathersOf(db, lines, writer.door === 'portal' ? writer.locale : null))
  const leatherOf = (lineId: string): { name: string; valueId: string } | null => {
    const leather = leathers.get(lineId)
    return leather ? { name: leather.name, valueId: leather.valueId } : null
  }
  const officePrices = await officePricesOf(writer, linePrices.values())
  const views = listed.map((line) => ({ ...lineView(line, catalogue, line.sourceOrderLineId ? (sources.get(line.sourceOrderLineId) ?? null) : null, writer.seesPrices, linePrices.get(line.id), officePrices), leather: leatherOf(line.id) }))
  const linePictures = await linePicturesOf(writer, row.partyId, [...listed, ...custom]) // owb-po-lms2
  // owr-s2-1 P11 c (D3 a): each line's front + back pair in its colour, by the same walls (both doors read the same).
  const linePairs = await linePairsFor((work) => writer.inTenant(work), linePictureCaller(writer.request)(writer.tenantId), row.partyId, [...listed, ...custom])
  // end B-CP-005
  // B-CP-072: its files (the party's own, partner scope) by part; on live, files wait for the virus scanner (the e-mail way).
  const stored = await writer.scoped((client) => readDraftFiles(client, [row.id], lines.map((line) => line.id)))
  const closed = await uploadsClosed(writer, row)
  // B-CP-075: a by-person line's people (a sheet named: the customer's own file); a sheet on a line stands for its roster.
  // od-s s.2: the office names a measurement sheet only with sales.measurements.view (else locked, nameless: body data).
  const sheetsLocked = writer.door === 'office' && !can(writer.actor, SALES_MEASUREMENTS_VIEW, { companyId: row.companyId, partyId: row.partyId })
  // Who the people of a row are: the customer itself; in the office who may read them (readsPeople).
  const namesShown = writer.door === 'portal' || readsPeople(writer.actor, { companyId: row.companyId, partyId: row.partyId })
  const sheetLines = sheetLinesOf(stored)
  // s2-lines-tabs: + the sheets that went to the order with their row at Confirm.
  const sheets = [...stored, ...(await writer.scoped((client) => sheetsOnTheOrder(client, row, people, stored)))]
  // s2-request-files: the files this reader is told nothing of (a priced one without the price right; at the portal, another's content).
  const hidden = await hiddenFilesOf(writer, row.partyId, sheets)
  const shown = stored.filter((file) => !hidden.has(file.id))
  const files = draftFilesByPart(shown, row.id)
  const sheetOf = sheetNamesOf(sheets, hidden, sheetsLocked)
  // owb- po1.3 (settle 4): + each custom line's material (its "Material" choice, else the colourway it names).
  // owr-s2-9b (S4's yes to walk 106 a, shared-asks 07:13): a custom line that names a product (and its colour) reads `priceNow` through the
  // ONE price function (agreedOrListPrice: its leather, the pieces of its key over the request), as a catalogue line does; a garment type
  // with no product stays without (plan.md: an agreed price is a product + material's).
  const priced = custom.flatMap((line) => (line.styleId && line.colourwayId ? [{ id: line.id, styleId: line.styleId, colourwayId: line.colourwayId, materialValueId: line.materialValueId, sizes: [{ quantity: piecesOfLine(line, people) }], handUnitPrice: line.handUnitPrice }] : []))
  const customPrices = priced.length > 0 ? await writer.inTenant((db) => requestLineUnitPricesOf(db, row, day, catalogue.chain.levels, priced)) : new Map<string, LinePrice | null>()
  const officeCustom = await officePricesOf(writer, customPrices.values())
  // s2-lines-tabs (PR 4): our price typed by hand comes first here too (the Prices page, Confirm) — also on a line with no product yet.
  const customPriceNow = (line: (typeof custom)[number]) => {
    if (line.handUnitPrice !== null) return priceNowOf({ unitPrice: line.handUnitPrice.toString(), source: 'HAND' }, null)
    if (!line.styleId || !line.colourwayId || !customPrices.has(line.id)) return priceNowOf(null, null)
    const price = customPrices.get(line.id) ?? null
    return priceNowOf(price, officeCustom ? (price?.unitPrice ?? null) : (factsOfLine(catalogue, line.styleId, line.colourwayId, price?.unitPrice ?? null)?.priceNow ?? null))
  }
  const customViews = custom.map((line) => {
    const now = customPriceNow(line)
    return { ...customLineView(line, people, sheetLines, catalogue, mtm, sheetOf, namesShown), material: materialOf({ choices: choicesOf(line.choices), colourwayName: line.colourwayId ? (catalogue.colourways.get(line.colourwayId)?.name ?? null) : null }), leather: leatherOf(line.id) /* owr-b-83 (F16, S7) */, priceNow: asMoney('price', now.priceNow), priceSource: asMoney('price', now.priceSource), ...(officeCustom ? { priceList: asMoney('price', listNameOf(officeCustom, now.priceSource, customPrices.get(line.id))) } : {}) }
  })
  // s3-files (N11, N31; contract § 4, the request twin): + who sent each file and what the reader may change on it.
  const fileActs = await writer.inTenant((db) => requestFileActsOf(db, writer, row, shown))
  const fileView = (file: Parameters<typeof draftFileView>[0]) => ({ ...draftFileView(file, sheetsLocked && file.category === 'MEASUREMENTS'), ...(fileActs.get(file.id) ?? {}) })
  const removedFiles = await removedFilesOf(writer, row, lines.map((line) => line.id)) // s3-files (N11)
  // owb- po1.3: a draft's lines taken out, to put back. s2-sent-lines: and in the office's read of a SENT request those taken out since it
  // was sent (removedLinesOf); the customer's read of a sent request, and any decided one, lists none.
  const removedLines = officeAdds ? await removedLinesOf(writer, row) : []
  // owr-s2-9 (web C's ask, walk 106): the leathers the customer may pick on a draft (names only; ./materials.ts); none once sent.
  // owr-s1-f4s (G2): + the office's read of a SENT request (officeAdds, above); the customer's read of a sent request carries none.
  const materials = officeAdds
    ? await writer.inTenant(async (db) => materialsOf(db, row.partyId, writer.locale, writer.door === 'portal' ? await namedByCustomer(db, { companyId: row.companyId, partyId: row.partyId, day }) : undefined))
    : []
  // owr-s2-2 P4: the customer's own past order this draft remakes (its copied lines; portal-orders/remakes.ts), this party's only.
  const remade = (await writer.inTenant((db) => remakesOf(db, row.partyId, { orderIds: [], requestIds: [row.id] }))).get(row.id) ?? null
  // owr-buildc-f5f6s (OFFICE-ORDERS row 13; P rec.js:110 "Remake of SEED-SO-0013"): the office's read adds the past order's OFFICE number —
  // this customer's order only (remakesOf reads this party's rows), and only for an office reader with orders.view over it. The portal's
  // read never carries it (the customer's own number words are its name there).
  const pastNumber = remade && writer.door === 'office' ? await writer.inTenant((db) => db.salesOrder.findFirst({ where: { id: remade.id, partyId: row.partyId }, select: { number: true, companyId: true, partyId: true } })) : null
  const remakeOf = remade && pastNumber && can(writer.actor, ORDERS_VIEW, { companyId: pastNumber.companyId, partyId: pastNumber.partyId }) ? { ...remade, number: pastNumber.number } : remade
  // owr-s1-p2 (FINISH PORTAL H9; P rec.js:121 + waitingOf 'help'): the customer's Factory designer follows it (the sheet's ONE rule).
  const forHelp = { id: row.id, partyId: row.partyId, orderId: null, requestIds: [row.id] }
  const designerHelps = (await writer.inTenant((db) => designerHelpsOf(db, [forHelp]))).has(row.id)
  const designerAsked = !designerHelps && (await writer.inTenant((db) => graphicsHelpWaiting(db, [forHelp]))).has(row.id) // the customer asked: the office has it
  // owr-s1-r5-4 (no-stops row 5; P rec.js:90 + :510 `pact` "Look at the design"): the design of this Draft / Sent order that waits for the
  // customer — its oldest OPEN artwork (r5-1), this party's own, for the design window (the confirmed order's `designApproval`, portal-orders
  // orders.ts). The portal's read only, and only for a person who reads approvals (portal.approvals.view); the office reads its own list.
  const readsApprovals = writer.door === 'portal' && can(writer.actor, PORTAL_APPROVALS_VIEW, { companyId: row.companyId, partyId: row.partyId })
  const waitingDesign = readsApprovals
    ? await writer.inTenant(async (db) => {
        const asked = await db.approvalRequest.findMany({ where: { partyId: row.partyId, status: 'OPEN', answerHolds: { none: { state: 'WAITING' } }, kind: 'ARTWORK', recordType: 'PortalOrderRequest', recordId: row.id }, select: { id: true, kind: true, status: true, createdAt: true, recordType: true, recordId: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })
        const changed = await openAboutBefore(db, asked)
        return asked.find((ask) => !changed.has(ask.id)) ?? null
      })
    : null
  // owr-s1-p4 (S2's handover; owr-portal-fb): the customer's production share level (Status · Progress · Gates · Quality), as on its order.
  const productionLevel = await writer.inTenant((db) => shareLevelOf(db, row.partyId))
  // owb- po1.4: the customer's own columns on it and their values on its live lines (the writer's scope: its party's rows).
  const ownColumns = (await writer.scoped((client) => ownColumnsOf(client, { requestIds: [row.id] }))).get(row.id) ?? NO_OWN_COLUMNS
  // owb- po1.5: its chosen picture (the base added the columns, not the read): the file, when, and its type when the reader opens it.
  const picture = await pictureOf(writer.scoped, row.pictureFileId, row.pictureSetAt)
  const shipTo = row.shipToAddressId ? addresses.find((address) => address.id === row.shipToAddressId) : undefined
  const problems = draft
    ? [
        ...headerProblems({ requestedDate: dayText(row.requestedDate), shipToActive: row.shipToAddressId === null ? null : shipTo?.status === 'ACTIVE', lineCount: lines.length }, day).map(problemView),
        // B-CP-075: every line's, in the draft's order (catalogue and custom lines by seq).
        ...[...views, ...customViews].sort((a, b) => a.seq - b.seq).flatMap((line) => line.problems),
      ]
    : []
  const totals = draftTotals(lines.map((line) => ({ sizes: sizesOf(line), unitPriceShown: priceOrNull(line.unitPriceShown), pieces: piecesOfLine(line, people) /* B-CP-075 */ })), seesPrices)
  // What a product of our range lacks before this customer finds it: the office alone reads it, with the row's own warning.
  const missing = draft && writer.door === 'office' ? await missingOf(writer.request, writer.actor, row, lines, catalogue) : []
  const outcome = await outcomeOf(writer, row)
  const may = await mayOn(writer, row) // B-CP-070; od-s s.2: the office's own rule
  // owb- po1.2: the portal reads whether the factory works on the design once (a yes/no); a SENT request is taken back only before.
  const designStarted = writer.door === 'portal' ? await designStartedOf(writer, row.id) : false
  // s3-page (owner round 2026-12-17, Session 3 PR 2): who chose the picture (N9), what the customer wrote (N32), what waits, for whom (N14).
  const page = await writer.inTenant(async (db) => ({
    ...(await pictureSetOf(db, writer.door, { type: 'PortalOrderRequest', id: row.id, partyId: row.partyId })),
    message: await messageOf(db, writer, { requestId: row.id, partyId: row.partyId }),
    waits: waitsView((await orderWaitsOf(db, writerWaitsReader(writer), { orderIds: [], requestIds: [row.id] })).get(row.id)),
  }))
  // The designer's wall: what the customer typed, without a way to a person in it.
  const readBy = <T>(request: T): T => (sees.people === false ? answerWithoutContacts(request) : request)
  return {
    request: readBy({
      id: row.id,
      // owr-s2-9c (the portal series wall): the office's RQ- number in the office door only; the portal reads none (D7: "Your order"
      // until Confirm; the order it became is named by the customer's own number words in `salesOrder`).
      number: requestNumberFor(writer.door, row),
      yourNumber: requestYourNumber(row, outcome.orderSeq), // owr-s2-22: "Your order 7" once sent (none on a draft, D7)
      status: row.status as RequestStatus,
      words: REQUEST_STATUS_WORDS[row.status as RequestStatus],
      source: row.source as RequestSource,
      subject: row.subject, // od-s s.3 (addendum R2): the draft's title
      lineLayout: layoutView(row.lineLayout), // s2-grid: the lines grid's layout of this draft
      customerRef: row.customerRef,
      shipToAddressId: sees.address ? row.shipToAddressId : null, // N22
      requestedDate: dayText(row.requestedDate),
      note: row.note,
      currency: row.currency,
      createdAt: iso(row.createdAt)!,
      updatedAt: iso(row.updatedAt)!,
      sentAt: iso(row.sentAt),
      decidedAt: iso(row.decidedAt),
      refuseReason: row.refuseReason,
      withdrawnAt: iso(row.withdrawnAt),
      salesOrder: outcome.salesOrder,
      quote: outcome.quote,
      offer: outcome.offer,
      version: row.version,
      lines: views.map((line) => ({ ...lineAddressFor(line, sees) /* N22 */, picture: linePictures.get(line.id) ?? null, pictures: linePairs.get(line.id) ?? null })), // owb-po-lms2: + picture; owr-s2-1 P11 c: + pictures
      summary: { lines: totals.lines, pieces: totals.pieces, net: asMoney('price', totals.net) },
      problems,
      // od-s s.4 (addendum R1): only an invalid value holds the Send; a missing one is information (Still open, the Confirm asks it).
      held: heldWords(problems.filter((entry) => holdsSend(entry.code)).length),
      pricesChanged: views.filter((line) => line.problems.some((problem) => problem.code === 'PRICE_CHANGED')).length,
      notice: REQUEST_NOTICE,
      // B-CP-070: send / withdraw (who may order), discard (who may order, or the one who started the draft).
      // owb- po1.2: + take it back (who may order, the portal only: a SENT request the factory has not started work on).
      may: { send: draft && may.order, withdraw: row.status === 'SENT' && may.order, discard: draft && may.discard, takeBack: writer.door === 'portal' && may.order && takeBackProblem({ status: row.status as RequestStatus, designStarted }) === null },
      // B-CP-072: logos, references and measurement sheets (the draft's own and its lines'); uploads open here, or why not.
      files: { logos: files.logos.map(fileView), references: files.references.map(fileView), sheets: files.sheets.map(fileView) },
      removedFiles, // s3-files (N11)
      uploads: { open: closed === null, words: closed },
      removedLines, // owb- po1.3
      materials, // owr-s2-9
      remakeOf, // owr-s2-2 P4
      designerHelps, // owr-s1-p2 (FINISH PORTAL H9)
      designerAsked,
      designApproval: waitingDesign ? { requestId: waitingDesign.id } : null, // owr-s1-r5-4
      productionLevel, // owr-s1-p4
      ownColumns, // owb- po1.4
      picture, // owb- po1.5
      ...page, // s3-page (N9, N32, N14)
      // ---- B-CP-075
      customLines: customViews.map((line) => ({ ...lineAddressFor(line, sees) /* N22 */, picture: linePictures.get(line.id) ?? null, pictures: linePairs.get(line.id) ?? null })), // owb-po-lms2: + picture; owr-s2-1 P11 c: + pictures
      laterParts: [...row.laterParts],
      // od-s s.2 (W2): the portal names only its own people (never an office name); the office names whoever saved it.
      lastEditedBy: writer.door === 'portal' ? editedBy : savedBy.name,
      lastEditedAt: iso(row.lastEditedAt),
      madeToMeasure: officeAdds /* owr-s1-f4s G2 */ ? { open: mtm.open, words: mtm.open ? null : MTM_CLOSED_WORDS, garmentTypes: mtm.open ? [...mtm.garmentTypes] : [] } : null,
      // ---- end B-CP-075
      savedBy, // od-s s.2 (W2)
      // od-s s.4: what is not decided yet (information only; `confirmHeld`: the office's Confirm window will ask what the order needs).
      stillOpen: draftStillOpen(lines, people, row, shipToInUseOf(row, addresses), day, undefined, sheetLines),
      // od-s s.3 (L5): the portal reads only whether the factory works on the design, never a style id (the office reads its own styles).
      ...(writer.door === 'portal' ? { designStarted } : { missing }),
    }),
    addresses: (sees.address ? (sees.people === false ? addresses.map(withoutPerson) : addresses) : []).map(({ approvalStatus, refuseReason, ...address }) => ({ ...address, isDefault: address.isDefaultShipTo, approval: approvalView({ approvalStatus, refuseReason }) })),
    ...(sees.address ? {} : { addressesHidden: true }), // N22: the page says "Hidden by …", never "no address yet"
    seesPrices,
  }
}

// ---- B-CP-070 (D11): who sends, who discards ------------------------------------------------------------------------------

/**
 * What the reader may do with the request beside filling a draft: order (send, withdraw), discard the draft. od-s s.2 (Owner yes
 * 1a): the office sends a draft only through its Confirm (`order` false here) and discards with orders.manage over the customer.
 * owr-s2-ov1a (BLOCKS A4; the Owner 12-04 "everything overridable"; P core.js:630 binDraft deletes any draft never sent): a draft the
 * customer started is no longer refused — it is a warning the office passes with a reason (discardChecks).
 */
export async function mayOn(writer: DraftWriter, row: Pick<RequestRow, 'companyId' | 'partyId' | 'createdById' | 'number'>): Promise<{ readonly order: boolean; readonly discard: boolean }> {
  if (writer.preview) return { order: false, discard: false }
  const scope = { companyId: row.companyId, partyId: row.partyId }
  // owb- po2.1 (G1 (e)): a draft with a number (taken back) is withdrawn by the same "Delete", never discarded (discardDraftWithFiles).
  if (writer.door === 'office') return { order: false, discard: can(writer.actor, ORDERS_MANAGE, scope) }
  const order = can(writer.actor, PORTAL_ORDER_REQUESTS_MANAGE, scope)
  return { order, discard: order || row.createdById === writer.userId }
}

/** owr-s2-ov1a (BLOCKS A4): the code of the office's delete of a draft the customer started (a warning, passed with a reason). */
export const CUSTOMER_DRAFT = 'CUSTOMER_DRAFT'

/** owr-s2-ov1a: the office's delete of a draft the customer started — one warning (`override/CUSTOMER_DRAFT`); the portal: none. */
async function discardChecks(writer: DraftWriter, row: Pick<RequestRow, 'createdById'>): Promise<CheckResult[]> {
  if (writer.door !== 'office' || (await startedByOffice(writer, row.createdById))) return []
  return [{ code: CUSTOMER_DRAFT, words: OFFICE_DRAFT_WORDS.CUSTOMER_DRAFT.en, said: OFFICE_DRAFT_WORDS.CUSTOMER_DRAFT, overridable: true }]
}

/** The refusal of a discard by a colleague who neither orders nor started the draft (the page names who may). */
const DISCARD_HELD = { en: 'Only the colleague who started this draft, or one who may send orders, discards it.', it: 'Questa bozza la elimina chi l’ha iniziata, o chi può mandare gli ordini.' }
export const mayNotDiscard = (door: DraftWriter['door']): ForbiddenError => {
  const words = door === 'office' ? OFFICE_DRAFT_WORDS.DISCARD_HELD : DISCARD_HELD
  return new ForbiddenError(words.en, words.it)
}
// ---- end B-CP-070

/** B-CP-072: why files cannot go up onto this request now, in the person's words (null: they can) — said before one is dropped. */
async function uploadsClosed(writer: DraftWriter, row: Pick<RequestRow, 'status' | 'companyId' | 'partyId'>): Promise<string | null> {
  // Glitch hunt C8: the gate in the person's language (the office's door keeps its English, as its other words here).
  const gate = await writer.inTenant((client) => (writer.door === 'office' ? outsideUploadsWords(client) : outsideUploadsWordsIn(client, writer.locale)))
  if (gate !== null) return gate
  const scope = { companyId: row.companyId, partyId: row.partyId }
  // od-s s.2: the office uploads onto a customer's draft with files.upload over it (Owner yes 1a), in its own words.
  if (writer.door === 'office') return row.status !== 'DRAFT' ? said(OFFICE_DRAFT_WORDS.FILES_CLOSED.en, OFFICE_DRAFT_WORDS.FILES_CLOSED.it) : can(writer.actor, FILES_UPLOAD, scope) ? null : said(OFFICE_DRAFT_WORDS.NO_UPLOAD.en, OFFICE_DRAFT_WORDS.NO_UPLOAD.it)
  if (row.status !== 'DRAFT') return portalUploadWords('REQUEST_CLOSED', writer.locale)
  if (writer.preview) return 'A preview of the portal sends no file.'
  return can(writer.actor, PORTAL_UPLOAD, scope) ? null : portalUploadWords('NO_UPLOAD', writer.locale)
}

/**
 * B-CP-072: a draft's file as the customer reads it (its own party's: named, with its version for a removal). od-s s.2: `locked` —
 * a measurement sheet the office reader may not open (no sales.measurements.view): no name.
 */
export const draftFileView = (file: DraftFileRow & { readonly lineId: string | null }, locked = false) => ({
  id: file.id,
  lineId: file.lineId,
  originalName: locked ? null : file.originalName,
  kind: file.kind,
  contentType: file.contentType,
  sizeBytes: file.sizeBytes,
  status: file.status,
  version: file.version,
  createdAt: iso(file.createdAt)!,
  locked,
})

/**
 * s3-files (N11; contract § 9): the request's removed files, the last removed first — read in the reader's own scope (the portal: its
 * party's rows), the content wall on the portal as on the order's own removed files, then who sent and who removed each (file-acts).
 */
async function removedFilesOf(writer: DraftWriter, row: RequestRow, lineIds: readonly string[]) {
  const found = await writer.scoped((client) => client.storedFile.findMany({ where: removedDraftFilesWhere(row.id, lineIds, writer), select: { ...DRAFT_FILE_COLUMNS, updatedAt: true }, orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }], take: REMOVED_FILES_MAX }))
  if (found.length === 0) return []
  const walled = writer.door === 'portal' ? await writer.inTenant((db) => contentWalledFor(db, row.partyId, found.map((file) => file.id))) : new Set<string>()
  const shown = found.filter((file) => !walled.has(file.id))
  const faces = await writer.inTenant((db) => requestRemovedFilesOf(db, writer, row, shown))
  return shown
    .flatMap((file) => {
      const face = faces.get(file.id)
      return face ? [{ file, face }] : []
    })
    .sort((a, b) => b.face.removedAt.getTime() - a.face.removedAt.getTime())
    .map(({ file, face }) => ({
      id: file.id,
      lineId: file.recordType === 'PortalOrderRequestLine' ? file.recordId : null,
      name: file.originalName,
      kind: file.kind,
      category: file.category,
      contentType: file.contentType,
      sizeBytes: file.sizeBytes,
      status: 'REMOVED' as const,
      removedAt: iso(face.removedAt)!,
      removedBy: face.removedBy,
      canPutBack: face.canPutBack,
      from: face.from,
    }))
}
/** At most this many removed files are listed (the last removed ones). */
const REMOVED_FILES_MAX = 200

/**
 * The order or quote a request became (partner reads: their number). Answered with an offer, both doors read how the offer stands (./offers.ts: one
 * that is not sent says only that it is made), and the customer's page, once their yes made an order, that order.
 */
async function outcomeOf(writer: DraftWriter, row: Pick<RequestRow, 'salesOrderId' | 'quoteId' | 'partyId'>) {
  // owr-s2-9b (the portal series wall): the order it became, by the customer's own number words in the portal (the office: its series).
  const orderNamed = async (id: string | null | undefined) => (id ? await writer.scoped((client) => client.salesOrder.findUnique({ where: { id }, select: { id: true, number: true, customerSeq: true, customerRef: true } })) : null)
  if (writer.door !== 'portal' || !row.quoteId) {
    const named = await orderNamed(row.salesOrderId)
    const quote = row.quoteId ? await writer.scoped((client) => client.quote.findUnique({ where: { id: row.quoteId! }, select: { id: true, number: true } })) : null
    // How the offer stands, for whoever reads that it was made: a no, or its last day, is news on the order's page. By the office's own number.
    const stands = quote ? (await writer.scoped((client) => offersOf(client, { ids: [quote.id], partyId: row.partyId }))).get(quote.id) : undefined
    return {
      salesOrder: named ? { id: named.id, number: orderNumberFor(writer.door, named) } : null,
      quote,
      offer: quote && stands ? { id: quote.id, state: stands.state, number: quote.number, validUntil: stands.validUntil, sentTo: null } : null,
      orderSeq: named?.customerSeq ?? null,
    }
  }
  const offer = (await writer.inTenant((client) => offersOf(client, { ids: [row.quoteId], partyId: row.partyId }))).get(row.quoteId)
  const order = await orderNamed(row.salesOrderId ?? offer?.orderId)
  return {
    salesOrder: order ? { id: order.id, number: orderNumberFor(writer.door, order) } : null,
    quote: offer?.number ? { id: offer.id, number: offer.number } : null,
    offer: offer ? { id: offer.id, state: offer.state, number: offer.number, validUntil: offer.validUntil, sentTo: offer.sentTo } : null,
    orderSeq: order?.customerSeq ?? null,
  }
}

export async function listRequests(writer: DraftWriter, query: { readonly status: RequestStatus | 'ALL' }) {
  const read = await writer.scoped((client) =>
    client.portalOrderRequest.findMany({
      where: { companyId: writer.companyId, partyId: writer.partyId, ...(writer.door === 'portal' ? { discardAt: null } : {}), ...(query.status === 'ALL' ? {} : { status: query.status }) },
      select: REQUEST_COLUMNS,
      orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
      take: LIST_MAX,
    }),
  )
  // A draft that we started and that holds nothing yet is not told to the customer.
  const rows = writer.door === 'portal' ? await withoutOurEmpty(writer, read) : read
  const ordered = [...rows.filter((row) => row.status === 'DRAFT'), ...rows.filter((row) => row.status !== 'DRAFT')]
  const lines = await writer.scoped((client) => readLines(client, ordered.map((row) => row.id)))
  const people = await writer.scoped((client) => readPeople(client, ordered.map((row) => row.id))) // B-CP-075: a by-person line's pieces are its people
  // owr-s2-9b (the portal series wall): each order it became by the reader's door's number (the portal: the customer's own words).
  const orderRows = await writer.scoped((client) => client.salesOrder.findMany({ where: { id: { in: ordered.flatMap((row) => (row.salesOrderId ? [row.salesOrderId] : [])) } }, select: { id: true, number: true, customerSeq: true, customerRef: true } }))
  const orders = orderRows.map((order) => ({ id: order.id, number: orderNumberFor(writer.door, order) }))
  const orderSeqs = new Map(orderRows.map((order) => [order.id, order.customerSeq])) // owr-s2-22: an accepted request reads its order's number
  const quotes = await writer.scoped((client) => client.quote.findMany({ where: { id: { in: ordered.flatMap((row) => (row.quoteId ? [row.quoteId] : [])) } }, select: { id: true, number: true } }))
  // ---- od-s s.2 (W2): "Continue a draft" — each draft's title (line 1's own words, else its style), who started it and who saved
  // it last, from the reader's side (an office person is "the factory", never named).
  const drafts = ordered.filter((row) => row.status === 'DRAFT')
  const firstLines = new Map(drafts.map((row) => [row.id, lines.filter((line) => line.requestId === row.id).sort((a, b) => a.seq - b.seq)[0]]))
  const firstStyles = [...new Set([...firstLines.values()].flatMap((line) => (line && isCatalogueLine(line) ? [line.styleId] : [])))]
  const styleNames = firstStyles.length === 0 ? new Map<string, string>() : await writer.inTenant(async (db) => new Map((await namedFor(db, await db.style.findMany({ where: { id: { in: firstStyles } }, select: { id: true, code: true, name: true } }), writer.door === 'portal' ? writer.locale : null)).map((style) => [style.id, `${style.code} ${style.name}`.trim()])))
  const whoSaved = await savedByAll(writer, writer.partyId, drafts.flatMap((row) => [row.createdById, row.lastEditedById]))
  // od-s s.4 (lead addition B): each draft's Still open count (information only) for the "Continue a draft" row.
  const addresses = drafts.length === 0 ? [] : await shipToAddresses(writer)
  const day = await draftDay(writer)
  const draftOf = (row: RequestRow) => {
    if (row.status !== 'DRAFT') return null
    const open = draftStillOpen(lines.filter((line) => line.requestId === row.id), people.filter((person) => person.requestId === row.id), row, shipToInUseOf(row, addresses), day)
    const first = firstLines.get(row.id)
    // od-s s.3 (addendum R2): the subject is the title; else line 1's words or style.
    return { title: row.subject ?? (first ? (isCatalogueLine(first) ? (styleNames.get(first.styleId) ?? null) : ownWordsOf(first)) : null), startedBy: whoSaved(row.createdById), savedBy: whoSaved(row.lastEditedById), savedAt: iso(row.lastEditedAt ?? row.updatedAt)!, openCount: open.openCount, confirmHeld: open.confirmHeld }
  }
  // ---- end od-s s.2
  return {
    requests: ordered.map((row) => {
      const own = lines.filter((line) => line.requestId === row.id)
      const totals = draftTotals(own.map((line) => ({ sizes: sizesOf(line), unitPriceShown: priceOrNull(line.unitPriceShown), pieces: piecesOfLine(line, people) /* B-CP-075 */ })), writer.seesPrices)
      return {
        id: row.id,
        number: requestNumberFor(writer.door, row), // owr-s2-9c (the portal series wall)
        yourNumber: requestYourNumber(row, row.salesOrderId ? orderSeqs.get(row.salesOrderId) : null), // owr-s2-22
        status: row.status as RequestStatus,
        words: REQUEST_STATUS_WORDS[row.status as RequestStatus],
        source: row.source as RequestSource,
        subject: row.subject, // od-s s.3
        customerRef: row.customerRef,
        requestedDate: dayText(row.requestedDate),
        lines: totals.lines,
        pieces: totals.pieces,
        net: asMoney('price', totals.net),
        currency: row.currency,
        createdAt: iso(row.createdAt)!,
        updatedAt: iso(row.updatedAt)!,
        sentAt: iso(row.sentAt),
        decidedAt: iso(row.decidedAt),
        salesOrder: orders.find((order) => order.id === row.salesOrderId) ?? null,
        quote: quotes.find((quote) => quote.id === row.quoteId) ?? null,
        version: row.version,
        draft: draftOf(row), // od-s s.2
      }
    }),
    seesPrices: writer.seesPrices,
  }
}

export async function getRequest(writer: DraftWriter, requestId: string) {
  return requestView(writer, await ownRequest(writer, requestId))
}

// ---- the draft's header ------------------------------------------------------------------------------------------------

export interface HeaderBody {
  /** od-s s.3 (addendum R2): the draft's subject, as a mail's (1 to 200; null clears it) — its title. */
  readonly subject?: string | null | undefined
  readonly customerRef?: string | null | undefined
  readonly shipToAddressId?: string | null | undefined
  readonly requestedDate?: BusinessDate | null | undefined
  readonly note?: string | null | undefined
  /** B-CP-075: the parts the customer sends later (LOGOS, REFERENCES, PEOPLE), each once; [] clears them. */
  readonly laterParts?: readonly ('LOGOS' | 'REFERENCES' | 'PEOPLE')[] | undefined
}

/**
 * The header's own problems (400): an address of the party for deliveries, active; a date from today. od-s s.2 (W1): the address
 * of the writer's party by name (the office scope reads every customer's: another customer's address is "choose one of yours").
 */
async function headerIssues(writer: DraftWriter, body: HeaderBody, day: BusinessDate): Promise<Issue[]> {
  const issues: Issue[] = []
  if (body.shipToAddressId) {
    const address = isUuid(body.shipToAddressId) ? await writer.scoped((client) => client.partyAddress.findFirst({ where: { id: body.shipToAddressId!, partyId: writer.partyId }, select: { status: true, kinds: true } })) : null
    if (!address || address.status !== 'ACTIVE' || !address.kinds.includes('SHIP_TO')) issues.push({ path: 'body/shipToAddressId', ...inWords('Choose one of your active delivery addresses.', 'Scegliete uno dei vostri indirizzi di consegna in uso.') })
  }
  if (body.requestedDate && body.requestedDate < day) issues.push({ path: 'body/requestedDate', ...inWords('The requested delivery date is today or later.', 'Scegliete un giorno da oggi in poi.') })
  if (body.subject && body.subject.trim().length > SUBJECT_MAX) issues.push({ path: 'body/subject', ...inWords(`A subject is at most ${SUBJECT_MAX} characters.`, `Il titolo ha al massimo ${SUBJECT_MAX} caratteri.`) }) // od-s s.3
  if (body.customerRef && body.customerRef.trim().length > ORDERING_LIMITS.customerRef) issues.push({ path: 'body/customerRef', ...inWords(`At most ${ORDERING_LIMITS.customerRef} characters.`, `Al massimo ${ORDERING_LIMITS.customerRef} caratteri.`) })
  if (body.note && body.note.trim().length > ORDERING_LIMITS.note) issues.push({ path: 'body/note', ...inWords(`At most ${ORDERING_LIMITS.note} characters.`, `Al massimo ${ORDERING_LIMITS.note} caratteri.`) })
  if (body.laterParts && new Set(body.laterParts).size !== body.laterParts.length) issues.push({ path: 'body/laterParts', ...inWords('Name each part sent later once.', 'Avete detto due volte che mandate dopo la stessa cosa: lasciatela una volta.') }) // B-CP-075
  return issues
}

const headerData = (body: HeaderBody) => ({
  ...(body.subject !== undefined ? { subject: blankToNull(body.subject) } : {}), // od-s s.3
  ...(body.customerRef !== undefined ? { customerRef: blankToNull(body.customerRef) } : {}),
  ...(body.shipToAddressId !== undefined ? { shipToAddressId: body.shipToAddressId } : {}),
  ...(body.requestedDate !== undefined ? { requestedDate: body.requestedDate === null ? null : dayValue(body.requestedDate) } : {}),
  ...(body.note !== undefined ? { note: blankToNull(body.note) } : {}),
  ...(body.laterParts !== undefined ? { laterParts: [...body.laterParts] } : {}), // B-CP-075
})

export async function createDraft(writer: DraftWriter, body: HeaderBody & { readonly source?: RequestSource | undefined }, idempotencyKey?: string) {
  const day = await draftDay(writer)
  const issues = await headerIssues(writer, body, day)
  if (issues.length > 0) throw new ValidationError(issues[0]!.message, issues)
  // od-s s.2 (W1): the cap counts this customer's drafts (the office scope would count every customer's). owr-s2-ov1a (BLOCKS A5; P
  // core.js:530 has no cap): the portal's door only — the office starts a busy customer's 21st order (it may delete a draft too, A4).
  if (writer.door === 'portal') {
    const drafts = await draftsKept(writer)
    if (drafts >= ORDERING_LIMITS.drafts) {
      const words = said(`You keep ${drafts} drafts already: send or discard one first.`, `Avete già ${drafts} bozze: prima mandatene o eliminatene una.`)
      throw new DomainError('conflict', words, [{ path: 'refusal/DRAFTS_FULL', message: words }]) // its own code: not "changed elsewhere"
    }
  }
  const currency = await writer.inTenant((db) => companyCurrencyOf(db, writer.companyId))
  const { result: id } = await commandOn(writer.app, writer.request, { name: 'portalOrdering.createDraft', idempotencyKey, input: { ...body } }, (tools) =>
    startDraftInCommand(tools, { companyId: writer.companyId, partyId: writer.partyId, userId: writer.userId, door: writer.door, header: body, source: body.source ?? 'PICKER', currency }),
  )
  return requestView(writer, (await ownRequest(writer, id))!)
}

// ---- owr-s2-ov1c (BLOCKS A3): ONE way a draft starts, inside a command (createDraft; "Make order" on a request) -------------------------

/** The currency a new draft's prices are shown in: its company's. */
export const companyCurrencyOf = async (db: Reader, companyId: string): Promise<string> => (await db.company.findUnique({ where: { id: companyId }, select: { currency: true } }))?.currency ?? 'EUR'

/** Who starts a draft and what it starts with. */
export interface DraftStart {
  readonly companyId: string
  readonly partyId: string
  /** The person who starts it: a person of the customer, or of the office. */
  readonly userId: string
  readonly door: DraftWriter['door']
  readonly header: HeaderBody
  readonly source: RequestSource
  readonly currency: string
  /** owr-s2-ov1c: the request (Inquiry) the office starts it from — named at its start only, never changed (the office's column). */
  readonly inquiryId?: string | undefined
  /** owr-s2-ov1c: more facts of its start for its audit row (the request it came from). */
  readonly audited?: Readonly<Record<string, unknown>> | undefined
}

/**
 * Inside a command: the new DRAFT (the party's default delivery address when none is asked; od-s s.2 (W1): the party by name), the own
 * columns it starts with, its audit row (`portalOrdering.createDraft`, the order log's "Draft order") and its live news. Its id.
 */
export async function startDraftInCommand(tools: CommandTools, start: DraftStart): Promise<string> {
  const { companyId, partyId, userId, header, source } = start
  const id = newId()
  const shipTo = header.shipToAddressId === undefined ? ((await tools.tx.partyAddress.findFirst({ where: { partyId, status: 'ACTIVE', isDefaultShipTo: true, kinds: { has: 'SHIP_TO' } }, select: { id: true } }))?.id ?? null) : header.shipToAddressId
  await tools.tx.portalOrderRequest.create({
    data: { id, companyId, partyId, source, currency: start.currency, ...headerData(header), shipToAddressId: shipTo, ...(start.inquiryId ? { inquiryId: start.inquiryId } : {}), createdById: userId, createdAt: tools.now, updatedAt: tools.now, lastEditedById: userId, lastEditedAt: tools.now /* B-CP-075 */ },
    select: { id: true },
  })
  // owb-po-lms3: it starts with the own columns of the customer's last order or draft (only the columns, never a value).
  const ownColumnIds = await startWithLastColumns(tools.tx, { id, companyId, partyId }, userId, tools.now)
  const lastLayout = await startWithLastLayout(tools.tx, { id, partyId }) // s2-grid (D4): and with the last lines grid layout
  tools.audit({ action: 'portalOrdering.createDraft', recordType: 'PortalOrderRequest', recordId: id, companyId, after: { status: 'DRAFT', source, ...headerData(header), shipToAddressId: shipTo, ...(ownColumnIds.length > 0 ? { ownColumnIds } : {}), ...(lastLayout ? { lastLayout: true } : {}), ...(start.door === 'office' ? { byOffice: true } : {}), ...(start.audited ?? {}) } })
  draftChanged(tools, { id, companyId, partyId }) // B-CP-071
  return id
}
// ---- end owr-s2-ov1c

/** The draft of the party, for a change by the writer: DRAFT, or 409 in words. */
export async function ownDraft(writer: DraftWriter, requestId: string): Promise<RequestRow> {
  return draftOnly(writer, await ownRequest(writer, requestId))
}

/** owb-of-wf5: ownDraft's rule on a request already read. */
function draftOnly(writer: DraftWriter, row: RequestRow): RequestRow {
  if (row.status !== 'DRAFT') {
    // od-s s.2: after Send the customer reads only; the office types a late detail in the Confirm window or on the order.
    if (writer.door === 'office') throw new InvalidStateError(row.status === 'SENT' ? OFFICE_DRAFT_WORDS.SENT.en : 'This request is no longer a draft.', row.status === 'SENT' ? OFFICE_DRAFT_WORDS.SENT.it : 'Questa richiesta non è più una bozza.')
    throw new InvalidStateError(row.status === 'SENT' ? 'This request was sent. Take it back to change it, or ask us.' : 'This request is no longer a draft.', row.status === 'SENT' ? 'Questa richiesta è già mandata. Per cambiarla riprendetela, oppure scriveteci.' : 'Questa richiesta non è più una bozza.')
  }
  return row
}

// ---- owb-of-wf5 (walk fix; the Owner 2026-11-30 "Follow the design") ------------------------------------------------------------
/**
 * The request a change of its lines (or of its subject and wanted day) goes to: a DRAFT, for either door (ownDraft's words otherwise);
 * or a SENT request for the OFFICE — prototype core.js:496 canEditOrder (the office: draft, sent, confirmed), sheet.js `can` (subject,
 * wanted, product, material, sizes, pieces), rec.js mayOut / oplus.js lineRemove (take-out on draft · sent). The route checked the
 * confirmed order's right first (writer.ts officeAddLineWriter, as "+"); the customer's portal keeps a sent request as it is (it
 * withdraws it or asks: ownDraft's words).
 */
export async function editableRequest(writer: DraftWriter, requestId: string): Promise<RequestRow> {
  const row = await ownRequest(writer, requestId)
  return writer.door === 'office' && row.status === 'SENT' ? row : draftOnly(writer, row)
}

/**
 * A change of a request's lines: a DRAFT's through onDraft (its "saved by", as ever); a SENT request's as ONE command at the version
 * read (as addSentLine) — the request still SENT inside it (confirmed, refused, withdrawn or taken back meanwhile: 409 in words), only
 * its version moves (no "saved by": the database keeps a sent request as it was), the audit row under the SENT action (`names.sent`:
 * faces.ts says who reads it), its live pages told (ids only, the party routes it). A stale version names who saved it (409).
 */
export async function onEdit<Result>(writer: DraftWriter, names: { readonly draft: `${string}.${string}`; readonly sent: `${string}.${string}` }, row: RequestRow, version: number, input: unknown, idempotencyKey: string | undefined, work: (tools: CommandTools) => Promise<Result>) {
  if (row.status !== 'SENT') return onDraft(writer, names.draft, row, version, input, idempotencyKey, work)
  if (writer.door !== 'office') throw new InvalidStateError(OFFICE_DRAFT_WORDS.SENT.en, OFFICE_DRAFT_WORDS.SENT.it) // editableRequest let only the office through
  try {
    return await commandOn(writer.app, writer.request, { name: names.sent, idempotencyKey, input, record: { type: 'PortalOrderRequest', id: row.id, expectedVersion: version } }, async (tools) => {
      const current = await readRequest(tools.tx, row.id)
      if (current?.status !== 'SENT') throw new InvalidStateError(OFFICE_DRAFT_WORDS.NOT_SENT.en, OFFICE_DRAFT_WORDS.NOT_SENT.it)
      const result = await work(tools)
      draftChanged(tools, row)
      return result
    })
  } catch (error) {
    throw error instanceof StaleVersionError ? await staleDraftError(writer, row.id) : error
  }
}
// ---- end owb-of-wf5

/**
 * A change of the draft in the partner scope: its version checked and moved (command's record guard), then the work.
 * B-CP-075: every one names who of the customer saved it ("Saved 10:42 by Marta Bianchi"); a stale version is a 409 that names
 * the colleague who changed it meanwhile (`staleDraftError`).
 */
export async function onDraft<Result>(writer: DraftWriter, name: `${string}.${string}`, row: RequestRow, version: number, input: unknown, idempotencyKey: string | undefined, work: (tools: CommandTools) => Promise<Result>) {
  const editorId = writer.userId // B-CP-075: the person who saves (a link context has no actor id); od-s s.2: or the office person
  try {
    return await commandOn(writer.app, writer.request, { name, idempotencyKey, input, record: { type: 'PortalOrderRequest', id: row.id, expectedVersion: version } }, async (tools) => {
      const current = await readRequest(tools.tx, row.id)
      if (current?.status !== 'DRAFT') throw new InvalidStateError('This request is no longer a draft.', 'Questa richiesta non è più una bozza.')
      const result = await work(tools)
      await markEdited(tools.tx, row.id, editorId, tools.now) // B-CP-075
      draftChanged(tools, row) // B-CP-071
      return result
    })
  } catch (error) {
    throw error instanceof StaleVersionError ? await staleDraftError(writer, row.id) : error // B-CP-075
  }
}

// ---- B-CP-075: "Changed by Marta Bianchi a moment ago" -------------------------------------------------------------------------
/**
 * The 409 of a draft changed since the person read it: who saved it last, the version now. The portal names only its own people;
 * od-s s.2 (W2): an office save is "the factory" there, never a worker's name. The office names whoever saved it.
 */
export async function staleDraftError(writer: DraftWriter, requestId: string): Promise<DomainError> {
  const current = await writer.scoped((client) => readRequest(client, requestId))
  if (!current) return new NotFoundError('Order request not found.', 'La richiesta d’ordine non si trova.')
  const saved = await savedByOf(writer, current.partyId, current.lastEditedById)
  const self = saved.who === 'YOU'
  const name = self ? null : saved.name
  const words = writer.door === 'portal' ? draftStaleWords({ name, self, factory: saved.who === 'FACTORY', version: current.version })[writer.locale] : officeDraftStaleWords({ name, self, version: current.version }).en
  return new DomainError('conflict', words, [{ path: 'version', ...inWords(`The current version is ${current.version}.`, 'Questa richiesta è cambiata nel frattempo: rileggetela.') }, ...(name ? [{ path: 'lastEditedBy', message: name }] : [])])
}
// ---- end B-CP-075

// ---- B-CP-071 (customer page plan D10; review C2): each change of a draft, one per command, tells the office's Drafts of the
// customer to read again — ids only; the party routes the live message (a person limited to another customer is never told).
export function draftChanged(tools: Pick<CommandTools, 'emit'>, row: Pick<RequestRow, 'id' | 'companyId' | 'partyId'>): void {
  tools.emit({ type: 'portal_order_request.draft_changed', subject: row.id, companyId: row.companyId, payload: { requestId: row.id, partyId: row.partyId } })
}
// ---- end B-CP-071

export async function changeHeader(writer: DraftWriter, requestId: string, body: HeaderBody & { readonly version: number }, idempotencyKey?: string) {
  const row = await editableRequest(writer, requestId) // owb-of-wf5: a SENT request for the office too
  const { version, ...header } = body
  if (row.status === 'SENT') return changeSentHeader(writer, row, version, header, idempotencyKey) // owb-of-wf5
  const issues = await headerIssues(writer, header, await draftDay(writer))
  if (issues.length > 0) throw new ValidationError(issues[0]!.message, issues)
  await onDraft(writer, 'portalOrdering.changeDraft', row, version, { requestId, ...body }, idempotencyKey, async (tools) => {
    const data = headerData(header)
    if (Object.keys(data).length > 0) await tools.tx.portalOrderRequest.update({ where: { id: row.id }, data, select: { id: true } })
    tools.audit({ recordType: 'PortalOrderRequest', recordId: row.id, companyId: row.companyId, before: { customerRef: row.customerRef, shipToAddressId: row.shipToAddressId, requestedDate: dayText(row.requestedDate), note: row.note, laterParts: [...row.laterParts] /* B-CP-075 */ }, after: data })
    return null
  })
  return requestView(writer, (await ownRequest(writer, requestId))!)
}

/**
 * owb-of-wf5: the office changes a SENT request's subject or wanted day — the design's two head cells (prototype sheet.js `can`: `what`
 * and `wanted`; core.js sheetSetOrder). Anything else of the head is the Confirm window's (400 in words); the header's own checks (the
 * date from today, the subject's length). ONE command (onEdit), no "saved by"; the audit row is SENT_HEADER_CHANGED_ACTION — office only
 * (the design's "Subject" and "Wanted date" rows are not the customer's log), and the customer reads the new subject and day on its
 * order itself. The database lets the office change these two columns of a sent request and nothing else (…_owb_wf5_sent_edit_guards).
 */
async function changeSentHeader(writer: DraftWriter, row: RequestRow, version: number, header: HeaderBody, idempotencyKey?: string) {
  const others = (Object.keys(header) as (keyof HeaderBody)[]).filter((key) => header[key] !== undefined && key !== 'subject' && key !== 'requestedDate')
  if (others.length > 0) throw new ValidationError(OFFICE_DRAFT_WORDS.SENT_HEADER.en, others.map((key) => ({ path: `body/${key}`, ...inWords(OFFICE_DRAFT_WORDS.SENT_HEADER.en, OFFICE_DRAFT_WORDS.SENT_HEADER.it) })), OFFICE_DRAFT_WORDS.SENT_HEADER.it)
  const asked: HeaderBody = { ...(header.subject !== undefined ? { subject: header.subject } : {}), ...(header.requestedDate !== undefined ? { requestedDate: header.requestedDate } : {}) }
  const issues = await headerIssues(writer, asked, await draftDay(writer))
  if (issues.length > 0) throw new ValidationError(issues[0]!.message, issues)
  await onEdit(writer, { draft: 'portalOrdering.changeDraft', sent: SENT_HEADER_CHANGED_ACTION }, row, version, { requestId: row.id, ...asked, version }, idempotencyKey, async (tools) => {
    const data = headerData(asked)
    if (Object.keys(data).length > 0) await tools.tx.portalOrderRequest.update({ where: { id: row.id }, data, select: { id: true } })
    tools.audit({ recordType: 'PortalOrderRequest', recordId: row.id, companyId: row.companyId, before: { subject: row.subject, requestedDate: dayText(row.requestedDate) }, after: { ...(data.subject !== undefined ? { subject: data.subject } : {}), ...(asked.requestedDate !== undefined ? { requestedDate: asked.requestedDate } : {}), afterSend: true } })
    return null
  })
  return requestView(writer, (await ownRequest(writer, row.id))!)
}

// ---- lines -------------------------------------------------------------------------------------------------------------

export interface NewLine extends LineInput, OwnPriced /* B-CP-076 */ {
  readonly sourceOrderLineId?: string | null | undefined
  /** Session 2 PR 2 (N5): a past order's line of the customer's own design that is not offered today (./reorder): written as a described row. */
  readonly ownDesign?: boolean | undefined
}

/** The lines asked, checked against the catalogue today: each style sold, the colour available, every size offered. */
export function checkNewLines(lines: readonly NewLine[], catalogue: CustomerCatalogue, at = 'body/lines'): Issue[] {
  const issues: Issue[] = []
  for (const [index, line] of lines.entries()) {
    for (const message of lineShapeProblems(line)) issues.push({ path: `${at}/${index}`, message })
    const facts = factsOf(catalogue, line.styleId, line.colourwayId)
    if (!facts || !facts.sold) issues.push({ path: `${at}/${index}/styleId`, ...inWords('Not a style of your catalogue.', 'Questo modello non è nel vostro catalogo.') })
    else if (catalogue.colourways.get(line.colourwayId)?.styleId !== line.styleId || !facts.colourwayActive) issues.push({ path: `${at}/${index}/colourwayId`, ...inWords(`Not an available colour of ${facts.styleCode}.`, `Questo colore non c’è per ${facts.styleCode}.`) })
    else for (const ask of line.sizes) if (!facts.offered.includes(ask.size.trim())) issues.push({ path: `${at}/${index}/sizes`, ...inWords(`Size ${sizeShown(ask.size)} is not offered for ${facts.styleCode}.`, `La taglia ${sizeShown(ask.size)} non c’è per ${facts.styleCode}.`) })
  }
  return issues
}

/** Writes one line and its sizes (partner scope, inside the draft's command). owr-s2-ov1c: also a draft started from a request (./from-request.ts). */
export async function insertLine(tx: CommandTx, row: Pick<RequestRow, 'id' | 'partyId'>, line: NewLine, seq: number, price: string | null, actorId: string, now: Date): Promise<string> {
  const id = newId()
  await tx.portalOrderRequestLine.create({
    data: { id, partyId: row.partyId, requestId: row.id, seq, styleId: line.styleId, colourwayId: line.colourwayId, sourceOrderLineId: line.sourceOrderLineId ?? null, unitPriceShown: price, note: blankToNull(line.note), brandUnitPrice: line.brandUnitPrice ?? null /* B-CP-076 */, sizing: 'STANDARD' /* od-s s.4: a size run of the catalogue */, createdById: actorId, createdAt: now, updatedAt: now },
    select: { id: true },
  })
  await tx.portalOrderRequestSize.createMany({ data: line.sizes.map((ask) => ({ id: newId(), partyId: row.partyId, lineId: id, size: ask.size.trim(), quantity: ask.quantity, createdById: actorId, createdAt: now, updatedAt: now })) })
  return id
}

export interface AddOutcome {
  readonly added: readonly string[]
  /** Sizes added to a line the draft already had for that style and colour. */
  readonly merged: readonly { readonly lineId: string; readonly size: string }[]
  /** Sizes a line of the draft already had: the draft's quantity was kept. */
  readonly kept: readonly { readonly lineId: string; readonly size: string }[]
}

/**
 * Inside the draft's command: the lines added. `merge`: a style and colour the draft already has takes the sizes it did
 * not have (an upload, a reorder); otherwise it is refused (the picker: change the line's sizes there).
 */
export async function addLinesInCommand(tools: CommandTools, row: RequestRow, lines: readonly NewLine[], prices: ReadonlyMap<string, string | null>, actorId: string, merge: boolean): Promise<AddOutcome> {
  const { tx, now } = tools
  const existing = await readLines(tx, [row.id])
  // B-CP-005: a style and colour merges into a catalogue line only (a described line that names the customer's own style is
  // not the same line); the limit counts every line of the request.
  const byKey = new Map(catalogueLines(existing).map((line) => [`${line.styleId}|${line.colourwayId}`, { id: line.id, seq: line.seq, sizes: new Set(line.sizes.map((size) => size.size)) }]))
  let lineCount = existing.length
  // end B-CP-005
  // owb- po1.3: the next free place counts a line taken out too (a place is unique per request, for ever).
  let seq = (await nextLineSeq(tx, row.id)) - 1
  const added: string[] = []
  const merged: { lineId: string; size: string }[] = []
  const kept: { lineId: string; size: string }[] = []
  for (const [index, line] of lines.entries()) {
    const key = `${line.styleId}|${line.colourwayId}`
    // The customer's own design, not offered today: a row of its own (never merged into a catalogue line, never a price). The same past
    // line copied again is kept as it is, as its sizes would be on a catalogue line.
    const copied = line.ownDesign && line.sourceOrderLineId ? existing.find((entry) => entry.sourceOrderLineId === line.sourceOrderLineId) : undefined
    if (copied) {
      for (const ask of line.sizes) kept.push({ lineId: copied.id, size: ask.size })
      continue
    }
    const same = line.ownDesign ? undefined : byKey.get(key)
    if (same) {
      if (!merge) throw new ValidationError('This style and colour is already on the request: change its sizes there.', [{ path: `body/lines/${index}`, ...inWords(`Already on line ${same.seq}: change its sizes there.`, `È già nella riga ${same.seq}: cambiate le taglie lì.`) }], 'Questo modello in questo colore è già nella richiesta: cambiate le taglie lì.')
      const fresh = line.sizes.filter((ask) => !same.sizes.has(ask.size))
      for (const ask of line.sizes) if (same.sizes.has(ask.size)) kept.push({ lineId: same.id, size: ask.size })
      if (fresh.length > 0) {
        await tx.portalOrderRequestSize.createMany({ data: fresh.map((ask) => ({ id: newId(), partyId: row.partyId, lineId: same.id, size: ask.size, quantity: ask.quantity, createdById: actorId, createdAt: now, updatedAt: now })) })
        await tx.portalOrderRequestLine.update({ where: { id: same.id }, data: { version: { increment: 1 } }, select: { id: true } })
        for (const ask of fresh) {
          same.sizes.add(ask.size)
          merged.push({ lineId: same.id, size: ask.size })
        }
      }
      continue
    }
    if (lineCount >= ORDERING_LIMITS.lines) throw new ValidationError(`At most ${ORDERING_LIMITS.lines} lines per request.`, [{ path: 'body/lines', ...inWords(`At most ${ORDERING_LIMITS.lines} lines per request.`, `Al massimo ${ORDERING_LIMITS.lines} righe per richiesta.`) }]) // B-CP-005: every line
    lineCount += 1 // B-CP-005
    seq += 1
    if (line.ownDesign) {
      const described = { kind: 'DESCRIBED' as const, styleId: line.styleId, colourwayId: line.colourwayId, quantity: line.sizes.reduce((sum, ask) => sum + ask.quantity, 0), sizes: line.sizes, note: line.note ?? null, sizing: 'STANDARD' as const }
      added.push(await insertCustomLine(tx, row, described, seq, actorId, now, line.sourceOrderLineId ?? null))
      continue
    }
    const id = await insertLine(tx, row, line, seq, prices.get(key) ?? null, actorId, now)
    added.push(id)
    byKey.set(key, { id, seq, sizes: new Set(line.sizes.map((ask) => ask.size)) })
  }
  return { added, merged, kept }
}

/**
 * Today's price per style and colour of the lines (only for a person who sees prices: else none is shown). owr-s4-1: a NEW line has no
 * leather yet, so the catalogue's price (the one price function's list answer, catalogue.ts) is its price; a line with a leather is
 * priced by requestLinePricesOf.
 */
export function pricesFor(lines: readonly { readonly styleId: string; readonly colourwayId: string }[], catalogue: CustomerCatalogue, seesPrices: boolean): Map<string, string | null> {
  return new Map(lines.map((line) => [`${line.styleId}|${line.colourwayId}`, seesPrices ? (factsOf(catalogue, line.styleId, line.colourwayId)?.priceNow ?? null) : null]))
}

const trimmed = (lines: readonly NewLine[]): NewLine[] => lines.map((line) => ({ ...line, sizes: line.sizes.map((ask) => ({ size: ask.size.trim(), quantity: ask.quantity })) }))

export async function addLines(writer: DraftWriter, requestId: string, body: { readonly version: number; readonly lines: readonly NewLine[] }, idempotencyKey?: string) {
  const row = await ownDraft(writer, requestId)
  const lines = trimmed(body.lines.map((line) => ({ ...line, sourceOrderLineId: null })))
  const catalogue = await writer.inTenant(async (db) => readCatalogue(db, { companyId: row.companyId, partyId: row.partyId, day: await companyDay(db, row.companyId, appClock(writer.app).now()), styleIds: lines.map((line) => line.styleId) }))
  const issues = checkNewLines(lines, catalogue)
  if (issues.length > 0) throw new ValidationError(issues[0]!.message, issues)
  const prices = pricesFor(lines, catalogue, writer.stampsPrices) // od-s s.2 (W4): who stamps the price shown
  await onDraft(writer, 'portalOrdering.addLines', row, body.version, { requestId, lines }, idempotencyKey, async (tools) => {
    const outcome = await addLinesInCommand(tools, row, lines, prices, writer.userId, false)
    tools.audit({ recordType: 'PortalOrderRequest', recordId: row.id, companyId: row.companyId, after: { added: outcome.added, lines: lines.map((line) => ({ styleId: line.styleId, colourwayId: line.colourwayId, sizes: line.sizes, unitPriceShown: markMoney('price', prices.get(`${line.styleId}|${line.colourwayId}`) ?? null), brandUnitPrice: markMoney('price', line.brandUnitPrice ?? null) /* B-CP-076 */ })) } })
    return null
  })
  return requestView(writer, (await ownRequest(writer, requestId))!)
}

async function ownLine(tx: Reader, row: RequestRow, lineId: string): Promise<LineRow> {
  const line = isUuid(lineId) ? (await readLines(tx, [row.id])).find((entry) => entry.id === lineId) : undefined
  if (!line) throw new NotFoundError('Line not found.')
  return line
}

// B-CP-005: the catalogue line's own editor (colour, sizes, note): a described or made-to-measure line has no colourway or
// size grid of the catalogue to change here (B-CP-075 edits it by its kind).
async function ownCatalogueLine(tx: Reader, row: RequestRow, lineId: string): Promise<CatalogueLineRow> {
  const line = await ownLine(tx, row, lineId)
  if (!isCatalogueLine(line)) throw new InvalidStateError(`Line ${line.seq} is not from the catalogue: it has no colour or sizes of a catalogue style to change here.`, `La riga ${line.seq} non viene dal catalogo: qui non ha un colore o taglie da cambiare.`)
  return line
}
// end B-CP-005

export async function changeLine(
  writer: DraftWriter,
  requestId: string,
  lineId: string,
  body: {
    readonly version: number
    /** owr-s2-2 P13: another product of the customer's catalogue on the same line (with its colour in the same call). */
    readonly styleId?: string | undefined
    readonly colourwayId?: string | undefined
    readonly sizes?: readonly SizeAsk[] | undefined
    readonly note?: string | null | undefined
    /** od-s s.4: the Sizing cell (custom size makes the row made to measure: by person, its size run goes; null: not decided yet). */
    readonly sizing?: 'STANDARD' | 'MADE_TO_MEASURE' | null | undefined
    /** od-s s.4: the row's open choices (names only; null or [] clears them). */
    readonly choices?: readonly DraftChoice[] | null | undefined
  } & OwnPriced /* B-CP-076 */,
  idempotencyKey?: string,
) {
  // owb-of-wf5: a SENT request for the office too (the design's cells of a sent order: product, colour, sizes, note, choices) — never a
  // price there: the price it was shown stays as it was (our price is typed on the Prices sheet: owb-of-wf4).
  const row = await editableRequest(writer, requestId)
  const sent = row.status === 'SENT'
  const line = await writer.scoped((client) => ownCatalogueLine(client, row, lineId)) // B-CP-005: a catalogue line
  checkChoices(body.choices, 'body/choices') // od-s s.4
  if (body.sizing === 'MADE_TO_MEASURE') return catalogueToCustomSize(writer, row, line, body, idempotencyKey) // od-s s.4
  // owr-s2-2 P13: another product on the same line needs its colour in the same call (a colour belongs to one product).
  const productChanged = body.styleId !== undefined && body.styleId !== line.styleId
  if (productChanged && body.colourwayId === undefined) throw new ValidationError(NEW_PRODUCT_NEEDS_COLOUR, [{ path: 'body/colourwayId', message: NEW_PRODUCT_NEEDS_COLOUR }])
  const next: NewLine = { styleId: productChanged ? body.styleId! : line.styleId, colourwayId: body.colourwayId ?? line.colourwayId, sizes: (body.sizes ?? sizesOf(line)).map((ask) => ({ size: ask.size.trim(), quantity: ask.quantity })), note: body.note === undefined ? line.note : body.note }
  // owr-s2-2 P13: today's catalogue of the line's product (the new one when it changes: the customer's own label or our collection only).
  const catalogue = await writer.inTenant(async (db) => readCatalogue(db, { companyId: row.companyId, partyId: row.partyId, day: await companyDay(db, row.companyId, appClock(writer.app).now()), styleIds: [next.styleId] }))
  // Only a change of product, sizes or colour is checked against today's catalogue: a note alone keeps the line as it was.
  const touchesCatalogue = productChanged || body.sizes !== undefined || body.colourwayId !== undefined
  const issues = touchesCatalogue ? checkNewLines([next], catalogue, 'body/line') : lineShapeProblems(next).filter((message) => message.includes('note')).map((message) => ({ path: 'body/note', message }))
  if (issues.length > 0) throw new ValidationError(issues[0]!.message, issues)
  const colourChanged = next.colourwayId !== line.colourwayId || productChanged // owr-s2-2 P13: a new product is a new colour line
  if (colourChanged) {
    // B-CP-005: a duplicate is another catalogue line of the same style and colour.
    const duplicate = catalogueLines(await writer.scoped((client) => readLines(client, [row.id]))).find((entry) => entry.id !== line.id && entry.styleId === next.styleId && entry.colourwayId === next.colourwayId)
    if (duplicate) throw new ValidationError('This colour is already on the request.', [{ path: 'body/colourwayId', ...inWords(`Already on line ${duplicate.seq}.`, `È già nella riga ${duplicate.seq}.`) }], 'Questo colore è già nella richiesta.')
  }
  // owr-s4-1: a new colour takes the ONE price of the line (its leather, the pieces of its key over the request).
  let price = priceOrNull(line.unitPriceShown) // od-s s.2 (W4)
  if (colourChanged && !sent) { // owb-of-wf5: a sent line keeps the price it was shown
    const all = catalogueLines(await writer.scoped((client) => readLines(client, [row.id]))).map((entry) => (entry.id === line.id ? { ...entry, styleId: next.styleId, colourwayId: next.colourwayId, sizes: next.sizes } : entry))
    const ofLine = writer.stampsPrices ? (await writer.inTenant(async (db) => requestLinePricesOf(db, row, await companyDay(db, row.companyId, appClock(writer.app).now()), catalogue.chain.levels, all))).get(line.id) : undefined
    price = writer.stampsPrices ? (factsOfLine(catalogue, next.styleId, next.colourwayId, ofLine)?.priceNow ?? null) : null
  }
  // owr-b-78 (the lead's B, 12-05 — a data bug: the customer's leather picked as a choice was dropped at Confirm): the line's leather
  // (materialValueId, the ONE truth its price and the Confirm read) follows its material choice — this style's MATERIAL value of that name,
  // or none — and goes with a product change in the SAME update below (the leather trigger never sees an old leather on a new style).
  // Only for a style the customer may order today (the catalogue just read), through the tenant reader for that ONE style; an id back only
  // (choice-leather.ts). Untouched (undefined) when neither the choices nor the product change.
  const leather = body.choices === undefined && !productChanged ? undefined : factsOf(catalogue, next.styleId, next.colourwayId)?.sold === true ? await writer.inTenant((db) => choiceLeatherOf(db, { styleId: next.styleId, choices: body.choices !== undefined ? body.choices : line.choices })) : null
  await onEdit(writer, { draft: 'portalOrdering.changeLine', sent: SENT_LINE_CHANGED_ACTION }, row, body.version, { requestId, lineId, ...body }, idempotencyKey, async (tools) => {
    const { tx, now } = tools
    const current = await ownLine(tx, row, lineId)
    if (body.sizes !== undefined) {
      await tx.portalOrderRequestSize.deleteMany({ where: { lineId } })
      await tx.portalOrderRequestSize.createMany({ data: next.sizes.map((ask) => ({ id: newId(), partyId: row.partyId, lineId, size: ask.size, quantity: ask.quantity, createdById: writer.userId, createdAt: now, updatedAt: now })) })
    }
    // B-CP-076: "Your price" with the line (absent keeps it, null clears it).
    const own = body.brandUnitPrice !== undefined ? { brandUnitPrice: body.brandUnitPrice } : {}
    const sizing = body.sizing !== undefined ? { sizing: body.sizing } : {} // od-s s.4: STANDARD, or null (not decided yet)
    // owr-s2-2 P13: a new product — the line names it, and it is no longer a copy of a past order line.
    const product = productChanged ? { styleId: next.styleId, sourceOrderLineId: null } : {}
    const shown = sent ? {} : { unitPriceShown: price } // owb-of-wf5: never on a sent line (the database refuses it too)
    await tx.portalOrderRequestLine.update({ where: { id: lineId }, data: { colourwayId: next.colourwayId, note: blankToNull(next.note), ...shown, ...product, ...own, ...sizing, ...(leather !== undefined ? { materialValueId: leather } : {}) /* owr-b-78 */, version: { increment: 1 } }, select: { id: true } })
    await writeChoices(tx, lineId, body.choices) // od-s s.4
    tools.audit({
      recordType: 'PortalOrderRequest',
      recordId: row.id,
      companyId: row.companyId,
      before: { lineId, ...(productChanged ? { styleId: current.styleId } : {}), colourwayId: current.colourwayId, sizes: sizesOf(current), note: current.note, unitPriceShown: markMoney('price', priceOrNull(current.unitPriceShown)), brandUnitPrice: markMoney('price', priceOrNull(current.brandUnitPrice)) /* B-CP-076 */, sizing: current.sizing, choices: current.choices },
      after: { lineId, ...(productChanged ? { styleId: next.styleId } : {}), colourwayId: next.colourwayId, sizes: next.sizes, note: blankToNull(next.note), unitPriceShown: markMoney('price', price), brandUnitPrice: markMoney('price', body.brandUnitPrice === undefined ? priceOrNull(current.brandUnitPrice) : body.brandUnitPrice) /* B-CP-076 */, ...sizing, ...(body.choices !== undefined ? { choices: body.choices } : {}) },
    })
    return null
  })
  return requestView(writer, (await ownRequest(writer, requestId))!)
}

/** owr-s2-2 P13: the words when a line gets another product without its colour. */
export const NEW_PRODUCT_NEEDS_COLOUR = saidAlways('Pick the colour of the new product: a colour belongs to one product.', 'Scegliete il colore del nuovo prodotto: un colore è di un prodotto solo.')

/**
 * od-s s.4 (addendum R3): a catalogue row whose Sizing cell turns to custom size — in ONE update it becomes made to measure (by
 * person; the style and colour stay as its hint, its size run and the price shown go: its people carry the sizes, the office prices
 * a made-to-measure row at Confirm). Made to measure switched off for the customer: refused in its words.
 */
async function catalogueToCustomSize(writer: DraftWriter, row: RequestRow, line: CatalogueLineRow, body: { readonly version: number; readonly note?: string | null | undefined; readonly choices?: readonly DraftChoice[] | null | undefined } & OwnPriced, idempotencyKey?: string) {
  const mtm = await writer.inTenant((db) => madeToMeasureOf(db, row.companyId, row.partyId))
  if (!mtm.open) throw mtmClosed()
  // owb-of-wf5: on a SENT request too (the office); the price it was shown stays there (never a price on a sent line).
  const sent = row.status === 'SENT'
  await onEdit(writer, { draft: 'portalOrdering.changeLine', sent: SENT_LINE_CHANGED_ACTION }, row, body.version, { requestId: row.id, lineId: line.id, ...body }, idempotencyKey, async (tools) => {
    const { tx } = tools
    const current = await ownLine(tx, row, line.id)
    await tx.portalOrderRequestSize.deleteMany({ where: { lineId: line.id } })
    const own = body.brandUnitPrice !== undefined ? { brandUnitPrice: body.brandUnitPrice } : {}
    const note = body.note === undefined ? {} : { note: blankToNull(body.note) }
    const shown = sent ? {} : { unitPriceShown: null }
    await tx.portalOrderRequestLine.update({ where: { id: line.id }, data: { kind: 'MADE_TO_MEASURE', sizing: 'MADE_TO_MEASURE', byPerson: true, quantity: null, ...shown, ...note, ...own, version: { increment: 1 } }, select: { id: true } })
    await writeChoices(tx, line.id, body.choices)
    tools.audit({ recordType: 'PortalOrderRequest', recordId: row.id, companyId: row.companyId, before: { lineId: line.id, kind: current.kind, sizing: current.sizing, sizes: sizesOf(current), unitPriceShown: markMoney('price', priceOrNull(current.unitPriceShown)) }, after: { lineId: line.id, kind: 'MADE_TO_MEASURE', sizing: 'MADE_TO_MEASURE', sizes: [], unitPriceShown: markMoney('price', sent ? priceOrNull(current.unitPriceShown) : null) } })
    return null
  })
  return requestView(writer, (await ownRequest(writer, row.id))!)
}

/**
 * DELETE /portal/order-requests/:id/lines/:lineId?version= (and the office's twin) — owb- po1.3 "Take out": a soft remove. The line
 * gets `removedAt` and who took it out; its sizes, choices, people, files and own values STAY, so "Put it back" brings it back as it
 * was. From then on it counts nowhere (store.readLines). A draft's (the audit action stays `portalOrdering.removeLine`, the order
 * log's "Taken out"); owb-of-wf5: and a SENT request's, by the office (SENT_LINE_REMOVED_ACTION, the customer's news).
 */
export async function removeLine(writer: DraftWriter, requestId: string, lineId: string, version: number, idempotencyKey?: string) {
  // owb-of-wf5 (prototype rec.js mayOut, oplus.js lineRemove: draft · sent; never the last line): a SENT request for the office too —
  // never its last live line (409, the design's words). s2-sent-lines: the office puts it back there too (putBackLine).
  const row = await editableRequest(writer, requestId)
  await onEdit(writer, { draft: 'portalOrdering.removeLine', sent: SENT_LINE_REMOVED_ACTION }, row, version, { requestId, lineId, version }, idempotencyKey, async (tools) => {
    const line = await ownLine(tools.tx, row, lineId) // a live line (one already taken out is not found)
    if (row.status === 'SENT' && (await tools.tx.portalOrderRequestLine.count({ where: { requestId: row.id, removedAt: null } })) < 2) throw new InvalidStateError(OFFICE_DRAFT_WORDS.SENT_LAST_LINE.en, OFFICE_DRAFT_WORDS.SENT_LAST_LINE.it)
    await tools.tx.portalOrderRequestLine.update({ where: { id: lineId }, data: { removedAt: tools.now, removedById: writer.userId, version: { increment: 1 } }, select: { id: true } })
    tools.audit({ recordType: 'PortalOrderRequest', recordId: row.id, companyId: row.companyId, before: { lineId, seq: line.seq, kind: line.kind, styleId: line.styleId, colourwayId: line.colourwayId, sizes: sizesOf(line) }, after: { lineId, seq: line.seq, takenOut: true } })
    return null
  })
  return requestView(writer, (await ownRequest(writer, requestId))!)
}

// ---- owb- po1.5 (order workflow; design § 5zi E, § 5zj A): the order's chosen picture on its record ------------------------------------
/**
 * A record's chosen picture as the Shape says it: its file (null: none chosen — the default, the first line's design), when it was
 * chosen, and the file's type read in the reader's scope (a portal session: a file shared with its party; null when it cannot open it).
 */
export async function pictureOf(scoped: DraftWriter['scoped'], fileId: string | null, setAt: Date | null): Promise<{ fileId: string | null; setAt: string | null; contentType: string | null }> {
  if (fileId === null) return { fileId: null, setAt: null, contentType: null }
  const file = await scoped((client) => client.storedFile.findFirst({ where: { id: fileId }, select: { contentType: true } }))
  return { fileId, setAt: iso(setAt), contentType: file?.contentType ?? null }
}
// ---- end owb- po1.5

// ---- owb- po1.3 (order workflow; design § 5zi B "Copy · take away … Put it back") ----------------------------------------------------
/**
 * s2-sent-lines: the lines "Put it back" reaches. A draft's: every one taken out. Of a SENT request only those taken out since it was sent:
 * what the customer took out of its own draft, and the empty rows its Send dropped (empty-rows.ts, at that very time), are no line the
 * factory puts back.
 */
const mayComeBack = (row: RequestRow, line: { readonly removedAt: Date | null }): boolean => line.removedAt !== null && (row.status === 'DRAFT' || (row.sentAt !== null && line.removedAt > row.sentAt))

/** The lines that may come back, as the "Put it back" rows show them (the style's name in the tenant's scope, else the line's words). */
async function removedLinesOf(writer: DraftWriter, row: RequestRow): Promise<{ id: string; seq: number; words: string; removedAt: string }[]> {
  const removed = (await writer.scoped((client) => readRemovedLines(client, [row.id]))).filter((line) => mayComeBack(row, line))
  if (removed.length === 0) return []
  const styleIds = [...new Set(removed.flatMap((line) => (line.styleId ? [line.styleId] : [])))]
  const styles = styleIds.length === 0 ? new Map<string, string>() : await writer.inTenant(async (db) => new Map((await namedFor(db, await db.style.findMany({ where: { id: { in: styleIds }, OR: [{ brandPartyId: null }, { brandPartyId: row.partyId }] }, select: { id: true, code: true, name: true } }), writer.door === 'portal' ? writer.locale : null)).map((style) => [style.id, `${style.code} ${style.name}`.trim()])))
  return removed.map((line) => ({ id: line.id, seq: line.seq, words: removedLineWords({ seq: line.seq, styleWords: line.styleId ? (styles.get(line.styleId) ?? null) : null, description: line.description, garmentType: line.garmentType }), removedAt: iso(line.removedAt)! }))
}

/** At most ORDERING_LIMITS.lines live lines on a request (a copy or a line put back is refused past it, in the person's words). */
async function assertRoomForLine(tx: Reader, row: RequestRow, locale: 'it' | 'en'): Promise<void> {
  const live = await tx.portalOrderRequestLine.count({ where: { requestId: row.id, removedAt: null } })
  if (live >= ORDERING_LIMITS.lines) {
    const words = LINE_MOVE_WORDS.TOO_MANY(ORDERING_LIMITS.lines)[locale]
    throw new ValidationError(words, [{ path: 'refusal/TOO_MANY_LINES', message: words }])
  }
}

/**
 * POST /portal/order-requests/:id/lines/:lineId/copy {version} (and the office's twin) — a live line of the draft copied whole at the
 * end: its kind, model (style, colourway, words, garment type), colours in words, total, by person, sizing, sizes, choices (the
 * material among them), note, the price it was shown, and its own column values. Never its people (personal data), its files or a
 * reorder's source; the customer's own price only from the portal (the office never types it). Allowed even when the same style and
 * colour is on the draft already (the picker still refuses a second one: there merging is the point).
 */
export async function copyLine(writer: DraftWriter, requestId: string, lineId: string, version: number, idempotencyKey?: string) {
  const row = await ownDraft(writer, requestId)
  await onDraft(writer, 'portalOrdering.copyLine', row, version, { requestId, lineId, version }, idempotencyKey, async (tools) => {
    const { tx, now } = tools
    const line = await ownLine(tx, row, lineId)
    await assertRoomForLine(tx, row, writer.locale)
    const seq = await nextLineSeq(tx, row.id)
    const id = newId()
    await tx.portalOrderRequestLine.create({
      data: {
        id,
        partyId: row.partyId,
        requestId: row.id,
        seq,
        kind: line.kind,
        styleId: line.styleId,
        colourwayId: line.colourwayId,
        sourceOrderLineId: null,
        unitPriceShown: line.unitPriceShown,
        note: line.note,
        description: line.description,
        colourText: line.colourText,
        garmentType: line.garmentType,
        quantity: line.quantity,
        byPerson: line.byPerson,
        brandUnitPrice: writer.door === 'portal' ? line.brandUnitPrice : null,
        sizing: line.sizing,
        ...choicesData(choicesOf(line.choices)),
        createdById: writer.userId,
        createdAt: now,
        updatedAt: now,
      },
      select: { id: true },
    })
    if (line.sizes.length > 0) await tx.portalOrderRequestSize.createMany({ data: line.sizes.map((size) => ({ id: newId(), partyId: row.partyId, lineId: id, size: size.size, quantity: size.quantity, createdById: writer.userId, createdAt: now, updatedAt: now })) })
    // Its own column values (po1.4's tables): the same columns, the same values, each a new row at version 1.
    const values = await tx.orderLineOwnValue.findMany({ where: { portalOrderRequestLineId: line.id }, select: { columnId: true, valueText: true, valueNumber: true, valueDate: true, valueBool: true } })
    if (values.length > 0) await tx.orderLineOwnValue.createMany({ data: values.map((value) => ({ id: newId(), partyId: row.partyId, columnId: value.columnId, portalOrderRequestLineId: id, valueText: value.valueText, valueNumber: value.valueNumber, valueDate: value.valueDate, valueBool: value.valueBool, createdById: writer.userId, createdAt: now, updatedAt: now })) })
    tools.audit({ recordType: 'PortalOrderRequest', recordId: row.id, companyId: row.companyId, after: { added: id, seq, copyOf: line.id, copyOfSeq: line.seq, kind: line.kind, styleId: line.styleId, colourwayId: line.colourwayId, sizes: sizesOf(line), unitPriceShown: markMoney('price', priceOrNull(line.unitPriceShown)) } })
    return null
  })
  return requestView(writer, (await ownRequest(writer, requestId))!)
}

/**
 * POST /portal/order-requests/:id/lines/:lineId/put-back {version} (and the office's twin) — a line taken out comes back in its own
 * place, as it was (sizes, choices, people, files, own values never left). A line that is on the draft: 409 in words; another draft's
 * or customer's, and on a SENT request one that was out before the send (mayComeBack): not found. s2-sent-lines: the office puts a line
 * back on a SENT request too (the confirmed order's right, as it takes one out there; the database lets nothing else of the line change
 * with it) — the customer's news, with the line's words (SENT_LINE_PUT_BACK_ACTION); the customer itself puts back on its DRAFT only.
 */
export async function putBackLine(writer: DraftWriter, requestId: string, lineId: string, version: number, idempotencyKey?: string) {
  const row = await editableRequest(writer, requestId)
  const sentWords = row.status === 'SENT' ? { line: (await removedLinesOf(writer, row)).find((line) => line.id === lineId)?.words ?? null, afterSend: true } : {} // s2-sent-lines: the history says which line
  await onEdit(writer, { draft: 'portalOrdering.putBackLine', sent: SENT_LINE_PUT_BACK_ACTION }, row, version, { requestId, lineId, version }, idempotencyKey, async (tools) => {
    const line = isUuid(lineId) ? await tools.tx.portalOrderRequestLine.findFirst({ where: { id: lineId, requestId: row.id }, select: { id: true, seq: true, removedAt: true } }) : null
    if (!line) throw new NotFoundError('Line not found.')
    if (line.removedAt === null) throw new InvalidStateError(LINE_MOVE_WORDS.NOT_TAKEN_OUT[writer.locale])
    if (!mayComeBack(row, line)) throw new NotFoundError('Line not found.')
    await assertRoomForLine(tools.tx, row, writer.locale)
    await tools.tx.portalOrderRequestLine.update({ where: { id: line.id }, data: { removedAt: null, removedById: null, version: { increment: 1 } }, select: { id: true } })
    tools.audit({ recordType: 'PortalOrderRequest', recordId: row.id, companyId: row.companyId, before: { lineId: line.id, seq: line.seq, takenOut: true }, after: { lineId: line.id, seq: line.seq, putBack: true, ...sentWords } })
    return null
  })
  return requestView(writer, (await ownRequest(writer, requestId))!)
}
// ---- end owb- po1.3

/** "Prices changed since you started — Review": every line takes the customer's price today. */
export async function takeTodaysPrices(writer: DraftWriter, requestId: string, version: number, idempotencyKey?: string) {
  const row = await ownDraft(writer, requestId)
  if (!writer.seesPrices) throw new InvalidStateError('Prices are not part of your access: the factory confirms them.', 'Il vostro accesso non comprende i prezzi: li conferma la fabbrica.')
  // B-CP-005: a list price is a catalogue line's; a described or made-to-measure line has none to take.
  const lines = catalogueLines(await writer.scoped((client) => readLines(client, [row.id])))
  const catalogue = await writer.inTenant(async (db) => readCatalogue(db, { companyId: row.companyId, partyId: row.partyId, day: await companyDay(db, row.companyId, appClock(writer.app).now()), styleIds: lines.map((line) => line.styleId) }))
  // owr-s4-1: each line's ONE price (its leather, the pieces of its key over the request), while its colour is available.
  const ofLines = await writer.inTenant(async (db) => requestLinePricesOf(db, row, await companyDay(db, row.companyId, appClock(writer.app).now()), catalogue.chain.levels, lines))
  const prices = new Map(lines.map((line) => [line.id, factsOfLine(catalogue, line.styleId, line.colourwayId, ofLines.get(line.id))?.priceNow ?? null]))
  await onDraft(writer, 'portalOrdering.takePrices', row, version, { requestId, version }, idempotencyKey, async (tools) => {
    const changed: { lineId: string; before: string | null; after: string | null }[] = []
    for (const line of catalogueLines(await readLines(tools.tx, [row.id]))) { // B-CP-005: catalogue lines only
      const now = prices.get(line.id) ?? null // owr-s4-1: by line (a leather is per line)
      const before = priceOrNull(line.unitPriceShown)
      // One that is there no more goes too: the price comes later.
      if (before === null ? now === null : now !== null && Number(before) === Number(now)) continue
      await tools.tx.portalOrderRequestLine.update({ where: { id: line.id }, data: { unitPriceShown: now, version: { increment: 1 } }, select: { id: true } })
      changed.push({ lineId: line.id, before, after: now })
    }
    tools.audit({ recordType: 'PortalOrderRequest', recordId: row.id, companyId: row.companyId, after: { prices: markMoney('price', changed) } })
    return null
  })
  return requestView(writer, (await ownRequest(writer, requestId))!)
}

/** Inside a command that holds the draft (never numbered): the draft, its people (personal data), its sizes and its lines, the taken out ones too. */
export async function deleteDraftInCommand(tools: CommandTools, row: Pick<RequestRow, 'id' | 'companyId'>, audited: Readonly<Record<string, unknown>> = {}): Promise<void> {
  const lines = await readAllLines(tools.tx, [row.id])
  await tools.tx.portalOrderRequestPerson.deleteMany({ where: { requestId: row.id } })
  await tools.tx.portalOrderRequestSize.deleteMany({ where: { lineId: { in: lines.map((line) => line.id) } } })
  await tools.tx.portalOrderRequestLine.deleteMany({ where: { requestId: row.id } })
  await tools.tx.portalOrderRequest.delete({ where: { id: row.id }, select: { id: true } })
  tools.audit({ recordType: 'PortalOrderRequest', recordId: row.id, companyId: row.companyId, before: { status: 'DRAFT', lines: lines.length }, after: { discarded: true, ...audited } })
}

export async function discardDraft(writer: DraftWriter, requestId: string, version: number, idempotencyKey?: string, override: OverrideInput | null = null) {
  const row = await ownDraft(writer, requestId)
  // owb- po2.1 (G1 (e)): a draft taken back keeps its number: withdrawn, never discarded (the database refuses the delete too).
  if (row.number !== null) return withdrawNumberedDraft(writer, row, version, idempotencyKey, override)
  // B-CP-070; od-s s.2: who may (the right). owr-s2-ov1a: the office's delete of the customer's own draft is a warning (below).
  if (!(await mayOn(writer, row)).discard) throw mayNotDiscard(writer.door)
  const checks = await discardChecks(writer, row)
  await commandOn(writer.app, writer.request, { name: 'portalOrdering.discardDraft', idempotencyKey, input: { requestId, version } }, async (tools) => {
    await passChecks(tools, checks, override) // owr-s2-ov1a: without a reason 409 override/CUSTOMER_DRAFT; with one the audit carries it
    const current = await readRequest(tools.tx, row.id)
    if (!current || current.status !== 'DRAFT') throw new InvalidStateError('This request is no longer a draft.', 'Questa richiesta non è più una bozza.')
    if (current.version !== version) throw new StaleVersionError('PortalOrderRequest', row.id, current.version, version) // B-CP-075: named below
    await deleteDraftInCommand(tools, row)
    draftChanged(tools, row) // B-CP-071
    return null
  }).catch(async (error: unknown) => {
    throw error instanceof StaleVersionError ? await staleDraftError(writer, row.id) : error // B-CP-075
  })
  return { discarded: true as const, withdrawn: false }
}

/**
 * owb- po2.1 (G1 (e)): "Delete" of a draft taken back (it keeps the number of its first Send): DRAFT → WITHDRAWN, its number, lines
 * and files kept (the sheet shows it no more; the request page reads it withdrawn). The same rights as a discard (who may order, or
 * the one who started it; the office: a draft an office person started). Audited as the withdraw, `portal_order_request.withdrawn`.
 */
async function withdrawNumberedDraft(writer: DraftWriter, row: RequestRow, version: number, idempotencyKey?: string, override: OverrideInput | null = null): Promise<{ discarded: true; withdrawn: boolean }> {
  if (!(await mayOn(writer, row)).discard) throw mayNotDiscard(writer.door)
  const checks = await discardChecks(writer, row) // owr-s2-ov1a
  await commandOn(writer.app, writer.request, { name: 'portalOrdering.withdraw', idempotencyKey, input: { requestId: row.id, version, draft: true } }, async (tools) => {
    await passChecks(tools, checks, override) // owr-s2-ov1a
    const current = await lockRequest(tools.tx, row.id, version)
    if (current.partyId !== writer.partyId || current.status !== 'DRAFT' || current.number === null) throw new InvalidStateError('This request is no longer a draft.', 'Questa richiesta non è più una bozza.')
    await tools.tx.portalOrderRequest.update({ where: { id: row.id }, data: { status: 'WITHDRAWN', withdrawnAt: tools.now, version: current.version + 1 }, select: { id: true } })
    tools.audit({ recordType: 'PortalOrderRequest', recordId: row.id, companyId: current.companyId, before: { status: 'DRAFT' }, after: { status: 'WITHDRAWN', number: current.number, ...(writer.door === 'portal' ? { byPartner: true } : { byOffice: true }) } })
    tools.emit({ type: 'portal_order_request.withdrawn', subject: row.id, companyId: current.companyId, payload: { requestId: row.id, number: current.number, partyId: current.partyId } })
    draftChanged(tools, current)
    return null
  })
  return { discarded: true as const, withdrawn: true }
}

// ---- send and withdraw -------------------------------------------------------------------------------------------------

/**
 * The problems of a draft today (the send's check): its header's and every line's, as the record shows them. od-s s.4: the Send and
 * the office's Confirm keep only those that hold it (`holdsSend`: an invalid value, never a missing one).
 */
export async function sendProblems(tx: CommandTx, row: RequestRow, lines: readonly LineRow[], day: BusinessDate, seesPrices: boolean, /* B-CP-075 */ people: readonly PersonRow[]): Promise<Problem[]> {
  // B-CP-005: the catalogue's checks (sold, colour, sizes offered, price shown) for its own lines; the header counts every line.
  // B-CP-075: a described or made-to-measure line's own (its total, its people or sheet, made to measure open, its garment type).
  const listed = catalogueLines(lines)
  const custom = lines.filter(isCustomLine)
  const catalogue = await readCatalogue(tx, { companyId: row.companyId, partyId: row.partyId, day, styleIds: [...listed.map((line) => line.styleId), ...custom.flatMap((line) => (line.styleId ? [line.styleId] : []))] })
  const linePrices = await requestLinePricesOf(tx, row, day, catalogue.chain.levels, listed) // owr-s4-1: the one price function
  const shipTo = row.shipToAddressId ? await tx.partyAddress.findFirst({ where: { id: row.shipToAddressId, partyId: row.partyId }, select: { status: true } }) : null // od-s s.2 (W1)
  const mtm = custom.length === 0 ? NO_MTM : await madeToMeasureOf(tx, row.companyId, row.partyId)
  const sheetLines = custom.length === 0 ? new Set<string>() : sheetLinesOf(await readDraftFiles(tx, [row.id], lines.map((line) => line.id)))
  return [
    ...headerProblems({ requestedDate: dayText(row.requestedDate), shipToActive: row.shipToAddressId === null ? null : shipTo?.status === 'ACTIVE', lineCount: lines.length }, day),
    ...listed.flatMap((line) => lineProblems({ id: line.id, sizes: sizesOf(line), unitPriceShown: priceOrNull(line.unitPriceShown) }, factsOfLine(catalogue, line.styleId, line.colourwayId, linePrices.get(line.id)), seesPrices)), // B-CP-005; owr-s4-1: its one price
    ...custom.flatMap((line) => customLineProblems(customLineFactsOf(line, people, sheetLines, catalogue, mtm))), // B-CP-075
  ]
}

/**
 * The send: in the tenant's office scope as the portal person (the numbering grant; the office role may move a DRAFT to
 * SENT with its number and nothing else, the guard holds it), checked again inside the command (the catalogue today, the
 * prices shown), the PORTAL_REQUEST number, SENT, its audit row and portal_order_request.sent. B-TH-041 (Owner decision 3): the
 * answer promises no time to confirm by — `confirmBy` stays in the answer as null until the portal's words drop it (B-TH-220).
 * owr-s2-22: the move to SENT makes the database give the customer's own number at the first Send (the …_owr_s2_portal_no_guards
 * trigger; a Send after "Take it back" keeps it) — the answer's record carries it as `request.yourNumber` ("Your order 7").
 */
export async function sendRequest(app: FastifyInstance, request: FastifyRequest, requestId: string, version: number, idempotencyKey?: string) {
  const reader = portalReader(app, request)
  const writer = portalWriter(app, request) // od-s s.2: the draft's reads through the portal's writer
  const { session } = reader
  const p = portalOf(app)
  const sender = p.auth.contextFor(request, session.tenantId, session.userId)
  const row = await ownRequest(writer, requestId)
  // This very press again, after its answer was lost: it is sent already, and the command gives the first answer again. "No longer a draft" would be its own act.
  // Asked after the read: when the first press ends in between, its receipt is seen.
  const answered = () => p.auth.inTenant(session.tenantId, session.userId, (client) => answeredBefore({ factoryContext: sender, withClient: (work) => work(client) }, 'portalOrdering.send', idempotencyKey))
  if ((row.status !== 'DRAFT' || row.version !== version) && !(await answered())) {
    draftOnly(writer, row)
    throw await staleDraftError(writer, row.id) // B-CP-075: names who changed it
  }
  await p.auth.command(sender, { name: 'portalOrdering.send', idempotencyKey, input: { requestId, version, sessionId: session.id } }, async (tools) => {
    const { tx, now } = tools
    const current = await lockRequest(tx, requestId, version)
    if (current.partyId !== session.partyId || current.companyId !== session.company.id) throw new NotFoundError('Order request not found.', 'La richiesta d’ordine non si trova.')
    if (current.status !== 'DRAFT') throw new InvalidStateError('This request was already sent.', 'Questa richiesta è già stata mandata.')
    const day = await companyDay(tx, current.companyId, now)
    await dropEmptyRowsInCommand(tools, current, session.userId) // s2-grid (N3): a row with no value is never sent
    const lines = await readLines(tx, [current.id])
    const people = await readPeople(tx, [current.id]) // B-CP-075
    const problems = (await sendProblems(tx, current, lines, day, reader.seesPrices, people)).filter((entry) => holdsSend(entry.code)) // od-s s.4
    if (problems.length > 0) throw new DomainError('invalid_state', `${problems.length === 1 ? '1 problem holds' : `${problems.length} problems hold`} the send: fix ${problems.length === 1 ? 'it' : 'them'} first.`, problems.map((entry) => ({ path: entry.lineId ? `lines/${entry.lineId}` : 'request', ...inWords(entry.words.en, entry.words.it) })))
    // owb- po1.2 (G1 (d)): a draft taken back keeps the number of its first Send — sent again under the same number, never a new one.
    const number = current.number ?? (await allocateNumber(tools, { companyId: current.companyId, kind: 'PORTAL_REQUEST' }, { type: 'PortalOrderRequest', id: current.id })).formatted
    await tx.portalOrderRequest.update({ where: { id: current.id }, data: { status: 'SENT', number, sentAt: now, sentById: session.userId, version: current.version + 1 }, select: { id: true } })
    // B-CP-075: each line's pieces by its kind; a request whose only people are in an attached sheet counts one (at least one person).
    const pieces = Math.max(1, lines.reduce((sum, line) => sum + piecesOfLine(line, people), 0))
    tools.audit({ recordType: 'PortalOrderRequest', recordId: current.id, companyId: current.companyId, before: { status: 'DRAFT' }, after: { status: 'SENT', number, lines: lines.length, pieces, byPartner: true, ...(current.number !== null ? { again: true } : {}) } })
    tools.emit({ type: 'portal_order_request.sent', subject: current.id, companyId: current.companyId, payload: { requestId: current.id, number, partyId: current.partyId, source: current.source, lines: lines.length, pieces } })
    return { number }
  })
  const sent = await ownRequest(writer, requestId)
  const po = sent.customerRef
  return {
    ...(await requestView(writer, sent)),
    sent: {
      // owr-s2-9c (the portal series wall): the portal reads no RQ- series (it was `outcome.result.number`): '' — a string still, so an
      // older reader parses it; the words name the customer's own PO only.
      number: '',
      // B-TH-041: no promise of when we confirm.
      confirmBy: null,
      words: sentWords(po),
    },
  }
}

/** owr-s2-9c: the send's words in the portal — the customer's own PO, never the office's request number. */
export const sentWords = (po: string | null): { readonly it: string; readonly en: string } => ({
  it: `Richiesta d'ordine inviata${po ? ` — il vostro ordine ${po}` : ''}. Vi confermiamo prezzo, quantità e data.`,
  en: `Order request sent${po ? ` — your PO ${po}` : ''}. We confirm price, quantities and date with you.`,
})

export async function withdrawRequest(app: FastifyInstance, request: FastifyRequest, requestId: string, version: number, idempotencyKey?: string) {
  const writer = portalWriter(app, request) // od-s s.2
  const row = await ownRequest(writer, requestId)
  const problem = withdrawProblem(row.status as RequestStatus)
  if (problem) throw new InvalidStateError(problem)
  await commandOn(app, request, { name: 'portalOrdering.withdraw', idempotencyKey, input: { requestId, version } }, async (tools) => {
    const current = await lockRequest(tools.tx, requestId, version)
    const again = withdrawProblem(current.status as RequestStatus)
    if (again) throw new InvalidStateError(again)
    await tools.tx.portalOrderRequest.update({ where: { id: requestId }, data: { status: 'WITHDRAWN', withdrawnAt: tools.now, version: current.version + 1 }, select: { id: true } })
    tools.audit({ recordType: 'PortalOrderRequest', recordId: requestId, companyId: current.companyId, before: { status: 'SENT' }, after: { status: 'WITHDRAWN', byPartner: true } })
    tools.emit({ type: 'portal_order_request.withdrawn', subject: requestId, companyId: current.companyId, payload: { requestId, number: current.number!, partyId: current.partyId } })
    return null
  })
  return requestView(writer, await ownRequest(writer, requestId))
}

// ---- owb- po1.2 (order workflow, "Take it back"; design § 5zi, § 5h; build plan.md § 4 G1) -------------------------------------------
/** A refusal of Take it back in the customer's words (409: `conflict` when the factory answered or started, else `invalid_state`). */
function takeBackRefused(refusal: TakeBackRefusal, locale: 'it' | 'en'): DomainError {
  const words = TAKE_BACK_WORDS[refusal][locale]
  return new DomainError(takeBackCodeOf(refusal), words, [{ path: `refusal/${refusal}`, message: words }])
}

/**
 * POST /portal/order-requests/:requestId/take-back {version} — a SENT request back to its DRAFT (portal.orderRequests.manage: the
 * Buyer, the Admin). Checked BEFORE the write so the customer reads its own words, not the database's: answered (accepted, refused)
 * → 409 "The factory has already answered this order."; a style draft made for it (G1 (c2), read in the tenant's scope as a yes/no)
 * → 409 "The factory has already started work on this order: ask the factory." Then, locked at the version read: status DRAFT,
 * `sentAt` and `sentById` cleared, the number KEPT (a later Send keeps it: sendRequest), the version moved — nothing else (the guard's
 * take-back columns; who saved the draft last stays as it was). The audit row is the base's action `portalOrdering.takeBack` (the
 * order log's TAKEN_BACK, on the customer's allow-list); `portal_order_request.taken_back` (ids only) tells the office's Incoming
 * (it lists no draft) and the customer's own screens.
 */
export async function takeBackRequest(app: FastifyInstance, request: FastifyRequest, requestId: string, version: number, idempotencyKey?: string) {
  const writer = portalWriter(app, request)
  const row = await ownRequest(writer, requestId)
  const before = takeBackProblem({ status: row.status as RequestStatus, designStarted: row.status === 'SENT' && (await designStartedOf(writer, row.id)) })
  if (before) throw takeBackRefused(before, writer.locale)
  await commandOn(app, request, { name: TAKE_BACK_ACTION, idempotencyKey, input: { requestId, version } }, async (tools) => {
    const current = await lockRequest(tools.tx, requestId, version)
    if (current.partyId !== writer.partyId || current.companyId !== writer.companyId) throw new NotFoundError('Order request not found.', 'La richiesta d’ordine non si trova.')
    // The status again under the lock (the partner scope reads no style drafts: the database's G1 (c2) is the last word on those).
    const again = takeBackProblem({ status: current.status as RequestStatus, designStarted: false })
    if (again) throw takeBackRefused(again, writer.locale)
    await tools.tx.portalOrderRequest.update({ where: { id: requestId }, data: { status: 'DRAFT', sentAt: null, sentById: null, version: current.version + 1 }, select: { id: true } })
    tools.audit({ action: TAKE_BACK_ACTION, recordType: 'PortalOrderRequest', recordId: requestId, companyId: current.companyId, before: { status: 'SENT' }, after: { status: 'DRAFT', number: current.number, byPartner: true } })
    tools.emit({ type: 'portal_order_request.taken_back', subject: requestId, companyId: current.companyId, payload: { requestId, partyId: current.partyId } })
    return null
  })
  return requestView(writer, await ownRequest(writer, requestId))
}
// ---- end owb- po1.2

// ---- B-CP-075 (customer page plan C5; 12 §2 parts 1 and 4; review A5, F1, F2): described and made-to-measure lines, and the
// people of a by-person line. Every write is a draft command at the draft's version (onDraft: one rule for every part), checked
// first against the customer's catalogue today and its made-to-measure facts; a line out is DELETE …/lines/:lineId (its people
// and files go with it).
//
//   POST   /portal/order-requests/:id/custom-lines                          a described or made-to-measure line
//   PUT    /portal/order-requests/:id/custom-lines/:lineId                  its words, colours, style, garment type, total, sizes, by person, note
//   POST   /portal/order-requests/:id/lines/:lineId/people                  people added to a by-person line (a pasted roster: many at once)
//   PUT    /portal/order-requests/:id/lines/:lineId/people/:personId       a person changed (name, number, size / sheet / later, note)
//   DELETE /portal/order-requests/:id/lines/:lineId/people/:personId?version=  a person off the line (the others keep their place)
//
// od-s s.2: the office's twins under /sales/order-requests/:id/… call these same commands with the office writer.

export type CustomLineBody = Omit<CustomLineInput, 'kind'>

/** The catalogue (the styles a custom line names) and made to measure for the customer, in the tenant's scope. */
async function customFactsOf(writer: DraftWriter, row: RequestRow, styleIds: readonly (string | null | undefined)[]) {
  const wanted = styleIds.filter((id): id is string => typeof id === 'string' && isUuid(id))
  return writer.inTenant(async (db) => ({ catalogue: await readCatalogue(db, { companyId: row.companyId, partyId: row.partyId, day: await companyDay(db, row.companyId, appClock(writer.app).now()), styleIds: wanted }), mtm: await madeToMeasureOf(db, row.companyId, row.partyId) }))
}

/** Made to measure switched off for the customer: a made-to-measure line or its people are not written (409 in its words). */
function mtmClosed(): DomainError {
  return new DomainError('invalid_state', MTM_CLOSED_WORDS.en, [{ path: 'refusal/MTM_CLOSED', message: MTM_CLOSED_WORDS.en, words: MTM_CLOSED_WORDS }], MTM_CLOSED_WORDS)
}

/**
 * od-s s.4 (addendum R3, the products table): a row's kind follows its Sizing cell — custom size is MADE_TO_MEASURE (always by
 * person), standard sizes or not decided yet a DESCRIBED row (a CATALOGUE row comes from the catalogue's own picker, reorder or
 * upload); a body may still name the kind as before. Refused in words when the two disagree (400).
 */
function rowKindOf(kind: CustomLineKind | undefined, sizing: CustomLineInput['sizing']): CustomLineKind {
  if (sizing === 'MADE_TO_MEASURE') {
    if (kind === 'DESCRIBED') throw new ValidationError('A custom-size row is made to measure.', [{ path: 'body/line/kind', ...inWords('A custom-size row is made to measure.', 'Una riga con taglie speciali si fa su misura.') }])
    return 'MADE_TO_MEASURE'
  }
  if (sizing !== undefined && kind === 'MADE_TO_MEASURE') throw new ValidationError('A made-to-measure row has custom sizes.', [{ path: 'body/line/sizing', ...inWords('A made-to-measure row has custom sizes.', 'Una riga su misura ha taglie speciali.') }])
  return kind ?? 'DESCRIBED'
}

/** A row's choices (400 in words when malformed); [] is none. */
function checkChoices(choices: readonly DraftChoice[] | null | undefined, at: string): void {
  if (choices === undefined || choices === null || choices.length === 0) return
  const issues = choiceProblems(choices, at)
  if (issues.length > 0) throw new ValidationError(issues[0]!.message, issues)
}

export async function addCustomLine(writer: DraftWriter, requestId: string, body: { readonly version: number; readonly line: Omit<CustomLineInput, 'kind'> & { readonly kind?: CustomLineKind | undefined } & OwnPriced /* B-CP-076 */ }, idempotencyKey?: string) {
  const row = await ownDraft(writer, requestId)
  const line: CustomLineInput & OwnPriced = { ...body.line, kind: rowKindOf(body.line.kind, body.line.sizing) } // od-s s.4
  checkChoices(line.choices, 'body/line/choices')
  const { catalogue, mtm } = await customFactsOf(writer, row, [line.styleId])
  if (line.kind === 'MADE_TO_MEASURE' && !mtm.open) throw mtmClosed()
  const issues = checkCustomLine(line, catalogue, mtm, undefined, writer.door) // PR-25: the office may name our open range too
  if (issues.length > 0) throw new ValidationError(issues[0]!.message, issues)
  await onDraft(writer, 'portalOrdering.addCustomLine', row, body.version, { requestId, line }, idempotencyKey, async (tools) => {
    const existing = await readLines(tools.tx, [row.id])
    if (existing.length >= ORDERING_LIMITS.lines) throw new ValidationError(`At most ${ORDERING_LIMITS.lines} lines per request.`, [{ path: 'body/line', ...inWords(`At most ${ORDERING_LIMITS.lines} lines per request.`, `Al massimo ${ORDERING_LIMITS.lines} righe per richiesta.`) }])
    const seq = await nextLineSeq(tools.tx, row.id) // owb- po1.3: a line taken out keeps its place
    const id = await insertCustomLine(tools.tx, row, line, seq, writer.userId, tools.now)
    tools.audit({ recordType: 'PortalOrderRequest', recordId: row.id, companyId: row.companyId, after: { added: id, seq, kind: line.kind, ...customLineData(line), sizes: line.sizes ?? [], choices: line.choices ?? null, brandUnitPrice: markMoney('price', line.brandUnitPrice ?? null) /* B-CP-076 */ } })
    return null
  })
  return requestView(writer, (await ownRequest(writer, requestId))!)
}

// ---- owb-of-wf3 (walk fix; the Owner 2026-11-30 "Follow the design") ------------------------------------------------------------
/**
 * POST /sales/order-requests/:id/custom-lines on a SENT request: the office adds a line (a piece) to the customer's sent order — the
 * design's "+" (prototype core.js:496 canEditOrder: the office adds to a draft, a sent or a confirmed order). The caller was checked
 * with the confirmed order's right (writer.ts officeAddLineWriter: access.ts assertSees + orders.manage; the brand wall and the
 * designer scope of on-the-order.ts); the route refused the customer's own price (refuseOwnPrice, the money wall). The draft's own
 * checks of a new line (addCustomLine's: its kind, its choices, the customer's catalogue — a style of another customer is not one of
 * it — and made to measure, the line limit); owb-of-wf5: its sizes too (was: none, "typed in the Confirm window" — the office types a
 * sent line's sizes now, …_owb_wf5_sent_edit_guards). ONE command at the version read, the request still SENT inside it (one
 * confirmed, refused, withdrawn or taken back meanwhile: 409 in words); nothing else of the request moves but its version (no "saved
 * by": the database keeps a sent request as it was); owb-of-wf5: the office changes or takes out a sent line through changeLine,
 * changeCustomLine and removeLine (their SENT branches), never a price on it. The line is the customer's at once: its order page, sheet and lines read
 * the same request. The audit row is SENT_LINE_ADDED_ACTION — on the customer's ALLOW-list (order-log faces.ts), so its log reads
 * "Lines added" by "The factory", never a name.
 */
export async function addSentLine(writer: DraftWriter, row: RequestRow, body: Parameters<typeof addCustomLine>[2], idempotencyKey?: string) {
  if (writer.door !== 'office' || row.status !== 'SENT') throw new InvalidStateError(OFFICE_DRAFT_WORDS.SENT.en, OFFICE_DRAFT_WORDS.SENT.it)
  const { brandUnitPrice: _own, ...asked } = body.line // the route refused it already (the customer types her own price)
  const line: CustomLineInput = { ...asked, kind: rowKindOf(asked.kind, asked.sizing) }
  checkChoices(line.choices, 'body/line/choices')
  const { catalogue, mtm } = await customFactsOf(writer, row, [line.styleId])
  if (line.kind === 'MADE_TO_MEASURE' && !mtm.open) throw mtmClosed()
  const issues = checkCustomLine(line, catalogue, mtm, undefined, writer.door) // PR-25: the office may name our open range too
  if (issues.length > 0) throw new ValidationError(issues[0]!.message, issues)
  try {
    await commandOn(writer.app, writer.request, { name: SENT_LINE_ADDED_ACTION, idempotencyKey, input: { requestId: row.id, line }, record: { type: 'PortalOrderRequest', id: row.id, expectedVersion: body.version } }, async (tools) => {
      const current = await readRequest(tools.tx, row.id)
      if (current?.status !== 'SENT') throw new InvalidStateError(OFFICE_DRAFT_WORDS.NOT_SENT.en, OFFICE_DRAFT_WORDS.NOT_SENT.it)
      const existing = await readLines(tools.tx, [row.id])
      if (existing.length >= ORDERING_LIMITS.lines) throw new ValidationError(`At most ${ORDERING_LIMITS.lines} lines per request.`, [{ path: 'body/line', ...inWords(`At most ${ORDERING_LIMITS.lines} lines per request.`, `Al massimo ${ORDERING_LIMITS.lines} righe per richiesta.`) }])
      const seq = await nextLineSeq(tools.tx, row.id)
      const id = await insertCustomLine(tools.tx, row, line, seq, writer.userId, tools.now)
      tools.audit({ recordType: 'PortalOrderRequest', recordId: row.id, companyId: row.companyId, after: { added: id, seq, kind: line.kind, ...customLineData(line), sizes: line.sizes ?? [] /* owb-of-wf5 */, choices: line.choices ?? null, afterSend: true } })
      draftChanged(tools, row) // the office's list and the customer's live page read it again (ids only, the party routes it)
      return null
    })
  } catch (error) {
    throw error instanceof StaleVersionError ? await staleDraftError(writer, row.id) : error
  }
  return requestView(writer, (await ownRequest(writer, row.id))!)
}
// ---- end owb-of-wf3

/** The draft's described or made-to-measure line (a catalogue line keeps its own editor: PUT …/lines/:lineId). */
async function ownCustomLine(db: Reader, row: RequestRow, lineId: string): Promise<LineRow & { readonly kind: CustomLineKind }> {
  const line = await ownLine(db, row, lineId)
  if (!isCustomLine(line)) throw new InvalidStateError(`Line ${line.seq} is from the catalogue: change its colour and sizes there.`, `La riga ${line.seq} viene dal catalogo: cambiate lì colore e taglie.`)
  return line
}

export async function changeCustomLine(writer: DraftWriter, requestId: string, lineId: string, body: CustomLineBody & OwnPriced /* B-CP-076 */ & { readonly version: number }, idempotencyKey?: string) {
  const row = await editableRequest(writer, requestId) // owb-of-wf5: a SENT request for the office too (it writes no price either way)
  const line = await writer.scoped((client) => ownCustomLine(client, row, lineId))
  const keep = <T>(asked: T | undefined, now: T): T => (asked === undefined ? now : asked)
  // od-s s.4 (addendum R3): the Sizing cell changes the row's kind in this one update — custom size: made to measure (by person; its
  // total and size run go, its people carry the sizes); standard or not decided: a described row (owb- po1.3: its garment type stays,
  // "A new design: <kind>").
  const kind: CustomLineKind = body.sizing === undefined ? line.kind : body.sizing === 'MADE_TO_MEASURE' ? 'MADE_TO_MEASURE' : 'DESCRIBED'
  const toMtm = kind === 'MADE_TO_MEASURE' && line.kind !== 'MADE_TO_MEASURE'
  checkChoices(body.choices, 'body/choices')
  const next: CustomLineInput = {
    kind,
    sizing: keep(body.sizing, line.sizing),
    description: keep(body.description, line.description),
    colourText: keep(body.colourText, line.colourText),
    styleId: keep(body.styleId, line.styleId),
    colourwayId: body.styleId !== undefined && body.colourwayId === undefined && body.styleId !== line.styleId ? null : keep(body.colourwayId, line.colourwayId),
    garmentType: keep(body.garmentType, line.garmentType),
    quantity: toMtm ? null : keep(body.quantity, line.quantity),
    byPerson: kind === 'MADE_TO_MEASURE' ? true : keep(body.byPerson, line.byPerson),
    sizes: toMtm ? [] : (body.sizes ?? sizesOf(line)),
    note: keep(body.note, line.note),
  }
  const { catalogue, mtm } = await customFactsOf(writer, row, [next.styleId])
  if (next.kind === 'MADE_TO_MEASURE' && !mtm.open) throw mtmClosed()
  // The shape always; against today's catalogue and garment types only what this change asks (a style that stopped being sold, or a
  // garment type no longer offered, stays a problem of the line to fix, never a refusal of an unrelated change).
  const styleAsked = body.styleId !== undefined || body.colourwayId !== undefined
  const issues = checkCustomLine(next, catalogue, mtm, 'body', writer.door).filter((issue) => (styleAsked || !/\/(styleId|colourwayId)$/.test(issue.path)) && (body.garmentType !== undefined || !issue.path.endsWith('/garmentType')))
  if (issues.length > 0) throw new ValidationError(issues[0]!.message, issues)
  // owr-s1-f4s (F4, owr-b-78 parity; the lead 12-05): a described line given its product (the office's sheet, the Lines tab) keeps its
  // leather — the new style's MATERIAL value of its material choice's name, or none — in the SAME update as the product, through b-78's
  // ONE resolver (choice-leather.ts) and only for a style of the customer's catalogue today. Untouched when neither the choices nor the
  // style change; no style: none.
  const styleChanged = body.styleId !== undefined && body.styleId !== line.styleId
  const styleNow = next.styleId ?? null
  const leather =
    body.choices === undefined && !styleChanged
      ? undefined
      : styleNow !== null && catalogue.styles.has(styleNow)
        ? await writer.inTenant((db) => choiceLeatherOf(db, { styleId: styleNow, choices: body.choices !== undefined ? body.choices : line.choices }))
        : null
  await onEdit(writer, { draft: 'portalOrdering.changeCustomLine', sent: SENT_LINE_CHANGED_ACTION }, row, body.version, { requestId, lineId, ...body }, idempotencyKey, async (tools) => {
    const { tx, now } = tools
    const current = await ownCustomLine(tx, row, lineId)
    if (current.byPerson && next.byPerson === false) {
      const roster = await tx.portalOrderRequestPerson.findMany({ where: { lineId }, select: PERSON_COLUMNS })
      if (roster.some((person) => !isBlankPerson(person))) throw new InvalidStateError(`Line ${current.seq} has its people: take them off before it stops being by person.`, `La riga ${current.seq} ha i nomi delle persone: prima toglieteli, poi la riga può tornare senza nomi.`)
      // s2-sent-lines: people counted but never filled in (a number typed on a made-to-measure row) go with it, as in the grid's write (rows.ts).
      if (roster.length > 0) {
        await tx.portalOrderRequestPerson.deleteMany({ where: { id: { in: roster.map((person) => person.id) }, lineId } })
        if (row.status === 'SENT') tools.audit({ action: SENT_PEOPLE_CHANGED_ACTION, recordType: 'PortalOrderRequest', recordId: row.id, companyId: row.companyId, before: { lineId, seq: current.seq, people: roster.length }, after: { lineId, seq: current.seq, people: 0, afterSend: true } })
      }
    }
    if (body.sizes !== undefined || toMtm) {
      await tx.portalOrderRequestSize.deleteMany({ where: { lineId } })
      const asked = toMtm ? [] : (body.sizes ?? [])
      if (asked.length > 0) await tx.portalOrderRequestSize.createMany({ data: asked.map((ask) => ({ id: newId(), partyId: row.partyId, lineId, size: ask.size.trim(), quantity: ask.quantity, createdById: writer.userId, createdAt: now, updatedAt: now })) })
    }
    const data = customLineData(next)
    const own = body.brandUnitPrice !== undefined ? { brandUnitPrice: body.brandUnitPrice } : {} // B-CP-076: absent keeps it, null clears it
    await tx.portalOrderRequestLine.update({ where: { id: lineId }, data: { kind: next.kind /* od-s s.4 */, ...data, ...own, ...(leather !== undefined ? { materialValueId: leather } /* owr-s1-f4s */ : {}), version: { increment: 1 } }, select: { id: true } })
    await writeChoices(tx, lineId, body.choices) // od-s s.4: absent keeps them, null or [] clears them
    tools.audit({
      recordType: 'PortalOrderRequest',
      recordId: row.id,
      companyId: row.companyId,
      before: { lineId, ...customLineData(current), sizes: sizesOf(current), brandUnitPrice: markMoney('price', priceOrNull(current.brandUnitPrice)) /* B-CP-076 */ },
      after: { lineId, ...data, sizes: next.sizes ?? [], brandUnitPrice: markMoney('price', body.brandUnitPrice === undefined ? priceOrNull(current.brandUnitPrice) : body.brandUnitPrice) /* B-CP-076 */ },
    })
    return null
  })
  return requestView(writer, (await ownRequest(writer, requestId))!)
}

/** The draft's by-person line for its people (made to measure open for a made-to-measure line), or a refusal in words. */
async function rosterLine(writer: DraftWriter, row: RequestRow, lineId: string): Promise<LineRow> {
  const line = await writer.scoped((client) => ownLine(client, row, lineId))
  if (!line.byPerson) {
    const words = PEOPLE_WORDS.NOT_BY_PERSON[writer.locale]
    throw new DomainError('invalid_state', words, [{ path: 'refusal/NOT_BY_PERSON', message: words }])
  }
  if (line.kind === 'MADE_TO_MEASURE' && !(await writer.inTenant((db) => madeToMeasureOf(db, row.companyId, row.partyId))).open) throw mtmClosed()
  return line
}

/**
 * The person's shape (400) and its sheet: a measurement sheet of this very draft (another draft's, another customer's: not found).
 * od-s s.2: the office names a sheet only with sales.measurements.view over the customer (body data; else 403 in words).
 */
async function checkPerson(writer: DraftWriter, row: RequestRow, person: PersonInput, at: string): Promise<void> {
  const issues = personShapeProblems(person).map((message) => ({ path: at, message }))
  if (issues.length > 0) throw new ValidationError(issues[0]!.message, issues)
  const fileId = personRow(person).measurementFileId
  if (fileId !== null) {
    if (writer.door === 'office' && !can(writer.actor, SALES_MEASUREMENTS_VIEW, { companyId: row.companyId, partyId: row.partyId })) throw new ForbiddenError(OFFICE_DRAFT_WORDS.SHEET_HELD.en, OFFICE_DRAFT_WORDS.SHEET_HELD.it)
    const lineIds = (await writer.scoped((client) => readLines(client, [row.id]))).map((line) => line.id)
    if (!(await writer.scoped((client) => isDraftSheet(client, row, lineIds, fileId)))) throw new NotFoundError('File not found.', 'Il file non si trova.') // W-CP-3
  }
}

export async function addPeople(writer: DraftWriter, requestId: string, lineId: string, body: { readonly version: number; readonly people: readonly PersonInput[] }, idempotencyKey?: string) {
  const row = await ownDraft(writer, requestId)
  await rosterLine(writer, row, lineId)
  for (const [index, person] of body.people.entries()) await checkPerson(writer, row, person, `body/people/${index}`)
  await onDraft(writer, 'portalOrdering.addPeople', row, body.version, { requestId, lineId, people: body.people.length }, idempotencyKey, async (tools) => {
    const { tx, now } = tools
    const roster = await tx.portalOrderRequestPerson.findMany({ where: { lineId }, select: { seq: true } })
    if (roster.length + body.people.length > PEOPLE_LIMITS.perLine) {
      const words = PEOPLE_WORDS.TOO_MANY[writer.locale]
      throw new DomainError('conflict', words, [{ path: 'refusal/TOO_MANY', message: words }])
    }
    let seq = roster.reduce((max, person) => Math.max(max, person.seq), 0)
    const ids: string[] = []
    for (const person of body.people) {
      const id = newId()
      seq += 1
      await tx.portalOrderRequestPerson.create({ data: { id, partyId: row.partyId, requestId: row.id, lineId, seq, ...personRow(person), createdById: writer.userId, createdAt: now, updatedAt: now }, select: { id: true } })
      ids.push(id)
    }
    // Who of the party added them and how they are measured; never the names (personal data stays in its own rows).
    tools.audit({ recordType: 'PortalOrderRequest', recordId: row.id, companyId: row.companyId, after: { lineId, people: ids, measureBy: body.people.map((person) => person.measureBy) } })
    return null
  })
  return requestView(writer, (await ownRequest(writer, requestId))!)
}

async function ownPerson(db: Reader, lineId: string, personId: string): Promise<PersonRow> {
  const person = isUuid(personId) ? await db.portalOrderRequestPerson.findFirst({ where: { id: personId, lineId }, select: PERSON_COLUMNS }) : null
  if (!person) throw new NotFoundError('Person not found.', 'La persona non si trova.')
  return person
}

export async function changePerson(
  writer: DraftWriter,
  requestId: string,
  lineId: string,
  personId: string,
  body: { readonly version: number; readonly name?: string | undefined; readonly number?: string | null | undefined; readonly measureBy?: PersonInput['measureBy'] | undefined; readonly size?: string | null | undefined; readonly measurementFileId?: string | null | undefined; readonly note?: string | null | undefined },
  idempotencyKey?: string,
) {
  const row = await ownDraft(writer, requestId)
  await rosterLine(writer, row, lineId)
  const person = await writer.scoped((client) => ownPerson(client, lineId, personId))
  const measureBy = body.measureBy ?? person.measureBy
  // A new way of being measured starts from its own field (the other one is dropped: personRow keeps only the field of its way).
  const next: PersonInput = {
    name: body.name ?? person.name,
    number: body.number === undefined ? person.number : body.number,
    measureBy,
    size: body.size === undefined ? (measureBy === person.measureBy ? person.size : null) : body.size,
    measurementFileId: body.measurementFileId === undefined ? (measureBy === person.measureBy ? person.measurementFileId : null) : body.measurementFileId,
    note: body.note === undefined ? person.note : body.note,
  }
  await checkPerson(writer, row, next, 'body')
  await onDraft(writer, 'portalOrdering.changePerson', row, body.version, { requestId, lineId, personId, ...body }, idempotencyKey, async (tools) => {
    const current = await ownPerson(tools.tx, lineId, personId)
    await tools.tx.portalOrderRequestPerson.update({ where: { id: personId }, data: { ...personRow(next), version: { increment: 1 } }, select: { id: true } })
    tools.audit({ recordType: 'PortalOrderRequest', recordId: row.id, companyId: row.companyId, before: { lineId, personId, measureBy: current.measureBy }, after: { lineId, personId, measureBy: next.measureBy } })
    return null
  })
  return requestView(writer, (await ownRequest(writer, requestId))!)
}

export async function removePerson(writer: DraftWriter, requestId: string, lineId: string, personId: string, version: number, idempotencyKey?: string) {
  const row = await ownDraft(writer, requestId)
  await writer.scoped((client) => ownLine(client, row, lineId))
  await onDraft(writer, 'portalOrdering.removePerson', row, version, { requestId, lineId, personId, version }, idempotencyKey, async (tools) => {
    const person = await ownPerson(tools.tx, lineId, personId)
    await tools.tx.portalOrderRequestPerson.delete({ where: { id: personId }, select: { id: true } })
    tools.audit({ recordType: 'PortalOrderRequest', recordId: row.id, companyId: row.companyId, before: { lineId, personId, seq: person.seq }, after: { personId: null } })
    return null
  })
  return requestView(writer, (await ownRequest(writer, requestId))!)
}
// ---- end B-CP-075

export type { RequestRow }
export { sizesOf }

// ---- owb-po-lms2 (LOOK MATCH: the New order window's and the request page's Lines) -------------------------------------------
/**
 * Each draft line's small picture — the SAME read and rule as the portal order record's `lines[i].picture` (lms1; B-SA-046d's shape):
 * the colourway's own picture, else the style's main, of a style of this customer's own label or of our own collection only, through
 * the content wall (product/images/small-pictures portalLinePictureFiles, read in the tenant's scope for the draft's party), and only
 * the SMALL preview's address, presigned as the tenant's system (never the original, never a priced, size or office-only file). A
 * line naming no style has none; a custom line naming its style without a colourway: the style's main (its own id stands in for the
 * colourway, which no picture names). Both doors read the same.
 */
async function linePicturesOf(writer: DraftWriter, partyId: string, lines: readonly { readonly id: string; readonly styleId: string | null; readonly colourwayId: string | null }[]): Promise<Map<string, { small: { url: string; expiresAt: string } | null } | null>> {
  const wanted = lines.flatMap((line) => (line.styleId ? [{ id: line.id, styleId: line.styleId, colourwayId: line.colourwayId ?? line.styleId }] : []))
  if (wanted.length === 0) return new Map()
  const files = await writer.inTenant((client) => portalLinePictureFiles(client, partyId, wanted))
  const addresses = files.size > 0 ? await smallAddresses(linePictureCaller(writer.request)(writer.tenantId), [...files.values()]) : new Map<string, { url: string; expiresAt: string }>()
  return new Map(
    wanted.map((line) => {
      const file = files.get(linePictureKey(line))
      return [line.id, file ? { small: addresses.get(file.id) ?? null } : null] as const
    }),
  )
}
// ---- end owb-po-lms2
