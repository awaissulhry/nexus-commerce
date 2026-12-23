import type { FastifyRequest } from 'fastify'
import { clientAddressOf } from '../../../core/client-address'
import { idempotencyKeyFrom } from '../../../core/command'
import { defineRoutes } from '../../../core/manifest'
import { requireDevice } from '../../../platform/auth/floor/device'
import { AUTH_RATE_LIMITS, officeAuthOf } from '../../../platform/auth/sessions/office-auth'
import { answerCall, nameOutcome } from './answer'
import {
  boardContract,
  byHourContract,
  callRecordContract,
  cancelContract,
  countsContract,
  createTypeContract,
  detailsContract,
  forMeContract,
  listCallsContract,
  listTypesContract,
  onTheWayContract, hereContract, notComingContract,
  outcomeContract,
  seenContract,
  sendContract,
  solveContract,
  samePersonContract, callAgainForContract, stationCancelContract,
  stationSolveContract,
  stationStateContract,
  updateTypeContract,
} from './contract'
import { deviceHurtContract, deviceHurtMistakeContract, deviceHurtPlaceContract, deviceHurtSendContract } from './contract'
import { deviceHurt, placeOfDeviceCall, sendHurtFromDevice, takeBackDeviceCall } from './device-call'
import { callsForMe } from './heard'
import { ownClosedHurt, ownHurtCalls } from './own-hurt'
import { callAgainFor, samePerson } from './same'
import { callAlone, comeAlone } from './phone-ring/come'
import { phoneAloneContract, phoneComeContract, phoneContract, phoneOnContract, phoneOpenedContract, phonesContract, phoneShownContract, phoneStateContract, phoneTestContract } from './phone-ring/contract'
import { openedCall, phoneState, tellPhoneState, testPhone, turnPhoneOn } from './phone-ring/phone'
import { phonesList } from './phone-ring/phones-list'
import { phoneShowed } from './phone-ring/shown'
import { manifest } from './manifest'
import { callCounts, callRecordOf, callsByHourOf, lineBoard, listCalls } from './reads'
import { addDetails, closeAtStation, sendCall, stationState } from './station'
import { createType, listTypes, updateType } from './types'
// owb-fl3 (S5 server B): problems and asks on a phone.
import { basketCallsContract, callFileAnnounceContract, callFileCompleteContract, callSpotContract, floorTypesContract } from './contract'
import { announceCallFile, basketCalls, completeCallFile, floorTypes, setCallSpot } from './floor'
// owr-s5-7 step 2 (S5): "It is clear now" on the Design desk.
import { clearNowContract } from './contract'
import { clearDesignProblem } from './asks'

/**
 * Help calls (B-W2b-35; ./station.ts, ./answer.ts, ./reads.ts, ./types.ts). Each write is one command with an
 * Idempotency-Key; a repeated key answers from its receipt. A call sent from the station is keyed by the tablet's own
 * client event id (`<device>.<client event id>`), so a resent queued call is made once.
 */
export default defineRoutes('production.calls', manifest, async (app) => {
  // ---- the device alone: a person hurt, and nobody is signed in ----
  const limits = app.officeAuth?.rateLimits ?? AUTH_RATE_LIMITS
  // Its own count, so signing in never uses it up, nor it signing in; one for each device: all tablets of a factory may share one address, and a
  // button somebody plays with must not stop the call of another tablet.
  const counted = (what: string) => async (request: FastifyRequest) => `${what}:${await requireDevice(officeAuthOf(app), request).then(({ device }) => device.id, () => clientAddressOf(request))}`
  const alone = { rateLimit: { max: limits.floorSignIn.max * 2, timeWindow: limits.floorSignIn.timeWindowMs, keyGenerator: counted('floor-hurt') } }
  app.get('/production/calls/device/hurt', { schema: deviceHurtContract, config: alone }, async (request) => deviceHurt(officeAuthOf(app), request))
  // Its own count too: whoever runs to a person hurt never waits because of somebody else's taps.
  const opened = { rateLimit: { ...alone.rateLimit, keyGenerator: counted('floor-come') } }
  app.get('/production/calls/phone/alone/:callId', { schema: phoneAloneContract, config: opened }, async (request) => callAlone(officeAuthOf(app), request, request.params.callId))
  app.post('/production/calls/phone/alone/:callId', { schema: phoneComeContract, config: opened }, async (request) => comeAlone(officeAuthOf(app), request, request.params.callId, request.body.move, idempotencyKeyFrom(request)))
  app.post('/production/calls/device/hurt', { schema: deviceHurtSendContract, config: alone }, async (request, reply) => {
    const answer = await sendHurtFromDevice(officeAuthOf(app), request, request.body)
    return reply.code(answer.existing ? 200 : 201).send(answer)
  })
  app.post('/production/calls/device/hurt/place', { schema: deviceHurtPlaceContract, config: alone }, async (request) => placeOfDeviceCall(officeAuthOf(app), request, request.body))
  app.post('/production/calls/device/hurt/mistake', { schema: deviceHurtMistakeContract, config: alone }, async (request) => takeBackDeviceCall(officeAuthOf(app), request, request.body))

  // ---- the station (floor.help) ----
  app.get('/production/calls/station', { schema: stationStateContract }, async (request) => stationState(request))

  app.get('/production/calls/for-me', { schema: forMeContract }, async (request) => {
    const [heard, own] = await Promise.all([callsForMe(request), ownHurtCalls(request)])
    return { ...heard, own, ownClosed: own.length > 0 ? null : await ownClosedHurt(request) }
  })

  app.post('/production/calls/station', { schema: sendContract }, async (request, reply) => {
    const answer = await sendCall(request, request.body)
    return reply.code(answer.replayed || answer.existing ? 200 : 201).send(answer)
  })

  app.post('/production/calls/station/:callId/details', { schema: detailsContract }, async (request) => addDetails(request, request.params.callId, request.body, idempotencyKeyFrom(request)))

  app.post('/production/calls/station/:callId/solve', { schema: stationSolveContract }, async (request) => closeAtStation(request, request.params.callId, 'SOLVED', request.body, idempotencyKeyFrom(request)))

  app.post('/production/calls/station/:callId/cancel', { schema: stationCancelContract }, async (request) => closeAtStation(request, request.params.callId, 'CANCELLED', request.body, idempotencyKeyFrom(request)))

  app.post('/production/calls/station/:callId/same', { schema: samePersonContract }, async (request) => samePerson(request, request.params.callId, request.body, idempotencyKeyFrom(request)))

  app.post('/production/calls/station/:callId/again', { schema: callAgainForContract }, async (request) => callAgainFor(request, request.params.callId, request.body, idempotencyKeyFrom(request)))

  // ---- the alarm on a phone that sleeps ----
  app.get('/production/calls/phone', { schema: phoneContract }, async (request) => phoneState(request))
  app.post('/production/calls/phone/on', { schema: phoneOnContract }, async (request) => turnPhoneOn(request, request.body))
  app.post('/production/calls/phone/state', { schema: phoneStateContract }, async (request) => tellPhoneState(request, request.body.state, request.body.no === true))
  app.post('/production/calls/phone/test', { schema: phoneTestContract }, async (request) => testPhone(request))
  app.get('/production/calls/phone/opened/:callId', { schema: phoneOpenedContract }, async (request) => openedCall(request, request.params.callId))
  app.post('/production/calls/phone/shown', { schema: phoneShownContract }, async (request) => {
    await phoneShowed(request, request.body.shown)
    return { thanks: true as const }
  })
  app.get('/production/calls/phones', { schema: phonesContract }, async (request) => phonesList(request, request.query))

  // ---- the line view and the line TV ----
  app.get('/production/calls/board', { schema: boardContract }, async (request) => lineBoard(request, request.query))

  // ---- answering ----
  app.post('/production/calls/:callId/seen', { schema: seenContract }, async (request) => answerCall(request, request.params.callId, 'SEEN', request.body, idempotencyKeyFrom(request)))

  app.post('/production/calls/:callId/on-the-way', { schema: onTheWayContract }, async (request) => answerCall(request, request.params.callId, 'ON_THE_WAY', request.body, idempotencyKeyFrom(request)))
  app.post('/production/calls/:callId/here', { schema: hereContract }, async (request) => answerCall(request, request.params.callId, 'HERE', request.body, idempotencyKeyFrom(request)))
  app.post('/production/calls/:callId/not-coming', { schema: notComingContract }, async (request) => answerCall(request, request.params.callId, 'NOT_COMING', request.body, idempotencyKeyFrom(request)))

  app.post('/production/calls/:callId/solve', { schema: solveContract }, async (request) => answerCall(request, request.params.callId, 'SOLVED', request.body, idempotencyKeyFrom(request)))

  app.post('/production/calls/:callId/cancel', { schema: cancelContract }, async (request) => answerCall(request, request.params.callId, 'CANCELLED', request.body, idempotencyKeyFrom(request)))

  app.post('/production/calls/:callId/outcome', { schema: outcomeContract }, async (request) => nameOutcome(request, request.params.callId, request.body, idempotencyKeyFrom(request)))

  // ---- the office ----
  app.get('/production/calls', { schema: listCallsContract }, async (request) => listCalls(request, request.query))

  app.get('/production/calls/counts', { schema: countsContract }, async (request) => callCounts(request, request.query))

  app.get('/production/calls/by-hour', { schema: byHourContract }, async (request) => callsByHourOf(request, request.query))

  app.get('/production/calls/types', { schema: listTypesContract }, async (request) => listTypes(request, request.query))

  app.post('/production/calls/types', { schema: createTypeContract }, async (request, reply) => {
    const answer = await createType(request, request.body, idempotencyKeyFrom(request))
    return reply.code(answer.replayed ? 200 : 201).send(answer)
  })

  app.patch('/production/calls/types/:typeId', { schema: updateTypeContract }, async (request) => updateType(request, request.params.typeId, request.body, idempotencyKeyFrom(request)))

  app.get('/production/calls/:callId', { schema: callRecordContract }, async (request) => callRecordOf(request, request.params.callId))

  // ---- owb-fl3 (S5 server B): problems and asks on a phone (./floor.ts) ----
  app.get('/production/calls/station/types', { schema: floorTypesContract }, async (request) => floorTypes(request, request.query))

  app.post('/production/calls/:callId/files', { schema: callFileAnnounceContract }, async (request, reply) => reply.code(201).send(await announceCallFile(request, request.params.callId, request.body, idempotencyKeyFrom(request))))

  app.post('/production/calls/:callId/files/:fileId/complete', { schema: callFileCompleteContract }, async (request) => completeCallFile(request, request.params.callId, request.params.fileId, idempotencyKeyFrom(request)))

  app.post('/production/calls/:callId/spot', { schema: callSpotContract }, async (request) => setCallSpot(request, request.params.callId, request.body, idempotencyKeyFrom(request)))

  app.get('/production/baskets/:code/calls', { schema: basketCallsContract }, async (request) => basketCalls(request, request.params.code))

  // ---- owr-s5-7 step 2 (prototype office.js:91): the Design desk's "It is clear now" on the floor's "Design not clear" (./asks.ts) ----
  app.post('/production/calls/:callId/clear-now', { schema: clearNowContract }, async (request) => clearDesignProblem(request, request.params.callId, request.body, idempotencyKeyFrom(request)))
})
