import type { FastifyRequest } from 'fastify'
import { ConflictError } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import { minutesOpen } from '@nexus/factory-domain/production/baskets/signals'
import { isPerPersonCode } from '@nexus/factory-domain/production/calls/place'
import { hereSince } from '@nexus/factory-domain/production/calls/ring'
import type { CommandCaller } from '../../../../core/command'
import { serverClock } from '../../../../core/time'
import { requireDevice } from '../../../../platform/auth/floor/device'
import { floorContext, floorGrantsOf } from '../../../../platform/auth/floor/store'
import { assertCsrf } from '../../../../platform/auth/sessions/cookies'
import type { OfficeAuth } from '../../../../platform/auth/sessions/office-auth'
import { asContext } from '../../../../platform/branding/branding'
import { systemContext } from '../../../../platform/outbox/system'
import { answerCall } from '../answer'
import type { ComerMove } from '../comers'
import { readCall, statusOf, type CallRow, type Reader } from '../store'
import { openedPlaceOf } from './opened'
import { ringingPhones } from './phones'

/**
 * A touched notice, while its person is signed out by the site's idle minutes: the phone lay in a pocket, and somebody is hurt. No PIN stands
 * between them and "I am coming".
 *
 *   GET  /production/calls/phone/alone/:callId        the kind and the place of the call, and how it stands: no name of anybody
 *   POST /production/calls/phone/alone/:callId        for a person hurt only: "I am coming", then "I am here"
 *
 * Public, for the token of the enrolled phone (and the CSRF double submit), and only for a call that rang on THIS phone, while it is the own phone
 * of one person who is at work in this shift and did not sign out (./phones.ts: the same question the ring asks). It is done as that person, with
 * the rights they hold now: whoever may not answer is refused as ever. Nothing else can be read or done with it.
 */

interface Here {
  readonly call: CallRow
  readonly workerId: string
  /** The tenant's own view, to read; `act`: the person's, to answer. */
  readonly system: CommandCaller
  readonly act: () => Promise<CommandCaller>
}

async function rangHere(auth: OfficeAuth, request: FastifyRequest, callId: string): Promise<Here | null> {
  const { device } = await requireDevice(auth, request)
  const workerId = device.personalWorkerId
  if (device.mode !== 'PHONE' || workerId === null) return null
  const system = asContext(request, systemContext(device.tenantId, String(request.id)))
  const call = await system.withClient(async (db: Reader) => {
    const phone = (await ringingPhones(db, device.siteId, serverClock.now(), [workerId])).find((one) => one.deviceId === device.id)
    const ring = phone ? await db.callRing.findFirst({ where: { siteId: device.siteId, phoneAlarmId: phone.phoneAlarmId, alarm: { callId } }, select: { id: true } }) : null
    return ring ? readCall(db, callId) : null
  })
  if (!call) return null
  const act = async () => asContext(request, floorContext(request, device, workerId, await system.withClient((db: Reader) => floorGrantsOf(db, { id: workerId, pinMustChange: false }, device))))
  return { call, workerId, system, act }
}

export async function callAlone(auth: OfficeAuth, request: FastifyRequest, callId: string) {
  const here = await rangHere(auth, request, callId)
  if (!here) return { call: null }
  const { call, workerId, system } = here
  const mine = call.comers.find((comer) => comer.personId === workerId) ?? null
  const now = serverClock.now()
  const place = await system.withClient((db: Reader) => openedPlaceOf(db, call, workerId))
  return {
    call: {
      id: call.id,
      status: statusOf(call),
      hurt: isPerPersonCode(call.type.code),
      replaced: call.lapsedAt !== null,
      place,
      minutes: minutesOpen(call.sentAt, now),
      mine: mine !== null,
      here: mine !== null && hereSince(call, mine) !== null,
      /** Who else comes: counted, never named. */
      comers: call.comers.filter((comer) => comer.personId !== workerId).map((comer) => ({ minutes: minutesOpen(comer.comingAt, now), here: hereSince(call, comer) !== null })),
    },
  }
}

export async function comeAlone(auth: OfficeAuth, request: FastifyRequest, callId: string, move: Extract<ComerMove, 'ON_THE_WAY' | 'HERE'>, key?: string) {
  assertCsrf(request)
  const here = await rangHere(auth, request, callId)
  if (!here || !here.call.perPerson) throw new ConflictError('Sign in to answer this call.')
  // Said twice it is said once (../comers.ts), so a press without a key of its own is safe.
  await answerCall(await here.act(), callId, move, {}, key ?? `alone-${newId()}`)
  return callAlone(auth, request, callId)
}
