import { InvalidStateError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import type { Actor } from '@nexus/factory-domain/core/permissions'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { SALES_REPAIRS_MANAGE, SALES_REPAIRS_VIEW } from '@nexus/factory-domain/sales/repairs/permissions'
import type { RepairKind, RepairStage } from '@nexus/factory-domain/sales/repairs/rules'
import { coverWords, DEPTH_LIMITS, photosHeld, photosNeeded } from '@nexus/factory-domain/sales/repairs-depth/rules'
import type { CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { completeUpload, requestUpload } from '../../../platform/files/files'
import type { Room } from '../../../platform/files/room'
import type { FilesRuntime } from '../../../platform/files/service'
import { certificateGateFor } from '../../compliance/certificates/gate'
import { photoProblems, type PhotoUpload } from '../portal-returns/files'
import { officeRepair } from '../repairs/access'
import { garmentOf, readRepair, SEEN_REPAIR, seesRepair, styleOf, type RepairRow } from '../repairs/store'
import { garmentFor } from '../service/store'
import { damagePhotosOf, fromCustomer, type Reader } from './store'
import { companyDay } from '../../../core/zones'

/**
 * The intake of a repair in depth (B-W2b-342; SAL-384, SAL-385, SAL-391, SAL-393; design sales.returns rec "Repair order"
 * › Intake & photos: "Garment serial → style, size, colour, made on", "Customer's description", "Photos with markup",
 * "Repair history of this serial"):
 *
 *   GET  /sales/repairs/:repairId/intake               how it reached us, what is wrong and the work wanted, the garment of
 *                                                      ours its serial names, the damage photos (the customer's and ours),
 *                                                      and the safety rule with the certificate that covers the garment
 *                                                      today (an alteration of a protective garment keeps its check)
 *   POST /sales/repairs/:repairId/photos (+ /:fileId/complete)  an office damage photo (category DAMAGE_PHOTO, office only)
 *
 * FR-1b: the garment of ours and its other repairs show only what the reader reaches, as the repair record
 * (../repairs/store.ts repairView). The old `GET /sales/repairs/history?serial=` is gone: no screen called it.
 */

/** The certificate that covers the garment today (its style, colour and size), as the gate answers. */
async function coverOf(db: Reader, repair: Pick<RepairRow, 'companyId' | 'kind' | 'styleId' | 'colourwayId' | 'size' | 'safetyCheckRequired'>) {
  const gate = repair.styleId && repair.colourwayId ? await certificateGateFor(db, { styleId: repair.styleId, colourwayId: repair.colourwayId, ...(repair.size ? { size: repair.size } : {}) }, await companyDay(db, repair.companyId, serverClock.now())).catch(() => null) : null
  const certificate = gate?.certificate ?? null
  return {
    required: repair.safetyCheckRequired,
    styleKnown: repair.styleId !== null,
    outcome: gate?.outcome ?? null,
    certificate: certificate ? { id: certificate.id, number: certificate.number, standard: certificate.standard, ppeClass: certificate.ppeClass } : null,
    reasons: (gate?.reasons ?? []).map((reason) => reason.message),
    words: coverWords({ kind: repair.kind as RepairKind, required: repair.safetyCheckRequired, styleKnown: repair.styleId !== null, certificateNumber: certificate?.number ?? null }),
  }
}

export async function intakeView(db: Reader, repair: RepairRow, actor: Actor) {
  const extra = await db.repairOrder.findUniqueOrThrow({ where: { id: repair.id }, select: { channel: true, workWanted: true, garmentSerial: true } })
  // FR-1b: our garment's facts only for a reader who reaches the customer it was made for and shipped to (else none of them,
  // its stored link included, and a reason that names nobody); the other repairs counted only when the reader sees them.
  const seen = garmentFor({ actor, permission: SALES_REPAIRS_VIEW }, await garmentOf(db, extra.garmentSerial ?? repair.serial))
  const garment = seen.garment
  const style = garment ? await styleOf(db, garment.styleId) : null
  const photos = await damagePhotosOf(db, repair.id)
  const others =
    extra.garmentSerial || repair.serial
      ? (await db.repairOrder.findMany({ where: { id: { not: repair.id }, OR: [...(extra.garmentSerial ? [{ garmentSerial: extra.garmentSerial }] : []), ...(repair.serial ? [{ serial: repair.serial }] : [])] }, select: SEEN_REPAIR })).filter((row) => seesRepair(actor, row)).length
      : 0
  return {
    repair: { id: repair.id, number: repair.number, kind: repair.kind, stage: repair.stage, channel: extra.channel, partyId: repair.partyId, version: repair.version },
    problem: repair.problem,
    workWanted: extra.workWanted,
    garment: {
      serial: repair.serial,
      garmentSerial: seen.hidden ? null : extra.garmentSerial,
      ours: garment
        ? { style: style ? { code: style.code, name: style.name } : null, size: garment.size, madeOn: garment.madeOn, workOrderNumber: garment.workOrderNumber, batchNumber: garment.batchNumber, forThisCustomer: garment.partyId === null || garment.partyId === repair.partyId }
        : null,
      otherRepairs: others,
      /** FR-1b: why our garment with this serial shows nothing to the reader (its words name nobody). */
      hidden: seen.hidden,
    },
    photos: photos.map((photo) => ({ id: photo.id, name: photo.originalName, contentType: photo.contentType, sizeBytes: photo.sizeBytes, status: photo.status, at: toUtcIso(photo.createdAt), fromCustomer: fromCustomer(photo) })),
    photosNeeded: photosNeeded(repair.kind as RepairKind),
    photosHeld: photosHeld(repair.number, repair.stage as RepairStage),
    cover: await coverOf(db, repair),
  }
}

export async function getIntake(caller: CommandCaller, repairId: string) {
  const { context, repair } = await officeRepair(caller, repairId)
  return caller.withClient(async (client) => ({ intake: await intakeView(client, (await readRepair(client, repair.id))!, actorOf(context)) }))
}

// ---- the office's damage photos ----------------------------------------------------------------------------------------

/** The photos of the damage at one repair, the customer's and ours. */
const allPhotos = (repair: { readonly id: string; readonly number: string }): Room => ({
  at: repair.id,
  where: { recordType: 'RepairOrder', recordId: repair.id, category: 'DAMAGE_PHOTO' },
  most: DEPTH_LIMITS.photos * 2,
  full: () => new InvalidStateError(`Repair ${repair.number} holds ${DEPTH_LIMITS.photos * 2} damage photos already.`, `La riparazione ${repair.number} ha già ${DEPTH_LIMITS.photos * 2} foto del danno.`),
})

/** POST /sales/repairs/:repairId/photos: an office photo of the damage (DAMAGE_PHOTO, OFFICE only), to PUT then confirm. */
export async function announceOfficePhoto(files: FilesRuntime, caller: CommandCaller, repairId: string, body: PhotoUpload, idempotencyKey?: string) {
  const { repair } = await officeRepair(caller, repairId, SALES_REPAIRS_MANAGE)
  photoProblems(body)
  const held = photosHeld(repair.number, repair.stage as RepairStage)
  if (held) throw new InvalidStateError(held)
  const answer = await requestUpload(
    files,
    caller,
    { companyId: repair.companyId, recordType: 'RepairOrder', recordId: repair.id, kind: 'PHOTO', category: 'DAMAGE_PHOTO', originalName: body.originalName, contentType: body.contentType, sizeBytes: body.sizeBytes, sha256: body.sha256, visibility: ['OFFICE'] },
    idempotencyKey,
    { room: allPhotos(repair) },
  )
  return { file: { id: answer.file.id, originalName: answer.file.originalName, sizeBytes: answer.file.sizeBytes, status: answer.file.status }, upload: answer.upload }
}

export async function completeOfficePhoto(files: FilesRuntime, caller: CommandCaller, repairId: string, fileId: string, idempotencyKey?: string) {
  const { repair } = await officeRepair(caller, repairId, SALES_REPAIRS_MANAGE)
  const file = isUuid(fileId) ? await caller.withClient((client) => client.storedFile.findFirst({ where: { id: fileId, recordType: 'RepairOrder', recordId: repair.id, category: 'DAMAGE_PHOTO' }, select: { id: true } })) : null
  if (!file) throw new NotFoundError('File not found.')
  const view = await completeUpload(files, caller, fileId, idempotencyKey, { room: allPhotos(repair) })
  return { file: { id: view.id, originalName: view.originalName, sizeBytes: view.sizeBytes, status: view.status } }
}
