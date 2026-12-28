/**
 * The papers of a delivery: a file from the computer or the phone, and taking one off (services/supply/inbound-files.ts).
 *
 *   POST   /api/fulfillment/inbound/:id/attachments/upload?kind=INVOICE|PACKING|CUSTOMS|ASN|PHOTO|OTHER   multipart, one file
 *   DELETE /api/fulfillment/inbound/:id/attachments/:fileId
 *
 * A link to a file elsewhere is added by POST …/attachments (routes/fulfillment.routes.ts).
 */
import type { FastifyPluginAsync } from 'fastify'
import { sessionActor } from '../lib/auth/request-permission.js'
import { BuyingError } from '../services/buying/buying-error.js'
import { buying, maySeeSupplierMoney } from '../services/buying/buying-routes.js'
import { DELIVERY_FILE_MAX_BYTES, FILE_TOO_BIG, addDeliveryFile, removeDeliveryFile } from '../services/supply/inbound-files.js'

type Upload = { file: (options: { limits: { fileSize: number } }) => Promise<{ filename: string; mimetype: string; toBuffer: () => Promise<Buffer> } | undefined> }

const inboundFilesRoutes: FastifyPluginAsync = async (fastify) => {
  fastify.post<{ Params: { id: string }; Querystring: { kind?: string } }>('/fulfillment/inbound/:id/attachments/upload', async (request, reply) => buying(reply, async () => {
    if (!request.isMultipart?.()) throw new BuyingError('BAD_INPUT', 'Choose a file first.', 400)
    const file = await (request as unknown as Upload).file({ limits: { fileSize: DELIVERY_FILE_MAX_BYTES } })
    if (!file) throw new BuyingError('BAD_INPUT', 'Choose a file first.', 400)
    const bytes = await file.toBuffer().catch(() => { throw new BuyingError('TOO_BIG', FILE_TOO_BIG, 413) })
    return addDeliveryFile(request.params.id, { bytes, name: file.filename, mime: file.mimetype }, request.query.kind, sessionActor(request) ?? null)
  }))
  fastify.delete<{ Params: { id: string; fileId: string } }>('/fulfillment/inbound/:id/attachments/:fileId', async (request, reply) => buying(reply, async () =>
    removeDeliveryFile(request.params.id, request.params.fileId, { mayMoney: await maySeeSupplierMoney(request), actor: sessionActor(request) ?? null })))
}
export default inboundFilesRoutes
