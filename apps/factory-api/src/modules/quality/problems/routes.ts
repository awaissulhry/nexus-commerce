import type { FastifyRequest } from 'fastify'
import { idempotencyKeyFrom } from '../../../core/command'
import { defineRoutes } from '../../../core/manifest'
import { requireStepUp } from '../../../platform/auth/office/account'
import { officeAuthOf } from '../../../platform/auth/sessions/office-auth'
import { answerProblem, carryProblem, closeProblem, sayYes, takeBack } from './answer'
import {
  againProblemContract,
  answerProblemContract,
  carryProblemContract,
  closeProblemContract,
  listProblemsContract,
  markToldContract,
  mistakeProblemContract,
  problemContract,
  raiseProblemContract,
  stoppedContract,
  takeBackProblemContract,
  toldContract,
  yesProblemContract,
} from './contract'
import { manifest } from './manifest'
import { notAProblem, openAgain, raiseProblem } from './raise'
import { listProblems, readProblem } from './read'
import { listStopped } from './stopped'
import { listTold, markTold } from './told'

export default defineRoutes('quality.problems', manifest, async (app) => {
  const sign = (request: FastifyRequest) => () => requireStepUp(officeAuthOf(app), request)
  app.get('/quality/problems', { schema: listProblemsContract }, async (request) => listProblems(request, request.query))
  app.get('/quality/problems/stopped', { schema: stoppedContract }, async (request) => listStopped(request, request.query))
  app.get('/quality/problems/told', { schema: toldContract }, async (request) => listTold(request, request.query))
  app.post('/quality/problems/told/:toldId/put-away', { schema: markToldContract }, async (request) => markTold(request, request.params.toldId, true, idempotencyKeyFrom(request)))
  app.post('/quality/problems/told/:toldId/bring-back', { schema: markToldContract }, async (request) => markTold(request, request.params.toldId, false, idempotencyKeyFrom(request)))
  app.post('/quality/problems', { schema: raiseProblemContract }, async (request, reply) => reply.code(201).send(await raiseProblem(request, request.body, idempotencyKeyFrom(request))))
  app.post('/quality/problems/:problemId/mistake', { schema: mistakeProblemContract }, async (request) => notAProblem(request, request.params.problemId, idempotencyKeyFrom(request)))
  app.post('/quality/problems/:problemId/again', { schema: againProblemContract }, async (request, reply) => reply.code(201).send(await openAgain(request, request.params.problemId, idempotencyKeyFrom(request))))
  app.get('/quality/problems/:problemId', { schema: problemContract }, async (request) => readProblem(request, request.params.problemId))
  app.post('/quality/problems/:problemId/answer', { schema: answerProblemContract }, async (request) => answerProblem(request, request.params.problemId, request.body, sign(request), idempotencyKeyFrom(request)))
  app.post('/quality/problems/:problemId/yes', { schema: yesProblemContract }, async (request) => sayYes(request, request.params.problemId, request.body, sign(request), idempotencyKeyFrom(request)))
  app.post('/quality/problems/:problemId/carry', { schema: carryProblemContract }, async (request) => carryProblem(request, request.params.problemId, request.body, sign(request), idempotencyKeyFrom(request)))
  app.post('/quality/problems/:problemId/take-back', { schema: takeBackProblemContract }, async (request) => takeBack(request, request.params.problemId, idempotencyKeyFrom(request)))
  app.post('/quality/problems/:problemId/close', { schema: closeProblemContract }, async (request) => closeProblem(request, request.params.problemId, sign(request), idempotencyKeyFrom(request)))
})
