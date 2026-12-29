import type { Prisma } from '@nexus/factory-db'
import { GATES_OVERRIDE } from '@nexus/factory-domain/compliance/requirements/permissions'
import { ValidationError } from '@nexus/factory-domain/core/errors'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import { scopeWhere } from '@nexus/factory-domain/core/permissions'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { LEG_ARRIVED_ACTION, LEG_FORWARDED_ACTION, LEG_LABEL_ACTION } from '@nexus/factory-domain/sales/order-log/faces'
import type { OrderWarningKind } from '@nexus/factory-domain/sales/warnings/kinds'
import { destinationClassOf } from '@nexus/factory-domain/shipping/customs/rules'
import { noteGoesTo } from '@nexus/factory-domain/shipping/ddt'
import { SHIPPING_MANAGE, SHIPPING_PLAN, SHIPPING_VIEW } from '@nexus/factory-domain/shipping/permissions'
import { collectionProblems, collectorOf, plateOf } from '@nexus/factory-domain/shipping/collection/rules'
import { PART_WORDS, wholeHeld } from '@nexus/factory-domain/shipping/warehouse-leg/parts'
import { legMayOf, legProblems, legStateOf, NO_LABEL_WARNING } from '@nexus/factory-domain/shipping/warehouse-leg/rules'
// owr-s3-4 step 1 (R6 B9): "Left with no carrier chosen" — a warning in the act's audit row, never a stop.
import { leftWarningsAfter, leftWarningsOfSendOn } from '@nexus/factory-domain/shipping/shipments/left-warnings'
import { processFiles } from '../../../platform/files/service'
import { askLabelReads } from '../finish/papers'
import { command, type CommandCaller, type CommandTools, type CommandTx } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { passedWarningsAfter } from '../../../platform/audit/passed-warnings'
import { withGateRecords } from '../../compliance/gates/gate'
import { mayOn, officeContextOf } from '../access'
import { COLLECTION_INCOMPLETE } from '../collection/collection'
import type { PackCallers } from '../cells'
import { countryOf as toCountryOf, leavingFrom, shipToPlace } from '../customs/facts'
import { liveDdtOf } from '../ddt/store'
import { markAwaitedInCommand } from '../documents/evidence'
import { lawHoldsFor } from '../documents/law'
import { askAtTheDoor } from '../leaving/door'
import { orderRefsOfShipments, ordersOfShipment, shipmentsOfOrderWhere } from '../shipments/orders-of'
import { askedAddressesOf, askedPiecesOf, piecesAskedOf } from '../packages/store'
import { officeShipment, shipmentToPlan } from '../shipments/shipments'
import { readShipment, type ShipmentHeader } from '../store'
import { holdPackages } from '../warehouse-parts/package'
import { goneOf, partRefused, partsStand } from '../warehouse-parts/store'
import { printNewLabels } from './print-new-labels'
import { newLabelsOf, newLabelView, printsLabelsAt } from './new-labels'
import { leavingWarningsOf } from './payment'
import { customerAddressOf, sentToOf } from './way'
import { labelFileOf, labelsByCustomer, legOf, legsOf, orderNotFound, refusedLeg, refuseFirst } from './store'
import { twinNamesOf } from '../twin-names'

/**
 * Our warehouse first (owb- order workflow, S3 ss1 step 1.2; settles L4, L5; rules factory-domain shipping/warehouse-leg; design
 * plan § 5n + § 7, prototype ship.js `arrive`, `sendOn`, core.js `label`). Office only:
 *
 *   POST /shipping/shipments/:shipmentId/arrived         shipping.manage: "It arrived at the warehouse" — while SHIPPED, once
 *   POST /shipping/shipments/:shipmentId/forward         shipping.manage: "Send on to the customer" — after it arrived, once; with
 *                                                        the live sale DDT unless it travels without one; a payment due is a
 *                                                        warning (PAYMENT_DUE_AT_SHIP, `overrides`); no label → allowed, logged
 *                                                        whole: once some pieces left on their own (../warehouse-parts) the rest
 *                                                        follows piece by piece
 *   POST /shipping/shipments/:shipmentId/customer-label  shipping.plan or shipping.manage: the customer's label, sent by the office
 *                                                        for the customer (a file the office put on the shipment)
 *   GET  /shipping/warehouse-legs?salesOrderId=          shipping.view: the legs of an order's shipments and what the reader may do
 *   GET  /shipping/our-warehouses                        shipping.view: each warehouse with what is there and what is on its way
 *
 * Each act is ONE command on the Shipment (its version — the shipment's, as every shipping act's — guards it and locks the row),
 * ONE audit row on the Shipment with the leg's columns before and after (actions shipping.warehouseLeg.arrived / .forwarded / .label:
 * the order log's faces know them), one event (ids only). The leg's own version goes up by one with each change (its guard).
 */

const iso = (value: Date): string => toUtcIso(value)

/** The leg facts the rules read, from the shipment and its leg. */
const factsOf = (shipment: Pick<ShipmentHeader, 'status'>, leg: { readonly arrivedAt: Date | null; readonly forwardedAt: Date | null }) => ({ shipmentStatus: shipment.status, arrived: leg.arrivedAt !== null, forwarded: leg.forwardedAt !== null })

const actorIdOf = (tools: Pick<CommandTools, 'context'>): string | null => (tools.context.audience === 'office' ? tools.context.actorId : null)

// ---- the acts -------------------------------------------------------------------------------------------------------------------

/**
 * Inside a command on the shipment (its row locked, the refusals checked): it arrived at our warehouse — the leg, ONE audit row, one
 * event. "It arrived at the warehouse" (below) and the last box received there (../box-receipt) both write through here.
 */
export async function arriveInCommand(tools: CommandTools, current: ShipmentHeader, leg: { readonly id: string; readonly warehouseSiteId: string }): Promise<void> {
  await tools.tx.shipmentWarehouseLeg.update({ where: { id: leg.id }, data: { arrivedAt: tools.now, arrivedById: actorIdOf(tools), version: { increment: 1 } }, select: { id: true } })
  tools.audit({ action: LEG_ARRIVED_ACTION, recordType: 'Shipment', recordId: current.id, companyId: current.companyId, siteId: current.siteId, before: { arrivedAt: null }, after: { arrivedAt: iso(tools.now), warehouseSiteId: leg.warehouseSiteId } })
  tools.emit({ type: 'shipment.arrived_at_warehouse', subject: current.id, companyId: current.companyId, siteId: current.siteId, payload: { shipmentId: current.id, number: current.number, warehouseSiteId: leg.warehouseSiteId, salesOrderIds: await ordersOfShipment(tools.tx, current), partyId: current.partyId } })
}

/** POST /shipping/shipments/:shipmentId/arrived (shipping.manage). */
export async function markArrived(caller: CommandCaller, shipmentId: string, body: { readonly version?: number | undefined }, idempotencyKey?: string) {
  const shipment = await officeShipment(caller, shipmentId, SHIPPING_MANAGE)
  const { result } = await command(caller, { name: LEG_ARRIVED_ACTION, idempotencyKey, input: { shipmentId, ...body }, record: { type: 'Shipment', id: shipment.id, expectedVersion: body.version } }, async (tools) => {
    const current = (await readShipment(tools.tx, shipment.id))!
    const leg = await legOf(tools.tx, current.id)
    if (!leg) refusedLeg('NO_LEG')
    refuseFirst(legProblems('ARRIVED', factsOf(current, leg)))
    await arriveInCommand(tools, current, leg)
    return { shipmentId: current.id, arrivedAt: iso(tools.now), version: tools.record!.version }
  })
  return result
}

export interface ForwardBody {
  readonly version?: number | undefined
  readonly carrier: string | null
  readonly trackingNumber: string | null
  readonly overrides?: readonly OrderWarningKind[] | undefined
  readonly override?: OverrideInput | undefined
  /** This press prints the new labels itself (at the warehouse's printer; without one the page opens them): then none is asked about. */
  readonly printsLabels?: boolean | undefined
  /** The customer fetches it: who takes it. */
  readonly collectedBy?: { readonly name: string; readonly plate?: string | null | undefined } | undefined
}

/** POST /shipping/shipments/:shipmentId/forward (shipping.manage): Send on to the customer, each box with a new label (./new-labels.ts). */
export async function sendOn(callers: PackCallers, shipmentId: string, body: ForwardBody, idempotencyKey?: string) {
  const { caller } = callers
  const shipment = await officeShipment(caller, shipmentId, SHIPPING_MANAGE)
  const carrier = body.carrier?.trim() ? body.carrier.trim() : null
  const trackingNumber = body.trackingNumber?.trim() ? body.trackingNumber.trim() : null
  const { result } = await withGateRecords(caller, idempotencyKey, () => command(caller, { name: LEG_FORWARDED_ACTION, idempotencyKey, input: { shipmentId, ...body }, record: { type: 'Shipment', id: shipment.id, expectedVersion: body.version } }, async (tools) => {
    const current = (await readShipment(tools.tx, shipment.id))!
    const leg = await legOf(tools.tx, current.id)
    if (!leg) refusedLeg('NO_LEG')
    // Once pieces left on their own the rest goes the same way (../warehouse-parts), each with its own note.
    if (leg.forwardedAt === null && (await partsStand(tools.tx, current.id))) partRefused('PARTS_LEFT')
    // Nor while a package waits for some pieces of it: those leave with that package.
    await holdPackages(tools, current.partyId)
    const waits = leg.forwardedAt === null ? wholeHeld(await piecesAskedOf(tools.tx, current.id)) : null
    if (waits) partRefused(waits)
    // The customer fetches the box there: who takes it, as at the factory's own door, with the same words that are allowed.
    const typed = body.collectedBy ? collectionProblems({ collectedByName: body.collectedBy.name || undefined, vehiclePlate: body.collectedBy.plate || undefined }) : []
    if (typed.length > 0) throw new ValidationError(typed[0]!.message, typed.map((problem) => ({ ...problem, path: problem.path.replace('body/', 'body/collectedBy/').replace('collectedByName', 'name').replace('vehiclePlate', 'plate') })))
    const fetched = (await tools.tx.packageLine.count({ where: { warehouseShipmentId: current.id, boxPieces: false, takenOutAt: null, package: { state: 'CONFIRMED', courier: 'COLLECTS' } } })) > 0
    const taker = body.collectedBy ? { name: collectorOf(body.collectedBy.name), plate: body.collectedBy.plate ? plateOf(body.collectedBy.plate) : null } : null
    // The newest live DDT (../ddt/store.ts liveDdtOf): the sale DDT of Send on once issued (a second live one, after the transfer).
    const live = await liveDdtOf(tools.tx, current.id)
    refuseFirst(legProblems('FORWARD', { ...factsOf(current, leg), ddtRequired: current.ddtRequired, liveDdtReason: live?.reason ?? null }))
    // The same question as at the factory's door (../leaving/door.ts), asked again here: a paper may have been taken back since, and the
    // market is the customer's now, not our warehouse's. The label on the box says our warehouse: a new one goes over it, printed by this press.
    const to = await customerAddressOf(tools.tx, current)
    // The sale's note was made for the address of that moment: the paper in the van and the label on the box say the same place. The note of the way to
    // our warehouse says our warehouse, and is not asked (the invoice may travel instead of a sale's note).
    const printed = live?.reason === 'SALE' ? await tools.tx.ddt.findUnique({ where: { id: live.id }, select: { recipient: true, destination: true } }) : null
    if (printed && !noteGoesTo(printed, to)) refusedLeg('NOTE_ELSEWHERE')
    const { warnings: passed } = await askAtTheDoor(tools, current, {
      toOurWarehouse: false,
      law: { holds: await lawHoldsFor(tools.tx, current), mayPass: mayOn(officeContextOf(caller), GATES_OVERRIDE, current) },
      boxLabels: body.printsLabels === true ? 'PRINTS' : 'ASK',
      more: fetched && !taker?.name ? [{ code: COLLECTION_INCOMPLETE, words: PART_WORDS.WHO_TAKES.en, said: PART_WORDS.WHO_TAKES, overridable: true }] : [],
      to,
      override: body.override,
      overrides: body.overrides,
    })
    const withoutLabel = leg.customerLabelFileId === null
    await tools.tx.shipmentWarehouseLeg.update({
      where: { id: leg.id },
      data: { forwardedAt: tools.now, forwardedById: actorIdOf(tools), forwardedWithoutLabel: withoutLabel, collectedByName: taker?.name || null, vehiclePlate: taker?.name ? taker.plate : null, ...(to !== null && typeof to === 'object' ? { sentTo: to as Prisma.InputJsonObject } : {}), version: { increment: 1 } },
      select: { id: true },
    })
    tools.audit({
      action: LEG_FORWARDED_ACTION,
      recordType: 'Shipment',
      recordId: current.id,
      companyId: current.companyId,
      siteId: current.siteId,
      before: { forwardedAt: null, forwardedWithoutLabel: false },
      after: {
        forwardedAt: iso(tools.now),
        forwardedWithoutLabel: withoutLabel,
        customerLabelFileId: leg.customerLabelFileId,
        ddt: live?.number ?? null,
        // Who took it stands on the leg, here only that a name was kept.
        ...(taker?.name ? { collectedByName: true, vehiclePlate: taker.plate !== null } : {}),
        carrier,
        trackingNumber,
        // Sent on without the customer's label: allowed, with this warning in the history (design `sendOn`).
        ...(withoutLabel ? { warning: NO_LABEL_WARNING.en } : {}),
        ...passedWarningsAfter(passed),
        // owr-s3-4 (B9): sent on with no carrier given — allowed, the warning is kept here (never a 409).
        ...leftWarningsAfter(leftWarningsOfSendOn({ carrier })),
      },
    })
    // Out of our warehouse to another state of the EU: the proof that they arrived there is kept from now on.
    await markAwaitedInCommand(tools, current)
    tools.emit({ type: 'shipment.forwarded', subject: current.id, companyId: current.companyId, siteId: current.siteId, payload: { shipmentId: current.id, number: current.number, warehouseSiteId: leg.warehouseSiteId, withoutLabel, salesOrderIds: await ordersOfShipment(tools.tx, current), partyId: current.partyId } })
    return { shipmentId: current.id, forwardedAt: iso(tools.now), forwardedWithoutLabel: withoutLabel, version: tools.record!.version }
  }))
  const newLabels = body.printsLabels === true ? await printNewLabels(callers, shipment, idempotencyKey) : null
  return { ...result, newLabels }
}

/**
 * Inside a command on the shipment (its row locked): the customer's label set on its leg — the file filed as CUSTOMER_LABEL (its
 * category, if not yet), the leg's label columns, ONE audit row, one event. `door` says who names the file (the portal: the
 * customer's own upload only); `byUserId` who gave it (a person of the customer, or of the office). Refusals in `locale`.
 */
export async function labelInCommand(tools: CommandTools, current: ShipmentHeader, input: { readonly fileId: string; readonly door: 'office' | 'portal'; readonly byUserId: string; readonly locale: 'en' | 'it' }): Promise<{ labelSentAt: string; byCustomer: boolean }> {
  const leg = await legOf(tools.tx, current.id)
  if (!leg) refusedLeg('NO_LEG', input.locale)
  const file = await labelFileOf(tools.tx, input.fileId)
  refuseFirst(legProblems('LABEL', { ...factsOf(current, leg), label: file, target: { shipmentId: current.id, partyId: current.partyId, door: input.door } }), input.locale)
  const label = file!
  if (label.category !== 'CUSTOMER_LABEL') await tools.tx.storedFile.update({ where: { id: label.id }, data: { category: 'CUSTOMER_LABEL', version: { increment: 1 }, updatedAt: tools.now }, select: { id: true } })
  await tools.tx.shipmentWarehouseLeg.update({ where: { id: leg.id }, data: { customerLabelFileId: label.id, customerLabelAt: tools.now, customerLabelById: input.byUserId, version: { increment: 1 } }, select: { id: true } })
  const byCustomer = !label.byOffice
  tools.audit({
    action: LEG_LABEL_ACTION,
    recordType: 'Shipment',
    recordId: current.id,
    companyId: current.companyId,
    siteId: current.siteId,
    before: { customerLabelFileId: leg.customerLabelFileId, customerLabelAt: leg.customerLabelAt ? iso(leg.customerLabelAt) : null },
    after: { customerLabelFileId: label.id, customerLabelAt: iso(tools.now), byCustomer, door: input.door, ...(label.category !== 'CUSTOMER_LABEL' ? { filedAs: 'CUSTOMER_LABEL' } : {}) },
  })
  tools.emit({ type: 'shipment.label_received', subject: current.id, companyId: current.companyId, siteId: current.siteId, payload: { shipmentId: current.id, number: current.number, byCustomer, salesOrderIds: await ordersOfShipment(tools.tx, current), partyId: current.partyId } })
  return { labelSentAt: iso(tools.now), byCustomer }
}

/** POST /shipping/shipments/:shipmentId/customer-label (shipping.plan or shipping.manage): the office sends the label for the customer. */
export async function officeLabel(caller: CommandCaller, shipmentId: string, body: { readonly version?: number | undefined; readonly fileId: string }, idempotencyKey?: string) {
  const context = officeContextOf(caller)
  const shipment = await shipmentToPlan(caller, shipmentId)
  await askLabelReads(processFiles(), caller, shipment.id, body.fileId)
  const { result } = await command(caller, { name: LEG_LABEL_ACTION, idempotencyKey, input: { shipmentId, ...body }, record: { type: 'Shipment', id: shipment.id, expectedVersion: body.version } }, async (tools) => {
    const current = (await readShipment(tools.tx, shipment.id))!
    const { labelSentAt } = await labelInCommand(tools, current, { fileId: body.fileId, door: 'office', byUserId: context.actorId, locale: 'en' })
    return { shipmentId: current.id, labelSentAt, version: tools.record!.version }
  })
  return result
}

// ---- the reads ----------------------------------------------------------------------------------------------------------------

/** GET /shipping/warehouse-legs?salesOrderId= (shipping.view): the legs of the order's shipments (not cancelled) and what the reader may do. */
export async function orderLegs(caller: CommandCaller, query: { readonly salesOrderId: string }) {
  const context = officeContextOf(caller)
  const actor = actorOf(context)
  return caller.withClient(async (client) => {
    const order = await client.salesOrder.findUnique({ where: { id: query.salesOrderId }, select: { id: true, companyId: true, partyId: true } })
    if (!order || !mayOn(context, SHIPPING_VIEW, { companyId: order.companyId, partyId: order.partyId })) throw orderNotFound()
    const shipments = await client.shipment.findMany({
      where: {
        AND: [
          scopeWhere(actor, SHIPPING_VIEW, { company: 'companyId', site: 'siteId', party: 'partyId' }) as Prisma.ShipmentWhereInput,
          shipmentsOfOrderWhere(order.id),
          { warehouseLeg: { isNot: null } },
          { status: { not: 'CANCELLED' } },
        ],
      },
      select: { id: true, number: true, status: true, version: true, companyId: true, siteId: true, partyId: true, salesOrderId: true },
      orderBy: { id: 'asc' },
    })
    const legs = await legsOf(client, shipments.map((shipment) => shipment.id))
    const sites = await client.site.findMany({ where: { id: { in: [...new Set([...legs.values()].map((leg) => leg.warehouseSiteId))] } }, select: { id: true, name: true, address: true } })
    const siteOf = new Map(sites.map((site) => [site.id, site]))
    const byCustomer = await labelsByCustomer(client, [...legs.values()].flatMap((leg) => (leg.customerLabelFileId ? [leg.customerLabelFileId] : [])))
    // owr-s3-4 step 1 (R6 B3): a payment step due before shipping still open on an order of the shipment — the row shows the yellow
    // line BEFORE "Send on" is pressed (the same rule Send on itself warns with: ./payment.ts leavingWarningsOf).
    const gone = await goneOf(client, shipments.map((shipment) => shipment.id))
    const wanted = await askedPiecesOf(client, shipments.map((shipment) => shipment.id))
    const asks = new Map<string, OrderWarningKind[]>()
    for (const shipment of shipments) if (legs.has(shipment.id)) asks.set(shipment.id, await leavingWarningsOf(client, { id: shipment.id, salesOrderId: shipment.salesOrderId }, { toOurWarehouse: false }))
    // Only while they are on the road: once the customer has them nobody can put a paper on them.
    const labels = await newLabelsOf(client, shipments.filter((shipment) => shipment.status === 'SHIPPED'))
    // Who fetched a whole box there. The office's alone: the shared read of a leg (./store.ts) leaves it out.
    const takers = new Map((await client.shipmentWarehouseLeg.findMany({ where: { shipmentId: { in: shipments.map((shipment) => shipment.id) }, collectedByName: { not: null } }, select: { shipmentId: true, collectedByName: true, vehiclePlate: true } })).map((leg) => [leg.shipmentId, { name: leg.collectedByName!, plate: leg.vehiclePlate }]))
    const printing = await printsLabelsAt(client, [...legs.values()].map((leg) => leg.warehouseSiteId))
    const sentTo = await sentToOf(client, [...legs.values()].flatMap((leg) => (leg.forwardedAt ? [leg.shipmentId] : [])))
    const orderTo = new Map((sentTo.size === 0 && ![...legs.values()].some((leg) => leg.forwardedAt) ? [] : await client.salesOrder.findMany({ where: { id: { in: [...new Set(shipments.map((shipment) => shipment.salesOrderId))] } }, select: { id: true, shipTo: true } })).map((row) => [row.id, row.shipTo as unknown]))
    const borders = await bordersOf(client, shipments.flatMap((shipment) => { const leg = legs.get(shipment.id); return leg?.arrivedAt && leg.forwardedAt === null ? [{ shipmentId: shipment.id, warehouseSiteId: leg.warehouseSiteId, salesOrderId: shipment.salesOrderId }] : [] }))
    return {
      legs: shipments.flatMap((shipment) => {
        const leg = legs.get(shipment.id)
        if (!leg) return []
        const site = siteOf.get(leg.warehouseSiteId)
        const scope = { companyId: shipment.companyId, siteId: shipment.siteId, partyId: shipment.partyId }
        return [
          {
            shipmentId: shipment.id,
            version: shipment.version,
            warehouse: { siteId: leg.warehouseSiteId, name: site?.name ?? '', city: cityOf(site?.address) },
            state: legStateOf(leg),
            arrivedAt: leg.arrivedAt ? iso(leg.arrivedAt) : null,
            forwardedAt: leg.forwardedAt ? iso(leg.forwardedAt) : null,
            forwardedWithoutLabel: leg.forwardedWithoutLabel,
            // Sent on before the address was kept with the press: the order's.
            goesTo: leg.forwardedAt && (gone.get(shipment.id) ?? 0) === 0 ? addressOf(sentTo.get(shipment.id) ?? orderTo.get(shipment.salesOrderId)) : null,
            takenBy: takers.get(shipment.id) ?? null,
            label: leg.customerLabelFileId && leg.customerLabelAt ? { sentAt: iso(leg.customerLabelAt), byCustomer: byCustomer.get(leg.customerLabelFileId) ?? false, fileId: leg.customerLabelFileId } : null,
            paymentDue: asks.get(shipment.id)?.includes('PAYMENT_DUE_AT_SHIP') ?? false, // owr-s3-4 (B3)
            leavingAsks: asks.get(shipment.id) ?? [],
            gone: gone.get(shipment.id) ?? 0,
            asked: wanted.get(shipment.id) ?? 0,
            border: borders.get(shipment.id) ?? null,
            newLabel: labels.has(shipment.id) ? { ...newLabelView(labels.get(shipment.id)!), prints: printing.has(leg.warehouseSiteId) } : null,
            may: wholeMayGo(legMayOf({ shipmentStatus: shipment.status, arrived: leg.arrivedAt !== null, forwarded: leg.forwardedAt !== null }, { manage: mayOn(context, SHIPPING_MANAGE, scope), plan: mayOn(context, SHIPPING_PLAN, scope) }), (gone.get(shipment.id) ?? 0) + (wanted.get(shipment.id) ?? 0)),
          },
        ]
      }),
    }
  })
}

/** What the goods in our warehouse meet on their way to the customer: a customs border, or another state of the EU (null: neither). */
async function bordersOf(client: CommandTx, here: readonly { readonly shipmentId: string; readonly warehouseSiteId: string; readonly salesOrderId: string }[]) {
  const asked = await askedAddressesOf(client, here.map((leg) => leg.shipmentId))
  const orders = new Map((here.length === 0 ? [] : await client.salesOrder.findMany({ where: { id: { in: [...new Set(here.map((leg) => leg.salesOrderId))] } }, select: { id: true, shipTo: true } })).map((order) => [order.id, order.shipTo]))
  const from = new Map<string, string>()
  for (const siteId of new Set(here.map((leg) => leg.warehouseSiteId))) from.set(siteId, (await leavingFrom(client, siteId)).from)
  return new Map(
    here.map((leg) => {
      const shipTo = asked.get(leg.shipmentId) ?? orders.get(leg.salesOrderId) ?? null
      const [home, to] = [from.get(leg.warehouseSiteId)!, toCountryOf(shipTo)]
      const destination = destinationClassOf(to, home, shipToPlace(shipTo))
      return [leg.shipmentId, to !== null && (destination === 'EXPORT' || destination === 'EU') ? { from: home, to, destination } : null] as const
    }),
  )
}

/** Pieces that left on their own, or that a package waits for, end "Send on" for the whole. */
const wholeMayGo = <M extends { readonly sendOn: boolean }>(may: M, single: number): M => (single > 0 ? { ...may, sendOn: false } : may)

const addressOf = (address: unknown) => {
  const said = address !== null && typeof address === 'object' ? (address as Record<string, unknown>) : {}
  const text = (key: string): string => (typeof said[key] === 'string' ? (said[key] as string).trim() : '')
  return { name: text('name'), line1: text('line1'), line2: text('line2'), postalCode: text('postalCode'), city: text('city'), country: text('country') }
}

const cityOf = (address: unknown): string | null => {
  if (address === null || typeof address !== 'object') return null
  const city = (address as Record<string, unknown>).city
  return typeof city === 'string' && city.trim() !== '' ? city.trim() : null
}
const countryOf = (address: unknown): string => {
  if (address === null || typeof address !== 'object') return ''
  const country = (address as Record<string, unknown>).country
  return typeof country === 'string' ? country.trim() : ''
}

/** How many legs the page reads at most (the oldest first): a warehouse holds goods for days, not thousands of shipments. */
const OPEN_LEGS_LIMIT = 500

/**
 * GET /shipping/our-warehouses (shipping.view): each active warehouse site of the companies the reader reaches, with the shipments
 * there (arrived, not sent on) and on their way (left, not arrived) that the reader may see — customer, orders, pieces, since when,
 * whether the customer's label came.
 */
export async function ourWarehouses(caller: CommandCaller) {
  const context = officeContextOf(caller)
  const actor = actorOf(context)
  return caller.withClient(async (client) => {
    const sites = (await client.site.findMany({ where: { kind: 'WAREHOUSE', status: 'ACTIVE' }, select: { id: true, companyId: true, code: true, name: true, address: true }, orderBy: [{ code: 'asc' }, { id: 'asc' }] })).filter((site) =>
      mayOn(context, SHIPPING_VIEW, { companyId: site.companyId }),
    )
    if (sites.length === 0) return { warehouses: [] }
    const legs = await client.shipmentWarehouseLeg.findMany({
      where: {
        warehouseSiteId: { in: sites.map((site) => site.id) },
        forwardedAt: null,
        shipment: { AND: [scopeWhere(actor, SHIPPING_VIEW, { company: 'companyId', site: 'siteId', party: 'partyId' }) as Prisma.ShipmentWhereInput, { status: 'SHIPPED' }] },
      },
      select: { shipmentId: true, warehouseSiteId: true, arrivedAt: true, customerLabelAt: true, shipment: { select: { id: true, number: true, salesOrderId: true, partyId: true, shippedAt: true } } },
      orderBy: { createdAt: 'asc' },
      take: OPEN_LEGS_LIMIT,
    })
    const shipments = legs.map((leg) => leg.shipment)
    const orders = await orderRefsOfShipments(client, shipments)
    const parties = new Map((await client.party.findMany({ where: { id: { in: [...new Set(shipments.map((shipment) => shipment.partyId))] } }, select: { id: true, code: true, legalName: true, tradeName: true } })).map((party) => [party.id, party]))
    const pieces = new Map(
      (await client.shipmentLine.groupBy({ by: ['shipmentId'], where: { shipmentId: { in: shipments.map((shipment) => shipment.id) } }, _sum: { quantity: true } })).map((row) => [row.shipmentId, row._sum.quantity ?? 0]),
    )
    // What is still there: the pieces that left on their own are not.
    const gone = await goneOf(client, shipments.map((shipment) => shipment.id))
    const wanted = await askedPiecesOf(client, shipments.map((shipment) => shipment.id))
    for (const [shipmentId, count] of gone) pieces.set(shipmentId, (pieces.get(shipmentId) ?? 0) - count)
    const borders = await bordersOf(client, legs.filter((leg) => leg.arrivedAt !== null).map((leg) => ({ shipmentId: leg.shipmentId, warehouseSiteId: leg.warehouseSiteId, salesOrderId: leg.shipment.salesOrderId })))
    const twins = await twinNamesOf(client, shipments.map((shipment) => shipment.partyId))
    const customerOf = (partyId: string) => {
      const party = parties.get(partyId)
      return { partyId, code: party?.code ?? '', name: twins.get(partyId) ?? (party?.tradeName?.trim() || party?.legalName || '') }
    }
    return {
      warehouses: sites.map((site) => {
        const here = legs.filter((leg) => leg.warehouseSiteId === site.id)
        return {
          siteId: site.id,
          companyId: site.companyId,
          code: site.code,
          name: site.name,
          city: cityOf(site.address),
          country: countryOf(site.address),
          atWarehouse: here
            .filter((leg) => leg.arrivedAt !== null)
            .map((leg) => ({
              shipmentId: leg.shipment.id,
              number: leg.shipment.number,
              customer: customerOf(leg.shipment.partyId),
              salesOrders: (orders.get(leg.shipment.id) ?? []).map((order) => ({ id: order.id, number: order.number })),
              pieces: pieces.get(leg.shipment.id) ?? 0,
              gone: gone.get(leg.shipment.id) ?? 0,
              asked: wanted.get(leg.shipment.id) ?? 0,
              arrivedAt: iso(leg.arrivedAt!),
              border: borders.get(leg.shipmentId) ?? null,
              labelSentAt: leg.customerLabelAt ? iso(leg.customerLabelAt) : null,
            })),
          onTheWay: here
            .filter((leg) => leg.arrivedAt === null && leg.shipment.shippedAt !== null)
            .map((leg) => ({
              shipmentId: leg.shipment.id,
              number: leg.shipment.number,
              customer: customerOf(leg.shipment.partyId),
              // owb-ss-lm1a (look match, office.js officeWarehouse): its orders and the label, as a shipment that arrived.
              salesOrders: (orders.get(leg.shipment.id) ?? []).map((order) => ({ id: order.id, number: order.number })),
              pieces: pieces.get(leg.shipment.id) ?? 0,
              shippedAt: iso(leg.shipment.shippedAt!),
              labelSentAt: leg.customerLabelAt ? iso(leg.customerLabelAt) : null,
            })),
        }
      }),
    }
  })
}
