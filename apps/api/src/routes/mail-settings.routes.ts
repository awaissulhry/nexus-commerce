/**
 * Settings › Mail — the mail service of this business and the mailbox for its chats. Thin; the work is in services/settings/mail/.
 * Every press answers the whole page again, so it never shows an old step.
 *
 *   GET    /api/settings/mail               where the business stands: the step, the lines to copy, what is still missing. Never the key
 *   GET    /api/settings/mail/domains       the domains that stand at the mail service already
 *   PUT    /api/settings/mail/key           { key }          asked at the mail service first, then kept closed
 *   DELETE /api/settings/mail/key           the key goes away
 *   PUT    /api/settings/mail/domain        { name }         found there, or made there
 *   PUT    /api/settings/mail/sender        { name }         what stands before the @
 *   POST   /api/settings/mail/look          look at the lines again now
 *   POST   /api/settings/mail/test          one mail to the person who presses; from then on the business sends with its own service
 *   POST   /api/settings/mail/stop          the lines of the server count again
 *   PUT    /api/settings/mail/buyers        { on }           mails to buyers that nobody pressed for; only an owner switches them on
 *   POST   /api/settings/mail/box           the mailbox for the chats: domain and webhook at the mail service
 *
 * Rights (permissions-manifest.ts, /api/settings): settings.view reads, settings.workspace.edit writes, as Settings › Company.
 */
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify'
import { viewerOf } from '../lib/auth/viewer.js'
import { logger } from '../utils/logger.js'
import { MailSetupError, type Actor } from '../services/settings/mail/mail-row.js'
import { startBox } from '../services/settings/mail/mailbox.service.js'
import { changeSender, chooseDomain, domainsThere, forgetKey, look, readMailSetup, saveKey, sendTest, stopSending, switchBuyerMails } from '../services/settings/mail/mail-setup.service.js'

const actorOf = (request: FastifyRequest): Actor => ({ id: request.authUser?.id ?? null, email: request.authUser?.email ?? null })
const field = (request: FastifyRequest, name: string): unknown => ((request.body ?? {}) as Record<string, unknown>)[name]

const mailSettingsRoutes: FastifyPluginAsync = async (app) => {
  const page = async (request: FastifyRequest) => ({ mail: await readMailSetup(actorOf(request)) })
  const press = async (request: FastifyRequest, reply: FastifyReply, work: () => Promise<unknown>) => {
    try {
      const more = await work()
      return { ...(await page(request)), ...(more && typeof more === 'object' ? more : {}) }
    } catch (error) {
      if (error instanceof MailSetupError) return reply.code(error.statusCode).send({ error: error.message, code: error.code })
      // The kind only: what was sent here may be a key.
      logger.error('[mail-setup] a press broke', { kind: error instanceof Error ? error.name : 'unknown' })
      return reply.code(500).send({ error: 'Something went wrong in Nexus. Nothing was changed. Try again.', code: 'BROKE' })
    }
  }
  app.get('/settings/mail', async (request) => page(request))
  app.get('/settings/mail/domains', async (request, reply) => press(request, reply, async () => ({ domains: await domainsThere() })))
  app.put('/settings/mail/key', async (request, reply) => press(request, reply, () => saveKey(field(request, 'key'), actorOf(request))))
  app.delete('/settings/mail/key', async (request, reply) => press(request, reply, () => forgetKey(actorOf(request))))
  app.put('/settings/mail/domain', async (request, reply) => press(request, reply, () => chooseDomain(field(request, 'name'), actorOf(request))))
  app.put('/settings/mail/sender', async (request, reply) => press(request, reply, () => changeSender(field(request, 'name'), actorOf(request))))
  app.post('/settings/mail/look', async (request, reply) => press(request, reply, async () => { await look({ pressed: true }) }))
  app.post('/settings/mail/test', async (request, reply) => press(request, reply, async () => ({ test: await sendTest(actorOf(request)) })))
  app.post('/settings/mail/stop', async (request, reply) => press(request, reply, () => stopSending(actorOf(request))))
  app.put('/settings/mail/buyers', async (request, reply) => {
    const on = field(request, 'on')
    if (on === true && !(await viewerOf(request)).isOwner) return reply.code(403).send({ error: 'Only an owner can switch this on.', code: 'OWNER_ONLY' })
    return press(request, reply, () => switchBuyerMails(on, actorOf(request)))
  })
  app.post('/settings/mail/box', async (request, reply) => press(request, reply, () => startBox(actorOf(request))))
}

export default mailSettingsRoutes
