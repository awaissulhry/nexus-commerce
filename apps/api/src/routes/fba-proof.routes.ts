/**
 * FBA v3 FB-14 — the proof an FBA send keeps (boards design/fba-v3/F57 "Kept proof", F59 states). Nothing here calls
 * Amazon or writes an FBA quantity. Zero database calls (check-route-prisma-ratchet): parse, call
 * services/fba-automation/proof-files.service.ts, map a thrown FbaProofError to `{ ok: false, code, error }`.
 *
 *   GET    /api/fba/inbound/plans/:planId/proof?shipmentId=&boxRef=&kind=&includeDeleted=1
 *          → 200 FbaProofListAnswer · 404 NOT_FOUND (no plan) · 400 REFUSED (a wrong kind)
 *   POST   /api/fba/inbound/plans/:planId/proof   (Idempotency-Key)
 *          multipart/form-data: the fields (kind, shipmentId?, boxRef?, productId?, takenAt?, note?, weightGrams?) BEFORE
 *          one file part "file"; or JSON { kind: 'SCALE_WEIGHT', weightGrams, … } for a scale reading without a photo.
 *          → 201 { proof, duplicate: false } · 200 { proof, duplicate: true } (the same bytes already kept on this plan)
 *          · 400 REFUSED · 404 NOT_FOUND · 413 TOO_LARGE · 503 STORAGE_OFF
 *   GET    /api/fba/inbound/proof/:id             → 200 FbaProofFileView (with its served url) · 404
 *   DELETE /api/fba/inbound/proof/:id             (Idempotency-Key) { reason? } → 200 the row, soft-deleted
 *          · 403 FORBIDDEN (no signed-in person) · 404 · 409 HELD (a claim needs it) · 409 DELETED (someone deleted it first)
 *
 * Permission: under `/api/fba/inbound` → `inbound.manage` read and write (permissions-manifest.ts, no change), like every
 * FBA send route. Who = the session user, never a body field.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type { FbaAutoActor } from '../services/fba-automation/common.js'
import {
  FbaProofError, addProof, deleteProof, listProof, readProof, type FbaProofAddInput,
} from '../services/fba-automation/proof-files.service.js'

function actorOf(request: FastifyRequest): FbaAutoActor {
  const user = request.authUser
  return { actor: user?.email ?? user?.id ?? 'fba-proof', userId: user?.id ?? null }
}

async function answer<T>(reply: FastifyReply, work: () => Promise<T>, status: (value: T) => number = () => 200) {
  try {
    const value = await work()
    return reply.code(status(value)).send(value)
  } catch (error) {
    if (error instanceof FbaProofError) return reply.code(error.httpStatus).send({ ok: false, code: error.code, error: error.message })
    // Never log a request body or a file: only the route and the message.
    reply.request.log.error({ route: reply.request.routeOptions.url, message: error instanceof Error ? error.message : String(error) }, '[fba-proof] failed')
    return reply.code(500).send({ ok: false, code: 'FAILED', error: error instanceof Error ? error.message.slice(0, 400) : String(error) })
  }
}

const FIELDS = ['kind', 'shipmentId', 'boxRef', 'productId', 'takenAt', 'note', 'weightGrams'] as const

/** The add input from a multipart form (fields before the file) or a JSON body. */
async function addInputOf(request: FastifyRequest): Promise<FbaProofAddInput> {
  if (!request.isMultipart()) {
    const body = (request.body ?? {}) as Record<string, unknown>
    return Object.fromEntries(FIELDS.map((name) => [name, body[name]])) as FbaProofAddInput
  }
  let part: Awaited<ReturnType<FastifyRequest['file']>>
  try {
    part = await request.file()
  } catch {
    throw new FbaProofError('REFUSED', 'Send a multipart form with one file part named "file"')
  }
  if (!part) throw new FbaProofError('REFUSED', 'Send a multipart form with one file part named "file"')
  if (part.fieldname !== 'file') throw new FbaProofError('REFUSED', 'The file part is named "file"')
  const input: Record<string, unknown> = {}
  for (const name of FIELDS) {
    const field = part.fields[name]
    const one = Array.isArray(field) ? field[0] : field
    if (one && one.type === 'field') input[name] = one.value
  }
  let buffer: Buffer
  try {
    buffer = await part.toBuffer()
  } catch {
    throw new FbaProofError('TOO_LARGE', 'The file is larger than this server takes')
  }
  return { ...input, file: { buffer, filename: part.filename || null, mime: part.mimetype || null } }
}

export default async function fbaProofRoutes(app: FastifyInstance) {
  app.get('/fba/inbound/plans/:planId/proof', async (request, reply) => {
    const { planId } = request.params as { planId: string }
    return answer(reply, () => listProof(planId, request.query as Record<string, unknown>))
  })

  app.post('/fba/inbound/plans/:planId/proof', async (request, reply) => {
    const { planId } = request.params as { planId: string }
    return answer(reply, async () => addProof(planId, await addInputOf(request), actorOf(request)), (added) => (added.duplicate ? 200 : 201))
  })

  app.get('/fba/inbound/proof/:id', async (request, reply) => {
    const { id } = request.params as { id: string }
    return answer(reply, () => readProof(id))
  })

  app.delete('/fba/inbound/proof/:id', async (request, reply) => {
    const { id } = request.params as { id: string }
    return answer(reply, () => deleteProof(id, (request.body ?? {}) as { reason?: unknown }, actorOf(request)))
  })
}
