import type { FastifyRequest } from 'fastify'
import { DomainError, InvalidStateError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { NO_FACES_REMINDER } from '@nexus/factory-domain/production/floornotes/rules'
import { BOX_PHOTO_OWN_MS, BOX_PHOTO_WORDS, photoBackRefusal } from '@nexus/factory-domain/shipping/packing/box-photo'
import { command, type CommandCaller } from '../../../core/command'
import { serverClock } from '../../../core/time'
import { asFloorFile, sharedWithFloorAt } from '../../../platform/files/floor-view'
import { completeUpload, requestUpload } from '../../../platform/files/files'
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
  if (shipment.status !== 'DRAFT' && shipment.status !== 'PACKED') throw new InvalidStateError('This box left already: it takes no photo here.')
  const uploader = siteUploader(request, context.tenantId, shipment)
  if ((await uploader.withClient((db) => boxPhotos(db, shipment))) >= MOST) throw new InvalidStateError(`This shipment holds ${MOST} photos already.`)
  const answer = await requestUpload(processFiles(), uploader, { ...body, companyId: shipment.companyId, recordType: 'Shipment', recordId: shipment.id, kind: 'PHOTO', visibility: ['OFFICE', 'FLOOR'], floorSiteId: shipment.siteId }, idempotencyKey, { clip: false })
  return { ...answer, reminder: NO_FACES_REMINDER }
}

export async function completeBoxPhoto(request: FastifyRequest, shipmentId: string, fileId: string, idempotencyKey?: string) {
  const { context, shipment } = await phoneShipment(request, shipmentId)
  const uploader = siteUploader(request, context.tenantId, shipment)
  // Only a picture this site's floor made of this shipment: any other file is an unknown one.
  const owned = isUuid(fileId) ? await uploader.withClient((db) => db.storedFile.findFirst({ where: { id: fileId, recordType: 'Shipment', recordId: shipment.id, kind: 'PHOTO', ...sharedWithFloorAt(shipment.siteId) }, select: { id: true } })) : null
  if (!owned) throw new NotFoundError('File not found.')
  const file = asFloorFile(await completeUpload(processFiles(), uploader, fileId, idempotencyKey))
  await command(request, { name: TAKEN, idempotencyKey: idempotencyKey ? `${idempotencyKey}.who` : undefined, input: { shipmentId, fileId } }, async (tools) => {
    tools.audit({ action: TAKEN, recordType: 'Shipment', recordId: shipment.id, companyId: shipment.companyId, siteId: shipment.siteId, after: { fileId, deviceId: context.deviceId } })
    return null
  })
  return { file, photos: await uploader.withClient((db) => boxPhotos(db, shipment)) }
}

const TAKEN = 'shipping.boxPhoto'

/** Who took the photos of this box, by file: the history says it. */
async function makersOf(db: Reader, shipmentId: string, since: Date): Promise<Map<string, string>> {
  const rows = await db.auditLog.findMany({ where: { recordType: 'Shipment', recordId: shipmentId, action: TAKEN, at: { gte: since } }, select: { actorId: true, after: true }, orderBy: { at: 'desc' }, take: MOST * 2 })
  return new Map(rows.flatMap((row) => { const fileId = (row.after as { fileId?: unknown } | null)?.fileId; return typeof fileId === 'string' ? [[fileId, row.actorId] as const] : [] }))
}

/** The newest photo this person took and can still take back. */
export async function ownLastPhoto(db: Reader, shipment: { readonly id: string; readonly siteId: string }, personId: string, now: Date): Promise<{ readonly id: string } | null> {
  const since = new Date(now.getTime() - BOX_PHOTO_OWN_MS)
  const makers = await makersOf(db, shipment.id, since)
  const own = [...makers].flatMap(([fileId, maker]) => (maker === personId ? [fileId] : []))
  if (own.length === 0) return null
  return db.storedFile.findFirst({ where: { id: { in: own }, recordType: 'Shipment', recordId: shipment.id, kind: 'PHOTO', status: 'AVAILABLE', availableAt: { gte: since }, ...sharedWithFloorAt(shipment.siteId) }, select: { id: true }, orderBy: [{ availableAt: 'desc' }, { id: 'desc' }] })
}

/** DELETE /floor/packing/:shipmentId/photos/:fileId: its maker, within the hour. The picture leaves the store too. */
export async function takeBackBoxPhoto(request: FastifyRequest, shipmentId: string, fileId: string, idempotencyKey?: string) {
  const { context, system, shipment } = await phoneShipment(request, shipmentId)
  const uploader = siteUploader(request, context.tenantId, shipment)
  const row = isUuid(fileId) ? await uploader.withClient((db) => db.storedFile.findFirst({ where: { id: fileId, recordType: 'Shipment', recordId: shipment.id, kind: 'PHOTO', ...sharedWithFloorAt(shipment.siteId) }, select: { id: true, companyId: true, status: true, availableAt: true, storeAccountId: true, storageKey: true, legalHold: true, retainUntil: true, partyId: true } })) : null
  if (!row) throw new NotFoundError('Photo not found.')
  if (row.status !== 'DELETED') {
    const maker = (await system.withClient((db: Reader) => makersOf(db, shipment.id, new Date(0)))).get(row.id) ?? null
    const refusal = photoBackRefusal({ makerId: maker, at: row.availableAt }, context.actorId, serverClock.now())
    if (refusal) throw new DomainError('conflict', BOX_PHOTO_WORDS[refusal], [{ path: `refusal/${refusal}`, message: BOX_PHOTO_WORDS[refusal] }])
    await removePhotos(uploader, [row], { idempotencyKey, reason: 'Taken back by who took it', takenBackById: context.actorId })
  }
  return { photos: await uploader.withClient((db) => boxPhotos(db, shipment)) }
}

export interface PhotoRow {
  readonly id: string
  readonly companyId: string | null
  readonly status: string
  readonly storeAccountId: string
  readonly storageKey: string
  readonly legalHold: boolean
  readonly retainUntil: Date | null
}

/** The rows are DELETED in one command, one line of history each; then their pictures leave the store (best effort: a deleted row is gone for everybody). */
export async function removePhotos(caller: CommandCaller, rows: readonly PhotoRow[], how: { readonly idempotencyKey?: string | undefined; readonly reason: string; readonly takenBackById?: string }): Promise<void> {
  await command(caller, { name: 'shipping.removeBoxPhotos', idempotencyKey: how.idempotencyKey, input: { files: rows.map((row) => row.id) } }, async ({ tx, audit, now }) => {
    for (const row of rows) {
      await tx.storedFile.update({ where: { id: row.id }, data: { status: 'DELETED', deletedAt: now }, select: { id: true } })
      audit({ action: 'files.delete', recordType: 'StoredFile', recordId: row.id, companyId: row.companyId, before: { status: row.status }, after: { status: 'DELETED', ...(how.takenBackById ? { takenBackByWorkerId: how.takenBackById } : {}) }, reason: how.reason })
    }
    return null
  })
  const files = processFiles()
  for (const row of rows) await files.storage.remove(caller, row.storeAccountId, { key: row.storageKey, legalHold: row.legalHold, retainUntil: row.retainUntil }, serverClock.now()).catch(() => undefined)
}
