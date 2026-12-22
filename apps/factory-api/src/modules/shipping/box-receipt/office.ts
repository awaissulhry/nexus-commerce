import { SHIPPING_MANAGE, SHIPPING_VIEW } from '@nexus/factory-domain/shipping/permissions'
import { command, type CommandCaller, type CommandTools } from '../../../core/command'
import { ifNothingChanged } from '../../../core/nothing-changed'
import { mayOn, officeContextOf } from '../access'
import { officeShipment } from '../shipments/shipments'
import { readShipment, SHIPMENT_HEADER, type ShipmentHeader } from '../store'
import { again } from './again'
import { receiveInCommand, undoInCommand, type BoxPerson } from './receive'
import { boxCodeOf, noBox, officeBoxesOf, type BoxReader, type OfficeBoxesView } from './store'

/** The office's side of the boxes: reading with shipping.view, the acts with shipping.manage, over the shipments its grants reach. */

const readerOf = (caller: CommandCaller): Extract<BoxReader, { door: 'office' }> => {
  const context = officeContextOf(caller)
  return { door: 'office', personId: context.actorId, mayReceive: (shipment) => mayOn(context, SHIPPING_MANAGE, shipment) }
}

async function viewOf(caller: CommandCaller, shipment: ShipmentHeader): Promise<OfficeBoxesView> {
  const reader = readerOf(caller)
  return caller.withClient(async (client) => officeBoxesOf(client, (await readShipment(client, shipment.id)) ?? shipment, reader))
}

/**
 * GET /shipping/boxes/by-code: the box a label's code names. A company numbers its own shipments, so two companies of the group may
 * share a number: the company asked for, else the one the person works in, else the newest; the others are named (`alsoIn`). Another
 * tenant's is never read (row-level security).
 */
export async function officeBoxByCode(caller: CommandCaller, query: { readonly code: string; readonly companyId?: string | undefined }) {
  const context = officeContextOf(caller)
  const { numbers, seq } = boxCodeOf(query.code)
  const found = await caller.withClient(async (client) => {
    const candidates = await client.shipment.findMany({ where: { number: { in: numbers }, parcels: { some: { seq } } }, select: SHIPMENT_HEADER, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }] })
    const visible = candidates.filter((shipment) => mayOn(context, SHIPPING_VIEW, shipment))
    const companies = visible.length > 0 ? await client.company.findMany({ where: { id: { in: [...new Set(visible.map((shipment) => shipment.companyId))] } }, select: { id: true, code: true, legalName: true } }) : []
    return { visible, companies: new Map(companies.map((row) => [row.id, { id: row.id, code: row.code, name: row.legalName }])) }
  })
  const shipment = query.companyId ? found.visible.find((entry) => entry.companyId === query.companyId) : (found.visible.find((entry) => entry.companyId === context.companyId) ?? found.visible[0])
  const company = shipment ? found.companies.get(shipment.companyId) : undefined
  if (!shipment || !company) throw noBox()
  return { number: shipment.number, seq, company, alsoIn: [...found.companies.values()].filter((entry) => entry.id !== company.id), boxes: await viewOf(caller, shipment) }
}

/** GET /shipping/shipments/:shipmentId/boxes. */
export const officeBoxes = async (caller: CommandCaller, shipmentId: string): Promise<OfficeBoxesView> => viewOf(caller, await officeShipment(caller, shipmentId, SHIPPING_VIEW))

async function act(caller: CommandCaller, shipmentId: string, name: `${string}.${string}`, input: Record<string, string | null>, idempotencyKey: string | undefined, work: (tools: CommandTools, current: ShipmentHeader, person: BoxPerson) => Promise<unknown>): Promise<OfficeBoxesView> {
  const shipment = await officeShipment(caller, shipmentId, SHIPPING_MANAGE)
  const person: BoxPerson = { door: 'office', userId: officeContextOf(caller).actorId, locale: 'en' }
  await again(() =>
    command(caller, { name, idempotencyKey, input: { shipmentId, ...input }, record: { type: 'Shipment', id: shipment.id } }, async (tools) => {
      await work(tools, (await readShipment(tools.tx, shipment.id))!, person)
      return { shipmentId: shipment.id }
    }),
  ).catch(ifNothingChanged(() => null))
  return viewOf(caller, shipment)
}

/** POST …/boxes/:parcelId/received, and …/boxes/received for every box still to come (`parcelId` null). */
export const officeReceive = (caller: CommandCaller, shipmentId: string, parcelId: string | null, idempotencyKey?: string): Promise<OfficeBoxesView> =>
  act(caller, shipmentId, 'shipping.boxReceived', { parcelId }, idempotencyKey, (tools, current, person) => receiveInCommand(tools, current, parcelId, person))

/** POST …/boxes/:parcelId/received/undo. */
export const officeUndo = (caller: CommandCaller, shipmentId: string, parcelId: string, idempotencyKey?: string): Promise<OfficeBoxesView> =>
  act(caller, shipmentId, 'shipping.boxReceivedUndone', { parcelId }, idempotencyKey, (tools, current, person) => undoInCommand(tools, current, parcelId, person))
