/**
 * ISR v2 RP-2 — reorder settings (board R17). The work is in services/replenishment/rules.service.ts.
 *
 *   GET /api/fulfillment/replenishment/rules?productId=a,b&cursor=&limit=   stored rules, a page
 *   GET /api/fulfillment/replenishment/rules/:productId                      one product (defaults when none stored)
 *   PUT /api/fulfillment/replenishment/rules/:productId                      { expectedUpdatedAt, source?, ...fields }
 *   PUT /api/fulfillment/replenishment/rules                                 { rows: [{ productId, expectedUpdatedAt, ...fields }] }
 *   GET /api/fulfillment/replenishment/old-reorder-points                    points typed on the old Stock page that differ
 *   GET /api/fulfillment/replenishment/automation/rules/:id/on-sku?productId=   one automation rule on one SKU (rule-test.service.ts)
 *   POST /api/fulfillment/replenishment/automation/rules/try                  a rule as it stands in the form, not saved, on all SKUs of now; a look
 *                                                                            that writes nothing (rule-draft-test.service.ts), with the right to save rules
 *   GET  /api/fulfillment/replenishment/automation/state                     the level of all rules, and the last emergency stop
 *   PUT  /api/fulfillment/replenishment/automation/ceiling                   { to, from, acts? } (automation-state.service.ts)
 *   POST /api/fulfillment/replenishment/automation/start-again               { stoppedAt, on: [{ id, level }] }
 *
 * Permissions: the /api/fulfillment/replenishment prefix (view to read, run to save). Who saved comes from the session.
 * A stale token answers 409 STALE_RULE with what is stored now.
 */
import type { FastifyInstance, FastifyReply } from 'fastify'
import { FIELDS } from '@nexus/shared/permissions'
import { sessionActor } from '../lib/auth/request-permission.js'
import { seesPart } from '../lib/auth/sees-money.js'
import { AutomationStateError, readAutomationState, saveCeiling, startAgain } from '../services/replenishment/automation-state.service.js'
import { RuleDraftError, testRuleDraft } from '../services/replenishment/rule-draft-test.service.js'
import { RuleTestError, testRuleOnSku } from '../services/replenishment/rule-test.service.js'
import {
  RuleError, listOldPoints, listRules, parseExpectedUpdatedAt, parseRulePatch, readRule, saveRule, saveRules, type RuleSource,
} from '../services/replenishment/rules.service.js'

const BULK_MAX = 500

function fail(reply: FastifyReply, err: unknown, where: string, log: { error: (o: unknown, m: string) => void }) {
  if (err instanceof RuleError) return reply.code(err.statusCode).send({ ok: false, code: err.code, error: err.message, ...err.details })
  if (err instanceof AutomationStateError) return reply.code(err.statusCode).send({ ok: false, code: err.code, error: err.message })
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

  app.get('/fulfillment/replenishment/old-reorder-points', async (request, reply) => {
    try {
      return await listOldPoints()
    } catch (err) { return fail(reply, err, 'old points', request.log) }
  })

  app.get<{ Params: { id: string }; Querystring: { productId?: string } }>('/fulfillment/replenishment/automation/rules/:id/on-sku', async (request, reply) => {
    try {
      if (!request.query.productId) throw new RuleError(400, 'PRODUCT_REQUIRED', 'Pick a SKU first.')
      return await testRuleOnSku(request.params.id, request.query.productId, seesPart(request, FIELDS.financialsCostsView))
    } catch (err) {
      if (err instanceof RuleTestError) return reply.code(404).send({ ok: false, code: err.code, error: err.message })
      return fail(reply, err, 'test on a SKU', request.log)
    }
  })

  app.post('/fulfillment/replenishment/automation/rules/try', async (request, reply) => {
    try {
      const body = (request.body ?? {}) as Record<string, unknown>
      if (body.domain != null && body.domain !== 'replenishment') return reply.code(400).send({ ok: false, code: 'WRONG_DOMAIN', error: 'This route reaches replenishment rules only.' })
      return await testRuleDraft(body)
    } catch (err) {
      if (err instanceof RuleDraftError) return reply.code(err.statusCode).send({ ok: false, code: err.code, error: err.message, fields: err.fields })
      if (err instanceof RuleTestError) return reply.code(404).send({ ok: false, code: err.code, error: err.message })
      return fail(reply, err, 'test a rule that is not saved', request.log)
    }
  })

  app.get('/fulfillment/replenishment/automation/state', async (request, reply) => {
    try { return await readAutomationState() } catch (err) { return fail(reply, err, 'read the level', request.log) }
  })

  app.put('/fulfillment/replenishment/automation/ceiling', async (request, reply) => {
    try { return await saveCeiling((request.body ?? {}) as { to: unknown; from: unknown; acts?: unknown }, sessionActor(request) ?? null) } catch (err) { return fail(reply, err, 'save the level', request.log) }
  })

  app.post('/fulfillment/replenishment/automation/start-again', async (request, reply) => {
    try { return await startAgain((request.body ?? {}) as { stoppedAt: unknown; on: unknown }, sessionActor(request) ?? null) } catch (err) { return fail(reply, err, 'start again', request.log) }
  })
}
