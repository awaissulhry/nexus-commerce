import type { Uom } from '@nexus/factory-db'
import { inWords, DomainError, ForbiddenError, NotFoundError, ValidationError, type Issue } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import { can, type Actor } from '@nexus/factory-domain/core/permissions'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import type { DocumentLanguage } from '@nexus/factory-domain/documents/model'
import { claimReasonFor, DISCREPANCY_OF, goodAndBad, sharesOf, SUM_NOTE, troubleText, type DeliveryAsk, type DeliveryTell, type NotGoodFault, type NotGoodLine, type TroubleLine } from '@nexus/factory-domain/inventory/deliveries/came'
import { baseQuantityOf } from '@nexus/factory-domain/inventory/ledger/units'
import { quantityText } from '@nexus/factory-domain/inventory/ledger/moves'
import { INVENTORY_DISCREPANCIES_MANAGE, INVENTORY_DISCREPANCIES_REPORT } from '@nexus/factory-domain/inventory/receipts/permissions'
import { INVENTORY_RECEIVE, INVENTORY_STOCK_VIEW } from '@nexus/factory-domain/inventory/permissions'
import { hideAreaUnit, isAreaUnit, lineDifference } from '@nexus/factory-domain/inventory/receipts/rules'
import { orderGoesAt } from '@nexus/factory-domain/purchasing/order-now/order-now'
import { supplierLanguageOf } from '@nexus/factory-domain/purchasing/orders'
import { PURCHASING_CLAIMS_MANAGE } from '@nexus/factory-domain/purchasing/claims/permissions'
import { CLAIM_LIMITS, CLAIM_REASON_LIST } from '@nexus/factory-domain/purchasing/claims/rules'
import { PURCHASING_VIEW } from '@nexus/factory-domain/purchasing/permissions'
import { Dec, ZERO } from '@nexus/factory-domain/tax/decimal'
import { command, type CommandCaller, type CommandTools } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { createClaimInCommand, resolveClaim } from '../../purchasing/claims/claims'
import type { LineInput } from '../../purchasing/claims/lines'
import { differenceTolerance, receiptTolerancesOf } from '../../purchasing/receiving'
import { officeContextOf } from '../ledger/access'
import { recordDiscrepancyInCommand } from '../receipts/discrepancies'
import { recordReceiptInCommand, type HideBody, type LineBody, type LinePlace, type LotBody } from '../receipts/record'
import { byId, readItems, readOrderLines, RECEIPT_COLUMNS, type ItemRow, type OrderLineRow, countsHides, expectedOf } from '../receipts/store'
import { holdPlaceInCommand, materialPlaces, placeKey, STORING_KINDS } from './places'

/**
 * "PUT IN STOCK": one press takes a delivery in (inventory.receive over the order's company, site and supplier), in ONE command:
 *
 *   the receipt    exactly as the long form records it (receipts/record.ts recordReceiptInCommand: its locks, its rules, its override stops),
 *                  each material moved straight to its place: the one chosen, else its usual one (./places)
 *   not good       the bad part goes to the hold place: a lot of its own with a hold reason (nobody can take it), or, for a material without
 *                  lots, its own move there. For a person who keeps the supplier's bad deliveries (inventory.discrepancies.manage and
 *                  purchasing.claims.manage) it is written down too: a discrepancy for each fault and one bad delivery (a supplier claim,
 *                  a draft) with a line for each
 *   missing        less than what was still due, beyond the tolerance: the order stays open for it; told: a discrepancy "short"
 *   telling        inventory.delivery_telling: the worker tells the supplier when the Undo is over (./tell), with the very text the person read
 *
 * More than ordered that needs somebody's yes holds the whole delivery (nothing in stock); not-good things are refused then, because nothing
 * may be on hold that is not in stock. A new plant without a hold place gets its usual places here.
 */

export interface CameLine {
  readonly purchaseOrderLineId: string
  readonly came?: string | undefined
  readonly hides?: readonly { readonly area: string; readonly areaUom?: Uom | undefined; readonly supplierCode?: string | null | undefined; readonly grade?: string | null | undefined; readonly notGood?: { readonly fault: NotGoodFault; readonly word?: string | null | undefined } | undefined }[] | undefined
  readonly sum?: { readonly area: string; readonly hides: number; readonly areaUom?: Uom | undefined } | undefined
  readonly locationId?: string | null | undefined
  readonly theirLot?: string | null | undefined
  readonly notGood?: { readonly fault: NotGoodFault; readonly quantity: string; readonly word?: string | null | undefined } | undefined
  readonly moreReason?: string | null | undefined
}
export interface CameBody {
  readonly purchaseOrderId: string
  readonly version: number
  readonly lines: readonly CameLine[]
  readonly supplierDdtNumber?: string | null | undefined
  readonly supplierDdtDate?: string | null | undefined
  readonly note?: string | null | undefined
  readonly shipNoticeId?: string | undefined
  readonly tell: DeliveryTell
  readonly ask: DeliveryAsk
  readonly contactId?: string | null | undefined
  readonly word?: string | null | undefined
  readonly photos: number
  readonly override?: OverrideInput | null | undefined
}

type Place = { readonly companyId: string; readonly siteId: string; readonly partyId: string }
/** May this person put what is wrong on the supplier's account and write to them? */
export const mayTellSupplier = (actor: Actor, place: Place): boolean =>
  can(actor, INVENTORY_DISCREPANCIES_MANAGE, place) && can(actor, INVENTORY_DISCREPANCIES_REPORT, place) && can(actor, PURCHASING_VIEW, place) && can(actor, PURCHASING_CLAIMS_MANAGE, place)

const blank = (value: string | null | undefined): string | null => (value === undefined || value === null || value.trim() === '' ? null : value.trim())
/** Why a part is not good, in the company's language, with the person's own word behind it. */
export const notGoodWords = (locale: 'it' | 'en', fault: NotGoodFault, word: string | null): string => `${HOLD_WORDS[locale][fault]}${word ? `. ${word}` : ''}`
const HOLD_WORDS: Readonly<Record<'it' | 'en', Readonly<Record<NotGoodFault, string>>>> = {
  en: { BROKEN: 'Not good at the delivery: broken or faulty', WRONG_THING: 'Not good at the delivery: the wrong thing', WRONG_COLOUR: 'Not good at the delivery: the wrong colour', OTHER: 'Not good at the delivery' },
  it: { BROKEN: 'Non buono alla consegna: rotto o difettoso', WRONG_THING: 'Non buono alla consegna: articolo sbagliato', WRONG_COLOUR: 'Non buono alla consegna: colore sbagliato', OTHER: 'Non buono alla consegna' },
}
const unitsOf = (item: ItemRow) => ({ baseUom: item.baseUom, purchaseUom: item.purchaseUom, purchaseFactor: item.purchaseFactor.toString(), consumptionUom: item.consumptionUom, consumptionFactor: item.consumptionFactor.toString() })

/** What of a line is not good, once it stands in stock. */
interface BadPart {
  readonly line: OrderLineRow
  readonly fault: NotGoodFault
  readonly word: string | null
  readonly quantity: string
  readonly uom: Uom
  /** Leather: the positions of the bad hides among the line's bad lot. */
  readonly hides: readonly number[] | null
}

/** The base quantity of so many of an order line's unit: a unit of its own size (a roll) measures what the order says one measures. */
function baseFor(line: OrderLineRow, item: ItemRow, quantity: string): string | undefined {
  const plain = baseQuantityOf({ quantity, uom: line.uom }, unitsOf(item))
  if (!plain.problem) return undefined
  const whole = new Dec(line.quantity.toString())
  return whole.gt(0) ? quantityText(new Dec(line.baseQuantity.toString()).times(quantity).dividedBy(whole)) : undefined
}

export async function cameIn(caller: CommandCaller, body: CameBody, idempotencyKey?: string) {
  const context = officeContextOf(caller)
  const actor = actorOf(context)
  const order = isUuid(body.purchaseOrderId) ? await caller.withClient((client) => client.purchaseOrder.findUnique({ where: { id: body.purchaseOrderId }, select: { id: true, companyId: true, siteId: true, partyId: true } })) : null
  if (!order || !(can(actor, INVENTORY_RECEIVE, order) || can(actor, INVENTORY_STOCK_VIEW, order))) throw new NotFoundError('Purchase order not found.')
  if (!can(actor, INVENTORY_RECEIVE, order)) throw new ForbiddenError('Receiving goods at this site needs the right to receive goods.', 'Per ricevere merce in questo stabilimento serve il permesso di ricevere.')
  const mayTell = mayTellSupplier(actor, order)
  if (body.tell !== 'LATER' && !mayTell) throw new ForbiddenError('Telling the supplier what is wrong needs the right to keep bad deliveries.', 'Per dire al fornitore che cosa non va serve il permesso di seguire le consegne non buone.')

  const { result } = await command(caller, { name: 'inventory.deliveryCame', idempotencyKey, input: body }, async (tools) => {
    const { tx, now } = tools
    const { lines: orderLines } = await readOrderLines(tx, order.id)
    const items = await readItems(tx, orderLines.map((line) => line.itemId))
    const colours = byId(await tx.itemColour.findMany({ where: { id: { in: orderLines.flatMap((line) => (line.itemColourId ? [line.itemColourId] : [])) } }, select: { id: true, name: true } }))
    const codes = new Map((await tx.purchaseOrderLine.findMany({ where: { purchaseOrderId: order.id }, select: { id: true, supplierArticleCode: true } })).map((row) => [row.id, row.supplierArticleCode]))
    const locale = (await tx.company.findUnique({ where: { id: order.companyId }, select: { locale: true } }))?.locale === 'en' ? ('en' as const) : ('it' as const)

    // 1. The lines as the receipt takes them, and what of them is not good.
    const planned = planCame(body.lines, orderLines, items, locale)
    if (planned.lines.length === 0) throw new ValidationError('Nothing came: say how many of at least one thing.', [{ path: 'body/lines', ...inWords('How many came?', 'Quanti ne sono arrivati?') }], 'Non è arrivato nulla: scrivi quanti ne sono arrivati di almeno un articolo.')
    const hold = planned.bad.length > 0 ? await holdPlaceInCommand(tools, { id: order.siteId, companyId: order.companyId }) : null
    const { places, codesOfPlaces } = await placesFor(tools, order.siteId, body.lines, planned, orderLines, items, hold)

    // 2. The delivery in stock.
    const key = `inventory.deliveryCame:${idempotencyKey ?? `g-${newId()}`}`
    const recorded = await recordReceiptInCommand(
      tools,
      {
        purchaseOrderId: order.id,
        supplierDdtNumber: blank(body.supplierDdtNumber),
        supplierDdtDate: blank(body.supplierDdtNumber) ? (body.supplierDdtDate ?? null) : null,
        note: blank(body.note),
        lines: planned.lines,
        ...(body.shipNoticeId ? { shipNoticeId: body.shipNoticeId } : {}),
        ...(body.override ? { override: body.override } : {}),
      },
      key,
      { expectedVersion: body.version + 1, places },
    )
    const waits = (recorded.held?.length ?? 0) > 0
    if (waits && planned.bad.length > 0) throw new DomainError('conflict', 'More came than the order allows without a yes, so nothing is in stock yet and nothing can go on hold. Put in stock what was ordered first, and say what is not good; ask for the extra apart.', [{ path: 'refusal/NEEDS_YES_FIRST', ...inWords('Take in what was ordered first.', 'Prima prendi in carico ciò che era ordinato.') }], { en: 'More came than the order allows without a yes, so nothing is in stock yet and nothing can go on hold. Put in stock what was ordered first, and say what is not good; ask for the extra apart.', it: 'È arrivato più di quanto l’ordine permette senza un sì: per ora nulla è a magazzino e nulla può andare in sospeso. Prima metti a magazzino ciò che era ordinato e di’ che cosa non è buono; il di più chiedilo a parte.' })
    const receipt = (await tx.goodsReceipt.findUnique({ where: { id: recorded.receiptId }, select: RECEIPT_COLUMNS }))!

    // 3. What is not good and what is missing.
    const name = (line: OrderLineRow) => ({ name: items.get(line.itemId)!.name, colour: line.itemColourId ? (colours.get(line.itemColourId)?.name ?? null) : null })
    const said = (line: OrderLineRow): Omit<TroubleLine, 'quantity' | 'uom'> => ({ ...name(line), code: codes.get(line.id) ?? null })
    const missing = waits ? [] : await missingOf(tools, order, body.lines.map((line) => line.purchaseOrderLineId), items)
    const told = body.tell !== 'LATER' && (planned.bad.length > 0 || missing.length > 0)
    const reader = await readerOf(tools, order.partyId, body)
    let badDelivery: { id: string; number: string; version: number } | null = null
    const shortIds: string[] = []
    if (mayTell && planned.bad.length > 0) badDelivery = await writeBadDelivery(tools, order, receipt.id, planned.bad, body.ask, reader.language)
    if (told) for (const part of missing) shortIds.push((await recordDiscrepancyInCommand(tools, receipt, await shortOf(tools, receipt.id, part, name(part.line)))).id)

    // 4. The supplier hears it when the Undo is over.
    if (told) {
      const message = troubleText({
        language: reader.language,
        orderNumber: recorded.order.number,
        paper: blank(body.supplierDdtNumber),
        notGood: planned.bad.map((part): NotGoodLine => ({ ...said(part.line), quantity: part.quantity, uom: part.uom, fault: part.fault, word: part.word })),
        missing: missing.map((part): TroubleLine => ({ ...said(part.line), quantity: part.quantity, uom: part.uom })),
        ask: body.ask,
        word: blank(body.word),
      })!
      tools.emit({
        type: 'inventory.delivery_telling',
        subject: receipt.id,
        companyId: order.companyId,
        siteId: order.siteId,
        payload: { receiptId: receipt.id, number: receipt.number, supplierClaimId: badDelivery?.id ?? null, how: body.tell as 'MAIL' | 'OUTSIDE', contactId: reader.contact, askedById: context.actorId, photos: badDelivery ? body.photos : 0, language: reader.language, message, shortIds },
      })
    }
    const onHold = planned.bad.map((part) => ({ name: [name(part.line).name, name(part.line).colour].filter(Boolean).join(', '), quantity: part.quantity, uom: part.uom, place: hold!.code }))
    tools.audit({
      action: 'inventory.deliveryCame',
      recordType: 'GoodsReceipt',
      recordId: receipt.id,
      companyId: order.companyId,
      siteId: order.siteId,
      after: { number: receipt.number, purchaseOrderId: order.id, places: codesOfPlaces, onHold: onHold.map(({ quantity, uom, place }) => ({ quantity, uom, place })), missing: missing.length, badDelivery: badDelivery?.number ?? null, tell: told ? body.tell : null },
    })
    return {
      receipt: { id: receipt.id, number: receipt.number, version: receipt.version, status: waits ? ('OPEN' as const) : ('POSTED' as const) },
      order: { id: order.id, number: recorded.order.number, done: recorded.orderStatus === 'RECEIVED' },
      things: planned.lines.length,
      hides: planned.lines.reduce((sum, line) => sum + (line.lots ?? []).reduce((count, lot) => count + (lot.hides?.length ?? 0), 0), 0),
      places: waits ? [] : codesOfPlaces,
      onHold,
      missing: missing.map((part) => ({ name: [name(part.line).name, name(part.line).colour].filter(Boolean).join(', '), quantity: part.quantity, uom: part.uom })),
      badDelivery,
      telling: told ? { how: body.tell as 'MAIL' | 'OUTSIDE', goesAt: toUtcIso(orderGoesAt(now)) } : null,
      waitsForYes: waits,
      notes: recorded.notes.map((note) => ({ code: note.code, message: note.message })),
    }
  })
  return result
}

/** The window's lines as the receipt takes them; a thing of which nothing came is left out. All problems at once. The floor's phone uses it too. */
export function planCame(lines: readonly CameLine[], orderLines: readonly OrderLineRow[], items: ReadonlyMap<string, ItemRow>, locale: 'it' | 'en'): { readonly lines: LineBody[]; readonly bad: BadPart[]; readonly badQuantity: Map<string, string> } {
  const problems: Issue[] = []
  const planned: LineBody[] = []
  const bad: BadPart[] = []
  const badQuantity = new Map<string, string>()
  const holdReason = (fault: NotGoodFault, word: string | null) => notGoodWords(locale, fault, word)
  lines.forEach((line, index) => {
    const at = `body/lines/${index}`
    const orderLine = orderLines.find((entry) => entry.id === line.purchaseOrderLineId)
    if (!orderLine) {
      problems.push({ path: `${at}/purchaseOrderLineId`, ...inWords('Not a line of this purchase order.', 'Non è una riga di questo ordine d’acquisto.') })
      return
    }
    const item = items.get(orderLine.itemId)!
    const reason = blank(line.moreReason) ? { differenceReason: blank(line.moreReason)! } : {}
    const theirLot = blank(line.theirLot)
    if (item.tracking === 'HIDE') {
      const shares = line.sum ? sharesOf(line.sum.area, line.sum.hides) : null
      if (line.sum && !shares) {
        problems.push({ path: `${at}/sum`, ...inWords('Give the sum of the area and how many hides came.', 'Scrivi la somma dell’area e quante pelli sono arrivate.') })
        return
      }
      const hides: (HideBody & { readonly fault?: { readonly fault: NotGoodFault; readonly word: string | null } | undefined })[] = shares
        ? shares.map((area) => ({ area, areaUom: line.sum!.areaUom, defects: SUM_NOTE }))
        : (line.hides ?? []).map((hide) => ({ area: hide.area, areaUom: hide.areaUom, supplierCode: hide.supplierCode, grade: hide.grade, ...(hide.notGood ? { fault: { fault: hide.notGood.fault, word: blank(hide.notGood.word) } } : {}) }))
      if (hides.length === 0) return
      const plain = ({ fault, ...hide }: (typeof hides)[number]): HideBody => (fault ? { ...hide, defects: holdReason(fault.fault, fault.word) } : hide)
      const lots: LotBody[] = []
      const good = hides.filter((hide) => !hide.fault)
      if (good.length > 0) lots.push({ supplierLotRef: theirLot, hides: good.map(plain) })
      const wrong = hides.filter((hide) => hide.fault)
      if (wrong.length > 0) {
        const first = wrong[0]!.fault!
        lots.push({ supplierLotRef: theirLot, holdReason: holdReason(first.fault, first.word), hides: wrong.map(plain) })
        // One part for each fault: the supplier reads one line for each, our record names each hide.
        for (const fault of [...new Set(wrong.map((hide) => `${hide.fault!.fault}|${hide.fault!.word ?? ''}`))]) {
          const own = wrong.map((hide, position) => ({ hide, position })).filter(({ hide }) => `${hide.fault!.fault}|${hide.fault!.word ?? ''}` === fault)
          bad.push({ line: orderLine, ...own[0]!.hide.fault!, quantity: quantityText(own.reduce((sum, { hide }) => sum.plus(hide.area), ZERO)), uom: hideAreaUnit(own[0]!.hide, orderLine.uom, item.baseUom), hides: own.map(({ position }) => position) })
        }
      }
      planned.push({ purchaseOrderLineId: orderLine.id, lots, ...reason })
      return
    }
    const came = line.came === undefined ? null : new Dec(/^\d+(\.\d+)?$/.test(line.came) ? line.came : '-1')
    if (came === null || came.lt(0)) {
      problems.push({ path: `${at}/came`, ...inWords('How many came? A number, or 0.', 'Quanti ne sono arrivati? Un numero, oppure 0.') })
      return
    }
    if (came.isZero()) return
    const parts = goodAndBad(quantityText(came), line.notGood?.quantity ?? null)
    if (!parts) {
      problems.push({ path: `${at}/notGood/quantity`, ...inWords('Not more can be not good than came.', 'I pezzi non buoni non possono essere più di quelli arrivati.') })
      return
    }
    const word = blank(line.notGood?.word)
    const isBad = line.notGood !== undefined && new Dec(parts.bad).gt(0)
    const part = (quantity: string) => {
      const baseQuantity = baseFor(orderLine, item, quantity)
      return { quantity, ...(baseQuantity ? { baseQuantity } : {}) }
    }
    if (isBad) bad.push({ line: orderLine, fault: line.notGood!.fault, word, quantity: parts.bad, uom: orderLine.uom, hides: null })
    if (item.tracking === 'LOT') {
      const lots: LotBody[] = []
      if (new Dec(parts.good).gt(0)) lots.push({ supplierLotRef: theirLot, ...part(parts.good) })
      if (isBad) lots.push({ supplierLotRef: theirLot, holdReason: holdReason(line.notGood!.fault, word), ...part(parts.bad) })
      planned.push({ purchaseOrderLineId: orderLine.id, uom: orderLine.uom, lots, ...reason })
    } else {
      if (isBad) badQuantity.set(orderLine.id, parts.bad)
      planned.push({ purchaseOrderLineId: orderLine.id, uom: orderLine.uom, ...part(quantityText(came)), ...reason })
    }
  })
  if (problems.length > 0) throw new ValidationError(problems.length === 1 ? problems[0]!.message : 'Some numbers of the delivery are not right.', problems, problems.length === 1 ? undefined : 'Alcuni numeri della consegna non sono giusti.')
  return { lines: planned, bad, badQuantity }
}

/** Where each line goes: the place chosen (of this site, one that keeps material), else the usual one of its material. */
async function placesFor(tools: CommandTools, siteId: string, lines: readonly CameLine[], planned: ReturnType<typeof planCame>, orderLines: readonly OrderLineRow[], items: ReadonlyMap<string, ItemRow>, hold: { readonly id: string; readonly code: string } | null) {
  const taken = new Set(planned.lines.map((line) => line.purchaseOrderLineId))
  const chosenIds = lines.flatMap((line) => (line.locationId && isUuid(line.locationId) ? [line.locationId] : []))
  const chosen = byId(await tools.tx.location.findMany({ where: { id: { in: chosenIds }, siteId, status: 'ACTIVE' }, select: { id: true, code: true, kind: true } }))
  const asks = orderLines.filter((line) => taken.has(line.id)).map((line) => ({ itemId: line.itemId, itemColourId: line.itemColourId, itemKind: items.get(line.itemId)!.kind }))
  const usual = await materialPlaces(tools.tx, siteId, asks)
  const problems: Issue[] = []
  const places = new Map<string, LinePlace>()
  lines.forEach((line, index) => {
    if (!taken.has(line.purchaseOrderLineId)) return
    const orderLine = orderLines.find((entry) => entry.id === line.purchaseOrderLineId)!
    const own = line.locationId ? chosen.get(line.locationId) : undefined
    if (line.locationId && (!own || !([...STORING_KINDS, 'RECEIVING'] as readonly string[]).includes(own.kind))) {
      problems.push({ path: `body/lines/${index}/locationId`, ...inWords('Pick a place of this site where material is kept.', 'Scegli un posto di questo stabilimento dove si tiene il materiale.') })
      return
    }
    const place = own ?? usual.get(placeKey(orderLine))
    if (!place && !hold) return
    const bad = planned.badQuantity.get(orderLine.id)
    // No place known for it: the dock takes the good part (the receipt's own rule), the hold place the rest.
    if (place) places.set(orderLine.id, { id: place.id, code: place.code, ...(hold ? { hold } : {}), ...(bad ? { badQuantity: bad } : {}) })
  })
  if (problems.length > 0) throw new ValidationError(problems[0]!.message, problems)
  if (hold && [...taken].some((id) => !places.has(id))) {
    const dock = await tools.tx.location.findFirst({ where: { siteId, kind: 'RECEIVING', status: 'ACTIVE' }, orderBy: { code: 'asc' }, select: { id: true, code: true } })
    for (const id of taken) if (!places.has(id) && dock) places.set(id, { ...dock, hold, ...(planned.badQuantity.get(id) ? { badQuantity: planned.badQuantity.get(id)! } : {}) })
  }
  return { places, codesOfPlaces: [...new Set([...places.values()].map((place) => place.code))].sort() }
}

interface MissingPart {
  readonly line: OrderLineRow
  /** In `uom`: the order line's unit; the material's own where it is an area nobody counted. */
  readonly quantity: string
  readonly uom: Uom
}

/** What of the lines the person looked at is still to come after this delivery, beyond the tolerance (read after the receipt was written). */
async function missingOf(tools: CommandTools, order: Place & { readonly id: string }, lineIds: readonly string[], items: ReadonlyMap<string, ItemRow>): Promise<MissingPart[]> {
  const { lines, received } = await readOrderLines(tools.tx, order.id)
  const tolerances = await receiptTolerancesOf(tools.tx, order, lines)
  return lines.flatMap((line): MissingPart[] => {
    if (!lineIds.includes(line.id) || line.cancelledAt || line.closedShortAt) return []
    const expected = expectedOf(line, received.get(line.id) ?? ZERO)
    const difference = lineDifference({ expected, receivedBefore: received.get(line.id) ?? ZERO, receiving: '0', ...differenceTolerance(tolerances.get(line.id), line.areaTolerancePct) })
    const base = new Dec(line.baseQuantity.toString())
    if (difference.kind !== 'SHORT' || !new Dec(difference.open).gt(0) || !base.gt(0)) return []
    const item = items.get(line.itemId)!
    // Hides an order counts are missing by the hide; by their area where a delivery said no number of them.
    if (item.tracking === 'HIDE' && !isAreaUnit(line.uom) && !countsHides(line, received.get(line.id) ?? ZERO)) return [{ line, quantity: quantityText(difference.open), uom: item.baseUom }]
    return [{ line, quantity: quantityText(new Dec(difference.open).times(line.quantity.toString()).dividedBy(base).toDecimalPlaces(3)), uom: line.uom }]
  })
}

/** A missing part as the delivery's record keeps it; a thing of which nothing came has no line of the receipt: its name stands in the note. */
async function shortOf(tools: CommandTools, receiptId: string, part: MissingPart, name: { readonly name: string; readonly colour: string | null }) {
  const line = await tools.tx.goodsReceiptLine.findFirst({ where: { receiptId, purchaseOrderLineId: part.line.id }, select: { id: true } })
  return { kind: 'SHORT' as const, receiptLineId: line?.id ?? null, quantity: part.quantity, uom: part.uom, note: line ? null : [name.name, name.colour].filter(Boolean).join(', ') }
}

/** One bad delivery with its lines: each fault is a discrepancy of the receipt, each bad lot or hide a line of the claim. */
async function writeBadDelivery(tools: CommandTools, order: Place & { readonly id: string }, receiptId: string, bad: readonly BadPart[], ask: DeliveryAsk, language: DocumentLanguage): Promise<{ id: string; number: string; version: number }> {
  const { tx } = tools
  const receipt = (await tx.goodsReceipt.findUnique({ where: { id: receiptId }, select: RECEIPT_COLUMNS }))!
  const receiptLines = new Map((await tx.goodsReceiptLine.findMany({ where: { receiptId }, select: { id: true, purchaseOrderLineId: true } })).map((row) => [row.purchaseOrderLineId, row.id]))
  const lots = await tx.lot.findMany({ where: { receiptLineId: { in: [...receiptLines.values()] }, qualityStatus: 'QUARANTINE', qualityNote: { not: null } }, select: { id: true, receiptLineId: true }, orderBy: { code: 'desc' } })
  const lines: LineInput[] = []
  for (const part of bad) {
    const receiptLineId = receiptLines.get(part.line.id)!
    const { id: discrepancyId } = await recordDiscrepancyInCommand(tools, receipt, { kind: DISCREPANCY_OF[part.fault], receiptLineId, quantity: part.quantity, uom: part.uom, note: part.word })
    const lot = lots.find((row) => row.receiptLineId === receiptLineId)
    if (part.hides && lot) {
      // The bad lot's hides in the order they were typed (their tags count up).
      const hides = await tx.hide.findMany({ where: { lotId: lot.id }, select: { id: true, area: true, areaUom: true }, orderBy: { code: 'asc' } })
      for (const position of part.hides) {
        const hide = hides[position]!
        lines.push({ discrepancyId, receiptLineId, lotId: lot.id, hideId: hide.id, quantity: hide.area.toFixed(4), uom: hide.areaUom, reason: part.word })
      }
    } else {
      const base = baseFor(part.line, (await readItems(tx, [part.line.itemId])).get(part.line.itemId)!, part.quantity)
      lines.push({ discrepancyId, receiptLineId, ...(lot ? { lotId: lot.id } : {}), quantity: part.quantity, uom: part.uom, ...(base ? { baseQuantity: base } : {}), reason: part.word })
    }
  }
  const wanted = claimReasonFor(bad.map((part) => part.fault))
  const reasons = await tx.reasonCode.findMany({ where: { list: CLAIM_REASON_LIST, active: true }, select: { code: true }, orderBy: { code: 'asc' } })
  const reasonCode = reasons.find((row) => row.code === wanted)?.code ?? reasons.find((row) => row.code === 'OTHER')?.code ?? reasons[0]?.code ?? wanted
  // The claim's letter prints it, so it is in the supplier's language.
  const reasonNote = [...new Set(bad.flatMap((part) => (part.word ? [part.word] : [])))].join(' · ').slice(0, CLAIM_LIMITS.reasonNote) || (language === 'it' ? 'Trovato alla consegna.' : 'Found when the delivery came.')
  const claim = await resolveClaim(tools, { kind: 'CLAIM', partyId: order.partyId, siteId: order.siteId, goodsReceiptId: receiptId, purchaseOrderId: order.id, foundAt: 'RECEIPT', reasonCode, reasonNote, remedy: ask, lines }, 'DISCREPANCIES')
  const made = await createClaimInCommand(tools, claim)
  return { id: made.id, number: made.number, version: (await tx.supplierClaim.findUniqueOrThrow({ where: { id: made.id }, select: { version: true } })).version }
}

/** Who reads the message at the supplier, and its language. */
async function readerOf(tools: CommandTools, partyId: string, body: Pick<CameBody, 'contactId' | 'tell'>): Promise<{ contact: string | null; language: DocumentLanguage }> {
  const party = await tools.tx.party.findUniqueOrThrow({ where: { id: partyId }, select: { language: true, legalName: true } })
  const contact = body.contactId && isUuid(body.contactId) ? await tools.tx.partyContact.findFirst({ where: { id: body.contactId, partyId, status: 'ACTIVE' }, select: { id: true, email: true, language: true } }) : null
  if (body.tell === 'MAIL' && !contact?.email) throw new ValidationError(`Pick a person of ${party.legalName} with an e-mail address, or say that you told them yourself.`, [{ path: 'body/contactId', ...inWords('A person with an e-mail address.', 'Una persona con un indirizzo e-mail.') }], `Scegli una persona di ${party.legalName} con un indirizzo e-mail, oppure di’ che li hai avvisati tu.`)
  return { contact: contact?.id ?? null, language: supplierLanguageOf(contact?.language ?? null, party.language) }
}
