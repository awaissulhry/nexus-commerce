/**
 * Messages › Settings — where each account is read and answered, and the reply rules of the business.
 *
 *   GET   /api/messages/sources            the accounts with their health, what they read and send, the steps still to do,
 *                                          and `band`: one line per channel for the page's head
 *   POST  /api/messages/sources            { kind, connectionId, markets?, number? } gives a connected account its reading address (WhatsApp: the address Meta must know, and our number)
 *   PATCH /api/messages/sources/:id        { isOn?, label?, sendingAddress? (WhatsApp: our number), silentAfterHours?, step?: { id, done } }
 *   POST  /api/messages/sources/:id/test   eBay, Instagram, Messenger: one small read now. Mail: waits for the next mail
 *   GET   /api/messages/people             who can answer: the active members of the business, id and name
 *   GET, PUT /api/messages/settings        reply goals, who answers which topic, signature, how long chats are kept;
 *                                          `version` from the read (409 when somebody was faster)
 *
 * The three writes of an account answer { source }: its row as the page shows it now.
 */
import type { FastifyPluginAsync } from 'fastify'
import { requestUserId } from '../lib/auth/request-permission.js'
import { readPeople } from '../services/messages/people.js'
import { refuse } from '../services/messages/refusal.js'
import { answering, bodyOf } from '../services/messages/route-answer.js'
import { readSettings, saveSettings } from '../services/messages/settings-store.js'
import { readSources, senderOfTheBusiness } from '../services/messages/source-read.js'
import { resetClocks } from '../services/messages/thread-store.js'
import { changeSource, setUpMailSource } from '../services/messages/sources/source-store.js'
import { testSource } from '../services/messages/sources/source-test.js'
import { setUpWhatsApp, WHATSAPP_KIND } from '../services/messages/sources/whatsapp/whatsapp-setup.js'

const one = async (id: string) => ({ source: (await readSources()).sources.find((source) => source.id === id) ?? refuse('NOT_FOUND', 'This account is not here.') })
type WithId = { Params: { id: string } }

const messageSourcesRoutes: FastifyPluginAsync = async (app) => {
  app.get('/messages/sources', async (_request, reply) => answering(reply, 'the accounts', () => readSources()))
  app.post('/messages/sources', async (request, reply) => answering(reply, 'setting up an account', async () => {
    const body = bodyOf(request)
    // WhatsApp: the address Meta must know. Every other kind: a reading address for mails.
    return one(body.kind === WHATSAPP_KIND ? await setUpWhatsApp(body, requestUserId(request)) : await setUpMailSource(body, await senderOfTheBusiness(), requestUserId(request)))
  }))
  app.patch<WithId>('/messages/sources/:id', async (request, reply) => answering(reply, 'changing an account', async () => {
    await changeSource(request.params.id, bodyOf(request), requestUserId(request))
    return one(request.params.id)
  }))
  app.post<WithId>('/messages/sources/:id/test', async (request, reply) => answering(reply, 'testing an account', async () => one(await testSource(request.params.id, requestUserId(request)))))
  app.get('/messages/people', async (_request, reply) => answering(reply, 'the people', () => readPeople()))
  app.get('/messages/settings', async (_request, reply) => answering(reply, 'the settings', async () => ({ settings: await readSettings() })))
  app.put('/messages/settings', async (request, reply) => answering(reply, 'the settings', async () => {
    const settings = await saveSettings(bodyOf(request), requestUserId(request))
    if ('goals' in bodyOf(request)) await resetClocks()
    return { settings }
  }))
}
export default messageSourcesRoutes
