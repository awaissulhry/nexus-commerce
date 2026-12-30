import { InvalidStateError } from '@nexus/factory-domain/core/errors'
import { CREDIT_ASKED_AGAIN_ACTION } from '@nexus/factory-domain/sales/order-log/payments'
import { SHIPPING_MANAGE } from '@nexus/factory-domain/shipping/permissions'
import { command, type CommandCaller } from '../../../core/command'
import { withGateRecords } from '../../compliance/gates/gate'
import { askCreditAgainInCommand } from '../../sales/credit/check'
import { creditHoldGoesInCommand, creditOf, goodsMayGoInCommand } from '../shipments/leave'
import { officeShipment } from '../shipments/shipments'
import { readShipment } from '../store'

/**
 * "Ask again" (shipping.manage, as "It left"): somebody said no to goods over the credit limit, and whoever sends them asks once more, with a word.
 * "It left" never does that by itself. The goods stay as they are, so the version of the shipment does too. Packed goods that stay whatever the
 * answer is are refused in words first. A shipment that is only planned is held for the credit too and can not even be packed: its yes is asked
 * here, the first time without a word.
 */
export async function askCredit(caller: CommandCaller, shipmentId: string, body: { readonly note?: string | null | undefined }, idempotencyKey?: string) {
  const note = body.note ?? null
  const { id } = await officeShipment(caller, shipmentId, SHIPPING_MANAGE)
  const { result } = await withGateRecords(caller, idempotencyKey, () => command(caller, { name: 'shipping.askCredit', idempotencyKey, input: { shipmentId, note } }, async (tools) => {
    // Two presses at once ask once.
    await tools.tx.$queryRaw`SELECT 1 FROM "Shipment" WHERE id = ${id}::uuid FOR UPDATE`
    const shipment = (await readShipment(tools.tx, id))!
    if (shipment.status !== 'PACKED' && shipment.status !== 'DRAFT') throw new InvalidStateError(`Shipment ${shipment.number} is ${shipment.status.toLowerCase()}: only goods that have not left wait for a yes.`, `La spedizione ${shipment.number} non aspetta un sì: lo aspetta solo la merce che non è ancora partita.`)
    if (shipment.status === 'PACKED') await goodsMayGoInCommand(tools, shipment)
    const answer = await askCreditAgainInCommand(tools, creditOf(shipment), note)
    if (answer === 'FREE') await creditHoldGoesInCommand(tools, shipment)
    tools.audit({ action: CREDIT_ASKED_AGAIN_ACTION, recordType: 'Shipment', recordId: shipment.id, companyId: shipment.companyId, siteId: shipment.siteId, after: { answer }, ...(note ? { reason: note } : {}) })
    return { answer }
  }))
  return result
}
