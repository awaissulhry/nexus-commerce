/**
 * Messages › Templates — the saved answers.
 *
 *   GET /api/messages/templates   all of them, most used first, with their use of 30 days and the channels that refuse one
 *   Not ready yet, 501: POST /templates, PATCH /templates/:id, DELETE /templates/:id
 */
import type { FastifyPluginAsync } from 'fastify'
import { answering, notReady } from '../services/messages/route-answer.js'
import { readTemplates } from '../services/messages/template-read.js'

const messageTemplatesRoutes: FastifyPluginAsync = async (app) => {
  app.get('/messages/templates', async (_request, reply) => answering(reply, 'the saved answers', async () => ({ templates: await readTemplates() })))
  app.post('/messages/templates', async (_request, reply) => notReady(reply))
  app.patch('/messages/templates/:id', async (_request, reply) => notReady(reply))
  app.delete('/messages/templates/:id', async (_request, reply) => notReady(reply))
}
export default messageTemplatesRoutes
