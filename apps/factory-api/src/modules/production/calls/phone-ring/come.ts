import type { FastifyRequest } from 'fastify'
import { ConflictError } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import { minutesOpen } from '@nexus/factory-domain/production/baskets/signals'
import { isPerPersonCode } from '@nexus/factory-domain/production/calls/place'
import { comingSince, hereSince } from '@nexus/factory-domain/production/calls/ring'
import { command, type CommandCaller } from '../../../../core/command'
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
import { phonesPastShift, ringingPhones } from './phones'
import { callerIdOf } from './whose'

/**
 * A touched notice, while its person is signed out by the site's idle minutes, or for a person hurt by the end of the shift a short while ago: the
 * phone lay in a pocket, and somebody is hurt. No PIN stands between them and "I am coming".
 *
 *   GET  /production/calls/phone/alone/:callId        the kind and the place of the call, and how it stands: no name of anybody
 *   POST /production/calls/phone/alone/:callId        for a person hurt only: "I am coming", then "I am here"; "I cannot come" takes it back;
 *                                                     after their shift also "I am not in the factory": this call rings no more on this phone
 *
 * Public, for the token of the enrolled phone (and the CSRF double submit), and only for a call that rang on THIS phone, while it is the own phone
 * of one person who did not sign out and is at work in this shift, or was until a short while ago (./phones.ts: the same question the ring asks). It is done as that person, with
 * the rights they hold now: whoever may not answer is refused as ever. Nothing else can be read or done with it.
 */

export type AloneMove = ComerMove | 'AWAY'

interface Here {
  readonly call: CallRow
  readonly workerId: string
  /** The line of this phone in the call's alarm; `past`: their shift is over; `away`: they said that they are not in the factory. */
  readonly ringId: string
  readonly past: boolean
  readonly away: boolean
  /** The tenant's own view, to read; `act`: the person's, to answer. */
  readonly system: CommandCaller
  readonly act: () => Promise<CommandCaller>
}

async function rangHere(auth: OfficeAuth, request: FastifyRequest, callId: string): Promise<Here | null> {
  const { device } = await requireDevice(auth, request)
  const workerId = device.personalWorkerId
  if (device.mode !== 'PHONE' || workerId === null) return null
  const system = asContext(request, systemContext(device.tenantId, String(request.id)))
  const now = serverClock.now()
  const found = await system.withClient(async (db: Reader) => {
    const asked = await readCall(db, callId)
    // Who called is no helper of their own call: their phone may have rung because nobody came (./caller.ts).
    if (!asked || asked.siteId !== device.siteId || (await callerIdOf(db, asked)) === workerId) return null
    const phone = (await ringingPhones(db, device.siteId, now, [workerId], isPerPersonCode(asked.type.code))).find((one) => one.deviceId === device.id)
    const ring = phone ? await db.callRing.findFirst({ where: { siteId: device.siteId, phoneAlarmId: phone.phoneAlarmId, alarm: { callId } }, select: { id: true, phoneAlarmId: true, awayAt: true } }) : null
    if (!ring) return null
    const past = (await phonesPastShift(db, device.siteId, [ring.phoneAlarmId], now)).size > 0
    return { call: asked, ringId: ring.id, past, away: past && ring.awayAt !== null }
  })
  if (!found) return null
  const act = async () => asContext(request, floorContext(request, device, workerId, await system.withClient((db: Reader) => floorGrantsOf(db, { id: workerId, pinMustChange: false }, device))))
  return { ...found, workerId, system, act }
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
      /** Their shift is over: they may say that they are not in the factory. */
      past: here.past,
      away: here.away,
      here: mine !== null && hereSince(call, mine) !== null,
      /** Who else comes: counted, never named. */
      comers: call.comers.filter((comer) => comer.personId !== workerId).map((comer) => ({ minutes: minutesOpen(comingSince(call, call.comers, comer), now), here: hereSince(call, comer) !== null })),
    },
  }
}

export async function comeAlone(auth: OfficeAuth, request: FastifyRequest, callId: string, move: AloneMove, key?: string) {
  assertCsrf(request)
  const here = await rangHere(auth, request, callId)
  if (!here || !here.call.perPerson) throw new ConflictError('Sign in to answer this call.', 'Accedi per rispondere a questa chiamata.')
  if (move === 'AWAY') {
    // Who comes says first that they cannot; who is at work is in the factory.
    if (!here.past || here.call.comers.some((comer) => comer.personId === here.workerId)) throw new ConflictError('Say "I cannot come" instead.', 'Di’ invece «Non posso venire».')
    // Said twice it is said once.
    if (!here.away) await silenceHere(here)
    return callAlone(auth, request, callId)
  }
  // Said twice it is said once (../comers.ts), so a press without a key of its own is safe.
  await answerCall(await here.act(), callId, move, {}, key ?? `alone-${newId()}`)
  return callAlone(auth, request, callId)
}

/** This call rings no more on this phone. Its alarm stays on, and nobody else hears less. */
async function silenceHere({ call, ringId, workerId, system }: Here): Promise<void> {
  await command(system, { name: 'production.phoneAway', input: { callId: call.id } }, async ({ tx, now, audit }) => {
    await tx.callRing.update({ where: { id: ringId }, data: { awayAt: now, updatedAt: now }, select: { id: true } })
    audit({ recordType: 'HelpCall', recordId: call.id, companyId: call.station.companyId, siteId: call.siteId, after: { notInTheFactory: workerId } })
    return null
  })
}
