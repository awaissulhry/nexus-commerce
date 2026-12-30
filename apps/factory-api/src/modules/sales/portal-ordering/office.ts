import type { Prisma } from '@nexus/factory-db'
import { DISCARD_WORDS } from '@nexus/factory-domain/sales/portal-ordering/discard'
import { dropEmptyRowsInCommand, filledByMap, valuedLines } from './empty-rows' // s2-grid (N3)
import { inWords, ForbiddenError, InvalidStateError, NotFoundError, ValidationError, wordsOfRefusal } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { anyOf, can, NO_ROWS, scopeWhere } from '@nexus/factory-domain/core/permissions'
import { toUtcIso, type BusinessDate } from '@nexus/factory-domain/core/time'
import { asMoney, markMoney, type Money } from '@nexus/factory-domain/money/marked'
import { ORDERS_MANAGE, ORDERS_VIEW, ORDERS_VIEW_OWN } from '@nexus/factory-domain/sales/orders/permissions'
// od-s s.3: Make style draft on a draft or a sent request (the style library's right; at most 50 per request).
import { PRODUCT_STYLES_MANAGE } from '@nexus/factory-domain/product/styles/permissions'
import { STYLE_DRAFTS_MAX } from '@nexus/factory-domain/sales/inquiries/rules'
import { decisionProblem, refuseReasonProblem, type AcceptAs, type DraftLaterPart } from '@nexus/factory-domain/sales/portal-ordering/office'
import { readThisPrice, draftTotals, headerProblems, lineAmount, lineProblems, piecesOfSizes, priceShown, REQUEST_STATUS_WORDS, type RequestSource, type RequestStatus } from '@nexus/factory-domain/sales/portal-ordering/rules'
import { QUOTES_MANAGE } from '@nexus/factory-domain/sales/quotes/permissions'
import { samePrice } from '@nexus/factory-domain/pricing/agreed'
import type { PriceFrom } from '@nexus/factory-domain/sales/order-price/rules'
import { priceText } from '@nexus/factory-domain/sales/quotes/quotes'
import { answeredBefore, command, COMMAND_SETTINGS, runCommand, type CommandCaller } from '../../../core/command'
import { actorOf, type OfficeContext } from '../../../core/context'
import { serverClock, type Clock } from '../../../core/time'
import type { AboutOrder } from '../confirm/will-wait'
import { kitCheckOf, makeManualOrderInCommand, planManualOrder, shapeOfPlan, type ManualOrderBody } from '../orders/manual'
import { whatItWaitsFor } from '../orders-depth/approval'
import { pricesAskedOf } from '../order-price/facts'
import { PRICE_TO_FOLLOW } from '../orders/pricing'
import { officeSees } from '../../brand-privacy/facts' // N22 (session 6)
import { lineAddressFor, personHidden, refFor, typedFor } from '../../brand-privacy/mask' // N22
import { wordsWithoutContacts } from '@nexus/factory-domain/threads/designer/no-contacts'
import { assertMay, assertSees, officeContextOf } from '../orders/access'
// owb- po2.4 (S2's ask; plan.md § 5 D R20): the designer reads the Draft and Sent orders it is on — S2's ONE rule, imported.
import { ownOrdersOf } from '../orders/on-the-order'
import { duplicateInto, type Dropped } from '../quotes/duplicate'
import { addressIdsOfRequest, addressUnreadError, approveReadAddresses, waitingAddresses } from './address-check'
import { factsOf, factsOfLine, readCatalogue, type CustomerCatalogue } from './catalogue'
// owr-s4-1 (S4's price swap, S2's yes 2026-11-30): the office reads a request line's ONE price (its leather, the pieces of its key).
import { requestLinePricesOf } from '../../pricing/portal'
import { dayText, iso, lockRequest, priceOrNull, readDraftFiles, readLines, readRequest, REQUEST_COLUMNS, type DraftFileRow, type LineRow, type Reader, type RequestRow } from './store'
import { catalogueLines, isCatalogueLine, ownWordsOf } from './store' // B-CP-005
// B-CP-071 (customer page plan D10): the office reads drafts read-only, per customer.
import { THREADS_READ } from '@nexus/factory-domain/auth/permissions/catalogue'
import { grainPermission } from '@nexus/factory-domain/auth/grains/grains'
import { mayOpenPriced, seesPrices } from '@nexus/factory-domain/files/priced' // s2-request-files
import type { Actor } from '@nexus/factory-domain/core/permissions'
import { mayOnThread } from '../../../platform/threads/records'
// B-CP-072: a draft's files by part; a measurement sheet is named only with sales.measurements.view.
import { draftFilesByPart } from '@nexus/factory-domain/sales/portal-ordering/draft-files'
import { SALES_MEASUREMENTS_VIEW } from '@nexus/factory-domain/sales/measure-link/permissions'
// B-CP-075: the lines of the customer's own kinds, their people, the parts it sends later, who saved it last.
import { customLineFactsOf, customLineView, isCustomLine, madeToMeasureOf, piecesOfLine, problemView, readsPeople, sheetLinesOf, sheetNamesOf, sheetsOnTheOrder, type MadeToMeasure } from './people'
import { customLineProblems } from '@nexus/factory-domain/sales/portal-ordering/rules'
import { readPeople, type PersonRow } from './store'
import { gridFieldsOf } from './store' // s2-grid
import { layoutView } from './grid-schemas' // s2-grid
// B-CP-077: the accept's line map (a described or made-to-measure line made into style lines), its checks, the logos' carry.
import { DomainError, saidOf, type Issue } from '@nexus/factory-domain/core/errors'
import { ACCEPT_WORDS, acceptPlanOf, completeLine, lineMapOf, orderFullProblem, type AcceptLineFacts, type AcceptLineMapEntry, type AcceptMapEntry, type AcceptPlan, type PlannedLine } from '@nexus/factory-domain/sales/portal-ordering/office'
import type { CommandTx } from '../../../core/command'
import { processFiles, type FilesRuntime } from '../../../platform/files/service'
import { lineTarget } from '../quotes/lines'
import { carryArtwork, moveRequestFiles, sheetsOnOrder, type CarriedArtwork } from './accept-artwork' // s2-lines-tabs: an order takes the files themselves
import type { MovedFile } from '../../../platform/files/move-record'
// B-CP-076 (customer page plan 11 §1.3 D3): "Your price" in the draft, its value, and its carry onto the order (cp-2b's store).
import { newId } from '@nexus/factory-domain/core/ids'
import { brandPricesOfAccept, draftValueOf } from '@nexus/factory-domain/sales/portal-ordering/office'
import { announceBrandPrices, auditBrandPrice, brandPriceAuditView, type PricedOrder } from '../brand-prices/store'
import { ownPriceView } from './people'
// od-s s.4 (order start): Still open on the office's drafts; Confirm = send (if still a draft) + the accept, in ONE command.
import type { ConfirmTyped, StillOpen } from '@nexus/factory-domain/sales/portal-ordering/still-open'
import { confirmHeldWords } from '@nexus/factory-domain/sales/portal-ordering/still-open'
import { agreedOrListPrices } from '../../pricing/agreed-or-list'
import { agreedOnBasis, vatOnTopOf } from '../../pricing/on-basis'
import { priceBasisOf } from '@nexus/factory-domain/sales/quotes/quotes'
import type { PriceBasis } from '@nexus/factory-domain/tax/vat-summary'
import { quotePartyOf } from '../quotes/store'
import { companyLanguageOf } from '../../product/style-texts/texts'
import { languageOfParty } from '../../../platform/portal/product-name'
import { choicesOf } from '@nexus/factory-domain/sales/portal-ordering/choices'
import { materialOf } from '@nexus/factory-domain/sales/portal-ordering/line-moves'
import { choiceLeatherOf, requestLineLeathersOf, withoutLeather } from './choice-leather' // owr-b-78: an older line's leather from its material choice; owr-b-83 (F16, S7): its name
import { draftStillOpen, peopleSizesOf, shipToInUseOf } from './people'
import { sendProblems } from './requests'
import { allocateNumber } from '../../../platform/numbering/allocate'
import type { CommandTools } from '../../../core/command'
// owb- po1.5 (order workflow): the customer's own columns go with the order at Confirm.
import { carryOwnColumns } from '../own-columns/carry'
import { requestMadeInCommand } from '../inquiries/order' // owr-s2-ov1c (BLOCKS A3): the request a draft came from, ORDERED (or QUOTED) at Confirm
// owr-s2-ov2a (BLOCKS A8, A9, A12 + S4's A20 / A21; the override kit): the Confirm's checks, asked in ONE 409 before anything is written.
import { joinedCheck, overrideIssues, overrideOutcome, OVERRIDE_REASON, type CheckResult, type OverrideInput } from '@nexus/factory-domain/core/overrides'
import { addressesUnread, addressInFull, type AddressRead, type AddressShown } from '@nexus/factory-domain/parties/address-approval'
import { lineShipToOf, type LineShipTo } from '@nexus/factory-domain/sales/portal-ordering/grid'
import { confirmSendChecks, dateClearedWords, MTM_AS_ORDER, mtmAsOrderCheck } from '@nexus/factory-domain/sales/portal-ordering/office'
import type { Words } from '@nexus/factory-domain/sales/change-requests/rules' // s2-lines-tabs: the answer's warnings in both languages
import { isIssueList } from '@nexus/factory-domain/sales/quotes/quotes'
import { passChecks } from '../../../platform/overrides/overrides'
import { readyForFirstOrder, targetStopIssues } from '../line-checks/target-overrides'
// owr-s2-ov2b (BLOCKS A11, A13): a row with its count and not every size is an order line whose sizes follow (SIZES_TO_FOLLOW).
import { countedRow, countOfRow } from '@nexus/factory-domain/sales/portal-ordering/office'
import { SIZES_TO_FOLLOW, SIZES_TO_FOLLOW_WORDS } from '@nexus/factory-domain/sales/orders/sizes-to-follow'

// s2-lines-tabs (session 2 PR 3, the Owner's plan D3, D7, N8, N13): an Other row made a new product, a colour added, a size in words.
import type { SentAcceptMapEntry } from '@nexus/factory-domain/sales/portal-ordering/office'
import { linesOnScale, type SizePick, type SizeQuestion } from '@nexus/factory-domain/sales/other-products/planned-sizes'
import { COLOUR_NAME_MAX, OTHER_PRODUCT_WORDS } from '@nexus/factory-domain/sales/other-products/rules'
import { SIZE_NOT_NAMED, sizeToPickCheck } from '@nexus/factory-domain/sales/other-products/size-not-named'
import { OPTION_NOT_PICKED, optionToPickCheck, type OptionPick, type OptionQuestion } from '@nexus/factory-domain/sales/portal-ordering/option-picks'
import { optionQuestionsOf, pickedFor } from './option-questions'
import { assertBrandWall, makeOtherProductsInCommand, makesOther, type MadeFor, type MadeTarget, type NewProductInput, type WantedTarget } from '../other-products/make'
import { completeDesignsInCommand, designsToComplete, type DesignRow } from '../other-products/own-design'
import { sizeFactsOf } from '../other-products/sizes'
import { companyDay } from '../../../core/zones'
import { groupToday } from '../../../core/today'
import { sizeShown } from '@nexus/factory-domain/product/sizes/shown'

/**
 * The office's side of portal order requests (B-W2b-190, SAL-074; design home.approvals, sales.orders "the request waits
 * there as Requested"). Office sessions over the requests' company and customer (orders.view to see, orders.manage to
 * decide; quotes.manage too for a quote), like the sales orders.
 *
 *   GET  /sales/order-requests?status=&partyId=&q=      the requests customers sent; B-CP-071: status=DRAFT lists ONE
 *                                                       customer's drafts (partyId required: "Drafts are listed per
 *                                                       customer"; a customer out of reach: "Customer not found.")
 *   GET  /sales/order-requests/:requestId               one request: the customer, who sent it, the lines and sizes
 *                                                       with the price the customer was shown and the list price today,
 *                                                       what changed since (a style no longer sold, a size not offered),
 *                                                       the decision
 *   POST /sales/order-requests/:requestId/accept        as=ORDER: the order through the sales orders' own manual create
 *                                                       (prices again: the list price today, or the one the office types
 *                                                       per line), then ACCEPTED naming it — one command. as=QUOTE: a new
 *                                                       quote of its lines (the quotes' own copy: list prices today, sizes
 *                                                       still offered; what it left out is named), ACCEPTED naming it
 *   POST /sales/order-requests/:requestId/refuse        REFUSED with the reason (the customer reads it)
 *
 * B-CP-077 (customer page plan C5, 12 §9 B-CP-062): a request with described or made-to-measure lines is accepted once the office
 * maps each to the style line(s) it is made into (`map`: style, colourway, sizes — else the request's own when it has them — and,
 * for an ORDER, maybe a price); until then the accept is held in words. A made-to-measure line is accepted as a QUOTE (GATE-MTM
 * is off: today's made-to-measure rule) — owr-s2-ov2a (BLOCKS A12): or as an ORDER with its MTM_AS_ORDER passed with a reason, a style
 * line by its people's base sizes; its people stay on the request (the quote or order links it). The command keeps ONE map, request
 * line → order (or quote) line(s), by id: the answer's `made.lines` and the accept's audit carry it; the customer's logos follow it
 * onto the lines made (./accept-artwork.ts).
 *
 * B-CP-076 (customer page plan 11 §1.3 D3; review E3, B4): the customer's own price per line ("Your price", price grain) is read
 * with each line, counted in the draft's checklist (part 6, price holders only) and its value (`draftValueAmount`); accepted as
 * an ORDER, the same command writes it onto the order by the line map (OrderBrandPrice, source PORTAL, audited under
 * OrderBrandPrice with the order as its record: brand-prices/store.ts); a QUOTE takes nothing (the order made later offers the
 * take-over). The accept itself needs no price key (a Sales worker without prices accepts at the list prices).
 *
 * A decision moves the request from SENT once (its version is the guard; the database allows nothing else), with its
 * audit row and portal_order_request.accepted / .refused. The sales-order state machine is the sales orders' own.
 *
 * B-CP-071 (customer page plan D10, K9 reversed): the office READS a customer's draft from its first save — the list of one
 * customer's drafts (who started it and who changed it last, the first line as its title, counts, the checklist, its
 * conversation), and the draft itself read-only (accept and refuse held: "This is still the customer's draft: it is decided once
 * they send it."). A draft is never in Incoming, Home › Approvals or "waits on us"; part 6 "Your price" is counted only for a reader
 * with the price grain (review B4).
 * B-CQ-033 (customer page › Quotes & incoming, settle C3): made true — a draft IS counted in exactly one place, as the customer's
 * writing: the before-order group WRITING ("Customer is writing N", GET /sales/before-order/counts, orders.view over the customer,
 * the same scope as this list). It never counts in TO_ANSWER, in the tab badge or in any Incoming tile.
 */

const LIST_MAX = 200
const SCOPE = { company: 'companyId', party: 'partyId' } as const

/**
 * owb- po2.4 (R20): the requests a list shows — orders.view's scope, OR, for a reader with an own-orders-only grant (the Factory
 * designer), the requests it is on within orders.view.own's scope — IN SQL, before the list is cut (S2's `ownOrdersOf`).
 */
async function seenRequestsWhere(caller: CommandCaller, context: OfficeContext): Promise<Prisma.PortalOrderRequestWhereInput> {
  const actor = actorOf(context)
  const viewed = scopeWhere(actor, ORDERS_VIEW, SCOPE)
  const own = await caller.withClient((client) => ownOrdersOf(client, context))
  if (!own) return viewed as Prisma.PortalOrderRequestWhereInput
  const ownScope = scopeWhere(actor, ORDERS_VIEW_OWN, SCOPE)
  const mine = ownScope === NO_ROWS || own.requestIds.length === 0 ? NO_ROWS : { AND: [ownScope, { id: { in: [...own.requestIds] } }] }
  return anyOf([viewed, mine]) as Prisma.PortalOrderRequestWhereInput
}
/** od-fx9 (walk W-25): the customer's name as office record bands show it — its trade name, else its legal name. */
const nameOfParty = (party: { readonly legalName: string; readonly tradeName: string | null } | null | undefined): string => party?.tradeName ?? party?.legalName ?? ''

type NameOn = (row: Pick<RequestRow, 'id' | 'companyId' | 'partyId'>, userId: string | null) => string | null

/** Who did it, by name. To a designer who may not write to the customer, a person of the customer is the customer (brand-privacy/mask.ts personHidden). */
async function namesOf(caller: CommandCaller, actor: Actor, userIds: readonly (string | null)[]): Promise<NameOn> {
  const ids = [...new Set(userIds.filter((id): id is string => id !== null))]
  const rows = ids.length === 0 ? [] : await caller.withClient((client) => client.user.findMany({ where: { id: { in: ids } }, select: { id: true, displayName: true, party: { select: { legalName: true, tradeName: true } } } }))
  const people = new Map(rows.map((person) => [person.id, person]))
  return (row, userId) => {
    const person = userId === null ? undefined : people.get(userId)
    if (!person) return null
    return person.party && personHidden(actor, row, row.id) ? nameOfParty(person.party) : person.displayName
  }
}

export async function listOfficeRequests(caller: CommandCaller, query: { readonly status: RequestStatus | 'OPEN' | 'ALL'; readonly partyId?: string | undefined; readonly q?: string | undefined }) {
  const context = officeContextOf(caller)
  if (query.status === 'DRAFT') return listDrafts(caller, context, query.partyId, query.q) // B-CP-071
  const scope = await seenRequestsWhere(caller, context) // owb- po2.4 (R20)
  const q = query.q?.trim()
  const status: Prisma.PortalOrderRequestWhereInput = query.status === 'OPEN' ? { status: 'SENT' } : query.status === 'ALL' ? { status: { not: 'DRAFT' } } : { status: query.status }
  const rows = await caller.withClient((client) =>
    client.portalOrderRequest.findMany({
      where: { AND: [scope, status, ...(query.partyId ? [{ partyId: query.partyId }] : []), ...(q ? [{ OR: [{ number: { contains: q, mode: 'insensitive' as const } }, { customerRef: { contains: q, mode: 'insensitive' as const } }] }] : [])] },
      select: { ...REQUEST_COLUMNS, decidedById: true },
      orderBy: [{ sentAt: 'asc' }, { id: 'asc' }],
      take: LIST_MAX,
    }),
  )
  const lines = await caller.withClient((client) => readLines(client, rows.map((row) => row.id)))
  const people = await caller.withClient((client) => readPeople(client, rows.map((row) => row.id))) // B-CP-075: a by-person line's pieces
  const parties = await caller.withClient(async (client) => new Map((await client.party.findMany({ where: { id: { in: [...new Set(rows.map((row) => row.partyId))] } }, select: { id: true, code: true, legalName: true, tradeName: true } })).map((row) => [row.id, row])))
  const names = await namesOf(caller, actorOf(context), rows.map((row) => row.sentById))
  return {
    requests: rows.map((row) => {
      const own = lines.filter((line) => line.requestId === row.id)
      const totals = draftTotals(own.map((line) => ({ sizes: line.sizes, unitPriceShown: priceOrNull(line.unitPriceShown), pieces: piecesOfLine(line, people) /* B-CP-075 */ })), true)
      return {
        id: row.id,
        number: row.number,
        status: row.status as RequestStatus,
        source: row.source as RequestSource,
        party: { id: row.partyId, code: parties.get(row.partyId)?.code ?? '', name: nameOfParty(parties.get(row.partyId)) }, // od-fx9
        customerRef: refFor(actorOf(context), row, row.customerRef),
        requestedDate: dayText(row.requestedDate),
        sentAt: iso(row.sentAt),
        sentBy: names(row, row.sentById),
        decidedAt: iso(row.decidedAt),
        lines: totals.lines,
        pieces: totals.pieces,
        netShown: asMoney('price', totals.net),
        currency: row.currency,
        salesOrderId: row.salesOrderId,
        quoteId: row.quoteId,
        version: row.version,
        draft: null, // B-CP-071: a sent request is no draft
      }
    }),
  }
}

// ---- B-CP-071 (D10): a customer's drafts, read-only ----------------------------------------------------------------------------

/** The draft's facts the office reads (a sent request has none). */
interface DraftView {
  readonly startedBy: string | null
  readonly startedAt: string
  readonly lastEditedBy: string | null
  readonly lastEditedAt: string
  /** The first line's style ("JKT-100 Racing jacket"); null: no line yet ("Untitled draft"). */
  readonly title: string | null
  /** The people of its roster (B-CP-075). */
  readonly people: number
  readonly later: DraftLaterPart[]
  /** Its conversation, for a reader of its thread (null: not one). */
  readonly thread: { readonly messages: number; readonly lastAt: string | null; readonly designerAsked: boolean } | null
  /** What holds its send today (the office's reading: a price change is the customer's to accept). */
  readonly problems: ReturnType<typeof problemView>[] // B-CP-075: + the part of the checklist and the person
  /** B-CP-072: its logos, references and measurement sheets; a sheet is named only for a reader with sales.measurements.view. */
  readonly files: Record<'logos' | 'references' | 'sheets', OfficeDraftFile[]>
  /** B-CP-076 (review B4): its value at the prices on it (minor units; price grain: null for a reader without it). */
  readonly draftValueAmount: Money<'price', number | null> // B-CP-076 (end-check fix): the price grain, as the contract marks it
  // ---- od-s s.4 (lead addition B): the "Continue a draft" facts — Still open items not decided yet, whether the order still needs
  // one (the Confirm window asks it), who saved it last from the office's side (a customer's person or a colleague, named), when.
  readonly openCount: number
  readonly confirmHeld: boolean
  readonly savedBy: { readonly who: 'YOU' | 'COLLEAGUE' | 'FACTORY'; readonly name: string | null }
  readonly savedAt: string
}

/** B-CP-072: a draft's file as the office reads it; `locked`: a measurement sheet this reader may not open (no name). */
interface OfficeDraftFile {
  readonly id: string
  readonly lineId: string | null
  readonly originalName: string | null
  readonly kind: string
  readonly sizeBytes: number
  readonly status: string
  readonly locked: boolean
}

const officeFileOf = (file: DraftFileRow & { readonly lineId: string | null }, locked: boolean): OfficeDraftFile => ({ id: file.id, lineId: file.lineId, originalName: locked ? null : file.originalName, kind: file.kind, sizeBytes: file.sizeBytes, status: file.status, locked })

/** The newest change of each draft by its customer (the audit's portal rows): who, and when. */
async function lastEditors(caller: CommandCaller, ids: readonly string[]): Promise<Map<string, { actorId: string; at: Date }>> {
  if (ids.length === 0) return new Map()
  const rows = await caller.withClient((client) =>
    (client as Prisma.TransactionClient).$queryRaw<{ recordId: string; actorId: string; at: Date }[]>`
      SELECT DISTINCT ON (a."recordId") a."recordId"::text AS "recordId", a."actorId"::text AS "actorId", a."at"
        FROM "AuditLog" a
       WHERE a."recordType" = 'PortalOrderRequest' AND a."recordId" = ANY(${[...ids]}::uuid[]) AND a."audience" = 'PARTNER'
       ORDER BY a."recordId", a."at" DESC, a."id" DESC`,
  )
  return new Map(rows.map((row) => [row.recordId, { actorId: row.actorId, at: row.at }]))
}

// ---- od-s s.4 (lead addition B): who saved a draft, from the office's side, and its Still open count --------------------------------
/** YOU (the reader), COLLEAGUE (a person of the draft's customer), FACTORY (another office person) — the office names each. */
async function savedByOffice(caller: CommandCaller, readerId: string, userIds: readonly (string | null)[]): Promise<(partyId: string, userId: string | null) => DraftView['savedBy']> {
  const ids = [...new Set(userIds.filter((id): id is string => id !== null && isUuid(id)))]
  const users = ids.length === 0 ? new Map<string, { displayName: string; audience: string; partyId: string | null }>() : await caller.withClient(async (client) => new Map((await client.user.findMany({ where: { id: { in: ids } }, select: { id: true, displayName: true, audience: true, partyId: true } })).map((user) => [user.id, user])))
  return (partyId, userId) => {
    if (userId === null) return { who: 'COLLEAGUE', name: null }
    const user = users.get(userId)
    if (userId === readerId) return { who: 'YOU', name: user?.displayName ?? null }
    return { who: user?.audience === 'PARTNER' && user.partyId === partyId ? 'COLLEAGUE' : 'FACTORY', name: user?.displayName ?? null }
  }
}
const openFacts = (open: StillOpen): { readonly openCount: number; readonly confirmHeld: boolean } => ({ openCount: open.openCount, confirmHeld: open.confirmHeld })
// ---- end od-s s.4

/** The drafts' office facts (rows of ONE customer, any of its companies), one read per kind. */
async function draftViews(caller: CommandCaller, actor: Actor, rows: readonly RequestRow[], lines: readonly LineRow[], /* B-CP-075 */ people: readonly PersonRow[]): Promise<Map<string, DraftView>> {
  const out = new Map<string, DraftView>()
  if (rows.length === 0) return out
  const days = await caller.withClient((client) => groupToday(client, serverClock.now()))
  const ids = rows.map((row) => row.id)
  // B-CP-075: who saved it last is the draft's own column (lastEditedById); a draft saved before the column, its newest portal audit row.
  const editors = await lastEditors(caller, rows.filter((row) => row.lastEditedById === null).map((row) => row.id))
  const names = await namesOf(caller, actor, [...rows.map((row) => row.createdById), ...rows.map((row) => row.lastEditedById), ...[...editors.values()].map((entry) => entry.actorId)])
  const catalogues = new Map<string, CustomerCatalogue>()
  const mtms = new Map<string, MadeToMeasure>() // B-CP-075
  for (const companyId of new Set(rows.map((row) => row.companyId))) {
    // B-CP-005: the catalogue lines' styles (a described or made-to-measure line names no catalogue style). B-CP-075: + the styles
    // the customer's own lines name.
    const ofCompany = lines.filter((line) => rows.some((row) => row.id === line.requestId && row.companyId === companyId))
    const styleIds = [...catalogueLines(ofCompany).map((line) => line.styleId), ...ofCompany.filter(isCustomLine).flatMap((line) => (line.styleId ? [line.styleId] : []))]
    catalogues.set(companyId, await caller.withClient((client) => readCatalogue(client, { companyId, partyId: rows[0]!.partyId, day: days.of(companyId), styleIds })))
    mtms.set(companyId, await caller.withClient((client) => madeToMeasureOf(client, companyId, rows[0]!.partyId)))
  }
  const addressIds = [...new Set(rows.flatMap((row) => (row.shipToAddressId ? [row.shipToAddressId] : [])))]
  const addresses = new Map(addressIds.length === 0 ? [] : (await caller.withClient((client) => client.partyAddress.findMany({ where: { id: { in: addressIds } }, select: { id: true, status: true } }))).map((row) => [row.id, row.status]))
  // od-s s.4: the customers' default delivery addresses (a draft that names none uses it) and who saved each draft, by side.
  const partyIds = [...new Set(rows.map((row) => row.partyId))]
  const defaults = new Set((await caller.withClient((client) => client.partyAddress.findMany({ where: { partyId: { in: partyIds }, status: 'ACTIVE', isDefaultShipTo: true, kinds: { has: 'SHIP_TO' } }, select: { partyId: true } }))).map((row) => row.partyId))
  const savers = await savedByOffice(caller, officeContextOf(caller).actorId, rows.map((row) => row.lastEditedById ?? row.createdById))
  const threads = new Map(
    (await caller.withClient((client) => client.thread.findMany({ where: { recordType: 'PortalOrderRequest', recordId: { in: ids } }, select: { recordId: true, lastMessageAt: true, _count: { select: { messages: true } } } }))).map((row) => [row.recordId, row]),
  )
  const storedFiles = await caller.withClient((client) => readDraftFiles(client, ids, lines.map((line) => line.id))) // B-CP-072
  for (const row of rows) {
    const own = lines.filter((line) => line.requestId === row.id)
    const catalogue = catalogues.get(row.companyId)!
    const mtm = mtms.get(row.companyId)! // B-CP-075
    const scope = { companyId: row.companyId, partyId: row.partyId }
    const header = headerProblems({ requestedDate: dayText(row.requestedDate), shipToActive: row.shipToAddressId === null ? null : addresses.get(row.shipToAddressId) === 'ACTIVE', lineCount: own.length }, days.of(row.companyId))
    // B-CP-072/075: this draft's own files and its lines' (a sheet on a line stands for its roster).
    const lineIds = new Set(own.map((line) => line.id))
    const ofDraft = storedFiles.filter((file) => (file.recordType === 'PortalOrderRequest' ? file.recordId === row.id : lineIds.has(file.recordId)))
    const sheetLines = sheetLinesOf(ofDraft)
    const roster = people.filter((person) => person.requestId === row.id)
    // B-CP-005: the catalogue's checks for its own lines; the title is the first line's style, or a described or made-to-measure
    // line's own words. B-CP-075: the customer's own lines' problems too, in the draft's order.
    const problems = [
      ...header,
      ...[...own]
        .sort((a, b) => a.seq - b.seq)
        .flatMap((line) => (isCatalogueLine(line) ? lineProblems({ id: line.id, sizes: line.sizes, unitPriceShown: priceOrNull(line.unitPriceShown) }, factsOf(catalogue, line.styleId, line.colourwayId), false) : isCustomLine(line) ? customLineProblems(customLineFactsOf(line, roster, sheetLines, catalogue, mtm)) : [])),
    ]
    const head = own[0]
    const first = head && isCatalogueLine(head) ? catalogue.codes.get(head.styleId) : undefined
    const ownWords = head && !isCatalogueLine(head) ? ownWordsOf(head) : null
    // end B-CP-005
    const edited = editors.get(row.id)
    const thread = threads.get(row.id)
    // B-CP-072: a sheet locked for a reader without sales.measurements.view. s2-request-files: nothing is said of a priced file to a
    // reader without prices (./shown-files.ts; the checks above still count it).
    const files = draftFilesByPart(ofDraft.filter((file) => mayOpenPriced(file, seesPrices(actor))), row.id)
    const sheetsLocked = !can(actor, SALES_MEASUREMENTS_VIEW, scope)
    const later = [...row.laterParts] as DraftLaterPart[] // B-CP-075
    const seesPrice = can(actor, grainPermission('price'), scope) // B-CP-076 (review B4)
    // B-CP-075: who saved it last — the draft's own column, else (a draft saved before it) its newest portal audit row, else who started it.
    const editorId = row.lastEditedById ?? edited?.actorId ?? row.createdById
    out.set(row.id, {
      startedBy: names(row, row.createdById),
      startedAt: iso(row.createdAt)!,
      lastEditedBy: names(row, editorId),
      lastEditedAt: iso(row.lastEditedAt ?? row.updatedAt)!,
      title: row.subject === null && first ? `${first.code} ${first.name}`.trim() : typedFor(actor, scope, row.subject ?? ownWords), // B-CP-005: else the line's own words; od-s s.3: the subject first
      people: roster.length, // B-CP-075
      later, // B-CP-075
      thread: mayOnThread(actor, THREADS_READ, 'PortalOrderRequest', scope) ? { messages: thread?._count.messages ?? 0, lastAt: iso(thread?.lastMessageAt ?? null), designerAsked: false } : null,
      problems: problems.map(problemView), // B-CP-075: + the part and the person
      files: { logos: files.logos.map((file) => officeFileOf(file, false)), references: files.references.map((file) => officeFileOf(file, false)), sheets: files.sheets.map((file) => officeFileOf(file, sheetsLocked)) },
      // B-CP-076: each line at the price shown, else the customer's own, × its pieces — only for a price holder.
      draftValueAmount: asMoney('price', seesPrice ? draftValueOf(own.map((line) => ({ priceShown: isCatalogueLine(line) ? priceOrNull(line.unitPriceShown) : null, brandUnitPrice: priceOrNull(line.brandUnitPrice), pieces: piecesOfLine(line, roster) })), row.currency) : null),
      // od-s s.4 (lead addition B)
      ...openFacts(draftStillOpen(own, roster, row, row.shipToAddressId === null ? defaults.has(row.partyId) : addresses.get(row.shipToAddressId) === 'ACTIVE', days.of(row.companyId), undefined, sheetLines)),
      savedBy: savers(row.partyId, row.lastEditedById ?? row.createdById),
      savedAt: iso(row.lastEditedAt ?? row.updatedAt)!,
    })
  }
  return out
}

/**
 * GET /sales/order-requests?status=DRAFT&partyId=: ONE customer's drafts, newest change first — orders.view over the customer
 * (any of its companies), else "Customer not found." (a customer out of reach is as unknown as a wrong id); without a customer
 * the list is refused. B-CQ-033: counted only as the customer's writing (the before-order group WRITING = these rows), never as
 * waiting on us.
 */
async function listDrafts(caller: CommandCaller, context: OfficeContext, partyId: string | undefined, typed: string | undefined) {
  const actor = actorOf(context)
  if (!partyId) throw new ValidationError('Drafts are listed per customer.', [{ path: 'querystring/partyId', ...inWords('Drafts are listed per customer.', 'Le bozze si leggono un cliente alla volta.') }])
  const party = isUuid(partyId) ? await caller.withClient((client) => client.party.findUnique({ where: { id: partyId }, select: { id: true, code: true, legalName: true, tradeName: true } })) : null
  // owb- po2.4 (R20): orders.view over the customer, or orders.view.own (then only the drafts the reader is on: the scope below).
  if (!party || !(can(actor, ORDERS_VIEW, { partyId }) || can(actor, ORDERS_VIEW_OWN, { partyId }))) throw new NotFoundError('Customer not found.', 'Il cliente non si trova.')
  const scope = await seenRequestsWhere(caller, context)
  const q = typed?.trim()
  const rows = await caller.withClient((client) =>
    client.portalOrderRequest.findMany({
      where: { AND: [scope, { status: 'DRAFT', partyId }, ...(q ? [{ customerRef: { contains: q, mode: 'insensitive' as const } }] : [])] },
      select: { ...REQUEST_COLUMNS, decidedById: true },
      orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
      take: LIST_MAX,
    }),
  )
  const lines = await caller.withClient((client) => readLines(client, rows.map((row) => row.id)))
  const people = await caller.withClient((client) => readPeople(client, rows.map((row) => row.id))) // B-CP-075
  const drafts = await draftViews(caller, actor, rows, lines, people)
  return {
    requests: rows.map((row) => {
      const totals = draftTotals(lines.filter((line) => line.requestId === row.id).map((line) => ({ sizes: line.sizes, unitPriceShown: priceOrNull(line.unitPriceShown), pieces: piecesOfLine(line, people) /* B-CP-075 */ })), true)
      return {
        id: row.id,
        number: row.number,
        status: row.status as RequestStatus,
        source: row.source as RequestSource,
        party: { id: party.id, code: party.code, name: nameOfParty(party) }, // od-fx9
        customerRef: refFor(actor, row, row.customerRef),
        requestedDate: dayText(row.requestedDate),
        sentAt: null,
        sentBy: null,
        decidedAt: null,
        lines: totals.lines,
        pieces: totals.pieces,
        netShown: asMoney('price', totals.net),
        currency: row.currency,
        salesOrderId: null,
        quoteId: null,
        version: row.version,
        draft: drafts.get(row.id)!,
      }
    }),
  }
}
// ---- end B-CP-071

export async function officeRequest(caller: CommandCaller, requestId: string) {
  const context = officeContextOf(caller)
  // od-s s.3: + the style drafts made for it (office only: the partner role cannot read styleIds).
  const row = isUuid(requestId) ? await caller.withClient((client) => client.portalOrderRequest.findUnique({ where: { id: requestId }, select: { ...REQUEST_COLUMNS, decidedById: true, styleIds: true } })) : null
  // B-CP-071 (D10): a draft is read too (read-only: a decision on it is held by decisionProblem); out of reach is not found.
  if (!row) throw new NotFoundError('Order request not found.', 'La richiesta d’ordine non si trova.')
  // owb- po2.4 (R20): orders.view over it, or orders.view.own while the reader is on it (S2's ONE rule) — else not found.
  await caller.withClient((client) => assertSees(client, context, ORDERS_VIEW, { companyId: row.companyId, partyId: row.partyId }, { requestId: row.id }, 'Order request'))
  return { context, row }
}

export async function officeRequestView(caller: CommandCaller, requestId: string) {
  const { context, row } = await officeRequest(caller, requestId)
  // N22 (session 6): the factory's designer reads it without its addresses, unless the customer's Admin shares them.
  const sees = await caller.withClient((client) => officeSees(client, context, row, { requestId: row.id, salesOrderId: row.salesOrderId }))
  const day = await caller.withClient((client) => companyDay(client, row.companyId, serverClock.now()))
  const lines = await caller.withClient((client) => readLines(client, [row.id]))
  // B-CP-005: the catalogue lines are read with the catalogue; a described or made-to-measure line is the office's to map
  // first (B-CP-077) and is shown by its kind there, not as a style it does not have (it counts in the totals).
  const listed = catalogueLines(lines)
  const catalogue = await caller.withClient((client) => readCatalogue(client, { companyId: row.companyId, partyId: row.partyId, day, styleIds: listed.map((line) => line.styleId) }))
  const party = await caller.withClient((client) => client.party.findUnique({ where: { id: row.partyId }, select: { id: true, code: true, legalName: true, tradeName: true } }))
  const shipTo = row.shipToAddressId && sees.address ? await caller.withClient((client) => client.partyAddress.findUnique({ where: { id: row.shipToAddressId! }, select: { id: true, name: true, line1: true, line2: true, postalCode: true, city: true, province: true, country: true, status: true, approvalStatus: true } })) : null
  // The addresses a yes to it is the yes to (Accept shows and names them): only where this reader may see where it goes.
  const newAddresses = sees.address && (row.status === 'SENT' || row.status === 'DRAFT') ? await caller.withClient(async (client) => waitingAddresses(client, row.partyId, await addressIdsOfRequest(client, row))) : []
  const names = await namesOf(caller, actorOf(context), [row.sentById, row.decidedById, row.createdById])
  const salesOrder = row.salesOrderId ? await caller.withClient((client) => client.salesOrder.findUnique({ where: { id: row.salesOrderId! }, select: { id: true, number: true } })) : null
  const quote = row.quoteId ? await caller.withClient((client) => client.quote.findUnique({ where: { id: row.quoteId! }, select: { id: true, number: true } })) : null
  const actor = actorOf(context)
  const scope = { companyId: row.companyId, partyId: row.partyId }
  // owr-s4-1: "list price now" is the line's ONE price, live (drafts and SENT requests are repriced by reading, R16 a).
  const linePrices = await caller.withClient((client) => requestLinePricesOf(client, row, day, catalogue.chain.levels, listed))
  // owr-b-83 (F16, S7): each line's LEATHER by name, read as Confirm reads it (./choice-leather requestLineLeathersOf: the written leather,
  // else the material choice for the line's own style); null: not decided yet. A name, never a price.
  const leathers = await caller.withClient((client) => requestLineLeathersOf(client, lines))
  const leatherOf = (lineId: string): { name: string } | null => {
    const leather = leathers.get(lineId)
    return leather ? { name: leather.name } : null
  }
  const views = listed.map((line) => { // B-CP-005: catalogue lines
    const facts = factsOfLine(catalogue, line.styleId, line.colourwayId, linePrices.get(line.id))
    const sizes = line.sizes.map((size) => ({ size: size.size, quantity: size.quantity }))
    const shown = priceOrNull(line.unitPriceShown)
    const pieces = piecesOfSizes(sizes)
    return {
      id: line.id,
      seq: line.seq,
      style: { id: line.styleId, code: catalogue.codes.get(line.styleId)?.code ?? '', name: catalogue.codes.get(line.styleId)?.name ?? '' },
      colourway: { id: line.colourwayId, code: catalogue.colourways.get(line.colourwayId)?.code ?? '', name: catalogue.colourways.get(line.colourwayId)?.name ?? '' },
      sizes,
      pieces,
      unitPriceShown: asMoney('price', shown === null ? null : priceShown(shown)),
      listPriceNow: asMoney('price', facts?.priceNow ? priceShown(facts.priceNow) : null),
      amountShown: asMoney('price', lineAmount(shown, pieces)),
      note: line.note,
      sourceOrderLineId: line.sourceOrderLineId,
      /** What the catalogue says of the line today (the price change aside: the office prices again). */
      problems: lineProblems({ id: line.id, sizes, unitPriceShown: shown }, facts, false).map((problem) => ({ code: problem.code, size: problem.size, words: problem.words })),
      brandUnitPrice: ownPriceView(line), // B-CP-076: the customer's own price (price grain)
      leather: leatherOf(line.id), // owr-b-83 (F16, S7)
      ...gridFieldsOf(line), // s2-grid: the row key and the line's own delivery address (N22: masked for a designer in the answer)
    }
  })
  // ---- B-CP-075: the described and made-to-measure lines with their people; a measurement sheet is named only with
  // sales.measurements.view (else a lock without a name). B-CP-077: the accept maps them (held, in words, while one is not mapped).
  const people = await caller.withClient((client) => readPeople(client, [row.id]))
  const custom = lines.filter(isCustomLine)
  const stored = custom.length === 0 ? [] : await caller.withClient((client) => readDraftFiles(client, [row.id], lines.map((line) => line.id)))
  const customStyles = custom.flatMap((line) => (line.styleId ? [line.styleId] : []))
  const customCatalogue = customStyles.length === 0 ? catalogue : await caller.withClient((client) => readCatalogue(client, { companyId: row.companyId, partyId: row.partyId, day, styleIds: [...listed.map((line) => line.styleId), ...customStyles] }))
  const mtm = custom.length === 0 ? { open: false, garmentTypes: [] } : await caller.withClient((client) => madeToMeasureOf(client, row.companyId, row.partyId))
  const sheetsLocked = !can(actor, SALES_MEASUREMENTS_VIEW, scope)
  // s2-lines-tabs: + the sheets that went to the order with their row at Confirm.
  const moved = await caller.withClient((client) => sheetsOnTheOrder(client, row, people, stored))
  const sheets = [...stored, ...moved]
  const sheetOf = sheetNamesOf(sheets, new Set(sheets.flatMap((file) => (mayOpenPriced(file, seesPrices(actor)) ? [] : [file.id]))), sheetsLocked) // s2-request-files
  const sheetLines = sheetLinesOf(stored)
  // owb- po1.3 (settle 4), the office twin of the portal's view: + each custom line's material (its "Material" choice, else its colourway).
  const customViews = custom.map((line) => ({ ...customLineView(line, people, sheetLines, customCatalogue, mtm, sheetOf, readsPeople(actor, scope)), material: materialOf({ choices: choicesOf(line.choices), colourwayName: line.colourwayId ? (customCatalogue.colourways.get(line.colourwayId)?.name ?? null) : null }), leather: leatherOf(line.id) /* owr-b-83 (F16, S7) */ }))
  // ---- end B-CP-075
  const totals = draftTotals(lines.map((line) => ({ sizes: line.sizes, unitPriceShown: priceOrNull(line.unitPriceShown), pieces: piecesOfLine(line, people) /* B-CP-075 */ })), true)
  const open = row.status === 'SENT'
  const draft = row.status === 'DRAFT' ? ((await draftViews(caller, actor, [row], lines, people)).get(row.id) ?? null) : null // B-CP-071
  // ---- od-s s.3 (L5, L6; Owner yes 2a, 4a): the style drafts made for it, in the order made; Confirm (a draft or a sent request,
  // orders.manage) and Make style draft (a draft or a sent request, product.styles.manage over its company, fewer than 50).
  const styleRows = row.styleIds.length === 0 ? [] : await caller.withClient((client) => client.style.findMany({ where: { id: { in: [...row.styleIds] } }, select: { id: true, code: true, name: true, status: true } }))
  // owr-s2-fl4 (full list row 10): "Restrict on the floor" of a DRAFT or SENT order — by whom and when, as the order read says it
  // (orders/views.ts workflowFactsOf); office only (the portal's record never names it: hidden from the partner role).
  const restriction = await caller.withClient((client) => client.portalOrderRequest.findUnique({ where: { id: row.id }, select: { floorRestricted: true, floorRestrictedAt: true, floorRestrictedById: true } }))
  const restrictedBy = restriction?.floorRestricted && restriction.floorRestrictedById ? await caller.withClient((client) => client.user.findUnique({ where: { id: restriction.floorRestrictedById! }, select: { displayName: true } })) : null
  const restricted = restriction?.floorRestricted && restriction.floorRestrictedAt ? { by: restrictedBy?.displayName ?? '', at: toUtcIso(restriction.floorRestrictedAt) } : null
  const styles = row.styleIds.flatMap((styleId) => styleRows.filter((style) => style.id === styleId)).map((style) => ({ id: style.id, code: style.code, name: style.name, status: style.status as string }))
  const undecided = row.status === 'DRAFT' || row.status === 'SENT'
  const mayConfirm = undecided && can(actor, ORDERS_MANAGE, scope)
  const mayStyleDraft = undecided && row.styleIds.length < STYLE_DRAFTS_MAX && can(actor, PRODUCT_STYLES_MANAGE, { companyId: row.companyId })
  // ---- end od-s s.3
  // The designer's wall: what the customer typed, without a way to a person in it.
  const typed = sees.people === false ? wordsWithoutContacts({ subject: row.subject, note: row.note }, ['subject', 'note']) : row
  return {
    request: {
      id: row.id,
      number: row.number,
      status: row.status as RequestStatus,
      words: REQUEST_STATUS_WORDS[row.status as RequestStatus],
      source: row.source as RequestSource,
      party: { id: row.partyId, code: party?.code ?? '', name: nameOfParty(party) }, // od-fx9: the name office bands show
      customerRef: refFor(actor, row, row.customerRef),
      requestedDate: dayText(row.requestedDate),
      note: typed.note,
      currency: row.currency,
      shipTo,
      ...(sees.address ? {} : { shipToHidden: true }), // N22
      newAddresses,
      sentAt: iso(row.sentAt),
      sentBy: names(row, row.sentById),
      decidedAt: iso(row.decidedAt),
      decidedBy: names(row, row.decidedById),
      refuseReason: row.refuseReason,
      withdrawnAt: iso(row.withdrawnAt),
      salesOrder,
      quote,
      version: row.version,
      lines: views.map((line) => lineAddressFor(line, sees)), // N22
      lineLayout: layoutView(row.lineLayout), // s2-grid: the lines grid's layout of the request
      summary: { lines: totals.lines, pieces: totals.pieces, netShown: asMoney('price', totals.net) },
      draft, // B-CP-071: a draft's office facts (null once sent)
      customLines: customViews.map((line) => lineAddressFor(line, sees)), // B-CP-075; N22
      acceptMap: acceptMapOf(lines, people), // B-CP-077: the lines to map before the accept, and why it is not an order
      subject: typed.subject, // od-s s.3 (addendum R2)
      styles, // od-s s.3: the style drafts made for it (office only)
      restricted, // owr-s2-fl4 (full list row 10): Restrict on the floor (office only)
    },
    vatOnTop: undecided && seesPrices(actor) ? await caller.withClient(async (client) => vatOnTopOf(await quotePartyOf(client, row.partyId, serverClock.now(), row.companyId))) : null,
    may: { order: open && can(actor, ORDERS_MANAGE, scope), quote: open && can(actor, ORDERS_MANAGE, scope) && can(actor, QUOTES_MANAGE, scope), refuse: open && can(actor, ORDERS_MANAGE, scope), confirm: mayConfirm, styleDraft: mayStyleDraft },
  }
}

export interface AcceptBody {
  readonly version: number
  readonly as: AcceptAs
  /** ORDER: the promise date (today or later), else none yet. */
  readonly promiseDate?: BusinessDate | null | undefined
  /** A unit price per line typed by the office, without VAT (else the customer's list price today; a price the grain filter dropped is not typed). */
  readonly lines?: readonly { readonly lineId: string; readonly unitPrice?: string | undefined }[] | undefined
  /** B-CP-077: each described or made-to-measure line and the style line(s) it is made into (its sizes, maybe its price). */
  readonly map?: readonly AcceptMapEntry[] | undefined
  /**
   * owr-s2-ov2a (BLOCKS A8, A12; the override kit): the checks passed with a reason — the Confirm's (a draft's Send checks, a
   * made-to-measure row as an order) and the order's own (S4's A20 / A21: it goes to the order made, makeManualOrderInCommand).
   */
  readonly override?: OverrideInput | undefined
  /** What the office picked for each size in words that names none (a size, "later", made to measure): the Confirm never guesses one. */
  readonly sizePicks?: readonly SizePick[] | undefined
  /** ORDER: what the office picked where a product wants a choice first (its lining), at the line it was asked for. */
  readonly optionPicks?: readonly OptionPick[] | undefined
  /** ORDER: the customer's own number typed at the Confirm (the request keeps what it said). */
  readonly customerRef?: string | undefined
  /** The new delivery addresses the window showed, each at the version it showed: this yes is the yes to them, and to no other. */
  readonly addressesRead?: readonly AddressRead[] | undefined
  /** s2-lines-tabs: never sent — the colour the Confirm made for a row the map does not name (its own draft design had none), by the row's id. */
  readonly madeColours?: ReadonlyMap<string, string> | undefined
}

/**
 * s2-lines-tabs (session 2 PR 3, the Owner's plan D3 and D7): the accept as the office sends it — a line of the map names a product and a
 * colour that are there, or a new product of this customer (`newProductKey`, one of `newProducts`) and a colour in words (`newColour`).
 * The command makes them first (sales/other-products/make.ts) and goes on with the plain body: everything below reads only that one.
 */
export interface SentAcceptBody extends Omit<AcceptBody, 'map' | 'madeColours'> {
  /** The window said "the price comes later" (withPriceLater). */
  readonly priceLater?: boolean | undefined
  readonly map?: readonly SentAcceptMapEntry[] | undefined
  readonly newProducts?: readonly NewProductInput[] | undefined
}

/** The sizes a row asks: its size rows', else its people's. */
const sizesAskedOf = (line: LineRow, people: readonly PersonRow[]): string[] =>
  line.sizes.length > 0 ? line.sizes.map((size) => size.size) : people.flatMap((person) => (person.lineId === line.id && person.measureBy === 'SIZE' && person.size !== null ? [person.size] : []))

/** Each line of the map as the makers read it: where it stands, its product and colour, the sizes it asks (its own, else its row's). */
function targetsOf(map: readonly SentAcceptMapEntry[], lines: readonly LineRow[], people: readonly PersonRow[]): WantedTarget[] {
  return map.flatMap((entry, index) => {
    const line = lines.find((row) => row.id === entry.lineId)
    const own = line ? sizesAskedOf(line, people) : []
    // A new product's colour when the window types none: the customer's own words of it.
    const said = line?.colourText?.trim().slice(0, COLOUR_NAME_MAX)
    const colour = (into: (typeof entry.into)[number]) => into.newColour ?? (into.newProductKey !== undefined && said ? { name: said } : undefined)
    return entry.into.map((into, place): WantedTarget => ({ at: `body/map/${index}/into/${place}`, styleId: into.styleId, newProductKey: into.newProductKey, colourwayId: into.colourwayId, newColour: colour(into), sizes: into.sizes?.map((size) => size.size) ?? own }))
  })
}

/** The plain body: every line of the map with its product and colour (400 in words, by its place, for one that says none). */
function plainBodyOf(sent: SentAcceptBody, targets: readonly WantedTarget[], made: readonly { readonly styleId: string | null; readonly colourwayId: string | null }[]): AcceptBody {
  const { map, newProducts: _newProducts, ...body } = sent
  if (map === undefined) return body
  const issues = targets.flatMap((target, place): Issue[] => [
    ...(made[place]!.styleId === null ? [{ path: `${target.at}/styleId`, ...inWords(OTHER_PRODUCT_WORDS.NO_PRODUCT.en, OTHER_PRODUCT_WORDS.NO_PRODUCT.it) }] : []),
    ...(made[place]!.colourwayId === null ? [{ path: `${target.at}/colourwayId`, ...inWords(OTHER_PRODUCT_WORDS.NO_COLOUR.en, OTHER_PRODUCT_WORDS.NO_COLOUR.it) }] : []),
  ])
  if (issues.length > 0) throw new ValidationError(issues[0]!.message, issues)
  let place = 0
  return {
    ...body,
    map: map.map((entry) => ({
      lineId: entry.lineId,
      into: entry.into.map(({ newProductKey: _key, newColour: _colour, ...into }) => {
        const target = made[place++]!
        return { ...into, styleId: target.styleId!, colourwayId: target.colourwayId! }
      }),
    })),
  }
}

/** The body when it makes nothing new (its checks may then run before the command, as before); null: the command makes it first. */
function bodyAsSent(sent: SentAcceptBody): AcceptBody | null {
  const targets = targetsOf(sent.map ?? [], [], [])
  return makesOther(targets) ? null : plainBodyOf(sent, targets, targets.map((target) => ({ styleId: target.styleId ?? null, colourwayId: target.colourwayId ?? null })))
}

/** Inside the command, before any of its checks: what the body makes, and the plain body. What it did is said beside the order made. */
async function madeBodyIn(tools: CommandTools, current: RequestRow, sent: SentAcceptBody): Promise<{ readonly body: AcceptBody; readonly warnings: readonly Words[] }> {
  const { targets, made } = await madeTargetsIn(tools, current, sent)
  return { body: plainBodyOf(sent, targets, made.targets), warnings: made.warnings }
}
async function madeTargetsIn(tools: CommandTools, current: RequestRow, sent: SentAcceptBody) {
  const lines = await readLines(tools.tx, [current.id])
  const people = await readPeople(tools.tx, [current.id])
  const targets = targetsOf(sent.map ?? [], lines, people)
  const customer: MadeFor = { companyId: current.companyId, partyId: current.partyId, from: { recordType: 'PortalOrderRequest', recordId: current.id } }
  return { lines, people, targets, customer, made: await makeOtherProductsInCommand(tools, customer, sent.newProducts ?? [], targets) }
}

/**
 * s2-lines-tabs (the lead's decision of 2026-12-17): the rows of a Confirm as other-products/own-design.ts reads them — each style line of
 * the map with its product and colour, then each row the map does not name (`unnamed`, in their order).
 */
function designRowsOf(sent: SentAcceptBody, targets: readonly WantedTarget[], made: readonly MadeTarget[], lines: readonly LineRow[], people: readonly PersonRow[]): { readonly rows: DesignRow[]; readonly unnamed: readonly LineRow[] } {
  const map = sent.map ?? []
  const colourTexts = map.flatMap((entry) => entry.into.map(() => lines.find((line) => line.id === entry.lineId)?.colourText ?? null))
  const unnamed = lines.filter((line) => !map.some((entry) => entry.lineId === line.id))
  return {
    rows: [
      ...targets.map((target, place): DesignRow => ({ ...made[place]!, colourText: colourTexts[place]!, sizes: target.sizes })),
      ...unnamed.map((line): DesignRow => ({ styleId: line.styleId, colourwayId: line.colourwayId, colourText: line.colourText, sizes: sizesAskedOf(line, people) })),
    ],
    unnamed,
  }
}

/** Whether the Confirm completes a design of the customer's own: then its checks run inside the command only, once that is made. */
async function completesDesign(db: Reader, row: RequestRow, sent: SentAcceptBody): Promise<boolean> {
  const lines = await valuedLines(db, row.id, filledByMap(sent))
  const people = await readPeople(db, [row.id])
  const targets = targetsOf(sent.map ?? [], lines, people)
  const { rows } = designRowsOf(sent, targets, targets.map((target) => ({ styleId: target.styleId ?? null, colourwayId: target.colourwayId ?? null })), lines, people)
  return (await designsToComplete(db, row, rows, 'en')).length > 0
}

/**
 * The Confirm's body (a draft's, a sent request's): the new products and colours first, then the customer's own draft designs that still lack
 * a colour or every size (own-design.ts). `checks`: the warning of what was added to them, for the Confirm's ONE 409.
 */
async function madeConfirmBodyIn(tools: CommandTools, current: RequestRow, sent: SentAcceptBody): Promise<{ readonly body: AcceptBody; readonly warnings: readonly Words[]; readonly checks: readonly CheckResult[] }> {
  const { lines, people, targets, customer, made } = await madeTargetsIn(tools, current, sent)
  const { rows, unnamed } = designRowsOf(sent, targets, made.targets, lines, people)
  const { language } = await tools.tx.party.findUniqueOrThrow({ where: { id: current.partyId }, select: { language: true } })
  const designs = await completeDesignsInCommand(tools, customer, rows, language === 'it' ? 'it' : 'en')
  const body = plainBodyOf(sent, targets, made.targets.map((target, place) => ({ ...target, colourwayId: target.colourwayId ?? designs.colours.get(place) ?? null })))
  const madeColours = new Map(unnamed.flatMap((line, index) => { const colour = designs.colours.get(targets.length + index); return colour === undefined ? [] : [[line.id, colour] as const] }))
  return { body: madeColours.size === 0 ? body : { ...body, madeColours }, warnings: made.warnings, checks: designs.checks }
}

// ---- B-CP-077 (customer page plan C5, 12 §9 B-CP-062; lead notes 1–2; review E3): the accept's ONE line map --------------------
// A described or made-to-measure line is accepted once the office maps it to the style line(s) it is made into (factory-domain
// sales/portal-ordering/office acceptPlanOf: held in words until then; a made-to-measure line is a QUOTE first while made-to-measure
// has not started, GATE-MTM). The command keeps ONE map, request line → order (or quote) line(s), by id (lineMapOf): the answer and
// the accept's audit carry it, and the customer's prices are carried by it (B-CP-076). People are never mapped to measurement
// profiles ("Saved measurements" comes later): the roster stays on the request, which the order or quote links (read only).

/** The request's lines as the accept judges them (a person only by the size it gives: names never leave the request). */
function acceptFactsOf(lines: readonly LineRow[], people: readonly PersonRow[], madeColours?: ReadonlyMap<string, string> | undefined /* s2-lines-tabs */): AcceptLineFacts[] {
  return lines.map((line) => ({
    id: line.id,
    seq: line.seq,
    kind: line.kind as AcceptLineFacts['kind'],
    // od-s s.4 (addendum R3): every row's own style and colour (a row with both and its pieces by size is a line as it is).
    styleId: line.styleId,
    colourwayId: line.colourwayId ?? madeColours?.get(line.id) ?? null,
    sizes: line.sizes.map((size) => ({ size: size.size, quantity: size.quantity })),
    quantity: line.quantity,
    byPerson: line.byPerson,
    peopleSizes: people.filter((person) => person.lineId === line.id).map((person) => (person.measureBy === 'SIZE' ? person.size : null)),
    people: people.filter((person) => person.lineId === line.id).map((person) => ({ id: person.id, size: person.measureBy === 'SIZE' ? person.size : null, sheet: person.measureBy === 'SHEET' || person.measurementFileId !== null })),
    note: line.note,
    ownWords: isCatalogueLine(line) ? null : ownWordsOf(line),
    colourText: line.colourText,
    choices: choicesOf(line.choices), // od-s s.4: their words go to the order line's note
  }))
}

/** The plan, or its refusal in words: 400 what the office sent, 409 what holds the accept (a line to map, a made-to-measure order). */
function planOf(input: Parameters<typeof acceptPlanOf>[0]): Extract<AcceptPlan, { kind: 'PLAN' }> {
  const plan = acceptPlanOf(input)
  // B-CP-077 (end-check fix): one test on kind narrows the union (its refusal member's kind is 'HELD' | 'INVALID').
  if (plan.kind !== 'PLAN') throw plan.kind === 'INVALID' ? new ValidationError(plan.words, plan.issues) : new DomainError('invalid_state', plan.words, plan.issues)
  return plan
}

/**
 * The style lines the office mapped, checked in the command before anything is made: a style the company sells in an active
 * colourway, the sizes it offers there, and never another customer's own label (the brand wall: an own-label style is made for its
 * customer only). A catalogue line was checked against the customer's catalogue when it was added and again at the send.
 * owr-s2-ov2a (S4's A20): on an ORDER, a style archived, a colourway not active, a size outside the range or without its SKU is the
 * order's own stop — asked in the Confirm's ONE 409, and with its reason the order's command fixes the product first — so it is not
 * refused here; the brand wall always is.
 */
async function checkMapped(tx: CommandTx, row: Pick<RequestRow, 'companyId' | 'partyId'>, planned: readonly PlannedLine[], as: AcceptAs): Promise<void> {
  const issues: Issue[] = []
  for (const line of planned.filter((entry) => entry.at.startsWith('body/map/'))) {
    try {
      // FR-2 (R2 #14; rule R3): a made-to-measure row made an ORDER asks no size and no SKU of the product (its people's base sizes are
      // its rows: orders/pricing newLineDraft); as a QUOTE its sizes are checked as before.
      const madeToMeasure = as === 'ORDER' && (line.kind === 'MADE_TO_MEASURE' || line.madeToMeasure === true)
      const stops = as === 'ORDER' ? await targetStopIssues(tx, row.companyId, { styleId: line.styleId, colourwayId: line.colourwayId, sizes: madeToMeasure ? [] : line.sizes.map((size) => size.size) }, null) : []
      const target = stops.length > 0 ? null : await lineTarget(tx, row.companyId, { styleId: line.styleId, colourwayId: line.colourwayId, styleRevisionId: undefined }, null, line.at)
      const style = await tx.style.findUnique({ where: { id: line.styleId }, select: { code: true, brandPartyId: true } })
      if (style && style.brandPartyId !== null && style.brandPartyId !== row.partyId) issues.push({ path: `${line.at}/styleId`, ...inWords(`${style.code} is another customer's own label: it is not made for this customer.`, `${style.code} è di un altro cliente: per questo cliente non si fa.`) })
      if (target && !madeToMeasure) for (const ask of line.sizes) if (!target.grid.range.includes(ask.size) || !target.grid.offered.has(ask.size)) issues.push({ path: `${line.at}/sizes`, ...inWords(`Size ${sizeShown(ask.size)} is not offered for ${target.style.code} in this colourway.`, `La taglia ${sizeShown(ask.size)} non c’è per ${target.style.code} in questo colore.`) })
    } catch (error) {
      if (!(error instanceof ValidationError)) throw error
      issues.push(...(error.issues && error.issues.length > 0 ? error.issues : [{ path: line.at, ...saidOf(error) }]))
    }
  }
  // s2-lines-tabs (the brand wall): a colour the Confirm added for another customer is never this one's.
  if (issues.length === 0) await assertBrandWall(tx, row.partyId, planned.filter((entry) => entry.at.startsWith('body/map/')).map((line) => ({ at: line.at, styleId: null, colourwayId: line.colourwayId })))
  if (issues.length > 0) throw new ValidationError(issues[0]!.message, issues)
}

/** A problem of the order, with the customer's line it is of. */
const onItsLine = (seq: number, issue: Issue) => inWords(`Line ${seq}: ${issue.message}`, `Riga ${seq}: ${issue.words?.it ?? issue.message}`)

/** The manual order's line problems say where they are: the request's line, or the office's map entry ("Line 2: …"). */
function byPlannedLine(error: ValidationError, planned: readonly PlannedLine[]): ValidationError {
  const issues = (error.issues ?? []).map((issue) => {
    const found = /^body\/lines\/(\d+)(\/.*)?$/.exec(issue.path)
    const line = found ? planned[Number(found[1])] : undefined
    return line ? { path: `${line.at}${found![2] ?? ''}`, ...onItsLine(line.requestSeq, issue) } : issue
  })
  return new ValidationError(issues[0]?.message ?? error.message, issues)
}

/** What the accept of this request needs: the lines to map (ids, in the request's order) and why it is not an order (null: it may be). */
function acceptMapOf(lines: readonly LineRow[], people: readonly PersonRow[]): { readonly lineIds: string[]; readonly orderHeld: string | null } {
  // od-s s.4: a row with its style, colour and pieces by size is a line as it is; the rest are mapped (a catalogue row too).
  const complete = new Set(acceptFactsOf(lines, people).filter(completeLine).map((line) => line.id))
  const custom = lines.filter((line) => !isCatalogueLine(line) && !complete.has(line.id)).sort((a, b) => a.seq - b.seq)
  const madeToMeasure = [...lines].sort((a, b) => a.seq - b.seq).filter((line) => line.kind === 'MADE_TO_MEASURE').map((line) => line.seq) // od-s s.4: complete or not, a quote first
  return { lineIds: custom.map((line) => line.id), orderHeld: madeToMeasure.length > 0 ? ACCEPT_WORDS.madeToMeasureOrder(madeToMeasure) : null }
}
// ---- end B-CP-077

/**
 * owb-of-wf4 (walk fix, the Owner 2026-11-30 "Follow the design"): OUR price typed by hand on a request line (`handUnitPrice`, the
 * office's Prices sheet, before Confirm) is the price the office typed for it — an ORDER takes it as the order line's price (the
 * manual order prices a typed price HAND, with the agreed price it knows), and an offer as its line's price: a row made as it is takes it unless the body types its
 * own (`body.lines`); a row mapped into ONE style line takes it there unless that line has its own; a row made into several lines
 * keeps the body's (one typed price per made line is the window's). `carried`: what it took (the accept's audit, the price grain).
 */
function handPricesOf(read: readonly LineRow[], facts: readonly AcceptLineFacts[], body: AcceptBody, sizesToFollow: boolean /* owr-s2-ov2b */): { readonly lines: { lineId: string; unitPrice: string }[]; readonly map: readonly AcceptMapEntry[]; readonly carried: { lineId: string; unitPrice: string }[] } {
  const handOf = new Map(read.flatMap((line) => (line.handUnitPrice === null ? [] : [[line.id, priceText(line.handUnitPrice.toString())] as const])))
  const mapped = new Set((body.map ?? []).map((entry) => entry.lineId))
  const typed = new Set((body.lines ?? []).map((entry) => entry.lineId))
  // owr-s2-ov2b: a counted row taken as it is (its sizes to follow) takes our typed price too.
  const lines = facts.filter((line) => handOf.has(line.id) && !mapped.has(line.id) && !typed.has(line.id) && (completeLine(line) || (body.as === 'ORDER' && (sizesToFollow || line.kind === 'MADE_TO_MEASURE') && countedRow(line)))).map((line) => ({ lineId: line.id, unitPrice: handOf.get(line.id)! }))
  const carried = [...lines]
  const map = (body.map ?? []).map((entry) => {
    const price = handOf.get(entry.lineId)
    if (price === undefined || entry.into.length !== 1 || entry.into[0]!.unitPrice !== undefined) return entry
    carried.push({ lineId: entry.lineId, unitPrice: price })
    return { ...entry, into: [{ ...entry.into[0]!, unitPrice: price }] }
  })
  return { lines, map, carried }
}

/** The language the house reads: its company's. */
const houseLanguage = async (db: Reader, row: Pick<RequestRow, 'companyId'>): Promise<'it' | 'en'> => ((await companyLanguageOf(db, row)) === 'it' ? 'it' : 'en')

/** Where it came from, on the office's own note: the request, and the customer's note labelled as theirs, never as the office's own (S4-B1). */
const cameFromWords = (row: Pick<RequestRow, 'number' | 'note'>, language: 'it' | 'en'): string => {
  const number = row.number === null ? '' : ` ${row.number}`
  if (row.note) return language === 'it' ? `Nota del cliente (richiesta d'ordine${number}): ${row.note}` : `Customer's note (order request${number}): ${row.note}`
  return language === 'it' ? `Richiesta d'ordine${number}.` : `Order request${number}.`
}

/** owr-s2-ov2a (A12): a made-to-measure row may be made an order — its MTM_AS_ORDER passed with a reason (the Confirm asks it first). */
const mtmAsOrderPassed = (body: AcceptBody): boolean => overrideOutcome([{ code: MTM_AS_ORDER, words: MTM_AS_ORDER, overridable: true }], body.override).refused.length === 0
/** owr-s2-ov2b (BLOCKS A11, A13): a row with its count may be an order line whose sizes follow — its SIZES_TO_FOLLOW passed with a reason. */
const sizesToFollowPassed = (body: AcceptBody): boolean => overrideOutcome([{ code: SIZES_TO_FOLLOW, words: SIZES_TO_FOLLOW, overridable: true }], body.override).refused.length === 0

/**
 * The accept's plan from the request's lines as they are now (a sent request's lines never change; read inside the command), every
 * kind by the map; an order takes our typed prices (owb-of-wf4). owr-s2-ov2a: moved out of acceptInCommand as it was, for the Confirm's
 * checks too. A12: an ORDER's made-to-measure rows (`mtm`, the check) are made into lines by their people's base sizes when its
 * MTM_AS_ORDER passed, or while the Confirm asks (`asking`: its ONE 409 names the code with the order's own stops); else held as before.
 * owr-s2-ov2b (BLOCKS A11, A13): the same for a row with its count and not every size — an order line whose sizes follow, its
 * SIZES_TO_FOLLOW passed or asked (the order's own stop: orders/manual planManualOrder names it, the Confirm's 409 by the request's lines).
 */
async function acceptPlanIn(db: Reader, current: RequestRow, body: AcceptBody, asking: boolean, now: Date) {
  const read = await readLines(db, [current.id])
  const facts = acceptFactsOf(read, await readPeople(db, [current.id]), body.madeColours)
  const sizesToFollow = asking || sizesToFollowPassed(body) // owr-s2-ov2b
  const hand = handPricesOf(read, facts, body, body.as === 'ORDER' && sizesToFollow) // our typed prices: an order takes them, and so does an offer
  const mtm = body.as === 'ORDER' ? mtmAsOrderCheck(facts) : null
  const language = body.as === 'QUOTE' ? await languageOfParty(db, current.partyId) : await houseLanguage(db, current)
  const planWith = (lines: typeof facts) => planOf({ number: current.number, as: body.as, lines, map: hand.map, prices: [...(body.lines ?? []), ...hand.lines], madeToMeasureOrder: mtm !== null && (asking || mtmAsOrderPassed(body)), sizesToFollow, language })
  const scaled = await onItsScale(db, planWith(facts), body.as, body.sizePicks ?? [])
  // An offer names the leather once. When it is written as the option of its line, the line's words are these, without it; until then they keep it.
  const spoken = body.as === 'QUOTE' ? (await onItsScale(db, planWith(facts.map((line) => ({ ...line, choices: withoutLeather(line.choices ?? null) }))), body.as, body.sizePicks ?? [])).plan.lines.map((line) => line.note) : []
  // A price typed in the draft or in the window is without VAT, like every price beside it: a private customer's order and offer take it with VAT.
  const basis = await basisOf(db, current, now)
  const lines = scaled.plan.lines.map((line) => (line.unitPrice === undefined ? line : { ...line, unitPrice: basis.of(line.unitPrice) }))
  return { read, hand, ...scaled, plan: { ...scaled.plan, lines }, mtm, basis, spoken }
}

/**
 * s2-lines-tabs (D3): each planned line in the sizes of its product (factory-domain sales/other-products linesOnScale: "54 long" is made as 54,
 * its words stay on the line and are said beside the order made). Words that name no size ("as the sample", "M" on sizes 44 to 56): `sizes`, a
 * stop nobody passes, and `sizeQuestions`, what the window asks at the line: the office picks (`picks`), the app never guesses. A size of the scale outside the product's range: the Confirm's ONE 409 asks to add it — or, of a person who may not manage the
 * styles, to keep it on the line as a custom size (line-checks/target-overrides).
 */
async function onItsScale(db: Reader, plan: Extract<AcceptPlan, { kind: 'PLAN' }>, as: AcceptAs, picks: readonly SizePick[]): Promise<{ readonly plan: Extract<AcceptPlan, { kind: 'PLAN' }>; readonly sizes: CheckResult | null; readonly sizeQuestions: readonly SizeQuestion[] }> {
  const facts = await sizeFactsOf(db, plan.lines.map((line) => line.styleId))
  const made = plan.lines.flatMap((line) => linesOnScale(line, facts.get(line.styleId), as, picks))
  const full = orderFullProblem(made.map((entry) => entry.line))
  if (full) throw new DomainError('invalid_state', full.message, [full])
  return {
    plan: { ...plan, lines: made.map((entry) => entry.line), warnings: [...plan.warnings, ...made.flatMap((entry) => entry.warnings)] },
    sizes: sizeToPickCheck(made.flatMap((entry) => entry.notNamed)),
    sizeQuestions: made.flatMap((entry) => entry.questions),
  }
}

/** How this customer's order and offer write a price that is without VAT: as it is for a business, with their VAT for a private customer. */
async function basisOf(db: Reader, row: Pick<RequestRow, 'partyId' | 'companyId'>, now: Date): Promise<{ readonly price: PriceBasis; readonly of: (net: string) => string }> {
  const buyer = await quotePartyOf(db, row.partyId, now, row.companyId)
  const taxMode = buyer?.profile?.taxMode ?? null
  return { price: priceBasisOf(taxMode), of: (net) => (buyer ? agreedOnBasis(net, taxMode, buyer) : net) }
}

/** Each planned line's leather of its product (null: none), in the plan's order: its row's own, else its row's material choice. */
async function leathersOf(db: Reader, plan: Extract<AcceptPlan, { kind: 'PLAN' }>, read: readonly LineRow[]): Promise<(string | null)[]> {
  const byId = new Map(read.map((line) => [line.id, line]))
  // owr-b-78 (the lead's B, 12-05): a line written before owr-b-78 keeps its leather only in its material choice — resolved here with the
  // office's own reader, for that line's ONE style (the order's own checks follow in planManualOrder); a written leather always wins.
  // owr-s1-f4s (F4): a DESCRIBED line the office gave its product carries its leather too — when it is made with that same style (taken
  // as it is, or mapped into it); a line mapped into another style takes none of it (its leather is of its own style). The same for a suit to measure: the
  // price agreed for its leather counts, and the floor cuts it, on an order and on an offer alike.
  const ownLeatherOf = (line: (typeof plan.lines)[number]) => {
    const own = byId.get(line.requestLineId)
    return own && (line.kind === 'CATALOGUE' || ((line.kind === 'DESCRIBED' || line.kind === 'MADE_TO_MEASURE') && own.styleId === line.styleId)) ? own : undefined
  }
  const choiceLeathers = new Map<string, string>()
  for (const line of plan.lines) {
    const own = ownLeatherOf(line)
    if (!own || own.materialValueId !== null) continue
    const leather = await choiceLeatherOf(db, { styleId: line.styleId, choices: own.choices })
    if (leather) choiceLeathers.set(line.requestLineId, leather)
  }
  return plan.lines.map((line) => (ownLeatherOf(line) ? (byId.get(line.requestLineId)?.materialValueId ?? choiceLeathers.get(line.requestLineId) ?? null) : null))
}

/** The options each line of the order is made with: its leather, and beside it what the window asked for its product. */
async function optionsOfLines(db: Reader, plan: Extract<AcceptPlan, { kind: 'PLAN' }>, read: readonly LineRow[], body: AcceptBody): Promise<{ readonly valueId: string }[][]> {
  const out: { readonly valueId: string }[][] = []
  for (const [place, leather] of (await leathersOf(db, plan, read)).entries()) {
    const line = plan.lines[place]!
    out.push(leather === null ? [] : [{ valueId: leather }, ...(await pickedFor(db, { lineId: line.requestLineId, styleId: line.styleId }, body.optionPicks ?? []))])
  }
  return out
}

/**
 * The order an ORDER accept makes (the sales orders' own manual create): the request's head and every planned line. owr-s2-ov2a:
 * moved out of acceptInCommand as it was, for the Confirm's checks too (the plan the order's command would meet).
 */
async function orderBodyOf(db: Reader, current: RequestRow, plan: Extract<AcceptPlan, { kind: 'PLAN' }>, read: readonly LineRow[], body: AcceptBody, now: Date): Promise<ManualOrderBody> {
  const requested = dayText(current.requestedDate)
  const shipTo = current.shipToAddressId ? await db.partyAddress.findFirst({ where: { id: current.shipToAddressId, partyId: current.partyId }, select: { status: true } }) : null
  const options = await optionsOfLines(db, plan, read, body)
  return {
    companyId: current.companyId,
    partyId: current.partyId,
    customerRef: body.customerRef ?? current.customerRef,
    requestedDate: requested !== null && requested >= (await companyDay(db, current.companyId, now)) ? requested : null,
    promiseDate: body.promiseDate ?? null,
    ...(shipTo?.status === 'ACTIVE' ? { shipToAddressId: current.shipToAddressId } : {}),
    // S4-B1 (od-s s.4): the customer's note labelled as theirs (the customer keeps reading it on its request).
    internalNote: cameFromWords(current, await houseLanguage(db, current)).slice(0, 4000),
    // B-CP-077: every planned line (a catalogue line as it is; a mapped line as the office made it), in the request's order.
    // owr-s4-1: a catalogue line's leather goes with it as its option (the order line's leather IS its option row), so the
    // manual order prices it with the one price function (orders/pricing newLineDraft: AGREED, or HAND when the office typed a price).
    lines: plan.lines.map((line, place) => {
      const picked = options[place]!
      // owr-s2-ov2b (BLOCKS A11, A13): a line whose sizes follow goes with its count (`pieces`) and the sizes known so far.
      // FR-2 (R2 #14): a made-to-measure row's line asks no size and no SKU of its product; it keeps its people's base sizes as its rows.
      return { styleId: line.styleId, colourwayId: line.colourwayId, sizes: line.sizes.map((size) => ({ size: size.size, quantity: size.quantity })), ...(line.pieces !== undefined ? { pieces: line.pieces } : {}), unitPrice: line.unitPrice, description: line.description, note: line.note, ...(picked.length > 0 ? { options: picked } : {}), ...(line.kind === 'MADE_TO_MEASURE' || line.madeToMeasure ? { madeToMeasure: true } : {}) }
    }),
  }
}

/**
 * od-s s.4 (13-backend § 5): the accept's own work, inside its command — the request `current` is locked and SENT. MOVED as it was
 * from acceptRequest (which calls it, as does the office's Confirm); changed only by S4-B1 (the customer's note in the internal note
 * in words, labelled), S4-B2 (a quote keeps the customer's note and the wanted date in its internal note) and the rows' open choices
 * (their words on the order line's note, in the plan).
 */
export async function acceptInCommand(tools: CommandTools, current: RequestRow, body: AcceptBody, actorId: string) {
  const { tx, now } = tools
  await dropEmptyRowsInCommand(tools, current, actorId, filledByMap(body)) // s2-grid (N3): a row with no value never becomes an order line (the accept too); one the map fills has its value
  // B-CP-077: the lines as they are now (a sent request's lines never change; read again inside the command), every kind by the map.
  // owr-s2-ov2a (A12): a made-to-measure row made an order only with its MTM_AS_ORDER passed (else held as before), in the audit.
  const { read, hand, plan, mtm, sizes, basis, spoken } = await acceptPlanIn(tx, current, body, false, now)
  await passChecks(tools, [mtm, sizes].filter((check) => check !== null), body.override) // s2-lines-tabs: + a size in words that names none
  await checkMapped(tx, current, plan.lines, body.as)
  const byId = new Map(read.map((line) => [line.id, line]))
  let lineMap: AcceptLineMapEntry[]
  let brandPrices = 0 // B-CP-076: the customer's prices the order took over
  let ownColumns = { uses: 0, values: 0 } // owb- po1.5: the customer's own columns the order took over
  let moved: MovedFile[] = [] // s2-lines-tabs (N8): the request's files the order took over
  // end B-CP-077
  // B-W2b-F13b: a delivery address the customer added for this request (or for a line of it) waits for our check: accepting the request
  // approves it first, in this command (the order or quote may then use it): only one that was read as it is now. The Confirm approved them already.
  const { unread } = await approveReadAddresses(tools, { ...(await addressesOf(tx, current)), read: body.addressesRead })
  if (unread.length > 0) throw addressUnreadError(unread)
  let salesOrderId: string | null = null
  let quoteId: string | null = null
  let made: { number: string; dropped: Dropped[]; warnings: Words[] }
  const requested = dayText(current.requestedDate)
  if (body.as === 'ORDER') {
    // owr-s2-ov2a: the override goes with the order it makes — S4's A20 / A21 stops pass there (makeManualOrderInCommand).
    const order: ManualOrderBody = { ...(await orderBodyOf(tx, current, plan, read, body, now)), override: body.override }
    // B-W2b-304 (SAL-244): an order from the portal is checked as such (PORTAL).
    let outcome: Awaited<ReturnType<typeof makeManualOrderInCommand>>
    try {
      // owr-s2-22: the order takes the request's own number ("Your order 7": the customer's ONE series — never two numbers for one order);
      // the database keeps it only for this customer's sent request with no order yet, else gives the next (a request sent before the
      // number existed has none: the order takes the next as before).
      outcome = await makeManualOrderInCommand(tools, order, null, 'PORTAL', { customerSeq: current.customerSeq })
    } catch (error) {
      throw error instanceof ValidationError ? byPlannedLine(error, plan.lines) : error // B-CP-077: said where it is
    }
    salesOrderId = outcome.orderId
    made = { number: outcome.number, dropped: [], warnings: [...plan.warnings] }
    // owb- (order workflow, b3.2; PL-schema § 3): the order's picture comes with it — the request's three columns (file, when, who),
    // copied in this transaction; none set: the order keeps the default (its first line's design). From now on the order's is live.
    await carryPicture(tx, current.id, outcome.orderId)
    await carryRestriction(tx, current.id, outcome.orderId) // owr-s2-fl4: full list row 10
    await carryLineLayout(tx, current.id, outcome.orderId) // s2-grid (D4): the grid's layout goes with the order
    // B-CP-077: the order's lines are made in the plan's order, one for each planned line.
    const orderLines = await tx.salesOrderLine.findMany({ where: { orderId: outcome.orderId }, select: { id: true, seq: true, quantity: true }, orderBy: { seq: 'asc' } })
    lineMap = lineMapOf(plan.lines, orderLines)
    await carryLineAddresses(tx, read, lineMap) // s2-grid (D8): a line's own delivery address goes onto the order lines made from it
    await carryCustomerWords(tx, read, plan.lines, orderLines, await leathersOf(tx, plan, read)) // s2-lines-tabs: its note, its size and its material in words
    moved = await moveRequestFiles(tools, current.id, outcome.orderId, lineMap, await readPeople(tx, [current.id])) // s2-lines-tabs (N8): its files go with it, the SAME files
    const unplaced = sheetsOnOrder(moved)
    if (unplaced) made = { ...made, warnings: [...made.warnings, unplaced] }
    // owb- po1.5 (order workflow): the customer's own columns go with it — the request's columns ON it in their places, each request
    // line's values onto the order lines the map made from it (a line taken out is in no map: its values stay behind).
    ownColumns = await carryOwnColumns(tx, current, outcome.orderId, lineMap, actorId, now)
    // ---- B-CP-076: the customer's prices carried onto the order by the map, in this command (never by place); never converted.
    const priced: PricedOrder = { id: outcome.orderId, companyId: current.companyId, partyId: current.partyId }
    const currency = (await tx.salesOrder.findUniqueOrThrow({ where: { id: outcome.orderId }, select: { currency: true } })).currency
    const pieces = new Map(orderLines.map((line) => [line.id, Number(line.quantity)]))
    const carry = brandPricesOfAccept({
      currency,
      prices: read.map((line) => ({ requestLineId: line.id, brandUnitPrice: priceOrNull(line.brandUnitPrice) })),
      map: lineMap.map((entry) => ({ requestLineId: entry.requestLineId, into: entry.into.map((line) => ({ lineId: line.lineId, pieces: pieces.get(line.lineId) ?? 0 })) })),
    })
    if (carry.length > 0 && currency !== current.currency) made.warnings.push(pricesNotCarriedWords(current.currency, currency))
    else {
      for (const entry of carry) {
        const data = { id: newId(), companyId: current.companyId, partyId: current.partyId, salesOrderId: outcome.orderId, salesOrderLineId: entry.orderLineId, unitPrice: entry.unitPrice, netAmount: entry.netAmount, currency, source: 'PORTAL' as const, sourceFileId: null, note: null, enteredById: null, enteredAt: now }
        await tx.orderBrandPrice.create({ data: { ...data, createdAt: now, updatedAt: now }, select: { id: true } })
        auditBrandPrice(tools, priced, { action: 'brandPrices.fromRequest', after: { ...brandPriceAuditView({ ...data, version: 1 }), requestId: current.id, requestLineIds: [...entry.requestLineIds] } })
      }
      if (carry.length > 0) announceBrandPrices(tools, priced)
      brandPrices = carry.length
    }
    // ---- end B-CP-076
  } else {
    const party = await tx.party.findUniqueOrThrow({ where: { id: current.partyId }, select: { language: true, paymentTermsId: true, paymentTerms: true, defaultDepositPct: true } })
    // S4-B2 (od-s s.4): the quote keeps the customer's note and the date they want in its internal note (the office promises).
    const house = await houseLanguage(tx, current)
    const quoteNote = [cameFromWords(current, house), ...(requested !== null ? [house === 'it' ? `Lo vuole entro il ${requested.split('-').reverse().join('/')}` : `Wanted by ${requested}`] : [])].join(' · ').slice(0, 4000)
    const leathers = await leathersOf(tx, plan, read)
    const agreed = await agreedOrListPrices(tx, {
      companyId: current.companyId,
      partyId: current.partyId,
      day: await companyDay(tx, current.companyId, now),
      chain: [], // the list is the quote's own
      lines: plan.lines.map((line, place) => ({ id: String(place), styleId: line.styleId, colourwayId: line.colourwayId, materialValueId: leathers[place] ?? null, pieces: line.sizes.reduce((sum, size) => sum + size.quantity, 0) })),
    })
    const outcome = await duplicateInto(
      tools,
      {
        from: { requestId: current.id },
        companyId: current.companyId,
        partyId: current.partyId,
        basis: basis.price, // every price below is written on it
        contactId: null,
        language: party.language,
        billToAddressId: null,
        shipToAddressId: current.shipToAddressId,
        // The day typed in the Confirm window is the day this offer promises; none typed: the offer says that it comes with the order.
        promiseDate: body.promiseDate ?? null,
        paymentTermsId: party.paymentTermsId,
        paymentTerms: party.paymentTerms,
        termsText: null,
        termsVersion: null,
        depositPct: party.defaultDepositPct === null ? null : party.defaultDepositPct.toString(),
        depositKind: null,
        // The price the office typed for a line, else the one agreed with this customer. A line priced at the list (the price shown)
        // takes the customer's list price today; one with no price at all is 0 until the office types it on the quote. B-CP-077: a
        // mapped line has no price shown; each planned line goes by its place in the plan (1, 2, …), and what the copy leaves out is
        // said by the request's own line number below.
        lines: plan.lines.map((line, place) => {
          const agreedNow = agreed.get(String(place))
          const own = line.unitPrice ?? (agreedNow ? basis.of(agreedNow.unitPrice) : undefined)
          const leather = leathers[place]
          const shown = priceText(basis.of((line.kind === 'CATALOGUE' ? priceOrNull(byId.get(line.requestLineId)!.unitPriceShown) : null) ?? '0'))
          return { seq: place + 1, kind: 'SIZE_GRID' as const, styleId: line.styleId, colourwayId: line.colourwayId, description: line.description, note: line.note, ...(own === undefined ? { unitPrice: shown, listUnitPrice: shown } : { unitPrice: priceText(own), listUnitPrice: null }), ...(leather ? { leather: { valueId: leather, inPrice: own !== undefined, note: spoken[place] ?? null, line: line.requestSeq } } : {}), sizes: line.sizes.map((size) => ({ size: size.size, quantity: size.quantity, unitPrice: null })) }
        }),
      },
      { customerRef: current.customerRef, internalNote: quoteNote },
    )
    quoteId = outcome.quoteId
    const number = (await tx.quote.findUniqueOrThrow({ where: { id: outcome.quoteId }, select: { number: true } })).number
    // B-CP-077: a place the copy left out whole (a style no longer sold) has no quote line; what it left out names the request's line.
    const left = new Set(outcome.dropped.filter((entry) => entry.size === null).map((entry) => entry.seq - 1))
    made = { number, dropped: outcome.dropped.map((entry) => ({ ...entry, seq: plan.lines[entry.seq - 1]?.requestSeq ?? entry.seq })), warnings: [...plan.warnings, ...outcome.warnings] }
    lineMap = lineMapOf(plan.lines, await tx.quoteLine.findMany({ where: { quoteVersion: { quoteId: outcome.quoteId } }, select: { id: true, seq: true }, orderBy: { seq: 'asc' } }), left)
  }
  await tx.portalOrderRequest.update({ where: { id: current.id }, data: { status: 'ACCEPTED', decidedAt: now, decidedById: actorId, salesOrderId, quoteId, version: current.version + 1 }, select: { id: true } })
  // owr-s2-ov1c (BLOCKS A3): a draft the office started from a request (Inquiry) — that request becomes ORDERED with this order (or, the
  // lead 12-04, QUOTED with this quote), in this command (inquiries/order.ts requestMadeInCommand; a request no longer open stays as it
  // is and the Confirm goes on).
  if (salesOrderId !== null) await requestMadeInCommand(tools, current.id, { as: 'ORDER', id: salesOrderId, number: made.number }, actorId)
  else if (quoteId !== null) await requestMadeInCommand(tools, current.id, { as: 'QUOTE', id: quoteId, number: made.number }, actorId)
  // B-CP-077: + the map (ids and places only: each request line and the lines made from it) and the mapped lines' typed prices.
  const typed = [...(body.lines ?? []), ...(body.map ?? []).flatMap((entry) => entry.into.flatMap((into) => (into.unitPrice === undefined ? [] : [{ lineId: entry.lineId, styleId: into.styleId, unitPrice: into.unitPrice }])))]
  tools.audit({
    recordType: 'PortalOrderRequest',
    recordId: current.id,
    companyId: current.companyId,
    before: { status: 'SENT' },
    after: { status: 'ACCEPTED', as: body.as, salesOrderId, quoteId, number: made.number, prices: markMoney('price', typed), ...(hand.carried.length > 0 ? { handPrices: markMoney('price', hand.carried) } : {}) /* owb-of-wf4 */, lineMap: lineMap.map((entry) => ({ requestLineId: entry.requestLineId, requestSeq: entry.requestSeq, into: entry.into.map((line) => line.lineId) })), /* whom each line is made for: ids of the request's people, never a name */ madeFor: Object.fromEntries(lineMap.flatMap((entry) => entry.into.flatMap((line) => (line.people ? [[line.lineId, [...line.people]]] : [])))), ...(ownColumns.uses > 0 ? { ownColumns } : {}) /* owb- po1.5 */, ...(moved.length > 0 ? { files: moved.map((file) => ({ fileId: file.fileId, category: file.category, recordType: file.to.recordType, recordId: file.to.recordId })) } : {}) /* s2-lines-tabs */ },
  })
  tools.emit({ type: 'portal_order_request.accepted', subject: current.id, companyId: current.companyId, payload: { requestId: current.id, number: current.number!, partyId: current.partyId, salesOrderId, quoteId } })
  return { as: body.as, salesOrderId, quoteId, number: made.number, dropped: made.dropped, warnings: made.warnings, lines: lineMap.map((entry) => ({ ...entry, into: entry.into.map(({ lineId, seq }) => ({ lineId, seq })) })) /* B-CP-077: the answer's own copy (the contract's arrays) */, brandPrices: asMoney('price', brandPrices) /* B-CP-076: how many customer prices it carried, the price grain (contract) */, moved: moved.map((file) => ({ ...file, from: { ...file.from }, to: { ...file.to }, ...(file.also ? { also: [...file.also] } : {}) })) /* s2-lines-tabs */ }
}

/** owb- (b3.2): the request's picture (its three columns) onto the order made from it, at Confirm, in the accept's transaction. */
export async function carryPicture(tx: CommandTools['tx'], requestId: string, orderId: string): Promise<void> {
  const picture = await tx.portalOrderRequest.findUniqueOrThrow({ where: { id: requestId }, select: { pictureFileId: true, pictureSetAt: true, pictureSetById: true } })
  if (!picture.pictureFileId || !picture.pictureSetAt || !picture.pictureSetById) return
  await tx.salesOrder.update({ where: { id: orderId }, data: { pictureFileId: picture.pictureFileId, pictureSetAt: picture.pictureSetAt, pictureSetById: picture.pictureSetById }, select: { id: true } })
}

/**
 * s2-grid (session 2 PR 1, the Owner's plan D4): the draft's lines grid layout (hidden columns, their order, the labels of built-in and
 * own columns) onto the order made from it, at Confirm, in the accept's transaction; none: nothing written (the grid's own).
 */
export async function carryLineLayout(tx: CommandTools['tx'], requestId: string, orderId: string): Promise<void> {
  const { lineLayout } = await tx.portalOrderRequest.findUniqueOrThrow({ where: { id: requestId }, select: { lineLayout: true } })
  if (lineLayout === null) return
  await tx.salesOrder.update({ where: { id: orderId }, data: { lineLayout: lineLayout as Prisma.InputJsonValue }, select: { id: true } })
}

const NO_WORDS = { name: null, line2: null, province: null, contactName: null, phone: null, deliveryNotes: null } as const
/** Each line's own delivery address as an order takes it now: the card of the address book as it reads, else what was typed at the line. */
async function lineAddressesNow(db: Reader, lines: readonly LineRow[]): Promise<Map<string, LineShipTo>> {
  const own = lines.filter((line) => line.shipTo !== null)
  const ids = [...new Set(own.flatMap((line) => (line.shipToAddressId ? [line.shipToAddressId] : [])))]
  const cards = new Map((ids.length === 0 ? [] : await db.partyAddress.findMany({ where: { id: { in: ids }, status: 'ACTIVE' }, select: { id: true, name: true, line1: true, line2: true, postalCode: true, city: true, province: true, country: true, contactName: true, phone: true } })).map((card) => [card.id, card]))
  return new Map(own.map((line) => {
    const card = line.shipToAddressId ? cards.get(line.shipToAddressId) : undefined
    return [line.id, card ? lineShipToOf(card) : (line.shipTo as unknown as LineShipTo)]
  }))
}

/**
 * s2-grid (session 2 PR 1, the Owner's plan D8): a request line's own delivery address (its copy and its address-book entry) onto
 * every order line the accept's map made from it, in the accept's transaction. A line going "as the order" writes nothing.
 * An address of the address book is taken as its card reads now, as the order's own is: a card corrected since is not shipped by its old words.
 */
export async function carryLineAddresses(tx: CommandTools['tx'], read: readonly LineRow[], lineMap: readonly AcceptLineMapEntry[]): Promise<void> {
  const byId = new Map(read.map((line) => [line.id, line]))
  const copies = await lineAddressesNow(tx, read)
  for (const entry of lineMap) {
    const line = byId.get(entry.requestLineId)
    const copy = line ? copies.get(line.id) : undefined
    if (!line || !copy) continue
    for (const into of entry.into) await tx.salesOrderLine.update({ where: { id: into.lineId }, data: { shipTo: copy as unknown as Prisma.InputJsonValue, shipToAddressId: line.shipToAddressId }, select: { id: true } })
  }
}

/**
 * s2-lines-tabs (session 2 PR 3, plan item 6 and review 7): the customer's own words of a row onto every order line made from it, where
 * both doors go on reading them: its note (never in the line's internal note), its size in words when its product's scale has none such,
 * and its material in words when that is no leather of the product. In the accept's transaction; `orderLines` are the plan's, in its order.
 */
async function carryCustomerWords(tx: CommandTools['tx'], read: readonly LineRow[], planned: readonly PlannedLine[], orderLines: readonly { readonly id: string }[], leathers: readonly (string | null)[]): Promise<void> {
  const byId = new Map(read.map((line) => [line.id, line]))
  for (const [place, line] of planned.entries()) {
    const material = leathers[place] ? null : materialOf({ choices: choicesOf(byId.get(line.requestLineId)?.choices), colourwayName: null })
    // Only what the row says: a size the order itself keeps as a custom one stays (orders/manual).
    const words = { ...(line.customerNote ? { customerNote: line.customerNote } : {}), ...(line.sizeText ? { sizeText: line.sizeText } : {}), ...(material ? { materialText: material.slice(0, 200) } : {}) }
    if (Object.keys(words).length === 0) continue
    await tx.salesOrderLine.update({ where: { id: orderLines[place]!.id }, data: words, select: { id: true } })
  }
}

/**
 * owr-s2-fl4 (the full list row 10; design rec.js:117: one record from Sent to confirmed, so the flag simply stays): the request's
 * "Restrict on the floor" (its three columns) onto the order made from it, at Confirm, in the accept's transaction — the baskets are
 * restricted from the first print. Not restricted: nothing written (the order's default is open).
 */
export async function carryRestriction(tx: CommandTools['tx'], requestId: string, orderId: string): Promise<void> {
  const restriction = await tx.portalOrderRequest.findUniqueOrThrow({ where: { id: requestId }, select: { floorRestricted: true, floorRestrictedAt: true, floorRestrictedById: true } })
  if (!restriction.floorRestricted) return
  await tx.salesOrder.update({ where: { id: orderId }, data: { floorRestricted: true, floorRestrictedAt: restriction.floorRestrictedAt, floorRestrictedById: restriction.floorRestrictedById }, select: { id: true } })
}

const logoNotCarriedWords = ({ name, reason }: CarriedArtwork['notCarried'][number]): Words => ({ it: `Il logo ${name} non è passato: ${reason.it}`, en: `The logo ${name} was not carried: ${reason.en}` })
const pricesNotCarriedWords = (from: string, to: string): Words => ({
  it: `I prezzi del cliente sono in ${from}, l’ordine in ${to}: non sono passati (un prezzo non si converte mai).`,
  en: `The customer's prices are in ${from}, the order in ${to}: they were not carried (a price is never converted).`,
})

/** Whether somebody of the customer reads the portal's news (the portal is on and one of its people may sign in): the window says so only then. */
export async function portalHears(caller: CommandCaller, partyId: string): Promise<boolean> {
  return caller.withClient(async (client) => (await client.portalSettings.count({ where: { partyId, portalOn: true } })) > 0 && (await client.user.count({ where: { partyId, audience: 'PARTNER', status: 'ACTIVE' } })) > 0)
}

/** What the accept made, as the window reads it: its logos, and those not carried said in its warnings. */
/** What the order made is now: confirmed, or waiting and for whom. The customer hears "confirmed" only of one that is. */
interface MadeStands {
  readonly confirmed: boolean
  readonly waitsFor: 'CREDIT' | 'YES' | 'MEASUREMENTS' | null
  readonly told: boolean
}
async function standsOf(caller: CommandCaller, partyId: string, salesOrderId: string | null): Promise<MadeStands> {
  if (salesOrderId === null) return { confirmed: false, waitsFor: null, told: false }
  const waitsFor = await caller.withClient(async (client) => {
    const order = await client.salesOrder.findUniqueOrThrow({ where: { id: salesOrderId }, select: { status: true } })
    return order.status === 'PENDING_APPROVAL' ? ((await whatItWaitsFor(client, salesOrderId)) ?? 'YES') : null
  })
  return { confirmed: waitsFor === null, waitsFor, told: waitsFor === null && (await portalHears(caller, partyId)) }
}
function madeView({ moved: _moved, ...result }: Awaited<ReturnType<typeof acceptInCommand>>, artwork: CarriedArtwork, stands: MadeStands) {
  return { ...result, ...stands, warnings: [...result.warnings, ...artwork.notCarried.map(logoNotCarriedWords)].map((words) => ({ it: words.it, en: words.en })), artwork: { carried: artwork.carried.map((entry) => ({ ...entry })), notCarried: artwork.notCarried.map(({ sourceFileId, name, reason }) => ({ sourceFileId, name, reason: reason.en })) } }
}

/** `clock`: the routes pass the app's (B-W2b-F13b: a waiting ship-to approved here is never decided before it was asked). */
export async function acceptRequest(caller: CommandCaller, requestId: string, sent: SentAcceptBody, idempotencyKey?: string, clock: Clock = serverClock, files: FilesRuntime | null = null /* B-CP-077: the logos' carry */) {
  const { context, row } = await officeRequest(caller, requestId)
  const scope = { companyId: row.companyId, partyId: row.partyId }
  assertMay(context, ORDERS_MANAGE, scope, 'Order request')
  if (sent.as === 'QUOTE' && !can(actorOf(context), QUOTES_MANAGE, scope)) throw new ForbiddenError('Making a quote needs the right to make quotes for this customer.', 'Per fare un’offerta a questo cliente ti serve il permesso di fare offerte.')
  const problem = decisionProblem(row.status as RequestStatus)
  if (problem) throw new InvalidStateError(problem)
  // B-CP-077: the lines and their map judged first (400 / 409 in words, nothing written); again inside the command.
  // s2-lines-tabs (D3): a body that makes a product or a colour is judged inside the command only, once they are made.
  const body = bodyAsSent(sent)
  if (body) planOf({ number: row.number, as: body.as, lines: acceptFactsOf(await caller.withClient((client) => valuedLines(client, row.id, filledByMap(body))) /* s2-grid (N3) */, await caller.withClient((client) => readPeople(client, [row.id]))), map: body.map ?? [], prices: body.lines ?? [], madeToMeasureOrder: mtmAsOrderPassed(body) /* owr-s2-ov2a (A12) */, sizesToFollow: sizesToFollowPassed(body) /* owr-s2-ov2b */ })
  const { result } = await runCommand(caller, { name: 'portalOrdering.accept', idempotencyKey, input: { requestId, ...sent } }, async (tools) => {
    const current = await lockRequest(tools.tx, requestId, sent.version)
    const again = decisionProblem(current.status as RequestStatus)
    if (again) throw new InvalidStateError(again)
    const made = await madeBodyIn(tools, current, sent) // s2-lines-tabs (D3, D7)
    const accepted = await acceptInCommand(tools, current, made.body, context.actorId) // od-s s.4: the accept's body, moved
    return { ...accepted, warnings: [...made.warnings, ...accepted.warnings] }
  }, { ...COMMAND_SETTINGS, clock })
  // B-CP-077: the request's logos carried to what it became (after the command: the order stands even when a file cannot be copied).
  const artwork = await carryArtwork(() => files ?? processFiles(), caller, { id: row.id, companyId: row.companyId, partyId: row.partyId, number: row.number }, result)
  return { ...(await officeRequestView(caller, requestId)), made: madeView(result, artwork, await standsOf(caller, row.partyId, result.salesOrderId)) }
}

// ---- od-s s.4 (order start, 13-backend § 5; L6, L10 b; Owner yes 2a): Confirm -------------------------------------------------------

// ---- owr-s2-ov2a (design/finish-audit-2026-12-03 BLOCKS A8, A12 with S4's A20 / A21; the override kit; THE LEAD'S WORD d3 2026-12-04:
// "ONE 409 for ONE press") ------------------------------------------------------------------------------------------------------
/** One check per code (the window asks each once): the words of one code's checks joined. */
function oneByCode(checks: readonly CheckResult[]): CheckResult[] {
  const out = new Map<string, CheckResult>()
  for (const check of checks) {
    const seen = out.get(check.code)
    out.set(check.code, !seen ? check : seen.words.includes(check.words) ? { ...seen, overridable: seen.overridable && check.overridable } : joinedCheck(seen, check))
  }
  return [...out.values()]
}

/** A8: a draft's Send problems as the Confirm's checks (factory-domain confirmSendChecks; the office prices again: no price check). */
async function sendChecksOf(tx: CommandTx, current: RequestRow, day: BusinessDate): Promise<CheckResult[]> {
  const lines = await readLines(tx, [current.id])
  const problems = await sendProblems(tx, current, lines, day, false, await readPeople(tx, [current.id]))
  const styleIds = [...new Set(lines.flatMap((line) => (line.styleId ? [line.styleId] : [])))]
  const archived = new Set((styleIds.length === 0 ? [] : await tx.style.findMany({ where: { id: { in: styleIds }, status: 'ARCHIVED' }, select: { id: true } })).map((style) => style.id))
  const byId = new Map(lines.map((line) => [line.id, line]))
  return confirmSendChecks(
    problems.map((problem) => {
      const line = problem.lineId ? byId.get(problem.lineId) : undefined
      return { code: problem.code, seq: line?.seq ?? null, styleArchived: line?.styleId ? archived.has(line.styleId) : false }
    }),
  )
}

/**
 * Every check of this Confirm a person may pass with a reason, gathered in its command BEFORE anything is written: a draft's Send
 * checks (A8), a made-to-measure row as an order (A12, MTM_AS_ORDER), a size in words that names none (SIZE_NOT_NAMED) and the order's own stops as its command would meet them — the
 * plan's `override/<CODE>` problems (orders/manual planManualOrder: a style, colour or size its product does not take yet, S4's A20;
 * a minimum order quantity, A21). Not passed: ONE 409 naming every code (a hard stop as `check/…`); passed: the act goes on, every
 * audit row of it carries `overridden`, and each later step passes its own (the order's addToStyleAnyway and passPlanOverrides). `made`:
 * what this Confirm added to the customer's own designs (s2-lines-tabs), said first and passed with the rest. A
 * problem nobody passes (a price to type, an address) answers after, as today.
 */
async function passConfirmChecks(tools: CommandTools, current: RequestRow, body: AcceptBody, made: readonly CheckResult[]): Promise<void> {
  const { checks, newAddresses } = await confirmChecksOf(tools, current, body, made)
  const unread = addressesUnread(newAddresses, body.addressesRead)
  // An address nobody read is asked with everything else this press still lacks: ONE refusal.
  if (unread.length > 0) throw addressUnreadError(unread, overrideIssues(overrideOutcome(checks, body.override).refused))
  await passChecks(tools, checks, body.override)
}

/** The addresses this request goes to, and why a yes to one is given. */
const addressesOf = async (tx: CommandTx, current: RequestRow) => ({ partyId: current.partyId, addressIds: await addressIdsOfRequest(tx, current), because: { type: 'PortalOrderRequest', id: current.id, number: current.number } })

/** The checks themselves, one for each code, and the sizes the window asks at their lines: the Confirm passes them, its look only reads them. */
async function confirmChecksOf(tools: CommandTools, current: RequestRow, body: AcceptBody, made: readonly CheckResult[]): Promise<{ readonly planned: readonly PlannedLine[]; readonly checks: readonly CheckResult[]; readonly sizeQuestions: readonly SizeQuestion[]; readonly choices: readonly OptionQuestion[]; readonly problems: readonly Issue[]; /** The addresses the customer added that this order goes to, as they were before this yes. */ readonly newAddresses: readonly AddressShown[] }> {
  const { tx, now } = tools
  const checks: CheckResult[] = [...made, ...(current.status === 'DRAFT' ? await sendChecksOf(tx, current, await companyDay(tx, current.companyId, now)) : [])]
  const problems: Issue[] = []
  // The yes to the order is the yes to an address the customer added for it, so the order is planned with it (a look is rolled back, it approves nothing).
  // The press refuses one that was not read (passConfirmChecks), and nothing of this stays.
  const { waiting: newAddresses } = await approveReadAddresses(tools, { ...(await addressesOf(tx, current)), read: 'LOOK' })
  const { read, plan, mtm, sizes, sizeQuestions } = await acceptPlanIn(tx, current, body, true, tools.now)
  if (body.as === 'ORDER') await readyForFirstOrder(tools, current.companyId, plan.lines.filter((line) => line.kind !== 'MADE_TO_MEASURE' && line.madeToMeasure !== true).map((line) => ({ styleId: line.styleId, colourwayId: line.colourwayId, sizes: line.sizes.map((row) => row.size) })))
  if (mtm) checks.push(mtm)
  if (sizes) checks.push(sizes) // s2-lines-tabs: "as the sample" names no size
  // The order's own stops while nothing hard stops the Confirm (TOO_MANY_LINES refuses as it is; the rest is asked once it is fixed).
  // owr-s2-ov3 (BLOCKS A15–A18, A11's address): with the person's rights — the customer blocked or archived, on hold, its PO number
  // and "Address later" (no delivery address on the draft nor a default one) — each `override/<CODE>`, or `check/<CODE>` (named in
  // the same 409, never passed) for one who may not lift it.
  // A size still to pick is asked beside them (its line is planned in the size it would have), so the window shows every question at once; a choice that a
  // product wants first too.
  const options = body.as === 'ORDER' ? await optionsOfLines(tx, plan, read, body) : []
  const choices = await optionQuestionsOf(tx, options.map((picks, place) => ({ lineId: plan.lines[place]!.requestLineId, seq: plan.lines[place]!.requestSeq, styleId: plan.lines[place]!.styleId, picks })))
  const toChoose = optionToPickCheck(choices)
  if (toChoose) checks.push(toChoose)
  if (body.as === 'ORDER' && checks.every((check) => check.overridable || check.code === SIZE_NOT_NAMED || check.code === OPTION_NOT_PICKED)) {
    const order = await planManualOrder(tx, await orderBodyOf(tx, current, plan, read, body, now), now, null, tools.context)
    // owr-s2-ov2b (BLOCKS A11, A13): "Sizes to follow" names the request's own lines ("Line 2: sizes come later"), not the order's places.
    const toFollow = [...new Set(plan.lines.filter((line) => line.pieces !== undefined && line.kind !== 'MADE_TO_MEASURE' && line.measured !== true).map((line) => line.requestSeq))]
    if (isIssueList(order)) {
      for (const issue of order) {
        const check = kitCheckOf(issue)
        if (check) checks.push(check.code === SIZES_TO_FOLLOW ? { ...check, words: SIZES_TO_FOLLOW_WORDS.confirm(toFollow) } : check)
        else {
          const at = /^body\/lines\/(\d+)\/options(?:\/groups\/([^/]+))?/.exec(issue.path)
          const line = at ? plan.lines[Number(at[1])] : undefined
          // Asked at its line already; any other word on a line's options says which line.
          if (line && choices.some((choice) => choice.lineId === line.requestLineId && (at![2] === undefined || at![2] === choice.groupId))) continue
          problems.push(line ? { ...issue, ...onItsLine(line.requestSeq, issue) } : issue)
        }
      }
    }
  }
  return { checks: oneByCode(checks), sizeQuestions, choices, problems, newAddresses, planned: plan.lines }
}
// ---- end owr-s2-ov2a

/**
 * What the Confirm body types for each row (the office's map: a style and colour on every line it is made into, the sizes — or, for
 * one line made into one, the row's own size run or its people's sizes when each has one); a row not in the map keeps its own.
 */
function typedByBody(lines: readonly LineRow[], people: readonly PersonRow[], body: AcceptBody): Map<string, ConfirmTyped> {
  const out = new Map<string, ConfirmTyped>()
  for (const entry of body.map ?? []) {
    const line = lines.find((row) => row.id === entry.lineId)
    if (!line || entry.into.length === 0) continue
    const own = line.sizes.length > 0 || (line.byPerson && peopleSizesOf(line, people).length > 0 && peopleSizesOf(line, people).every((size) => size !== null))
    out.set(line.id, { style: true, colour: true, pieces: entry.into.every((into) => (into.sizes?.length ?? 0) > 0) || (entry.into.length === 1 && own) })
  }
  for (const lineId of body.madeColours?.keys() ?? []) out.set(lineId, { style: false, colour: true, pieces: false }) // s2-lines-tabs: its own design's, made here
  return out
}

/**
 * The Confirm's hold, before anything is written (and again inside its command): 409 in words when the order still lacks something.
 * owr-s2-ov3 (BLOCKS A11's address, A18): an ORDER is no longer held for its delivery address — "Address later" is the order's own
 * warning (ADDRESS_LATER, asked in the Confirm's ONE 409: passConfirmChecks); its style, colour and pieces by size still hold it.
 */
async function confirmHold(db: Reader, row: RequestRow, body: AcceptBody): Promise<void> {
  const lines = await valuedLines(db, row.id, filledByMap(body)) // s2-grid (N3): a row with no value is dropped in the command, never held for (one the map fills has its value)
  const people = await readPeople(db, [row.id])
  const address = row.shipToAddressId === null ? await db.partyAddress.findFirst({ where: { partyId: row.partyId, status: 'ACTIVE', isDefaultShipTo: true, kinds: { has: 'SHIP_TO' } }, select: { id: true, status: true, isDefaultShipTo: true } }) : await db.partyAddress.findFirst({ where: { id: row.shipToAddressId, partyId: row.partyId }, select: { id: true, status: true, isDefaultShipTo: true } })
  const draft = draftStillOpen(lines, people, row, shipToInUseOf(row, address ? [address] : []), await companyDay(db, row.companyId, serverClock.now()), typedByBody(lines, people, body))
  // owr-s2-ov2b (BLOCKS A11, A13): nor for the pieces by size of a row with its count (its people, or its total) — "Sizes to follow"
  // is the order's warning (SIZES_TO_FOLLOW, asked in the Confirm's ONE 409); a row with no count at all stays held (a line has a piece).
  const counted = new Set(acceptFactsOf(lines, people).filter((line) => countOfRow(line) !== null).map((line) => line.seq))
  // An offer is made without an address too: its own page asks it before it is sent. One that is named and cannot be used holds it.
  const open =
    body.as === 'ORDER'
      ? { ...draft, items: draft.items.filter((item) => item.kind !== 'SHIP_TO' && !(item.kind === 'PIECES' && item.seq !== null && counted.has(item.seq))) }
      : { ...draft, items: draft.items.filter((item) => item.kind !== 'SHIP_TO' || row.shipToAddressId !== null) }
  const words = confirmHeldWords(open, lines.length, body.as)
  if (words) throw new DomainError('conflict', words.en, [{ path: 'refusal/CONFIRM_HELD', ...inWords(words.en, words.it) }, ...open.items.filter((item) => item.state === 'MISSING').map((item) => ({ path: item.seq === null ? `stillOpen/${item.kind}` : `stillOpen/lines/${item.seq}/${item.kind}`, ...inWords(words.en, words.it) }))], words)
}

/** What the history says of an order confirmed before its price: the person saw it said, a price holder has a card for it. */
export const PRICE_LATER_REASON = 'Confirmed before its price: it is set later. No invoice before that.'

/**
 * "The price comes later" is said in the Confirm window, never asked: a missing price is no fault of the person who confirms. The body says
 * that it was said (`priceLater`); the stop then passes with the app's own words, and the person's words and ticks stay as they were typed.
 */
export function withPriceLater(sent: SentAcceptBody): SentAcceptBody {
  if (sent.priceLater !== true || sent.override?.codes.includes(PRICE_TO_FOLLOW)) return sent
  const typed = sent.override?.reason.trim() ?? ''
  const codes = [...(sent.override?.codes ?? [])]
  const ticked = typed === '' ? codes : [...(sent.override?.ticked ?? [])]
  return { ...sent, override: { reason: typed === '' ? PRICE_LATER_REASON : `${typed} · ${PRICE_LATER_REASON}`.slice(0, OVERRIDE_REASON.max), codes: [...codes, PRICE_TO_FOLLOW], ...(ticked.length > 0 ? { ticked } : {}) } }
}

/**
 * Inside a command that is ALWAYS rolled back (./confirm-look.ts): what the Confirm of this body meets now — the products and colours it would
 * make are made, its hold and its checks are read as the press reads them, nothing of it stays.
 */
export async function lookAtConfirmIn(tools: CommandTools, requestId: string, version: number, sent: SentAcceptBody) {
  const current = await lockRequest(tools.tx, requestId, version)
  if (current.status !== 'DRAFT' && current.status !== 'SENT') throw new InvalidStateError(decisionProblem(current.status as RequestStatus) ?? 'This request is no longer open.')
  await dropEmptyRowsInCommand(tools, current, tools.context.audience === 'office' ? tools.context.actorId : '', filledByMap(sent))
  const { body, warnings, checks } = await madeConfirmBodyIn(tools, current, sent)
  // What its lines still lack is said beside everything else that can be known already, not before it.
  const held = await confirmHold(tools.tx, current, body).then(() => null, heldWords)
  const met = await confirmChecksOf(tools, current, body, checks).catch(async (error: unknown) => {
    // A line without its product cannot be planned: its own words above say so.
    if (held === null) throw error
    heldWords(error)
    return { planned: [], checks, sizeQuestions: [], choices: [], problems: [], newAddresses: await waitingAddresses(tools.tx, current.partyId, await addressIdsOfRequest(tools.tx, current)) }
  })
  // Where a line goes when it does not go with the order, in full, as the order takes it.
  const lines = await readLines(tools.tx, [current.id])
  const copies = await lineAddressesNow(tools.tx, lines)
  const lineAddresses = lines.flatMap((line) => {
    const copy = copies.get(line.id)
    return copy ? [{ seq: line.seq, addressId: line.shipToAddressId, words: addressInFull({ ...NO_WORDS, ...copy }) }] : []
  })
  return { current, warnings, held: held?.en ?? null, heldIt: held?.it ?? null, lineAddresses, ...met, ...(held === null && body.as === 'ORDER' ? await aboutOrderOf(tools, current, body, met.checks) : { about: null, prices: null }) }
}
/** What each line of the order this Confirm would make costs and where that comes from, and the deposit it asks: said before the press, never taken silently. */
export interface ConfirmPrices {
  readonly currency: string
  /** `seq`: the customer's own line. `seen`: the customer read this price before (shown, agreed, or its own); false: it read none, the confirmation tells it. */
  readonly lines: readonly { readonly seq: number; readonly from: PriceFrom; readonly price: string | null; readonly pieces: number; readonly seen: boolean }[]
  readonly depositAmount: number | null
}
/** The order this Confirm would make, as the credit and the rules for a second person read it, every question of it answered, and its prices; null: it cannot be made yet. */
async function aboutOrderOf(tools: CommandTools, current: RequestRow, body: AcceptBody, checks: readonly CheckResult[]): Promise<{ readonly about: AboutOrder | null; readonly prices: ConfirmPrices | null }> {
  const { read, plan, basis } = await acceptPlanIn(tools.tx, current, body, true, tools.now)
  // What the customer read before is without VAT, as every price of a request: compared as this order would write it.
  const known = (price: string | null | undefined): string | null => (price === null || price === undefined ? null : basis.of(price))
  const codes = [...new Set(checks.filter((check) => check.overridable).map((check) => check.code))]
  const order = await planManualOrder(tools.tx, { ...(await orderBodyOf(tools.tx, current, plan, read, body, tools.now)), override: { reason: 'A look before the press.', codes } }, tools.now, null, tools.context)
  if (isIssueList(order)) return { about: null, prices: null }
  const asked = new Map(read.map((line) => [line.seq, line]))
  // A price we asked them about before the Confirm: they read it there.
  const shown = await pricesAskedOf(tools.tx, 'REQUEST', current.id, tools.now)
  const lines = order.priced.lines.flatMap((line, place): ConfirmPrices['lines'][number][] => {
    const seq = plan.lines[place]?.requestSeq
    if (seq === undefined) return []
    const from: PriceFrom = line.priceToFollow === true ? 'NONE' : line.yearPrice === 'OFFER' ? 'OFFER' : (line.priceSource ?? 'LIST')
    const own = asked.get(seq)
    const read = (own !== undefined && samePrice(known(shown.get(own.id)), priceText(line.unitPrice))) || readThisPrice(priceText(line.unitPrice), { unitPriceShown: known(priceOrNull(own?.unitPriceShown ?? null)), brandUnitPrice: known(priceOrNull(own?.brandUnitPrice ?? null)) })
    return [{ seq, from, price: from === 'NONE' ? null : priceText(line.unitPrice), pieces: line.quantity, seen: from === 'NONE' || from === 'AGREED' || read }]
  })
  return {
    about: { companyId: current.companyId, partyId: current.partyId, gross: order.priced.grossAmount, shape: shapeOfPlan(order, 'NORMAL'), orderId: null, measuresOpen: false },
    prices: { currency: order.currency, lines, depositAmount: order.depositAmount },
  }
}
/** A stop in words, in both languages where it is known in both (anything else is thrown on). */
function heldWords(error: unknown): { readonly en: string; readonly it: string | null } {
  if (error instanceof DomainError && !(error instanceof ForbiddenError) && !(error instanceof NotFoundError)) return { en: error.message, it: wordsOfRefusal(error.message, error.words, error.issues)?.it ?? null }
  throw error
}

/**
 * POST /sales/order-requests/:requestId/confirm — ONE command as the office person: the request locked at its version; if it is
 * still a DRAFT, the Send's checks (only what holds a Send: an invalid value, never a missing one), its number (PORTAL_REQUEST),
 * DRAFT → SENT (sent by the office person, audited `byOffice`, portal_order_request.sent); then the accept, as acceptRequest's
 * (`acceptInCommand`). Held (409, in words) while, after the body, a row still has no style, colour or pieces by size (owr-s2-ov2b, an
 * ORDER: pieces by size only for a row with no count — one with its count asks "Sizes to follow" in the ONE 409), or (a QUOTE;
 * owr-s2-ov3: an ORDER asks "Address later" instead) no delivery address is in use; an open choice never holds it (its words go to the order line). orders.manage over the company and the
 * customer (quotes.manage too for a quote).
 * owr-s2-ov2a (BLOCKS A8, A9, A12): the Send's checks and a made-to-measure row as an ORDER are warnings, asked with the order's own
 * stops in ONE 409 before anything is written (passConfirmChecks; TOO_MANY_LINES stays a hard stop); a wanted day that has passed is
 * cleared in the command (the draft's own column, audited) and the answer's warnings say so.
 */
export async function confirmRequest(caller: CommandCaller, requestId: string, typed: SentAcceptBody, idempotencyKey?: string, clock: Clock = serverClock, files: FilesRuntime | null = null) {
  const { context, row } = await officeRequest(caller, requestId)
  const scope = { companyId: row.companyId, partyId: row.partyId }
  assertMay(context, ORDERS_MANAGE, scope, 'Order request')
  if (typed.as === 'QUOTE' && !can(actorOf(context), QUOTES_MANAGE, scope)) throw new ForbiddenError('Making a quote needs the right to make quotes for this customer.', 'Per fare un’offerta a questo cliente ti serve il permesso di fare offerte.')
  // This very press again, after its answer was lost: the command gives the first answer again. The checks before it would see their own act ("no longer open").
  const again = await answeredBefore(caller, 'portalOrdering.confirm', idempotencyKey)
  if (!again && row.status !== 'DRAFT' && row.status !== 'SENT') throw new InvalidStateError(decisionProblem(row.status as RequestStatus) ?? 'This request is no longer open.')
  const sent = withPriceLater(typed)
  // s2-lines-tabs (D3): a body that makes a product or a colour is judged inside the command only, once they are made.
  // So is one whose rows name a design of the customer's own that this Confirm completes (the lead's decision of 2026-12-17).
  const asSent = again || (await caller.withClient((client) => completesDesign(client, row, sent))) ? null : bodyAsSent(sent)
  if (asSent) await caller.withClient((client) => confirmHold(client, row, asSent))
  if (asSent) planOf({ number: row.number, as: asSent.as, lines: acceptFactsOf(await caller.withClient((client) => valuedLines(client, row.id, filledByMap(asSent))) /* s2-grid (N3) */, await caller.withClient((client) => readPeople(client, [row.id]))), map: asSent.map ?? [], prices: asSent.lines ?? [], madeToMeasureOrder: true /* owr-s2-ov2a (A12): asked in the command's ONE 409 */, sizesToFollow: true /* owr-s2-ov2b: so is SIZES_TO_FOLLOW */ })
  const { result } = await runCommand(caller, { name: 'portalOrdering.confirm', idempotencyKey, input: { requestId, ...typed } }, async (tools) => {
    const { tx, now } = tools
    let current = await lockRequest(tx, requestId, sent.version)
    if (current.status !== 'DRAFT' && current.status !== 'SENT') throw new InvalidStateError(decisionProblem(current.status as RequestStatus) ?? 'This request is no longer open.')
    if (current.discardAt !== null) throw new InvalidStateError(DISCARD_WORDS.BY_CUSTOMER.en, DISCARD_WORDS.BY_CUSTOMER.it)
    await dropEmptyRowsInCommand(tools, current, context.actorId, filledByMap(sent)) // s2-grid (N3): a row with no value never becomes an order line; one the map fills has its value
    // s2-lines-tabs (D3, D7): the new products and colours first, in this command: a check below that refuses leaves none of them.
    // The customer's own draft designs next: a colour or sizes they still lack, asked in the ONE 409 below (other-products/own-design.ts).
    const { body, warnings, checks } = await madeConfirmBodyIn(tools, current, sent)
    await confirmHold(tx, current, body)
    await passConfirmChecks(tools, current, body, checks) // owr-s2-ov2a: every check this Confirm may pass, ONE 409, before anything is written
    let cleared: BusinessDate | null = null
    if (current.status === 'DRAFT') {
      const day = await companyDay(tx, current.companyId, now)
      const lines = await readLines(tx, [current.id])
      const people = await readPeople(tx, [current.id])
      // owr-s2-ov2a (BLOCKS A9, a bug): a wanted day that has passed is cleared first — the draft's own column (DRAFT → DRAFT, audited),
      // as the accept leaves it off the order — and the answer says so; the database's Send rule (no wanted day before the send) stays.
      const wanted = dayText(current.requestedDate)
      if (wanted !== null && wanted < day) {
        await tx.portalOrderRequest.update({ where: { id: current.id }, data: { requestedDate: null, version: current.version + 1, updatedAt: now }, select: { id: true } })
        tools.audit({ recordType: 'PortalOrderRequest', recordId: current.id, companyId: current.companyId, before: { requestedDate: wanted }, after: { requestedDate: null, pastDayCleared: true } })
        current = (await readRequest(tx, current.id))!
        cleared = wanted
      }
      // owb- po1.2 (G1 (d)): a draft the customer took back keeps the number of its first Send (never a new one).
      const number = current.number ?? (await allocateNumber(tools, { companyId: current.companyId, kind: 'PORTAL_REQUEST' }, { type: 'PortalOrderRequest', id: current.id })).formatted
      await tx.portalOrderRequest.update({ where: { id: current.id }, data: { status: 'SENT', number, sentAt: now, sentById: context.actorId, version: current.version + 1 }, select: { id: true } })
      const pieces = Math.max(1, lines.reduce((sum, line) => sum + piecesOfLine(line, people), 0))
      tools.audit({ recordType: 'PortalOrderRequest', recordId: current.id, companyId: current.companyId, before: { status: 'DRAFT' }, after: { status: 'SENT', number, lines: lines.length, pieces, byOffice: true } })
      tools.emit({ type: 'portal_order_request.sent', subject: current.id, companyId: current.companyId, payload: { requestId: current.id, number, partyId: current.partyId, source: current.source, lines: lines.length, pieces } })
      current = (await readRequest(tx, current.id))!
    }
    const accepted = await acceptInCommand(tools, current, body, context.actorId)
    return { ...accepted, warnings: [...(cleared === null ? [] : [dateClearedWords(cleared)]) /* owr-s2-ov2a (A9) */, ...warnings, ...accepted.warnings] }
  }, { ...COMMAND_SETTINGS, clock })
  // The request's own number now (a draft got its number inside the command), for the logos' carry.
  const numbered = await caller.withClient((client) => readRequest(client, requestId))
  const artwork = await carryArtwork(() => files ?? processFiles(), caller, { id: row.id, companyId: row.companyId, partyId: row.partyId, number: numbered?.number ?? row.number }, result)
  return { ...(await officeRequestView(caller, requestId)), made: madeView(result, artwork, await standsOf(caller, row.partyId, result.salesOrderId)) }
}
// ---- end od-s s.4

export async function refuseRequest(caller: CommandCaller, requestId: string, body: { readonly version: number; readonly reason: string }, idempotencyKey?: string) {
  const { context, row } = await officeRequest(caller, requestId)
  assertMay(context, ORDERS_MANAGE, { companyId: row.companyId, partyId: row.partyId }, 'Order request')
  const state = decisionProblem(row.status as RequestStatus)
  if (state) throw new InvalidStateError(state)
  const words = refuseReasonProblem(body.reason)
  if (words) throw new ValidationError(words, [{ path: 'body/reason', message: words }])
  await command(caller, { name: 'portalOrdering.refuse', idempotencyKey, input: { requestId, ...body } }, async (tools) => {
    const current = await lockRequest(tools.tx, requestId, body.version)
    const again = decisionProblem(current.status as RequestStatus)
    if (again) throw new InvalidStateError(again)
    const reason = body.reason.trim()
    await tools.tx.portalOrderRequest.update({ where: { id: current.id }, data: { status: 'REFUSED', decidedAt: tools.now, decidedById: context.actorId, refuseReason: reason, version: current.version + 1 }, select: { id: true } })
    tools.audit({ recordType: 'PortalOrderRequest', recordId: current.id, companyId: current.companyId, before: { status: 'SENT' }, after: { status: 'REFUSED' }, reason })
    tools.emit({ type: 'portal_order_request.refused', subject: current.id, companyId: current.companyId, payload: { requestId: current.id, number: current.number!, partyId: current.partyId } })
    return null
  })
  return officeRequestView(caller, requestId)
}

export { readRequest }
