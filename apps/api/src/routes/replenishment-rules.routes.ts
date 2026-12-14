/**
 * ISR v2 RP-2 — reorder settings (board R17). The work is in services/replenishment/rules.service.ts.
 *
 *   GET /api/fulfillment/replenishment/rules?productId=a,b&cursor=&limit=   stored rules, a page
 *   GET /api/fulfillment/replenishment/rules/:productId                      one product (defaults when none stored)
 *   PUT /api/fulfillment/replenishment/rules/:productId                      { expectedUpdatedAt, source?, ...fields }
 *   PUT /api/fulfillment/replenishment/rules                                 { rows: [{ productId, expectedUpdatedAt, ...fields }] }
 *
 * Permissions: the /api/fulfillment/replenishment prefix (view to read, run to save). Who saved comes from the session.
 * A stale token answers 409 STALE_RULE with what is stored now.
 */
import type { FastifyInstance, FastifyReply } from 'fastify'
import { sessionActor } from '../lib/auth/request-permission.js'
import {
  RuleError, listRules, parseExpectedUpdatedAt, parseRulePatch, readRule, saveRule, saveRules, type RuleSource,
} from '../services/replenishment/rules.service.js'

const BULK_MAX = 500

function fail(reply: FastifyReply, err: unknown, where: string, log: { error: (o: unknown, m: string) => void }) {
  if (err instanceof RuleError) return reply.code(err.statusCode).send({ ok: false, code: err.code, error: err.message, ...err.details })
  log.error({ err }, `[replenishment/rules] ${where} failed`)
  return reply.code(500).send({ ok: false, code: 'RULES_FAILED', error: err instanceof Error ? err.message.slice(0, 400) : String(err) })
}

export default async function replenishmentRulesRoutes(app: FastifyInstance) {
  app.get('/fulfillment/replenishment/rules', async (request, reply) => {
    try {
      const q = request.query as { productId?: string; cursor?: string; limit?: string }
      const productIds = q.productId ? q.productId.split(',').map((s) => s.trim()).filter(Boolean).slice(0, BULK_MAX) : undefined
      return await listRules({ productIds, cursor: q.cursor || null, limit: q.limit ? Number(q.limit) : undefined })
    } catch (err) { return fail(reply, err, 'list', request.log) }
  })

  app.get<{ Params: { productId: string } }>('/fulfillment/replenishment/rules/:productId', async (request, reply) => {
    try {
      return await readRule(request.params.productId)
    } catch (err) { return fail(reply, err, 'read', request.log) }
  })

  app.put<{ Params: { productId: string } }>('/fulfillment/replenishment/rules/:productId', async (request, reply) => {
    try {
      const body = (request.body ?? {}) as Record<string, unknown>
      const { expectedUpdatedAt, source, ...fields } = body
      if (!('expectedUpdatedAt' in body)) parseExpectedUpdatedAt(undefined)
      const src: RuleSource = source === 'insights-eoq' ? 'insights-eoq' : 'page'
      const r = await saveRule({
        productId: request.params.productId,
        patch: parseRulePatch(fields),
        expectedUpdatedAt: parseExpectedUpdatedAt(expectedUpdatedAt),
        actor: sessionActor(request) ?? null,
        source: src,
      })
      return { ok: true, ...r }
    } catch (err) { return fail(reply, err, 'save', request.log) }
  })

  app.put('/fulfillment/replenishment/rules', async (request, reply) => {
    try {
      const rows = (request.body as { rows?: unknown })?.rows
      if (!Array.isArray(rows) || rows.length === 0) throw new RuleError(400, 'ROWS_REQUIRED', 'rows[] is required.')
      if (rows.length > BULK_MAX) throw new RuleError(400, 'TOO_MANY_ROWS', `At most ${BULK_MAX} products per save.`)
      const r = await saveRules({ rows: rows as never, actor: sessionActor(request) ?? null })
      return { ok: r.notSaved.length === 0, ...r }
    } catch (err) { return fail(reply, err, 'bulk save', request.log) }
  })
}
