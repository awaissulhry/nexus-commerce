/**
 * Settings — the company and my own alerts. Thin; everything stands in `services/settings/`.
 *   GET   /api/settings/company            the one form over the business and its documents
 *   PATCH /api/settings/company            { values, version } → the form again; 400 with `fields` (field → why), 409 when somebody was faster
 *   GET   /api/settings/company/test-order a purchase order with invented goods, as PDF: how the documents look
 *   GET   /api/settings/my-alerts, PUT { signInEndedMail }
 */
import type { FastifyPluginAsync } from 'fastify'
import { FEATURES as F } from '@nexus/shared/permissions'
import { viewerOf } from '../lib/auth/viewer.js'
import { readCompany, saveCompany } from '../services/settings/company.service.js'
import { readMyAlerts, saveMyAlerts } from '../services/settings/my-alerts.service.js'
import { testOrderPdf } from '../services/settings/test-order.js'

const companyRoutes: FastifyPluginAsync = async (app) => {
  app.get('/settings/company', async (request) => readCompany((await viewerOf(request)).seesMoney))
  app.patch('/settings/company', async (request, reply) => {
    const { values, version } = (request.body ?? {}) as { values?: Record<string, unknown>; version?: string }
    if (!values || typeof values !== 'object' || typeof version !== 'string') return reply.code(400).send({ error: 'Nothing to save.' })
    const answer = await saveCompany(values, version, (await viewerOf(request)).seesMoney)
    return answer.ok === true ? answer.view : reply.code(answer.status).send({ error: answer.error, ...(answer.fields ? { fields: answer.fields } : {}) })
  })
  app.get('/settings/company/test-order', async (_request, reply) =>
    reply.header('Content-Type', 'application/pdf').header('Content-Disposition', 'inline; filename="test-order.pdf"').send(await testOrderPdf()))
  const SIGN_IN = 'Sign in first.'
  app.get('/settings/my-alerts', async (request, reply) => {
    const { userId, can } = await viewerOf(request)
    return userId ? readMyAlerts(userId, can(F.channelsConnect)) : reply.code(401).send({ error: SIGN_IN })
  })
  app.put('/settings/my-alerts', async (request, reply) => {
    const { userId, can } = await viewerOf(request), mail = (request.body as { signInEndedMail?: unknown } | undefined)?.signInEndedMail
    if (!userId) return reply.code(401).send({ error: SIGN_IN })
    if (typeof mail !== 'boolean') return reply.code(400).send({ error: 'On or off.' })
    await saveMyAlerts(userId, { signInEndedMail: mail })
    return readMyAlerts(userId, can(F.channelsConnect))
  })
}

export default companyRoutes
