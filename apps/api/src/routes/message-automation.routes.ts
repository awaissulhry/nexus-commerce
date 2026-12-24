/**
 * Messages › Automatic — what Nexus asks buyers by itself.
 *
 *   GET /api/messages/automation                    the big switch, the rules, the runs (next, sent, not sent)
 *   GET /api/messages/automation/rules/:id/texts    the own texts of one rule
 *   Not ready yet, 501: every write (mode, pause, resume, rules, texts, translate, preview, test-mail, runs/:id/stop|send).
 *   Nothing here sends: the engine is services/messages/automation, behind its own switches.
 */
import type { FastifyPluginAsync } from 'fastify'
import { readAutomation, readRuleTexts } from '../services/messages/automation/read.js'
import { refuse } from '../services/messages/refusal.js'
import { answering, notReady } from '../services/messages/route-answer.js'

const messageAutomationRoutes: FastifyPluginAsync = async (app) => {
  app.get('/messages/automation', async (_request, reply) => answering(reply, 'the automatic messages', () => readAutomation()))
  app.get<{ Params: { id: string } }>('/messages/automation/rules/:id/texts', async (request, reply) => answering(reply, 'the texts of a rule', async () => ({ texts: await readRuleTexts(request.params.id) ?? refuse('NOT_FOUND', 'This rule is not here.') })))
  for (const path of ['mode', 'pause', 'resume', 'rules', 'rules/:id/test', 'rules/:id/back', 'translate', 'preview', 'test-mail', 'runs/:id/stop', 'runs/:id/send']) app.post(`/messages/automation/${path}`, async (_request, reply) => notReady(reply))
  app.patch('/messages/automation/rules/:id', async (_request, reply) => notReady(reply))
  app.put('/messages/automation/rules/:id/texts', async (_request, reply) => notReady(reply))
}
export default messageAutomationRoutes
