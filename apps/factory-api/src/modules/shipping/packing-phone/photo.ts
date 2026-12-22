import type { FastifyRequest } from 'fastify'
import { DomainError, InvalidStateError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { NO_FACES_REMINDER } from '@nexus/factory-domain/production/floornotes/rules'
import { BOX_PHOTO_OWN_MS, BOX_PHOTO_WORDS, photoBackRefusal } from '@nexus/factory-domain/shipping/packing/box-photo'
import { command, type CommandCaller } from '../../../core/command'
import { serverClock } from '../../../core/time'
import { asFloorFile, sharedWithFloorAt } from '../../../platform/files/floor-view'
import { completeUpload, requestUpload } from '../../../platform/files/files'
import { madePapersOf } from '../../../platform/files/made'
import { processFiles } from '../../../platform/files/service'
import { smallKeyOf } from '../../../platform/files/thumbs/small'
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

/** The photos of these shipments that packers took, by file: who took each. The history says it, so a picture that came another way is not one. */
export async function takenPhotos(db: Reader, shipmentIds: readonly string[], since?: Date): Promise<Map<string, string>> {
  if (shipmentIds.length === 0) return new Map()
  const rows = await db.auditLog.findMany({ where: { recordType: 'Shipment', recordId: { in: [...shipmentIds] }, action: TAKEN, ...(since ? { at: { gte: since } } : {}) }, select: { actorId: true, after: true }, orderBy: { at: 'desc' } })
  return new Map(rows.flatMap((row) => { const fileId = (row.after as { fileId?: unknown } | null)?.fileId; return typeof fileId === 'string' ? [[fileId, row.actorId] as const] : [] }))
}

/** A photo the office uses is the office's to remove: shared with the customer, a proof of delivery, on legal hold, or kept until a day. */
const officeUses = (row: { readonly id: string; readonly partyId: string | null; readonly legalHold: boolean; readonly retainUntil: Date | null }, made: ReadonlyMap<string, unknown>, now: Date): boolean =>
  row.partyId !== null || row.legalHold || (row.retainUntil !== null && row.retainUntil > now) || made.has(row.id)

const ROW = { id: true, companyId: true, status: true, availableAt: true, storeAccountId: true, storageKey: true, thumbnailKey: true, legalHold: true, retainUntil: true, partyId: true } as const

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
  if (!row) throw new NotFoundError('Photo not found.')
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
  readonly storeAccountId: string
  readonly storageKey: string
  readonly thumbnailKey: string | null
  readonly legalHold: boolean
  readonly retainUntil: Date | null
}

/** The rows are DELETED in one command, one line of history each; then their pictures leave the store. What the store did not take away, the hourly job tries again (./photo-term.ts). */
export async function removePhotos(caller: CommandCaller, rows: readonly PhotoRow[], how: { readonly idempotencyKey?: string | undefined; readonly reason: string; readonly takenBackById?: string }): Promise<void> {
  // The copies are read as the row is deleted: one made a moment ago is known then, and none is made after.
  const copies = new Map<string, string | null>()
  await command(caller, { name: 'shipping.removeBoxPhotos', idempotencyKey: how.idempotencyKey, input: { files: rows.map((row) => row.id) } }, async ({ tx, audit, now }) => {
    for (const row of rows) {
      const gone = await tx.storedFile.update({ where: { id: row.id }, data: { status: 'DELETED', deletedAt: now }, select: { thumbnailKey: true } })
      copies.set(row.id, gone.thumbnailKey)
      audit({ action: 'files.delete', recordType: 'StoredFile', recordId: row.id, companyId: row.companyId, before: { status: row.status }, after: { status: 'DELETED', ...(how.takenBackById ? { takenBackByWorkerId: how.takenBackById } : {}) }, reason: how.reason })
    }
    return null
  })
  await emptyStoreOf(caller, rows.map((row) => ({ ...row, thumbnailKey: copies.get(row.id) ?? row.thumbnailKey })))
}

/** The history's word that nothing of a deleted photo is in the store any more. */
export const LEFT_STORE = 'files.leftStore'

/**
 * Takes everything of these deleted photos out of the store: the original, the copy without its data and that copy's small preview, each of them
 * shows the label. Only when all three are gone the history says so; how many are left.
 */
export async function emptyStoreOf(caller: CommandCaller, rows: readonly PhotoRow[]): Promise<number> {
  const files = processFiles()
  const now = serverClock.now()
  const gone: PhotoRow[] = []
  for (const row of rows) {
    const keys = [row.storageKey, ...(row.thumbnailKey ? [row.thumbnailKey, smallKeyOf(row.thumbnailKey)] : [])]
    const answers = await Promise.allSettled(keys.map((key) => files.storage.remove(caller, row.storeAccountId, { key, legalHold: row.legalHold, retainUntil: row.retainUntil }, now)))
    if (answers.every((answer) => answer.status === 'fulfilled')) gone.push(row)
  }
  if (gone.length > 0) {
    await command(caller, { name: 'shipping.boxPhotosLeftStore', input: { files: gone.map((row) => row.id) } }, async ({ audit }) => {
      for (const row of gone) audit({ action: LEFT_STORE, recordType: 'StoredFile', recordId: row.id, companyId: row.companyId, after: { copies: row.thumbnailKey ? 3 : 1 } })
      return null
    })
  }
  return rows.length - gone.length
}
