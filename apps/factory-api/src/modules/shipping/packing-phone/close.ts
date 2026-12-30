import { said, DomainError } from '@nexus/factory-domain/core/errors'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import type { BoxSize } from '@nexus/factory-domain/shipping/packaging/typed-sizes'
import { openAgainRefusal, OPEN_AGAIN_WORDS } from '@nexus/factory-domain/shipping/packing/phone'
import type { CommandCaller } from '../../../core/command'
import { closeCarton } from '../cartons/cartons'
import { takeBackLabels } from '../cartons/label-jobs'
import { printMarks } from '../cartons/marks'
import type { PackCallers } from '../cells'
import { finishRefused } from '../finish/boxes'
import { finishBox, type FinishDeps } from '../finish/finish'
import { liveDdtOf } from '../ddt/store'
import { openBox, whoPacks } from '../packages/packer'
import { moveInCommand, packCommand } from '../packing/packing'
import { finishBaskets, reopenBaskets, type BasketsFinished } from './baskets'
import { phoneBox, phoneShipment, pieceWaits } from './read'

/**
 * "Close and print": one press ends a box. It is closed with its weight and its packaging, its label with the QR code goes to the label
 * printer, its baskets are through packing (with the press the packer says that every piece has its hang tag, its paper and its bag), and
 * when nothing is left to pack the packing ends with the ONE command of the office's window too (../finish): the office makes the delivery
 * note and sends it. Every step is the command the other screens use, each with its own part of this press's key, so a press sent again over
 * a bad network does nothing twice.
 *
 * Not marked packed: a package that waits for a piece (it joins when quality releases it), and a shipment with pieces still outside.
 *
 * "Open the box again" is the way back: the box takes pieces again, the step Packing of its baskets is open again, a packed shipment is a
 * draft again, and the printed label is not good any more (the next close prints a new one). Until something official names it: the delivery note, or a bought courier label.
 */

export interface CloseBox {
  readonly grossWeightKg: string
  readonly packagingTypeId?: string | undefined
  /** A box that is none of the company's types: its own size, typed. */
  readonly size?: BoxSize | undefined
}

/** One packer for one box, asked before anything is written: somebody may have taken it over while this phone was still on it. */
async function assertPacks(caller: CommandCaller, shipmentId: string): Promise<void> {
  const { packer } = await whoPacks(caller, shipmentId)
  if (packer && !packer.mine) finishRefused('PACKED_BY_OTHER', packer.name ? said(`${packer.name} packs this box now.`, `Adesso questa scatola la imballa ${packer.name}.`) : said('Somebody else packs this box now.', 'Adesso questa scatola la imballa qualcun altro.'))
}

export async function closeBox(deps: FinishDeps, callers: PackCallers & { readonly system: (tenantId: string) => CommandCaller }, shipmentId: string, parcelId: string, body: CloseBox, key: string) {
  const { caller } = callers
  const { system } = await phoneShipment(caller, shipmentId)
  await assertPacks(caller, shipmentId)
  // A piece of the customer's package that joins later goes into another box: this box's label then says no count.
  const more = await pieceWaits(caller, shipmentId)
  const { closed, marks, bench } = await closeCarton(callers, shipmentId, parcelId, { grossWeightKg: body.grossWeightKg, ...(body.packagingTypeId ? { packagingTypeId: body.packagingTypeId } : {}), ...(body.size ? { size: body.size } : {}), ...(more ? { more } : {}) }, `${key}.close`)
  const baskets: BasketsFinished = await finishBaskets(caller, system, shipmentId, key)
  const waits = await pieceWaits(caller, shipmentId)
  let packed = bench.shipment.status === 'PACKED'
  let problem: string | null = null
  if (!packed && !waits && !bench.problems.some((entry) => entry !== 'MARKS_NOT_PRINTED')) {
    try {
      // The labels are printed here: this box's when it closed, the earlier ones' below.
      await finishBox(deps, callers, shipmentId, { print: false }, `${key}.finish`)
      packed = true
    } catch (error) {
      if (!(error instanceof DomainError)) throw error
      problem = error.message
    }
  }
  // Boxes closed before it say another "1 of N" now: their labels print again with this press, to go over the old ones.
  let again: { readonly jobId: string; readonly parcelId: string }[] = []
  if (packed && bench.problems.includes('MARKS_NOT_PRINTED') && marks.printed) {
    try {
      again = (await printMarks(callers, shipmentId, {}, `${key}.again`)).jobs
    } catch (error) {
      if (!(error instanceof DomainError)) throw error
    }
  }
  return {
    closed: { boxId: closed.parcelId, box: closed.cartonNumber, boxes: closed.cartonCount, pieces: closed.garments, overweight: closed.warnings.includes('OVERWEIGHT') },
    label: { printed: marks.printed, jobs: [...marks.jobIds.map((jobId) => ({ jobId, boxId: closed.parcelId })), ...again.filter((job) => job.parcelId !== closed.parcelId).map((job) => ({ jobId: job.jobId, boxId: job.parcelId }))], problem: marks.problem?.code ?? null },
    baskets,
    packed,
    problem,
    ...(await phoneBox(callers, shipmentId)),
  }
}

export async function openBoxAgain(callers: PackCallers, shipmentId: string, parcelId: string, key: string) {
  const { caller } = callers
  const { system, shipment: box } = await phoneShipment(caller, shipmentId)
  await assertPacks(caller, shipmentId)
  const { at } = await packCommand<{ at?: string }>(caller, shipmentId, { name: 'shipping.openBoxAgain', idempotencyKey: key, input: { parcelId }, version: undefined, change: 'parcels' }, async (tools, shipment) => {
    const parcel = await tools.tx.parcel.findFirst({ where: { id: parcelId, shipmentId: shipment.id }, select: { id: true, seq: true, cartonNumber: true, cartonCount: true, trackingNumber: true, labelledAt: true } })
    const labelled = (await tools.tx.parcel.count({ where: { shipmentId: shipment.id, OR: [{ trackingNumber: { not: null } }, { labelledAt: { not: null } }] } })) > 0
    const refusal = parcel === null ? 'NOT_CLOSED' : openAgainRefusal({ status: shipment.status, closed: parcel.cartonNumber !== null, note: (await liveDdtOf(tools.tx, shipment.id)) !== null, courierLabel: labelled })
    if (refusal || !parcel) throw new DomainError('conflict', OPEN_AGAIN_WORDS[refusal ?? 'NOT_CLOSED'], [{ path: `refusal/${refusal ?? 'NOT_CLOSED'}`, message: OPEN_AGAIN_WORDS[refusal ?? 'NOT_CLOSED'] }])
    if (shipment.status === 'PACKED') await moveInCommand(tools, shipment, 'PACKED', 'DRAFT')
    await tools.tx.parcel.update({ where: { id: parcel.id }, data: { cartonNumber: null, cartonCount: null, marksPrintedAt: null, version: { increment: 1 } }, select: { id: true } })
    tools.audit({ action: 'shipping.openBoxAgain', recordType: 'Parcel', recordId: parcel.id, companyId: shipment.companyId, siteId: shipment.siteId, before: { cartonNumber: parcel.cartonNumber, cartonCount: parcel.cartonCount }, after: { shipmentId: shipment.id, seq: parcel.seq, cartonNumber: null } })
    return { at: toUtcIso(tools.now) }
  })
  await takeBackLabels(callers, box, [parcelId], at)
  await reopenBaskets(caller, system, parcelId, key)
  // Who opens it again packs it: a packed box still names the one who packed it.
  await openBox(caller, shipmentId, true, `${key}.packer`)
  return phoneBox(callers, shipmentId)
}
