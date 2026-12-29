/**
 * The papers of a delivery: a file from the computer or the phone, and taking one off (services/supply/inbound-files.ts). And one claim to
 * the supplier for many pieces of Quality check (services/supply/inbound-claim-many.ts).
 *
 *   POST   /api/fulfillment/inbound/:id/attachments/upload?kind=INVOICE|PACKING|CUSTOMS|ASN|PHOTO|OTHER   multipart, one file
 *   DELETE /api/fulfillment/inbound/:id/attachments/:fileId
 *   POST   /api/fulfillment/inbound/qc-claim   { lines: [{ shipmentId, itemId, from, quantity, expectedQuantity }], reason, idempotencyKey }
 *          → { claims, refused }: one claim for each delivery, or why there is none. 409 when none was made. Nothing is sent to anybody
 *
 * A link to a file elsewhere is added by POST …/attachments (routes/fulfillment.routes.ts).
 */
import type { FastifyPluginAsync } from 'fastify'
import { sessionActor } from '../lib/auth/request-permission.js'
import { BuyingError } from '../services/buying/buying-error.js'
import { buying, maySeeSupplierMoney } from '../services/buying/buying-routes.js'
import { ClaimInputError, claimAsksOf, claimMany } from '../services/supply/inbound-claim-many.js'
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
  fastify.post<{ Body: { lines?: unknown; reason?: unknown; idempotencyKey?: unknown } }>('/fulfillment/inbound/qc-claim', async (request, reply) => buying(reply, async () => {
    const { lines, reason, idempotencyKey } = request.body ?? {}
    const words = typeof reason === 'string' ? reason.trim().slice(0, 1000) : ''
    if (!words) throw new BuyingError('BAD_INPUT', 'Say what is wrong with the pieces.', 400)
    if (typeof idempotencyKey !== 'string' || !idempotencyKey.trim() || idempotencyKey.length > 120) throw new BuyingError('BAD_INPUT', 'idempotencyKey is missing.', 400)
    let asks
    try { asks = claimAsksOf(lines) } catch (error) { if (error instanceof ClaimInputError) throw new BuyingError('BAD_INPUT', error.message, 400); throw error }
    const answer = await claimMany({ lines: asks, reason: words, key: idempotencyKey.trim(), actor: sessionActor(request) ?? null })
    if (answer.claims.length === 0) return reply.code(409).send({ error: answer.refused.map((r) => r.error).join(' '), code: answer.refused[0]?.code ?? 'NOTHING', ...answer })
    return answer
  }))
}
export default inboundFilesRoutes
