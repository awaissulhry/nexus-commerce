import type { FastifyRequest } from 'fastify'
import { InvalidStateError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { NO_FACES_REMINDER } from '@nexus/factory-domain/production/floornotes/rules'
import { asFloorFile, sharedWithFloorAt } from '../../../platform/files/floor-view'
import { completeUpload, requestUpload } from '../../../platform/files/files'
import { processFiles } from '../../../platform/files/service'
import { siteUploader } from '../../production/floornotes/notes'
import { boxPhotos } from './baskets'
import { phoneShipment } from './read'

/**
 * A photo of the packed box: the proof when somebody says "it was not in". A picture of the Shipment for the office and the site's floor,
 * sent straight to the file store and confirmed here, through the tenant's system caller that may do exactly that at the shipment's site.
 * The customer sees it only when the office shares it.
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
  return { file, photos: await uploader.withClient((db) => boxPhotos(db, shipment)) }
}
