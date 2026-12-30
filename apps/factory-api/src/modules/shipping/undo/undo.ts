import type { PeriodLockOverride } from '@nexus/factory-domain/accounting/contracts'
import { saidInOne, ConflictError, DomainError, ForbiddenError } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import { businessDate } from '@nexus/factory-domain/core/time'
import { reversalOf } from '@nexus/factory-domain/inventory/ledger/moves'
import { SHIPPING_DELIVERY_UNDO, SHIPPING_SHIP_UNDO } from '@nexus/factory-domain/shipping/overrides/permissions'
import { BOX_RECEIVED_UNDONE_CODE, reopenedByDeliveryUndo, withoutUndoneReceipts } from '@nexus/factory-domain/shipping/box-receipt/rules'
import { collectedProblems } from '@nexus/factory-domain/shipping/shipments/void'
import { deliveryUndoCheck, deliveryUndoStops, shipUndoCheck, shipUndoStops, undoLineOf, type ShipUndoStopCode } from '@nexus/factory-domain/shipping/undo'
import { cleanBody } from '@nexus/factory-domain/threads/rules'
import { command, type CommandCaller, type CommandTools, type CommandTx } from '../../../core/command'
import { serverClock } from '../../../core/time'
import { mayOn, officeContextOf } from '../access'
import { passChecks } from '../../../platform/overrides/overrides'
import { ensureThread, writeMessage } from '../../../platform/threads/threads'
import { postMoves } from '../../inventory/ledger/post-moves'
import { lockInvoicing } from '../../invoicing/from-shipment/locks'
import { billedWithoutDdt } from '../../invoicing/from-shipment/without-ddt'
import { tenantOf } from '../cells'
import { zoneOf } from '../ddt/store'
import { latestStatuses, readTracking, statusMap } from '../labels/store'
import { ordersOfShipment } from '../shipments/orders-of'
import { officeShipment } from '../shipments/shipments'
import { readShipment, type ShipmentHeader } from '../store'
import { resolveOpenInCommand } from '../exceptions/raise'
import { wasToldItLeft } from '../notices/taken-back'
import { legOf } from '../warehouse-leg/store'

/**
 * owr-ov-dundo — the office's undos of a shipment's moves (design/finish-audit-2026-12-03 BLOCKS D44, D47; the Owner 2026-12-04:
 * "in manufacturing, everything should be able to be overridden"; the lead's answers of 2026-12-04). Each is ONE command on the
 * Shipment (its version), on the override kit: the hard stops in words (409), then the warning the person passes with the
 * reason (409 override/<CODE> without it), audited (`after.overridden`), with an office line on each order's thread. A customer who was
 * told that it left is told that it did not (../notices/taken-back, and the portal's notices).
 *
 *   POST …/undo-shipped     shipping.ship.undo (SHIP_UNDO): SHIPPED back to PACKED, the same day or later — made in Nexus, no invoice
 *                           (draft or issued) from its DDT or of the goods that travel with it, no parcel the carrier scanned, not on a day's sheet a person closed with
 *                           the driver, not arrived at our warehouse, not out through customs. Its SHIPMENT stock moves are reversed (the ledger's reversal: the same standard cost, the
 *                           cost of sales with it; a SOFT-locked month with `periodLockOverride`, a HARD-locked one refuses),
 *                           its serials back to RELEASED (still packed), the freight the site's rule applied cleared (a charge
 *                           typed by the office stays), the intra-EU evidence no longer awaited, an open day's sheet let go.
 *                           The DDT stays live: the goods are PACKED with it and leave again with it.
 *   POST …/undo-delivered   shipping.delivery.undo (DELIVERY_UNDO): DELIVERED or RETURNED back to SHIPPED, never once a carrier
 *                           return was received, nor without the DDT a SHIPPED one needs (the database refuses it at commit); the proof of delivery cleared (its image stays on the shipment); a MANUAL
 *                           tracking line per parcel ("undone", now), so a carrier event older than the undo never delivers it
 *                           again and a newer one does.
 */

export interface UndoBody {
  readonly version?: number | undefined
  readonly override?: OverrideInput | undefined
  readonly periodLockOverride?: PeriodLockOverride | undefined
  /** Of a delivery the customer fetched: the leaving too, in the same command. */
  readonly here?: boolean | undefined
}

const SHIP_UNDO_KEY = 'shipping.shipUndo'

/** One office line (INTERNAL_NOTE, by the system) on each order's thread, in the company's language. */
async function noteOnOrders(tools: CommandTools, shipment: Pick<ShipmentHeader, 'id' | 'salesOrderId' | 'companyId'>, text: (locale: 'it' | 'en') => string): Promise<void> {
  const company = await tools.tx.company.findUnique({ where: { id: shipment.companyId }, select: { locale: true } })
  const locale = company?.locale === 'en' ? 'en' : 'it'
  for (const orderId of [...new Set(await ordersOfShipment(tools.tx, shipment))].sort()) {
    const { thread } = await ensureThread(tools, { type: 'SalesOrder', id: orderId }, null)
    await writeMessage(tools, thread, { direction: 'INTERNAL_NOTE', channel: 'APP', author: { kind: 'SYSTEM', id: null, name: null }, bodyText: cleanBody(text(locale)) })
  }
}

/** What "Undo shipped" reads of the shipment, in the command. */
const shipUndoFacts = (tools: CommandTools, shipment: ShipmentHeader) => shipUndoFactsOf(tools.tx, tenantOf(tools.context), shipment, tools.now)

/** What "Undo shipped" reads of the shipment: the act's own facts, and (owr-b-69) the door's before the press (undoRead). */
async function shipUndoFactsOf(tx: CommandTx, tenantId: string, shipment: ShipmentHeader, now: Date) {
  const row = await tx.shipment.findUniqueOrThrow({
    where: { id: shipment.id },
    select: { origin: true, manifestId: true, freightBasis: true, freightCharge: true, transportEvidence: true, manifest: { select: { closedAt: true, closedById: true } } },
  })
  const [invoiced] = await tx.$queryRaw<{ invoiced: boolean }[]>`SELECT "factory_shipment_invoiced"(${tenantId}::uuid, ${shipment.id}::uuid) AS invoiced`
  const parcels = await tx.parcel.findMany({ where: { shipmentId: shipment.id }, select: { id: true, seq: true }, orderBy: { seq: 'asc' } })
  const latest = statusMap(latestStatuses(withoutUndoneReceipts(await readTracking(tx, shipment.id)))) // a box taken back is not scanned
  const scanned = parcels.filter((parcel) => collectedProblems({ seq: parcel.seq, latest: latest.get(parcel.id) ?? null }).length > 0).map((parcel) => parcel.seq)
  const leg = await legOf(tx, shipment.id)
  const warehouse = leg?.arrivedAt ? await tx.site.findUnique({ where: { id: leg.warehouseSiteId }, select: { name: true } }) : null
  const exited = await tx.customsDeclaration.count({ where: { shipmentId: shipment.id, status: 'EXITED' } })
  const zone = await zoneOf(tx, shipment.siteId)
  const leftOn = shipment.shippedAt ? businessDate(shipment.shippedAt, zone) : null
  return {
    row,
    /** The day it left, when that is not today. */
    earlier: leftOn !== null && leftOn !== businessDate(now, zone) ? leftOn : null,
    facts: {
      number: shipment.number,
      status: shipment.status,
      origin: row.origin,
      invoiced: invoiced?.invoiced === true,
      travelsWithInvoice: row.origin !== 'ELSEWHERE' && (await billedWithoutDdt(tx, shipment.id)),
      scanned,
      // The app closes the sheets nobody closed, at night: that is no hand-over to a driver.
      handedOver: row.manifest?.closedAt != null && row.manifest.closedById !== null,
      arrivedAt: leg?.arrivedAt ? (warehouse?.name ?? 'our warehouse') : null,
      exited: exited > 0,
    },
  }
}

/** An export declaration that customs have and that nobody proved the exit of yet. */
async function filedOf(db: CommandTx, shipmentId: string): Promise<{ filed?: string }> {
  const filed = await db.customsDeclaration.findFirst({ where: { shipmentId, status: 'FILED' }, select: { mrn: true } })
  return filed?.mrn ? { filed: filed.mrn } : {}
}

/** One door's answer: offered (the right and a status it undoes) and, when offered, the first stop in words (null: it may go). */
export interface UndoDoor {
  readonly offered: boolean
  readonly held: string | null
  /** The same stop as a code, for a page that says it in the person's language (of the leaving only). */
  readonly stop?: ShipUndoStopCode | null
  /** Of the leaving: the day it left, when that is not today; and whether the customer was told that it left (they are told the truth). */
  readonly leftOn?: string | null
  readonly told?: boolean
  /** The number of its export declaration, when customs have it already: the agent is told to cancel it. */
  readonly filed?: string
  /** Of the arrival of goods the customer fetched: what stops them from being here again (null: nothing). They left and arrived with one press. */
  readonly here?: { readonly stop: ShipUndoStopCode | null } | null
}

/**
 * owr-b-69 (BLOCKS D44, D47; the lead 12-04): what the office's undo doors may do NOW — the act's own facts and stops (shipUndoStops,
 * deliveryUndoStops), so the door and the act never disagree. Read with shipping.view; a door is offered only to who holds its right.
 */
export async function undoRead(caller: CommandCaller, shipmentId: string): Promise<{ shipped: UndoDoor; delivered: UndoDoor }> {
  const context = officeContextOf(caller)
  const shipment = await officeShipment(caller, shipmentId)
  const place = { companyId: shipment.companyId, siteId: shipment.siteId, partyId: shipment.partyId }
  const mayShip = shipment.status === 'SHIPPED' && mayOn(context, SHIPPING_SHIP_UNDO, place)
  const mayDeliver = (shipment.status === 'DELIVERED' || shipment.status === 'RETURNED') && mayOn(context, SHIPPING_DELIVERY_UNDO, place)
  return caller.withClient(async (client) => {
    let shipped: UndoDoor = { offered: false, held: null }
    if (mayShip) {
      const { facts, earlier } = await shipUndoFactsOf(client, tenantOf(context), shipment, serverClock.now())
      const [stop] = shipUndoStops(facts)
      shipped = { offered: true, held: stop?.words ?? null, ...(stop ? { stop: stop.code } : {}), leftOn: earlier, told: await wasToldItLeft(client, shipment), ...(await filedOf(client, shipment.id)) }
    }
    let delivered: UndoDoor = { offered: false, held: null }
    if (mayDeliver) {
      const fetched = shipment.status === 'DELIVERED' && shipment.transportBy === 'RECIPIENT' && mayOn(context, SHIPPING_SHIP_UNDO, place)
      const [stop] = fetched ? shipUndoStops({ ...(await shipUndoFactsOf(client, tenantOf(context), shipment, serverClock.now())).facts, status: 'SHIPPED' }) : []
      delivered = { offered: true, held: deliveryUndoStops(await deliveryUndoFactsOf(client, shipment))[0] ?? null, ...(fetched ? { here: { stop: stop?.code ?? null } } : {}) }
    }
    return { shipped, delivered }
  })
}

/** What "Undo delivered" reads of the shipment: the act's own facts, and the door's. An ELSEWHERE one left with its paper DDT's number. */
export async function deliveryUndoFactsOf(tx: CommandTx, shipment: ShipmentHeader) {
  const row = await tx.shipment.findUniqueOrThrow({ where: { id: shipment.id }, select: { carrierReturnReceivedAt: true, origin: true, ddtRequired: true, externalDdtNumber: true } })
  const hasDdt = row.origin === 'ELSEWHERE' ? row.externalDdtNumber !== null : (await tx.ddt.count({ where: { shipmentId: shipment.id, cancellations: { none: {} } } })) > 0
  return { number: shipment.number, status: shipment.status, returnReceived: row.carrierReturnReceivedAt !== null, ddtMissing: row.ddtRequired && !hasDdt }
}

async function undoShippedInCommand(tools: CommandTools, shipmentId: string, body: UndoBody) {
  const current = (await readShipment(tools.tx, shipmentId))!
  // Goods without a note are billed by their order: no invoice of it is made or issued while this is decided.
  if (!current.ddtRequired) await lockInvoicing(tools.tx, tools.context, 'shipment', await ordersOfShipment(tools.tx, current))
  const { row, facts, earlier } = await shipUndoFacts(tools, current)
  const stops = shipUndoStops(facts)
  if (stops.length > 0) throw new DomainError('conflict', stops.map((stop) => stop.words).join(' '), stops.map((stop) => ({ path: `refusal/${stop.code}`, message: stop.words })))
  await passChecks(tools, [shipUndoCheck(current.number, earlier)], body.override)
  const reason = body.override!.reason.trim()

  // The stock: each SHIPMENT move of this leaving reversed (the same cost; its cost of sales with it).
  const moves = await tools.tx.stockMove.findMany({
    where: { reason: 'SHIPMENT', reversalOfId: null, shipmentLine: { shipmentId: current.id }, reversals: { none: {} } },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  })
  const round = await tools.tx.stockMove.count({ where: { reason: 'SHIPMENT', reversalOfId: { not: null }, shipmentLine: { shipmentId: current.id } } })
  const note = `Shipment ${current.number} taken back to packed (undo shipped): ${reason}`
  const reversed = moves.length > 0
    ? await postMoves(
        tools,
        moves.map((move) => ({ ...reversalOf({ ...move, quantity: move.quantity.toString(), baseQuantity: move.baseQuantity.toString() }, note), uom: move.uom, shipmentLineId: move.shipmentLineId })),
        { key: `${SHIP_UNDO_KEY}:${current.id}:${round}`, issuePath: () => 'shipment', periodLockOverride: body.periodLockOverride, shipmentUndo: true },
      )
    : []

  // Its serials back to RELEASED, still packed (while the shipment is still SHIPPED: the database checks it so).
  const serials = await tools.tx.garmentSerial.findMany({ where: { shipmentLine: { shipmentId: current.id }, status: 'SHIPPED' }, select: { id: true, serial: true }, orderBy: { serial: 'asc' } })
  for (const serial of serials) {
    await tools.tx.garmentSerial.update({ where: { id: serial.id }, data: { status: 'RELEASED', version: { increment: 1 } }, select: { id: true } })
    tools.audit({ action: 'shipping.unshipSerial', recordType: 'GarmentSerial', recordId: serial.id, companyId: current.companyId, siteId: current.siteId, before: { status: 'SHIPPED' }, after: { status: 'RELEASED', shipmentId: current.id } })
  }

  // Problems with its way ("no news of the carrier"): it is not on its way.
  await resolveOpenInCommand(tools, current.id)

  // The freight the site's rule applied, the evidence awaited and the day's sheet (open, or closed by the app itself): as before the goods left.
  const ruleFreight = row.freightCharge !== null && row.freightBasis !== 'MANUAL'
  const letGo = row.manifestId !== null
  await tools.tx.shipment.update({
    where: { id: current.id },
    data: {
      status: 'PACKED',
      shippedAt: null,
      ...(ruleFreight ? { freightCharge: null, freightBasis: null } : {}),
      ...(row.transportEvidence === 'AWAITED' ? { transportEvidence: 'NOT_NEEDED' } : {}),
      ...(letGo ? { manifestId: null } : {}),
    },
    select: { id: true },
  })
  // Goods the customer fetched: who took them, the plate and the note they signed were of this pick-up. The next one has its own.
  const pickUp = current.transportBy === 'RECIPIENT'
  if (pickUp) await tools.tx.shipment.update({ where: { id: current.id }, data: { collectedByName: null, vehiclePlate: null, collectionSignatureFileId: null }, select: { id: true } })
  tools.audit({
    action: 'shipping.shipUndone',
    recordType: 'Shipment',
    recordId: current.id,
    companyId: current.companyId,
    siteId: current.siteId,
    before: { status: 'SHIPPED', shippedAt: current.shippedAt?.toISOString() ?? null },
    after: {
      status: 'PACKED',
      ...(earlier ? { leftOn: earlier } : {}),
      stockMoveIds: reversed.map((move) => move.id),
      serials: serials.map((serial) => serial.serial),
      freightCleared: ruleFreight,
      evidenceCleared: row.transportEvidence === 'AWAITED',
      manifestLetGo: letGo ? row.manifestId : null,
      ...(pickUp ? { pickUpCleared: true } : {}),
    },
    reason,
  })
  tools.emit({ type: 'shipment.status_changed', subject: current.id, companyId: current.companyId, siteId: current.siteId, payload: { shipmentId: current.id, number: current.number, from: 'SHIPPED', to: 'PACKED', partyId: current.partyId } })
  tools.emit({ type: 'shipment.packing_changed', subject: current.id, companyId: current.companyId, siteId: current.siteId, payload: { shipmentId: current.id, number: current.number, status: 'PACKED', change: 'status', partyId: current.partyId } })
  await noteOnOrders(tools, current, (locale) => undoLineOf({ shipment: current.number, what: 'SHIPPED', reason }, locale))
  return { id: current.id, number: current.number, stockMoves: reversed.length, serials: serials.length }
}

/** shipping.ship.undo: "Undo shipped…" (see the file's comment). */
export async function undoShipped(caller: CommandCaller, shipmentId: string, body: UndoBody, idempotencyKey?: string) {
  const shipment = await officeShipment(caller, shipmentId, SHIPPING_SHIP_UNDO)
  const { result } = await command(
    caller,
    { name: 'shipping.undoShipped', idempotencyKey, input: { shipmentId, ...body }, record: { type: 'Shipment', id: shipment.id, expectedVersion: body.version } },
    (tools) => undoShippedInCommand(tools, shipment.id, body),
  )
  const after = (await caller.withClient((client) => readShipment(client, result.id)))!
  return { shipment: { id: after.id, number: after.number, status: after.status, version: after.version }, words: `Shipment ${result.number} is packed again: ${result.stockMoves} stock move(s) reversed, ${result.serials} serial(s) back to released; the DDT stays live.` }
}

/**
 * Goods the customer fetched left and arrived with one press, so one command brings both back: here again, or nothing changed. Needs both rights,
 * and `override` names both codes. Any other delivery keeps its two steps: the goods are on their way again.
 */
async function undoFetched(caller: CommandCaller, shipment: ShipmentHeader, body: UndoBody, idempotencyKey?: string) {
  if (!mayOn(officeContextOf(caller), SHIPPING_SHIP_UNDO, shipment)) throw new ForbiddenError()
  if (shipment.status !== 'DELIVERED' || shipment.transportBy !== 'RECIPIENT') throw new ConflictError(`Shipment ${shipment.number} was not fetched by the customer: undo its delivery first, then its leaving.`, `Il cliente non ha ritirato la spedizione ${shipment.number}: annulla prima la consegna, poi la partenza.`)
  await command(caller, { name: 'shipping.undoFetched', idempotencyKey, input: { shipmentId: shipment.id, ...body }, record: { type: 'Shipment', id: shipment.id, expectedVersion: body.version } }, async (tools) => {
    await undoDeliveredInCommand(tools, shipment.id, body)
    return undoShippedInCommand(tools, shipment.id, body)
  })
  const after = (await caller.withClient((client) => readShipment(client, shipment.id)))!
  return { shipment: { id: after.id, number: after.number, status: after.status, version: after.version }, words: `Shipment ${after.number} is here again: its delivery and its leaving are undone.` }
}

async function undoDeliveredInCommand(tools: CommandTools, shipmentId: string, body: UndoBody) {
  const current = (await readShipment(tools.tx, shipmentId))!
  const stops = deliveryUndoStops(await deliveryUndoFactsOf(tools.tx, current))
  if (stops.length > 0) throw new ConflictError(saidInOne(stops))
  await passChecks(tools, [deliveryUndoCheck(current.number, current.status)], body.override)
  const reason = body.override!.reason.trim()
  const what = current.status as 'DELIVERED' | 'RETURNED'
  // Box labels with a QR: when the boxes made this delivery, those the last press received open again with it. The boxes received
  // before stay received.
  const reopened = what === 'DELIVERED' ? new Set(reopenedByDeliveryUndo(await readTracking(tools.tx, current.id), (await legOf(tools.tx, current.id))?.forwardedAt ?? null, current.deliveredAt)) : new Set<string>()
  await deliveryBackInCommand(tools, current, { reason, reopened, told: true })
  return { id: current.id, number: current.number, what }
}

/**
 * A delivery or a return taken back, inside the command that checked it may be (deliveryUndoStops): the shipment is on its way again, its
 * proof of delivery cleared, a line on its tracking. `reopened`: boxes that open again with it. `told`: a line on its orders' threads too —
 * not for the Undo of the last box right after its own press (../box-receipt/receive.ts): the order had not heard of that delivery yet.
 */
export async function deliveryBackInCommand(tools: CommandTools, current: ShipmentHeader, input: { readonly reason: string; readonly reopened: ReadonlySet<string>; readonly told: boolean }): Promise<void> {
  const { reason, reopened, told } = input
  const what = current.status as 'DELIVERED' | 'RETURNED'
  const row = await tools.tx.shipment.findUniqueOrThrow({ where: { id: current.id }, select: { podSignedBy: true, podAt: true, podFileId: true } })
  await tools.tx.shipment.update({
    where: { id: current.id },
    data: { status: 'SHIPPED', deliveredAt: null, returnedAt: null, podSignedBy: null, podAt: null, podFileId: null },
    select: { id: true },
  })
  // A MANUAL line per labelled parcel (and one for the shipment), now: the newest of each parcel, so an older carrier event
  // never moves it again; a newer one does (labels/tracking.ts reads the latest per parcel).
  // A box that opens again with the delivery: its receipt's own "undone" line, beside the labelled parcel's.
  const parcels = await tools.tx.parcel.findMany({ where: { shipmentId: current.id, OR: [{ trackingNumber: { not: null } }, { id: { in: [...reopened] } }] }, select: { id: true, trackingNumber: true }, orderBy: { seq: 'asc' } })
  const lines = [
    { parcelId: null, code: null },
    ...parcels.filter((parcel) => parcel.trackingNumber !== null).map((parcel) => ({ parcelId: parcel.id, code: null })),
    ...parcels.filter((parcel) => reopened.has(parcel.id)).map((parcel) => ({ parcelId: parcel.id, code: BOX_RECEIVED_UNDONE_CODE })),
  ]
  const description = `${what === 'DELIVERED' ? 'Delivery' : 'Return'} undone: ${reason}`.slice(0, 500)
  for (const { parcelId, code } of lines) {
    await tools.tx.trackingEvent.create({
      data: { id: newId(), siteId: current.siteId, partyId: current.partyId, shipmentId: current.id, parcelId, status: 'IN_TRANSIT', carrierStatusCode: code, description, location: null, occurredAt: tools.now, recordedAt: tools.now, source: 'MANUAL', externalEventId: null, createdById: null },
      select: { id: true },
    })
  }
  tools.audit({
    action: 'shipping.deliveryUndone',
    recordType: 'Shipment',
    recordId: current.id,
    companyId: current.companyId,
    siteId: current.siteId,
    before: {
      status: what,
      deliveredAt: current.deliveredAt?.toISOString() ?? null,
      returnedAt: current.returnedAt?.toISOString() ?? null,
      pod: { signedBy: row.podSignedBy !== null, at: row.podAt?.toISOString() ?? null, fileId: row.podFileId },
    },
    after: { status: 'SHIPPED', ...(reopened.size > 0 ? { boxesOpenAgain: reopened.size } : {}) },
    reason,
  })
  tools.emit({ type: 'shipment.status_changed', subject: current.id, companyId: current.companyId, siteId: current.siteId, payload: { shipmentId: current.id, number: current.number, from: what, to: 'SHIPPED', partyId: current.partyId } })
  if (told) await noteOnOrders(tools, current, (locale) => undoLineOf({ shipment: current.number, what, reason }, locale))
}

/** shipping.delivery.undo: "Undo delivered / returned…" (see the file's comment). */
export async function undoDelivered(caller: CommandCaller, shipmentId: string, body: UndoBody, idempotencyKey?: string) {
  const shipment = await officeShipment(caller, shipmentId, SHIPPING_DELIVERY_UNDO)
  if (body.here) return undoFetched(caller, shipment, body, idempotencyKey)
  const { result } = await command(
    caller,
    { name: 'shipping.undoDelivered', idempotencyKey, input: { shipmentId, ...body }, record: { type: 'Shipment', id: shipment.id, expectedVersion: body.version } },
    (tools) => undoDeliveredInCommand(tools, shipment.id, body),
  )
  const after = (await caller.withClient((client) => readShipment(client, result.id)))!
  return { shipment: { id: after.id, number: after.number, status: after.status, version: after.version }, words: `Shipment ${result.number} is shipped again: its ${result.what === 'DELIVERED' ? 'delivery' : 'return'} is undone.` }
}
