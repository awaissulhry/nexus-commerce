import { AFTER_SHIFT_MS } from '@nexus/factory-domain/production/calls/phone-ring'
import type { Reader } from '../store'

/**
 * The phones of the floor that ring now. Nothing keeps "is at work": it is asked here, each time, from what is true at this moment.
 *
 *   the alarm is on        the person turned it on, on this phone (PhoneAlarm ON)
 *   the phone is theirs    an enrolled phone of one person (mode PHONE), not taken away, still that person's
 *   the person is at work  their newest sign-in on it is of this shift and they did not sign out: a phone in a pocket makes no request, so
 *                          the site's idle minutes may have signed them out while they work, and that alone never ends their alarm
 *   the person is here     they did not leave
 *
 * So the alarm ends with the shift, with a sign-out, with the phone and with the person, and nobody has to remember to end it.
 *
 * A PERSON HURT (`hurt`): the end of the shift is a time somebody typed, and people often stay longer. For this call alone a phone rings for two
 * hours more, unless its person signed out by hand. That it rings never says that they are there (factory-domain calls/hearers), and
 * who called reads of them apart (`phonesPastShift`).
 */

export interface RingingPhone {
  readonly phoneAlarmId: string
  readonly deviceId: string
  readonly workerId: string
}

/** Ends that nobody pressed. Every other one is a person's: a sign-out, a switch, a phone taken away. */
const BY_ITSELF: ReadonlySet<string> = new Set(['IDLE'])
const BY_ITSELF_HURT: ReadonlySet<string> = new Set(['IDLE', 'SHIFT_END'])

export async function ringingPhones(db: Reader, siteId: string, now: Date, workerIds?: readonly string[], hurt = false): Promise<RingingPhone[]> {
  if (workerIds && workerIds.length === 0) return []
  const alarms = await db.phoneAlarm.findMany({
    where: { siteId, state: 'ON', ...(workerIds ? { workerId: { in: [...workerIds] } } : {}), device: { status: 'ACTIVE', mode: 'PHONE' }, worker: { status: 'ACTIVE', siteId } },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { id: true, deviceId: true, workerId: true, device: { select: { personalWorkerId: true } } },
  })
  const own = alarms.filter((alarm) => alarm.device.personalWorkerId === alarm.workerId)
  if (own.length === 0) return []
  // A shift is twelve hours at most: an older sign-in is over whatever it says.
  const over = hurt ? new Date(now.getTime() - AFTER_SHIFT_MS) : now
  const sessions = await db.floorSession.findMany({
    where: { siteId, deviceId: { in: own.map((alarm) => alarm.deviceId) }, endsAt: { gt: over } },
    orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
    select: { deviceId: true, workerId: true, endedAt: true, endReason: true },
  })
  return own.flatMap((alarm) => {
    const newest = sessions.find((session) => session.deviceId === alarm.deviceId)
    const rings = newest !== undefined && newest.workerId === alarm.workerId && (newest.endedAt === null || (newest.endReason !== null && (hurt ? BY_ITSELF_HURT : BY_ITSELF).has(newest.endReason)))
    return rings ? [{ phoneAlarmId: alarm.id, deviceId: alarm.deviceId, workerId: alarm.workerId }] : []
  })
}

/**
 * Of these phones, the ones whose person's shift is over: the end of their newest sign-in has passed, however long ago. They rang for a person hurt,
 * and their person may be at home.
 */
export async function phonesPastShift(db: Reader, siteId: string, phoneAlarmIds: readonly (string | null)[], now: Date): Promise<ReadonlySet<string>> {
  const ids = [...new Set(phoneAlarmIds.flatMap((id) => id ?? []))]
  if (ids.length === 0) return new Set()
  const alarms = await db.phoneAlarm.findMany({ where: { siteId, id: { in: ids } }, select: { id: true, deviceId: true } })
  const sessions = await db.floorSession.findMany({
    where: { siteId, deviceId: { in: alarms.map((alarm) => alarm.deviceId) }, startedAt: { gte: new Date(now.getTime() - A_DAY_MS) } },
    orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
    select: { deviceId: true, endsAt: true },
  })
  const runs = (deviceId: string) => (sessions.find((session) => session.deviceId === deviceId)?.endsAt.getTime() ?? 0) > now.getTime()
  return new Set(alarms.filter((alarm) => !runs(alarm.deviceId)).map((alarm) => alarm.id))
}

const A_DAY_MS = 24 * 60 * 60_000
