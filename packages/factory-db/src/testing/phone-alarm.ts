import { createHash } from 'node:crypto'
import { seedUuid, type SeedContext } from '../seeding'

/**
 * The alarm on a phone that sleeps (…_phone_alarm_*; no CLI seed change: no seed rings a phone): the rows the generated isolation test
 * (isolation.pg.vitest.test.ts) needs of PhoneAlarm, CallAlarm and CallRing, in each tenant. Per tenant of seed/_core.ts, at its site A1: three
 * own phones of its workers, two of them with the alarm off (no push address, no keys), and one call for help whose alarm rang once on the first
 * of them. A generated copy goes to the third phone, which has no alarm yet, to another call, and to the second phone (PHONE_ALARM_FREE). Every word
 * is made up. Idempotent. Needs the core and andon seeds of the same namespace first.
 */

const AT = new Date('2026-12-01T08:00:00.000Z')

export async function seedPhoneAlarm(context: SeedContext): Promise<void> {
  const { db, namespace } = context
  const base = (key: string): string => seedUuid(namespace, key)
  // Last of their table: the generated test copies the first row, and these are no plain devices.
  const id = (key: string): string => `ffffffff${seedUuid(namespace, `phone-alarm:${key}`).slice(8)}`
  const siteId = base('site:A1')
  await db.withScope({ audience: 'office', tenantId: base('tenant'), actorId: base('actor') }, async (client) => {
    const workers = await client.worker.findMany({ where: { siteId, status: 'ACTIVE' }, orderBy: { id: 'asc' }, take: 3, select: { id: true } })
    const call = await client.helpCall.findFirst({ where: { siteId }, orderBy: { id: 'asc' }, select: { id: true } })
    if (workers.length === 0 || !call) throw new Error('phone-alarm fixture: needs a worker (seed/_core.ts) and a call for help (seed/andon.ts) of the same namespace')
    // A person may have more than one phone.
    const owners = [0, 1, 2].map((index) => workers[index % workers.length]!.id)
    await client.device.createMany({
      data: owners.map((worker, index) => ({
        id: id(`phone:${index}`),
        companyId: base('company:A'),
        siteId,
        mode: 'PHONE' as const,
        personalWorkerId: worker,
        name: `Seed own phone ${index + 1}`,
        kind: 'HANDHELD' as const,
        status: 'ACTIVE' as const,
        enrolledAt: AT,
        tokenHash: createHash('sha256').update(id(`token:${index}`)).digest('hex'),
      })),
      skipDuplicates: true,
    })
    await client.phoneAlarm.createMany({ data: owners.slice(0, 2).map((worker, index) => ({ id: id(`alarm:${index}`), siteId, deviceId: id(`phone:${index}`), workerId: worker, state: 'OFF' as const, reportedAt: AT })), skipDuplicates: true })
    await client.callAlarm.createMany({ data: [{ id: id('call'), siteId, callId: call.id, startedAt: AT, rounds: 1, lastRoundAt: AT }], skipDuplicates: true })
    await client.callRing.createMany({ data: [{ id: id('ring'), siteId, alarmId: id('call'), phoneAlarmId: id('alarm:0'), outcome: 'SENT', lastSentAt: AT }], skipDuplicates: true })
  })
}

/** What a second row of each table hangs on: a phone with no alarm yet, a call that never rang, a phone this alarm did not ring on. */
export const PHONE_ALARM_FREE: Readonly<Record<'PhoneAlarm' | 'CallAlarm' | 'CallRing', { readonly column: string; readonly sql: string }>> = Object.freeze({
  PhoneAlarm: { column: 'deviceId', sql: `SELECT d.id::text AS id FROM "Device" d WHERE d."siteId" = $1::uuid AND d.mode = 'PHONE' AND NOT EXISTS (SELECT 1 FROM "PhoneAlarm" p WHERE p."deviceId" = d.id) ORDER BY d.id LIMIT 1` },
  CallAlarm: { column: 'callId', sql: `SELECT c.id::text AS id FROM "HelpCall" c WHERE c."siteId" = $1::uuid AND NOT EXISTS (SELECT 1 FROM "CallAlarm" x WHERE x."callId" = c.id) ORDER BY c.id LIMIT 1` },
  CallRing: { column: 'phoneAlarmId', sql: `SELECT p.id::text AS id FROM "PhoneAlarm" p WHERE p."siteId" = $1::uuid AND NOT EXISTS (SELECT 1 FROM "CallRing" r WHERE r."phoneAlarmId" = p.id) ORDER BY p.id LIMIT 1` },
})
