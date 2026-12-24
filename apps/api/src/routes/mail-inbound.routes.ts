/**
 * Messages — mails that come in (Amazon's buyer messages, Etsy's notices, the shop's mailbox), sent here by the mail
 * provider as a signed webhook: POST /api/webhooks/mail/resend. Public by path; the signature is its door.
 *
 * Not ready yet: until the receiver is built it answers 503 and keeps nothing, so the provider tries again later.
 */
import type { FastifyPluginAsync } from 'fastify'

const mailInboundRoutes: FastifyPluginAsync = async (app) => {
  app.post('/webhooks/mail/resend', async (_request, reply) => reply.code(503).send({ error: 'Incoming mail is not set up yet.', code: 'NOT_READY' }))
}
export default mailInboundRoutes
