import { isUuid } from '@nexus/factory-domain/core/ids'
import { businessDate } from '@nexus/factory-domain/core/time'
import { carrierNameFor } from '@nexus/factory-domain/shipping/labels/labels'
import { SHIPPING_DDT_ISSUE, SHIPPING_MANAGE, SHIPPING_PACK, SHIPPING_VIEW } from '@nexus/factory-domain/shipping/permissions'
import { serialNeeds, serialPlan, type FinishTransport } from '@nexus/factory-domain/shipping/finish/rules'
import { netReleased } from '@nexus/factory-domain/shipping/shipments'
import { ForbiddenError } from '@nexus/factory-domain/core/errors'
import { command, type CommandCaller, type CommandTx } from '../../../core/command'
import { ifNothingChanged, NothingChanged } from '../../../core/nothing-changed'
import { serverClock } from '../../../core/time'
import { printsByItself } from '../../../platform/print/rules'
import { billedWithoutDdt } from '../../invoicing/from-shipment/without-ddt'
import { asTenantSystem } from '../../production/bundles/codes'
import { linePicturesFor } from '../../sales/portal-orders/line-pictures'
import { assertMay, mayOn, officeContextOf } from '../access'
import { holdInForce } from '../cartons/store'
import { cellCounts } from '../cells'
import { expectedDdtNumber, liveDdtOf } from '../ddt/store'
import { whoPacks } from '../packages/packer'
import { ruleOf } from '../packages/rule'
import { readPapers } from '../papers-needed/read'
import { draftInCommand, planNewShipment, type CreateShipmentInput } from '../shipments/shipments'
import { orderRefsOfShipment } from '../shipments/orders-of'
import { packLineOf, readContents, readShipment, type ShipmentHeader } from '../store'
import { leavingWarningsOf, UNPAID_AT_LEAVING } from '../warehouse-leg/payment'
import { freeSerialsOf, pieceLabel } from './boxes'
import type { WindowView } from './contract'
import { courierLabelFilesOf } from './papers'
import { twinNamesOf } from '../twin-names'

/**
 * What the window "Pack…" shows (./contract.ts windowView): everything the app knows, so the person types the weight and presses once.
 *
 *   look      a shipment that is there (shipping.pack, office)
 *   lookNew   goods nobody planned yet: the shipment is made inside a command that is then taken back whole, so the window shows exactly
 *             what the press will make — the same checks, the same words — and nothing of it stays, no number either
 */

const text = (value: unknown, key: string): string => {
  const found = value !== null && typeof value === 'object' ? (value as Record<string, unknown>)[key] : undefined
  return typeof found === 'string' ? found : ''
}

const KIND_OF: Readonly<Record<string, FinishTransport>> = { CARRIER: 'COURIER', SENDER: 'OUR_DRIVER', RECIPIENT: 'THEY_COLLECT' }
/** So many couriers of before are offered beside the usual one. */
const USED_BEFORE = 5

type Facts = Omit<WindowView, 'packer' | 'labelFiles' | 'pieces'> & { readonly pieces: (Omit<WindowView['pieces'][number], 'picture'> & { readonly lineId: string; readonly styleId: string; readonly colourwayId: string })[] }

async function readFacts(db: CommandTx, caller: CommandCaller, shipment: ShipmentHeader, isNew: boolean): Promise<Facts> {
  const context = officeContextOf(caller)
  const { lines, parcels } = await readContents(db, shipment.id)
  const party = await db.party.findUnique({ where: { id: shipment.partyId }, select: { legalName: true, tradeName: true } })
  const orders = await orderRefsOfShipment(db, shipment)
  const lineIds = [...new Set(lines.map((line) => line.salesOrderLineId))]
  const orderOfLine = new Map((lineIds.length === 0 ? [] : await db.salesOrderLine.findMany({ where: { id: { in: lineIds } }, select: { id: true, orderId: true } })).map((row) => [row.id, orders.find((order) => order.id === row.orderId)?.number ?? '']))
  const counts = await cellCounts(db, lines.map((line) => line.workOrderSizeId))
  const cells = [...new Set(lines.map((line) => line.workOrderSizeId))]
  const open = lines.filter((line) => line.workOrderSize.workOrder.style.garmentTracking === 'SERIAL' && line.serials.length < line.quantity)
  const needs = serialPlan(serialNeeds(open.map(packLineOf), new Map(open.map((line) => [line.workOrderSizeId, pieceLabel(line)])), await freeSerialsOf(db, open.map((line) => line.workOrderSizeId))), []).open
  const extra = await db.shipment.findUnique({ where: { id: shipment.id }, select: { manualTrackingNumber: true } })
  const settings = await db.shippingSettings.findUnique({ where: { id: shipment.siteId }, select: { defaultCarrierCode: true, labelPrinterId: true, documentPrinterId: true } })
  const chosen = [settings?.labelPrinterId, settings?.documentPrinterId].flatMap((id) => (id ? [id] : []))
  const byItself = new Set((chosen.length === 0 ? [] : await db.printer.findMany({ where: { id: { in: chosen } }, select: { id: true, mode: true } })).filter(printsByItself).map((printer) => printer.id))
  const leg = await db.shipmentWarehouseLeg.findFirst({ where: { shipmentId: shipment.id }, select: { warehouse: { select: { name: true } } } })
  const warehouses = isNew ? await db.site.findMany({ where: { companyId: shipment.companyId, kind: 'WAREHOUSE', status: 'ACTIVE', id: { not: shipment.siteId } }, select: { id: true, name: true }, orderBy: { name: 'asc' } }) : []
  const live = await liveDdtOf(db, shipment.id)
  const mayNote = mayOn(context, SHIPPING_DDT_ISSUE, shipment)
  const due = shipment.status === 'DRAFT' || shipment.status === 'PACKED' ? await leavingWarningsOf(db, shipment, { toOurWarehouse: leg !== null }) : []
  const unpaid = !due.includes('PAYMENT_DUE_AT_SHIP') ? [] : await db.salesOrderMilestone.findMany({ where: { orderId: { in: orders.map((order) => order.id) }, ...UNPAID_AT_LEAVING }, select: { orderId: true } })
  const hold = await holdInForce(db, shipment.id)

  // The usual courier first, then what this customer's packages allow, then who carried before.
  const before = await db.shipment.findMany({ where: { siteId: shipment.siteId, transportBy: 'CARRIER', carrierName: { not: null } }, orderBy: { id: 'desc' }, take: 100, select: { carrierCode: true, carrierName: true, companyId: true, siteId: true, partyId: true } })
  const allowed = (await ruleOf(db, shipment.companyId, shipment.partyId)).couriers ?? []
  const usual = settings?.defaultCarrierCode ? { code: settings.defaultCarrierCode, name: carrierNameFor('CARRIER', settings.defaultCarrierCode) ?? settings.defaultCarrierCode } : null
  const couriers: { code: string | null; name: string }[] = []
  const add = (courier: { code: string | null; name: string } | null) => {
    if (courier && courier.name.trim() !== '' && !couriers.some((known) => known.name.toLowerCase() === courier.name.toLowerCase())) couriers.push(courier)
  }
  if (shipment.transportBy === 'CARRIER' && shipment.carrierName) add({ code: shipment.carrierCode, name: shipment.carrierName })
  add(usual)
  for (const name of allowed) add({ code: null, name })
  const known = couriers.length
  // A courier typed for a customer this person may not see stays with that customer.
  for (const row of before) if (couriers.length < known + USED_BEFORE && mayOn(context, SHIPPING_VIEW, row)) add({ code: row.carrierCode, name: row.carrierName! })

  return {
    shipment: isNew ? null : { id: shipment.id, number: shipment.number, status: shipment.status, version: shipment.version, packageId: shipment.packageId },
    customer: { id: shipment.partyId, name: (await twinNamesOf(db, [shipment.partyId])).get(shipment.partyId) ?? (party?.tradeName?.trim() || party?.legalName || '') },
    orders: orders.map((order) => ({ id: order.id, number: order.number })),
    to: {
      name: text(shipment.shipTo, 'name'),
      lines: [text(shipment.shipTo, 'line1'), text(shipment.shipTo, 'line2')].filter((line) => line !== '').join(', '),
      postcode: text(shipment.shipTo, 'postalCode'),
      city: text(shipment.shipTo, 'city'),
      country: text(shipment.shipTo, 'country'),
    },
    warehouse: leg?.warehouse.name ?? null,
    warehouses: warehouses.map((site) => ({ siteId: site.id, name: site.name })),
    pieces: cells.map((cellId) => {
      const own = lines.filter((line) => line.workOrderSizeId === cellId)
      const first = own[0]!
      const quantity = own.reduce((sum, line) => sum + line.quantity, 0)
      const count = counts.get(cellId)
      // Of what quality released, what the other shipments took is not this one's.
      const released = count ? Math.max(0, Math.min(quantity, netReleased(count) - (count.onShipments - quantity))) : 0
      return {
        cellId,
        lineId: first.salesOrderLineId,
        styleId: first.workOrderSize.workOrder.style.id,
        colourwayId: first.workOrderSize.colourway.id,
        name: first.workOrderSize.workOrder.style.name,
        colour: first.workOrderSize.colourway.name,
        size: first.size,
        order: orderOfLine.get(first.salesOrderLineId) ?? '',
        quantity,
        released,
      }
    }),
    boxes: parcels.map((parcel) => {
      const contents = new Map<string, number>()
      for (const line of lines.filter((entry) => entry.parcelId === parcel.id)) contents.set(line.workOrderSizeId, (contents.get(line.workOrderSizeId) ?? 0) + line.quantity)
      return { parcelId: parcel.id, seq: parcel.seq, grossWeightKg: parcel.grossWeightKg?.toFixed(4) ?? null, contents: [...contents].map(([cellId, quantity]) => ({ cellId, quantity })) }
    }),
    numbers: needs.map((need) => ({ cellId: need.cellId, label: need.label, missing: need.missing, free: [...need.free] })),
    transport: { kind: KIND_OF[shipment.transportBy] ?? 'COURIER', courierCode: shipment.carrierCode, courierName: shipment.carrierName, trackingNumber: extra?.manualTrackingNumber ?? null },
    couriers,
    note: {
      state: live ? 'THERE' : !shipment.ddtRequired ? 'NOT_NEEDED' : mayNote ? 'MADE' : 'OFFICE',
      number: live?.number ?? (shipment.ddtRequired && mayNote ? await expectedDdtNumber(db, shipment.companyId, businessDate(serverClock.now())) : null),
    },
    invoiceTravels: !shipment.ddtRequired && (await billedWithoutDdt(db, shipment.id)),
    leavingAsks: due,
    notPaid: [...new Set(unpaid.map((row) => orders.find((order) => order.id === row.orderId)?.number ?? ''))].filter((number) => number !== ''),
    papers: await readPapers(db, context, shipment),
    hold: hold?.reason ?? null,
    printers: { labels: byItself.has(settings?.labelPrinterId ?? ''), papers: byItself.has(settings?.documentPrinterId ?? '') },
    may: { transport: mayOn(context, SHIPPING_MANAGE, shipment), leave: mayOn(context, SHIPPING_MANAGE, shipment), note: mayNote },
  }
}

/** The small pictures of the pieces, as every office list of this customer's lines shows them. */
async function withPictures(caller: CommandCaller, facts: Facts): Promise<WindowView['pieces']> {
  const system = asTenantSystem(caller, officeContextOf(caller))
  const pictures = await linePicturesFor((work) => caller.withClient(work), system, facts.customer.id, facts.pieces.map((piece) => ({ id: piece.lineId, styleId: piece.styleId, colourwayId: piece.colourwayId })))
  return facts.pieces.map(({ lineId, styleId: _style, colourwayId: _colourway, ...piece }) => ({ ...piece, picture: pictures.get(lineId)?.small ?? null }))
}

/** GET /shipping/packing/:shipmentId/finish */
export async function look(caller: CommandCaller, shipmentId: string): Promise<WindowView> {
  const context = officeContextOf(caller)
  const shipment = isUuid(shipmentId) ? await caller.withClient((client) => readShipment(client, shipmentId)) : null
  assertMay(context, SHIPPING_PACK, SHIPPING_PACK, shipment)
  const facts = await caller.withClient((client) => readFacts(client, caller, shipment!, false))
  const { packer } = await whoPacks(caller, shipmentId)
  const labelFiles = await courierLabelFilesOf(caller, shipment!)
  return { ...facts, pieces: await withPictures(caller, facts), packer, labelFiles: labelFiles.map((file) => ({ id: file.id, name: file.originalName })) }
}

/** POST /shipping/finish/look */
export async function lookNew(caller: CommandCaller, body: { readonly create: CreateShipmentInput }): Promise<WindowView> {
  const context = officeContextOf(caller)
  const plan = await planNewShipment(caller, body.create)
  if (!mayOn(context, SHIPPING_PACK, { companyId: plan.draft.order.companyId, siteId: plan.draft.siteId, partyId: plan.draft.order.partyId })) throw new ForbiddenError()
  const facts = await command<Facts>(caller, { name: 'shipping.lookAtNew', input: body }, async (tools) => {
    const { id } = await draftInCommand(tools, plan.draft, plan.byCell, plan.cells, body.create.override)
    throw new NothingChanged(await readFacts(tools.tx, caller, (await readShipment(tools.tx, id))!, true))
  })
    .then((outcome) => outcome.result)
    .catch(ifNothingChanged<Facts, Facts>((kept) => kept))
  return { ...facts, pieces: await withPictures(caller, facts), packer: null, labelFiles: [] }
}
