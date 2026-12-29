import type { FastifyRequest } from 'fastify'
import { DomainError, InvalidStateError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { NO_FACES_REMINDER } from '@nexus/factory-domain/production/floornotes/rules'
import { BOX_PHOTO_OWN_MS, BOX_PHOTO_WORDS, photoBackRefusal } from '@nexus/factory-domain/shipping/packing/box-photo'
import { command, type CommandCaller } from '../../../core/command'
import { serverClock } from '../../../core/time'
import { asFloorFile, sharedWithFloorAt } from '../../../platform/files/floor-view'
import { completeUpload, requestUpload } from '../../../platform/files/files'
import { removeContent } from '../../../platform/files/gone'
import { madePapersOf } from '../../../platform/files/made'
import { processFiles } from '../../../platform/files/service'
import { siteUploader } from '../../production/floornotes/notes'
import type { Reader } from '../packages/store'
import { boxPhotos } from './baskets'
import { phoneShipment } from './read'

/**
 * A photo of the packed box: the proof when somebody says "it was not in". A picture of the Shipment for the office and the site's floor,
 * sent straight to the file store and confirmed here, through the tenant's system caller that may do exactly that at the shipment's site.
 * The customer sees it only when the office shares it. It shows the label with the receiver on it: who took a bad one takes it back within
 * the hour, and it is deleted a year after it was made (./photo-term.ts). The file is written as the tenant's system, so the shipment's
 * history says who took it.
 */
const MOST = 20

export interface PhotoOfBox {
  readonly originalName: string
  readonly contentType: string
  readonly sizeBytes: number
  readonly sha256: string
}

export async function announceBoxPhoto(request: FastifyRequest, shipmentId: string, body: PhotoOfBox, idempotencyKey?: string) {
  const { context, shipment } = await phoneShipment(request, shipmentId)
  if (shipment.status !== 'DRAFT' && shipment.status !== 'PACKED') throw new InvalidStateError('This box left already: it takes no photo here.', 'Questo collo è già partito: qui non accetta più foto.')
  const uploader = siteUploader(request, context.tenantId, shipment)
  if ((await uploader.withClient((db) => boxPhotos(db, shipment))) >= MOST) throw new InvalidStateError(`This shipment holds ${MOST} photos already.`, `Questa spedizione ha già ${MOST} foto.`)
  const answer = await requestUpload(processFiles(), uploader, { ...body, companyId: shipment.companyId, recordType: 'Shipment', recordId: shipment.id, kind: 'PHOTO', visibility: ['OFFICE', 'FLOOR'], floorSiteId: shipment.siteId }, idempotencyKey, { clip: false })
  return { ...answer, reminder: NO_FACES_REMINDER }
}

export async function completeBoxPhoto(request: FastifyRequest, shipmentId: string, fileId: string, idempotencyKey?: string) {
  const { context, shipment } = await phoneShipment(request, shipmentId)
  const uploader = siteUploader(request, context.tenantId, shipment)
  // Only a picture this site's floor made of this shipment: any other file is an unknown one.
  const owned = isUuid(fileId) ? await uploader.withClient((db) => db.storedFile.findFirst({ where: { id: fileId, recordType: 'Shipment', recordId: shipment.id, kind: 'PHOTO', ...sharedWithFloorAt(shipment.siteId) }, select: { id: true } })) : null
  if (!owned) throw new NotFoundError('File not found.', 'File non trovato.')
  const file = asFloorFile(await completeUpload(processFiles(), uploader, fileId, idempotencyKey))
  await command(request, { name: TAKEN, idempotencyKey: idempotencyKey ? `${idempotencyKey}.who` : undefined, input: { shipmentId, fileId } }, async (tools) => {
    tools.audit({ action: TAKEN, recordType: 'Shipment', recordId: shipment.id, companyId: shipment.companyId, siteId: shipment.siteId, after: { fileId, deviceId: context.deviceId } })
    return null
  })
  return { file, photos: await uploader.withClient((db) => boxPhotos(db, shipment)) }
}

const TAKEN = 'shipping.boxPhoto'

/** The photos of these shipments that packers took, by file: who took each. The history says it, so a picture that came another way is not one. */
export async function takenPhotos(db: Reader, shipmentIds: readonly string[], since?: Date): Promise<Map<string, string>> {
  if (shipmentIds.length === 0) return new Map()
  const rows = await db.auditLog.findMany({ where: { recordType: 'Shipment', recordId: { in: [...shipmentIds] }, action: TAKEN, ...(since ? { at: { gte: since } } : {}) }, select: { actorId: true, after: true }, orderBy: { at: 'desc' } })
  return new Map(rows.flatMap((row) => { const fileId = (row.after as { fileId?: unknown } | null)?.fileId; return typeof fileId === 'string' ? [[fileId, row.actorId] as const] : [] }))
}

/** A photo the office uses is the office's to remove: shared with the customer, a proof of delivery, on legal hold, or kept until a day. */
const officeUses = (row: { readonly id: string; readonly partyId: string | null; readonly legalHold: boolean; readonly retainUntil: Date | null }, made: ReadonlyMap<string, unknown>, now: Date): boolean =>
  row.partyId !== null || row.legalHold || (row.retainUntil !== null && row.retainUntil > now) || made.has(row.id)

const ROW = { id: true, companyId: true, status: true, availableAt: true, legalHold: true, retainUntil: true, partyId: true } as const

/** The newest photo this person took and can still take back. */
export async function ownLastPhoto(db: Reader, shipment: { readonly id: string; readonly siteId: string }, personId: string, now: Date): Promise<{ readonly id: string } | null> {
  const since = new Date(now.getTime() - BOX_PHOTO_OWN_MS)
  const own = [...(await takenPhotos(db, [shipment.id], since))].flatMap(([fileId, maker]) => (maker === personId ? [fileId] : []))
  if (own.length === 0) return null
  const rows = await db.storedFile.findMany({ where: { id: { in: own }, recordType: 'Shipment', recordId: shipment.id, kind: 'PHOTO', status: 'AVAILABLE', availableAt: { gte: since }, ...sharedWithFloorAt(shipment.siteId) }, select: ROW, orderBy: [{ availableAt: 'desc' }, { id: 'desc' }] })
  const made = await madePapersOf(db, rows.map((row) => row.id))
  const last = rows.find((row) => !officeUses(row, made, now))
  return last ? { id: last.id } : null
}

/** DELETE /floor/packing/:shipmentId/photos/:fileId: its maker, within the hour. The picture leaves the store too. */
export async function takeBackBoxPhoto(request: FastifyRequest, shipmentId: string, fileId: string, idempotencyKey?: string) {
  const { context, system, shipment } = await phoneShipment(request, shipmentId)
  const uploader = siteUploader(request, context.tenantId, shipment)
  const row = isUuid(fileId) ? await uploader.withClient((db) => db.storedFile.findFirst({ where: { id: fileId, recordType: 'Shipment', recordId: shipment.id, kind: 'PHOTO', ...sharedWithFloorAt(shipment.siteId) }, select: ROW })) : null
  if (!row) throw new NotFoundError('Photo not found.', 'Foto non trovata.')
  if (row.status !== 'DELETED') {
    const now = serverClock.now()
    const { maker, uses } = await system.withClient(async (db: Reader) => ({ maker: (await takenPhotos(db, [shipment.id])).get(row.id) ?? null, uses: officeUses(row, await madePapersOf(db, [row.id]), now) }))
    const refusal = photoBackRefusal({ makerId: maker, at: row.availableAt, officeUses: uses }, context.actorId, now)
    if (refusal) throw new DomainError('conflict', BOX_PHOTO_WORDS[refusal], [{ path: `refusal/${refusal}`, message: BOX_PHOTO_WORDS[refusal] }])
    await removePhotos(uploader, [row], { idempotencyKey, reason: 'Taken back by who took it', takenBackById: context.actorId })
  }
  return { photos: await uploader.withClient((db) => boxPhotos(db, shipment)) }
}

export interface PhotoRow {
  readonly id: string
  readonly companyId: string | null
  readonly status: string
}

/** The rows are DELETED in one command, one line of history each; then their pictures and every copy leave the store (platform/files/gone.ts). What the store did not take away, the hourly job tries again (./photo-term.ts). */
export async function removePhotos(caller: CommandCaller, rows: readonly PhotoRow[], how: { readonly idempotencyKey?: string | undefined; readonly reason: string; readonly takenBackById?: string }): Promise<void> {
  await command(caller, { name: 'shipping.removeBoxPhotos', idempotencyKey: how.idempotencyKey, input: { files: rows.map((row) => row.id) } }, async ({ tx, audit, now }) => {
    for (const row of rows) {
      await tx.storedFile.update({ where: { id: row.id }, data: { status: 'DELETED', deletedAt: now }, select: { id: true } })
      audit({ action: 'files.delete', recordType: 'StoredFile', recordId: row.id, companyId: row.companyId, before: { status: row.status }, after: { status: 'DELETED', ...(how.takenBackById ? { takenBackByWorkerId: how.takenBackById } : {}) }, reason: how.reason })
    }
    return null
  })
  await removeContent(processFiles(), caller, rows.map((row) => row.id))
}
