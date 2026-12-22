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
 */

export interface RingingPhone {
  readonly phoneAlarmId: string
  readonly deviceId: string
  readonly workerId: string
}

export async function ringingPhones(db: Reader, siteId: string, now: Date, workerIds?: readonly string[]): Promise<RingingPhone[]> {
  if (workerIds && workerIds.length === 0) return []
  const alarms = await db.phoneAlarm.findMany({
    where: { siteId, state: 'ON', ...(workerIds ? { workerId: { in: [...workerIds] } } : {}), device: { status: 'ACTIVE', mode: 'PHONE' }, worker: { status: 'ACTIVE', siteId } },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { id: true, deviceId: true, workerId: true, device: { select: { personalWorkerId: true } } },
  })
  const own = alarms.filter((alarm) => alarm.device.personalWorkerId === alarm.workerId)
  if (own.length === 0) return []
  // A shift is twelve hours at most: an older sign-in is over whatever it says.
  const sessions = await db.floorSession.findMany({
    where: { siteId, deviceId: { in: own.map((alarm) => alarm.deviceId) }, endsAt: { gt: now } },
    orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
    select: { deviceId: true, workerId: true, endedAt: true, endReason: true },
  })
  return own.flatMap((alarm) => {
    const newest = sessions.find((session) => session.deviceId === alarm.deviceId)
    const atWork = newest !== undefined && newest.workerId === alarm.workerId && (newest.endedAt === null || newest.endReason === 'IDLE')
    return atWork ? [{ phoneAlarmId: alarm.id, deviceId: alarm.deviceId, workerId: alarm.workerId }] : []
  })
}
