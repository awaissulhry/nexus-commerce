/**
 * MC.11.1 / A4.2 — Marketing-content automation rule CRUD + executor.
 *
 * Reuses the shared AutomationRule model with domain='marketing_content'.
 * Three actions write texts (generate_content, fill_missing_content, ai_translate): `/look` shows what changes, `/run` needs
 * the yes to that look, `/executions/:id/undo` puts it back (services/content/text-rules.service.ts). Nothing starts a rule by itself.
 * Non-AI actions (resize, watermark, tag_with) still emit DEFERRED until
 * their respective services are wired.
 */

import type { FastifyPluginAsync } from 'fastify'
import prisma from '../db.js'
import type { FastifyReply } from 'fastify'
import { lookAtTextRule, runTextRule, TEXT_ACTIONS, undoTextRun } from '../services/content/text-rules.service.js'
import { WorkspaceScopeError } from '../services/pim/workspace-destination.js'

const refused = (reply: FastifyReply, error: unknown) => {
  if (error instanceof WorkspaceScopeError) return reply.code(error.statusCode).send({ error: error.message })
  throw error
}

const DOMAIN = 'marketing_content'

const marketingAutomationRoutes: FastifyPluginAsync = async (fastify) => {
  fastify.get('/marketing-automation/rules', async (request) => {
    const q = request.query as { enabled?: string; trigger?: string }
    const where: Record<string, unknown> = { domain: DOMAIN }
    if (q.enabled === 'true') where.enabled = true
    if (q.enabled === 'false') where.enabled = false
    if (q.trigger) where.trigger = q.trigger
    const rules = await prisma.automationRule.findMany({
      where,
      orderBy: [{ enabled: 'desc' }, { updatedAt: 'desc' }],
    })
    return { rules }
  })

  fastify.get(
    '/marketing-automation/rules/:id',
    async (request, reply) => {
      const { id } = request.params as { id: string }
      const rule = await prisma.automationRule.findUnique({
        where: { id },
      })
      if (!rule || rule.domain !== DOMAIN)
        return reply.code(404).send({ error: 'rule not found' })
      // Pull the most recent N executions alongside the rule so the
      // edit page shows the run history without a second roundtrip.
      const executions = await prisma.automationRuleExecution.findMany({
        where: { ruleId: id },
        orderBy: { startedAt: 'desc' },
        take: 50,
      })
      return { rule, executions }
    },
  )

  fastify.post('/marketing-automation/rules', async (request, reply) => {
    const body = request.body as {
      name?: string
      description?: string | null
      trigger?: string
      triggerConfig?: unknown
      action?: string
      actionConfig?: unknown
      enabled?: boolean
      cronExpression?: string | null
    }
    if (!body.name?.trim())
      return reply.code(400).send({ error: 'name is required' })
    if (!body.trigger?.trim())
      return reply.code(400).send({ error: 'trigger is required' })
    if (!body.action?.trim())
      return reply.code(400).send({ error: 'action is required' })

    // Marketing-content rules use the shared AutomationRule model
    // but always store a single action wrapped in the actions[]
    // shape that the model expects. (Replenishment rules can have
    // multiple actions per rule — that's a follow-up here once
    // the operator wants chained ops.)
    const rule = await prisma.automationRule.create({
      data: {
        domain: DOMAIN,
        name: body.name.trim(),
        description: body.description?.trim() || null,
        trigger: body.trigger,
        conditions: [
          {
            type: 'config',
            data: (body.triggerConfig as never) ?? {},
          },
        ] as never,
        actions: [
          {
            type: body.action,
            config: (body.actionConfig as never) ?? {},
          },
        ] as never,
        enabled: body.enabled ?? false,
        // Marketing-content rules don't have a financial cap; reuse
        // the column for a per-day execution count if needed later.
        maxValueCentsEur: null,
        dryRun: true,
      },
    })
    return reply.code(201).send({ rule })
  })

  fastify.patch(
    '/marketing-automation/rules/:id',
    async (request, reply) => {
      const { id } = request.params as { id: string }
      const existing = await prisma.automationRule.findUnique({
        where: { id },
      })
      if (!existing || existing.domain !== DOMAIN)
        return reply.code(404).send({ error: 'rule not found' })

      const body = request.body as {
        name?: string
        description?: string | null
        trigger?: string
        triggerConfig?: unknown
        action?: string
        actionConfig?: unknown
        enabled?: boolean
        dryRun?: boolean
      }
      const data: Record<string, unknown> = {}
      if (body.name !== undefined) data.name = body.name.trim()
      if (body.description !== undefined)
        data.description = body.description?.trim() || null
      if (body.trigger !== undefined) data.trigger = body.trigger
      if (body.triggerConfig !== undefined)
        data.conditions = [
          { type: 'config', data: (body.triggerConfig as never) ?? {} },
        ] as never
      if (body.action !== undefined || body.actionConfig !== undefined) {
        // Re-build the actions array. Pull current values when one
        // half is missing.
        const currentActions = (existing.actions as unknown[]) ?? []
        const currentAction = (currentActions[0] ?? {}) as {
          type?: string
          config?: unknown
        }
        const nextType = body.action ?? currentAction.type ?? 'noop'
        const nextConfig =
          body.actionConfig !== undefined
            ? body.actionConfig
            : (currentAction.config ?? {})
        data.actions = [
          { type: nextType, config: (nextConfig as never) ?? {} },
        ] as never
      }
      if (body.enabled !== undefined) data.enabled = body.enabled
      if (body.dryRun !== undefined) data.dryRun = body.dryRun
      if (Object.keys(data).length === 0)
        return reply
          .code(400)
          .send({ error: 'no mutable fields supplied' })

      const rule = await prisma.automationRule.update({
        where: { id },
        data,
      })
      return { rule }
    },
  )

  // ── A4.2 — Rule executor ──────────────────────────────────

  fastify.post(
    '/marketing-automation/rules/:id/run',
    async (request, reply) => {
      const { id } = request.params as { id: string }
      const rule = await prisma.automationRule.findUnique({ where: { id } })
      if (!rule || rule.domain !== DOMAIN)
        return reply.code(404).send({ error: 'rule not found' })

      const startedAt = new Date()
      const actions = (rule.actions as Array<{ type?: string; config?: Record<string, unknown> }>) ?? []
      const action = actions[0]
      const actionType = action?.type ?? ''
      const dryRun = rule.dryRun === true

      // ── The three actions that write texts: only after a look and a yes (services/content/text-rules.service.ts) ──
      if (TEXT_ACTIONS.has(actionType)) {
        const body = (request.body ?? {}) as { look?: unknown; overwrite?: unknown }
        try { return reply.code(201).send(await runTextRule(rule, { look: typeof body.look === 'string' ? body.look : undefined, overwrite: body.overwrite === true }, request.authUser?.id ?? null)) } catch (error) { return refused(reply, error) }
      }

      // ── Legacy / non-AI actions — still deferred ───────────────────────
      const reason = 'Action executor not yet wired for this action type'
      const exec = await prisma.automationRuleExecution.create({
        data: {
          ruleId: id,
          startedAt,
          finishedAt: new Date(),
          status: 'DEFERRED',
          dryRun,
          triggerData: { source: 'manual', firedAt: startedAt.toISOString() },
          actionResults: [{ type: actionType, ok: false, deferred: true, reason }] as never,
          errorMessage: null,
          durationMs: new Date().getTime() - startedAt.getTime(),
        },
      })
      await prisma.automationRule.update({
        where: { id },
        data: { executionCount: { increment: 1 }, lastExecutedAt: new Date() },
      })
      return reply.code(201).send({ execution: exec, status: 'DEFERRED', reason })
    },
  )

  /** What a run of a text rule would change. Nothing is written and the AI is not asked. */
  fastify.post('/marketing-automation/rules/:id/look', async (request, reply) => {
    const rule = await prisma.automationRule.findUnique({ where: { id: (request.params as { id: string }).id } })
    if (!rule || rule.domain !== DOMAIN) return reply.code(404).send({ error: 'This rule is not here any more. Reload the page.' })
    try { return { ...await lookAtTextRule(rule, { overwrite: (request.body as { overwrite?: unknown } | null)?.overwrite === true }), testMode: rule.dryRun !== false } } catch (error) { return refused(reply, error) }
  })
  /** Puts back the texts a run wrote over. */
  fastify.post('/marketing-automation/executions/:id/undo', async (request, reply) => {
    try { return await undoTextRun((request.params as { id: string }).id, request.authUser?.id ?? null) } catch (error) { return refused(reply, error) }
  })

  fastify.get(
    '/marketing-automation/executions',
    async (request) => {
      // Cross-rule history view — defaults to recent 100. Restricts
      // to marketing-content domain by joining through the rule.
      const q = request.query as { limit?: string; status?: string }
      const limit = Math.min(
        Math.max(parseInt(q.limit ?? '100', 10) || 100, 1),
        500,
      )
      const where: Record<string, unknown> = {
        rule: { domain: DOMAIN },
      }
      if (q.status) where.status = q.status
      const executions = await prisma.automationRuleExecution.findMany({
        where,
        orderBy: { startedAt: 'desc' },
        take: limit,
        include: {
          rule: { select: { id: true, name: true } },
        },
      })
      return { executions }
    },
  )

  fastify.delete(
    '/marketing-automation/rules/:id',
    async (request, reply) => {
      const { id } = request.params as { id: string }
      const existing = await prisma.automationRule.findUnique({
        where: { id },
      })
      if (!existing || existing.domain !== DOMAIN)
        return reply.code(404).send({ error: 'rule not found' })
      await prisma.automationRule.delete({ where: { id } })
      return { ok: true, id }
    },
  )
}

export default marketingAutomationRoutes
