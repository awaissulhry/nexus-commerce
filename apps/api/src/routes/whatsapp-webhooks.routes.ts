/**
 * Messages › WhatsApp — Meta's calls to the address that Messages › Settings shows (public by path; Meta signs every POST):
 *
 *   GET   /webhooks/whatsapp/:door   Meta's one question when a person puts the address in: hub.mode, hub.verify_token, hub.challenge. Its
 *                                    request log is off: the query holds the word.
 *   POST  /webhooks/whatsapp/:door   the messages. The raw bytes stay unread until the signature of the business's own Meta app is right.
 *
 * It is its own door beside /webhooks/meta/<app> (ads, Page and Instagram notices): that one keeps no word of a person, this one brings
 * them into the chats. The work: services/messages/sources/whatsapp/receive-whatsapp.ts.
 */
import type { FastifyInstance } from 'fastify'
import { metaChallengeOf } from '../services/cx/connectors/meta/webhook-signature.js'
import { receiveWhatsApp, verifyWhatsAppDoor, whatsAppDoor } from '../services/messages/sources/whatsapp/receive-whatsapp.js'
import { registerRawJsonParser, type RawBodyRequest } from '../utils/webhook.js'

type AtDoor = { Params: { door: string } }

export default async function whatsAppWebhookRoutes(app: FastifyInstance): Promise<void> {
  registerRawJsonParser(app, { rawBodyOnly: () => true })

  app.get<AtDoor>('/webhooks/whatsapp/:door', { logLevel: 'warn' }, async (request, reply) => {
    const query = request.query as Record<string, unknown>
    const challenge = metaChallengeOf(query['hub.challenge'])
    const door = query['hub.mode'] === 'subscribe' && challenge ? await whatsAppDoor(request.params.door) : null
    if (!door || !(await verifyWhatsAppDoor(door, query['hub.verify_token']))) return reply.status(403).send({ error: 'Verification refused.' })
    return reply.status(200).header('content-type', 'text/plain; charset=utf-8').header('x-content-type-options', 'nosniff').send(challenge)
  })

  app.post<AtDoor>('/webhooks/whatsapp/:door', { bodyLimit: 4 * 1024 * 1024 }, async (request, reply) => {
    const raw = (request as unknown as RawBodyRequest).rawBody ?? null
    const door = await whatsAppDoor(request.params.door)
    if (!door) return reply.status(404).send({ error: 'Nobody reads this address.' })
    if (!raw?.length) return reply.status(400).send({ error: 'Empty body.' })
    const answer = await receiveWhatsApp(door, raw, request.headers['x-hub-signature-256'])
    return reply.status(answer.status).send(answer.body)
  })
}
