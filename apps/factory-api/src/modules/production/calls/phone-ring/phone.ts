import { ConflictError, DomainError, ValidationError } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { endpointProblem, keysProblem, type PushOutcome } from '@nexus/factory-domain/notifications/preferences/push'
import { isPerPersonCode, readerLocaleOf } from '@nexus/factory-domain/production/calls/place'
import { callerTestWordsOf } from '@nexus/factory-domain/production/calls/caller-ring'
import { testWordsOf, type PhoneTells } from '@nexus/factory-domain/production/calls/phone-ring'
import { command, type CommandCaller } from '../../../../core/command'
import type { FloorContext } from '../../../../core/context'
import { serverClock } from '../../../../core/time'
import { forgetPhoneAlarms } from '../../../../platform/auth/floor/alarm'
import { PUSH_PURPOSE, sendPush } from '../../../../platform/notifications/push/send'
import { keyPrintOf } from '../../../../platform/notifications/push/key-print'
import { processPush } from '../../../../platform/notifications/push/service'
import { shownWordOf } from '../../../../platform/notifications/push/shown'
import type { DeviceKeys } from '../../../../platform/notifications/push/web-push'
import { processSecrets } from '../../../../platform/secrets/service'
import { storeSecret } from '../../../../platform/secrets/store'
import { systemView } from '../../scans/access'
import { scanSubjectFor } from '../../settings/subject'
import { floorOf } from '../access'
import { calledPeople } from '../heard'
import { openedPlaceOf } from './opened'
import { onTheWayOf, placeLocalesOf, statusOf, type Reader } from '../store'

/**
 * "Ring this phone when somebody needs help": the alarm of a person's OWN enrolled phone (Device.mode PHONE), turned on by them, once; from
 * then on it rings in each of their shifts by itself (./phones.ts). A shared tablet has none: it stands in the light, with its page open.
 *
 *   GET  /production/calls/phone          can it ring here, is it their own phone, are they ever called, and how the alarm stands
 *   POST /production/calls/phone/on       the browser's push address and keys (the keys sealed first), and a test ring at once. The same
 *                                         address again changes nothing: the page sends it at each sign-in, since a browser may change it
 *   POST /production/calls/phone/state    its person turns it off, or the phone tells why it cannot ring (blocked in its settings, not on the
 *                                         home screen, …)
 *   POST /production/calls/phone/test     a test ring now
 *   GET  /production/calls/phone/opened/:callId   the call a touched notice was about, when it is not theirs to answer any more
 *
 * The floor's own role reads and writes no push address: everything runs in the tenant's system view, for this device only.
 */

const ALARM = { id: true, workerId: true, state: true, endpoint: true, keysSecretId: true, turnedOnAt: true, lastSentAt: true, lastShownAt: true, keyPrint: true, declinedAt: true } as const

/** The device of the session as the phone of one person; null: a shared tablet, or somebody else's phone. */
const ownPhone = async (db: Reader, context: FloorContext) => {
  return db.device.findFirst({ where: { id: context.deviceId, siteId: context.siteId, status: 'ACTIVE', mode: 'PHONE', personalWorkerId: context.actorId }, select: { id: true, companyId: true, siteId: true } })
}

const alarmOf = async (db: Reader, context: FloorContext) => {
  const alarm = await db.phoneAlarm.findFirst({ where: { siteId: context.siteId, deviceId: context.deviceId }, select: ALARM })
  return alarm && alarm.workerId === context.actorId ? alarm : null
}

export async function phoneState(caller: CommandCaller) {
  const context = floorOf(caller)
  const runtime = processPush()
  return systemView(caller).withClient(async (db: Reader) => {
    const own = (await ownPhone(db, context)) !== null
    const alarm = own ? await alarmOf(db, context) : null
    return {
      /** Alarms on sleeping phones are switched on for this factory (the server has its keys). */
      ready: runtime.unavailable === null,
      publicKey: runtime.vapid?.publicKey ?? null,
      own,
      /** Calls for help can be theirs: their role answers them, or they are a first aider today. */
      called: own && (await calledPeople(db, context.siteId, serverClock.now())).includes(context.actorId),
      /** Its person said no, once: the step never comes by itself again. */
      declined: alarm?.declinedAt != null,
      /** The server has another push key since this phone turned its alarm on: its browser must make a new address, whatever it says itself. */
      renew: alarm?.state === 'ON' && runtime.vapid !== null && alarm.keyPrint !== keyPrintOf(runtime.vapid.publicKey),
      alarm: alarm ? { state: alarm.state, turnedOnAt: alarm.turnedOnAt ? toUtcIso(alarm.turnedOnAt) : null, lastSentAt: alarm.lastSentAt ? toUtcIso(alarm.lastSentAt) : null, lastShownAt: alarm.lastShownAt ? toUtcIso(alarm.lastShownAt) : null } : null,
    }
  })
}

const NOT_OWN = 'Only your own phone can ring for you. A shared tablet shows the calls on its screen.'
const NOT_READY = 'Alarms on sleeping phones are not switched on yet.'

function needPush() {
  const runtime = processPush()
  if (runtime.unavailable !== null || !runtime.vapid) throw new DomainError('conflict', NOT_READY, [{ path: 'push/UNAVAILABLE', message: NOT_READY }])
  return { runtime, vapid: runtime.vapid }
}

export async function turnPhoneOn(caller: CommandCaller, body: { readonly endpoint: string; readonly keys: DeviceKeys; readonly test: boolean }) {
  const context = floorOf(caller)
  const { vapid } = needPush()
  const problem = endpointProblem(body.endpoint) ?? keysProblem(body.keys)
  if (problem) throw new ValidationError(problem, [{ path: 'body/endpoint', message: problem }])
  const system = systemView(caller)
  const known = await system.withClient(async (db: Reader) => ((await ownPhone(db, context)) ? { alarm: await alarmOf(db, context) } : null))
  if (!known) throw new ConflictError(NOT_OWN)
  if (known.alarm?.state === 'ON' && known.alarm.endpoint === body.endpoint) {
    const now = serverClock.now()
    await system.withClient((db) => db.phoneAlarm.updateMany({ where: { id: known.alarm!.id }, data: { reportedAt: now, updatedAt: now } }))
  } else {
    await command(system, { name: 'floor.phoneAlarmOn', input: { deviceId: context.deviceId } }, async (tools) => {
      const { tx, now } = tools
      await tx.$queryRaw`SELECT "id" FROM "Device" WHERE "id" = ${context.deviceId}::uuid FOR UPDATE`
      const device = await ownPhone(tx, context)
      if (!device) throw new ConflictError(NOT_OWN)
      // This browser was another phone before (enrolled again): that one does not ring any more.
      await forgetPhoneAlarms(tx, { endpoint: body.endpoint }, 'OFF', now)
      const row = await tx.phoneAlarm.findFirst({ where: { siteId: device.siteId, deviceId: device.id }, select: ALARM })
      if (row) await forgetPhoneAlarms(tx, { id: row.id }, 'OFF', now)
      const sealed = await storeSecret(tools, processSecrets(), { purpose: PUSH_PURPOSE, plaintext: JSON.stringify({ p256dh: body.keys.p256dh, auth: body.keys.auth }) })
      // A new address was never proved to ring.
      const on = { workerId: context.actorId, state: 'ON' as const, endpoint: body.endpoint, keysSecretId: sealed.id, turnedOnAt: now, keyPrint: keyPrintOf(vapid.publicKey), declinedAt: null, lastSentAt: null, lastFailedAt: null, lastShownAt: null, reportedAt: now, updatedAt: now }
      const id = row?.id ?? newId()
      if (row) await tx.phoneAlarm.update({ where: { id }, data: { ...on, version: { increment: 1 } }, select: { id: true } })
      else await tx.phoneAlarm.create({ data: { id, siteId: device.siteId, deviceId: device.id, ...on, createdAt: now }, select: { id: true } })
      tools.audit({ recordType: 'Device', recordId: device.id, companyId: device.companyId, siteId: device.siteId, after: { alarm: 'ON', service: new URL(body.endpoint).hostname } })
      return null
    })
  }
  const test = body.test ? await ringTest(caller) : null
  return { ...(await phoneState(caller)), test }
}

/**
 * The phone tells why it cannot ring, or its person turned the alarm off (OFF). The same again changes nothing. `no`: its person said so, by turning
 * it off or with "do not ask again"; on a person's own phone the yes is free, so nothing asks them again until they turn it on themselves.
 */
export async function tellPhoneState(caller: CommandCaller, to: PhoneTells, no = false) {
  const context = floorOf(caller)
  const system = systemView(caller)
  const known = await system.withClient(async (db: Reader) => ((await ownPhone(db, context)) ? { row: await db.phoneAlarm.findFirst({ where: { siteId: context.siteId, deviceId: context.deviceId }, select: ALARM }) } : null))
  if (!known) throw new ConflictError(NOT_OWN)
  if (known.row?.state === to && known.row.workerId === context.actorId && (!no || known.row.declinedAt !== null)) return phoneState(caller)
  await command(system, { name: to === 'OFF' ? 'floor.phoneAlarmOff' : 'floor.phoneAlarmState', input: { deviceId: context.deviceId, to, no } }, async ({ tx, now, audit }) => {
    await tx.$queryRaw`SELECT "id" FROM "Device" WHERE "id" = ${context.deviceId}::uuid FOR UPDATE`
    const device = await ownPhone(tx, context)
    if (!device) throw new ConflictError(NOT_OWN)
    const row = await tx.phoneAlarm.findFirst({ where: { siteId: device.siteId, deviceId: device.id }, select: ALARM })
    // Another person's "no" is not this one's.
    const declinedAt = no ? now : row?.workerId === context.actorId ? row.declinedAt : null
    if (row) {
      await forgetPhoneAlarms(tx, { id: row.id }, to, now)
      await tx.phoneAlarm.update({ where: { id: row.id }, data: { workerId: context.actorId, state: to, declinedAt, reportedAt: now, updatedAt: now }, select: { id: true } })
    } else {
      await tx.phoneAlarm.create({ data: { id: newId(), siteId: device.siteId, deviceId: device.id, workerId: context.actorId, state: to, declinedAt, reportedAt: now, createdAt: now, updatedAt: now }, select: { id: true } })
    }
    audit({ recordType: 'Device', recordId: device.id, companyId: device.companyId, siteId: device.siteId, before: { alarm: row?.state ?? null }, after: { alarm: to, ...(no ? { declined: true } : {}) } })
    return null
  })
  return phoneState(caller)
}

export interface PhoneTest {
  readonly outcome: PushOutcome
  /** When it was sent: the phone rang when it says so after this moment (`alarm.lastShownAt`). */
  readonly sentAt: string
}

/** A test ring to this phone, now. */
async function ringTest(caller: CommandCaller): Promise<PhoneTest> {
  const context = floorOf(caller)
  const { runtime, vapid } = needPush()
  const system = systemView(caller)
  const facts = await system.withClient(async (db: Reader) => {
    const alarm = (await ownPhone(db, context)) ? await alarmOf(db, context) : null
    const worker = await db.worker.findUnique({ where: { id: context.actorId }, select: { locale: true } })
    const site = await db.site.findUnique({ where: { id: context.siteId }, select: { companyId: true, floorLocales: true } })
    const company = site ? (await placeLocalesOf(db, [site.companyId]))(site.companyId) : ('en' as const)
    const called = (await calledPeople(db, context.siteId, serverClock.now())).includes(context.actorId)
    return { alarm, wordsOf: called ? testWordsOf : callerTestWordsOf, locale: readerLocaleOf(worker?.locale === 'ur' && !site?.floorLocales.includes('ur') ? null : worker?.locale, company) }
  })
  const { alarm } = facts
  if (!alarm || alarm.state !== 'ON' || !alarm.endpoint || !alarm.keysSecretId) throw new ConflictError('Turn the alarm on first.', 'Prima accendi l’allarme.')
  const sentAt = serverClock.now()
  const { outcome } = await sendPush(system, runtime, { tenantId: context.tenantId, endpoint: alarm.endpoint, keysSecretId: alarm.keysSecretId }, {
    message: { v: 1, ...facts.wordsOf(facts.locale), url: '/floor', tag: 'alarm-test', notificationId: null, again: true, shown: shownWordOf(vapid, { tenantId: context.tenantId, thing: 'PHONE', id: alarm.id }) },
    urgency: 'high',
    ttlSeconds: 60,
    road: 'ALARM',
  })
  const now = serverClock.now()
  if (outcome === 'GONE') {
    await command(system, { name: 'floor.phoneAlarmLost', input: { phones: [alarm.id] } }, async ({ tx, audit }) => {
      await forgetPhoneAlarms(tx, { id: alarm.id, endpoint: alarm.endpoint }, 'LOST', now)
      audit({ recordType: 'Device', recordId: context.deviceId, siteId: context.siteId, after: { alarm: 'LOST' } })
      return null
    })
  } else {
    await system.withClient((db) => db.phoneAlarm.updateMany({ where: { id: alarm.id, state: 'ON' }, data: { ...(outcome === 'SENT' ? { lastSentAt: now } : { lastFailedAt: now }), updatedAt: now } }))
  }
  return { outcome, sentAt: toUtcIso(sentAt) }
}

export async function testPhone(caller: CommandCaller) {
  const test = await ringTest(caller)
  return { ...(await phoneState(caller)), test }
}

/**
 * The call a touched notice was about, for the phone it rang on: that somebody comes (by name only where the site names workers), or that it
 * is over. Null: it did not ring here. While it waits, the call itself is the first thing on the page (../heard.ts callsForMe).
 */
export async function openedCall(caller: CommandCaller, callId: string) {
  const context = floorOf(caller)
  return systemView(caller).withClient(async (db: Reader) => {
    const ring = await db.callRing.findFirst({ where: { siteId: context.siteId, alarm: { callId }, phoneAlarm: { deviceId: context.deviceId, workerId: context.actorId } }, select: { id: true } })
    const call = ring ? await db.helpCall.findUnique({ where: { id: callId }, select: { status: true, perPerson: true, seenAt: true, lapsedAt: true, onTheWayAt: true, onTheWayById: true, comers: { where: { endedAt: null }, orderBy: { comingAt: 'asc' }, select: { personId: true, comingAt: true, hereAt: true } }, standsElsewhere: true, place: true, callerPlace: true, type: { select: { code: true } }, station: { select: { companyId: true, code: true, name: true } } } }) : null
    if (!call) return { call: null }
    const status = statusOf(call)
    const by = status === 'ON_THE_WAY' ? onTheWayOf(call).by : null
    const comes = by !== null && (await scanSubjectFor(db, context.siteId)) === 'WORKER' ? await db.worker.findFirst({ where: { id: by, siteId: context.siteId }, select: { displayName: true } }) : null
    return {
      call: {
        id: callId,
        status,
        /** It gave way to a newer call of the same person: that one is on the screen. */
        replaced: call.lapsedAt !== null,
        hurt: isPerPersonCode(call.type.code),
        place: await openedPlaceOf(db, call, context.actorId),
        /** Who comes, where the site names workers. */
        comes: comes?.displayName ?? null,
        mine: by === context.actorId,
      },
    }
  })
}
