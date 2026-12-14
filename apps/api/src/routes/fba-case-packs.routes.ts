/**
 * FBA v3 FB-9 — case-pack templates and the carton/pallet plan (boards F51, F40, F52).
 * Permission: `/api/fba/case-packs` → read `inventory.view`, write `inventory.adjust` (the Matrix Case pop-up's own
 * permission; the plan is a read). Zero database calls here (check-route-prisma-ratchet): parse, call the services.
 *
 *   GET  /fba/case-packs?productIds=a,b                      → { casePacks: CasePackView[] }
 *   PUT  /fba/case-packs/:productId          (Idempotency-Key) { unitsPerCase, lengthCm, widthCm, heightCm, weightKg,
 *                                                              copiedFromProductId? } → { ok, noop, casePack }
 *   POST /fba/case-packs/:productId/weighed  (Idempotency-Key) { weightKg } → { ok, caseSizeId, weightKg, weightVerifiedAt }
 *   POST /fba/case-packs/plan                                 { lines: [{ productId, units, packingGroupId? }], mixedBox? }
 *                                                              → CartonPlan (writes nothing)
 *   400 { ok: false, code, error } · 404 NOT_FOUND
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { mixedBoxProblem, type FbaMixedBox } from '@nexus/shared/fba-send'
import { sessionActor } from '../lib/auth/request-permission.js'
import { CasePackError, parseCartonLines, planCartons, readCasePacks } from '../services/fba-inbound/case-packs.service.js'
import { setCaseTemplate, verifyCaseWeight } from '../services/stock/stock-cases.service.js'

const TEMPLATE_KEYS = ['unitsPerCase', 'lengthCm', 'widthCm', 'heightCm', 'weightKg'] as const

/** A number as sent: a number or a numeric string; anything else NaN (the service refuses it). */
function numberOf(raw: unknown): number {
  if (typeof raw === 'number') return raw
  if (typeof raw === 'string' && raw.trim() !== '') return Number(raw.trim())
  return Number.NaN
}

const actorOf = (request: FastifyRequest) => sessionActor(request) ?? 'fba-case-pack'
const productIdOf = (request: FastifyRequest) => (request.params as { productId: string }).productId

function fail(reply: FastifyReply, error: unknown) {
  if (error instanceof CasePackError) return reply.code(400).send({ ok: false, code: error.code, error: error.message })
  reply.request.log.error({ route: reply.request.routeOptions.url, message: error instanceof Error ? error.message : String(error) }, '[fba-case-packs] failed')
  return reply.code(500).send({ ok: false, code: 'FAILED', error: error instanceof Error ? error.message.slice(0, 400) : String(error) })
}

function parseMixedBox(raw: unknown): FbaMixedBox | null | 'invalid' {
  if (raw === undefined || raw === null) return null
  const r = raw as Record<string, unknown>
  const box = { lengthCm: numberOf(r.lengthCm), widthCm: numberOf(r.widthCm), heightCm: numberOf(r.heightCm), emptyKg: numberOf(r.emptyKg), maxKg: numberOf(r.maxKg) }
  return mixedBoxProblem(box) ? 'invalid' : box
}

export default async function fbaCasePacksRoutes(app: FastifyInstance) {
  app.get('/fba/case-packs', async (request, reply) => {
    const q = (request.query ?? {}) as Record<string, unknown>
    const ids = typeof q.productIds === 'string' ? q.productIds.split(',').map((id) => id.trim()).filter(Boolean) : []
    if (ids.length === 0) return reply.code(400).send({ ok: false, code: 'MISSING_FIELDS', error: '`productIds` must name 1 or more product ids' })
    try {
      return { casePacks: await readCasePacks(ids) }
    } catch (error) {
      return fail(reply, error)
    }
  })

  app.put('/fba/case-packs/:productId', async (request, reply) => {
    const b = (request.body ?? {}) as Record<string, unknown>
    const missing = TEMPLATE_KEYS.filter((key) => b[key] === undefined || b[key] === null)
    if (missing.length) return reply.code(400).send({ ok: false, code: 'MISSING_FIELDS', error: `A template needs ${missing.join(', ')}` })
    const copied = b.copiedFromProductId
    if (copied !== undefined && copied !== null && (typeof copied !== 'string' || copied.trim() === '')) {
      return reply.code(400).send({ ok: false, code: 'INVALID_TEMPLATE', error: '`copiedFromProductId` must be a product id or null' })
    }
    try {
      const productId = productIdOf(request)
      const saved = await setCaseTemplate({
        productId,
        unitsPerCase: numberOf(b.unitsPerCase), lengthCm: numberOf(b.lengthCm), widthCm: numberOf(b.widthCm), heightCm: numberOf(b.heightCm), weightKg: numberOf(b.weightKg),
        copiedFromProductId: typeof copied === 'string' ? copied.trim() : null,
        actor: actorOf(request), userId: request.authUser?.id ?? null,
      })
      if ('code' in saved) return reply.code(saved.code === 'NOT_FOUND' ? 404 : 400).send(saved)
      const [casePack] = await readCasePacks([productId])
      return { ok: true, noop: saved.noop, casePack }
    } catch (error) {
      return fail(reply, error)
    }
  })

  app.post('/fba/case-packs/:productId/weighed', async (request, reply) => {
    const b = (request.body ?? {}) as Record<string, unknown>
    if (b.weightKg === undefined || b.weightKg === null) return reply.code(400).send({ ok: false, code: 'MISSING_FIELDS', error: 'Send the weighed `weightKg`' })
    try {
      const done = await verifyCaseWeight({ productId: productIdOf(request), weightKg: numberOf(b.weightKg), actor: actorOf(request), userId: request.authUser?.id ?? null })
      if ('code' in done) return reply.code(done.code === 'NOT_FOUND' ? 404 : 400).send(done)
      return done
    } catch (error) {
      return fail(reply, error)
    }
  })

  app.post('/fba/case-packs/plan', async (request, reply) => {
    const b = (request.body ?? {}) as Record<string, unknown>
    const mixedBox = parseMixedBox(b.mixedBox)
    if (mixedBox === 'invalid') return reply.code(400).send({ ok: false, code: 'INVALID_BOX', error: 'The mixed box must be at most 63.5 cm a side and 23 kg' })
    try {
      return await planCartons(parseCartonLines(b.lines), mixedBox)
    } catch (error) {
      return fail(reply, error)
    }
  })
}
