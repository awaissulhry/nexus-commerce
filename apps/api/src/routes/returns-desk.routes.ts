/**
 * Returns — To do, Scan in, All returns, Claims, Why they come back, Rules and the one return window. Input, right, status codes; the
 * work is in services/returns/desk/ (no database call here). All paths start with /api/returns/desk.
 *
 *   GET  /to-do?step=&chip=&q=      what waits for us, with every count       GET /count   the numbers of the tabs alone
 *   GET  /all?view=&search=&…       90 days, one page · /all/export.csv       GET /today   the station of today
 *   GET  /find?code=                what a scan means                         POST /from-order · /parcel   a return made here
 *   GET  /bulk?act=&ids=            the question for several · POST /bulk/approve|decline|here|pay
 *   GET  /:id                       the window · /:id/history · /:id/station · /:id/orders?q=
 *   POST /:id/check · /check/undo   "Done" at the station: goods, stock, money, note in one
 *   POST /:id/pay-question · /pay · /paid                 money (orders.refund)
 *   GET  /:id/compare · POST /:id/compare/close|again     did the channel pay? (close and again: orders.refund)
 *   GET  /:id/label-price           what the label costs at the carrier now: the press that buys it names this price
 *   GET  /:id/approve · POST /:id/approve · /decline · /decision/undo · /steps/:stepId/done
 *   GET  /:id/swap?itemId=&toProductId=&leaves= · POST /:id/swap · /swap/go-on · /swap/stop
 *   POST /:id/posted · /here · /close · /reopen · /reason · /order · /notes · /claim · DELETE /:id/notes/:noteId · POST …/restore
 *   GET  /claims?state= · /claims/:id · POST /claims/look · /claims/:id · /claims/:id/undo
 *   GET  /why?days=&channel=&type= · /why/export.csv
 *   GET  /rules · /rules/texts/:kind · POST /rules/try · PUT /rules/cell|grades|words|addresses|texts · POST, PUT, DELETE /rules/exceptions
 *   GET, POST, PATCH, DELETE /api/returns/views           a person's own views of All returns
 *
 * Rights (permissions-manifest.ts): returns.view reads, returns.process works, orders.refund for every address that pays. "Done" with
 * a payment asks for orders.refund in the service. What a return costs us is in no answer of a person without the right to see money.
 * Keys: a press that moves money, goods or makes a return must carry an Idempotency-Key (400 KEY_REQUIRED), and a second press with
 * the same key gets the first answer (lib/command-idempotency.ts).
 */
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify'
import { viewerOf } from '../lib/auth/viewer.js'
import { forExcel } from '../lib/csv.js'
import type { RouteAnswer } from '../lib/route-answer.js'
import { logger } from '../utils/logger.js'
import type { ReturnWho } from '../services/returns/return-actions.service.js'
import { BULK_ACTS, BULK_MAX, bulkQuestion, linesOf, markHere, runBulk, type BulkAct } from '../services/returns/desk/bulk.js'
import { checkReturn, stationView, undoCheck } from '../services/returns/desk/check.js'
import { answerClaim, claimDetail, claimsView, findClaims, makeClaim, undoClaim } from '../services/returns/desk/claims.js'
import { closeAsPaid, compareView, payAgain } from '../services/returns/desk/compare.js'
import { addNote, approve, approveQuestion, closeReturn, decline, dropNote, labelPriceOf, markPosted, reopenReturn, sayDone, setReason, undoDecision, type Answer } from '../services/returns/desk/decide.js'
import { findByCode, matchOrder, ordersFor, parcelWithoutPaper, returnFromOrder } from '../services/returns/desk/find.js'
import { payQuestion, payReturn, paidOutside } from '../services/returns/desk/pay.js'
import { allReturns, exportReturns, returnsToDo, returnTabs } from '../services/returns/desk/read.js'
import { dropException, ruleText, rulesView, saveAddress, saveCell, saveException, saveGrade, saveText, saveWord, tryRules } from '../services/returns/desk/rules-page.js'
import { makeSwap, stopSwap, swapGoesOn, swapQuestion } from '../services/returns/desk/swap.js'
import { stationToday } from '../services/returns/desk/today.js'
import { exportWhy, whyView } from '../services/returns/desk/why.js'
import { returnHistory, returnWindow } from '../services/returns/desk/window.js'
import { viewRoutes } from './saved-view-persistence.routes.js'

type Q = Record<string, string | undefined>
const D = '/returns/desk'
const NOT_HERE = { error: 'This return is not here.', code: 'NOT_FOUND' }
const idOf = (request: FastifyRequest) => (request.params as { id: string }).id
const bodyOf = (request: FastifyRequest): Record<string, never> => (request.body && typeof request.body === 'object' && !Array.isArray(request.body) ? request.body as Record<string, never> : {})
const who = (request: FastifyRequest): ReturnWho => ({ userId: request.authUser?.id ?? null, ip: request.ip ?? null })

/** A read that breaks says so in words; the reason stands in the log. null = there is no such return. */
async function reading<T>(reply: FastifyReply, what: string, work: () => Promise<T>) {
  try { return (await work()) ?? reply.code(404).send(NOT_HERE) } catch (error) {
    logger.error(`returns: ${what} could not be read`, { error: error instanceof Error ? error.message : String(error) })
    return reply.code(500).send({ error: `Nexus could not read ${what}. Try again in a moment.`, code: 'NOT_READ' })
  }
}
async function writing(reply: FastifyReply, what: string, work: () => Promise<Answer | RouteAnswer>) {
  try {
    const answer = await work()
    if ('headers' in answer) return reply.headers(answer.headers).code(answer.status).send(answer.body)
    return answer.ok === false ? reply.code(answer.status).send({ error: answer.error, code: answer.code }) : reply.send(answer.body)
  } catch (error) {
    if ((error as { statusCode?: number }).statusCode) throw error
    logger.error(`returns: ${what} did not work`, { error: error instanceof Error ? error.message : String(error) })
    return reply.code(500).send({ error: 'It did not work. Load the page again and look, before you press once more.', code: 'NOT_DONE' })
  }
}
/** The press has a name of its own, or it does nothing. */
const keyOf = (request: FastifyRequest): string | null => { const header = request.headers['idempotency-key']; const key = (Array.isArray(header) ? header[0] : header)?.trim(); return key ? key.slice(0, 200) : null }
async function keyed(request: FastifyRequest, reply: FastifyReply) { if (!keyOf(request)) await reply.code(400).send({ error: 'This press has no key, so nothing was done. Load the page again.', code: 'KEY_REQUIRED' }) }
const file = (reply: FastifyReply, name: string, body: string) => reply.header('Content-Type', 'text/csv; charset=utf-8').header('Content-Disposition', `attachment; filename="${name}"`).send(forExcel(body))

const returnsDeskRoutes: FastifyPluginAsync = async (app) => {
  const log = { warn: app.log.warn.bind(app.log), error: app.log.error.bind(app.log) }
  viewRoutes(app, '/returns/views', 'returns')

  // ── Lists ─────────────────────────────────────────────────────────
  app.get(`${D}/to-do`, async (request, reply) => reading(reply, 'the returns that need you', async () => returnsToDo(await viewerOf(request), request.query as Q)))
  app.get(`${D}/count`, async (_request, reply) => reading(reply, 'the numbers', async () => returnTabs()))
  app.get(`${D}/all`, async (request, reply) => reading(reply, 'the returns', async () => allReturns(await viewerOf(request), request.query as Q)))
  app.get(`${D}/all/export.csv`, async (request, reply) => reading(reply, 'the file', async () => {
    const out = await exportReturns(await viewerOf(request), request.query as Q)
    return file(reply.header('X-Returns-Rows', String(out.rows)).header('X-Returns-Cut', out.cut ? '1' : '0'), out.filename, out.body)
  }))

  // ── The station ───────────────────────────────────────────────────
  app.get(`${D}/today`, async (request, reply) => reading(reply, 'the station', async () => stationToday(await viewerOf(request))))
  app.get(`${D}/find`, async (request, reply) => reading(reply, 'this number', async () => findByCode((request.query as Q).code, await viewerOf(request))))
  app.post(`${D}/from-order`, { preHandler: keyed }, async (request, reply) => writing(reply, 'a return from an order', async () => returnFromOrder(bodyOf(request), keyOf(request), who(request), log)))
  app.post(`${D}/parcel`, { preHandler: keyed }, async (request, reply) => writing(reply, 'a parcel without a paper', async () => parcelWithoutPaper(bodyOf(request), keyOf(request), who(request))))
  app.get(`${D}/:id/station`, async (request, reply) => reading(reply, 'this return', async () => stationView(idOf(request), await viewerOf(request))))
  app.get(`${D}/:id/orders`, async (request, reply) => reading(reply, 'the orders', async () => ordersFor(idOf(request), (request.query as Q).q ?? '')))
  app.post(`${D}/:id/order`, async (request, reply) => writing(reply, 'to note the order', async () => matchOrder(idOf(request), bodyOf(request).orderId, who(request))))
  app.post(`${D}/:id/check`, { preHandler: keyed }, async (request, reply) => writing(reply, 'the check', async () => checkReturn(idOf(request), bodyOf(request) as never, await viewerOf(request), who(request), log, keyOf(request)!)))
  app.post(`${D}/:id/check/undo`, async (request, reply) => writing(reply, 'the undo of a check', async () => undoCheck(idOf(request), String(bodyOf(request).checkId ?? ''), who(request))))
  app.post(`${D}/:id/here`, async (request, reply) => writing(reply, 'to note the parcel', async () => markHere(idOf(request), who(request), log)))
  app.post(`${D}/:id/posted`, async (request, reply) => writing(reply, 'to note the way back', async () => markPosted(idOf(request), bodyOf(request), who(request))))

  // ── Several at once ───────────────────────────────────────────────
  app.get(`${D}/bulk`, async (request, reply) => {
    const q = request.query as Q
    const act = BULK_ACTS.find((a) => a === q.act)
    if (!act) return reply.code(400).send({ error: 'Say what to do with them.', code: 'BAD_INPUT' })
    return reading(reply, 'these returns', async () => bulkQuestion(act, (q.ids ?? '').split(',').filter(Boolean), await viewerOf(request)))
  })
  const several = (act: BulkAct) => async (request: FastifyRequest, reply: FastifyReply) => {
    const items = linesOf(bodyOf(request).items)
    if (!items.length) return reply.code(400).send({ error: 'Tick one return first.', code: 'BAD_INPUT' })
    if (items.length > BULK_MAX) return reply.code(400).send({ error: `At most ${BULK_MAX} at once. Nothing was done.`, code: 'TOO_MANY' })
    return reply.send(await runBulk(act, items, bodyOf(request), who(request), log))
  }
  for (const act of BULK_ACTS) app.post(`${D}/bulk/${act}`, { preHandler: keyed }, several(act))

  // ── Money ─────────────────────────────────────────────────────────
  // A question: it reads (POST, because the chosen amounts are a body).
  app.post(`${D}/:id/pay-question`, async (request, reply) => reading(reply, 'the amount', async () => payQuestion(idOf(request), await viewerOf(request), bodyOf(request))))
  app.post(`${D}/:id/pay`, { preHandler: keyed }, async (request, reply) => writing(reply, 'the payment', async () => payReturn(idOf(request), bodyOf(request) as never, who(request), log)))
  app.post(`${D}/:id/paid`, { preHandler: keyed }, async (request, reply) => writing(reply, 'to note the payment', async () => paidOutside(idOf(request), bodyOf(request), who(request), log)))
  app.get(`${D}/:id/compare`, async (request, reply) => reading(reply, 'the payments', async () => compareView(idOf(request), await viewerOf(request))))
  app.post(`${D}/:id/compare/close`, async (request, reply) => writing(reply, 'to close the payment', async () => closeAsPaid(idOf(request), who(request), log)))
  app.post(`${D}/:id/compare/again`, { preHandler: keyed }, async (request, reply) => writing(reply, 'the payment', async () => payAgain(idOf(request), who(request), log)))

  // ── Yes, no, another size ─────────────────────────────────────────
  app.get(`${D}/:id/approve`, async (request, reply) => reading(reply, 'this return', async () => approveQuestion(idOf(request), await viewerOf(request))))
  app.get(`${D}/:id/label-price`, async (request, reply) => reading(reply, 'the price', async () => labelPriceOf(idOf(request), await viewerOf(request))))
  app.post(`${D}/:id/approve`, { preHandler: keyed }, async (request, reply) => writing(reply, 'the yes', async () => approve(idOf(request), bodyOf(request), who(request))))
  app.post(`${D}/:id/decline`, { preHandler: keyed }, async (request, reply) => writing(reply, 'the no', async () => decline(idOf(request), bodyOf(request), who(request))))
  app.post(`${D}/:id/decision/undo`, async (request, reply) => writing(reply, 'the undo', async () => undoDecision(idOf(request), (bodyOf(request).stepId as string | undefined) ?? null, who(request))))
  app.post(`${D}/:id/steps/:stepId/done`, async (request, reply) => writing(reply, 'to note it', async () => sayDone(idOf(request), (request.params as { stepId: string }).stepId, who(request))))
  app.get(`${D}/:id/swap`, async (request, reply) => reading(reply, 'the sizes', async () => swapQuestion(idOf(request), request.query as Q, await viewerOf(request))))
  app.post(`${D}/:id/swap`, { preHandler: keyed }, async (request, reply) => writing(reply, 'the swap', async () => makeSwap(idOf(request), bodyOf(request), who(request))))
  app.post(`${D}/:id/swap/go-on`, async (request, reply) => writing(reply, 'the answer', async () => swapGoesOn(idOf(request), bodyOf(request), who(request))))
  app.post(`${D}/:id/swap/stop`, async (request, reply) => writing(reply, 'to stop the swap', async () => stopSwap(idOf(request), who(request))))

  // ── Small things of the window ────────────────────────────────────
  app.post(`${D}/:id/close`, async (request, reply) => writing(reply, 'to close the return', async () => closeReturn(idOf(request), bodyOf(request), who(request))))
  app.post(`${D}/:id/reopen`, async (request, reply) => writing(reply, 'to open the return', async () => reopenReturn(idOf(request), who(request))))
  app.post(`${D}/:id/reason`, async (request, reply) => writing(reply, 'the reason', async () => setReason(idOf(request), bodyOf(request).reasonId ?? null, who(request))))
  app.post(`${D}/:id/notes`, async (request, reply) => writing(reply, 'the note', async () => addNote(idOf(request), bodyOf(request).text, who(request))))
  app.delete(`${D}/:id/notes/:noteId`, async (request, reply) => writing(reply, 'the note', async () => dropNote(idOf(request), (request.params as { noteId: string }).noteId, false)))
  app.post(`${D}/:id/notes/:noteId/restore`, async (request, reply) => writing(reply, 'the note', async () => dropNote(idOf(request), (request.params as { noteId: string }).noteId, true)))
  app.post(`${D}/:id/claim`, async (request, reply) => writing(reply, 'the claim', async (): Promise<Answer> => { const made = await makeClaim(idOf(request), bodyOf(request), who(request).userId); return made.ok === false ? made : { ok: true, body: { id: made.id } } }))

  // ── Claims ────────────────────────────────────────────────────────
  app.get(`${D}/claims`, async (request, reply) => reading(reply, 'the claims', async () => { const [view, tabs] = await Promise.all([claimsView(request.query as Q, await viewerOf(request)), returnTabs()]); return { ...view, tabs } }))
  app.post(`${D}/claims/look`, async (_request, reply) => writing(reply, 'to look for claims', async () => ({ ok: true, body: { ...(await findClaims()) } })))
  app.get(`${D}/claims/:id`, async (request, reply) => reading(reply, 'this claim', async () => claimDetail(idOf(request), await viewerOf(request))))
  app.post(`${D}/claims/:id`, async (request, reply) => writing(reply, 'the claim', async (): Promise<Answer> => { const a = await answerClaim(idOf(request), bodyOf(request), who(request).userId); return a.ok === false ? a : { ok: true, body: { id: idOf(request), undo: a.undo.before } } }))
  app.post(`${D}/claims/:id/undo`, async (request, reply) => writing(reply, 'the undo', async (): Promise<Answer> => { const a = await undoClaim(idOf(request), (bodyOf(request).before ?? {}) as Record<string, unknown>, who(request).userId); return a.ok === false ? a : { ok: true, body: { id: idOf(request) } } }))

  // ── Why they come back ────────────────────────────────────────────
  app.get(`${D}/why`, async (request, reply) => reading(reply, 'why they come back', async () => whyView(await viewerOf(request), request.query as Q)))
  app.get(`${D}/why/export.csv`, async (request, reply) => reading(reply, 'the file', async () => { const out = await exportWhy(await viewerOf(request), request.query as Q); return file(reply, out.filename, out.body) }))

  // ── Rules ─────────────────────────────────────────────────────────
  app.get(`${D}/rules`, async (request, reply) => reading(reply, 'the rules', async () => rulesView(await viewerOf(request))))
  app.get(`${D}/rules/texts/:kind`, async (request, reply) => reading(reply, 'this text', async () => ruleText((request.params as { kind: string }).kind)))
  app.post(`${D}/rules/try`, async (request, reply) => writing(reply, 'to try the rules', async () => { const out = await tryRules(bodyOf(request)); return 'lines' in out ? { ok: true, body: { ...out } } : out }))
  app.put(`${D}/rules/cell`, async (request, reply) => writing(reply, 'the rule', async () => saveCell(bodyOf(request), who(request), await viewerOf(request))))
  app.put(`${D}/rules/grades`, async (request, reply) => writing(reply, 'the grade', async () => saveGrade(bodyOf(request), who(request))))
  app.put(`${D}/rules/words`, async (request, reply) => writing(reply, 'the word', async () => saveWord(bodyOf(request), who(request))))
  app.put(`${D}/rules/addresses`, async (request, reply) => writing(reply, 'the address', async () => saveAddress(bodyOf(request), who(request))))
  app.put(`${D}/rules/texts`, async (request, reply) => writing(reply, 'the text', async () => saveText(bodyOf(request), who(request))))
  app.post(`${D}/rules/exceptions`, async (request, reply) => writing(reply, 'the exception', async () => saveException(null, bodyOf(request), who(request))))
  app.put(`${D}/rules/exceptions/:id`, async (request, reply) => writing(reply, 'the exception', async () => saveException(idOf(request), bodyOf(request), who(request))))
  app.delete(`${D}/rules/exceptions/:id`, async (request, reply) => writing(reply, 'the exception', async () => dropException(idOf(request), who(request))))

  // ── The window ────────────────────────────────────────────────────
  app.get(`${D}/:id`, async (request, reply) => reading(reply, 'this return', async () => returnWindow(idOf(request), await viewerOf(request))))
  app.get(`${D}/:id/history`, async (request, reply) => reading(reply, 'what happened', async () => returnHistory(idOf(request))))
}
export default returnsDeskRoutes
