import type { CommandTx } from '../../../core/command'

/**
 * The files of the courier's labels that somebody gave us (never one we bought): the window's own, the customer's for our warehouse, the package's.
 * One such file is the label of all the boxes.
 */
export async function givenLabelIds(client: CommandTx, shipment: { readonly id: string; readonly packageId: string | null }): Promise<string[]> {
  const pack = shipment.packageId ? await client.package.findUnique({ where: { id: shipment.packageId }, select: { labelFileId: true } }) : null
  const leg = await client.shipmentWarehouseLeg.findFirst({ where: { shipmentId: shipment.id }, select: { customerLabelFileId: true } })
  const own = await client.storedFile.findFirst({ where: { recordType: 'Shipment', recordId: shipment.id, status: 'AVAILABLE', category: 'CUSTOMER_LABEL' }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { id: true } })
  return [...new Set([own?.id, leg?.customerLabelFileId, pack?.labelFileId].filter((id): id is string => typeof id === 'string'))]
}
