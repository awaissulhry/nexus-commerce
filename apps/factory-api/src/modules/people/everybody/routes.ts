import { idempotencyKeyFrom } from '../../../core/command'
import { defineRoutes } from '../../../core/manifest'
import { requireStepUp } from '../../../platform/auth/office/account'
import { tellPinOf, type TellPin } from '../../../platform/auth/floor/workers'
import { officeAuthOf } from '../../../platform/auth/sessions/office-auth'
import { addOptions, addPeople, giveFloorSignIn, takeBackAdded } from './add'
import { newBadges } from './badges'
import { comeBack, takeBackComeBack } from './comeback'
import {
  addOptionsContract,
  addPeopleContract,
  comeBackContract,
  everybodyContract,
  giveFloorSignInContract,
  newBadgesContract,
  takeBackAddedContract,
  takeBackComeBackContract,
} from './contract'
import { everybody } from './everybody'
import { manifest } from './manifest'

/** People › Everybody. A badge code is answered once and never kept: these answers are not to be stored by anything on the way. */
export default defineRoutes('people.everybody', manifest, async (app) => {
  const stepUpOf = (request: Parameters<typeof requireStepUp>[1]) => () => requireStepUp(officeAuthOf(app), request)

  const tellPin: TellPin = (worker) => tellPinOf(officeAuthOf(app))(worker)

  app.get('/people/everybody', { schema: everybodyContract }, async (request) => everybody(request, request.query, officeAuthOf(app).clock.now()))
  app.get('/people/everybody/add', { schema: addOptionsContract }, async (request) => addOptions(request))
  app.post('/people/everybody/add', { schema: addPeopleContract }, async (request, reply) => {
    const { answer } = await addPeople(request, request.body, stepUpOf(request), tellPin, idempotencyKeyFrom(request))
    return reply.code(201).header('cache-control', 'no-store').send(answer)
  })
  app.post('/people/everybody/add/take-back', { schema: takeBackAddedContract }, async (request) => takeBackAdded(request, request.body, stepUpOf(request), idempotencyKeyFrom(request)))
  app.post('/people/everybody/badges', { schema: newBadgesContract }, async (request, reply) => reply.header('cache-control', 'no-store').send(await newBadges(request, request.body, stepUpOf(request), tellPin, idempotencyKeyFrom(request))))
  app.post('/people/employees/:employeeId/floor-sign-in', { schema: giveFloorSignInContract }, async (request, reply) =>
    reply.header('cache-control', 'no-store').send(await giveFloorSignIn(request, request.params.employeeId, request.body, stepUpOf(request), tellPin, idempotencyKeyFrom(request))),
  )
  app.post('/people/employees/:employeeId/came-back', { schema: comeBackContract }, async (request, reply) =>
    reply.header('cache-control', 'no-store').send(await comeBack(request, request.params.employeeId, request.body, stepUpOf(request), tellPin, idempotencyKeyFrom(request))),
  )
  app.post('/people/employees/:employeeId/came-back/take-back', { schema: takeBackComeBackContract }, async (request) =>
    takeBackComeBack(request, request.params.employeeId, request.body, idempotencyKeyFrom(request)),
  )
})
