/**
 * Messages › Automatic — what Nexus asks buyers by itself. Input, right, status codes; the work is in
 * services/messages/automation (no database call here).
 *
 *   GET    /api/messages/automation?all=1             the big switch, the rules, the log
 *   POST   …/mode {mode, yes?}  …/pause  …/resume     Off · Drafts first · Sends by itself (asks once more; shut today)
 *   POST   …/rules · PATCH, DELETE …/rules/:id        a message; `version` guards it
 *   POST   …/rules/:id/back                           the values before the last change
 *   POST   …/rules/:id/test                           who would be asked now; writes nothing
 *   GET    …/rules/:id/texts[?level=&targetId=]       the table of texts, or one product with all its levels
 *   PUT    …/rules/:id/texts                          saves one place
 *   POST   …/translate                                {ruleId} fills what is missing · {ruleId, text, from, to} one text
 *   POST   …/rules/:id/write                          a new version of a text from Claude; Save stays with the person
 *   POST   …/preview                                  what the buyer reads · …/test-mail to the signed-in person only
 *   POST   …/runs/:id/send|stop                       one line of the log
 *
 * Nothing here sends by itself: the engine (jobs/messages-automation.job.ts) writes drafts, behind its own switches.
 */
import type { FastifyPluginAsync } from 'fastify'
import { MESSAGE_LANGUAGES, type MessageLanguage } from '@nexus/shared/message-language'
import { requestUserId } from '../lib/auth/request-permission.js'
import { preview, testMail, testRun } from '../services/messages/automation/preview.js'
import { readAutomation } from '../services/messages/automation/read.js'
import { createRule, deleteRule, goBack, pauseAll, resumeAll, saveRule, setMode } from '../services/messages/automation/rule-store.js'
import { sendRun, stopOne } from '../services/messages/automation/run-actions.js'
import { readTextsTable, readTextWindow, saveTexts, translateGaps, translateText, writeText } from '../services/messages/automation/text-store.js'
import { refuse } from '../services/messages/refusal.js'
import { answering, bodyOf, pressKey } from '../services/messages/route-answer.js'

type Id = { Params: { id: string } }
const language = (value: unknown): MessageLanguage => MESSAGE_LANGUAGES.find((l) => l === value) ?? refuse('BAD_INPUT', 'Choose a language.')

const messageAutomationRoutes: FastifyPluginAsync = async (app) => {
  const at = '/messages/automation'
  app.get<{ Querystring: { all?: string } }>(at, async (request, reply) => answering(reply, 'the automatic messages', () => readAutomation({ all: request.query.all === '1' })))

  app.post(`${at}/mode`, async (request, reply) => answering(reply, 'the switch of the automatic messages', async () => { await setMode(bodyOf(request), requestUserId(request)); return readAutomation() }))
  app.post(`${at}/pause`, async (request, reply) => answering(reply, 'pausing the automatic messages', async () => { const { stopped } = await pauseAll(requestUserId(request)); return { ...(await readAutomation()), stopped } }))
  app.post(`${at}/resume`, async (request, reply) => answering(reply, 'resuming the automatic messages', async () => { await resumeAll(requestUserId(request)); return readAutomation() }))

  app.post(`${at}/rules`, async (request, reply) => answering(reply, 'a new automatic message', async () => ({ id: await createRule(bodyOf(request), requestUserId(request)) })))
  app.patch<Id>(`${at}/rules/:id`, async (request, reply) => answering(reply, 'saving an automatic message', async () => ({ id: await saveRule(request.params.id, bodyOf(request), requestUserId(request)) })))
  app.delete<Id>(`${at}/rules/:id`, async (request, reply) => answering(reply, 'deleting an automatic message', async () => { await deleteRule(request.params.id, requestUserId(request)); return { ok: true } }))
  app.post<Id>(`${at}/rules/:id/back`, async (request, reply) => answering(reply, 'going back to the last version', async () => ({ id: await goBack(request.params.id, bodyOf(request), requestUserId(request)) })))
  app.post<Id>(`${at}/rules/:id/test`, async (request, reply) => answering(reply, 'a test run', () => testRun(request.params.id, bodyOf(request))))

  app.get<Id & { Querystring: { level?: string; targetId?: string } }>(`${at}/rules/:id/texts`, async (request, reply) => answering<unknown>(reply, 'the texts', () => (request.query.level ? readTextWindow(request.params.id, request.query.level, request.query.targetId ?? '') : readTextsTable(request.params.id))))
  app.put<Id>(`${at}/rules/:id/texts`, async (request, reply) => answering(reply, 'saving a text', () => saveTexts(request.params.id, bodyOf(request), requestUserId(request))))
  app.post<Id>(`${at}/rules/:id/write`, async (request, reply) => answering(reply, 'writing a text', () => writeText(request.params.id, bodyOf(request))))
  app.post(`${at}/translate`, async (request, reply) => answering<unknown>(reply, 'translating a text', async () => {
    const body = bodyOf(request)
    const ruleId = typeof body.ruleId === 'string' && body.ruleId ? body.ruleId : refuse('BAD_INPUT')
    return typeof body.text === 'string' ? { text: await translateText(ruleId, body.text, language(body.from), language(body.to)) } : translateGaps(ruleId, requestUserId(request))
  }))
  app.post(`${at}/preview`, async (request, reply) => answering(reply, 'a preview', () => preview(bodyOf(request))))
  app.post(`${at}/test-mail`, async (request, reply) => answering(reply, 'a test mail', () => testMail(bodyOf(request), requestUserId(request))))

  app.post<Id>(`${at}/runs/:id/send`, async (request, reply) => answering(reply, 'sending a draft', () => sendRun(request.params.id, { actor: requestUserId(request), sendKey: pressKey(request) })))
  app.post<Id>(`${at}/runs/:id/stop`, async (request, reply) => answering(reply, 'stopping a message', async () => { await stopOne(request.params.id, requestUserId(request)); return { ok: true } }))
}
export default messageAutomationRoutes
