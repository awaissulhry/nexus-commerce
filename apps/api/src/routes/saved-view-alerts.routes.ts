/**
 * H.8 — saved-view alert CRUD + manual evaluation.
 *
 *   GET    /api/saved-views/:viewId/alerts
 *     → { alerts: [...] }
 *
 *   POST   /api/saved-views/:viewId/alerts
 *     body: { name?, comparison, threshold, cooldownMinutes? }
 *     → AlertRow
 *
 *   PATCH  /api/saved-view-alerts/:id
 *     body: { name?, isActive?, comparison?, threshold?, cooldownMinutes? }
 *
 *   DELETE /api/saved-view-alerts/:id
 *
 *   POST   /api/saved-view-alerts/:id/evaluate
 *     → { count, matched, fired, reason? }
 *     Force-evaluate one alert. Lets a user test their threshold or
 *     trigger a fire on demand without waiting for the cron tick.
 *
 *   POST   /api/saved-view-alerts/:id/rebaseline
 *     Sets baselineCount = lastCount. The "I've handled this; reset
 *     the bar" button — useful after a CHANGE_PCT fire when the new
 *     normal really is the new normal.
 *
 * An alert belongs to the signed-in person who made it. The old ones, from when all people were one user (`default-user`),
 * stay in sight for everybody and keep running, but nobody can change them here: make your own.
 */

import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify'
import prisma from '../db.js'
import { COUNT_RULE, evaluateAlert } from '../services/saved-view-alerts/evaluator.service.js'
import { LEGACY_OWNER, savedViewOwner } from '../services/saved-views/persistence.service.js'

const ALLOWED_COMPARISONS = new Set([
  'GT',
  'LT',
  'CHANGE_ABS',
  'CHANGE_PCT',
])

/** Mine, and the old shared ones: what I can see. */
const seenBy = (userId: string) => (userId === LEGACY_OWNER ? userId : { in: [userId, LEGACY_OWNER] })
/** Mine to change; an old shared one is said to be so; another person's is not here. */
const notMine = (reply: FastifyReply, alert: { userId: string } | null) => alert
  ? reply.code(403).send({ error: 'This is an old alert that all people share. Make your own.' })
  : reply.code(404).send({ error: 'alert not found' })
const mine = async (request: FastifyRequest<{ Params: { id: string } }>) => {
  const userId = savedViewOwner(request)
  const alert = await prisma.savedViewAlert.findFirst({ where: { id: request.params.id, userId: seenBy(userId) }, include: { savedView: { select: { id: true, name: true, filters: true } } } })
  return { alert, owned: alert?.userId === userId }
}

interface CreateBody {
  name?: string
  comparison?: string
  threshold?: number
  cooldownMinutes?: number
}

interface UpdateBody {
  name?: string
  isActive?: boolean
  comparison?: string
  threshold?: number
  cooldownMinutes?: number
}

const savedViewAlertsRoutes: FastifyPluginAsync = async (fastify) => {
  fastify.get<{ Params: { viewId: string } }>(
    '/saved-views/:viewId/alerts',
    async (request, reply) => {
      const { viewId } = request.params
      const userId = savedViewOwner(request)
      const view = await prisma.savedView.findFirst({
        where: { id: viewId, userId: seenBy(userId) },
        select: { id: true },
      })
      if (!view) return reply.code(404).send({ error: 'view not found' })
      const alerts = await prisma.savedViewAlert.findMany({
        where: { savedViewId: viewId, userId: seenBy(userId) },
        orderBy: { createdAt: 'desc' },
      })
      return {
        alerts: alerts.map((a) => ({ ...a, threshold: Number(a.threshold), owned: a.userId === userId })),
      }
    },
  )

  fastify.post<{ Params: { viewId: string }; Body: CreateBody }>(
    '/saved-views/:viewId/alerts',
    async (request, reply) => {
      const { viewId } = request.params
      const userId = savedViewOwner(request)
      const body = request.body ?? {}
      const view = await prisma.savedView.findFirst({
        where: { id: viewId, userId: seenBy(userId) },
      })
      if (!view) return reply.code(404).send({ error: 'view not found' })

      const comparison = (body.comparison ?? '').toUpperCase()
      if (!ALLOWED_COMPARISONS.has(comparison)) {
        return reply
          .code(400)
          .send({ error: 'comparison must be GT|LT|CHANGE_ABS|CHANGE_PCT' })
      }
      const threshold = Number(body.threshold)
      if (!Number.isFinite(threshold) || threshold < 0) {
        return reply
          .code(400)
          .send({ error: 'threshold must be a non-negative number' })
      }
      const cooldown = Math.max(
        1,
        Math.floor(Number(body.cooldownMinutes ?? 60)) || 60,
      )
      const name = (body.name ?? view.name).trim()
      if (!name) {
        return reply.code(400).send({ error: 'name required' })
      }

      // Seed baselineCount with the current count so CHANGE_*
      // comparisons fire on movement, not against zero. GT/LT don't
      // care about baseline but seeding it does no harm.
      const { buildProductWhereFromSavedView } = await import(
        '../services/saved-views/build-where.service.js'
      )
      const where = await buildProductWhereFromSavedView(view.filters as any)
      const seedCount = await prisma.product.count({ where })

      const alert = await prisma.savedViewAlert.create({
        data: {
          savedViewId: viewId,
          userId,
          name,
          comparison,
          threshold,
          cooldownMinutes: cooldown,
          baselineCount: seedCount,
          lastCount: seedCount,
          lastCheckedAt: new Date(),
          countRule: COUNT_RULE,
        },
      })
      return { ...alert, threshold: Number(alert.threshold) }
    },
  )

  fastify.patch<{ Params: { id: string }; Body: UpdateBody }>(
    '/saved-view-alerts/:id',
    async (request, reply) => {
      const { id } = request.params
      const { alert: existing, owned } = await mine(request)
      if (!existing || !owned) return notMine(reply, existing)

      const body = request.body ?? {}
      const data: Record<string, unknown> = {}
      if (typeof body.name === 'string') {
        const t = body.name.trim()
        if (t) data.name = t
      }
      if (typeof body.isActive === 'boolean') data.isActive = body.isActive
      if (typeof body.comparison === 'string') {
        const c = body.comparison.toUpperCase()
        if (!ALLOWED_COMPARISONS.has(c)) {
          return reply
            .code(400)
            .send({ error: 'comparison must be GT|LT|CHANGE_ABS|CHANGE_PCT' })
        }
        data.comparison = c
      }
      if (body.threshold !== undefined) {
        const t = Number(body.threshold)
        if (!Number.isFinite(t) || t < 0) {
          return reply
            .code(400)
            .send({ error: 'threshold must be non-negative' })
        }
        data.threshold = t
      }
      if (body.cooldownMinutes !== undefined) {
        const c = Math.max(1, Math.floor(Number(body.cooldownMinutes)) || 60)
        data.cooldownMinutes = c
      }
      // Somebody gave it another question: it answers now, also while it was quiet after a change of the rule.
      if (data.threshold !== undefined || data.comparison !== undefined) data.quietCount = null
      const updated = await prisma.savedViewAlert.update({
        where: { id },
        data,
      })
      return { ...updated, threshold: Number(updated.threshold) }
    },
  )

  fastify.delete<{ Params: { id: string } }>(
    '/saved-view-alerts/:id',
    async (request, reply) => {
      const { id } = request.params
      const { alert, owned } = await mine(request)
      if (!alert || !owned) return notMine(reply, alert)
      await prisma.savedViewAlert.deleteMany({ where: { id, userId: alert.userId } })
      return { ok: true }
    },
  )

  fastify.post<{ Params: { id: string } }>(
    '/saved-view-alerts/:id/evaluate',
    async (request, reply) => {
      const { alert, owned } = await mine(request)
      if (!alert || !owned) return notMine(reply, alert)
      const result = await evaluateAlert({ prisma }, alert as any)
      return result
    },
  )

  fastify.post<{ Params: { id: string } }>(
    '/saved-view-alerts/:id/rebaseline',
    async (request, reply) => {
      const { id } = request.params
      const { alert: existing, owned } = await mine(request)
      if (!existing || !owned) return notMine(reply, existing)
      const updated = await prisma.savedViewAlert.update({
        where: { id },
        data: { baselineCount: existing.lastCount },
      })
      return { ...updated, threshold: Number(updated.threshold) }
    },
  )
}

export default savedViewAlertsRoutes
