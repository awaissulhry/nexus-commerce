import { said, inWords, DomainError, saidOf } from '@nexus/factory-domain/core/errors'
import { ownTransportRefusalPath, trackingRefusal } from '@nexus/factory-domain/shipping/own-transport/rules'
import { courierNumberOf } from '@nexus/factory-domain/shipping/packing/phone'
import { command } from '../../../core/command'
import type { PackCallers } from '../cells'
import { changed, factsOf, trackingChanged } from '../own-transport/own-transport'
import { readShipment } from '../store'
import { phoneBox, phoneShipment } from './read'

/**
 * The number on the courier's sticker, scanned with the phone while the box is on the table: the same number the office types on the
 * shipment (../own-transport), so the customer can follow the box once it left. By courier only, and only while no bought label tracks it.
 * It runs as the tenant's system behind the check of the site (the floor's database role does not write it) and names the worker and the
 * phone in the history. A second sticker replaces the first; the history keeps both.
 */
export async function scanCourierNumber(callers: PackCallers, shipmentId: string, scanned: string, key: string) {
  const { context, system, shipment } = await phoneShipment(callers.caller, shipmentId)
  const read = courierNumberOf(scanned, { shipmentNumber: shipment.number })
  if (!read.ok) {
    const message = read.code === 'OWN_LABEL' ? said("That is our own label. Scan the number on the courier's sticker.", 'Questa è la nostra etichetta. Scansiona il numero sull’adesivo del corriere.') : said("That is no courier's number.", 'Questo non è il numero di un corriere.')
    throw new DomainError('conflict', message, [{ path: `refusal/${read.code}`, message }])
  }
  await command(system, { name: 'shipping.scanCourierNumber', idempotencyKey: `floor:${context.deviceId}:${key}`.slice(0, 128), input: { shipmentId, number: read.number }, record: { type: 'Shipment', id: shipment.id } }, async (tools) => {
    const current = (await readShipment(tools.tx, shipment.id))!
    const facts = await factsOf(tools.tx, current)
    // Once the goods left the number is the office's: the customer may have read it.
    const refusal = trackingRefusal(facts)
    if (refusal) throw new DomainError('conflict', refusal.message, [{ path: ownTransportRefusalPath(refusal.code), ...saidOf(refusal) }])
    if (current.status !== 'DRAFT' && current.status !== 'PACKED') throw new DomainError('conflict', 'This box left already: the office changes its number.', [{ path: 'refusal/LEFT', ...inWords('This box left already: the office changes its number.', 'Questo collo è già partito: il suo numero lo cambia l’ufficio.') }])
    const after = { manualTrackingNumber: read.number, scannedByWorkerId: context.actorId, deviceId: context.deviceId }
    if (facts.manualTrackingNumber !== read.number) await tools.tx.shipment.update({ where: { id: current.id }, data: { manualTrackingNumber: read.number }, select: { id: true } })
    tools.audit({ action: 'shipping.scanCourierNumber', recordType: 'Shipment', recordId: current.id, companyId: current.companyId, siteId: current.siteId, before: { manualTrackingNumber: facts.manualTrackingNumber }, after })
    if (facts.manualTrackingNumber === read.number) return { changed: false }
    changed(tools, current)
    await trackingChanged(tools, current, true, facts.manualTrackingUrl !== null)
    return { changed: true }
  })
  return phoneBox(callers, shipmentId)
}
