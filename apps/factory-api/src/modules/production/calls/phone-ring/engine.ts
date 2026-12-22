import { newId } from '@nexus/factory-domain/core/ids'
import { mustRing, nextRingAt, rangOf, ringKindOf, ringsNow, ttlOf, type MustRing, type RingSays } from '@nexus/factory-domain/production/calls/phone-ring'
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
import { lockWordsFor } from './words'

/**
 * The alarm of a call for help on the phones that sleep. WHO: calls/hearers (../heard.ts), of them those whose own phone rings now
 * (./phones.ts); the office people are the ones the bell told. HOW OFTEN and WHAT IT SAYS: factory-domain calls/phone-ring. Here it happens:
 *
 *   tendAlarm(caller, callId)        what this moment asks of the call's alarm: a ring, silence, or nothing. Called when anything happened to
 *                                    the call (./handler.ts) and by the clock that rings again (./again.ts). Any of them may come twice, late
 *                                    or in another order: each time the call and its alarm are read anew (factory-domain calls/phone-ring mustRing,
 *                                    ringsNow), and a ring is claimed before it is sent, so one moment is one ring.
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
}

export const RING_CALL = {
  id: true,
  siteId: true,
  status: true,
  sentAt: true,
  createdAt: true,
  onTheWayAt: true,
  workerId: true,
  deviceId: true,
  lineId: true,
  askTo: true,
  escalatedAt: true,
  standsElsewhere: true,
  place: true,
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

const mustOf = (call: RingCall, now: Date): MustRing => mustRing({ code: call.type.code, status: call.status, pressedAt: call.sentAt, comingAt: call.onTheWayAt }, now)

export async function tendAlarm(caller: CommandCaller, callId: string, settings: RingSettings = {}): Promise<Tended> {
  const runtime = settings.runtime ?? processPush()
  if (runtime.unavailable !== null) return 'nothing'
  const call = await readCall(caller, callId)
  if (!call) return 'nothing'
  const alarm = await readAlarm(caller, call)
  const now = (settings.clock ?? serverClock).now()
  const retry = (settings.attempt ?? 1) > 1
  const must = mustOf(call, now)
  if (!must.now) {
    // Quiet already, for the same reason: nothing to say. (Somebody came, and now it is solved: the phones said enough.)
    if (!alarm || (alarm.endedAt !== null && !retry)) {
      if (alarm && alarm.nextRoundAt?.getTime() !== must.wakesAt?.getTime()) await caller.withClient((db) => db.callAlarm.updateMany({ where: { id: alarm.id }, data: { nextRoundAt: must.wakesAt, updatedAt: now } }))
      return 'nothing'
    }
    await silence(caller, call, alarm, must, runtime, settings)
    return 'silenced'
  }
  // A team leader's ask to the office is the office's alone: it rings there after its bell (ringOffice), never on the floor.
  if (isTeamAskCode(call.type.code)) return 'nothing'
  const broke = retry && alarm !== null && !(await tookSince(caller, alarm))
  if (!broke && !ringsNow({ code: call.type.code, pressedAt: call.sentAt, arrivedAt: call.createdAt, escalatedAt: call.escalatedAt }, alarm, now)) return 'nothing'
  return ringNow(caller, call, alarm, must, runtime, settings, now)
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

async function ringNow(caller: CommandCaller, call: RingCall, known: Alarm | null, must: MustRing, runtime: PushRuntime, settings: RingSettings, now: Date): Promise<Tended> {
  const kind = ringKindOf(call.type.code)
  const floor = await caller.withClient(async (db: Reader) => {
    const heard = (await heardOf(db, call.siteId, [call], now)).get(call.id)!
    return floorTargets(db, call.siteId, call.id, await ringingPhones(db, call.siteId, now, heard.workerIds))
  })
  // It starts: the first ring, or one after a silence, or a new press. The rings after it are the clock's own: without a history row.
  const starts = known === null || known.rounds === 0 || known.endedAt !== null || (known.lastRoundAt !== null && known.lastRoundAt.getTime() < call.sentAt.getTime())
  const repeats = !starts && known.nextRoundAt !== null && known.nextRoundAt.getTime() <= now.getTime()
  // The office hears the first ring, and that nobody came, after its bell (ringOffice). What goes on rings there too; at night only while no
  // phone of the floor could be told that a person is hurt.
  const office = known !== null && known.rounds > 0 && kind === 'HURT' ? await officeAwake(caller, call, runtime, now, await tookOnFloor(caller, known.id)) : []
  const targets = [...floor, ...office]
  const startedAt = starts ? now : known.startedAt
  const data = (rounds: number) => ({ startedAt, rounds: rounds + 1, lastRoundAt: now, nextRoundAt: nextRingAt(kind, startedAt, now), endedAt: null, endReason: null, updatedAt: now })
  let claimed: { readonly alarmId: string; readonly ids: Map<string, string> }
  if (repeats) {
    const { count } = await caller.withClient((db) => db.callAlarm.updateMany({ where: { id: known.id, rounds: known.rounds, endedAt: null }, data: data(known.rounds) }))
    if (count === 0) return 'nothing'
    claimed = { alarmId: known.id, ids: await caller.withClient((db) => writeRings(db, call, known.id, targets, now)) }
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
        return { alarmId: alarm.id }
      })
      claimed = { alarmId: result.alarmId, ids: await caller.withClient((db) => writeRings(db, call, result.alarmId, targets, now)) }
    } catch (error) {
      if (error instanceof Taken) return 'nothing'
      throw error
    }
  }
  await send(caller, call, 'RING', claimed.alarmId, targets, claimed.ids, runtime, settings, must.nobodyThere)
  // Somebody said "I am coming" while it went out: their silence may have been faster than this ring.
  const after = await readCall(caller, call.id)
  const then = after ? mustOf(after, now) : null
  if (after && then && !then.now) {
    const alarm = await readAlarm(caller, call)
    if (alarm) await silence(caller, after, alarm, then, runtime, settings, true)
  }
  return 'rang'
}

const tookOnFloor = (caller: CommandCaller, alarmId: string) => caller.withClient((db) => db.callRing.count({ where: { alarmId, phoneAlarmId: { not: null }, lastSentAt: { not: null } } })).then((count) => count > 0)

/** The office's phones for this call now: none in its quiet hours, unless a person is hurt and no phone of the floor could be told. */
async function officeAwake(caller: CommandCaller, call: RingCall, runtime: PushRuntime, now: Date, floorTold: boolean): Promise<RingTarget[]> {
  if ((await runtime.quiet(caller, call.station.companyId, now)) && (floorTold || ringKindOf(call.type.code) !== 'HURT')) return []
  return officeTargets(caller, { id: call.id, companyId: call.station.companyId }, now)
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
  if (!call || !mustOf(call, now).now) return null
  const targets = (await officeAwake(caller, call, runtime, now, true)).filter((target) => userIds.includes(target.personId))
  if (targets.length === 0) return null
  const { alarmId, ids } = await caller.withClient(async (db: Reader) => {
    const alarm = await alarmRow(db, call, now)
    return { alarmId: alarm.id, ids: await writeRings(db, call, alarm.id, targets, now) }
  })
  const sent = await send(caller, call, 'RING', alarmId, targets, ids, runtime, settings)
  return [...new Set(targets.map((target) => target.personId))].map((userId) => {
    const own = sent.filter((one) => one.target.personId === userId)
    return { userId, took: own.some((one) => one.outcome === 'SENT'), detail: own.map((one) => one.status || 'unreachable').join(', ') }
  })
}

/**
 * The alarm is quiet: the phones it rang on say that somebody comes, or that it is over, without a sound. Never the phone of who said so. A
 * person hurt: it wakes again when nobody is there in time (`must.wakesAt`). `late`: a ring went out after this was told, so it is told again.
 */
async function silence(caller: CommandCaller, call: RingCall, alarm: Alarm, must: MustRing, runtime: PushRuntime, settings: RingSettings, late = false): Promise<void> {
  const now = (settings.clock ?? serverClock).now()
  const reason = call.status === 'ON_THE_WAY' ? ('COMING' as const) : call.status === 'SOLVED' ? ('SOLVED' as const) : ('CANCELLED' as const)
  try {
    await command(caller, { name: 'production.endCallAlarm', input: { callId: call.id } }, async ({ tx, audit }) => {
      const { count } = await tx.callAlarm.updateMany({ where: { id: alarm.id, endedAt: null }, data: { endedAt: now, endReason: reason, nextRoundAt: must.wakesAt, updatedAt: now } })
      if (count === 0) throw new Taken()
      const told = await tx.callRing.findMany({ where: { alarmId: alarm.id }, select: { lastSentAt: true, shownAt: true } })
      audit({ recordType: 'HelpCall', recordId: call.id, companyId: call.station.companyId, siteId: call.siteId, after: { ringQuiet: reason, rings: alarm.rounds, ...rangOf(told) } })
      return null
    })
  } catch (error) {
    if (!(error instanceof Taken)) throw error
    // Quiet already: told by who was faster, unless a ring came after it or the try before broke on its way.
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
  const by = reason === 'COMING' ? call.onTheWayById : reason === 'SOLVED' ? call.solvedById : call.cancelledById
  const others = [...targets.floor, ...office].filter((target) => target.personId !== by)
  await send(caller, call, reason === 'COMING' ? 'COMING' : 'OVER', alarm.id, others, null, runtime, settings)
}

interface Sent {
  readonly target: RingTarget
  readonly outcome: PushOutcome
  readonly status: number
}

/** The message to each of these phones, side by side, and what became of it. `ids`: the ring's lines; null: words without a ring (silence). */
async function send(caller: CommandCaller, call: RingCall, says: RingSays, alarmId: string, targets: readonly RingTarget[], ids: ReadonlyMap<string, string> | null, runtime: PushRuntime, settings: RingSettings, nobodyThere = false): Promise<Sent[]> {
  const kind = ringKindOf(call.type.code)
  const words = await caller.withClient((db) => lockWordsFor(db, call, says, nobodyThere))
  const before = await caller.withClient((db) => db.callRing.findMany({ where: { alarmId }, select: { id: true, lastSentAt: true, shownAt: true } }))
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
              tag: `call:${call.id}`,
              notificationId: null,
              ...(says === 'RING' ? { again: true as const, ...(kind === 'HURT' ? { stay: true as const } : {}), ...(ringId ? { shown: shownWordOf(runtime.vapid!, { tenantId, thing: 'RING', id: ringId }) } : {}) } : { quiet: true as const }),
            },
            urgency: 'high',
            ttlSeconds: says === 'RING' ? ttlOf(kind) : ttlOf('ONCE'),
          })
          return { target, outcome: result.outcome, status: result.status }
        }),
      )),
    )
  }
  await record(caller, call, alarmId, says, sent, ids, before, settings)
  return sent
}

type Before = readonly { readonly id: string; readonly lastSentAt: Date | null; readonly shownAt: Date | null }[]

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
      if (target.phoneAlarmId) await db.phoneAlarm.updateMany({ where: { id: target.phoneAlarmId, state: 'ON', endpoint: target.endpoint }, data: { ...(taken ? { lastSentAt: now } : { lastFailedAt: now }), updatedAt: now } })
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
  const after = await caller.withClient((db) => db.callRing.findMany({ where: { alarmId }, select: { lastSentAt: true, shownAt: true } }))
  const was = rangOf(before)
  const is = rangOf(after)
  const alarm = await caller.withClient((db) => db.callAlarm.findUnique({ where: { id: alarmId }, select: { rounds: true } }))
  if (was.sent === is.sent && was.nobody === is.nobody && (alarm?.rounds ?? 0) > 1) return
  await tellCaller(caller, call.id, { sent: is.sent, shown: is.shown })
}

/** A sign for the screens that this call's alarm did something: they read the call again. */
export async function tellCaller(caller: CommandCaller, callId: string, after: { readonly sent: number; readonly shown: number }): Promise<void> {
  await command(caller, { name: 'production.callRang', input: { callId } }, async ({ tx, audit, emit }) => {
    const call = await tx.helpCall.findUniqueOrThrow({ where: { id: callId }, select: { siteId: true, stationId: true, lineId: true, station: { select: { companyId: true } } } })
    const scope = { companyId: call.station.companyId, siteId: call.siteId }
    audit({ recordType: 'HelpCall', recordId: callId, ...scope, after: { phones: after } })
    emit({ type: 'help_call.changed', subject: callId, ...scope, payload: { callId, stationId: call.stationId, lineId: call.lineId, change: 'RANG', outcomeRecordType: null } })
    return null
  })
}
