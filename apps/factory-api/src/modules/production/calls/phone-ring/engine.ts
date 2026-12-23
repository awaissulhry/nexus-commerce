import { newId } from '@nexus/factory-domain/core/ids'
import { isUnanswered, lostRingAgainAt, nextRingAt, rangOf, reachedNobody, ringKindOf, ringsNow, ringState, tellsQuiet, ttlOf, type Quiet, type RangFacts, type RingCallFacts, type RingRow, type RingSays } from '@nexus/factory-domain/production/calls/phone-ring'
import { isOpenCall } from '@nexus/factory-domain/production/calls/rules'
import { hereSince, hurtNow, isOldCall } from '@nexus/factory-domain/production/calls/ring'
import { isTeamAskCode } from '@nexus/factory-domain/production/baskets/team-day'
import type { Prisma } from '@nexus/factory-db'
import type { PushOutcome } from '@nexus/factory-domain/notifications/preferences/push'
import { command, type CommandCaller, type CommandTx } from '../../../../core/command'
import type { Log } from '../../../../core/queue'
import { serverClock, type Clock } from '../../../../core/time'
import { forgetPhoneAlarms } from '../../../../platform/auth/floor/alarm'
import { sendPush } from '../../../../platform/notifications/push/send'
import { processPush, type PushRuntime } from '../../../../platform/notifications/push/service'
import { shownWordOf } from '../../../../platform/notifications/push/shown'
import { recordPushed } from '../../../../platform/notifications/push/subscriptions'
import { heardOf } from '../heard'
import type { Reader } from '../store'
import { ringingPhones } from './phones'
import { floorTargets, officeTargets, targetKey, type RingTarget } from './targets'
import { RING_ROW } from './rang'
import { lockWordsFor } from './words'

/**
 * The alarm of a call for help on the phones that sleep. WHO: calls/hearers (../heard.ts), of them those whose own phone rings now
 * (./phones.ts); the office people are the ones the bell told. HOW OFTEN and WHAT IT SAYS: factory-domain calls/phone-ring. Here it happens:
 *
 *   tendAlarm(caller, callId)        what this moment asks of the call's alarm: a ring, silence, or nothing. Called when anything happened to
 *                                    the call (./handler.ts) and by the clock that rings again (./again.ts). Any of them may come twice, late
 *                                    or in another order: each time the call and its alarm are read anew (factory-domain calls/phone-ring ringsNow,
 *                                    tellsQuiet), and a ring is claimed before it is sent, so one moment is one ring. WHEN everybody must be
 *                                    called anew while somebody is on the way is ../ring.ts alone: each of its rings is one ring here.
 *   ringOffice(caller, callId)       the same call on the phones of the office, after the bell told them (platform/notifications)
 *
 * A ring is written down before it goes out, as "not taken", and the push service's answer after it: what broke in between stays "not taken".
 * It says what is true: `lastSentAt` when a push service took it, `shownAt` when the phone itself said that it showed it.
 *
 * Without the server's keys nothing here does anything: no alarm is written, and no screen speaks of phones.
 */

export interface RingSettings {
  readonly runtime?: PushRuntime
  readonly clock?: Clock
  readonly log?: Log
  /** The try of the job that asks (2 and more: the one before may have broken after it claimed the ring). */
  readonly attempt?: number
  /** The clock's: do not wait for the push services. A ring is claimed when this is over, and goes out beside the next look. */
  readonly later?: (work: Promise<unknown>) => void
}

export const RING_CALL = {
  id: true,
  siteId: true,
  status: true,
  sentAt: true,
  createdAt: true,
  seenAt: true,
  perPerson: true,
  pressedAgainAt: true,
  rungAt: true,
  lapsedAt: true,
  comers: { where: { endedAt: null }, orderBy: { comingAt: 'asc' }, select: { personId: true, comingAt: true, hereAt: true } },
  onTheWayAt: true,
  workerId: true,
  deviceId: true,
  lineId: true,
  askTo: true,
  escalatedAt: true,
  standsElsewhere: true,
  place: true,
  callerPlace: true,
  onTheWayById: true,
  solvedById: true,
  cancelledById: true,
  bundle: { select: { id: true } },
  type: { select: { code: true, kind: true, responderTeamId: true } },
  station: { select: { companyId: true, code: true, name: true } },
} as const satisfies Prisma.HelpCallSelect
type RingCall = Prisma.HelpCallGetPayload<{ select: typeof RING_CALL }>

const ALARM = { id: true, startedAt: true, rounds: true, lastRoundAt: true, nextRoundAt: true, endedAt: true, endReason: true } as const satisfies Prisma.CallAlarmSelect
type Alarm = Prisma.CallAlarmGetPayload<{ select: typeof ALARM }>

export type Tended = 'rang' | 'silenced' | 'nothing'

const readCall = (caller: CommandCaller, callId: string) => caller.withClient((db) => db.helpCall.findUnique({ where: { id: callId }, select: RING_CALL }))
const readAlarm = (caller: CommandCaller, call: Pick<RingCall, 'id' | 'siteId'>) => caller.withClient((db) => db.callAlarm.findFirst({ where: { siteId: call.siteId, callId: call.id }, select: ALARM }))
const tenantOf = (caller: CommandCaller): string => (caller.factoryContext as { readonly tenantId: string }).tenantId

/** At most so many phones are asked at the same moment. */
const AT_ONCE = 20

/** The call as the rule of the phones reads it (factory-domain calls/phone-ring). Of a person hurt who comes is in its rows, of every other kind in the call. */
function factsOf(call: RingCall, now: Date): RingCallFacts {
  const { calledAt } = hurtNow(call, call.comers)
  return {
    code: call.type.code,
    status: call.status,
    pressedAt: call.perPerson ? calledAt : call.sentAt,
    arrivedAt: call.createdAt,
    escalatedAt: call.escalatedAt,
    rungAt: call.rungAt,
    comers: call.perPerson ? call.comers.map((comer) => ({ comingAt: comer.comingAt, hereAt: hereSince(call, comer) })) : call.status === 'ON_THE_WAY' && call.onTheWayAt ? [{ comingAt: call.onTheWayAt, hereAt: null }] : [],
    replaced: call.lapsedAt !== null,
    old: call.perPerson && isOldCall(call, call.comers, now),
  }
}
/** Who said the newest word that makes the phones quiet: they are told nothing. */
function saidBy(call: RingCall, now: Date): string | null {
  if (call.status === 'SOLVED') return call.solvedById
  if (call.status === 'CANCELLED') return call.cancelledById
  if (!call.perPerson) return call.onTheWayById
  const { quiet } = ringState(factsOf(call, now))
  const at = (comer: RingCall['comers'][number]) => (quiet === 'HERE' ? (hereSince(call, comer)?.getTime() ?? 0) : comer.comingAt.getTime())
  return [...call.comers].sort((one, two) => at(two) - at(one))[0]?.personId ?? null
}

export async function tendAlarm(caller: CommandCaller, callId: string, settings: RingSettings = {}): Promise<Tended> {
  const runtime = settings.runtime ?? processPush()
  if (runtime.unavailable !== null) return 'nothing'
  const call = await readCall(caller, callId)
  if (!call) return 'nothing'
  const alarm = await readAlarm(caller, call)
  const now = (settings.clock ?? serverClock).now()
  const retry = (settings.attempt ?? 1) > 1
  const facts = factsOf(call, now)
  const state = ringState(facts)
  // A team leader's ask to the office is the office's alone: it rings there after its bell (ringOffice), never on the floor.
  const rings = !isTeamAskCode(call.type.code) && (ringsNow(facts, alarm, now) || (retry && state.quiet === null && alarm !== null && alarm.rounds > 0 && !(await tookSince(caller, alarm))))
  if (rings) return ringNow(caller, call, alarm, runtime, settings, now)
  // The try before may have broken after it wrote that the phones may be quiet: then it is said once more.
  if (state.quiet === null || !alarm || !(tellsQuiet(state, alarm) || (retry && alarm.endedAt !== null))) return 'nothing'
  await silence(caller, call, alarm, state.quiet, runtime, settings)
  return 'silenced'
}

/** Did a push service take anything of the alarm's last ring? (No: the try before broke between its claim and the phones.) */
const tookSince = (caller: CommandCaller, alarm: Alarm) =>
  caller.withClient((db) => db.callRing.count({ where: { alarmId: alarm.id, lastSentAt: alarm.lastRoundAt ? { gte: alarm.lastRoundAt } : { not: null } } })).then((count) => count > 0)

/** Another one was faster (seen behind the alarm's lock): nothing written. */
class Taken extends Error {}

/** The alarm's row for this call, there from now on (two at the same moment make one). */
async function alarmRow(tx: CommandTx | Reader, call: Pick<RingCall, 'id' | 'siteId'>, now: Date): Promise<Alarm> {
  await tx.callAlarm.createMany({ data: [{ id: newId(), siteId: call.siteId, callId: call.id, startedAt: now, createdAt: now, updatedAt: now }], skipDuplicates: true })
  return tx.callAlarm.findFirstOrThrow({ where: { siteId: call.siteId, callId: call.id }, select: ALARM })
}

/** One line for each phone of this ring, "not taken" until the push service answered. The phones and the ids of their lines. */
async function writeRings(db: CommandTx | Reader, call: Pick<RingCall, 'siteId'>, alarmId: string, targets: readonly RingTarget[], now: Date): Promise<Map<string, string>> {
  if (targets.length === 0) return new Map()
  await db.callRing.createMany({
    data: targets.map((target) => ({ id: newId(), siteId: call.siteId, alarmId, phoneAlarmId: target.phoneAlarmId, pushSubscriptionId: target.pushSubscriptionId, rounds: 1, outcome: 'FAILED' as const, createdAt: now, updatedAt: now })),
    skipDuplicates: true,
  })
  const rows = await db.callRing.findMany({ where: { alarmId }, select: { id: true, phoneAlarmId: true, pushSubscriptionId: true } })
  return new Map(rows.map((row) => [targetKey(row), row.id]))
}

async function ringNow(caller: CommandCaller, call: RingCall, known: Alarm | null, runtime: PushRuntime, settings: RingSettings, now: Date): Promise<Tended> {
  const kind = ringKindOf(call.type.code)
  const floor = await caller.withClient(async (db: Reader) => {
    const heard = (await heardOf(db, call.siteId, [call], now)).get(call.id)!
    return floorTargets(db, call.siteId, call.id, await ringingPhones(db, call.siteId, now, heard.workerIds))
  })
  // It starts: the first ring, or one after a silence, or a new press. The rings after it are the clock's own: without a history row.
  const facts = factsOf(call, now)
  const { quiet } = ringState(facts)
  const starts = known === null || known.rounds === 0 || known.endedAt !== null || (known.lastRoundAt !== null && known.lastRoundAt.getTime() < facts.pressedAt.getTime())
  const repeats = !starts && known.nextRoundAt !== null && known.nextRoundAt.getTime() <= now.getTime()
  // The office hears the first ring, and that nobody came, after its bell (ringOffice). What goes on rings there too; at night only while no
  // phone of the floor could be told that a person is hurt.
  const office = known !== null && known.rounds > 0 && kind === 'HURT' ? (await officeAwake(caller, call, runtime, now, await tookOnFloor(caller, known.id))).filter(await notJustNow(caller, known.id, now)) : []
  const targets = [...floor, ...office]
  const startedAt = starts ? now : known.startedAt
  // Somebody is on the way and everybody is called anew: one ring, and quiet again (../ring.ts says when the next one is due).
  const data = (rounds: number) => ({ startedAt, rounds: rounds + 1, lastRoundAt: now, ...(quiet === null ? { nextRoundAt: nextRingAt(kind, startedAt, facts, now), endedAt: null, endReason: null } : { nextRoundAt: null, endedAt: now, endReason: 'COMING' as const }), updatedAt: now })
  // Whether the round before this one reached anybody: asked before the answers of this one are written over it.
  const lostBefore = known !== null && known.rounds > 0 && known.lastRoundAt !== null && reachedNobody(await caller.withClient((db) => db.callRing.findMany({ where: { alarmId: known.id }, select: { outcome: true } }))) ? { msAgo: now.getTime() - known.lastRoundAt.getTime() } : null
  let claimed: { readonly alarmId: string; readonly ids: Map<string, string>; readonly rounds: number }
  if (repeats) {
    const { count } = await caller.withClient((db) => db.callAlarm.updateMany({ where: { id: known.id, rounds: known.rounds, endedAt: null }, data: data(known.rounds) }))
    if (count === 0) return 'nothing'
    claimed = { alarmId: known.id, rounds: known.rounds + 1, ids: await caller.withClient((db) => writeRings(db, call, known.id, targets, now)) }
  } else {
    try {
      const { result } = await command(caller, { name: 'production.ringCall', input: { callId: call.id } }, async ({ tx, audit }) => {
        const alarm = await alarmRow(tx, call, now)
        await tx.$queryRaw`SELECT "id" FROM "CallAlarm" WHERE "id" = ${alarm.id}::uuid FOR UPDATE`
        const { rounds } = await tx.callAlarm.findUniqueOrThrow({ where: { id: alarm.id }, select: { rounds: true } })
        if (rounds !== (known?.rounds ?? 0)) throw new Taken()
        await tx.callAlarm.update({ where: { id: alarm.id }, data: data(rounds), select: { id: true } })
        await writeRings(tx, call, alarm.id, targets, now)
        audit({ recordType: 'HelpCall', recordId: call.id, companyId: call.station.companyId, siteId: call.siteId, after: { ring: rounds + 1, phones: targets.length } })
        return { alarmId: alarm.id, rounds: rounds + 1 }
      })
      claimed = { alarmId: result.alarmId, rounds: result.rounds, ids: await caller.withClient((db) => writeRings(db, call, result.alarmId, targets, now)) }
    } catch (error) {
      if (error instanceof Taken) return 'nothing'
      throw error
    }
  }
  const goOut = async (): Promise<void> => {
    const sent = await send(caller, call, 'RING', claimed.alarmId, targets, claimed.ids, runtime, settings, quiet === 'COMING')
    if (quiet === null && sent.length > 0 && sent.every((one) => one.outcome !== 'SENT')) await ringSoon(caller, call, claimed, facts, lostBefore, sent, settings)
    // Now everybody who may answer has the call: the open screens of those who had it not look again.
    if (kind === 'HURT' && known?.lastRoundAt && isUnanswered(call, now) && !isUnanswered(call, known.lastRoundAt)) await tellCaller(caller, call.id, rangOf(await caller.withClient((db) => db.callRing.findMany({ where: { alarmId: claimed.alarmId }, select: RING_ROW }))))
    // Somebody said "I am coming" while it went out: their silence may have been faster than this ring.
    const after = await readCall(caller, call.id)
    const alarm = after ? await readAlarm(caller, call) : null
    const then = after ? ringState(factsOf(after, now)) : null
    if (after && alarm && then?.quiet && (quiet === null || then.since === null || then.since.getTime() > now.getTime())) await silence(caller, after, alarm, then.quiet, runtime, settings, true)
  }
  if (settings.later) settings.later(goOut())
  else await goOut()
  return 'rang'
}

const tookOnFloor = (caller: CommandCaller, alarmId: string) => caller.withClient((db) => db.callRing.count({ where: { alarmId, phoneAlarmId: { not: null }, lastSentAt: { not: null } } })).then((count) => count > 0)

/** The office's devices that this call did not ring on a moment ago: the bell and the alarm's own clock may both come at the same moment. */
const JUST_NOW_MS = 5_000
async function notJustNow(caller: CommandCaller, alarmId: string, now: Date): Promise<(target: RingTarget) => boolean> {
  const rows = await caller.withClient((db) => db.callRing.findMany({ where: { alarmId, pushSubscriptionId: { not: null }, lastSentAt: { gte: new Date(now.getTime() - JUST_NOW_MS) } }, select: { pushSubscriptionId: true } }))
  const rang = new Set(rows.map((row) => row.pushSubscriptionId))
  return (target) => !rang.has(target.pushSubscriptionId)
}

/**
 * The office's phones for this call now: none in its quiet hours, unless a person is hurt and the floor does not answer: no phone there took it,
 * or half a minute went by. (That a push service took it proves nothing: the phone may lie in a drawer.)
 */
async function officeAwake(caller: CommandCaller, call: RingCall, runtime: PushRuntime, now: Date, floorTold: boolean): Promise<RingTarget[]> {
  const wakes = ringKindOf(call.type.code) === 'HURT' && (!floorTold || isUnanswered(call, now))
  if (!wakes && (await runtime.quiet(caller, call.station.companyId, now))) return []
  return officeTargets(caller, { id: call.id, companyId: call.station.companyId }, now)
}

/** This round reached no phone: it is no ring. It goes again in some seconds (factory-domain lostRingAgainAt), and it is said, never silent. */
async function ringSoon(caller: CommandCaller, call: RingCall, claimed: { readonly alarmId: string; readonly rounds: number }, facts: RingCallFacts, before: { readonly msAgo: number } | null, sent: readonly Sent[], settings: RingSettings): Promise<void> {
  const now = (settings.clock ?? serverClock).now()
  const next = lostRingAgainAt(ringKindOf(call.type.code), facts, before, now)
  settings.log?.error({ tenantId: tenantOf(caller), callId: call.id, phones: sent.length, answers: [...new Set(sent.map((one) => one.status))], again: next?.toISOString() ?? null }, 'a ring of a call for help reached no phone')
  // Another ring, an answer or an end since then has the last word.
  if (next) await caller.withClient((db) => db.callAlarm.updateMany({ where: { id: claimed.alarmId, rounds: claimed.rounds, endedAt: null, OR: [{ nextRoundAt: null }, { nextRoundAt: { gt: next } }] }, data: { nextRoundAt: next, updatedAt: now } }))
}

export interface OfficeRang {
  readonly userId: string
  readonly took: boolean
  readonly detail: string
}

/**
 * The call on the phones of the office people its bell told just now. Null: it does not ring there (closed meanwhile, their quiet hours): the
 * bell has it. A person hurt whom no phone of the floor could be told of reaches them at night by the clock's next ring.
 */
export async function ringOffice(caller: CommandCaller, callId: string, userIds: readonly string[], settings: RingSettings = {}): Promise<readonly OfficeRang[] | null> {
  const runtime = settings.runtime ?? processPush()
  if (runtime.unavailable !== null) return null
  const now = (settings.clock ?? serverClock).now()
  const call = await readCall(caller, callId)
  if (!call) return null
  // Somebody comes: the bell rings there only because everybody is called anew.
  const facts = factsOf(call, now)
  const { quiet, since } = ringState(facts)
  if (quiet !== null && (since === null || facts.rungAt === null || facts.rungAt.getTime() < since.getTime())) return null
  const told = (await officeAwake(caller, call, runtime, now, true)).filter((target) => userIds.includes(target.personId))
  if (told.length === 0) return null
  const known = await readAlarm(caller, call)
  const fresh = known ? await notJustNow(caller, known.id, now) : () => true
  const targets = told.filter(fresh)
  const { alarmId, ids } = await caller.withClient(async (db: Reader) => {
    const alarm = await alarmRow(db, call, now)
    return { alarmId: alarm.id, ids: await writeRings(db, call, alarm.id, targets, now) }
  })
  const sent = await send(caller, call, 'RING', alarmId, targets, ids, runtime, settings, quiet === 'COMING')
  return [...new Set(told.map((target) => target.personId))].map((userId) => {
    const own = sent.filter((one) => one.target.personId === userId)
    return { userId, took: own.some((one) => one.outcome === 'SENT') || told.some((target) => target.personId === userId && !fresh(target)), detail: own.map((one) => one.status || 'unreachable').join(', ') }
  })
}

const REASON = { COMING: 'COMING', HERE: 'COMING', OVER: 'SOLVED', TAKEN_BACK: 'CANCELLED', REPLACED: 'CANCELLED' } as const

/**
 * The alarm is quiet: the phones it rang on say that somebody comes, that somebody is there, or that it is over, without a sound. Never the
 * phone of who said so, and nothing at all for a call that gave way to a new one. `late`: a ring went out after this was told, so it is told again.
 */
async function silence(caller: CommandCaller, call: RingCall, alarm: Alarm, quiet: Quiet, runtime: PushRuntime, settings: RingSettings, late = false): Promise<void> {
  const now = (settings.clock ?? serverClock).now()
  const reason = REASON[quiet]
  try {
    await command(caller, { name: 'production.endCallAlarm', input: { callId: call.id } }, async ({ tx, audit }) => {
      const { count } = await tx.callAlarm.updateMany({ where: { id: alarm.id, endedAt: alarm.endedAt }, data: { endedAt: now, endReason: reason, nextRoundAt: null, updatedAt: now } })
      if (count === 0) throw new Taken()
      const told = await tx.callRing.findMany({ where: { alarmId: alarm.id }, select: RING_ROW })
      audit({ recordType: 'HelpCall', recordId: call.id, companyId: call.station.companyId, siteId: call.siteId, after: { ringQuiet: quiet, rings: alarm.rounds, ...rangOf(told) } })
      return null
    })
  } catch (error) {
    if (!(error instanceof Taken)) throw error
    // Told by who was faster, unless a ring came after it or the try before broke on its way.
    if (!late && (settings.attempt ?? 1) === 1) return
  }
  const targets = await caller.withClient(async (db: Reader) => {
    const rang = await db.callRing.findMany({ where: { alarmId: alarm.id, lastSentAt: { not: null }, outcome: { not: 'GONE' } }, select: { phoneAlarmId: true, pushSubscriptionId: true } })
    const phones = new Set(rang.flatMap((ring) => ring.phoneAlarmId ?? []))
    // Who signed out meanwhile is left alone.
    const floor = await floorTargets(db, call.siteId, call.id, (await ringingPhones(db, call.siteId, now)).filter((phone) => phones.has(phone.phoneAlarmId)))
    return { floor, devices: new Set(rang.flatMap((ring) => ring.pushSubscriptionId ?? [])) }
  })
  const office = targets.devices.size === 0 ? [] : (await officeTargets(caller, { id: call.id, companyId: call.station.companyId }, now)).filter((target) => targets.devices.has(target.pushSubscriptionId!))
  // Who called said that it is the same person as another call: never "it is over". That call speaks, and this line goes away.
  if (quiet === 'REPLACED') return void (await sayInstead(caller, call, [...targets.floor, ...office], runtime))
  const by = saidBy(call, now)
  const others = [...targets.floor, ...office].filter((target) => target.personId !== by)
  await send(caller, call, quiet, alarm.id, others, null, runtime, settings)
}

interface Sent {
  readonly target: RingTarget
  readonly outcome: PushOutcome
  readonly status: number
}

/** Each call has a line of its own on a lock screen: two calls of one person may be about two people hurt. */
const lineOf = (callId: string): string => `call:${callId}`

/** The phones that rang for a call that gave way: the call that stays says where to go, without a sound, and the old line goes away. */
async function sayInstead(caller: CommandCaller, gone: RingCall, targets: readonly RingTarget[], runtime: PushRuntime): Promise<void> {
  const led = await caller.withClient((db) => db.helpCall.findUnique({ where: { id: gone.id }, select: { outcomeRecordType: true, outcomeRecordId: true } }))
  const stays = led?.outcomeRecordType === 'HelpCall' && led.outcomeRecordId ? await readCall(caller, led.outcomeRecordId) : null
  if (!stays || !isOpenCall(stays.status)) return
  const words = await caller.withClient((db) => lockWordsFor(db, stays, 'RING'))
  const tenantId = tenantOf(caller)
  for (let from = 0; from < targets.length; from += AT_ONCE) {
    await Promise.all(
      targets.slice(from, from + AT_ONCE).map((target) =>
        sendPush(caller, runtime, { tenantId, endpoint: target.endpoint, keysSecretId: target.keysSecretId }, {
          message: { v: 1, ...words(target.locale), url: target.url.replace(gone.id, stays.id), tag: lineOf(stays.id), notificationId: null, quiet: true as const, stay: true as const, instead: lineOf(gone.id) },
          urgency: 'high',
          ttlSeconds: ttlOf('HURT'),
          road: 'ALARM',
        }),
      ),
    )
  }
}

/** The message to each of these phones, side by side, and what became of it. `ids`: the ring's lines; null: words without a ring (silence). */
async function send(caller: CommandCaller, call: RingCall, says: RingSays, alarmId: string, targets: readonly RingTarget[], ids: ReadonlyMap<string, string> | null, runtime: PushRuntime, settings: RingSettings, nobodyThere = false): Promise<Sent[]> {
  const kind = ringKindOf(call.type.code)
  const words = await caller.withClient((db) => lockWordsFor(db, call, says, nobodyThere))
  const before = await caller.withClient((db) => db.callRing.findMany({ where: { alarmId }, select: { id: true, ...RING_ROW } }))
  const tenantId = tenantOf(caller)
  const sent: Sent[] = []
  for (let from = 0; from < targets.length; from += AT_ONCE) {
    sent.push(
      ...(await Promise.all(
        targets.slice(from, from + AT_ONCE).map(async (target) => {
          const ringId = ids?.get(targetKey(target))
          const result = await sendPush(caller, runtime, { tenantId, endpoint: target.endpoint, keysSecretId: target.keysSecretId }, {
            message: {
              v: 1,
              ...words(target.locale),
              url: target.url,
              tag: lineOf(call.id),
              notificationId: null,
              ...(says === 'RING' ? { again: true as const, ...(kind === 'HURT' ? { stay: true as const } : {}), ...(ringId ? { shown: shownWordOf(runtime.vapid!, { tenantId, thing: 'RING', id: ringId }) } : {}) } : { quiet: true as const }),
            },
            urgency: 'high',
            ttlSeconds: says === 'RING' ? ttlOf(kind) : ttlOf('ONCE'),
            road: 'ALARM',
          })
          return { target, outcome: result.outcome, status: result.status }
        }),
      )),
    )
  }
  await record(caller, call, alarmId, says, sent, ids, before, settings)
  return sent
}

type Before = readonly (RingRow & { readonly id: string })[]

/** What became of a ring: on its lines and on the phones; a phone the push service does not know any more is turned off; the caller is told what changed. */
async function record(caller: CommandCaller, call: RingCall, alarmId: string, says: RingSays, sent: readonly Sent[], ids: ReadonlyMap<string, string> | null, before: Before, settings: RingSettings): Promise<void> {
  const now = (settings.clock ?? serverClock).now()
  await caller.withClient(async (db) => {
    for (const { target, outcome } of sent) {
      const ringId = ids?.get(targetKey(target))
      const taken = outcome === 'SENT'
      if (ringId) {
        const known = before.find((ring) => ring.id === ringId)
        await db.callRing.updateMany({ where: { id: ringId }, data: { outcome, ...(taken ? { lastSentAt: now } : {}), ...(known?.lastSentAt ? { rounds: { increment: 1 } } : {}), updatedAt: now } })
      }
      // A quiet line is not answered by the phone, so it is no proof of anything.
      if (target.phoneAlarmId && says === 'RING') await db.phoneAlarm.updateMany({ where: { id: target.phoneAlarmId, state: 'ON', endpoint: target.endpoint }, data: { ...(taken ? { lastSentAt: now } : { lastFailedAt: now }), updatedAt: now } })
    }
  })
  const lost = sent.flatMap(({ target, outcome }) => (outcome === 'GONE' && target.phoneAlarmId ? [{ id: target.phoneAlarmId, endpoint: target.endpoint }] : []))
  if (lost.length > 0) {
    await command(caller, { name: 'floor.phoneAlarmLost', input: { phones: lost.map((phone) => phone.id) } }, async ({ tx, audit }) => {
      for (const phone of lost) await forgetPhoneAlarms(tx, { id: phone.id, endpoint: phone.endpoint }, 'LOST', now)
      audit({ recordType: 'HelpCall', recordId: call.id, companyId: call.station.companyId, siteId: call.siteId, after: { phonesLost: lost.length } })
      return null
    })
  }
  // An office device: when it was last used, and turned off when it is gone. A repeated ring says no more than the first one did.
  const office = new Map<string, Sent[]>()
  for (const one of sent) {
    if (!one.target.pushSubscriptionId) continue
    const first = !before.some((ring) => ring.id === ids?.get(targetKey(one.target)) && ring.lastSentAt !== null)
    if (one.outcome === 'GONE' || (one.outcome === 'SENT' && first)) office.set(one.target.personId, [...(office.get(one.target.personId) ?? []), one])
  }
  for (const [userId, own] of office) await recordPushed(caller, userId, own.map((one) => ({ deviceId: one.target.pushSubscriptionId!, outcome: one.outcome, status: one.status })))
  if (says !== 'RING') return
  // Who called reads what really happened, on their screen: told when it changed.
  const after = await caller.withClient((db) => db.callRing.findMany({ where: { alarmId }, select: RING_ROW }))
  const was = rangOf(before)
  const is = rangOf(after)
  const alarm = await caller.withClient((db) => db.callAlarm.findUnique({ where: { id: alarmId }, select: { rounds: true } }))
  if (was.sent === is.sent && was.nobody === is.nobody && (alarm?.rounds ?? 0) > 1) return
  await tellCaller(caller, call.id, is)
}

/** A sign for the screens that this call's alarm did something: they read the call again. */
export async function tellCaller(caller: CommandCaller, callId: string, after: RangFacts): Promise<void> {
  await command(caller, { name: 'production.callRang', input: { callId } }, async ({ tx, audit, emit }) => {
    const call = await tx.helpCall.findUniqueOrThrow({ where: { id: callId }, select: { siteId: true, stationId: true, lineId: true, station: { select: { companyId: true } } } })
    const scope = { companyId: call.station.companyId, siteId: call.siteId }
    audit({ recordType: 'HelpCall', recordId: callId, ...scope, after: { phones: after } })
    emit({ type: 'help_call.changed', subject: callId, ...scope, payload: { callId, stationId: call.stationId, lineId: call.lineId, change: 'RANG', outcomeRecordType: null } })
    return null
  })
}
