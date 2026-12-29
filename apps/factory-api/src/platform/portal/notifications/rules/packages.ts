import { can } from '@nexus/factory-domain/core/permissions'
import type { EventEnvelope } from '@nexus/factory-domain/events/envelope'
import { leavingStands } from '@nexus/factory-domain/portal/notifications/undo-wait'
import type { PartnerMessageKey } from '@nexus/factory-domain/portal/notifications/messages'
import { PORTAL_HOME_VIEW } from '@nexus/factory-domain/portal/tasks/permissions'
import { PORTAL_SALES_ORDERS_VIEW } from '@nexus/factory-domain/sales/portal-orders/permissions'
import { leavingDay } from '@nexus/factory-domain/shipping-packages/rules'
import { packageName } from '@nexus/factory-domain/shipping-packages/words'
import type { CommandTx } from '../../../../core/command'
import { boxesOfPackages, dayOf, lineFacts, readPackage, type PackageRow } from '../../../../modules/shipping/packages/store'
import type { PartnerDraft, PartnerRule } from './types'
import { companyDay } from '../../../../core/zones'

/**
 * What the customer is told of its packages, by its own number ("Package 7"), never ours:
 *
 *   package.moved (the factory's act)   the factory said yes · changed it, it needs your yes · changed it (nothing to answer) · said no, why
 *                                       · looks at it again (only when the yes was told) · its change is gone, it goes as agreed last
 *                                       · less goes: one of its shipments was cancelled
 *   package.reminded                    a change that waits for two days
 *   shipment.status_changed SHIPPED     it is on its way — INSTEAD of the shipment's own notice (records.ts leaves a package's shipment out)
 *   shipment.status_changed PACKED      it did not leave after all: only when it was told that it left
 *   shipment.forwarded                  the same for goods sent on from our warehouse
 *   shipment.status_changed DELIVERED   it arrived, once every box of it did; not when the customer marked its last box itself
 *
 * The notices of an act wait for the Undo (undo-wait.ts) and read the package again here: an act that something came after is not told, the
 * newer one is. Never a price, an address, a number of ours or a person.
 */

/** Steps that decide what a package is now. One of them after the event's step: the event is old news. */
const DECIDES = ['ASKED', 'CHANGED', 'YES', 'NO', 'TAKEN_BACK', 'UNDONE'] as const

const reads = (draft: { readonly companyId: string; readonly partyId: string }): PartnerDraft['forReader'] => (reader) => can(reader.actor, PORTAL_HOME_VIEW, draft) && can(reader.actor, PORTAL_SALES_ORDERS_VIEW, draft)

function told(pack: PackageRow, messageKey: PartnerMessageKey, params: PartnerDraft['params'] = {}): PartnerDraft {
  const place = { companyId: pack.companyId, partyId: pack.partyId }
  const names = packageName(pack.customerSeq)
  return { ...place, record: { type: 'Package', id: pack.id, label: names.en }, labels: names, messageKey, params, anchor: null, forReader: reads(place) }
}

/** Whether the event's step is still the last that decided something. */
async function stands(tx: CommandTx, packageId: string, stepId: string): Promise<boolean> {
  const last = await tx.packageStep.findFirst({ where: { packageId, kind: { in: [...DECIDES] } }, orderBy: { seq: 'desc' }, select: { id: true } })
  return last?.id === stepId
}

const YES_KEYS: readonly PartnerMessageKey[] = ['portal.package.yes', 'portal.package.yes_part', 'portal.package.changed', 'portal.package.told', 'portal.package.as_agreed']

/**
 * Was the customer told of an answer that is gone now? Then it is told that the factory looks again. For an Undo: only what it was told
 * since the undone act counts, and an act it never hears of (a no to the packing bench) tells nothing when it is undone.
 */
async function toldAnswer(tx: CommandTx, packageId: string, stepId: string): Promise<boolean> {
  const step = await tx.packageStep.findUnique({ where: { id: stepId }, select: { undoesId: true } })
  const undone = step?.undoesId ? await tx.packageStep.findUnique({ where: { id: step.undoesId }, select: { kind: true, at: true } }) : null
  if (undone && undone.kind !== 'LEFT_WITHOUT' && !(DECIDES as readonly string[]).includes(undone.kind)) return false
  const last = await tx.notification.findFirst({
    where: { recordType: 'Package', recordId: packageId, partyId: { not: null }, ...(undone ? { createdAt: { gte: undone.at } } : {}), messageKey: { in: [...YES_KEYS, 'portal.package.no', 'portal.package.looks_again'] } },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: { messageKey: true },
  })
  return last !== null && last.messageKey !== 'portal.package.looks_again'
}

const leaves = (pack: PackageRow): string | null => leavingDay({ lines: pack.lines.map(lineFacts), leavesOn: dayOf(pack.leavesOn), wantedOn: dayOf(pack.wantedOn) })

function answered(pack: PackageRow, wasConfirmed: boolean): PartnerDraft {
  const params = { leavesOn: leaves(pack) }
  // Something of what was asked stays behind: said at once, the package shows which.
  if (pack.lines.some((line) => line.answer === 'LEFT_OUT')) return told(pack, wasConfirmed ? 'portal.package.told' : 'portal.package.yes_part', params)
  return told(pack, wasConfirmed ? 'portal.package.told' : 'portal.package.yes', params)
}

/** The office cancelled one of its shipments: what lay on it does not go. Told unless the package was decided anew since. */
async function lessGoes(tx: CommandTx, event: { readonly packageId: string; readonly stepId: string }): Promise<PartnerDraft | null> {
  const pack = await readPackage(tx, event.packageId)
  const step = await tx.packageStep.findUnique({ where: { id: event.stepId }, select: { seq: true } })
  if (pack?.state !== 'CONFIRMED' || !step || (await tx.packageStep.count({ where: { packageId: pack.id, seq: { gt: step.seq }, kind: { in: [...DECIDES] } } })) > 0) return null
  return told(pack, 'portal.package.told', { leavesOn: leaves(pack) })
}

async function movedDraft(tx: CommandTx, payload: { packageId: string; stepId: string; kind: string; side: string; from: string | null }): Promise<PartnerDraft | null> {
  if (payload.side === 'OFFICE' && payload.kind === 'LEFT_WITHOUT') return lessGoes(tx, payload)
  // What the customer did itself, what the bench proposes and what the app joins by itself is no news.
  if (payload.side !== 'OFFICE' || !(DECIDES as readonly string[]).includes(payload.kind)) return null
  const pack = await readPackage(tx, payload.packageId)
  if (!pack || !(await stands(tx, pack.id, payload.stepId))) return null
  switch (pack.state) {
    case 'CHANGED':
      return told(pack, 'portal.package.changed')
    case 'CONFIRMED':
      // An answer taken back to the agreement before it: news only when the customer knew the answer.
      // A change that waited for its yes is gone: it goes as was agreed, and nobody asks any more.
      if (payload.kind === 'UNDONE' || payload.kind === 'TAKEN_BACK') return (await toldAnswer(tx, pack.id, payload.stepId)) ? (payload.from === 'CHANGED' ? told(pack, 'portal.package.as_agreed', { leavesOn: leaves(pack) }) : answered(pack, true)) : null
      return answered(pack, payload.from === 'CONFIRMED')
    case 'REFUSED':
      return told(pack, 'portal.package.no', { refusalCode: pack.refusalCode, refusalWords: pack.refusalWords })
    case 'ASKED':
      return (await toldAnswer(tx, pack.id, payload.stepId)) ? told(pack, 'portal.package.looks_again') : null
    default:
      // Stopped at the customer's wish while it was packed.
      return payload.kind === 'TAKEN_BACK' ? told(pack, 'portal.package.stopped') : null
  }
}

/** A box of a package left: the package's own notice. `carrier`, `comesOn`: as the shipment says them. */
async function leftDraft(tx: CommandTx, packageId: string, shipment: { readonly carrierName: string | null; readonly expectedDeliveryAt: Date | null }): Promise<PartnerDraft | null> {
  const pack = await readPackage(tx, packageId)
  if (!pack) return null
  const boxes = (await boxesOfPackages(tx, [pack])).get(pack.id) ?? []
  const waiting = boxes.some((box) => (box.place === 'OUR_WAREHOUSE' ? !box.sentOn : box.status === 'DRAFT' || box.status === 'PACKED'))
  const comesOn = shipment.expectedDeliveryAt ? await companyDay(tx, pack.companyId, shipment.expectedDeliveryAt) : null
  return told(pack, waiting ? 'portal.package.box_left' : 'portal.package.left', { carrier: shipment.carrierName, comesOn })
}

/** Goods of our warehouse: the package that asked for this whole shipment, when one did. */
const askedFor = (tx: CommandTx, shipmentId: string) =>
  tx.packageLine.findFirst({ where: { warehouseShipmentId: shipmentId, boxPieces: false, takenOutAt: null, package: { state: 'CONFIRMED' }, OR: [{ answer: null }, { answer: { not: 'LEFT_OUT' } }] }, select: { packageId: true } })
/** Some pieces that left our warehouse on their own: the package they left with, when they were of one. */
const leftWith = (tx: CommandTx, partId: string) => tx.packageLine.findFirst({ where: { warehousePartId: partId, takenOutAt: null }, select: { packageId: true } })
const LEAVINGS = ['portal.package.left', 'portal.package.box_left', 'portal.package.not_left', 'portal.package.box_not_left']
/**
 * Goods of this package that did not leave after all: said only to who heard that THEY left (a message made since they went, `since`; another
 * box of it may have left long before), and of one box only while another one is out.
 */
async function notLeft(tx: CommandTx, packageId: string, since: Date): Promise<PartnerDraft | null> {
  const last = await tx.notification.findFirst({ where: { recordType: 'Package', recordId: packageId, partyId: { not: null }, messageKey: { in: LEAVINGS }, createdAt: { gte: since } }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { messageKey: true } })
  if (last?.messageKey !== 'portal.package.left' && last?.messageKey !== 'portal.package.box_left') return null
  const pack = await readPackage(tx, packageId)
  if (!pack) return null
  const boxes = (await boxesOfPackages(tx, [pack])).get(pack.id) ?? []
  const out = boxes.some((box) => (box.place === 'OUR_WAREHOUSE' ? box.sentOn : box.status !== 'DRAFT' && box.status !== 'PACKED'))
  return told(pack, out ? 'portal.package.box_not_left' : 'portal.package.not_left')
}
/** When the shipment had left before it was taken back (its history keeps it). */
async function leftBefore(tx: CommandTx, shipmentId: string): Promise<Date | null> {
  const undone = await tx.auditLog.findFirst({ where: { recordType: 'Shipment', recordId: shipmentId, action: 'shipping.shipUndone' }, orderBy: [{ at: 'desc' }, { id: 'desc' }], select: { before: true } })
  const at = (undone?.before as { shippedAt?: string | null } | null | undefined)?.shippedAt
  return at ? new Date(at) : null
}

const byTheCustomer = (event: EventEnvelope): boolean => event.source.startsWith('portal')

export const PACKAGE_RULES: readonly PartnerRule[] = Object.freeze([
  {
    name: 'portalNews.packageMoved',
    events: ['package.moved'],
    async drafts(context, raw) {
      const draft = await movedDraft(context.tx, raw as Parameters<typeof movedDraft>[1])
      return draft ? [draft] : []
    },
  },
  {
    name: 'portalNews.packageReminded',
    events: ['package.reminded'],
    async drafts(context, raw) {
      const pack = await readPackage(context.tx, (raw as { packageId: string }).packageId)
      return pack?.state === 'CHANGED' ? [told(pack, 'portal.package.reminded')] : []
    },
  },
  {
    name: 'portalNews.packageLeft',
    events: ['shipment.status_changed'],
    async drafts(context, raw) {
      const event = raw as { shipmentId: string; from: string; to: string }
      if (event.to !== 'SHIPPED' || event.from === 'DELIVERED' || event.from === 'RETURNED') return []
      const shipment = await context.tx.shipment.findUnique({ where: { id: event.shipmentId }, select: { packageId: true, status: true, shippedAt: true, carrierName: true, expectedDeliveryAt: true } })
      if (!shipment?.packageId || !leavingStands(shipment, context.event)) return []
      const draft = await leftDraft(context.tx, shipment.packageId, shipment)
      return draft ? [draft] : []
    },
  },
  {
    name: 'portalNews.packageNotLeft',
    events: ['shipment.status_changed'],
    async drafts(context, raw) {
      const event = raw as { shipmentId: string; from: string; to: string }
      if (event.from !== 'SHIPPED' || event.to !== 'PACKED') return []
      const shipment = await context.tx.shipment.findUnique({ where: { id: event.shipmentId }, select: { packageId: true, shippedAt: true } })
      if (!shipment?.packageId || shipment.shippedAt !== null) return []
      const since = await leftBefore(context.tx, event.shipmentId)
      const draft = since ? await notLeft(context.tx, shipment.packageId, since) : null
      return draft ? [draft] : []
    },
  },
  {
    name: 'portalNews.packageSentOn',
    events: ['shipment.forwarded'],
    async drafts(context, raw) {
      const { shipmentId } = raw as { shipmentId: string }
      const asked = await askedFor(context.tx, shipmentId)
      const shipment = asked ? await context.tx.shipment.findUnique({ where: { id: shipmentId }, select: { carrierName: true, expectedDeliveryAt: true } }) : null
      const draft = asked && shipment ? await leftDraft(context.tx, asked.packageId, shipment) : null
      return draft ? [draft] : []
    },
  },
  {
    name: 'portalNews.packageArrived',
    events: ['shipment.status_changed'],
    async drafts(context, raw) {
      const event = raw as { shipmentId: string; to: string }
      if (event.to !== 'DELIVERED' || byTheCustomer(context.event)) return []
      const shipment = await context.tx.shipment.findUnique({ where: { id: event.shipmentId }, select: { packageId: true, status: true } })
      if (shipment?.status !== 'DELIVERED') return []
      const packageId = shipment.packageId ?? (await askedFor(context.tx, event.shipmentId))?.packageId
      const pack = packageId ? await readPackage(context.tx, packageId) : null
      if (!pack) return []
      const boxes = (await boxesOfPackages(context.tx, [pack])).get(pack.id) ?? []
      return boxes.every((box) => box.status === 'DELIVERED') ? [told(pack, 'portal.package.arrived')] : []
    },
  },
  {
    // Some pieces of a box in our warehouse, that a package asked for (records.ts tells of those nobody asked for).
    name: 'portalNews.packagePiecesLeft',
    events: ['shipment.part_sent'],
    async drafts(context, raw) {
      const { partId } = raw as { partId: string }
      const asked = await leftWith(context.tx, partId)
      const part = asked ? await context.tx.shipmentWarehousePart.findUnique({ where: { id: partId }, select: { carrierName: true, takenBackAt: true } }) : null
      const draft = asked && part && part.takenBackAt === null ? await leftDraft(context.tx, asked.packageId, { carrierName: part.carrierName, expectedDeliveryAt: null }) : null
      return draft ? [draft] : []
    },
  },
  {
    // Marked too early: only who was told that they left hears of it, once.
    name: 'portalNews.packagePiecesNotLeft',
    events: ['shipment.part_taken_back'],
    async drafts(context, raw) {
      const { partId, packageId } = raw as { partId: string; packageId?: string | null }
      const part = packageId ? await context.tx.shipmentWarehousePart.findUnique({ where: { id: partId }, select: { sentAt: true } }) : null
      const draft = packageId && part ? await notLeft(context.tx, packageId, part.sentAt) : null
      return draft ? [draft] : []
    },
  },
  {
    name: 'portalNews.packagePiecesArrived',
    events: ['shipment.part_arrived'],
    async drafts(context, raw) {
      const event = raw as { partId: string; arrived: boolean }
      const asked = event.arrived ? await leftWith(context.tx, event.partId) : null
      const pack = asked ? await readPackage(context.tx, asked.packageId) : null
      if (!pack) return []
      const boxes = (await boxesOfPackages(context.tx, [pack])).get(pack.id) ?? []
      return boxes.length > 0 && boxes.every((box) => box.status === 'DELIVERED') ? [told(pack, 'portal.package.arrived')] : []
    },
  },
])
