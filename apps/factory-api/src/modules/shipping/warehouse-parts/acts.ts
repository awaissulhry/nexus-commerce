import type { Prisma } from '@nexus/factory-db'
import { GATES_OVERRIDE } from '@nexus/factory-domain/compliance/requirements/permissions'
import { ForbiddenError, ValidationError } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { LEG_FORWARDED_ACTION, PART_SENT_ACTION } from '@nexus/factory-domain/sales/order-log/faces'
import type { OrderWarningKind } from '@nexus/factory-domain/sales/warnings/kinds'
import { postalAddressOf, usualAppearance } from '@nexus/factory-domain/shipping/ddt'
import { SHIPPING_DDT_CANCEL, SHIPPING_DDT_ISSUE, SHIPPING_MANAGE } from '@nexus/factory-domain/shipping/permissions'
import type { TransportBy } from '@nexus/factory-domain/shipping/shipments'
import { PART_SOURCE, partBackHeld, partLabelFits, partPieces, partRemark, piecesLeft, type PartAsk } from '@nexus/factory-domain/shipping/warehouse-leg/parts'
import { command, type CommandCaller, type CommandTools } from '../../../core/command'
import { checkWarnings, passedWarningsAfter } from '../../../platform/audit/passed-warnings'
import { companyLegalOf } from '../../../platform/documents/documents'
import type { FilesRuntime } from '../../../platform/files/service'
import { passChecks } from '../../../platform/overrides/overrides'
import { mayOn, officeContextOf } from '../access'
import { cancelSourceDdtInCommand } from '../ddt/ddt'
import { issueSourceDdtInCommand, printSourceDdt } from '../ddt/sources'
import { sourceLanguageOf } from '../ddt/sources-store'
import { closeAsksInCommand } from '../papers-needed/came'
import { forgetAwaitedInCommand, markAwaitedInCommand } from '../documents/evidence'
import { lawHoldsAt, lawPapersChecks } from '../documents/law'
import { ordersOfShipment } from '../shipments/orders-of'
import { officeShipment } from '../shipments/shipments'
import { readShipment } from '../store'
import { leavingWarningsOf } from '../warehouse-leg/payment'
import { labelFileOf, legOf } from '../warehouse-leg/store'
import { partFactsOf, readPart } from './read'
import { partLinesOf, partRefused, PART_SELECT, partNumber } from './store'

/**
 * One piece out of our warehouse (rules factory-domain shipping/warehouse-leg/parts): one suit to one rider, the others stay.
 *
 *   sendPart      the pieces, to whom, with what courier, and in the same press the delivery note that starts at the warehouse; the last
 *                 piece ends the leg. ONE command on the Shipment; the note is printed after it.
 *   takePartBack  it was a mistake: the note is annulled (its number stays used), the pieces are there again, an ended leg opens.
 *   setPartNumber the courier and its number, known later.
 *
 * The shipment stays whole for every count, so nothing is shipped, invoiced or valued twice: what is still there is read less its parts
 * (./store.ts), and each part is invoiced by its own note.
 */

export interface SendPartBody {
  readonly version?: number | undefined
  readonly pieces: readonly PartAsk[]
  readonly to: { readonly name: string; readonly line1: string; readonly line2?: string | null | undefined; readonly postalCode: string; readonly city: string; readonly province?: string | null | undefined; readonly country: string }
  readonly transportBy: TransportBy
  readonly carrierName?: string | null | undefined
  readonly trackingNumber?: string | null | undefined
  readonly packages: number
  readonly grossWeightKg: string
  readonly labelFileId?: string | null | undefined
  readonly overrides?: readonly OrderWarningKind[] | undefined
  readonly override?: OverrideInput | undefined
}

const actorIdOf = (tools: Pick<CommandTools, 'context'>): string => {
  if (tools.context.audience !== 'office') throw new ForbiddenError()
  return tools.context.actorId
}
const typed = (value: string | null | undefined): string | null => (value?.trim() ? value.trim() : null)

/** What the goods look like from outside, for the paper: the warehouse's usual words, the factory's, else a cardboard box. */
async function appearanceOf(tools: CommandTools, siteIds: readonly string[], language: 'en' | 'it'): Promise<string> {
  for (const siteId of siteIds) {
    const usual = typed((await tools.tx.shippingSettings.findUnique({ where: { id: siteId }, select: { defaultGoodsAppearance: true } }))?.defaultGoodsAppearance)
    if (usual) return usual
  }
  return usualAppearance(null, language)
}

/** POST /shipping/shipments/:shipmentId/warehouse-parts (shipping.manage; its note shipping.ddt.issue). */
export async function sendPart(files: FilesRuntime, caller: CommandCaller, shipmentId: string, body: SendPartBody, idempotencyKey?: string, onPrintError?: (error: unknown) => void) {
  const context = officeContextOf(caller)
  const shipment = await officeShipment(caller, shipmentId, SHIPPING_MANAGE)
  const company = await companyLegalOf(caller, shipment.companyId)
  const { result } = await command(caller, { name: PART_SENT_ACTION, idempotencyKey, input: { shipmentId, ...body }, record: { type: 'Shipment', id: shipment.id, expectedVersion: body.version } }, async (tools) => {
    const current = (await readShipment(tools.tx, shipment.id))!
    const { leg, lines, refusal } = await partFactsOf(tools.tx, current)
    if (refusal || !leg) partRefused(refusal ?? 'NO_LEG')
    if (current.ddtRequired && !mayOn(context, SHIPPING_DDT_ISSUE, current)) partRefused('NOTE_RIGHT')
    const chosen = partPieces(lines, body.pieces)
    if (chosen.refusal !== null) partRefused(chosen.refusal, chosen)
    const address = postalAddressOf(body.to)
    if (!address || !body.to.name.trim()) partRefused('NO_ADDRESS')
    const label = body.labelFileId ? await labelFileOf(tools.tx, body.labelFileId) : null
    if (body.labelFileId && !partLabelFits(label, { shipmentId: current.id, partyId: current.partyId })) partRefused('NOT_A_LABEL')
    // The papers of the law, of the styles that go and of the address THEY go to (../documents/law.ts).
    const styles = await tools.tx.workOrder.findMany({ where: { id: { in: (await tools.tx.shipmentLine.findMany({ where: { id: { in: chosen.pieces.map((piece) => piece.shipmentLineId) } }, select: { workOrderId: true } })).map((line) => line.workOrderId) } }, select: { styleId: true } })
    await passChecks(tools, await lawPapersChecks(tools.tx, current.id, { holds: lawHoldsAt(current.shipTo, address), mayPass: mayOn(context, GATES_OVERRIDE, current), styleIds: styles.map((entry) => entry.styleId) }), body.override)
    // The goods leave to the customer now: a payment due is said, and passed on by who sends them.
    const passed = checkWarnings(await leavingWarningsOf(tools.tx, current, { toOurWarehouse: false, lineIds: body.pieces.map((piece) => piece.shipmentLineId) }), body.overrides)

    const partId = newId()
    const pieces = chosen.pieces.reduce((sum, piece) => sum + piece.quantity, 0)
    const last = await tools.tx.shipmentWarehousePart.aggregate({ where: { shipmentId: current.id }, _max: { seq: true } })
    const seq = (last._max.seq ?? 0) + 1
    const carrierName = body.transportBy === 'CARRIER' ? typed(body.carrierName) : null
    if (body.transportBy === 'CARRIER' && carrierName === null) throw new ValidationError('Say which courier takes it.', [{ path: 'body/carrierName', message: 'Say which courier takes it.' }])
    const trackingNumber = typed(body.trackingNumber)
    await tools.tx.shipmentWarehousePart.create({
      data: {
        id: partId,
        companyId: current.companyId,
        siteId: current.siteId,
        partyId: current.partyId,
        shipmentId: current.id,
        warehouseSiteId: leg.warehouseSiteId,
        seq,
        pieces,
        shipTo: { name: body.to.name.trim(), ...address } as unknown as Prisma.InputJsonValue,
        transportBy: body.transportBy,
        carrierName,
        trackingNumber,
        packages: body.packages,
        grossWeightKg: body.grossWeightKg,
        labelFileId: body.labelFileId ?? null,
        sentAt: tools.now,
        sentById: actorIdOf(tools),
      },
      select: { id: true },
    })
    await tools.tx.shipmentWarehousePartLine.createMany({ data: chosen.pieces.map((piece) => ({ id: newId(), siteId: current.siteId, partyId: current.partyId, shipmentId: current.id, partId, shipmentLineId: piece.shipmentLineId, quantity: piece.quantity, serials: piece.serials })) })

    let note: { ddtId: string; number: string } | null = null
    if (current.ddtRequired) {
      const language = await sourceLanguageOf(tools.tx, current.partyId)
      const site = await tools.tx.site.findUnique({ where: { id: leg.warehouseSiteId }, select: { name: true, address: true } })
      const city = site?.address !== null && typeof site?.address === 'object' ? (site.address as Record<string, unknown>).city : null
      const issued = await issueSourceDdtInCommand(tools, company, { type: PART_SOURCE, id: partId }, {
        transportBy: body.transportBy,
        ...(carrierName ? { carrier: { name: carrierName } } : {}),
        packages: body.packages,
        grossWeightKg: body.grossWeightKg,
        appearance: await appearanceOf(tools, [leg.warehouseSiteId, current.siteId], language),
        remarks: partRemark({ name: site?.name ?? '', city: typeof city === 'string' ? city : null }, language),
      })
      note = { ddtId: issued.ddtId, number: issued.number }
    }
    // To another state of the EU: the proof that these pieces arrived there is kept from now on.
    await markAwaitedInCommand(tools, current, { partId, siteId: leg.warehouseSiteId, shipTo: address })
    const left = piecesLeft(await partLinesOf(tools.tx, current.id))
    // The last piece left: the shipment was sent on, whole, in parts.
    if (left === 0) await tools.tx.shipmentWarehouseLeg.update({ where: { id: leg.id }, data: { forwardedAt: tools.now, forwardedById: actorIdOf(tools), forwardedWithoutLabel: leg.customerLabelFileId === null, version: { increment: 1 } }, select: { id: true } })
    tools.audit({ action: PART_SENT_ACTION, recordType: 'Shipment', recordId: current.id, companyId: current.companyId, siteId: current.siteId, after: { partId, seq, pieces, left, city: address.city, country: address.country, ddt: note?.number ?? null, carrier: carrierName, trackingNumber, ...(left === 0 ? { forwardedAt: toUtcIso(tools.now) } : {}), ...passedWarningsAfter(passed) } })
    tools.emit({ type: 'shipment.part_sent', subject: current.id, companyId: current.companyId, siteId: current.siteId, payload: { shipmentId: current.id, number: current.number, partId, pieces, left, salesOrderIds: await ordersOfShipment(tools.tx, current), partyId: current.partyId } })
    return { partId, seq, pieces, left, note, version: tools.record!.version }
  })
  const printed = result.note ? (await printSourceDdt(files, caller, result.note.ddtId, onPrintError)).file !== null : false
  return { partId: result.partId, seq: result.seq, pieces: result.pieces, left: result.left, note: result.note?.number ?? null, notePrinted: printed, version: result.version }
}

/** POST /shipping/warehouse-parts/:partId/take-back (shipping.manage; its note shipping.ddt.cancel). */
export async function takePartBack(caller: CommandCaller, partId: string, body: { readonly version?: number | undefined; readonly reason: string }, idempotencyKey?: string) {
  const context = officeContextOf(caller)
  const part = await readPart(caller, partId)
  if (!mayOn(context, SHIPPING_MANAGE, part)) throw new ForbiddenError()
  const reason = body.reason.trim()
  const { result } = await command(caller, { name: 'shipping.warehousePart.takenBack', idempotencyKey, input: { partId, ...body }, record: { type: 'Shipment', id: part.shipmentId, expectedVersion: body.version } }, async (tools) => {
    const current = (await readShipment(tools.tx, part.shipmentId))!
    const now = (await tools.tx.shipmentWarehousePart.findUnique({ where: { id: part.id }, select: PART_SELECT }))!
    const refusal = partBackHeld({ takenBack: now.takenBackAt !== null }, current.status)
    if (refusal) partRefused(refusal)
    const live = now.ddtId ? await tools.tx.ddt.findFirst({ where: { id: now.ddtId, cancellations: { none: {} } }, select: { id: true, number: true } }) : null
    if (live) {
      if (!mayOn(context, SHIPPING_DDT_CANCEL, current)) partRefused('NOTE_RIGHT')
      await cancelSourceDdtInCommand(tools, live.id, reason) // an issued invoice that bills it refuses here, in its own words
    }
    await tools.tx.shipmentWarehousePart.update({ where: { id: now.id }, data: { takenBackAt: tools.now, takenBackById: actorIdOf(tools), takenBackWhy: reason, version: { increment: 1 } }, select: { id: true } })
    await forgetAwaitedInCommand(tools, current, now.id)
    // Nobody makes a customs paper for pieces that did not leave.
    await closeAsksInCommand(tools, { type: 'Shipment', id: current.id }, ['CUSTOMS_INVOICE', 'POSTAL_FORM'], partNumber(now), 'shipping.warehousePart.takenBack')
    const leg = (await legOf(tools.tx, current.id))!
    if (leg.forwardedAt !== null) await tools.tx.shipmentWarehouseLeg.update({ where: { id: leg.id }, data: { forwardedAt: null, forwardedById: null, forwardedWithoutLabel: false, version: { increment: 1 } }, select: { id: true } })
    const left = piecesLeft(await partLinesOf(tools.tx, current.id))
    tools.audit({ action: 'shipping.warehousePart.takenBack', recordType: 'Shipment', recordId: current.id, companyId: current.companyId, siteId: current.siteId, before: { partId: now.id, seq: now.seq, ...(leg.forwardedAt ? { [LEG_FORWARDED_ACTION]: toUtcIso(leg.forwardedAt) } : {}) }, after: { partId: now.id, pieces: now.pieces, left, ddt: live?.number ?? null }, reason })
    tools.emit({ type: 'shipment.part_taken_back', subject: current.id, companyId: current.companyId, siteId: current.siteId, payload: { shipmentId: current.id, number: current.number, partId: now.id, pieces: now.pieces, left, salesOrderIds: await ordersOfShipment(tools.tx, current), partyId: current.partyId } })
    return { shipmentId: current.id, pieces: now.pieces, left, note: live?.number ?? null, version: tools.record!.version }
  })
  return result
}

/** PUT /shipping/warehouse-parts/:partId/tracking (shipping.manage): the courier and its number, known after the pieces left. */
export async function setPartNumber(caller: CommandCaller, partId: string, body: { readonly version?: number | undefined; readonly carrierName: string | null; readonly trackingNumber: string | null }, idempotencyKey?: string) {
  const context = officeContextOf(caller)
  const part = await readPart(caller, partId)
  if (!mayOn(context, SHIPPING_MANAGE, part)) throw new ForbiddenError()
  const { result } = await command(caller, { name: 'shipping.warehousePart.tracking', idempotencyKey, input: { partId, ...body }, record: { type: 'Shipment', id: part.shipmentId, expectedVersion: body.version } }, async (tools) => {
    const now = (await tools.tx.shipmentWarehousePart.findUnique({ where: { id: part.id }, select: PART_SELECT }))!
    if (now.takenBackAt !== null) partRefused('TAKEN_BACK')
    // The courier printed on the note stays: a name is only filled in where a courier carries it.
    const carrierName = now.transportBy === 'CARRIER' ? (typed(body.carrierName) ?? now.carrierName) : null
    const trackingNumber = typed(body.trackingNumber)
    await tools.tx.shipmentWarehousePart.update({ where: { id: now.id }, data: { carrierName, trackingNumber, version: { increment: 1 } }, select: { id: true } })
    tools.audit({ recordType: 'Shipment', recordId: now.shipmentId, companyId: now.companyId, siteId: now.siteId, before: { partId: now.id, carrier: now.carrierName, trackingNumber: now.trackingNumber }, after: { partId: now.id, carrier: carrierName, trackingNumber } })
    return { shipmentId: now.shipmentId, version: tools.record!.version }
  })
  return result
}
