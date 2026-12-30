import type { Uom } from '@nexus/factory-db'
import { inWords, ConflictError, DomainError, ForbiddenError, InvalidStateError, NotFoundError, ValidationError, type Issue, bothOf } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { can } from '@nexus/factory-domain/core/permissions'
import { parseInstant } from '@nexus/factory-domain/core/time'
import { QUANTITY_SCALE, quantityText } from '@nexus/factory-domain/inventory/ledger/moves'
import { baseQuantityOf } from '@nexus/factory-domain/inventory/ledger/units'
import { INVENTORY_RECEIVE, INVENTORY_STOCK_VIEW } from '@nexus/factory-domain/inventory/permissions'
import { type CheckResult, type OverrideInput, inBoth } from '@nexus/factory-domain/core/overrides'
import { INVENTORY_RECEIVE_OVERRIDE } from '@nexus/factory-domain/inventory/overrides/permissions'
// owr-ov-fmig (BLOCKS F14, F16, F20, F39): the receipt's stops a person passes with a reason (the override kit).
import {
  endedLineWords, endedLineWordsIt,
  mayReceiveEndedLine,
  notByLotWords, notByLotWordsIt,
  PPE_CERTIFICATE_NOT_BY_LOT,
  RECEIVE_LINE_ENDED,
  RECEIVE_OTHER_ARTICLE,
  RECEIVE_OTHER_COLOUR,
  receiveOrderCheck,
  substituteWords, substituteWordsIt,
  type ReceiveMay,
} from '@nexus/factory-domain/inventory/receipts/receive-overrides'
import {
  differenceWords,
  dyeBatchNote,
  hideAreaUnit,
  hideCountNote,
  hideLineUnit,
  isAreaUnit,
  lineDifference,
  lineShapeProblems,
  lotStart,
  lotStateWords,
  orderStatusAfter,
  RECEIPT_LIMITS,
  thicknessNote,
  type LotStart,
  type ReceiptNote,
} from '@nexus/factory-domain/inventory/receipts/rules'
import { lotBasesOf, orderQuantityOf, receivedBase, receivedShapeProblems, receivedUnitOf, type ReceivedUnit } from '@nexus/factory-domain/inventory/receipts/conversion'
import type { PurchaseOrderStatus } from '@nexus/factory-domain/purchasing/orders'
import { sourceFor } from '@nexus/factory-domain/purchasing/sources/sources'
import { Dec, parseDecimal, ZERO, type Decimal } from '@nexus/factory-domain/tax/decimal'
import { command, type CommandCaller, type CommandTools } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { allocateScanIds } from '../../../platform/numbering/scan-ids'
import { differenceTolerance, lockOrderForReceipt, readOrderForFloorReceipt, receiptTolerancesOf, setOrderReceiptProgress, type OrderForReceipt } from '../../purchasing/receiving'
// B-W2b-296 (SCM-061, SCM-066, SCM-147): the delivery tolerance beyond which a receipt is refused, and where an order
// shipped to a third party lands.
import { beyondToleranceRefusal, upToWords } from '@nexus/factory-domain/purchasing/po-depth/tolerances'
import { receiptPlaceOf } from '../../purchasing/po-depth/hooks'
// B-W2b-328 (SCM-077, SCM-186): a protector line's certificate checked again on the day the goods come, a variant line's lots.
import { receiptHoldsOf, receiptKindsOf } from '../../purchasing/line-kinds/hooks'
import { passChecks } from '../../../platform/overrides/overrides'
// owr-ov-fweb (BLOCKS F39): the quarantine place still blocked from an earlier receipt, passed with the same reason.
import { COUNTED_SINCE, MORE_CAME } from '@nexus/factory-domain/inventory/receipts/released'
import { LOCATION_BLOCKED } from '@nexus/factory-domain/inventory/issue/overrides'
import { blockHolds } from '@nexus/factory-domain/inventory/locations-depth/blocks'
import { oneCheckPerCode } from '@nexus/factory-domain/purchasing/requests/draft-overrides'
import { blockInstant, blockToday, storedBlock } from '../locations-depth/places'
import { activeSourcesOf } from '../../purchasing/supplier-items/store'
import { officeContextOf, postedBy, stockContextOf } from '../ledger/access'
import { postMoves, type MoveDraft, type PostedMove } from '../ledger/post-moves'
// B-W2b-94: a grade text that is an active grade's code names that grade as the hide's record too.
import { gradeIdsByCode } from '../hides/facts'
import type { PeriodLockOverride } from '@nexus/factory-domain/accounting/contracts'
import { lotNumber, receiptNumber } from './numbers'
// B-W2b-182: a receipt prefilled from a ship notice names it; posted, the notice is RECEIVED in the same command.
import { markNoticeReceived, noticeForReceipt } from '../receiving/from-ship-notice'
import { receiptDetail } from './read'
import { readColours, readEarlierLots, readItems, readOrderLines, RECEIPT_COLUMNS, type ItemRow, type OrderLineCame, type OrderLineRow, expectedOf, hidesExpected } from './store'
// B-W2b-289 (SCM-179): the site's default receiving place when none is named.
import { defaultPlaceFor } from '../locations-depth/defaults'
// B-W2b-377 (SCM-061): a line beyond a tolerance that "needs a yes" holds the receipt OPEN until its RECEIPT_OVER_TOLERANCE yes.
import { holdReceiptInCommand, type HeldLine } from '../receiving/tolerance-hold'
import { unitShort, withUnit } from '@nexus/factory-domain/product/units/words'
import { worthPerBaseOf } from '@nexus/factory-domain/purchasing/price-after/price-after'
import { companyDay } from '../../../core/zones'

/**
 * Record a goods receipt against a purchase order (B-W1-32; SCM-113, SCM-116, SCM-117, SCM-187, SCM-232, SCM-233,
 * SCM-247; PLAN §4.7 stage 09a-receive): ONE command() that writes the receipt, its lines, its lots (numbered from the
 * company's LOT series) and hides one by one (tagged with the tenant's HIDE scan ids), posts one RECEIPT move per hide,
 * lot or untracked line through the ledger's postMoves (valued at the order line's price per base unit: the cost
 * grain), posts the receipt and moves the order on (PARTLY_RECEIVED or RECEIVED). The rules are factory-domain
 * inventory/receipts/rules.
 *
 * Lock order: the order's row (its version bump: a cancel or send decided on the version it read fails) → the order's
 * receiving lock (the cancel takes it too) → the number series (numbers.ts: the receipt's GOODS_RECEIPT series, then
 * every lot's LOT series, before any hide tag, as opening stock does) → the tenant's HIDE scan-id counter
 * (allocateScanIds, its `factory.scan-ids` lock) → the ledger (postMoves; a receipt only puts stock in, so it waits for
 * no stock lock).
 *
 * The office records it here (inventory.receive over the order's company and site); a goods-in tablet through
 * modules/inventory/receiving (B-W1-33), whose floor command runs the same work (`recordReceiptInCommand`). The floor's
 * role reads the order but may not lock or change it: its command takes the order's receiving lock and reads the order
 * under it (purchasing/receiving.ts readOrderForFloorReceipt), never reads a price (its moves are valued by the worker
 * at the order line's price), and leaves the order's move (PARTLY_RECEIVED, RECEIVED) to the system command that follows
 * it (receiving/progress.ts). Its numbers come from the same series and counter.
 */

export interface HideBody {
  readonly supplierCode?: string | null | undefined
  readonly area: string
  readonly areaUom?: Uom | undefined
  readonly grade?: string | null | undefined
  readonly shade?: string | null | undefined
  readonly thicknessMm?: string | null | undefined
  readonly defects?: string | null | undefined
}
export interface LotBody {
  readonly supplierLotRef?: string | null | undefined
  readonly dyeBatch?: string | null | undefined
  readonly shade?: string | null | undefined
  readonly quantity?: string | undefined
  readonly baseQuantity?: string | undefined
  readonly holdReason?: string | undefined
  readonly hides?: readonly HideBody[] | undefined
}
export interface LineBody {
  readonly purchaseOrderLineId: string
  readonly quantity?: string | undefined
  readonly uom?: Uom | undefined
  readonly baseQuantity?: string | undefined
  /** B-W2a-31 (SCM-123): received in the supplier's unit — how many (an untracked line), the unit and its factor. */
  readonly receivedQuantity?: string | undefined
  readonly receivedUom?: Uom | undefined
  readonly receivedFactor?: string | undefined
  readonly lots?: readonly LotBody[] | undefined
  readonly differenceReason?: string | undefined
  readonly note?: string | null | undefined
  /**
   * owr-ov-fmig (BLOCKS F20; office): what came when it is not the order line's article or colour — received against the line as
   * a substitute with a reason (RECEIVE_OTHER_ARTICLE / RECEIVE_OTHER_COLOUR). Left out: the order line's.
   */
  readonly itemId?: string | undefined
  readonly itemColourId?: string | null | undefined
}
export interface ReceiptBody {
  readonly purchaseOrderId: string
  readonly locationId?: string | undefined
  readonly supplierDdtNumber?: string | null | undefined
  readonly supplierDdtDate?: string | null | undefined
  readonly receivedAt?: string | undefined
  readonly note?: string | null | undefined
  readonly lines: readonly LineBody[]
  /** B-W2a-F8: the reason goods received inside a SOFT-locked month are posted anyway. */
  readonly periodLockOverride?: PeriodLockOverride | undefined
  /** B-W2b-182 (SCM-106): the supplier's SENT ship notice of this order the receipt was prefilled from (office only). */
  readonly shipNoticeId?: string | undefined
  /**
   * owr-ov-fmig (the override kit; office): the stops passed with a reason (409 `override/<CODE>` without it). A receipt held for
   * a yes keeps it with its body (its audit row): posted later, it passes the same stops again with it.
   */
  readonly override?: OverrideInput | null | undefined
}

const blank = (value: string | null | undefined): string | null => (value === undefined || value === null || value.trim() === '' ? null : value.trim())
const keyFor = (key: string | undefined) => `inventory.receive:${key ?? `g-${newId()}`}`
const unitsOf = (item: ItemRow) => ({ baseUom: item.baseUom, purchaseUom: item.purchaseUom, purchaseFactor: item.purchaseFactor.toString(), consumptionUom: item.consumptionUom, consumptionFactor: item.consumptionFactor.toString() })
/** A receipt may say it came a few minutes "later" than the server's clock (a tablet's), never more. */
const CLOCK_SLACK_MS = 5 * 60 * 1000

/** One hide as it is written: its unit, base area and thickness worked out. */
interface PlannedHide {
  readonly body: HideBody
  readonly areaUom: Uom
  readonly area: string
  readonly baseArea: string
  readonly thicknessMm: string | null
}
interface PlannedLot {
  readonly body: LotBody
  readonly start: LotStart
  readonly quantity: string | null
  readonly baseQuantity: string
  readonly hides: readonly PlannedHide[]
}
interface PlannedLine {
  readonly index: number
  readonly seq: number
  readonly body: LineBody
  readonly orderLine: OrderLineCame
  readonly item: ItemRow
  readonly label: string
  readonly uom: Uom
  readonly quantity: string
  readonly baseQuantity: string
  readonly lots: readonly PlannedLot[]
  /** B-W2a-31: what came in the supplier's unit (its moves post in the base unit), or null. */
  readonly received: (ReceivedUnit & { readonly quantity: string }) | null
  /** owr-ov-fmig (F20): the colour that came (the order line's, unless a substitute in another colour). */
  readonly colourId: string | null
  /** owr-ov-fmig (F20): another article or colour than the order line's, received as its substitute. */
  readonly substitute: boolean
}

/** How many hides of it came. */
const hidesOf = (line: Pick<PlannedLine, 'lots'>): number => line.lots.reduce((sum, lot) => sum + lot.hides.length, 0)

export interface RecordResult {
  readonly receipt: Awaited<ReturnType<typeof receiptDetail>>
  readonly notes: ReceiptNote[]
  readonly moves: PostedMove[]
  /** B-W2b-377: the lines waiting for a yes (the receipt is OPEN, nothing posted); empty when it was posted. */
  readonly held: HeldLine[]
}

/** What the receipt's work did, for the caller's answer. */
export interface RecordedReceipt {
  readonly receiptId: string
  readonly number: string
  /** The order as it was read (office: under its row lock, after the version bump). */
  readonly order: OrderForReceipt
  /** The order's state after this receipt (orderStatusAfter); the office command moved it, the floor's follow-up does. */
  readonly orderStatus: PurchaseOrderStatus
  readonly notes: ReceiptNote[]
  readonly moves: PostedMove[]
  /** B-W2b-377: the lines waiting for a yes (the receipt stays OPEN; nothing posted, the order not moved). */
  readonly held?: HeldLine[]
}

export interface RecordOptions {
  /** The company's leather tolerance in percent, for a session that may not read the settings (a tablet's). */
  readonly leather?: string | undefined
  /** The floor: the order's version as the screen read it (a newer one is a 409: the buyer or another receipt changed it). */
  readonly expectedVersion?: number
  /** The floor: where lots that start in quarantine go (the site's quality-hold place), instead of the dock. */
  readonly heldLocation?: { readonly id: string; readonly code: string } | null
  // B-W2b-300 (SCM-122): goods without a PO that waited OPEN post as THEIR receipt (its number kept): `name` names the order on
  // it and clears its waiting lines (modules/inventory/unplanned/office.ts) where a new receipt would be created.
  readonly unplanned?: { readonly receiptId: string; readonly number: string; name(tools: CommandTools, order: OrderForReceipt): Promise<void> } | undefined
  // B-W2b-377 (SCM-061): a receipt that waited OPEN for the yes of its lines beyond their tolerance is posted as it was sent:
  // its row and lines exist (their ids kept: the requests name them), every line now passes its tolerance.
  readonly held?: { readonly receiptId: string; readonly number: string; /** When it was recorded: more of a line posted since then is not what the yes was for. */ readonly recordedAt: Date; /** A person was told that the place was counted since, looked, and posts it. */ readonly lookedAfterCount?: boolean } | undefined
  /**
   * "It came…" (modules/inventory/deliveries): where each order line's goods go instead of the one dock, by the order line's id. `hold`: the
   * place of the part that is not good — a lot that starts with a hold reason, or `badQuantity` (in the line's unit) of an untracked line,
   * which has no lot to hold. The caller checked that the places are this site's and active.
   */
  readonly places?: ReadonlyMap<string, LinePlace> | undefined
}

/** The code on the receipt's move of an untracked part that was not good at the delivery (StockMove.reasonCode). */
export const DELIVERY_NOT_GOOD = 'DELIVERY_NOT_GOOD'

export interface LinePlace {
  readonly id: string
  readonly code: string
  readonly hold?: { readonly id: string; readonly code: string } | undefined
  readonly badQuantity?: string | undefined
}

/** POST /inventory/receipts (inventory.receive over the order's company and site; office in W1). */
export async function recordReceipt(caller: CommandCaller, body: ReceiptBody, idempotencyKey?: string): Promise<RecordResult> {
  const context = officeContextOf(caller)
  const order = isUuid(body.purchaseOrderId)
    ? await caller.withClient((client) => client.purchaseOrder.findUnique({ where: { id: body.purchaseOrderId }, select: { companyId: true, siteId: true, partyId: true } }))
    : null
  const actor = actorOf(context)
  // B-PR-10: the order's party too (as its list): an order of a party the person does not reach is not found, never "a draft".
  const scope = order ? { companyId: order.companyId, siteId: order.siteId, partyId: order.partyId } : null
  if (!scope || !(can(actor, INVENTORY_RECEIVE, scope) || can(actor, INVENTORY_STOCK_VIEW, scope))) {
    throw new NotFoundError('Purchase order not found.')
  }
  if (!can(actor, INVENTORY_RECEIVE, scope)) throw new ForbiddenError('Receiving goods at this site needs the right to receive goods.', 'Per ricevere merce in questo stabilimento serve il permesso di ricevere.')
  const { result } = await command(caller, { name: 'inventory.receive', idempotencyKey, input: body }, async (tools) => {
    const recorded = await recordReceiptInCommand(tools, body, keyFor(idempotencyKey))
    const receipt = (await tools.tx.goodsReceipt.findUnique({ where: { id: recorded.receiptId }, select: RECEIPT_COLUMNS }))!
    return { receipt: await receiptDetail(tools.tx, tools.context, receipt), notes: recorded.notes, moves: recorded.moves, held: recorded.held ?? [] }
  })
  return result
}

/**
 * The receipt's work, INSIDE the caller's command: the order locked, the lines checked against it, the receipt with its
 * lines, lots and hides written, its moves posted (and valued, office and system), the receipt POSTED, the order moved
 * on (office and system; the floor's follow-up command moves it), the audit rows and `inventory.receipt_posted`. `key`
 * is the command's (its moves' keys are `<key>:<n>`).
 */
export async function recordReceiptInCommand(tools: CommandTools, body: ReceiptBody, key: string, options: RecordOptions = {}): Promise<RecordedReceipt> {
  const context = stockContextOf({ factoryContext: tools.context, withClient: () => Promise.reject(new Error('inside a command')) })
  const floor = context.audience === 'floor'
  const { tx, now } = tools
  const by = postedBy(context)

  // 1. The order, locked (the floor: its receiving lock, then the order read under it); may it receive goods now?
  const order = floor ? await readOrderForFloorReceipt(tools, body.purchaseOrderId) : await lockOrderForReceipt(tools, body.purchaseOrderId)
  if (!order) throw new NotFoundError('Purchase order not found.')
  if (floor && order.siteId !== context.siteId) throw new NotFoundError('Purchase order not found.')
  // owr-ov-fmig (BLOCKS F13, F14, F16): a revision being changed takes goods; an order whose supplier proposed changes, declined,
  // or that is received in full or closed takes them with a reason (the office; goods without a PO name an order as today).
  const office = context.audience === 'office' && !options.unplanned
  const may: ReceiveMay = { office, override: office && can(actorOf(context), INVENTORY_RECEIVE_OVERRIDE, { companyId: order.companyId, siteId: order.siteId, partyId: order.partyId }) }
  const warnings: CheckResult[] = []
  const orderCheck = receiveOrderCheck(order, may)
  if (orderCheck && !orderCheck.overridable) throw new InvalidStateError(orderCheck.words)
  if (orderCheck) warnings.push(orderCheck)
  if (options.expectedVersion !== undefined && order.version !== options.expectedVersion) {
    throw new DomainError('conflict', `Purchase order ${order.number} changed since it was read (version ${order.version}, not ${options.expectedVersion}): read it again.`, [{ path: 'body/version', ...inWords('Read the order again.', 'Rileggi l’ordine.') }], { en: `Purchase order ${order.number} changed since it was read (version ${order.version}, not ${options.expectedVersion}): read it again.`, it: `L’ordine d’acquisto ${order.number} è cambiato nel frattempo: rileggilo.` })
  }

  // B-W2b-182: the ship notice it was prefilled from, SENT and of this order (it becomes RECEIVED once this receipt posts).
  const notice = body.shipNoticeId ? await noticeForReceipt(tools, body.shipNoticeId, order) : null

  // 2. When, and where the goods go.
  const receivedAt = body.receivedAt ? parseInstant(body.receivedAt)! : now
  if (receivedAt.getTime() > now.getTime() + CLOCK_SLACK_MS) throw new ValidationError('The goods cannot arrive in the future.', [{ path: 'body/receivedAt', ...inWords('Now or earlier.', 'Ora o prima.') }], 'La merce non può arrivare nel futuro.')
  // B-W2b-296: an order shipped straight to a workshop lands on its place (the floor never receives it).
  const shipTo = await receiptPlaceOf(tools, order, floor)
  // B-W2b-289: no place named and no ship-to place: the site's default receiving place for these items, else its one dock.
  const location = await locationFor(tools, order.siteId, body.locationId ?? shipTo.locationId ?? undefined, body.lines.map((line) => line.purchaseOrderLineId))

  // 3. The lines against the order's lines, with each material's rules.
  const { lines: orderLines, received } = await readOrderLines(tx, order.id)
  // The office values its moves at the order's price in the command; the floor never reads a price (its column grants
  // hide it): the worker values its moves after their event, at the same price (ledger/valuation.ts).
  const prices = floor ? new Map<string, never>() : new Map((await tx.purchaseOrderLine.findMany({ where: { purchaseOrderId: order.id }, select: { id: true, uom: true, unitPrice: true, quantity: true, baseQuantity: true, noInvoice: true, worthPerBase: true } })).map((row) => [row.id, row]))
  // owr-ov-fmig (F20): the articles and colours a line names when they are not the order line's (office only).
  const named = floor ? [] : body.lines.flatMap((line) => (line.itemId !== undefined && isUuid(line.itemId) ? [line.itemId] : []))
  const items = await readItems(tx, [...orderLines.map((line) => line.itemId), ...named])
  const colours = await readColours(tx, [...orderLines.map((line) => line.itemColourId), ...(floor ? [] : body.lines.map((line) => (line.itemColourId && isUuid(line.itemColourId) ? line.itemColourId : null)))])
  const activeItems = named.length === 0 ? new Set<string>() : new Set((await tx.item.findMany({ where: { id: { in: named }, status: 'ACTIVE' }, select: { id: true } })).map((row) => row.id))
  // B-W2a-31: the unit the supplier counts in, from its approved source (the office; the floor reads no source).
  const sourceUnits = floor ? new Map<string, Uom>() : await sourceUnitsOf(tx, order, orderLines, body)
  // B-W2b-328: each order line's variant (its lots carry it), and a named certificate checked again on the receipt's day:
  // when it no longer holds, the line's lots start in quarantine with the reason in words.
  const receivedOn = await companyDay(tx, order.companyId, receivedAt)
  const kinds = await receiptKindsOf(tx, order, receivedOn)
  // owr-ov-fmig (BLOCKS F39): a PPE line whose certificate no longer holds, of a material not received by lot, cannot wait as a lot:
  // the office receives it into the site's quarantine place with a reason, and blocks that place below (the floor: refused).
  const held = receiptHoldsOf(body, kinds)
  const notByLot = new Map(held.notByLot.map((line) => [line.purchaseOrderLineId, line.hold]))
  if (notByLot.size > 0 && !may.office) throw new ConflictError(held.notByLot[0]!.words)
  const quarantine = notByLot.size > 0 ? await quarantineToBlock(tools, order.siteId) : null
  for (const line of held.notByLot) warnings.push({ code: PPE_CERTIFICATE_NOT_BY_LOT, ...inBoth(notByLotWords(line.hold), notByLotWordsIt(line.holdIt)), overridable: true })
  // owr-ov-fweb (BLOCKS F39, the lead): the place still blocked from an earlier such receipt takes these goods too, passed with
  // the same reason (LOCATION_BLOCKED); it stays blocked as it is and the lot stays unreleased. A count's block never.
  if (quarantine?.blocked) warnings.push({ code: LOCATION_BLOCKED, ...inBoth(quarantine.blocked, quarantine.blockedIt ?? quarantine.blocked), overridable: true })
  const planned = planLines(held.body, orderLines, items, colours, sourceUnits, floor, { may, warnings, activeItems })
  const moveCount = planned.reduce((sum, line) => sum + (line.lots.length === 0 ? 1 : line.lots.reduce((count, lot) => count + Math.max(1, lot.hides.length), 0)), 0)
  if (moveCount > RECEIPT_LIMITS.moves) {
    throw new ValidationError(`One receipt posts at most ${RECEIPT_LIMITS.moves} hides and lots; this one has ${moveCount}. Split the delivery into two receipts.`, [{ path: 'body/lines', ...inWords(`At most ${RECEIPT_LIMITS.moves}.`, `Al massimo ${RECEIPT_LIMITS.moves}.`) }], `Un ricevimento registra al massimo ${RECEIPT_LIMITS.moves} pelli e lotti; questo ne ha ${moveCount}. Dividi la consegna in due ricevimenti.`)
  }

  // 4. What came against what each order line expects: beyond its tolerance over, the receiver says why.
  const notes: ReceiptNote[] = []
  const refusals: Issue[] = []
  // Goods that waited for their yes stood on a shelf: a count of the site since then may have taken them in, wherever they stood. What matters is
  // when people looked at the shelves, not the day the count is for: a year-end count taken in January is for 31 December. So: every count that was
  // not handed in yet when the goods were recorded. (Goods kept by lot it cannot take in: nobody knows their lot.) A person who was told so and
  // looked says whether they are in stock.
  if (options.held && !options.held.lookedAfterCount) {
    const loose = planned.filter((line) => line.item.tracking === 'NONE')
    const counts =
      loose.length === 0
        ? []
        : await tx.stockCount.findMany({
            where: { siteId: order.siteId, status: { not: 'CANCELLED' }, lotId: null, startedAt: { not: null }, OR: [{ submittedAt: null }, { submittedAt: { gt: options.held.recordedAt } }] },
            select: { number: true, itemId: true, itemKind: true },
          })
    for (const line of loose) {
      const count = counts.find((row) => (row.itemId === null || row.itemId === line.item.id) && (row.itemKind === null || row.itemKind === line.item.kind))
      if (count) refusals.push({ path: `lines/${line.seq}/${COUNTED_SINCE}`, ...inWords(`${line.label}: the stock was counted since these goods came (count ${count.number}); the count may have taken them in already.`, `${line.label.replace(/^Line /, 'Riga ')}: dopo l’arrivo di questa merce il magazzino è stato contato (conta ${count.number}); forse la conta l’ha già presa dentro.`) })
    }
  }
  // B-W2b-377: the lines beyond a tolerance that needs a yes (by the line's index: the receiver's reason).
  const heldLines = new Map<number, string>()
  const earlier = await readEarlierLots(tx, planned.map((line) => line.orderLine.id))
  // B-W2b-296 (SCM-061): each line's tolerance over and under (its own, else the delivery tolerance, else none).
  const tolerances = await receiptTolerancesOf(tx, order, orderLines, options.leather)
  for (const line of planned) {
    const cameBefore = received.get(line.orderLine.id) ?? ZERO
    const expected = expectedOf(line.orderLine, cameBefore, { area: line.baseQuantity, hides: hidesOf(line) })
    const tolerance = tolerances.get(line.orderLine.id)
    const difference = lineDifference({ expected, receivedBefore: cameBefore, receiving: line.baseQuantity, ...differenceTolerance(tolerance, line.orderLine.areaTolerancePct) })
    const words = differenceWords(line.label, difference, line.item.baseUom)
    const wordsIt = differenceWords(line.label, difference, line.item.baseUom, 'it')
    const beyond = difference.kind === 'OVER' && tolerance ? beyondToleranceRefusal({ en: words, it: wordsIt }, tolerance, upToWords(difference.upTo, line.item.baseUom)) : null
    // B-W2b-377: beyond a tolerance that needs a yes, the office's receipt waits for it (with the receiver's reason); a receipt
    // posted after its yes passes; the floor and goods without a PO keep the refusal in words.
    const asksYes = beyond !== null && tolerance?.whenBeyond === 'APPROVAL' && !floor && !options.unplanned
    if (asksYes && options.held) {
      // Its yes was given while the receipt waited: it passes (the difference stays a note below). But the yes was for what had come then: the same
      // goods received once more meanwhile, on another receipt, would stand in stock twice.
      const since = await tx.goodsReceiptLine.count({ where: { purchaseOrderLineId: line.orderLine.id, receiptId: { not: options.held.receiptId }, receipt: { status: 'POSTED', postedAt: { gt: options.held.recordedAt } } } })
      if (since > 0) refusals.push({ path: `lines/${line.seq}/${MORE_CAME}`, ...inWords(`${words} More of it was received on another receipt since this one was recorded: its yes was for less.`, `${wordsIt} Nel frattempo ne è arrivato altro con un altro ricevimento: il sì era per meno.`) })
    } else if (asksYes && blank(line.body.differenceReason)) heldLines.set(line.index, blank(line.body.differenceReason)!)
    else if (asksYes) refusals.push({ path: `body/lines/${line.index}/differenceReason`, ...inWords(`${words} Beyond the delivery tolerance the extra needs a yes: give the reason it is taken, so the approver reads it.`, `${wordsIt} Oltre la tolleranza di consegna il di più ha bisogno di un sì: scrivi perché si tiene, così chi decide lo legge.`) })
    else if (beyond) refusals.push({ path: `body/lines/${line.index}/quantity`, ...beyond })
    else if (difference.kind === 'OVER' && !blank(line.body.differenceReason)) {
      refusals.push({ path: `body/lines/${line.index}/differenceReason`, ...inWords(`${words} Give the reason the extra is taken, or receive only what was ordered.`, `${wordsIt} Scrivi perché si tiene il di più, oppure ricevi solo ciò che era ordinato.`) })
    }
    if (difference.kind !== 'EXACT') notes.push({ code: difference.kind, seq: line.seq, ...inWords(words, wordsIt) })
    const before = earlier.get(line.orderLine.id)
    if (line.item.tracking === 'HIDE') {
      const hides = line.lots.reduce((sum, lot) => sum + lot.hides.length, 0)
      const expects = hidesExpected(line.orderLine)
      const estimate = expects === null ? null : Math.max(0, expects - (before?.hides ?? 0))
      const count = hideCountNote(line.label, hides, estimate)
      if (count) notes.push({ code: 'HIDE_COUNT', seq: line.seq, message: count })
      const thickness = thicknessNote(
        line.label,
        { min: line.orderLine.thicknessMinMm?.toFixed(2) ?? null, max: line.orderLine.thicknessMaxMm?.toFixed(2) ?? null },
        line.lots.flatMap((lot, lotIndex) => lot.hides.map((hide, hideIndex) => ({ code: hide.body.supplierCode ?? `lot ${lotIndex + 1} hide ${hideIndex + 1}`, thicknessMm: hide.thicknessMm }))),
      )
      if (thickness) notes.push({ code: 'THICKNESS', seq: line.seq, message: thickness })
    }
    const batches = dyeBatchNote(line.label, line.orderLine.oneDyeBatch, [...(before?.dyeBatches ?? []), ...line.lots.map((lot) => lot.body.dyeBatch ?? null)])
    if (batches) notes.push({ code: 'ONE_DYE_BATCH', seq: line.seq, message: batches })
    if (!floor && order.currency !== line.item.currency) {
      notes.push({ code: 'NOT_AT_ORDER_PRICE', seq: line.seq, ...inWords(`${line.label}: the order is in ${order.currency} and the material is kept in ${line.item.currency}; its stock is valued at the material's own cost, not the order's price.`, `${line.label}: l’ordine è in ${order.currency} e il materiale si tiene in ${line.item.currency}; a magazzino vale il costo del materiale, non il prezzo dell’ordine.`) })
    }
  }
  if (refusals.length > 0) {
    // B-W2b-296: a line beyond its delivery tolerance is refused whatever the reason: the words say each one.
    const blocked = refusals.filter((refusal) => refusal.path.endsWith('/quantity'))
    throw new DomainError('conflict', refusals.length === 1 ? refusals[0]!.message : blocked.length === 0 ? `${refusals.length} lines bring more than their order line's tolerance: give each the reason.` : `${refusals.length} lines bring more than their order line's tolerance: ${refusals.map((refusal) => refusal.message).join(' ')}`, refusals)
  }
  if (!blank(body.supplierDdtNumber)) notes.unshift({ code: 'NO_SUPPLIER_DDT', seq: null, ...inWords('No supplier DDT number: add the transport document\'s number and date to the receipt (DPR 472/1996).', 'Manca il numero del DDT del fornitore: aggiungi al ricevimento numero e data del documento di trasporto (DPR 472/1996).') })

  // owr-ov-fmig (the override kit): the stops this person passes with a reason (409 override/<CODE> without one), before the
  // receipt and its lines are written: their triggers read the same codes. A held receipt posted later passes them again with
  // the override its body kept (the database checks the order and the line only when they are written).
  await passChecks(tools, oneCheckPerCode(warnings), body.override)

  // 5. The receipt and its lines.
  // B-W2b-300: goods without a PO post as their own receipt (named the order, its waiting lines cleared), not a new one.
  const receiptId = options.unplanned?.receiptId ?? options.held?.receiptId ?? newId()
  const number = options.unplanned ? options.unplanned.number : options.held ? options.held.number : await receiptNumber(tools, { companyId: order.companyId, receiptId, date: receivedOn })
  if (options.unplanned) await options.unplanned.name(tools, order)
  else if (options.held) {
    // B-W2b-377: the waiting receipt's own row (OPEN); its lines are the ones written when it was held.
  } else await tx.goodsReceipt.create({
    data: {
      id: receiptId,
      companyId: order.companyId,
      siteId: order.siteId,
      number,
      supplierId: order.partyId,
      purchaseOrderId: order.id,
      ...(notice ? { shipNoticeId: notice.id } : {}),
      supplierDdtNumber: blank(body.supplierDdtNumber),
      supplierDdtDate: body.supplierDdtDate ? new Date(`${body.supplierDdtDate}T00:00:00.000Z`) : null,
      receivedAt,
      note: blank(body.note),
      createdAt: now,
      updatedAt: now,
      createdById: by.createdById,
    },
    select: { id: true },
  })
  const lineIds = new Map<number, string>()
  // B-W2b-377: a held receipt keeps its lines (the requests name them): each planned line is the one of its number.
  const kept = options.held ? new Map((await tx.goodsReceiptLine.findMany({ where: { receiptId }, select: { id: true, seq: true, purchaseOrderLineId: true, baseQuantity: true } })).map((row) => [row.seq, row])) : null
  for (const line of planned) {
    if (kept) {
      const row = kept.get(line.seq)
      if (!row || row.purchaseOrderLineId !== line.orderLine.id || !new Dec(row.baseQuantity.toString()).eq(line.baseQuantity)) throw new DomainError('conflict', 'The waiting receipt does not match what was sent any more: cancel it and receive again.', [{ path: `body/lines/${line.index}`, ...inWords('Not the line that was held.', 'Non è la riga che era in attesa.') }], { en: 'The waiting receipt does not match what was sent any more: cancel it and receive again.', it: 'Il ricevimento in attesa non corrisponde più a ciò che è stato mandato: annullalo e ricevi di nuovo.' })
      lineIds.set(line.index, row.id)
      continue
    }
    const id = newId()
    lineIds.set(line.index, id)
    const reason = blank(line.body.differenceReason)
    await tx.goodsReceiptLine.create({
      data: {
        id,
        siteId: order.siteId,
        receiptId,
        seq: line.seq,
        purchaseOrderLineId: line.orderLine.id,
        itemId: line.item.id,
        // owr-ov-fmig (F20): the colour that came (a substitute's), else the order line's.
        itemColourId: line.colourId,
        quantity: line.quantity,
        uom: line.uom,
        baseQuantity: line.baseQuantity,
        hideCount: line.item.tracking === 'HIDE' ? line.lots.reduce((sum, lot) => sum + lot.hides.length, 0) : null,
        ...(line.received ? { receivedQuantity: line.received.quantity, receivedUom: line.received.uom, receivedFactor: line.received.factor } : {}),
        // B-W2b-383 (B-W2b-382's gap): the people's words only (the note, then the reason the difference is taken); the line's
        // `difference` (kind OVER or UNDER, how much) is the code the screens say in their language beside it.
        note: [blank(line.body.note), reason].filter(Boolean).join(' · ') || null,
        // B-W2b-377: beyond a tolerance that needs a yes: held from now until it.
        ...(heldLines.has(line.index) ? { heldForApprovalAt: now } : {}),
        createdAt: now,
        updatedAt: now,
        createdById: by.createdById,
      },
      select: { id: true },
    })
  }

  // B-W2b-377: lines beyond a tolerance that needs a yes: the receipt waits OPEN (no lot, no move, the order not moved), each
  // such line asking its RECEIPT_OVER_TOLERANCE yes; the last yes posts it as it was sent.
  if (heldLines.size > 0) {
    const held = await holdReceiptInCommand(tools, {
      receipt: { id: receiptId, number, companyId: order.companyId, siteId: order.siteId, purchaseOrderId: order.id },
      body,
      held: planned.filter((line) => heldLines.has(line.index)).map((line) => ({ lineId: lineIds.get(line.index)!, seq: line.seq, reason: heldLines.get(line.index)! })),
    })
    return { receiptId, number, order, orderStatus: order.status, notes, moves: [], held }
  }

  // 6. Lots (our numbers) and hides (the tenant's tags), then one RECEIPT move per hide, lot or untracked line.
  // Lot numbers first (the LOT series, before the HIDE counter: the lock order of every receipt and opening line).
  const lotIds = planned.map((line) => line.lots.map(() => newId()))
  const lotCodes = new Map<string, string>()
  for (const lotId of lotIds.flat()) lotCodes.set(lotId, await lotNumber(tools, { companyId: order.companyId, lotId, date: receivedOn }))
  // Hide tags: the tenant's HIDE scan ids, from its tenant-wide counter (one ONLINE block for the receipt's hides).
  const hideCount = planned.reduce((sum, line) => sum + line.lots.reduce((count, lot) => count + lot.hides.length, 0), 0)
  const tags = hideCount > 0 ? (await allocateScanIds(tools, 'HIDE', hideCount)).codes : []
  let nextTag = 0
  const gradeIds = hideCount > 0 ? await gradeIdsByCode(tx) : new Map<string, string>()
  const drafts: MoveDraft[] = []
  const lotRows: { id: string; code: string; quarantined: boolean; seq: number; words: string }[] = []
  let hideTotal = 0
  for (const [lineIndex, line] of planned.entries()) {
    const lineId = lineIds.get(line.index)!
    // "Price as agreed" (0) is no price: such goods are counted and wait for their value (purchasing/price-after), they are never worth 0.
    const priced = prices.get(line.orderLine.id)
    const unitCost = priced ? worthPerBaseOf(priced, order.currency, line.item.currency, { hideCount: hidesOf(line), baseQuantity: line.baseQuantity }) : null
    const move = (fields: Pick<MoveDraft, 'lotId' | 'hideId' | 'quantity' | 'uom' | 'baseQuantity'>, to: { readonly id: string } = location): MoveDraft => ({
      siteId: order.siteId,
      reason: 'RECEIPT',
      itemId: line.item.id,
      itemColourId: line.colourId,
      toLocationId: to.id,
      receiptLineId: lineId,
      reference: blank(body.supplierDdtNumber) ?? number,
      occurredAt: receivedAt,
      cost: unitCost ? { method: 'PURCHASE_PRICE', unitCost } : null,
      ...fields,
    })
    if (line.lots.length === 0) {
      // owr-ov-fmig (BLOCKS F39): a PPE line whose certificate no longer holds, not received by lot, goes to the quarantine place.
      const own = options.places?.get(line.orderLine.id)
      const waits = quarantine !== null && notByLot.has(line.orderLine.id)
      const place = waits ? quarantine : (own ?? location)
      // Received in the supplier's unit: the move is in the base unit (its quantity is what the line's factor made).
      const whole = line.received ? { quantity: line.baseQuantity, uom: line.item.baseUom, baseQuantity: line.baseQuantity } : { quantity: line.quantity, uom: line.uom, baseQuantity: line.baseQuantity }
      const split = !waits && own?.hold && own.badQuantity ? splitUntracked(line, own.badQuantity) : null
      if (!split) drafts.push(move({ lotId: null, hideId: null, ...whole }, place))
      else {
        if (split.good) drafts.push(move({ lotId: null, hideId: null, ...split.good }, place))
        // The app's own mark, in no language and never typed by a person: this part was found not good at the delivery.
        if (split.bad) drafts.push({ ...move({ lotId: null, hideId: null, ...split.bad }, own!.hold!), reasonCode: DELIVERY_NOT_GOOD })
      }
      continue
    }
    for (const [lotIndex, lot] of line.lots.entries()) {
      const lotId = lotIds[lineIndex]![lotIndex]!
      const code = lotCodes.get(lotId)!
      const shade = blank(lot.body.shade)
      const hold = blank(lot.body.holdReason)
      const released = lot.start.qualityStatus === 'RELEASED'
      // A lot in quarantine goes to the quality-hold place when the caller names one (the floor: the site's).
      const own = options.places?.get(line.orderLine.id)
      const lotPlace = !released && options.heldLocation ? options.heldLocation : hold && own?.hold ? own.hold : (own ?? location)
      await tx.lot.create({
        data: {
          id: lotId,
          companyId: order.companyId,
          siteId: order.siteId,
          itemId: line.item.id,
          itemColourId: line.colourId,
          // B-W2b-328 (SCM-186): a lot of a variant's line is of that variant (the database's rule). owr-ov-fmig (F20): a
          // substitute is not the line's variant.
          variantCode: line.substitute ? null : (kinds.get(line.orderLine.id)?.variantCode ?? null),
          code,
          supplierId: order.partyId,
          supplierLotRef: blank(lot.body.supplierLotRef),
          dyeBatch: blank(lot.body.dyeBatch),
          shade,
          receiptLineId: lineId,
          receivedAt,
          qualityStatus: lot.start.qualityStatus,
          qualityNote: released ? 'Released at receipt: no chromium VI test, certificate check or quality hold needed.' : hold,
          qualityDecidedAt: released ? now : null,
          qualityDecidedById: released ? by.createdById : null,
          requiresCrViTest: lot.start.requiresCrViTest,
          crViLimitMgKg: lot.start.crViLimitMgKg,
          crViStatus: lot.start.crViStatus,
          createdAt: now,
          updatedAt: now,
          createdById: by.createdById,
        },
        select: { id: true },
      })
      const words = lotStateWords({ qualityStatus: lot.start.qualityStatus, requiresCrViTest: lot.start.requiresCrViTest, crViStatus: lot.start.crViStatus, crViLimitMgKg: lot.start.crViLimitMgKg, holdNote: hold, isPpeComponent: line.item.isPpeComponent })
      lotRows.push({ id: lotId, code, quarantined: !released, seq: line.seq, words })
      tools.audit({
        action: 'inventory.lotReceived',
        recordType: 'Lot',
        recordId: lotId,
        companyId: order.companyId,
        siteId: order.siteId,
        after: { code, receiptId, receiptLineId: lineId, itemId: line.item.id, itemColourId: line.colourId, supplierLotRef: blank(lot.body.supplierLotRef), dyeBatch: blank(lot.body.dyeBatch), shade, ...lot.start },
        ...(hold ? { reason: hold } : {}),
      })
      if (lot.hides.length === 0) {
        drafts.push(
          line.received
            ? move({ lotId, hideId: null, quantity: lot.baseQuantity, uom: line.item.baseUom, baseQuantity: lot.baseQuantity }, lotPlace)
            : move({ lotId, hideId: null, quantity: lot.quantity!, uom: line.uom, baseQuantity: lot.baseQuantity }, lotPlace),
        )
        continue
      }
      for (const hide of lot.hides) {
        const hideId = newId()
        const tag = tags[nextTag++]!
        await tx.hide.create({
          data: {
            id: hideId,
            siteId: order.siteId,
            lotId,
            itemId: line.item.id,
            code: tag,
            supplierCode: blank(hide.body.supplierCode),
            area: hide.area,
            areaUom: hide.areaUom,
            baseArea: hide.baseArea,
            grade: blank(hide.body.grade),
            gradeId: gradeIds.get(blank(hide.body.grade) ?? '') ?? null,
            shade: blank(hide.body.shade) ?? shade,
            thicknessMm: hide.thicknessMm,
            defects: blank(hide.body.defects),
            createdAt: now,
            updatedAt: now,
            createdById: by.createdById,
          },
          select: { id: true },
        })
        hideTotal += 1
        tools.audit({
          action: 'inventory.hideReceived',
          recordType: 'Hide',
          recordId: hideId,
          companyId: order.companyId,
          siteId: order.siteId,
          after: { code: tag, lotId, supplierCode: blank(hide.body.supplierCode), area: hide.area, areaUom: hide.areaUom, baseArea: hide.baseArea, grade: blank(hide.body.grade), thicknessMm: hide.thicknessMm },
        })
        drafts.push(move({ lotId, hideId, quantity: hide.area, uom: hide.areaUom, baseQuantity: hide.baseArea }, lotPlace))
      }
    }
  }
  const moves = await postMoves(tools, drafts, {
    key,
    issuePath: (index) => `body/moves/${index}`,
    periodLockOverride: body.periodLockOverride,
    // owr-ov-fweb (BLOCKS F39): the quarantine place's block was passed above with the receipt's reason.
    ...(quarantine?.blocked ? { passedPlaces: [quarantine.id] } : {}),
  })
  // owr-ov-fmig (BLOCKS F39): the goods are in the quarantine place; it is blocked now (after the move: a blocked place takes no
  // move), with the certificate's words, until quality checked them and unblocks it. Blocked already: it stays as it is.
  if (quarantine && !quarantine.blocked) await blockForCertificate(tools, quarantine, [...new Set(notByLot.values())].join(' '), by.createdById)

  // 7. Posted: the ledger now holds exactly its lines (the deferred check at commit); the order moves on (the floor's in
  // the system command after this one: its role may not change the order).
  await tx.goodsReceipt.update({ where: { id: receiptId }, data: { status: 'POSTED', postedAt: now, postedById: by.createdById }, select: { id: true } })
  if (notice) await markNoticeReceived(tools, notice.id, receiptId)
  const after = await readOrderLines(tx, order.id)
  const to = orderStatusAfter(
    { status: order.status, confirmed: order.confirmed },
    after.lines.map((line) => ({
      expected: expectedOf(line, after.received.get(line.id) ?? ZERO),
      received: after.received.get(line.id) ?? ZERO,
      ...differenceTolerance(tolerances.get(line.id), line.areaTolerancePct),
      // B-W2a-52: a cancelled or closed-short line takes no more goods: it counts as complete.
      ended: line.cancelledAt !== null || line.closedShortAt !== null,
    })),
  )
  if (!floor) await setOrderReceiptProgress(tools, order, to, { id: receiptId, number, reversed: false })
  for (const lot of lotRows.filter((entry) => entry.quarantined)) notes.push({ code: 'QUARANTINE', seq: lot.seq, ...inWords(`Lot ${lot.code}: ${lot.words}`, `Lotto ${lot.code}: ${bothOf(lot.words)?.it ?? lot.words}`) })

  tools.audit({
    action: 'inventory.receive',
    recordType: 'GoodsReceipt',
    recordId: receiptId,
    companyId: order.companyId,
    siteId: order.siteId,
    after: {
      number,
      status: 'POSTED',
      purchaseOrderId: order.id,
      purchaseOrderStatus: to,
      supplierDdtNumber: blank(body.supplierDdtNumber),
      receivedAt: receivedAt.toISOString(),
      locationId: location.id,
      ...(options.heldLocation && lotRows.some((lot) => lot.quarantined) ? { heldLocationId: options.heldLocation.id } : {}),
      lines: planned.map((line) => ({ seq: line.seq, purchaseOrderLineId: line.orderLine.id, quantity: line.quantity, uom: line.uom, baseQuantity: line.baseQuantity, ...(line.received ? { received: line.received } : {}) })),
      lotIds: lotRows.map((lot) => lot.id),
      hides: hideTotal,
    },
    ...(planned.some((line) => blank(line.body.differenceReason)) ? { reason: planned.map((line) => blank(line.body.differenceReason)).filter(Boolean).join(' · ') } : {}),
  })
  // owr-ov-fmig (BLOCKS F20): the buyer reads on the order what came instead of what it asked (the receipt's override keeps why).
  const substitutes = planned.filter((line) => line.substitute)
  if (substitutes.length > 0) {
    tools.audit({
      action: 'purchasing.receivedSubstitute',
      recordType: 'PurchaseOrder',
      recordId: order.id,
      companyId: order.companyId,
      siteId: order.siteId,
      after: { receiptId, receiptNumber: number, lines: substitutes.map((line) => ({ seq: line.orderLine.seq, purchaseOrderLineId: line.orderLine.id, ordered: { itemId: line.orderLine.itemId, itemColourId: line.orderLine.itemColourId }, came: { itemId: line.item.id, itemColourId: line.colourId }, baseQuantity: line.baseQuantity })) },
    })
  }
  tools.emit({
    type: 'inventory.receipt_posted',
    subject: receiptId,
    companyId: order.companyId,
    siteId: order.siteId,
    payload: {
      receiptId,
      number,
      purchaseOrderId: order.id,
      purchaseOrderStatus: to,
      lotIds: lotRows.map((lot) => lot.id),
      quarantinedLotIds: lotRows.filter((lot) => lot.quarantined).map((lot) => lot.id),
      hides: hideTotal,
      moveIds: moves.map((posted) => posted.id),
      postedBy: by.audience,
    },
  })
  return { receiptId, number, order, orderStatus: to, notes, moves, held: [] }
}

/**
 * owr-ov-fmig (BLOCKS F39): the site's one active quarantine place, to receive goods that wait for quality and are not received
 * by lot; refused in words when the site has none or several, or when a count blocks it. owr-ov-fweb (the lead): blocked for
 * another reason (an earlier such receipt) it is answered with `blocked`, the words of the LOCATION_BLOCKED warning.
 */
async function quarantineToBlock(tools: CommandTools, siteId: string): Promise<{ id: string; code: string; companyId: string; siteId: string; blocked: string | null; blockedIt: string | null }> {
  const rows = await tools.tx.location.findMany({
    where: { siteId, kind: 'QUARANTINE', status: 'ACTIVE' },
    select: { id: true, code: true, companyId: true, siteId: true, blockedAt: true, blockReason: true, blockNote: true, blockedUntil: true, site: { select: { timezone: true } } },
    orderBy: { code: 'asc' },
    take: 2,
  })
  if (rows.length !== 1) throw new ConflictError(rows.length === 0 ? 'The site has no quarantine place for goods that wait for quality: ask quality before receiving them.' : 'The site has several quarantine places: ask quality before receiving the goods.', rows.length === 0 ? 'Lo stabilimento non ha un posto di quarantena per la merce che aspetta la qualità: chiedi alla qualità prima di riceverla.' : 'Lo stabilimento ha più posti di quarantena: chiedi alla qualità prima di ricevere la merce.')
  const place = rows[0]!
  const blockedNow = blockHolds(storedBlock(place), blockToday(place))
  if (blockedNow && place.blockReason === 'COUNT') throw new ConflictError(`Quarantine place ${place.code} is blocked by a count: it takes no goods until the count is done. Ask quality before receiving these.`, `Il posto di quarantena ${place.code} è bloccato da una conta: non prende merce finché la conta non è finita. Chiedi alla qualità prima di ricevere.`)
  const blocked = blockedNow ? `Quarantine place ${place.code} is blocked already${place.blockNote ? ` (${place.blockNote})` : ''}: these goods go into it too, and it stays blocked until quality has checked them.` : null
  const blockedIt = blockedNow ? `Il posto di quarantena ${place.code} è già bloccato${place.blockNote ? ` (${place.blockNote})` : ''}: anche questa merce va lì, e il posto resta bloccato finché la Qualità non l’ha controllata.` : null
  return { id: place.id, code: place.code, companyId: place.companyId, siteId: place.siteId, blocked, blockedIt }
}

/** owr-ov-fmig (BLOCKS F39): the quarantine place blocked (reason OTHER, the certificate's words) in the receipt's command. */
async function blockForCertificate(tools: CommandTools, place: { readonly id: string; readonly code: string; readonly companyId: string; readonly siteId: string }, words: string, byId: string | null): Promise<void> {
  const note = words.length > RECEIPT_LIMITS.text ? `${words.slice(0, RECEIPT_LIMITS.text - 1)}…` : words
  const blockedAt = blockInstant(tools.now)
  await tools.tx.location.update({ where: { id: place.id }, data: { blockedAt, blockedById: byId, blockReason: 'OTHER', blockNote: note, blockedUntil: null }, select: { id: true } })
  tools.audit({
    action: 'inventory.locations.block',
    recordType: 'Location',
    recordId: place.id,
    companyId: place.companyId,
    siteId: place.siteId,
    before: { blockedAt: null, blockReason: null, blockNote: null },
    after: { blockedAt: blockedAt.toISOString(), blockedById: byId, blockReason: 'OTHER', blockNote: note, blockedUntil: null },
    reason: note,
  })
  tools.emit({ type: 'inventory.location_blocked', subject: place.id, companyId: place.companyId, siteId: place.siteId, payload: { locationId: place.id, code: place.code, change: 'BLOCKED', reason: 'OTHER', until: null, countId: null } })
}

/**
 * The location the goods go to: the one named (of the order's site, active), else (B-W2b-289, SCM-179) the site's default
 * receiving place for the kinds of material received, else the site's one goods-in dock.
 */
async function locationFor(tools: CommandTools, siteId: string, locationId: string | undefined, orderLineIds: readonly string[]): Promise<{ id: string; code: string }> {
  if (locationId) {
    const location = isUuid(locationId) ? await tools.tx.location.findUnique({ where: { id: locationId }, select: { id: true, siteId: true, code: true, status: true } }) : null
    if (!location || location.siteId !== siteId) throw new ValidationError('That is not a location of the order\'s delivery site.', [{ path: 'body/locationId', ...inWords('A location of the delivery site.', 'Un posto dello stabilimento di consegna.') }], 'Non è un posto dello stabilimento di consegna dell’ordine.')
    if (location.status !== 'ACTIVE') throw new ValidationError(`Location ${location.code} is ${location.status.toLowerCase()}: it takes no stock.`, [{ path: 'body/locationId', ...inWords('An active location.', 'Un posto in uso.') }], `Il posto ${location.code} non è in uso: non prende merce.`)
    return location
  }
  const lines = await tools.tx.purchaseOrderLine.findMany({ where: { id: { in: orderLineIds.filter(isUuid) } }, select: { item: { select: { kind: true } } } })
  const preset = await defaultPlaceFor(tools.tx, { siteId, purpose: 'RECEIVING', itemKinds: lines.map((line) => line.item.kind) })
  if (preset) return preset
  const docks = await tools.tx.location.findMany({ where: { siteId, kind: 'RECEIVING', status: 'ACTIVE' }, select: { id: true, code: true }, orderBy: { code: 'asc' }, take: 2 })
  if (docks.length !== 1) {
    throw new ValidationError(docks.length === 0 ? 'The delivery site has no goods-in dock: name the location the goods go to.' : 'The delivery site has several goods-in docks: name the one the goods go to.', [{ path: 'body/locationId', ...inWords('Name the location.', 'Indica il posto.') }], docks.length === 0 ? 'Lo stabilimento di consegna non ha un posto di arrivo merci: indica il posto dove va la merce.' : 'Lo stabilimento di consegna ha più posti di arrivo merci: indica quello dove va la merce.')
  }
  return docks[0]!
}

/**
 * Every line of the body against the order's lines and its material's tracking, with the units and base quantities
 * worked out (factory-domain units). All problems at once: a 400 with each path.
 */
function planLines(
  body: ReceiptBody,
  orderLines: readonly OrderLineCame[],
  items: Map<string, ItemRow>,
  colours: Map<string, { itemId: string; code: string }>,
  sourceUnits: ReadonlyMap<string, Uom>,
  floor: boolean,
  // owr-ov-fmig: what this person may pass with a reason, the warnings gathered for it, the active materials a line names.
  extra: { readonly may: ReceiveMay; readonly warnings: CheckResult[]; readonly activeItems: ReadonlySet<string> },
): PlannedLine[] {
  const problems: Issue[] = []
  const seen = new Set<string>()
  const planned: PlannedLine[] = []
  body.lines.forEach((line, index) => {
    const at = `body/lines/${index}`
    const orderLine = orderLines.find((entry) => entry.id === line.purchaseOrderLineId)
    const lotStartOf = (lot: LotBody, of: ItemRow, onLine: OrderLineRow) =>
      lotStart({ itemRequiresCrViTest: of.requiresCrViTest, itemCrViLimitMgKg: of.crViLimitMgKg?.toString() ?? null, lineRequiresCrViTest: onLine.requiresCrViTest, isPpeComponent: of.isPpeComponent, holdReason: lot.holdReason ?? null })
    if (!orderLine) {
      problems.push({ path: `${at}/purchaseOrderLineId`, ...inWords('Not a line of this purchase order.', 'Non è una riga di questo ordine d’acquisto.') })
      return
    }
    if (orderLine.cancelledAt || orderLine.closedShortAt) {
      // owr-ov-fmig (BLOCKS F16): taken anyway with a reason (inventory.receive.override; the line stays ended), else refused.
      const words = endedLineWords(orderLine.seq, orderLine.cancelledAt !== null)
      if (!mayReceiveEndedLine(extra.may)) {
        problems.push({ path: `${at}/purchaseOrderLineId`, message: words })
        return
      }
      extra.warnings.push({ code: RECEIVE_LINE_ENDED, ...inBoth(words, endedLineWordsIt(orderLine.seq, orderLine.cancelledAt !== null)), overridable: true })
    }
    if (seen.has(orderLine.id)) {
      problems.push({ path: `${at}/purchaseOrderLineId`, ...inWords(`Order line ${orderLine.seq} is on the receipt already: put all its lots on one line.`, `La riga ${orderLine.seq} dell’ordine è già nel ricevimento: metti tutti i suoi lotti in una riga sola.`) })
      return
    }
    seen.add(orderLine.id)
    const lineItem = items.get(orderLine.itemId)!
    const colour = orderLine.itemColourId ? colours.get(orderLine.itemColourId) : undefined
    const label = `Line ${(index + 1) * 10} (${lineItem.code}${colour ? ` ${colour.code}` : ''})`
    // owr-ov-fmig (BLOCKS F20): another article (of the line's base unit) or another colour, received against the line as its
    // substitute with a reason (inventory.receive.override); another unit, a material not active, a colour of another one never.
    const wantedItem = line.itemId ?? orderLine.itemId
    const wantedColour = line.itemColourId !== undefined ? line.itemColourId : wantedItem === orderLine.itemId ? orderLine.itemColourId : null
    const substitute = wantedItem !== orderLine.itemId || wantedColour !== orderLine.itemColourId
    let item = lineItem
    if (substitute) {
      const other = items.get(wantedItem)
      const otherColour = wantedColour === null ? null : colours.get(wantedColour)
      const before = problems.length
      if (floor) problems.push({ path: `${at}/itemId`, ...inWords("The goods-in tablet receives the order line's article and colour: record another one at the office.", 'Il tablet dell’arrivo merci riceve l’articolo e il colore della riga dell’ordine: un altro si registra in ufficio.') })
      else if (!other || (wantedItem !== orderLine.itemId && !extra.activeItems.has(wantedItem))) problems.push({ path: `${at}/itemId`, ...inWords('Not an active material.', 'Non è un materiale attivo.') })
      else if (other.baseUom !== lineItem.baseUom) problems.push({ path: `${at}/itemId`, ...inWords(`${other.code} is counted in ${unitShort(other.baseUom, 'en')} and the order line's ${lineItem.code} in ${unitShort(lineItem.baseUom, 'en')}: receive it apart, as goods without a purchase order.`, `${other.code} si conta in ${unitShort(other.baseUom, 'it')} e ${lineItem.code}, quello della riga dell’ordine, in ${unitShort(lineItem.baseUom, 'it')}: ricevilo a parte, come merce senza ordine d’acquisto.`) })
      else if (other.isPpeComponent && other.tracking === 'NONE') problems.push({ path: `${at}/itemId`, ...inWords(`${other.code} is a PPE part not received by lot: as a substitute it would not wait for its certificate check. Receive it apart, as goods without a purchase order.`, `${other.code} è una parte di un DPI che non si riceve a lotti: al posto dell’altro non aspetterebbe il controllo del suo certificato. Ricevilo a parte, come merce senza ordine d’acquisto.`) })
      else if (wantedColour !== null && (!otherColour || otherColour.itemId !== wantedItem)) problems.push({ path: `${at}/itemColourId`, ...inWords(`Not a colour of ${other.code}.`, `Non è un colore di ${other.code}.`) })
      if (problems.length > before) return
      const words = substituteWords(label, { item: other!.code, colour: otherColour?.code ?? null }, { item: lineItem.code, colour: colour?.code ?? null })
      if (!extra.may.office || !extra.may.override) {
        problems.push({ path: `${at}/itemId`, message: words })
        return
      }
      extra.warnings.push({ code: wantedItem !== orderLine.itemId ? RECEIVE_OTHER_ARTICLE : RECEIVE_OTHER_COLOUR, ...inBoth(words, substituteWordsIt(label.replace(/^Line /, 'Riga '), { item: other!.code, colour: otherColour?.code ?? null }, { item: lineItem.code, colour: colour?.code ?? null })), overridable: true })
      item = other!
    }
    const came = { colourId: wantedColour, substitute }
    // B-W2a-31 (SCM-123): received in the supplier's unit — the line keeps what came in it; the base follows its factor.
    if (line.receivedQuantity !== undefined || line.receivedUom !== undefined || line.receivedFactor !== undefined) {
      const received = planReceived(line, at, index, orderLine, item, label, substitute ? null : (sourceUnits.get(orderLine.id) ?? null), floor, lotStartOf)
      if ('problems' in received) problems.push(...received.problems)
      else planned.push({ ...received.line, ...came })
      return
    }
    const shape = lineShapeProblems(line, item.tracking, item.code)
    if (shape.length > 0) {
      problems.push(...shape.map((issue) => ({ path: `${at}/${issue.path}`, message: issue.message })))
      return
    }
    const units = unitsOf(item)
    const base = (quantity: string, uom: Uom, baseQuantity: string | undefined, path: string): string | null => {
      const result = baseQuantityOf({ quantity, uom, baseQuantity: baseQuantity ?? null }, units)
      if (result.problem) {
        problems.push({ path: `${path}/${result.problem.path}`, message: result.problem.message })
        return null
      }
      return quantityText(result.baseQuantity)
    }
    const startOf = (lot: LotBody) =>
      lotStart({
        itemRequiresCrViTest: item.requiresCrViTest,
        itemCrViLimitMgKg: item.crViLimitMgKg?.toString() ?? null,
        lineRequiresCrViTest: orderLine.requiresCrViTest,
        isPpeComponent: item.isPpeComponent,
        holdReason: lot.holdReason ?? null,
      })
    const seq = (index + 1) * 10
    if (item.tracking === 'HIDE') {
      const lots: PlannedLot[] = (line.lots ?? []).map((lot, lotIndex) => {
        const hides = (lot.hides ?? []).flatMap((hide, hideIndex): PlannedHide[] => {
          const path = `${at}/lots/${lotIndex}/hides/${hideIndex}`
          const areaUom = hideAreaUnit(hide, orderLine.uom, item.baseUom)
          if (!isAreaUnit(areaUom)) {
            problems.push({ path: `${path}/areaUom`, ...inWords('Give the unit the hide is measured in: m², dm² or ft².', 'Di’ in che unità è misurata la pelle: m², dm² o ft².') })
            return []
          }
          const baseArea = base(hide.area, areaUom, undefined, path)
          if (baseArea === null) return []
          const thickness = blank(hide.thicknessMm) === null ? null : parseDecimal(hide.thicknessMm!)
          return [{ body: hide, areaUom, area: quantityText(hide.area), baseArea, thicknessMm: thickness === null ? null : thickness.toFixed(2) }]
        })
        return { body: lot, start: startOf(lot), quantity: null, baseQuantity: quantityText(sum(hides.map((hide) => hide.baseArea))), hides }
      })
      // The line is in the unit its hides share (else the base unit): its quantity their sum in it.
      const all = lots.flatMap((lot) => lot.hides)
      const uom = hideLineUnit(all.map((hide) => hide.areaUom), item.baseUom)
      const baseQuantity = quantityText(sum(all.map((hide) => hide.baseArea)))
      const quantity = all.every((hide) => hide.areaUom === uom) ? quantityText(sum(all.map((hide) => hide.area))) : baseQuantity
      planned.push({ index, seq, body: line, orderLine, item, label, uom, quantity, baseQuantity, lots, received: null, ...came })
    } else if (item.tracking === 'LOT') {
      const uom = line.uom ?? orderLine.uom
      const lots = (line.lots ?? []).flatMap((lot, lotIndex): PlannedLot[] => {
        const baseQuantity = base(lot.quantity!, uom, lot.baseQuantity, `${at}/lots/${lotIndex}`)
        return baseQuantity === null ? [] : [{ body: lot, start: startOf(lot), quantity: quantityText(lot.quantity!), baseQuantity, hides: [] }]
      })
      planned.push({ index, seq, body: line, orderLine, item, label, uom, quantity: quantityText(sum(lots.map((lot) => lot.quantity!))), baseQuantity: quantityText(sum(lots.map((lot) => lot.baseQuantity))), lots, received: null, ...came })
    } else {
      const uom = line.uom ?? orderLine.uom
      const baseQuantity = base(line.quantity!, uom, line.baseQuantity, at)
      if (baseQuantity !== null) planned.push({ index, seq, body: line, orderLine, item, label, uom, quantity: quantityText(line.quantity!), baseQuantity, lots: [], received: null, ...came })
    }
  })
  if (problems.length > 0) throw new ValidationError(problems.length === 1 ? problems[0]!.message : 'The receipt\'s lines break the receiving rules.', problems, problems.length === 1 ? undefined : 'Le righe del ricevimento non rispettano le regole del ricevere.')
  return planned
}

/** An untracked line in two moves, in the base unit: what is good, and what is not (its share of the line, so the two add up exactly). */
function splitUntracked(line: Pick<PlannedLine, 'quantity' | 'baseQuantity' | 'item'>, badQuantity: string) {
  const all = new Dec(line.baseQuantity)
  const bad = Dec.min(all, all.times(badQuantity).dividedBy(line.quantity).toDecimalPlaces(QUANTITY_SCALE, Dec.ROUND_HALF_UP))
  const part = (base: Decimal) => (base.gt(0) ? { quantity: quantityText(base), uom: line.item.baseUom, baseQuantity: quantityText(base) } : null)
  return { good: part(all.minus(bad)), bad: part(bad) }
}

const sum = (values: readonly string[]): Decimal => values.reduce((total, value) => total.plus(new Dec(value)), ZERO)

// ---- B-W2a-31 (SCM-123): received in the supplier's unit ---------------------------------------------------------------------

/**
 * The unit each order line's supplier counts in, from the approved source of this supplier, company, material and colour
 * (B-W2a-10 SupplierItem.purchaseUom), for the lines that ask for a received unit without naming it. Office only.
 */
async function sourceUnitsOf(tx: CommandTools['tx'], order: OrderForReceipt, orderLines: readonly OrderLineRow[], body: ReceiptBody): Promise<Map<string, Uom>> {
  const asking = body.lines.filter((line) => line.receivedUom === undefined && (line.receivedQuantity !== undefined || line.receivedFactor !== undefined)).map((line) => line.purchaseOrderLineId)
  const lines = orderLines.filter((line) => asking.includes(line.id))
  if (lines.length === 0) return new Map()
  const sources = await activeSourcesOf(tx, lines.map((line) => line.itemId))
  const units = new Map<string, Uom>()
  for (const line of lines) {
    const source = sourceFor(sources, { companyId: order.companyId, itemId: line.itemId, itemColourId: line.itemColourId }, order.partyId)
    if (source && source.partyId === order.partyId) units.set(line.id, source.purchaseUom)
  }
  return units
}

/**
 * One line received in the supplier's unit (factory-domain inventory/receipts/conversion): an untracked line's quantity,
 * or a lot-tracked line's lots, counted in that unit; the base quantity = round(quantity × factor, 4), the lots' bases add
 * up to the line's exactly; the line's quantity in the order line's unit. Leather never (its hides carry their units).
 */
function planReceived(
  line: LineBody,
  at: string,
  index: number,
  orderLine: OrderLineCame,
  item: ItemRow,
  label: string,
  sourceUnit: Uom | null,
  floor: boolean,
  lotStartOf: (lot: LotBody, item: ItemRow, orderLine: OrderLineRow) => LotStart,
): { readonly line: Omit<PlannedLine, 'colourId' | 'substitute'> } | { readonly problems: Issue[] } {
  const relative = (issues: readonly Issue[]) => issues.map((issue) => ({ path: `${at}/${issue.path}`, message: issue.message }))
  const shape = receivedShapeProblems(line, item.tracking)
  if (shape.length > 0) return { problems: relative(shape) }
  const uom = line.receivedUom ?? sourceUnit
  if (uom === null) {
    return { problems: [{ path: `${at}/receivedUom`, ...inWords(floor ? 'Name the unit the supplier counts in.' : `Name the unit the supplier counts in: ${item.code} has no approved source of this supplier to take it from.`, floor ? 'Di’ in che unità conta il fornitore.' : `Di’ in che unità conta il fornitore: ${item.code} non ha un acquisto approvato da questo fornitore da cui prenderla.`) }] }
  }
  const resolved = receivedUnitOf(uom, line.receivedFactor, unitsOf(item))
  if (resolved.problems) return { problems: relative(resolved.problems) }
  const unit = resolved.unit
  const seq = (index + 1) * 10
  const tooSmall = (path: string, quantity: string) => ({ path: `${at}/${path}`, ...inWords(`${withUnit(quantity, uom, 'en')} × ${new Dec(unit.factor).toString()} is less than 0.0001 ${unitShort(item.baseUom, 'en')}: too little to receive.`, `${withUnit(quantity, uom, 'it')} × ${new Dec(unit.factor).toString()} è meno di 0,0001 ${unitShort(item.baseUom, 'it')}: troppo poco per riceverlo.`) })
  if (item.tracking === 'LOT') {
    const lotShape = lineShapeProblems({ lots: line.lots }, 'LOT', item.code)
    if (lotShape.length > 0) return { problems: relative(lotShape) }
    const lots = line.lots ?? []
    const bases = lotBasesOf(lots.map((lot) => lot.quantity!), unit.factor)
    const small = bases.lots.flatMap((base, lotIndex) => (base.lessThanOrEqualTo(0) ? [tooSmall(`lots/${lotIndex}/quantity`, lots[lotIndex]!.quantity!)] : []))
    if (small.length > 0) return { problems: small }
    const quantity = quantityText(sum(lots.map((lot) => lot.quantity!)))
    const baseQuantity = quantityText(bases.lineBase)
    return {
      line: {
        index,
        seq,
        body: line,
        orderLine,
        item,
        label,
        uom: orderLine.uom,
        quantity: quantityText(orderQuantityOf({ quantity, uom, baseQuantity }, { uom: orderLine.uom, quantity: orderLine.quantity.toString(), baseQuantity: orderLine.baseQuantity.toString() })),
        baseQuantity,
        lots: lots.map((lot, lotIndex) => ({ body: lot, start: lotStartOf(lot, item, orderLine), quantity: quantityText(lot.quantity!), baseQuantity: quantityText(bases.lots[lotIndex]!), hides: [] })),
        received: { ...unit, quantity },
      },
    }
  }
  const quantityShape = lineShapeProblems({ quantity: line.receivedQuantity, lots: line.lots }, item.tracking, item.code)
  if (quantityShape.length > 0) return { problems: quantityShape.map((issue) => ({ path: `${at}/${issue.path === 'quantity' ? 'receivedQuantity' : issue.path}`, message: issue.message })) }
  const quantity = quantityText(line.receivedQuantity!)
  const base = receivedBase(quantity, unit.factor)
  if (base.lessThanOrEqualTo(0)) return { problems: [tooSmall('receivedQuantity', quantity)] }
  const baseQuantity = quantityText(base)
  return {
    line: {
      index,
      seq,
      body: line,
      orderLine,
      item,
      label,
      uom: orderLine.uom,
      quantity: quantityText(orderQuantityOf({ quantity, uom, baseQuantity }, { uom: orderLine.uom, quantity: orderLine.quantity.toString(), baseQuantity: orderLine.baseQuantity.toString() })),
      baseQuantity,
      lots: [],
      received: { ...unit, quantity },
    },
  }
}
