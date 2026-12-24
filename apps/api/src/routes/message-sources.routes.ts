/**
 * Messages › Settings — where each account is read and answered, and the reply rules of the business.
 *
 *   GET /api/messages/sources    the accounts with their health, and `band`: one line per channel for the page's head
 *   GET /api/messages/settings   reply goals, who answers which topic, signature, how long chats are kept
 *   PUT /api/messages/settings   saves what it gets; `version` from the read (409 when somebody was faster)
 *   Not ready yet, 501: POST /sources, PATCH /sources/:id, POST /sources/:id/test
 */
import type { FastifyPluginAsync } from 'fastify'
import { requestUserId } from '../lib/auth/request-permission.js'
import { answering, bodyOf, notReady } from '../services/messages/route-answer.js'
import { readSettings, saveSettings } from '../services/messages/settings-store.js'
import { readSources } from '../services/messages/source-read.js'

const messageSourcesRoutes: FastifyPluginAsync = async (app) => {
  app.get('/messages/sources', async (_request, reply) => answering(reply, 'the accounts', () => readSources()))
  app.post('/messages/sources', async (_request, reply) => notReady(reply))
  app.patch('/messages/sources/:id', async (_request, reply) => notReady(reply))
  app.post('/messages/sources/:id/test', async (_request, reply) => notReady(reply))
  app.get('/messages/settings', async (_request, reply) => answering(reply, 'the settings', async () => ({ settings: await readSettings() })))
  app.put('/messages/settings', async (request, reply) => answering(reply, 'the settings', async () => ({ settings: await saveSettings(bodyOf(request), requestUserId(request)) })))
}
export default messageSourcesRoutes
