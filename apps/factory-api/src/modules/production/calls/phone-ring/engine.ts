import { newId } from '@nexus/factory-domain/core/ids'
import { claimedUntil, isUnanswered, nextRingAt, nextRoundAt, phoneIsDue, pressedSince, rangOf, ringKindOf, ringsAll, ringsNow, ringState, tellsQuiet, ttlOf, type Quiet, type RangFacts, type RingCallFacts, type RingRow, type RingSays } from '@nexus/factory-domain/production/calls/phone-ring'
import { isOpenCall } from '@nexus/factory-domain/production/calls/rules'
import { hereSince, hurtNow, isOldCall } from '@nexus/factory-domain/production/calls/ring'
import { isTeamAskCode } from '@nexus/factory-domain/production/baskets/team-day'
import type { Prisma } from '@nexus/factory-db'
import type { PushOutcome } from '@nexus/factory-domain/notifications/preferences/push'
import { command, type CommandCaller, type CommandTx } from '../../../../core/command'
import type { Log } from '../../../../core/queue'
import { serverClock, type Clock } from '../../../../core/time'
import { withLeft } from '../left'
import { forgetPhoneAlarms } from '../../../../platform/auth/floor/alarm'
import { sendPush } from '../../../../platform/notifications/push/send'
import { processPush, type PushRuntime } from '../../../../platform/notifications/push/service'
import { shownWordOf } from '../../../../platform/notifications/push/shown'
import { recordPushed } from '../../../../platform/notifications/push/subscriptions'
import { heardOf } from '../heard'
import type { Reader } from '../store'
import { ringingPhones, type RingingPhone } from './phones'
import { floorTargets, officeTargets, targetKey, type RingTarget } from './targets'
import { pastOf, rangFor, RING_ROW } from './rang'
import { callerIdOf, ofHearers } from './whose'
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
 * EACH PHONE HAS ITS OWN TURN. One that took the ring keeps the rhythm. One that did not is tried again by itself, after 5, 10 and then every 20
 * seconds, and never waits because another phone rang: that one may lie in a drawer. When no phone of the floor took it the log says so and the caller
 * reads what to do.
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
export type RingCall = Prisma.HelpCallGetPayload<{ select: typeof RING_CALL }>

const ALARM = { id: true, startedAt: true, rounds: true, lastRoundAt: true, nextRoundAt: true, endedAt: true, endReason: true } as const satisfies Prisma.CallAlarmSelect
type Alarm = Prisma.CallAlarmGetPayload<{ select: typeof ALARM }>

export type Tended = 'rang' | 'silenced' | 'nothing'

export const readCall = (caller: CommandCaller, callId: string): Promise<RingCall | null> =>
  caller.withClient(async (db: Reader) => {
    const call: RingCall | null = await db.helpCall.findUnique({ where: { id: callId }, select: RING_CALL })
    return call && (await withLeft(db, [call], new Date()))[0]!
  })
const readAlarm = (caller: CommandCaller, call: Pick<RingCall, 'id' | 'siteId'>) => caller.withClient((db) => db.callAlarm.findFirst({ where: { siteId: call.siteId, callId: call.id }, select: ALARM }))
const tenantOf = (caller: CommandCaller): string => (caller.factoryContext as { readonly tenantId: string }).tenantId

/** At most so many phones are asked at the same moment, and always so many: a push service that does not answer keeps nobody else waiting. */
const AT_ONCE = 100

async function sideBySide<T, R>(items: readonly T[], work: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = []
  let next = 0
  const run = async (): Promise<void> => {
    while (next < items.length) {
      const place = next++
      out[place] = await work(items[place]!)
    }
  }
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, items.length) }, run))
  return out
}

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
  const rings = !isTeamAskCode(call.type.code) && (ringsNow(facts, alarm, now) || (retry && state.quiet === null && alarm !== null && alarm.rounds > 0 && !(await tookSince(caller, call, alarm))))
  if (rings) return ringNow(caller, call, alarm, runtime, settings, now)
  // The try before may have broken after it wrote that the phones may be quiet: then it is said once more.
  if (state.quiet === null || !alarm || !(tellsQuiet(state, alarm) || (retry && alarm.endedAt !== null))) return 'nothing'
  await silence(caller, call, alarm, state.quiet, runtime, settings)
  return 'silenced'
}

/** Did a push service take anything of the alarm's last ring? (No: the try before broke between its claim and the phones.) */
const tookSince = (caller: CommandCaller, call: RingCall, alarm: Alarm) =>
  caller.withClient(async (db: Reader) => db.callRing.count({ where: { alarmId: alarm.id, ...ofHearers(await callerIdOf(db, call)), lastSentAt: alarm.lastRoundAt ? { gte: alarm.lastRoundAt } : { not: null } } })).then((count) => count > 0)

/** Another one was faster (seen behind the alarm's lock): nothing written. */
class Taken extends Error {}

/** The alarm's row for this call, there from now on (two at the same moment make one). */
export async function alarmRow(tx: CommandTx | Reader, call: Pick<RingCall, 'id' | 'siteId'>, now: Date): Promise<Alarm> {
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
  const ids = new Map(rows.map((row) => [targetKey(row), row.id]))
  // Asked now: whose line is not touched any more is not asked any more (rangOf).
  await db.callRing.updateMany({ where: { id: { in: targets.flatMap((target) => ids.get(targetKey(target)) ?? []) } }, data: { updatedAt: now } })
  return ids
}

async function ringNow(caller: CommandCaller, call: RingCall, known: Alarm | null, runtime: PushRuntime, settings: RingSettings, now: Date): Promise<Tended> {
  const kind = ringKindOf(call.type.code)
  const lines = known === null ? [] : await linesOf(caller, call, known.id)
  const { floor, past } = await caller.withClient(async (db: Reader) => {
    const heard = (await heardOf(db, call.siteId, [call], now)).get(call.id)!
    const shiftOver = await pastOf(db, call.siteId, kind, lines, now)
    const phones = notAway(await ringingPhones(db, call.siteId, now, heard.workerIds, kind === 'HURT'), lines, shiftOver)
    return { floor: await floorTargets(db, call.siteId, call.id, phones), past: shiftOver }
  })
  const facts = factsOf(call, now)
  const { quiet } = ringState(facts)
  // For everybody: something happened (its command writes a history row). Else the clock alone: each phone whose turn it is, without one.
  const all = ringsAll(facts, known, now)
  const starts = all && (known === null || known.rounds === 0 || known.endedAt !== null || pressedSince(facts, known))
  const was = known === null || known.rounds === 0 ? null : rangOf(lines, { kind, ...known }, past)
  // The office hears the first ring, and that nobody came, after its bell (ringOffice). What goes on rings there too; at night only while no
  // phone of the floor could be told that a person is hurt.
  // A phone whose person's shift is over is not in `sent`: it never keeps the office asleep.
  const office = was !== null && kind === 'HURT' ? (await officeAwake(caller, call, runtime, now, was.sent > 0)).filter(await notJustNow(caller, known!.id, now)) : []
  const asked = [...floor, ...office]
  const startedAt = starts ? now : known!.startedAt
  const lineOfPhone = new Map(lines.map((line) => [targetKey(line), line]))
  // Who did not take the last one goes last: a push service that hangs holds up its own phones, not the others.
  const targets = asked
    .filter((target) => all || phoneIsDue(kind, startedAt, facts, lineOfPhone.get(targetKey(target)) ?? null, quiet === null, now))
    .sort((one, two) => Number(lineOfPhone.get(targetKey(one))?.outcome === 'FAILED') - Number(lineOfPhone.get(targetKey(two))?.outcome === 'FAILED'))
  // Until its answers are written down, it counts as lost (claimedUntil). Somebody is on the way and everybody is called anew: one ring, and quiet
  // again (../ring.ts says when the next one is due), for each phone that took it. A try for one phone does not move that moment: who said
  // "I am here" meanwhile is told to all.
  const next = earliest(quiet === null ? nextRingAt(kind, startedAt, facts, now) : null, claimedUntil(kind, facts, now))
  const data = (rounds: number) => ({ startedAt, rounds: rounds + 1, lastRoundAt: now, nextRoundAt: next, ...(quiet === null ? { endedAt: null, endReason: null } : { endedAt: all ? now : known!.endedAt, endReason: 'COMING' as const }), updatedAt: now })
  let claimed: Claimed
  if (!all) {
    const { count } = await caller.withClient((db) => db.callAlarm.updateMany({ where: { id: known!.id, rounds: known!.rounds, endedAt: known!.endedAt }, data: data(known!.rounds) }))
    if (count === 0) return 'nothing'
    claimed = { alarmId: known!.id, rounds: known!.rounds + 1, next, ids: await caller.withClient((db) => writeRings(db, call, known!.id, targets, now)) }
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
      claimed = { alarmId: result.alarmId, rounds: result.rounds, next, ids: await caller.withClient((db) => writeRings(db, call, result.alarmId, targets, now)) }
    } catch (error) {
      if (error instanceof Taken) return 'nothing'
      throw error
    }
  }
  const goOut = async (): Promise<void> => {
    const sent = await send(caller, call, 'RING', targets, claimed.ids, runtime, settings, quiet === 'COMING')
    // First when it rings again, then the rest: what breaks while the answers are written never costs a ring.
    await settle(caller, call, claimed, { kind, startedAt, call: facts, lastRoundAt: known?.lastRoundAt ?? null, rhythm: quiet === null }, asked, lineOfPhone, sent, settings)
    await record(caller, call, sent, claimed.ids, lines, was, settings)
    // Now everybody who may answer has the call: the open screens of those who had it not look again.
    if (kind === 'HURT' && known?.lastRoundAt && isUnanswered(call, now) && !isUnanswered(call, known.lastRoundAt)) await tellCaller(caller, call.id, (await caller.withClient((db) => rangFor(db, call.siteId, call.id))) ?? rangOf([]))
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

interface Claimed {
  readonly alarmId: string
  readonly rounds: number
  readonly next: Date | null
  readonly ids: ReadonlyMap<string, string>
}

const earliest = (one: Date | null, two: Date | null): Date | null => (one !== null && two !== null ? (one.getTime() <= two.getTime() ? one : two) : (one ?? two))

const LINE = { id: true, pushSubscriptionId: true, ...RING_ROW } as const
type Line = RingRow & { readonly id: string; readonly pushSubscriptionId: string | null }
/** Without the phones whose person said, after their shift, that they are not in the factory. Signed in again, they are at work: it rings. */
const notAway = (phones: readonly RingingPhone[], lines: readonly Line[], past: ReadonlySet<string>): RingingPhone[] =>
  phones.filter((phone) => !past.has(phone.phoneAlarmId) || !lines.some((line) => line.phoneAlarmId === phone.phoneAlarmId && line.awayAt))

const linesOf = (caller: CommandCaller, call: RingCall, alarmId: string): Promise<Line[]> => caller.withClient(async (db: Reader) => db.callRing.findMany({ where: { alarmId, ...ofHearers(await callerIdOf(db, call)) }, select: LINE }))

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

/**
 * After a round: when it rings again, for the phones that took it and for those that did not (factory-domain nextRoundAt). When no phone of the
 * floor has it now (nobody has a phone there: none of the office) it is said in the log, each time: a call for help is never lost in silence.
 */
async function settle(
  caller: CommandCaller,
  call: RingCall,
  claimed: Claimed,
  round: Omit<Parameters<typeof nextRoundAt>[0], 'lost'>,
  asked: readonly RingTarget[],
  lines: ReadonlyMap<string, Line>,
  sent: readonly Sent[],
  settings: RingSettings,
): Promise<void> {
  const now = (settings.clock ?? serverClock).now()
  const tried = new Map(sent.map((one) => [targetKey(one.target), one]))
  const phones = asked.map((target) => ({ target, line: lines.get(targetKey(target)) ?? null, tried: tried.get(targetKey(target)) ?? null }))
  const floor = phones.filter((phone) => phone.target.phoneAlarmId !== null)
  const ofThem = floor.length > 0 ? floor : phones
  const lost = ofThem.length > 0 && ofThem.every((phone) => (phone.tried ?? phone.line)?.outcome !== 'SENT')
  const next = nextRoundAt({ ...round, lost }, phones, now)
  if (lost) settings.log?.error({ tenantId: tenantOf(caller), callId: call.id, phones: ofThem.length, answers: [...new Set(sent.map((one) => one.status))], again: next?.toISOString() ?? null }, 'a ring of a call for help reached no phone')
  // Another ring, an answer or an end since then has the last word.
  if (next?.getTime() !== claimed.next?.getTime()) await caller.withClient((db) => db.callAlarm.updateMany({ where: { id: claimed.alarmId, rounds: claimed.rounds, nextRoundAt: claimed.next }, data: { nextRoundAt: next, updatedAt: now } }))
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
  const lines = known ? await linesOf(caller, call, known.id) : []
  const kind = ringKindOf(call.type.code)
  const ids = await caller.withClient(async (db: Reader) => writeRings(db, call, (await alarmRow(db, call, now)).id, targets, now))
  const sent = await send(caller, call, 'RING', targets, ids, runtime, settings, quiet === 'COMING')
  await record(caller, call, sent, ids, lines, known && known.rounds > 0 ? rangOf(lines, { kind, ...known }, await caller.withClient((db) => pastOf(db, call.siteId, kind, lines, now))) : null, settings)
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
  const kind = ringKindOf(call.type.code)
  try {
    await command(caller, { name: 'production.endCallAlarm', input: { callId: call.id } }, async ({ tx, audit }) => {
      const { count } = await tx.callAlarm.updateMany({ where: { id: alarm.id, endedAt: alarm.endedAt }, data: { endedAt: now, endReason: reason, nextRoundAt: null, updatedAt: now } })
      if (count === 0) throw new Taken()
      const told = await tx.callRing.findMany({ where: { alarmId: alarm.id, ...ofHearers(await callerIdOf(tx, call)) }, select: RING_ROW })
      audit({ recordType: 'HelpCall', recordId: call.id, companyId: call.station.companyId, siteId: call.siteId, after: { ringQuiet: quiet, rings: alarm.rounds, ...rangOf(told, { kind, ...alarm }, await pastOf(tx, call.siteId, kind, told, now)) } })
      return null
    })
  } catch (error) {
    if (!(error instanceof Taken)) throw error
    // Told by who was faster, unless a ring came after it or the try before broke on its way.
    if (!late && (settings.attempt ?? 1) === 1) return
  }
  const targets = await caller.withClient(async (db: Reader) => {
    const rang = await db.callRing.findMany({ where: { alarmId: alarm.id, ...ofHearers(await callerIdOf(db, call)), lastSentAt: { not: null }, outcome: { not: 'GONE' } }, select: LINE })
    const phones = new Set(rang.flatMap((ring) => ring.phoneAlarmId ?? []))
    // Who signed out meanwhile is left alone.
    const floor = await floorTargets(db, call.siteId, call.id, notAway(await ringingPhones(db, call.siteId, now, undefined, kind === 'HURT'), rang, await pastOf(db, call.siteId, kind, rang, now)).filter((phone) => phones.has(phone.phoneAlarmId)))
    return { floor, devices: new Set(rang.flatMap((ring) => ring.pushSubscriptionId ?? [])) }
  })
  const office = targets.devices.size === 0 ? [] : (await officeTargets(caller, { id: call.id, companyId: call.station.companyId }, now)).filter((target) => targets.devices.has(target.pushSubscriptionId!))
  // Who called said that it is the same person as another call: never "it is over". That call speaks, and this line goes away.
  if (quiet === 'REPLACED') return void (await sayInstead(caller, call, [...targets.floor, ...office], runtime))
  const by = saidBy(call, now)
  const others = [...targets.floor, ...office].filter((target) => target.personId !== by)
  await record(caller, call, await send(caller, call, quiet, others, null, runtime, settings), null, [], null, settings)
}

interface Sent {
  readonly target: RingTarget
  readonly outcome: PushOutcome
  readonly status: number
  /** When its answer was there. */
  readonly at: Date
}

/** Each call has a line of its own on a lock screen: two calls of one person may be about two people hurt. */
export const lineOf = (callId: string): string => `call:${callId}`

/** The phones that rang for a call that gave way: the call that stays says where to go, without a sound, and the old line goes away. */
export async function sayInstead(caller: CommandCaller, gone: RingCall, targets: readonly RingTarget[], runtime: PushRuntime): Promise<void> {
  const led = await caller.withClient((db) => db.helpCall.findUnique({ where: { id: gone.id }, select: { outcomeRecordType: true, outcomeRecordId: true } }))
  const stays = led?.outcomeRecordType === 'HelpCall' && led.outcomeRecordId ? await readCall(caller, led.outcomeRecordId) : null
  if (!stays || !isOpenCall(stays.status)) return
  const words = await caller.withClient((db) => lockWordsFor(db, stays, 'RING'))
  const tenantId = tenantOf(caller)
  await sideBySide(targets, (target) =>
    sendPush(caller, runtime, { tenantId, endpoint: target.endpoint, keysSecretId: target.keysSecretId }, {
      message: { v: 1, ...words(target.locale), url: target.url.replace(gone.id, stays.id), tag: lineOf(stays.id), notificationId: null, quiet: true as const, stay: true as const, instead: lineOf(gone.id) },
      urgency: 'high',
      ttlSeconds: ttlOf('HURT'),
      road: 'ALARM',
    }),
  )
}

/** The message to each of these phones, side by side, and what became of it (in their order). `ids`: the ring's lines; null: words without a ring (silence). */
async function send(caller: CommandCaller, call: RingCall, says: RingSays, targets: readonly RingTarget[], ids: ReadonlyMap<string, string> | null, runtime: PushRuntime, settings: RingSettings, nobodyThere = false): Promise<Sent[]> {
  const kind = ringKindOf(call.type.code)
  const words = await caller.withClient((db) => lockWordsFor(db, call, says, nobodyThere))
  const tenantId = tenantOf(caller)
  return sideBySide(targets, async (target) => {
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
    return { target, outcome: result.outcome, status: result.status, at: (settings.clock ?? serverClock).now() }
  })
}

/**
 * What became of a ring: on its lines and on the phones; a phone the push service does not know any more is turned off; the caller is told what
 * changed. `ids`: null: words without a ring. `before`: the lines before the round, and `was`: what they said; null: it did not ring yet.
 */
async function record(caller: CommandCaller, call: RingCall, sent: readonly Sent[], ids: ReadonlyMap<string, string> | null, before: readonly Line[], was: RangFacts | null, settings: RingSettings): Promise<void> {
  const now = (settings.clock ?? serverClock).now()
  await caller.withClient(async (db) => {
    for (const { target, outcome, at } of sent) {
      const ringId = ids?.get(targetKey(target))
      const taken = outcome === 'SENT'
      if (ringId) {
        const known = before.find((ring) => ring.id === ringId)
        await db.callRing.updateMany({ where: { id: ringId }, data: { outcome, ...(taken ? { lastSentAt: at } : {}), ...(known?.lastSentAt ? { rounds: { increment: 1 } } : {}), updatedAt: now } })
      }
      // A quiet line is not answered by the phone, so it is no proof of anything.
      if (target.phoneAlarmId && ids) await db.phoneAlarm.updateMany({ where: { id: target.phoneAlarmId, state: 'ON', endpoint: target.endpoint }, data: { ...(taken ? { lastSentAt: at } : { lastFailedAt: at }), updatedAt: now } })
    }
  })
  await turnOffLost(caller, call, sent, now)
  // An office device: when it was last used, and turned off when it is gone. A repeated ring says no more than the first one did.
  const office = new Map<string, Sent[]>()
  for (const one of sent) {
    if (!one.target.pushSubscriptionId) continue
    const first = !before.some((ring) => ring.id === ids?.get(targetKey(one.target)) && ring.lastSentAt !== null)
    if (one.outcome === 'GONE' || (one.outcome === 'SENT' && first)) office.set(one.target.personId, [...(office.get(one.target.personId) ?? []), one])
  }
  for (const [userId, own] of office) await recordPushed(caller, userId, own.map((one) => ({ deviceId: one.target.pushSubscriptionId!, outcome: one.outcome, status: one.status })))
  if (ids === null) return
  // Who called reads what really happened, on their screen: told when it changed.
  const is = await caller.withClient((db) => rangFor(db, call.siteId, call.id, (settings.clock ?? serverClock).now()))
  if (is === null || (was !== null && was.sent === is.sent && was.nobody === is.nobody && was.home === is.home)) return
  await tellCaller(caller, call.id, is)
}

/** A phone of the floor that its push service does not know any more is turned off, and its keys go. */
export async function turnOffLost(caller: CommandCaller, call: Pick<RingCall, 'id' | 'siteId' | 'station'>, sent: readonly { readonly target: RingTarget; readonly outcome: PushOutcome }[], now: Date): Promise<void> {
  const lost = sent.flatMap(({ target, outcome }) => (outcome === 'GONE' && target.phoneAlarmId ? [{ id: target.phoneAlarmId, endpoint: target.endpoint }] : []))
  if (lost.length === 0) return
  await command(caller, { name: 'floor.phoneAlarmLost', input: { phones: lost.map((phone) => phone.id) } }, async ({ tx, audit }) => {
    for (const phone of lost) await forgetPhoneAlarms(tx, { id: phone.id, endpoint: phone.endpoint }, 'LOST', now)
    audit({ recordType: 'HelpCall', recordId: call.id, companyId: call.station.companyId, siteId: call.siteId, after: { phonesLost: lost.length } })
    return null
  })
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
