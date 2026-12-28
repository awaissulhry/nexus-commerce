/**
 * W7.4 — Bulk-ops AutomationRule CRUD routes.
 *
 * /api/bulk-automation-rules — scoped to domain='bulk-operations'.
 * Distinct from the /api/replenishment/automation-rules surface
 * (fulfillment.routes.ts) because:
 *   - the W7.5 visual builder lives at /bulk-operations/automation
 *     and shouldn't fan into a domain-mixed list
 *   - bulk-ops rules carry a different valid trigger set
 *     (BULK_OPS_TRIGGERS) — the create / update path validates
 *     against that whitelist
 *
 * The two surfaces share AutomationRule + AutomationRuleExecution
 * tables — `domain` is the discriminator. The W4 evaluator already
 * filters by domain so a bulk-ops rule never fires on the
 * replenishment cron and vice versa.
 */

import type { FastifyPluginAsync } from 'fastify'
import prisma from '../db.js'
import { bulkActorOf } from '../services/bulk-action-actor.js'
import { logger } from '../utils/logger.js'
import {
  BULK_OPS_TRIGGERS,
  BULK_OPS_ACTION_TYPES,
  OLD_BURST_TRIGGER,
  OLD_BURST_WORDS,
  ruleLiveChanges,
} from '../services/automation/bulk-ops-actions.js'
import { permissionCheckerFor } from './studio-matrix.routes.js'
import { listBulkRuleRuns, RULE_RUN_STATUSES } from '../services/automation/bulk-rule-runs.js'
import { createBulkRule, updateBulkRule } from '../services/automation/bulk-rule-save.js'
import { tryBulkRule, tryContext, trySources } from '../services/automation/bulk-rule-try.js'
import { PRICE_EDIT_PERMISSION, PRICE_EDIT_REFUSAL } from '../services/master-price.service.js'
import {
  validateConditions,
  type ConditionsPayload,
} from '../services/automation/conditions-tree.js'
import {
  evaluateRule,
} from '../services/automation-rule.service.js'

const DOMAIN = 'bulk-operations'

/** A rule with the old name of "Many bulk jobs fail" never runs, so it is never shown as on. */
const asItRuns = <R extends { trigger: string; enabled: boolean }>(rule: R): R => (rule.trigger === OLD_BURST_TRIGGER ? { ...rule, enabled: false } : rule)

const TRIGGER_SET = new Set<string>(BULK_OPS_TRIGGERS)
const ACTION_SET = new Set<string>(BULK_OPS_ACTION_TYPES)

interface CreateBody {
  name?: string
  description?: string | null
  trigger?: string
  conditions?: unknown
  actions?: unknown
  enabled?: boolean
  dryRun?: boolean
  maxExecutionsPerDay?: number | null
  maxValueCentsEur?: number | null
  createdBy?: string | null
}

interface DryRunBody {
  trigger?: string
  conditions?: unknown
  actions?: unknown
  context?: Record<string, unknown>
}

function validateActions(actions: unknown): { ok: boolean; error?: string } {
  if (actions === null || actions === undefined) return { ok: true }
  if (!Array.isArray(actions)) {
    return { ok: false, error: 'actions must be an array' }
  }
  for (const [i, a] of actions.entries()) {
    if (!a || typeof a !== 'object') {
      return { ok: false, error: `actions[${i}] must be an object` }
    }
    const type = (a as { type?: unknown }).type
    if (typeof type !== 'string') {
      return { ok: false, error: `actions[${i}].type must be a string` }
    }
    // Allow `notify` / `log_only` from the W4 base set + the W7.1
    // bulk-ops handlers. Any other type is a typo or stale rule.
    const isBuiltin = type === 'notify' || type === 'log_only'
    if (!isBuiltin && !ACTION_SET.has(type)) {
      return {
        ok: false,
        error: `actions[${i}].type '${type}' is not a known bulk-ops action type`,
      }
    }
  }
  return { ok: true }
}

const RUN_STATUSES = new Set<string>(RULE_RUN_STATUSES)

const bulkAutomationRulesRoutes: FastifyPluginAsync = async (fastify) => {
  /**
   * GET /api/bulk-automation-rules/executions — BO-AUTO (AUTO-1): every bulk rule's runs, newest first, paged by a
   * cursor (the last row's id). Each row carries its rule's name; a deleted rule takes its runs with it (cascade).
   * Filters: `status` (one engine status), `ruleId`.
   */
  fastify.get<{
    Querystring: { status?: string; ruleId?: string; limit?: string; cursor?: string }
  }>('/bulk-automation-rules/executions', async (request, reply) => {
    const q = request.query
    if (q.status && !RUN_STATUSES.has(q.status)) {
      return reply.code(400).send({ success: false, error: `status must be one of: ${Array.from(RUN_STATUSES).join(', ')}` })
    }
    const { executions, nextCursor } = await listBulkRuleRuns({ status: q.status, ruleId: q.ruleId, limit: q.limit ? Number(q.limit) : undefined, cursor: q.cursor })
    return reply.send({ success: true, executions, nextCursor })
  })

  /** GET /api/bulk-automation-rules */
  fastify.get<{
    Querystring: { enabled?: string; trigger?: string; limit?: string }
  }>('/bulk-automation-rules', async (request, reply) => {
    try {
      const q = request.query
      const where: any = { domain: DOMAIN }
      if (q.enabled === 'true') where.enabled = true
      if (q.enabled === 'false') where.enabled = false
      if (q.trigger) where.trigger = q.trigger
      const rules = await prisma.automationRule.findMany({
        where,
        orderBy: [{ enabled: 'desc' }, { updatedAt: 'desc' }],
        take: Math.min(Math.max(q.limit ? Number(q.limit) : 100, 1), 500),
      })
      // BO-AUTO — what each rule changes live, for the list's "Changes live prices / stock" pills and held switches.
      const withChanges = await Promise.all(rules.map(async (r) => ({ ...asItRuns(r), changes: await ruleLiveChanges(r.actions) })))
      return reply.send({ success: true, rules: withChanges })
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      return reply.code(500).send({ success: false, error: msg })
    }
  })

  /** GET /api/bulk-automation-rules/:id */
  fastify.get<{ Params: { id: string } }>(
    '/bulk-automation-rules/:id',
    async (request, reply) => {
      const rule = await prisma.automationRule.findUnique({
        where: { id: request.params.id },
      })
      if (!rule || rule.domain !== DOMAIN) {
        return reply
          .code(404)
          .send({ success: false, error: 'Rule not found' })
      }
      return reply.send({ success: true, rule: asItRuns(rule) })
    },
  )

  /** POST /api/bulk-automation-rules */
  fastify.post<{ Body: CreateBody }>(
    '/bulk-automation-rules',
    async (request, reply) => {
      const body = request.body ?? {}
      if (!body.name || !body.name.trim()) {
        return reply
          .code(400)
          .send({ success: false, error: 'name is required' })
      }
      if (!body.trigger || !TRIGGER_SET.has(body.trigger)) {
        return reply.code(400).send({
          success: false,
          error: `trigger must be one of: ${Array.from(TRIGGER_SET).join(', ')}`,
        })
      }
      const condCheck = validateConditions(
        (body.conditions ?? null) as ConditionsPayload,
      )
      if (!condCheck.ok) {
        return reply
          .code(400)
          .send({ success: false, error: `conditions: ${condCheck.error}` })
      }
      const actCheck = validateActions(body.actions ?? [])
      if (!actCheck.ok) {
        return reply
          .code(400)
          .send({ success: false, error: actCheck.error })
      }
      // BO-AUTO (P3 P2-11) — a rule that changes prices needs the price right to be saved.
      if ((await ruleLiveChanges(body.actions ?? [])).prices && !permissionCheckerFor(request)(PRICE_EDIT_PERMISSION)) {
        return reply.code(403).send({ success: false, error: PRICE_EDIT_REFUSAL, code: 'PRICE_PERMISSION' })
      }
      try {
        const rule = await createBulkRule({
            name: body.name.trim(),
            description: body.description ?? null,
            domain: DOMAIN,
            trigger: body.trigger,
            conditions: (body.conditions ?? []) as never,
            actions: (body.actions ?? []) as never,
            enabled: body.enabled ?? false,
            dryRun: body.dryRun ?? true,
            maxExecutionsPerDay:
              body.maxExecutionsPerDay === null
                ? null
                : (body.maxExecutionsPerDay ?? 100),
            maxValueCentsEur: body.maxValueCentsEur ?? null,
            // The signed-in person, never a name from the body (bulk-action-actor.ts). The rule's jobs act as automation:<rule id>.
            createdBy: bulkActorOf(request),
        }, bulkActorOf(request))
        return reply.code(201).send({ success: true, rule })
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e)
        return reply.code(500).send({ success: false, error: msg })
      }
    },
  )

  /** PATCH /api/bulk-automation-rules/:id */
  fastify.patch<{
    Params: { id: string }
    Body: Partial<CreateBody>
  }>('/bulk-automation-rules/:id', async (request, reply) => {
    const { id } = request.params
    const existing = await prisma.automationRule.findUnique({ where: { id } })
    if (!existing || existing.domain !== DOMAIN) {
      return reply.code(404).send({ success: false, error: 'Rule not found' })
    }
    const body = request.body ?? {}
    if (body.trigger !== undefined && body.trigger !== existing.trigger && !TRIGGER_SET.has(body.trigger)) {
      return reply.code(400).send({
        success: false,
        error: `trigger must be one of: ${Array.from(TRIGGER_SET).join(', ')}`,
      })
    }
    const isOld = existing.trigger === OLD_BURST_TRIGGER, staysOld = isOld && (body.trigger === undefined || body.trigger === OLD_BURST_TRIGGER)
    if (staysOld && body.enabled === true) return reply.code(409).send({ success: false, error: OLD_BURST_WORDS, code: 'OLD_TRIGGER' })
    if (body.conditions !== undefined) {
      const r = validateConditions(body.conditions as ConditionsPayload)
      if (!r.ok) {
        return reply
          .code(400)
          .send({ success: false, error: `conditions: ${r.error}` })
      }
    }
    if (body.actions !== undefined) {
      const r = validateActions(body.actions)
      if (!r.ok) {
        return reply.code(400).send({ success: false, error: r.error })
      }
    }
    // BO-AUTO (P3 P2-11) — saving or turning on a rule that changes prices needs the price right. Turning one off
    // (a body of only `enabled: false`) never does: stopping a rule is always allowed.
    const onlyTurnsOff = Object.keys(body).length > 0 && Object.entries(body).every(([k, v]) => k === 'enabled' && v === false)
    if (!onlyTurnsOff) {
      const changes = await ruleLiveChanges(body.actions !== undefined ? body.actions : existing.actions)
      if (changes.prices && !permissionCheckerFor(request)(PRICE_EDIT_PERMISSION)) {
        return reply.code(403).send({ success: false, error: PRICE_EDIT_REFUSAL, code: 'PRICE_PERMISSION' })
      }
    }
    const data: any = {}
    if (body.name !== undefined) data.name = body.name.trim()
    if (body.description !== undefined) data.description = body.description
    if (body.trigger !== undefined) data.trigger = body.trigger
    if (body.conditions !== undefined) data.conditions = body.conditions
    if (body.actions !== undefined) data.actions = body.actions
    // It never ran, whatever its switch said: only a person who switches it on now lets it run.
    if (isOld && body.enabled !== true) data.enabled = false
    else if (body.enabled !== undefined) data.enabled = body.enabled
    if (body.dryRun !== undefined) data.dryRun = body.dryRun
    if (body.maxExecutionsPerDay !== undefined)
      data.maxExecutionsPerDay = body.maxExecutionsPerDay
    if (body.maxValueCentsEur !== undefined)
      data.maxValueCentsEur = body.maxValueCentsEur
    // AUTO-2 — turning approval off on a price / stock step writes an audit row in the same transaction.
    const rule = await updateBulkRule(id, data, existing.actions, bulkActorOf(request))
    return reply.send({ success: true, rule })
  })

  /** DELETE /api/bulk-automation-rules/:id */
  fastify.delete<{ Params: { id: string } }>(
    '/bulk-automation-rules/:id',
    async (request, reply) => {
      const existing = await prisma.automationRule.findUnique({
        where: { id: request.params.id },
      })
      if (!existing || existing.domain !== DOMAIN) {
        return reply
          .code(404)
          .send({ success: false, error: 'Rule not found' })
      }
      await prisma.automationRule.delete({ where: { id: request.params.id } })
      return reply.send({ success: true })
    },
  )

  /**
   * POST /api/bulk-automation-rules/:id/dry-run
   *
   * W7.6 dry-run: evaluate the rule against a caller-supplied
   * context, with forceDryRun=true so any matching action runs in
   * preview mode (returns substitutedPayload / wouldPause counts /
   * etc. instead of writing).
   */
  fastify.post<{
    Params: { id: string }
    Body: { context?: Record<string, unknown> }
  }>('/bulk-automation-rules/:id/dry-run', async (request, reply) => {
    const existing = await prisma.automationRule.findUnique({
      where: { id: request.params.id },
    })
    if (!existing || existing.domain !== DOMAIN) {
      return reply.code(404).send({ success: false, error: 'Rule not found' })
    }
    try {
      // R8 — a preview: no run row, no counter, no notification (as the ads rule Test since R3).
      const result = await evaluateRule({
        ruleId: request.params.id,
        context: request.body?.context ?? {},
        forceDryRun: true,
        noPersist: true,
      })
      return reply.send({ success: true, result })
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      logger.error(
        `[bulk-automation-rules] dry-run failed for ${request.params.id}: ${msg}`,
      )
      return reply.code(500).send({ success: false, error: msg })
    }
  })

  /**
   * GET /api/bulk-automation-rules/:id/executions
   *
   * List AutomationRuleExecution rows for a bulk-ops rule, newest
   * first. Powers the W7.8 history surface — operators drill into a
   * rule and see what fired, when, in what mode, with what outcome.
   */
  fastify.get<{
    Params: { id: string }
    Querystring: { status?: string; limit?: string }
  }>(
    '/bulk-automation-rules/:id/executions',
    async (request, reply) => {
      const rule = await prisma.automationRule.findUnique({
        where: { id: request.params.id },
        select: { domain: true },
      })
      if (!rule || rule.domain !== DOMAIN) {
        return reply
          .code(404)
          .send({ success: false, error: 'Rule not found' })
      }
      const where: any = { ruleId: request.params.id }
      if (request.query.status) where.status = request.query.status
      const executions = await prisma.automationRuleExecution.findMany({
        where,
        orderBy: { startedAt: 'desc' },
        take: Math.min(
          Math.max(request.query.limit ? Number(request.query.limit) : 100, 1),
          500,
        ),
      })
      return reply.send({ success: true, executions })
    },
  )

  /**
   * GET /api/bulk-automation-rules/try-sources?trigger=… — AUTO-2 "Test against": the last finished bulk jobs (or the
   * schedules that ran last, for a schedule rule). (A static path beats `/:id` in Fastify.)
   */
  fastify.get<{ Querystring: { trigger?: string } }>('/bulk-automation-rules/try-sources', async (request, reply) => {
    const trigger = request.query.trigger ?? 'bulk_job_completed'
    if (!TRIGGER_SET.has(trigger)) return reply.code(400).send({ success: false, error: 'Unknown trigger' })
    return reply.send({ success: true, sources: await trySources(trigger) })
  })

  /**
   * POST /api/bulk-automation-rules/try — AUTO-2 "Try it": the rule as edited (saved or not) against one source. Says
   * whether it matches and what each step would change (a job's preview). Writes nothing.
   */
  fastify.post<{ Body: DryRunBody & { sourceId?: string | null } }>('/bulk-automation-rules/try', async (request, reply) => {
    const body = request.body ?? {}
    if (!body.trigger || !TRIGGER_SET.has(body.trigger)) return reply.code(400).send({ success: false, error: 'Unknown trigger' })
    const condCheck = validateConditions((body.conditions ?? null) as ConditionsPayload)
    if (!condCheck.ok) return reply.code(400).send({ success: false, error: `conditions: ${condCheck.error}` })
    const actCheck = validateActions(body.actions ?? [])
    if (!actCheck.ok) return reply.code(400).send({ success: false, error: actCheck.error })
    const context = await tryContext(body.trigger, body.sourceId ?? null)
    if (!context) return reply.code(400).send({ success: false, error: 'Pick what to test against' })
    try {
      return reply.send({ success: true, ...(await tryBulkRule({ conditions: body.conditions ?? null, actions: body.actions ?? [], context })) })
    } catch (e) {
      return reply.code(400).send({ success: false, error: e instanceof Error ? e.message : String(e) })
    }
  })

  /**
   * POST /api/bulk-automation-rules/dry-run-inline
   *
   * Evaluate an unsaved rule shape against a context. Used by the
   * visual builder so operators see what their rule WOULD do before
   * saving. No DB row gets created or updated.
   */
  fastify.post<{ Body: DryRunBody }>(
    '/bulk-automation-rules/dry-run-inline',
    async (request, reply) => {
      const body = request.body ?? {}
      if (!body.trigger || !TRIGGER_SET.has(body.trigger)) {
        return reply.code(400).send({
          success: false,
          error: `trigger must be one of: ${Array.from(TRIGGER_SET).join(', ')}`,
        })
      }
      const condCheck = validateConditions(
        (body.conditions ?? null) as ConditionsPayload,
      )
      if (!condCheck.ok) {
        return reply
          .code(400)
          .send({ success: false, error: `conditions: ${condCheck.error}` })
      }
      const actCheck = validateActions(body.actions ?? [])
      if (!actCheck.ok) {
        return reply
          .code(400)
          .send({ success: false, error: actCheck.error })
      }
      try {
        const { evaluateConditions } = await import(
          '../services/automation/conditions-tree.js'
        )
        const matched = evaluateConditions(
          (body.conditions ?? null) as ConditionsPayload,
          body.context ?? {},
        )
        return reply.send({
          success: true,
          matched,
          // We don't actually fire the actions here — the visual
          // builder uses this to preview "would this rule match my
          // sample context?" before saving. The :id/dry-run path
          // above is the one that fires actions in preview mode.
          actionsPreview: matched
            ? Array.isArray(body.actions)
              ? body.actions
              : []
            : [],
        })
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e)
        return reply.code(400).send({ success: false, error: msg })
      }
    },
  )
}

export default bulkAutomationRulesRoutes
