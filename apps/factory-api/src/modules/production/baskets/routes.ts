import type { FastifyRequest } from 'fastify'
import { idempotencyKeyFrom } from '../../../core/command'
import { defineRoutes } from '../../../core/manifest'
import { manifest } from './manifest'
// ---- server A (owb-fl1/fl2) imports ----
import { basketContract, homeContract, moveContract, photoAnnounceContract, photoCompleteContract, routeContract, routeNormalContract, sessionDepartmentContract, undoMovesContract, undoRouteContract } from './contract'
import { basketHome } from './home'
import { moveBaskets, undoMoves } from './moves'
import { changeRoute, normalRoute, undoRoute } from './route-edits'
import { announcePhoto, completePhoto } from './photo'
import { readBasket } from './read'
import { basketsOfPage } from './of-page'
import { pickDepartment } from './session'
// ---- end server A imports ----
// ---- server B (owb-fl3/fl4) imports ----
import { setFlags } from './flags'
import { sayLate, takeLateBack } from './late'
import { flagsContract, lateContract, lateTakeBackContract } from './signals-contract'
import { basketsBoard, basketsOnBoard } from './board'
import { boardContract, boardCountContract, fromTheFloorContract, keepPhotoContract, lateAnswerContract, ofPageContract, sharePhotoContract, teamContract } from './board-contract'
import { answerLate, fromTheFloor, keepPhotoInside, shareFloorPhoto } from './from-the-floor'
import { teamHome } from './team'
import { askOffice, setMissing, teamAsks } from './team-day'
import { askContract, missingContract, teamAsksContract } from './team-day-contract'
// ---- end server B imports ----
// ---- owr-s5-6 imports ----
import { helpTake } from './help-take'
import { helpTakeContract, helpTeamContract, helpTeamStopContract } from './help-take-contract'
import { helpTeam, stopHelpingTeam } from './help-team'
import { measuresContract, openMeasures } from './measures-in-hand'
import { askCutFrom, askUsed, sayUsed } from './used'
import { cutFromContract, sayUsedContract, usedAskContract } from './used-contract'
import { seeHandover, takeHandoverBack } from './handovers'
import { announceHandoverVoice, completeHandoverVoice, handoverVoiceDownload } from './handover-voice'
import { handoverChangeContract, handoverSeenContract, handoverVoiceAnnounceContract, handoverVoiceCompleteContract, handoverVoiceDownloadContract } from './handover-voice-contract'
// ---- end owr-s5-6 imports ----
// ---- owr-s5-20 imports ----
import { basketDesignContract } from './contract'
import { readBasketDesign } from './design'
// owr-s5-c15-fold (BLOCKS.md C12, C13, C19): a hold passed for one basket, a first piece's run let go on.
import { passBasket } from './pass'
import { passContract } from './pass-contract'
// ---- end owr-s5-20 imports ----
// The final check of one basket in one press, and its quick undo.
import { requireFloorCheckPin, requireFloorStepUp } from '../../../platform/auth/floor/step-up'
import { requireStepUp } from '../../../platform/auth/office/account'
import { officeAuthOf } from '../../../platform/auth/sessions/office-auth'
import { passAndRelease, passMany } from './check-once'
import { passAndReleaseContract, passManyContract, undoReleaseContract } from './check-once-contract'
import { undoRelease } from './check-undo'
import { basketChecks } from './check-list'
import { checksContract } from './check-list-contract'
// S5 N25 (owner round 2026-12-17): who has what, for the office.
import { officeHands } from './hands'
import { handsContract } from './hands-contract'

/**
 * Baskets on the floor (owb- order workflow, S5): server A's block (fl1/fl2) and server B's block (fl3/fl4) — see ./manifest.ts.
 * Each write is one command with an Idempotency-Key (a floor act keyed `<device>.<clientEventId>` when none is sent).
 */
export default defineRoutes('production.baskets', manifest, async (app) => {
  // ---- server A (owb-fl1/fl2): the basket read, the home, the department pick, the quality photo ----
  // The home first: a static path, never read as a basket's code.
  app.get('/production/baskets/home', { schema: homeContract }, async (request) => basketHome(request))

  // The office's Quality check: static too, before the basket's own read.
  app.get('/production/baskets/checks', { schema: checksContract }, async (request) => basketChecks(request))

  // A printed design page's baskets: static, before the basket's own read.
  app.get('/production/baskets/of-page', { schema: ofPageContract }, async (request) => basketsOfPage(request, request.query))

  app.get('/production/baskets/:bundleId', { schema: basketContract }, async (request) => readBasket(request, request.params.bundleId, request.query))

  app.post('/floor/session/department', { schema: sessionDepartmentContract }, async (request) => pickDepartment(request, request.body, idempotencyKeyFrom(request)))

  app.post('/production/baskets/:bundleId/checklist/:stepCode/photo', { schema: photoAnnounceContract }, async (request, reply) =>
    reply.code(201).send(await announcePhoto(request, request.params, request.body, idempotencyKeyFrom(request))),
  )

  app.post('/production/baskets/:bundleId/checklist/:stepCode/photo/:fileId/complete', { schema: photoCompleteContract }, async (request) => completePhoto(request, request.params, request.body))

  // owb-fl2: moves by hand, their undo, route edits (201 a new act; 200 a resend of its key).
  app.post('/production/baskets/move', { schema: moveContract }, async (request, reply) => {
    const { replayed, ...answer } = await moveBaskets(request, request.body, idempotencyKeyFrom(request))
    return reply.code(replayed ? 200 : 201).send({ ...answer, stayWords: [...answer.stayWords], baskets: [...answer.baskets] })
  })

  app.post('/production/baskets/moves/:groupId/undo', { schema: undoMovesContract }, async (request, reply) => {
    const { replayed, ...answer } = await undoMoves(request, request.params.groupId, request.body, idempotencyKeyFrom(request))
    return reply.code(replayed ? 200 : 201).send({ ...answer, stayWords: [...answer.stayWords] })
  })

  app.post('/production/baskets/route', { schema: routeContract }, async (request) => {
    const { replayed: _replayed, ...answer } = await changeRoute(request, request.body, idempotencyKeyFrom(request))
    return answer
  })

  app.post('/production/baskets/route/normal', { schema: routeNormalContract }, async (request) => {
    const { replayed: _replayed, ...answer } = await normalRoute(request, request.body, idempotencyKeyFrom(request))
    return answer
  })

  // The one Undo of either: the route each basket of the act had before it.
  app.post('/production/baskets/route/:groupId/undo', { schema: undoRouteContract }, async (request) => {
    const { replayed: _replayed, ...answer } = await undoRoute(request, request.params.groupId, idempotencyKeyFrom(request))
    return { ...answer, stayWords: [...answer.stayWords] }
  })
  // ---- end server A ----

  // ---- server B (owb-fl3/fl4): flags, late, team, board, from the floor ----
  app.post('/production/baskets/flags', { schema: flagsContract }, async (request) => setFlags(request, request.body, idempotencyKeyFrom(request)))

  app.post('/production/baskets/late', { schema: lateContract }, async (request, reply) => {
    const answer = await sayLate(request, request.body, idempotencyKeyFrom(request))
    return reply.code(answer.replayed ? 200 : 201).send(answer)
  })

  app.get('/production/baskets/board', { schema: boardContract }, async (request) => basketsBoard(request, request.query))

  // owb-fl-lm9: the office menu's number on Baskets board.
  app.get('/production/baskets/board/count', { schema: boardCountContract }, async (request) => basketsOnBoard(request))

  app.get('/production/baskets/team', { schema: teamContract }, async (request) => teamHome(request))

  app.get('/production/baskets/from-the-floor', { schema: fromTheFloorContract }, async (request) => fromTheFloor(request, request.query))

  app.post('/production/baskets/late/:id/take-back', { schema: lateTakeBackContract }, async (request) => takeLateBack(request, request.params.id, idempotencyKeyFrom(request)))

  app.post('/production/baskets/late/:id/answer', { schema: lateAnswerContract }, async (request) => answerLate(request, request.params.id, request.body, idempotencyKeyFrom(request)))

  // owr-s5-29 step 4: Keep inside, stored (the office; once; the same right as Share with the customer, checked in the handler).
  app.post('/production/baskets/from-the-floor/photos/:fileId/keep', { schema: keepPhotoContract }, async (request) => keepPhotoInside(request, request.params.fileId, request.body, idempotencyKeyFrom(request)))

  // owr-s5-32 step 2: Share with the customer — the named exception (./from-the-floor.ts shareFloorPhoto): 201 a new share, 200 a resend.
  app.post('/production/baskets/from-the-floor/photos/:fileId/share', { schema: sharePhotoContract }, async (request, reply) => {
    const answer = await shareFloorPhoto(request, request.params.fileId, request.body, idempotencyKeyFrom(request))
    return reply.code(answer.replayed ? 200 : 201).send(answer)
  })

  // owb-fl-lm4: the leader's Team card writes (the number: 200 always, the last tap stands; the ask: 201 new, 200 a resend) and the
  // office's open asks.
  app.post('/production/baskets/team/missing', { schema: missingContract }, async (request) => {
    const { id: _id, ...answer } = await setMissing(request, request.body, idempotencyKeyFrom(request))
    return answer
  })

  app.post('/production/baskets/team/ask', { schema: askContract }, async (request, reply) => {
    const answer = await askOffice(request, request.body, idempotencyKeyFrom(request))
    return reply.code(answer.replayed ? 200 : 201).send(answer)
  })

  app.get('/production/baskets/team-asks', { schema: teamAsksContract }, async (request) => teamAsks(request, request.query))
  // ---- end server B ----

  // ---- owr-s5-6 (F2): another team's basket, ONE "Help: take it" (201 a new take, 200 a resend of its key) ----
  app.post('/production/baskets/help-team/stop', { schema: helpTeamStopContract }, (request) => stopHelpingTeam(request, request.body, idempotencyKeyFrom(request)))
  app.post('/production/baskets/:bundleId/help-team', { schema: helpTeamContract }, (request) => helpTeam(request, request.params.bundleId, request.body, idempotencyKeyFrom(request)))
  app.post('/production/baskets/:bundleId/help-take', { schema: helpTakeContract }, async (request, reply) => {
    const { replayed, ...answer } = await helpTake(request, request.params.bundleId, request.body, idempotencyKeyFrom(request))
    return reply.code(replayed ? 200 : 201).send(answer)
  })

  // The next leader read the note; its writer takes it back before that (./handovers.ts).
  app.post('/production/baskets/team/handover/:noteId/seen', { schema: handoverSeenContract }, async (request) => seeHandover(request, request.params.noteId, request.body?.version, idempotencyKeyFrom(request)))
  app.post('/production/baskets/team/handover/:noteId/take-back', { schema: handoverChangeContract }, async (request) => takeHandoverBack(request, request.params.noteId, idempotencyKeyFrom(request)))

  // ---- owr-s5-6 (F3): the handover note's voice — announced (presigned PUT), confirmed, and played back on the leader's phone ----
  app.post('/production/baskets/team/handover/:noteId/voice', { schema: handoverVoiceAnnounceContract }, async (request, reply) =>
    reply.code(201).send(await announceHandoverVoice(request, request.params.noteId, request.body, idempotencyKeyFrom(request))),
  )

  app.post('/production/baskets/team/handover/:noteId/voice/:fileId/complete', { schema: handoverVoiceCompleteContract }, async (request) => completeHandoverVoice(request, request.params.noteId, request.params.fileId, idempotencyKeyFrom(request)))

  app.get('/production/baskets/team/handover/:noteId/voice/:fileId/download', { schema: handoverVoiceDownloadContract }, async (request) => handoverVoiceDownload(request, request.params.noteId, request.params.fileId))
  // ---- end owr-s5-6 ----

  // ---- owr-s5-20 step 7: the design sheet (Front · Back, Measurements (cm), Details) of one basket, for the floor ----
  app.get('/production/baskets/:bundleId/cut-from', { schema: cutFromContract }, (request) => askCutFrom(request, request.params.bundleId))
  app.get('/production/baskets/:bundleId/used', { schema: usedAskContract }, (request) => askUsed(request, request.params.bundleId))
  app.post('/production/baskets/:bundleId/used', { schema: sayUsedContract }, async (request, reply) => reply.code(201).send(await sayUsed(request, request.params.bundleId, request.body ?? {}, idempotencyKeyFrom(request))))
  app.post('/production/baskets/:bundleId/measures', { schema: measuresContract }, (request) => openMeasures(request, request.params.bundleId))
  app.get('/production/baskets/:bundleId/design', { schema: basketDesignContract }, async (request) => readBasketDesign(request, request.params.bundleId))
  // ---- end owr-s5-20 ----

  // ---- owr-s5-c15-fold: a hold passed for one basket (201 a new pass act, 200 a resend of its key) ----
  app.post('/production/baskets/:bundleId/pass', { schema: passContract }, async (request, reply) => {
    const { replayed, ...answer } = await passBasket(request, request.params.bundleId, request.body, idempotencyKeyFrom(request))
    return reply.code(replayed ? 200 : 201).send(answer)
  })
  // ---- end owr-s5-c15-fold ----

  // The final check in one press (201 a new act, 200 a resend): the PIN on the floor, the app's code in the office, asked once.
  const sign = (request: FastifyRequest) => () => (request.factoryContext?.audience === 'floor' ? requireFloorStepUp(officeAuthOf(app), request) : requireStepUp(officeAuthOf(app), request))
  app.post('/production/baskets/pass-and-release', { schema: passManyContract }, async (request) => passMany(request, request.body, { sign: sign(request) }))
  app.post('/production/baskets/:bundleId/pass-and-release', { schema: passAndReleaseContract }, async (request, reply) => {
    const signCheck = request.factoryContext?.audience === 'floor' ? () => requireFloorCheckPin(officeAuthOf(app), request) : undefined
    const answer = await passAndRelease(request, request.params.bundleId, request.body, { sign: sign(request), ...(signCheck ? { signCheck } : {}) })
    return reply.code(answer.replayed ? 200 : 201).send(answer)
  })
  app.post('/production/baskets/:bundleId/release/undo', { schema: undoReleaseContract }, async (request, reply) => {
    const answer = await undoRelease(request, request.params.bundleId, request.body)
    return reply.code(answer.replayed ? 200 : 201).send(answer)
  })

  // S5 N25: who has what, for the office (a static path: never read as a basket's code).
  app.get('/production/baskets/hands', { schema: handsContract }, async (request) => officeHands(request, request.query))
})
