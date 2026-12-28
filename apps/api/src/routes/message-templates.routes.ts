/**
 * Messages › Templates — the saved answers. Input and status codes; the work is in services/messages/template-*.ts.
 *
 *   GET    /api/messages/templates              all of them, most used first, with the channels that refuse one
 *   POST   /api/messages/templates              a new one            PATCH …/:id   changes it (`version` guards it)
 *   DELETE /api/messages/templates/:id          takes it out          DELETE …/:id?undo=1   brings it back
 *   POST   /api/messages/templates/translate    one text into another language   …/write   a new version from Claude
 *                                              (both only come back to the box; Save stays with the person)
 */
import type { FastifyPluginAsync } from 'fastify'
import { requestUserId } from '../lib/auth/request-permission.js'
import { MESSAGE_LANGUAGES, type MessageLanguage } from '@nexus/shared/message-language'
import { rewriteText, translateText } from '../services/messages/automation/text-store.js'
import { refuse } from '../services/messages/refusal.js'
import { answering, bodyOf } from '../services/messages/route-answer.js'
import { readTemplates } from '../services/messages/template-read.js'
import { createTemplate, deleteTemplate, saveTemplate } from '../services/messages/template-store.js'

type Id = { Params: { id: string } }
const language = (value: unknown): MessageLanguage => MESSAGE_LANGUAGES.find((l) => l === value) ?? refuse('BAD_INPUT', 'Choose a language.')
const words = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')
const messageTemplatesRoutes: FastifyPluginAsync = async (app) => {
  app.get('/messages/templates', async (_request, reply) => answering(reply, 'the saved answers', async () => ({ templates: await readTemplates() })))
  app.post('/messages/templates', async (request, reply) => answering(reply, 'a new saved answer', async () => { const id = await createTemplate(bodyOf(request), requestUserId(request)); return { id, templates: await readTemplates() } }))
  app.post('/messages/templates/translate', async (request, reply) => answering(reply, 'translating an answer', async () => { const body = bodyOf(request); return { text: await translateText(words(body.id) || 'new', words(body.text), language(body.from), language(body.to), 'MessageTemplate') } }))
  app.post('/messages/templates/write', async (request, reply) => answering(reply, 'writing an answer', async () => { const body = bodyOf(request); return rewriteText(words(body.id) || 'new', { text: words(body.text), language: language(body.language), about: 'It is a saved answer to a question of a buyer.' }, 'MessageTemplate') }))
  app.patch<Id>('/messages/templates/:id', async (request, reply) => answering(reply, 'saving an answer', async () => { await saveTemplate(request.params.id, bodyOf(request), requestUserId(request)); return { id: request.params.id, templates: await readTemplates() } }))
  app.delete<Id & { Querystring: { undo?: string } }>('/messages/templates/:id', async (request, reply) => answering(reply, 'deleting an answer', async () => { await deleteTemplate(request.params.id, requestUserId(request), request.query.undo === '1'); return { templates: await readTemplates() } }))
}
export default messageTemplatesRoutes
