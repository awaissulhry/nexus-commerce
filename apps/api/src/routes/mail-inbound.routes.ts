/**
 * Messages — mails that come in (Amazon's buyer messages, Etsy's notices, the shop's mailbox), sent here by the mail
 * provider as a signed webhook: POST /api/webhooks/mail/resend. Public by path; the signature is its door
 * (services/messages/sources/mail/receive-mail.ts). Without RESEND_WEBHOOK_SECRET it answers 503 and keeps nothing.
 * /api/webhooks/mail/resend/<business>: the mailbox a business made in Settings › Mail, with a secret of its own.
 */
import type { FastifyPluginAsync } from 'fastify'
import { receiveMail } from '../services/messages/sources/mail/receive-mail.js'
import { registerRawJsonParser, type RawBodyRequest } from '../utils/webhook.js'

const mailInboundRoutes: FastifyPluginAsync = async (app) => {
  // The signature is over the exact bytes; the parser stays inside this plugin.
  registerRawJsonParser(app, { rawBodyOnly: () => true })
  app.post('/webhooks/mail/resend', async (request, reply) => {
    const answer = await receiveMail({ rawBody: (request as RawBodyRequest).rawBody, headers: request.headers })
    return reply.code(answer.status).send(answer.body)
  })
  app.post<{ Params: { business: string } }>('/webhooks/mail/resend/:business', async (request, reply) => {
    if (!/^[\w-]{1,64}$/.test(request.params.business)) return reply.code(404).send({ error: 'Nobody lives here.' })
    const answer = await receiveMail({ rawBody: (request as RawBodyRequest).rawBody, headers: request.headers, business: request.params.business })
    return reply.code(answer.status).send(answer.body)
  })
}
export default mailInboundRoutes
