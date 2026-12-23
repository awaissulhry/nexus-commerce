import type { CommandTx } from '../../../core/command'

/**
 * The files of the courier's labels that somebody gave us (never one we bought): the window's own, the customer's for our warehouse, the package's.
 * One such file is the label of all the boxes. `firstWay`: goods that go to our own warehouse first: what the customer gave is for the way after that, so it
 * says nothing about this one.
 */
export async function givenLabelIds(client: CommandTx, shipment: { readonly id: string; readonly packageId: string | null }, firstWay = false): Promise<string[]> {
  const pack = shipment.packageId ? await client.package.findUnique({ where: { id: shipment.packageId }, select: { labelFileId: true } }) : null
  const leg = await client.shipmentWarehouseLeg.findFirst({ where: { shipmentId: shipment.id }, select: { customerLabelFileId: true } })
  const own = await client.storedFile.findFirst({ where: { recordType: 'Shipment', recordId: shipment.id, status: 'AVAILABLE', category: 'CUSTOMER_LABEL' }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { id: true } })
  // The customer's label for our warehouse is a file of the shipment too: it is not the one of this way.
  const later = [leg?.customerLabelFileId, pack?.labelFileId]
  const given = firstWay && leg ? [own?.id].filter((id) => !later.includes(id)) : [own?.id, ...later]
  return [...new Set(given.filter((id): id is string => typeof id === 'string'))]
}
