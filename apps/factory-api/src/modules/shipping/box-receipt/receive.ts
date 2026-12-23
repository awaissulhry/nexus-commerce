import { DomainError } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import {
  ALL_BOXES_RECEIVED_CODE,
  BOX_RECEIVED_CODE,
  BOX_RECEIVED_UNDONE_CODE,
  BOX_REFUSAL_WORDS,
  boxRefusalPath,
  deliveredByBoxes,
  moveOfAllReceived,
  ownLastPress,
  receiptsOf,
  receiveRefusal,
  statusBeforeReceipt,
  undoRefusal,
  type BoxFacts,
  type BoxRefusalCode,
} from '@nexus/factory-domain/shipping/box-receipt/rules'
import type { TrackingStatus } from '@nexus/factory-domain/shipping/labels/tracking'
import { hasCarrierLabel } from '@nexus/factory-domain/shipping/own-transport/rules'
import { deliveryUndoCheck, deliveryUndoStops } from '@nexus/factory-domain/shipping/undo'
import type { CommandTools } from '../../../core/command'
import { NothingChanged } from '../../../core/nothing-changed'
import { passChecks } from '../../../platform/overrides/overrides'
import { factsOf, recordWholeStatus } from '../own-transport/own-transport'
import type { ShipmentHeader } from '../store'
import { deliveryBackInCommand, deliveryUndoFactsOf } from '../undo/undo'
import { arriveInCommand } from '../warehouse-leg/legs'
import { legOf } from '../warehouse-leg/store'
import { noBox, receiptEventsOf } from './store'

/**
 * The acts on a shipment's boxes, inside ONE command on the Shipment (its version goes up, so its row is locked: two people at once
 * queue, and the second reads what the first wrote). Both doors (./office.ts, ./portal.ts) write through here.
 *
 *   received       a MANUAL DELIVERED tracking event of the parcel, by the person (factory-domain shipping/box-receipt), an audit row
 *                  per box; `parcelId` null: every box still to come. A box received already keeps its first person and time.
 *   the last box   in the same transaction: the shipment arrives at our warehouse (../warehouse-leg arriveInCommand) or is DELIVERED
 *                  (../own-transport recordWholeStatus) — the very writes of "It arrived at the warehouse" and of a status typed by
 *                  hand, so the order, the notices and the payment days follow as today
 *   by a scan      a box marks itself when its code is scanned, except the one that would end the delivery: that one waits for a press. Asked
 *                  here, behind the shipment's row: of two people who scan the last two boxes at one moment, one is marked and one waits
 *   undo           an "undone" event of the parcel; its status is the carrier's last word. Once the boxes delivered the shipment, the
 *                  delivery is undone first (POST …/undo-delivered, ../undo), which opens the last box again — but the person whose own
 *                  press made the delivery takes box and delivery back together, for a minute (ownLastPress): what follows a delivery
 *                  waits that long (deliveryFollowWaitMs)
 *
 * Nothing to change (a double press): NothingChanged — nothing is written, the caller answers the boxes as they are.
 */

export interface BoxPerson {
  readonly door: BoxFacts['door']
  readonly userId: string
  readonly locale: 'en' | 'it'
}

function refuse(code: BoxRefusalCode | null, locale: 'en' | 'it'): void {
  if (code === null) return
  const message = BOX_REFUSAL_WORDS[code][locale]
  throw new DomainError('conflict', message, [{ path: boxRefusalPath(code), message }])
}

async function boxFactsOf(tools: CommandTools, current: ShipmentHeader, person: BoxPerson) {
  const parcels = await tools.tx.parcel.findMany({ where: { shipmentId: current.id }, select: { id: true, seq: true }, orderBy: { seq: 'asc' } })
  const leg = await legOf(tools.tx, current.id)
  const events = (await receiptEventsOf(tools.tx, [current.id])).get(current.id) ?? []
  const facts: BoxFacts = { status: current.status, leg, door: person.door }
  return { parcels, leg, events, facts, receipts: receiptsOf(events, leg?.forwardedAt ?? null) }
}

/** The company's words on the shipment's tracking (its own language, as every line the system writes). */
async function companyLocale(tools: CommandTools, companyId: string): Promise<'en' | 'it'> {
  return (await tools.tx.company.findUnique({ where: { id: companyId }, select: { locale: true } }))?.locale === 'en' ? 'en' : 'it'
}

async function boxEvent(tools: CommandTools, current: ShipmentHeader, person: BoxPerson, box: { readonly id: string; readonly seq: number }, said: { readonly code: string; readonly status: TrackingStatus; readonly words: string; readonly action: string }): Promise<void> {
  const id = newId()
  await tools.tx.trackingEvent.create({
    data: {
      id,
      siteId: current.siteId,
      partyId: current.partyId,
      shipmentId: current.id,
      parcelId: box.id,
      status: said.status,
      carrierStatusCode: said.code,
      description: said.words,
      location: null,
      occurredAt: tools.now,
      recordedAt: tools.now,
      source: 'MANUAL',
      externalEventId: null,
      createdById: person.userId,
    },
    select: { id: true },
  })
  tools.audit({ action: said.action, recordType: 'Shipment', recordId: current.id, companyId: current.companyId, siteId: current.siteId, after: { parcelId: box.id, box: box.seq, at: toUtcIso(tools.now), door: person.door, trackingEventId: id } })
}

const recorded = (tools: CommandTools, current: ShipmentHeader, events: number, status: TrackingStatus): void =>
  tools.emit({ type: 'shipment.tracking_recorded', subject: current.id, companyId: current.companyId, siteId: current.siteId, payload: { shipmentId: current.id, number: current.number, events, status, source: 'MANUAL', partyId: current.partyId } })

export async function receiveInCommand(tools: CommandTools, current: ShipmentHeader, parcelId: string | null, person: BoxPerson, options: { readonly byScan?: boolean } = {}): Promise<{ readonly received: number; readonly moved: 'ARRIVE' | 'DELIVER' | null }> {
  const { parcels, leg, facts, receipts } = await boxFactsOf(tools, current, person)
  const asked = parcelId === null ? parcels : parcels.filter((parcel) => parcel.id === parcelId)
  if (asked.length === 0) throw noBox()
  refuse(receiveRefusal(facts), person.locale)
  const open = asked.filter((parcel) => !receipts.has(parcel.id))
  const move = moveOfAllReceived({ status: current.status, transportBy: current.transportBy, leg, boxes: parcels.length, received: receipts.size + open.length })
  if (open.length === 0 && move === null) throw new NothingChanged()
  // The box that ends the delivery is never marked by itself: a link to its page is not a hand on the box, and the days to pay start.
  if (options.byScan && move !== null) throw new NothingChanged()

  const locale = await companyLocale(tools, current.companyId)
  for (const box of open) {
    await boxEvent(tools, current, person, box, { code: BOX_RECEIVED_CODE, status: 'DELIVERED', words: locale === 'it' ? `Collo ${box.seq} ricevuto` : `Box ${box.seq} received`, action: 'shipping.boxReceived' })
  }
  if (open.length > 0) recorded(tools, current, open.length, 'DELIVERED')

  if (move === 'ARRIVE') await arriveInCommand(tools, current, leg!)
  if (move === 'DELIVER') {
    const count = parcels.length
    const words = locale === 'it' ? (count === 1 ? 'Collo ricevuto.' : `Tutti i ${count} colli ricevuti.`) : count === 1 ? 'The box was received.' : `All ${count} boxes received.`
    // Over a carrier's labels the delivery needs its reason (B-OS-015): the boxes are the reason.
    const overrode = hasCarrierLabel(await factsOf(tools.tx, current))
    await recordWholeStatus(tools, current, { status: 'DELIVERED', description: words, location: null, occurredAt: tools.now, byId: person.userId, overrode, reason: overrode ? words : null, code: ALL_BOXES_RECEIVED_CODE })
  }
  return { received: open.length, moved: move }
}

export async function undoInCommand(tools: CommandTools, current: ShipmentHeader, parcelId: string, person: BoxPerson): Promise<{ readonly undone: true }> {
  const { parcels, events, facts, receipts } = await boxFactsOf(tools, current, person)
  const box = parcels.find((parcel) => parcel.id === parcelId)
  if (!box) throw noBox()
  const ownPress = ownLastPress(events, current.deliveredAt, person.userId, tools.now)
  refuse(undoRefusal({ ...facts, byBoxes: deliveredByBoxes(events, current.deliveredAt), ownPress }), person.locale)
  if (!receipts.has(box.id)) throw new NothingChanged()
  const locale = await companyLocale(tools, current.companyId)
  const status = statusBeforeReceipt(events, box.id)
  if (current.status === 'DELIVERED' && ownPress) {
    if (deliveryUndoStops(await deliveryUndoFactsOf(tools.tx, current)).length > 0) refuse('DELIVERED', person.locale)
    const reason = locale === 'it' ? `Il collo ${box.seq} era segnato ricevuto per errore.` : `Box ${box.seq} was marked received by mistake.`
    // A delivery goes back only with its reason, for the history and for the database: here it is always this one, in the person's name.
    const back = deliveryUndoCheck(current.number, current.status)
    await passChecks(tools, [back], { reason, codes: [back.code] })
    await deliveryBackInCommand(tools, current, { reason, reopened: new Set(), told: false })
  }
  await boxEvent(tools, current, person, box, { code: BOX_RECEIVED_UNDONE_CODE, status, words: locale === 'it' ? `Collo ${box.seq}: ricezione annullata` : `Box ${box.seq}: received undone`, action: 'shipping.boxReceivedUndone' })
  recorded(tools, current, 1, status)
  return { undone: true }
}
