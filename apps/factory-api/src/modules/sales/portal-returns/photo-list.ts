import type { FastifyInstance, FastifyRequest } from 'fastify'
import { systemCallerOf } from '../../../platform/files/files'
import { smallAddresses } from '../../product/images/small-pictures'
import { ownersOf, removedFactsOf } from '../file-acts/acts'
import { caseChangeRefusal, FILE_ACT_REFUSALS, portalPutBackRefusal } from '../file-acts/rules'
import { LISTED_PHOTO, photoItems, photoRecordOf } from '../returns/photo-list'
import { portalReader } from './access'
import { heldReturn } from './portal'
import { sharedFilesOf } from './store'

/**
 * s4 (N30): the customer's twin of returns/photo-list.ts — the photos of one row of its return (or of the whole request) as the photos
 * window lists them:
 *
 *   GET /portal/returns/:returnId/photos?lineId=   the customer's own return only (heldReturn: else "Return not found."); the photos
 *                                                 shared with it, past the content wall (store sharedFilesOf), live and taken out. It
 *                                                 takes out its own photos and puts back what its own side took out, while the factory
 *                                                 has not decided (file-acts/rules.ts: the routes POST /portal/files/:fileId/remove |
 *                                                 put-back refuse the same, in the same words). The factory is never a name.
 */
const UPLOAD_HELD = { en: 'Your access does not send files.', it: 'Il vostro accesso non invia file.' }
/** Not this customer's, as far as is known: its photos from before this rule have no row that says who sent them. */
const FACTORY_PHOTO = { en: 'Ask the factory to remove this photo.', it: 'Chiedete alla fabbrica di rimuovere questa foto.' }

export async function portalReturnPhotoList(app: FastifyInstance, request: FastifyRequest, returnId: string, query: { readonly lineId?: string | undefined }) {
  const reader = portalReader(app, request)
  const { partyId } = reader.place
  const rma = await heldReturn(reader, returnId)
  const read = await reader.inTenant(async (db) => {
    const record = await photoRecordOf(db, rma.id, query.lineId)
    const idsOf = async (status: 'AVAILABLE' | 'REMOVED') => (await sharedFilesOf(db, partyId, [record], status)).filter((file) => file.kind === 'PHOTO').map((file) => file.id)
    const live = await idsOf('AVAILABLE')
    const out = await idsOf('REMOVED')
    const rows = live.length + out.length ? await db.storedFile.findMany({ where: { id: { in: [...live, ...out] } }, select: LISTED_PHOTO }) : []
    return { live, rows, owners: await ownersOf(db, rows), facts: await removedFactsOf(db, 'portal', partyId, rows.filter((row) => out.includes(row.id))) }
  })
  const decided = caseChangeRefusal('portal', { kind: 'RETURN', status: rma.status })
  const small = read.rows.length ? await smallAddresses(systemCallerOf(request)(reader.session.tenantId), read.rows) : new Map<string, { url: string; expiresAt: string }>()
  return {
    photos: photoItems(read.rows, read.live, read.facts, small, (photo, removedBy) => {
      if (!reader.mayUpload) return UPLOAD_HELD
      if (decided) return FILE_ACT_REFUSALS[decided]
      const owner = read.owners.get(photo.id)
      if (removedBy && portalPutBackRefusal(removedBy)) return FILE_ACT_REFUSALS.FACTORY_REMOVED
      return owner?.side === 'CUSTOMER' && owner.partyId === partyId ? null : FACTORY_PHOTO
    }),
  }
}
