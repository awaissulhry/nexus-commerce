import { newId } from '@nexus/factory-domain/core/ids'
import { CALLER_ANSWER_MS, callerCalm, callerMomentOf, callerRings, callerWordsOf, type CallerSays, type Left } from '@nexus/factory-domain/production/calls/caller-ring'
import { readerLocaleOf } from '@nexus/factory-domain/production/calls/place'
import { ttlOf, type Quiet } from '@nexus/factory-domain/production/calls/phone-ring'
import { command, type CommandCaller } from '../../../../core/command'
import { serverClock } from '../../../../core/time'
import { sendPush } from '../../../../platform/notifications/push/send'
import { processPush, type PushRuntime } from '../../../../platform/notifications/push/service'
import { shownWordOf } from '../../../../platform/notifications/push/shown'
import { siteNumberOf } from '../emergency'
import { placeLocalesOf, type Reader } from '../store'
import { alarmRow, lineOf, readCall, sayInstead, turnOffLost, type RingCall, type RingSettings } from './engine'
import { ringingPhones } from './phones'
import { floorTargets, type RingTarget } from './targets'
import { callerIdOf } from './whose'
import { lockWordsFor } from './words'

/**
 * The own phone of who called for a person hurt: it rings when nobody comes (WHEN and WHAT IT SAYS: factory-domain calls/caller-ring), and a touch opens the
 * page of the accident. Whose phones: as of every ring, theirs, with the alarm on, while they are at work (./phones.ts).
 *
 *   tendCaller(caller, callId)   what this moment asks of it: a ring, the word that somebody is there or that it is over, or nothing. Called when anything
 *                                happened to the call (./handler.ts) and by the clock (./again.ts), twice, late or in another order: each time the call is read
 *                                anew, and a try is claimed on its own line before it goes out. After the claim the call is read once more, so nothing rings for
 *                                somebody who has just arrived; and once more after it, for who arrived while it went out.
 *
 * Its line stands in the book of the call's rings, and in no count of them (./whose.ts).
 */
const OPENS = '/floor/incident'

export type CallerTended = 'rang' | 'calmed' | 'nothing'

const LINE = { id: true, phoneAlarmId: true, rounds: true, lastSentAt: true, updatedAt: true } as const
interface Line {
  readonly id: string
  readonly phoneAlarmId: string | null
  /** How often it rang. */
  readonly rounds: number
  readonly lastSentAt: Date | null
  readonly updatedAt: Date
}

/** The call as it is now, and who took it back. */
async function readHurt(caller: CommandCaller, callId: string): Promise<{ readonly call: RingCall; readonly left: readonly Left[] } | null> {
  const call = await readCall(caller, callId)
  if (!call?.perPerson) return null
  const left = await caller.withClient((db) => db.helpCallComer.findMany({ where: { callId, ended: 'WITHDREW' }, select: { personId: true, comingAt: true, hereAt: true, endedAt: true } }))
  return { call, left: left.map((one) => ({ ...one, endedAt: one.endedAt! })) }
}

export async function tendCaller(caller: CommandCaller, callId: string, settings: RingSettings = {}): Promise<CallerTended> {
  const runtime = settings.runtime ?? processPush()
  if (runtime.unavailable !== null) return 'nothing'
  const hurt = await readHurt(caller, callId)
  if (!hurt) return 'nothing'
  const { call, left } = hurt
  const now = (settings.clock ?? serverClock).now()
  const moment = callerMomentOf(call, call.comers, left)
  // Most of the time: nobody waits in vain, and nothing rang.
  const waits = moment !== null && moment.at.getTime() <= now.getTime()
  const { targets, lines } = await caller.withClient(async (db: Reader) => {
    const callerId = await callerIdOf(db, call)
    if (callerId === null) return { targets: [], lines: [] }
    const known: Line[] = await db.callRing.findMany({ where: { siteId: call.siteId, alarm: { callId }, phoneAlarm: { workerId: callerId } }, select: LINE })
    if (!waits && known.length === 0) return { targets: [], lines: [] }
    const phones = await floorTargets(db, call.siteId, callId, await ringingPhones(db, call.siteId, now, [callerId], true))
    return { targets: phones.map((target) => ({ ...target, url: OPENS })), lines: known }
  })
  const done = await Promise.all(
    targets.map(async (target): Promise<CallerTended> => {
      const line = lines.find((one) => one.phoneAlarmId === target.phoneAlarmId) ?? null
      const says = callerRings(call, call.comers, left, line && { lastSentAt: line.lastSentAt, triedAt: line.updatedAt }, now)
      if (says !== null) return ring(caller, call, target, line, runtime, settings, now)
      return (await calm(caller, call, target, line, runtime)) ? 'calmed' : 'nothing'
    }),
  )
  return done.includes('rang') ? 'rang' : done.includes('calmed') ? 'calmed' : 'nothing'
}

/** Until then a push service may take to answer a try of this moment. */
const answerBy = (now: Date): Date => new Date(now.getTime() + CALLER_ANSWER_MS)

/** This try is ours: written down before it goes out, as "not taken", and with the time its answer may take. Null: another one was faster. */
async function claim(caller: CommandCaller, call: RingCall, target: RingTarget, line: Line | null, now: Date): Promise<string | null> {
  const until = answerBy(now)
  return caller.withClient(async (db: Reader) => {
    if (line !== null) return (await db.callRing.updateMany({ where: { id: line.id, updatedAt: line.updatedAt, lastSentAt: line.lastSentAt }, data: { outcome: 'FAILED', updatedAt: until } })).count === 1 ? line.id : null
    const id = newId()
    const alarm = await alarmRow(db, call, now)
    const { count } = await db.callRing.createMany({
      data: [{ id, siteId: call.siteId, alarmId: alarm.id, phoneAlarmId: target.phoneAlarmId, pushSubscriptionId: null, rounds: 1, outcome: 'FAILED' as const, createdAt: now, updatedAt: until }],
      skipDuplicates: true,
    })
    return count === 1 ? id : null
  })
}

async function ring(caller: CommandCaller, call: RingCall, target: RingTarget, line: Line | null, runtime: PushRuntime, settings: RingSettings, now: Date): Promise<CallerTended> {
  const id = await claim(caller, call, target, line, now)
  if (id === null) return 'nothing'
  const clock = settings.clock ?? serverClock
  const goOut = async (): Promise<CallerTended> => {
    // Somebody may have arrived, or it was closed, since it was looked at.
    const before = await readHurt(caller, call.id)
    const moment = before && callerMomentOf(before.call, before.call.comers, before.left)
    if (!moment || moment.at.getTime() > clock.now().getTime()) {
      // Nothing went out, so nothing is awaited: with the claim's time left on it, the line would hold back the ring of the next moment.
      await caller.withClient((db) => db.callRing.updateMany({ where: { id, updatedAt: answerBy(now) }, data: { updatedAt: now } }))
      return 'nothing'
    }
    const words = await caller.withClient(async (db: Reader) =>
      callerWordsOf(moment.says, await siteNumberOf(db, call.siteId), readerLocaleOf(target.locale, (await placeLocalesOf(db, [call.station.companyId]))(call.station.companyId))),
    )
    const { outcome } = await sendPush(caller, runtime, targetOf(caller, target), {
      message: { v: 1, ...words, url: target.url, tag: lineOf(call.id), notificationId: null, again: true, stay: true, shown: shownWordOf(runtime.vapid!, { tenantId: tenantOf(caller), thing: 'RING', id }) },
      urgency: 'high',
      // One ring, not one of many: it waits for a phone that is without network for a moment.
      ttlSeconds: ttlOf('ONCE'),
      road: 'ALARM',
    })
    const at = clock.now()
    const taken = outcome === 'SENT'
    // On its own and first: whatever else cannot be written, it never rings twice for one moment.
    const { rounds } = await caller.withClient((db) =>
      db.callRing.update({ where: { id }, data: { outcome, ...(taken ? { lastSentAt: at } : {}), ...(taken && line !== null && line.lastSentAt !== null ? { rounds: { increment: 1 } } : {}), updatedAt: at }, select: { rounds: true } }),
    )
    await caller.withClient((db) =>
      db.phoneAlarm.updateMany({ where: { id: target.phoneAlarmId!, state: 'ON', endpoint: target.endpoint }, data: { ...(taken ? { lastSentAt: at } : { lastFailedAt: at }), updatedAt: at } }),
    )
    await turnOffLost(caller, call, [{ target, outcome }], at)
    if (!taken) return 'nothing'
    await said(caller, call, { callerPhone: moment.says })
    // Who arrived while it went out had no ring to answer: that word goes after it.
    const after = await readCall(caller, call.id)
    if (after) await calm(caller, after, target, { id, phoneAlarmId: target.phoneAlarmId, rounds, lastSentAt: at, updatedAt: at }, runtime)
    return 'rang'
  }
  if (!settings.later) return goOut()
  settings.later(goOut())
  return 'rang'
}

/** The line on their phone says what is true now, without a sound: each thing once after each ring. True: it was said. */
async function calm(caller: CommandCaller, call: RingCall, target: RingTarget, line: Line | null, runtime: PushRuntime): Promise<boolean> {
  const quiet = callerCalm({ ...call, replaced: call.lapsedAt !== null }, call.comers, line)
  if (quiet === null || line === null) return false
  const first = await said(caller, call, { callerPhoneQuiet: quiet }, `caller-calm:${line.id}:${line.rounds}:${quiet}`)
  if (!first) return false
  // It gave way to another call about the same person: that one speaks, and this line goes away.
  if (quiet === 'REPLACED') {
    await sayInstead(caller, call, [target], runtime)
    return true
  }
  const words = await caller.withClient((db: Reader) => lockWordsFor(db, call, quiet))
  await sendPush(caller, runtime, targetOf(caller, target), { message: { v: 1, ...words(target.locale), url: target.url, tag: lineOf(call.id), notificationId: null, quiet: true }, urgency: 'high', ttlSeconds: ttlOf('ONCE'), road: 'ALARM' })
  return true
}

const tenantOf = (caller: CommandCaller): string => (caller.factoryContext as { readonly tenantId: string }).tenantId
const targetOf = (caller: CommandCaller, target: RingTarget) => ({ tenantId: tenantOf(caller), endpoint: target.endpoint, keysSecretId: target.keysSecretId })

/** In the call's history. `key`: said once, however often it is asked; false: it was said before. */
async function said(caller: CommandCaller, call: RingCall, after: { readonly callerPhone: CallerSays } | { readonly callerPhoneQuiet: Quiet }, key?: string): Promise<boolean> {
  const { replayed } = await command(caller, { name: 'production.ringCaller', input: { callId: call.id, ...after }, ...(key ? { idempotencyKey: key } : {}) }, async ({ audit }) => {
    audit({ recordType: 'HelpCall', recordId: call.id, companyId: call.station.companyId, siteId: call.siteId, after })
    return null
  })
  return !replayed
}
