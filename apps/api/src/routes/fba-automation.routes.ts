/**
 * FBA automation (visual pass B5c) — rules, runs, proposals (Approve → a DRAFT), the business level and the FBA settings
 * save. Spec: docs/fulfillment-redesign/outbound-v2/visual/notes/P3-backend.md PR5c.
 * All under `/api/fba/inbound` → permission `inbound.manage` (permissions-manifest.ts, no change). Zero database calls here
 * (check-route-prisma-ratchet): parse, call `services/fba-automation/*`, map a thrown error to `{ ok: false, code, error }`.
 *
 *   GET    /fba/inbound/automation                                   → home: level + env, kill, run time, rules, counts
 *   GET    /fba/inbound/automation/rules                             → rules
 *   POST   /fba/inbound/automation/rules             (Idempotency-Key) → 201 rule (starts OFF)
 *   PATCH  /fba/inbound/automation/rules/:id                         → rule (level OFF | WATCH | PROPOSE | AUTO; AUTO = server switch + Owner)
 *                                                                      FB-17d: { expectUpdatedAt? } another updatedAt → 409 CHANGED { words }
 *   DELETE /fba/inbound/automation/rules/:id                         → { id, deleted } (soft)
 *   POST   /fba/inbound/automation/rules/:id/test                    → the run's answer, nothing saved
 *   POST   /fba/inbound/automation/rules/:id/run     (Idempotency-Key) → Run now (watch only)
 *   GET    /fba/inbound/automation/runs?ruleId=&cursor=&limit=&days= → run log (FB-17d: triggerSku; per card planId + booking)
 *   GET    /fba/inbound/automation/runs/:id?cursor=&limit=&decision= → one run + its SKU lines
 *   GET    /fba/inbound/automation/skus/:productId/history?days=60   → a SKU's decisions per day
 *   GET    /fba/inbound/automation/proposals?status=&ruleId=&cursor=&limit= → cards + counts per status
 *   GET    /fba/inbound/automation/proposals/:id                     → one card (lines with snapshot, image, FNSKU)
 *   PATCH  /fba/inbound/automation/proposals/:id                     → Edit quantities { lines: [{ productId, units, reason }] }
 *   POST   /fba/inbound/automation/proposals/:id/skip   (Idempotency-Key) → { reason, productIds?, snooze?, shown? } snooze = no run
 *                                                                      proposes these SKUs for this From → To for 7 days; shown = the
 *                                                                      SKUs the person saw (another one on the card since → 409)
 *   POST   /fba/inbound/automation/proposals/:id/approve (Idempotency-Key) → { proposal, planId, added, refused };
 *                                                                      { newDraft: true } = into a new draft beside the open one
 *   POST   /fba/inbound/automation/proposals/:id/undo   (Idempotency-Key) → card open again (+ removed lines, awake = snoozes ended)
 *   GET    /fba/inbound/automation/snoozes                           → the SKUs that sleep: until, by whom, why, Amazon's stock now
 *   POST   /fba/inbound/automation/snoozes/:id/wake     (Idempotency-Key) → { until } as the page showed it; ends it now
 *   PUT    /fba/inbound/automation/level                             → { mode, reason?, confirm? } the business switch
 *                                                                      (WATCH = OBSERVE; AUTO = server switch + Owner)
 *   GET    /fba/inbound/automation/limits                            → FB-11 limits Auto keeps (defaults, month used, who)
 *                                                                      (FB-17d: updatedAt, updatedBy, sendsThisMonth)
 *   PUT    /fba/inbound/automation/limits          (Idempotency-Key) → save them (raising a € limit: Owner only;
 *                                                                      FB-17d { expectUpdatedAt? } → 409 CHANGED)
 *   POST   /fba/inbound/automation/limits/replay                     → FB-12 proposed limits over the last 30 nights (READ ONLY: no key)
 *   GET    /fba/inbound/automation/today                             → FB-12 the Today tab in one read (F30 F31 F42; FB-17d:
 *                                                                      turnOnAuto, bookedWindows, viewer.businessName)
 *   GET    /fba/inbound/automation/decisions?runId=&proposalId=&ruleId=&verdict=&cursor=&limit=&days= → one per send (F38)
 *                                                                      (FB-17d: boxes, pallets, booking: who, mode, €, void window, voided + refund)
 *   GET    /fba/inbound/automation/exceptions?code=&market=&ruleId=&status=&cursor=&limit= → FB-13 cards with an exception,
 *                                                                      newest first (status PENDING by default, or ALL)
 *   GET    /fba/inbound/automation/exceptions/:id                    → FB-13 the exception window (F36): card, proposal, limits, "1 of 2"
 *   POST   /fba/inbound/automation/exceptions/:id/decide (Idempotency-Key) → { code, fixId, version, reason? } a person's
 *                                                                      fix; changed meanwhile → 409; QUOTE / BOOK fixes ask Amazon
 *                                                                      or book (FB-17; BOOK needs { expectCents }); a fix not
 *                                                                      built yet → 409 COMES_LATER (pallets FB-18), a page → 400
 *   GET    /fba/inbound/automation/stop                              → FB-17 the emergency stop: state, who/when, open void windows
 *   POST   /fba/inbound/automation/stop          (Idempotency-Key) → { voidOpen? } anyone with the FBA role stops every FBA
 *                                                                      automation (Auto's unconfirmed picks back to a person)
 *   POST   /fba/inbound/automation/start         (Idempotency-Key) → Start again: the Owner only (403)
 *   GET    /fba/inbound/plans/:id/book                               → FB-17 "Book now": Auto's pick and its € (no Amazon call)
 *   POST   /fba/inbound/plans/:id/book           (Idempotency-Key) → { expectCents } a person books it; another € → 409
 *   GET    /fba/inbound/plans/:id/pallets                            → FB-18 the pallets entered + Amazon's partnered pallet
 *                                                                      option (€, carrier, void window); gates off → held + words
 *   POST   /fba/inbound/plans/:id/pallets        (Idempotency-Key) → { pallets: [{ lengthCm, widthCm, heightCm, weightKg,
 *                                                                      quantity, stackable }], freightClass?, declaredValueCents?,
 *                                                                      readyToShipOn } a person asks Amazon for a pallet quote
 *                                                                      (the runner asks; nothing booked); gates off → 409 COMES_LATER
 *   POST   /fba/inbound/plans/:id/pallets/book   (Idempotency-Key) → { expectCents } a person books the pallet (never Auto);
 *                                                                      another € → 409; gates off → 409 COMES_LATER
 *   GET    /fba/inbound/plans/:id/void                               → FB-17 the booking: €, carrier, Amazon's voidableUntil
 *   POST   /fba/inbound/plans/:id/void           (Idempotency-Key) → Void now while now < voidableUntil (else 409
 *                                                                      VOID_WINDOW_CLOSED with the words); Amazon's cancel
 *                                                                      runs in the runner (writes off → HELD)
 *   GET    /fba/inbound/settings                                     → BrandSettings.fba* + fbaAuto*
 *   PUT    /fba/inbound/settings                                     → save them (kill switch: Owner only)
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { sessionActor } from '../lib/auth/request-permission.js'
import { changeEngineSwitch } from '../services/automation/engine-switch.service.js'
import { listDecisions, readLimits, replayLimits, saveLimits } from '../services/fba-automation/auto-limits.service.js'
import { FbaAutoError, assertMayTurnOnAuto, fbaLevelIn, fbaLevelOut, type FbaAutoActor } from '../services/fba-automation/common.js'
import {
  approveProposal, editProposal, listProposals, readProposal, skipProposal, undoProposal,
} from '../services/fba-automation/proposals.service.js'
import {
  automationHome, createRule, deleteRule, listRules, listRuns, readRun, skuHistory, updateRule,
} from '../services/fba-automation/rules.service.js'
import { runNow, testRule } from '../services/fba-automation/run.service.js'
import { listSnoozes, wakeSnooze } from '../services/fba-automation/snooze.service.js'
import { readFbaSettings, saveFbaSettings } from '../services/fba-automation/settings.service.js'
import { fbaToday } from '../services/fba-automation/today.service.js'
import { decideException, listExceptions, readException } from '../services/fba-automation/exceptions.service.js'
import { bookPlan, readBookPick } from '../services/fba-automation/auto-chain.service.js'
import { emergencyStop, readStop, startAgain } from '../services/fba-automation/emergency-stop.service.js'
import { readBooking, voidPlan } from '../services/fba-inbound/booking.service.js'
import { askPalletQuotes, bookPallet, readPallets } from '../services/fba-inbound/pallets.service.js'
import { FbaSendError } from '../services/fba-inbound/contract.js'

function actorOf(request: FastifyRequest): FbaAutoActor {
  const user = request.authUser
  return { actor: user?.email ?? user?.id ?? 'fba-automation', userId: sessionActor(request) ?? null, isOwner: user?.roleKeys?.includes('OWNER') ?? false }
}

const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value.trim() : null)
const int = (value: unknown): number | null => {
  const n = typeof value === 'string' && value.trim() ? Number(value) : NaN
  return Number.isInteger(n) ? n : null
}

async function answer<T>(reply: FastifyReply, work: () => Promise<T>, okStatus = 200) {
  try {
    return reply.code(okStatus).send(await work())
  } catch (error) {
    if (error instanceof FbaAutoError) return reply.code(error.httpStatus).send({ ok: false, code: error.code, error: error.message, ...(error.code === 'CHANGED' ? { words: error.message } : {}) })
    if (error instanceof FbaSendError) return reply.code(error.httpStatus).send({ ok: false, code: error.code, error: error.message })
    // Never log a request body: only the route and the message.
    reply.request.log.error({ route: reply.request.routeOptions.url, message: error instanceof Error ? error.message : String(error) }, '[fba-automation] failed')
    return reply.code(500).send({ ok: false, code: 'FAILED', error: error instanceof Error ? error.message : String(error) })
  }
}

const body = (request: FastifyRequest) => (request.body ?? {}) as Record<string, unknown>
const idOf = (request: FastifyRequest) => (request.params as { id: string }).id

export default async function fbaAutomationRoutes(app: FastifyInstance) {
  app.get('/fba/inbound/automation', async (_request, reply) => answer(reply, () => automationHome()))

  app.get('/fba/inbound/automation/rules', async (_request, reply) => answer(reply, async () => ({ rules: await listRules() })))
  app.post('/fba/inbound/automation/rules', async (request, reply) => answer(reply, () => createRule(body(request), actorOf(request)), 201))
  app.patch('/fba/inbound/automation/rules/:id', async (request, reply) => answer(reply, () => updateRule(idOf(request), body(request), actorOf(request))))
  app.delete('/fba/inbound/automation/rules/:id', async (request, reply) => answer(reply, () => deleteRule(idOf(request), actorOf(request))))
  app.post('/fba/inbound/automation/rules/:id/test', async (request, reply) => answer(reply, () => testRule(idOf(request))))
  app.post('/fba/inbound/automation/rules/:id/run', async (request, reply) => answer(reply, () => runNow(idOf(request), actorOf(request))))

  app.get('/fba/inbound/automation/runs', async (request, reply) => {
    const q = (request.query ?? {}) as Record<string, unknown>
    return answer(reply, () => listRuns({ ruleId: text(q.ruleId), cursor: text(q.cursor), limit: int(q.limit), days: int(q.days) }))
  })
  app.get('/fba/inbound/automation/runs/:id', async (request, reply) => {
    const q = (request.query ?? {}) as Record<string, unknown>
    return answer(reply, () => readRun(idOf(request), { cursor: text(q.cursor), limit: int(q.limit), decision: text(q.decision) }))
  })
  app.get('/fba/inbound/automation/skus/:productId/history', async (request, reply) => {
    const { productId } = request.params as { productId: string }
    return answer(reply, () => skuHistory(productId, int(((request.query ?? {}) as Record<string, unknown>).days)))
  })

  app.get('/fba/inbound/automation/proposals', async (request, reply) => {
    const q = (request.query ?? {}) as Record<string, unknown>
    return answer(reply, () => listProposals({ status: text(q.status), ruleId: text(q.ruleId), cursor: text(q.cursor), limit: int(q.limit) }))
  })
  app.get('/fba/inbound/automation/proposals/:id', async (request, reply) => answer(reply, () => readProposal(idOf(request))))
  app.patch('/fba/inbound/automation/proposals/:id', async (request, reply) => answer(reply, () => editProposal(idOf(request), body(request), actorOf(request))))
  app.post('/fba/inbound/automation/proposals/:id/skip', async (request, reply) => answer(reply, () => skipProposal(idOf(request), body(request), actorOf(request))))
  app.post('/fba/inbound/automation/proposals/:id/approve', async (request, reply) => answer(reply, () => approveProposal(idOf(request), actorOf(request), body(request))))
  app.post('/fba/inbound/automation/proposals/:id/undo', async (request, reply) => answer(reply, () => undoProposal(idOf(request), actorOf(request))))
  app.get('/fba/inbound/automation/snoozes', async (_request, reply) => answer(reply, () => listSnoozes()))
  app.post('/fba/inbound/automation/snoozes/:id/wake', async (request, reply) => answer(reply, () => wakeSnooze(idOf(request), body(request), actorOf(request))))

  app.put('/fba/inbound/automation/level', async (request, reply) => {
    const b = body(request)
    return answer(reply, async () => {
      const who = actorOf(request)
      // FB-11: WATCH is OBSERVE; AUTO (Auto within limits) needs the server switch AND the Owner.
      const mode = fbaLevelIn(b.mode)
      if (mode === 'AUTO') assertMayTurnOnAuto(who)
      const result = await changeEngineSwitch('fba-send', mode ?? (typeof b.mode === 'string' ? b.mode : ''), who.userId, { reason: text(b.reason), confirmUp: b.confirm === true })
      if ('error' in result) throw new FbaAutoError(result.status === 404 ? 'NOT_FOUND' : result.status === 400 ? 'REFUSED' : 'CONFLICT', result.error)
      return { ...result, from: fbaLevelOut(result.from), mode: fbaLevelOut(result.mode), env: { ...result.env, ceiling: fbaLevelOut(result.env.ceiling) } }
    })
  })

  app.get('/fba/inbound/automation/limits', async (_request, reply) => answer(reply, () => readLimits()))
  app.put('/fba/inbound/automation/limits', async (request, reply) => answer(reply, () => saveLimits(body(request), actorOf(request))))
  // FB-12: a read that takes a body — writes nothing, so no Idempotency-Key.
  app.post('/fba/inbound/automation/limits/replay', async (request, reply) => answer(reply, () => replayLimits(request.body ?? {})))
  app.get('/fba/inbound/automation/today', async (request, reply) => answer(reply, () => fbaToday(actorOf(request))))
  app.get('/fba/inbound/automation/decisions', async (request, reply) => {
    const q = (request.query ?? {}) as Record<string, unknown>
    return answer(reply, () => listDecisions({
      runId: text(q.runId), proposalId: text(q.proposalId), ruleId: text(q.ruleId), verdict: text(q.verdict), cursor: text(q.cursor), limit: int(q.limit), days: int(q.days),
    }))
  })

  app.get('/fba/inbound/automation/exceptions', async (request, reply) => {
    const q = (request.query ?? {}) as Record<string, unknown>
    return answer(reply, () => listExceptions({
      code: text(q.code), market: text(q.market), ruleId: text(q.ruleId), status: text(q.status), cursor: text(q.cursor), limit: int(q.limit),
    }))
  })
  app.get('/fba/inbound/automation/exceptions/:id', async (request, reply) => answer(reply, () => readException(idOf(request), actorOf(request))))
  app.post('/fba/inbound/automation/exceptions/:id/decide', async (request, reply) => answer(reply, () => decideException(idOf(request), body(request), actorOf(request))))

  // FB-17 — the emergency stop (anyone with the FBA role; Start again: the Owner), "Book now" and "Void now".
  app.get('/fba/inbound/automation/stop', async (request, reply) => answer(reply, () => readStop(actorOf(request))))
  app.post('/fba/inbound/automation/stop', async (request, reply) => answer(reply, () => emergencyStop(body(request), actorOf(request))))
  app.post('/fba/inbound/automation/start', async (request, reply) => answer(reply, () => startAgain(actorOf(request))))
  app.get('/fba/inbound/plans/:id/book', async (request, reply) => answer(reply, () => readBookPick(idOf(request))))
  app.post('/fba/inbound/plans/:id/book', async (request, reply) => answer(reply, () => bookPlan(idOf(request), body(request), actorOf(request))))
  // FB-18 — pallets (partnered LTL) behind the pallet gate: a person asks for the quote and books it; never Auto.
  app.get('/fba/inbound/plans/:id/pallets', async (request, reply) => answer(reply, () => readPallets(idOf(request))))
  app.post('/fba/inbound/plans/:id/pallets', async (request, reply) => answer(reply, () => askPalletQuotes(idOf(request), body(request), actorOf(request))))
  app.post('/fba/inbound/plans/:id/pallets/book', async (request, reply) => answer(reply, () => bookPallet(idOf(request), body(request), actorOf(request))))
  app.get('/fba/inbound/plans/:id/void', async (request, reply) => answer(reply, () => readBooking(idOf(request))))
  app.post('/fba/inbound/plans/:id/void', async (request, reply) => answer(reply, () => voidPlan(idOf(request), actorOf(request))))

  app.get('/fba/inbound/settings', async (_request, reply) => answer(reply, () => readFbaSettings()))
  app.put('/fba/inbound/settings', async (request, reply) => answer(reply, () => saveFbaSettings(body(request), actorOf(request))))
}
