import { idempotencyKeyFrom } from '../../../core/command'
import { defineRoutes } from '../../../core/manifest'
import { requireStepUp } from '../../../platform/auth/office/account'
import { officeAuthOf } from '../../../platform/auth/sessions/office-auth'
import { go, notGoing, openAgain, partHere, wait, worksAgain } from './acts'
import { goContract, listRepairsContract, notGoingContract, openAgainContract, partHereContract, waitContract, worksAgainContract } from './contract'
import { manifest } from './manifest'
import { listRepairs } from './read'

/** The repairs (./read.ts, ./acts.ts). Each press is one command with an Idempotency-Key; a repeated key answers from its receipt. */
export default defineRoutes('plant.repairs', manifest, async (app) => {
  app.get('/plant/repairs', { schema: listRepairsContract }, async (request) => listRepairs(request, request.query))
  app.post('/plant/repairs/:repairId/go', { schema: goContract }, async (request) => go(request, request.params.repairId, request.body, idempotencyKeyFrom(request)))
  app.post('/plant/repairs/:repairId/not-going', { schema: notGoingContract }, async (request) => notGoing(request, request.params.repairId, idempotencyKeyFrom(request)))
  app.post('/plant/repairs/:repairId/wait', { schema: waitContract }, async (request) => wait(request, request.params.repairId, request.body, idempotencyKeyFrom(request)))
  app.post('/plant/repairs/:repairId/part-here', { schema: partHereContract }, async (request) => partHere(request, request.params.repairId, idempotencyKeyFrom(request)))
  // A machine that was marked unsafe is signed safe in this press: the office's fresh code (H1), asked only then.
  app.post('/plant/repairs/:repairId/works-again', { schema: worksAgainContract }, async (request) => worksAgain(request, request.params.repairId, request.body, () => requireStepUp(officeAuthOf(app), request), idempotencyKeyFrom(request)))
  app.post('/plant/repairs/:repairId/open-again', { schema: openAgainContract }, async (request) => openAgain(request, request.params.repairId, idempotencyKeyFrom(request)))
})
