/**
 * Settings — the company and my own alerts. Thin; everything stands in `services/settings/`.
 *   GET   /api/settings/company            the one form over the business and its documents
 *   PATCH /api/settings/company            { values, version } → the form again; 400 with `fields` (field → why), 409 when somebody was faster
 *   GET   /api/settings/company/test-order a purchase order with invented goods, as PDF: how the documents look
 *   GET   /api/settings/my-alerts, PUT { signInEndedMail?, ruleNoticeMail? }
 *   GET   /api/settings/my-mails, PUT { id, mail }: the mails a person chose for themselves (new orders, returns, failed changes)
 */
import type { FastifyPluginAsync } from 'fastify'
import { FEATURES as F } from '@nexus/shared/permissions'
import { viewerOf } from '../lib/auth/viewer.js'
import { readCompany, saveCompany } from '../services/settings/company.service.js'
import { readMyAlerts, saveMyAlerts } from '../services/settings/my-alerts.service.js'
import { readMyMails, saveMyMail } from '../services/settings/my-mails.service.js'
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
  type Can = Awaited<ReturnType<typeof viewerOf>>['can']
  const may = (can: Can) => ({ connect: can(F.channelsConnect), replenish: can(F.replenishmentRun) })
  app.get('/settings/my-alerts', async (request, reply) => {
    const { userId, can } = await viewerOf(request)
    return userId ? readMyAlerts(userId, may(can)) : reply.code(401).send({ error: SIGN_IN })
  })
  app.put('/settings/my-alerts', async (request, reply) => {
    const { userId, can } = await viewerOf(request), { signInEndedMail, ruleNoticeMail } = (request.body ?? {}) as { signInEndedMail?: unknown; ruleNoticeMail?: unknown }
    if (!userId) return reply.code(401).send({ error: SIGN_IN })
    const given = [signInEndedMail, ruleNoticeMail].filter((v) => v !== undefined)
    if (!given.length || given.some((v) => typeof v !== 'boolean')) return reply.code(400).send({ error: 'On or off.' })
    await saveMyAlerts(userId, { signInEndedMail: signInEndedMail as boolean | undefined, ruleNoticeMail: ruleNoticeMail as boolean | undefined })
    return readMyAlerts(userId, may(can))
  })
  app.get('/settings/my-mails', async (request, reply) => {
    const { userId, can } = await viewerOf(request)
    return userId ? readMyMails(userId, can) : reply.code(401).send({ error: SIGN_IN })
  })
  app.put('/settings/my-mails', async (request, reply) => {
    const { userId, can } = await viewerOf(request), { id, mail } = (request.body ?? {}) as { id?: unknown; mail?: unknown }
    if (!userId) return reply.code(401).send({ error: SIGN_IN })
    if (typeof mail !== 'boolean') return reply.code(400).send({ error: 'On or off.' })
    const no = await saveMyMail(userId, id, mail, can)
    return no ? reply.code(400).send(no) : readMyMails(userId, can)
  })
}

export default companyRoutes
