import { cartonMarks, DEFAULT_MARK_ROWS, type CartonMarks, type MarkAddress } from '@nexus/factory-domain/shipping/cartons/marks'
import { markValuesOf, type MarkTemplate, type ShippingMarkField } from '@nexus/factory-domain/shipping/packaging/rules'
import { command, type CommandCaller, type CommandTx } from '../../../core/command'
import { processEmail } from '../../../platform/email-out/service'
import { markLogoArt, marksPdf } from '../../../platform/print/layouts/shipping-marks'
import { markLogoBytes } from '../cartons/logos'
import { readBench } from '../cartons/store'
import { shipmentMarkTemplate } from '../cartons/template'
import { orderRefsOfShipment } from '../shipments/orders-of'
import { readShipment } from '../store'
import { addressMark } from '../warehouse-leg/way'
import { partNumber, type PartRow } from './store'

/**
 * The box label of pieces that leave our warehouse on their own: the customer's label as on every box of theirs (../cartons/template), with the
 * address of THESE pieces and only what is in the box. It is the first page of their papers. A label the customer gave, or a courier's, says the
 * address already: then none of ours is made. No code on it: the page behind a box's code knows whole boxes only.
 */
export const PART_LABEL_ACTION = 'shipping.partLabel'

/** Of several packages nobody says which piece is in which: then their labels say no goods. */
const GOODS: readonly ShippingMarkField[] = ['QUANTITY', 'STYLE', 'CUSTOMER_STYLE', 'COLOUR', 'SIZES', 'BATCH', 'ORIGIN', 'GROSS_WEIGHT', 'NET_WEIGHT', 'DIMENSIONS']

/** Whether another label says where they go: the courier's, or the one of the customer whose package they are. */
export async function hasOtherLabel(db: CommandTx, part: Pick<PartRow, 'id' | 'labelFileId'>): Promise<boolean> {
  return part.labelFileId !== null || (await db.packageLine.count({ where: { warehousePartId: part.id, package: { courier: 'OWN_LABEL', labelFileId: { not: null } } } })) > 0
}

async function marksOfPart(db: CommandTx, part: PartRow): Promise<CartonMarks[]> {
  const shipment = (await readShipment(db, part.shipmentId))!
  const bench = await readBench(db, part.shipmentId)
  const goes = await db.shipmentWarehousePartLine.findMany({ where: { partId: part.id }, select: { shipmentLineId: true, quantity: true }, orderBy: { id: 'asc' } })
  const contents = goes.flatMap(({ shipmentLineId, quantity }) => {
    const line = bench.lines.find((entry) => entry.id === shipmentLineId)
    if (!line) return []
    const { workOrder, colourway } = line.workOrderSize
    return [{ styleCode: workOrder.style.code, styleName: workOrder.style.name, colourwayCode: colourway.code, colourwayName: colourway.name, size: line.size, quantity, batchNumber: workOrder.batchNumber, originCountry: workOrder.style.originCountry, range: workOrder.style.sizes }]
  })
  const lineIds = bench.lines.filter((line) => goes.some((entry) => entry.shipmentLineId === line.id)).map((line) => line.salesOrderLineId)
  const own = new Set((await db.salesOrderLine.findMany({ where: { id: { in: lineIds } }, select: { orderId: true } })).map((line) => line.orderId))
  const orders = (await orderRefsOfShipment(db, shipment)).filter((order) => own.has(order.id))
  const order = await db.salesOrder.findUnique({ where: { id: shipment.salesOrderId }, select: { language: true } })
  const settings = await db.shippingSettings.findUnique({ where: { id: shipment.siteId }, select: { senderAddress: true } })
  const header = await db.shipment.findUnique({ where: { id: shipment.id }, select: { markValues: true } })
  const template: MarkTemplate = (await shipmentMarkTemplate(db, shipment)) ?? { rows: DEFAULT_MARK_ROWS, logos: [], showCode: false, language: order?.language ?? 'it' }
  const several = part.packages > 1
  return Array.from({ length: part.packages }, (_, index) =>
    cartonMarks(
      { ...template, showCode: false, rows: several ? template.rows.filter((row) => row.kind === 'OWN' || !GOODS.includes(row.field)) : template.rows },
      {
        sender: (settings?.senderAddress as MarkAddress | null | undefined) ?? null,
        shipTo: (part.shipTo ?? {}) as MarkAddress,
        customerOrder: [...new Set(orders.flatMap((entry) => (entry.customerRef ? [entry.customerRef] : [])))].join(', ') || null,
        orderNumber: orders.map((entry) => entry.number).join(', '),
        shipmentNumber: partNumber(part),
        cartonNumber: index + 1,
        cartonCount: part.packages,
        contents: several ? [] : contents,
        grossWeightKg: several ? null : (part.grossWeightKg?.toFixed(4) ?? null),
        netWeightKg: null,
        dimensionsCm: null,
        values: markValuesOf(header?.markValues),
        webOrigin: processEmail().webOrigin,
      },
    ),
  )
}

/** Its pages, one for each package. */
export async function partLabelPdf(caller: CommandCaller, part: PartRow): Promise<Buffer> {
  const marks = await caller.withClient((client) => marksOfPart(client, part))
  const art = markLogoArt(await markLogoBytes(caller, part.companyId, [...new Set(marks.flatMap((entry) => entry.logos.map((logo) => logo.fileId)))], part.partyId))
  return marksPdf(marks, 1, await art)
}

/** The history keeps that the label is on paper: a package without one stands in red (./read.ts). */
export async function keepPartLabel(caller: CommandCaller, part: PartRow): Promise<void> {
  await command(caller, { name: PART_LABEL_ACTION, input: { partId: part.id } }, async (tools) => {
    tools.audit({ action: PART_LABEL_ACTION, recordType: 'Shipment', recordId: part.shipmentId, companyId: part.companyId, siteId: part.siteId, after: { partId: part.id, labels: part.packages, to: addressMark(part.shipTo) } })
    return {}
  })
}

/** Of these sendings, those whose label was printed. */
export async function labelledParts(db: CommandTx, shipmentId: string): Promise<ReadonlySet<string>> {
  const rows = await db.auditLog.findMany({ where: { recordType: 'Shipment', recordId: shipmentId, action: PART_LABEL_ACTION }, select: { after: true } })
  return new Set(rows.flatMap((row) => ((row.after as { partId?: string } | null)?.partId ? [(row.after as { partId: string }).partId] : [])))
}
