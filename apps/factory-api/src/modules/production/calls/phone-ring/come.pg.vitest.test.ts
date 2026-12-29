import { randomBytes } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedAndon } from '../../../../../../../packages/factory-db/seed/andon'
import { seed as seedCore } from '../../../../../../../packages/factory-db/seed/_core'
import { seed as seedNumbering } from '../../../../../../../packages/factory-db/seed/numbering'
import { seed as seedReasons } from '../../../../../../../packages/factory-db/seed/reasons'
import { seedUuid } from '../../../../../../../packages/factory-db/src/seeding'
import { callerFor } from '../../../../core/command'
import { DEVICE_COOKIE } from '../../../../platform/auth/floor/cookies'
import { floorHash, mintSiteToken } from '../../../../platform/auth/floor/tokens'
import { applySystemRoleChanges, systemRoleChanges } from '../../../../platform/auth/roles/system-roles'
import { Browser, startHarness, type Harness } from '../../../../platform/auth/sessions/testing/harness'
import { systemContext } from '../../../../platform/outbox/system'
import { forgetRings } from './forget'

/**
 * A touched notice while its person is signed out by the site's idle minutes, through the app's real routes and with the phone's real token: the
 * place and one button, before the PIN; and nothing else. And how long it is kept which phone showed which call. Every name is made up.
 */
let h: Harness
const ns = 'come-alone'
const idOf = (key: string) => seedUuid(ns, key)
const T = idOf('tenant')
const site = idOf('site:A1')
const leader = idOf('worker:A1:lead')
const other = idOf('worker:A1:operator')
const phones = { own: newId(), others: newId() }
const alarms = { own: newId(), others: newId() }
const run = randomBytes(4).toString('hex')
let count = 0
type Json = Record<string, any>
const admin = async <Row = Json>(sql: string, values: unknown[] = []): Promise<Row[]> => (await h.db.admin.query(sql, values)).rows as Row[]
async function replica(sql: string, values: unknown[]): Promise<void> {
  await admin('BEGIN')
  await admin("SET LOCAL session_replication_role = 'replica'")
  await admin(sql, values)
  await admin('COMMIT')
}
const tokens: Record<string, string> = {}
const browserOf = async (name: keyof typeof phones): Promise<Browser> => {
  const browser = new Browser(h.app)
  browser.cookies.set(DEVICE_COOKIE, tokens[name]!)
  await browser.get('/auth/csrf')
  return browser
}
const session = (deviceId: string, workerId: string, reason: string | null, endsInMinutes = 240) =>
  admin(`INSERT INTO "FloorSession" (id, "tenantId", "siteId", "deviceId", "workerId", "tokenHash", "startedAt", "lastSeenAt", "idleExpiresAt", "endsAt", "endedAt", "endReason") VALUES ($1, $2, $3, $4, $5, $6, now() - interval '2 hours', now() - interval '1 hour', now() - interval '50 minutes', now() + make_interval(mins => $7), CASE WHEN $8::text IS NULL THEN NULL ELSE now() - interval '50 minutes' END, $8::"FloorSessionEndReason")`, [newId(), T, site, deviceId, workerId, randomBytes(32).toString('hex'), endsInMinutes, reason])

/** A call that rang on this phone. */
/** `from`: the phone of who called; it names nobody, so its owner did. */
async function rang(alarm: string, hurt = true, from = phones.others): Promise<string> {
  const id = newId()
  const code = hurt ? 'SAFETY' : 'MATERIAL'
  const [type] = await admin<{ id: string }>('SELECT id FROM "HelpCallType" WHERE "siteId" = $1 AND code = $2', [site, code])
  await replica(`INSERT INTO "HelpCall" (id, "tenantId", "siteId", "typeId", "stationId", "deviceId", "clientEventId", status, "sentAt", "perPerson", "standsElsewhere", place, "createdAt", "updatedAt") VALUES ($1, $2, $3, $4, $5, $6, $7, 'SENT', now(), $8, true, 'Seed hall', now(), now())`, [id, T, site, type!.id, idOf('site:A1:station:SEW-01'), from, `come-${run}-${++count}`, hurt])
  const ring = newId()
  await replica(`INSERT INTO "CallAlarm" (id, "tenantId", "siteId", "callId", "startedAt", rounds, "lastRoundAt") VALUES ($1, $2, $3, $4, now(), 1, now())`, [ring, T, site, id])
  await replica(`INSERT INTO "CallRing" (id, "tenantId", "siteId", "alarmId", "phoneAlarmId", outcome, "lastSentAt") VALUES ($1, $2, $3, $4, $5, 'SENT', now())`, [newId(), T, site, ring, alarm])
  return id
}
const url = (id: string) => `/production/calls/phone/alone/${id}`

beforeAll(async () => {
  h = await startHarness('come_alone')
  await seedCore({ db: h.database, namespace: ns })
  await seedReasons({ db: h.database, namespace: ns })
  await seedAndon({ db: h.database, namespace: ns })
  await seedNumbering({ db: h.database, namespace: ns })
  await h.database.withScope({ audience: 'office', tenantId: T, actorId: newId() }, async (client) => applySystemRoleChanges(client, await systemRoleChanges(client), { now: h.clock.now(), actorId: newId() }))
  await replica(`INSERT INTO "WorkerRole" (id, "tenantId", "siteId", "workerId", "roleId", "grantedById") SELECT $1, $2, $3, $4, r.id, $5 FROM "Role" r WHERE r."tenantId" = $2 AND r.key = 'team_leader' AND NOT EXISTS (SELECT 1 FROM "WorkerRole" w WHERE w."workerId" = $4 AND w."roleId" = r.id AND w."endedAt" IS NULL) LIMIT 1`, [newId(), T, site, leader, newId()])
  for (const kind of ['SAFETY', 'MATERIAL']) await admin(`INSERT INTO "HelpCallType" (id, "tenantId", "companyId", "siteId", code, kind, "sortOrder", "createdAt", "updatedAt") SELECT $1, $2, $3, $4, $5::text, $6::"HelpCallKind", 900, now(), now() WHERE NOT EXISTS (SELECT 1 FROM "HelpCallType" WHERE "siteId" = $4 AND code = $5::text)`, [newId(), T, idOf('company:A'), site, kind, kind === 'SAFETY' ? 'OTHER' : 'MATERIAL'])
  for (const [name, worker] of [['own', leader], ['others', other]] as const) {
    const token = mintSiteToken(T, site, phones[name])
    tokens[name] = token.value
    await admin(`INSERT INTO "Device" (id, "tenantId", "companyId", "siteId", mode, "personalWorkerId", name, kind, status, "enrolledAt", "tokenHash") VALUES ($1, $2, $3, $4, 'PHONE', $5, $6, 'HANDHELD', 'ACTIVE', now(), $7)`, [phones[name], T, idOf('company:A'), site, worker, `Seed ${name} phone`, floorHash(token.value)])
    // On, with a made-up address: this file sends nothing.
    await replica(`INSERT INTO "PhoneAlarm" (id, "tenantId", "siteId", "deviceId", "workerId", state, endpoint, "keysSecretId", "turnedOnAt", "reportedAt") VALUES ($1, $2, $3, $4, $5, 'ON', $6, $7, now(), now())`, [alarms[name], T, site, phones[name], worker, `https://fcm.googleapis.com/fcm/send/made-up-${name}`, newId()])
  }
}, 600_000)
afterAll(async () => {
  await h?.close()
})
beforeEach(async () => {
  await replica(`DELETE FROM "FloorSession" WHERE "deviceId" = ANY($1::uuid[])`, [Object.values(phones)])
})

describe('a touched notice on a phone whose person the idle minutes signed out', () => {
  it('says what and where, with no name; "I am coming" and "I am here" count as theirs, before the PIN', async () => {
    await session(phones.own, leader, 'IDLE')
    const id = await rang(alarms.own)
    const phone = await browserOf('own')
    const read = await phone.get(url(id))
    expect(read.body).toEqual({ call: { id, status: 'SENT', hurt: true, replaced: false, place: { told: 'NEAR', name: 'Seed hall', maybe: null }, minutes: 0, mine: false, past: false, away: false, here: false, comers: [] } })
    const came = await phone.post(url(id), { move: 'ON_THE_WAY' })
    expect(came.status, JSON.stringify(came.body)).toBe(200)
    expect(came.body.call).toMatchObject({ status: 'ON_THE_WAY', mine: true, here: false, comers: [] })
    expect((await phone.post(url(id), { move: 'HERE' })).body.call).toMatchObject({ mine: true, here: true })
    expect(await admin(`SELECT "personId", "hereAt" IS NOT NULL AS here FROM "HelpCallComer" WHERE "callId" = $1 AND "endedAt" IS NULL`, [id])).toEqual([{ personId: leader, here: true }])
    expect(JSON.stringify([read.body, came.body])).not.toMatch(/Worker|Lead|Operator/)
  })

  it('"I cannot come" takes it back, before the PIN too: nobody comes any more, and everybody is called anew', async () => {
    await session(phones.own, leader, 'IDLE')
    const id = await rang(alarms.own)
    const phone = await browserOf('own')
    // Nothing to take back yet.
    expect((await phone.post(url(id), { move: 'NOT_COMING' })).body.call).toMatchObject({ mine: false, status: 'SENT', comers: [] })
    await phone.post(url(id), { move: 'ON_THE_WAY' })
    expect((await phone.post(url(id), { move: 'NOT_COMING' })).body.call).toMatchObject({ mine: false, here: false })
    expect(await admin(`SELECT ended::text AS ended FROM "HelpCallComer" WHERE "callId" = $1`, [id])).toEqual([{ ended: 'WITHDREW' }])
    expect(await admin(`SELECT payload->>'cause' AS cause FROM "OutboxEvent" WHERE type = 'help_call.rung' AND subject = $1`, [id])).toEqual([{ cause: 'WITHDREW' }])
  })

  it('all phones of a factory share one address: what one of them asks never stops "I am coming" of another', async () => {
    await session(phones.own, leader, 'IDLE')
    const id = await rang(alarms.own)
    const app = await h.app2({ floorSignIn: { max: 3, timeWindowMs: 60_000 } })
    const [phone, else_] = (['own', 'others'] as const).map((name) => {
      const browser = new Browser(app)
      browser.cookies.set(DEVICE_COOKIE, tokens[name]!)
      return browser
    })
    const seen: number[] = []
    for (let asked = 0; asked < 7; asked += 1) seen.push((await else_!.get(url(id))).status)
    expect(seen).toEqual([200, 200, 200, 200, 200, 200, 429])
    expect((await phone!.get(url(id))).body.call).toMatchObject({ id })
  })

  it('only while they are at work on their own phone, and only a call that rang on it', async () => {
    const id = await rang(alarms.own)
    const phone = await browserOf('own')
    // No sign-in of this shift; signed out by themself; the shift is over for longer than two hours.
    expect((await phone.get(url(id))).body).toEqual({ call: null })
    await session(phones.own, leader, 'SIGNED_OUT')
    expect((await phone.get(url(id))).body).toEqual({ call: null })
    expect((await phone.post(url(id), { move: 'ON_THE_WAY' })).status).toBe(409)
    await replica(`DELETE FROM "FloorSession" WHERE "deviceId" = $1`, [phones.own])
    await session(phones.own, leader, 'IDLE', -121)
    expect((await phone.get(url(id))).body).toEqual({ call: null })
    // Another phone, on which it did not ring.
    await session(phones.others, other, 'IDLE')
    const else_ = await browserOf('others')
    expect((await else_.get(url(id))).body).toEqual({ call: null })
    expect((await else_.post(url(id), { move: 'HERE' })).status).toBe(409)
    expect(await admin(`SELECT id FROM "HelpCallComer" WHERE "callId" = $1`, [id])).toEqual([])
  })

  it('the shift ended a short while ago and somebody is hurt: the same page, and "I am coming" without the PIN; any other call is not read any more', async () => {
    const id = await rang(alarms.own)
    const material = await rang(alarms.own, false)
    const phone = await browserOf('own')
    for (const reason of [null, 'IDLE', 'SHIFT_END']) {
      await replica(`DELETE FROM "FloorSession" WHERE "deviceId" = $1`, [phones.own])
      await session(phones.own, leader, reason, -119)
      expect((await phone.get(url(id))).body.call, String(reason)).toMatchObject({ id, hurt: true, place: { told: 'NEAR', name: 'Seed hall', maybe: null } })
      expect((await phone.get(url(material))).body, String(reason)).toEqual({ call: null })
    }
    expect((await phone.post(url(id), { move: 'ON_THE_WAY' })).body.call).toMatchObject({ status: 'ON_THE_WAY', mine: true })
    expect(await admin(`SELECT "personId" FROM "HelpCallComer" WHERE "callId" = $1 AND "endedAt" IS NULL`, [id])).toEqual([{ personId: leader }])
    // They signed out by hand and went home: nothing.
    await replica(`DELETE FROM "FloorSession" WHERE "deviceId" = $1`, [phones.own])
    await session(phones.own, leader, 'SIGNED_OUT', -5)
    expect((await phone.get(url(id))).body).toEqual({ call: null })
    // The page behind stays shut.
    expect((await phone.get('/production/calls/for-me')).status).toBe(401)
    await replica(`UPDATE "HelpCall" SET status = 'CANCELLED', "cancelledAt" = now() WHERE id = $1`, [material])
  })

  it('"I am not in the factory", after the shift only: this call is quiet on this phone, once in the history; its alarm stays on, and they can still come', async () => {
    const id = await rang(alarms.own)
    const phone = await browserOf('own')
    await replica(`DELETE FROM "FloorSession" WHERE "deviceId" = $1`, [phones.own])
    await session(phones.own, leader, 'IDLE')
    // At work: no such button, and no such answer.
    expect((await phone.get(url(id))).body.call).toMatchObject({ past: false, away: false })
    expect((await phone.post(url(id), { move: 'AWAY' })).status).toBe(409)
    await replica(`DELETE FROM "FloorSession" WHERE "deviceId" = $1`, [phones.own])
    await session(phones.own, leader, 'IDLE', -30)
    expect((await phone.get(url(id))).body.call).toMatchObject({ past: true, away: false, mine: false })
    for (let press = 0; press < 2; press += 1) expect((await phone.post(url(id), { move: 'AWAY' })).body.call).toMatchObject({ past: true, away: true, status: 'SENT' })
    expect((await admin(`SELECT r."awayAt" IS NOT NULL AS away, p.state::text AS alarm FROM "CallRing" r JOIN "CallAlarm" a ON a.id = r."alarmId" JOIN "PhoneAlarm" p ON p.id = r."phoneAlarmId" WHERE a."callId" = $1`, [id]))).toEqual([{ away: true, alarm: 'ON' }])
    expect(await admin(`SELECT after FROM "AuditLog" WHERE "recordId" = $1 AND action = 'production.phoneAway'`, [id])).toEqual([{ after: { notInTheFactory: leader } }])
    // They come all the same; whoever comes says that they cannot, not that they are away.
    expect((await phone.post(url(id), { move: 'ON_THE_WAY' })).body.call).toMatchObject({ status: 'ON_THE_WAY', mine: true })
    expect((await phone.post(url(id), { move: 'AWAY' })).status).toBe(409)
  })

  it('opens no other door: no token, no CSRF token, another word, a call that is about no person hurt; and whoever may not answer is refused', async () => {
    await session(phones.own, leader, 'IDLE')
    const id = await rang(alarms.own)
    const phone = await browserOf('own')
    expect((await new Browser(h.app).get(url(id))).status).toBe(401)
    expect((await phone.post(url(id), { move: 'ON_THE_WAY' }, { csrf: false })).status).toBe(403)
    for (const body of [{ move: 'SOLVED' }, { move: 'CANCELLED' }, { move: 'HERE', personId: other }]) expect((await phone.post(url(id), body)).status, JSON.stringify(body)).toBe(400)
    expect((await phone.get('/production/calls/for-me')).status).toBe(401)
    const material = await rang(alarms.own, false)
    expect((await phone.get(url(material))).body.call).toMatchObject({ hurt: false, place: { told: 'NEAR', name: 'Seed hall', maybe: null } })
    expect((await phone.post(url(material), { move: 'ON_THE_WAY' })).status).toBe(409)
    // A worker whose role answers no call, and who is no first aider: it rang there once, and the rule is asked anew.
    await session(phones.others, other, 'IDLE')
    const theirs = await rang(alarms.others, true, phones.own)
    const others = await browserOf('others')
    expect((await others.post(url(theirs), { move: 'ON_THE_WAY' })).status).toBe(404)
    // The own phone of who called rang because nobody came: they are no helper of their own call.
    const own = await rang(alarms.others)
    expect((await others.get(url(own))).body).toEqual({ call: null })
    expect((await others.post(url(own), { move: 'HERE' })).status).toBe(409)
  })
})

describe('which phone showed which call is kept 90 days', () => {
  const silent = { info() {}, warn() {}, error() {} }
  it('the database lets nobody delete it earlier; the night deletes it after, and the call stays', async () => {
    const young = await rang(alarms.own)
    const old = await rang(alarms.own)
    const system = callerFor(h.database, systemContext(T, 'forget'))
    await expect(system.withClient((db) => db.callRing.deleteMany({ where: { alarm: { callId: young } } }))).rejects.toThrow()
    await expect(system.withClient((db) => db.phoneAlarm.deleteMany({ where: { id: alarms.own } }))).rejects.toThrow()
    // The owner of the database neither.
    await expect(admin(`DELETE FROM "CallRing" WHERE "alarmId" = (SELECT id FROM "CallAlarm" WHERE "callId" = $1)`, [young])).rejects.toThrow(/kept for 90 days/)
    await expect(admin(`DELETE FROM "PhoneAlarm" WHERE id = $1`, [alarms.own])).rejects.toThrow(/is on, so its row stays/)
    await replica(`UPDATE "CallRing" SET "createdAt" = now() - interval '91 days' WHERE "alarmId" = (SELECT id FROM "CallAlarm" WHERE "callId" = $1)`, [old])
    await replica(`UPDATE "CallAlarm" SET "createdAt" = now() - interval '91 days' WHERE "callId" = $1`, [old])
    // A phone that was taken away long ago; and one whose person said "do not ask me again", who is still there.
    const gone = newId()
    const no = newId()
    for (const [id, device, status, declined] of [[gone, newId(), 'REVOKED', false], [no, newId(), 'ACTIVE', true]] as const) {
      await replica(`INSERT INTO "Device" (id, "tenantId", "companyId", "siteId", mode, "personalWorkerId", name, kind, status) VALUES ($1, $2, $3, $4, 'PHONE', $5, 'Seed old phone', 'HANDHELD', $6::"DeviceStatus")`, [device, T, idOf('company:A'), site, other, status])
      await replica(`INSERT INTO "PhoneAlarm" (id, "tenantId", "siteId", "deviceId", "workerId", state, "declinedAt", "reportedAt", "updatedAt") VALUES ($1, $2, $3, $4, $5, 'OFF', CASE WHEN $6 THEN now() - interval '100 days' END, now() - interval '100 days', now() - interval '100 days')`, [id, T, site, device, other, declined])
    }
    expect(await forgetRings({ database: h.database, log: silent })).toEqual({ alarms: 1, rings: 1, phones: 1, failed: 0 })
    expect((await admin<{ id: string }>(`SELECT "callId" AS id FROM "CallAlarm" WHERE "callId" = ANY($1::uuid[])`, [[young, old]])).map((row) => row.id)).toEqual([young])
    expect(await admin(`SELECT id FROM "HelpCall" WHERE id = $1`, [old])).toHaveLength(1)
    expect((await admin<{ id: string }>(`SELECT id FROM "PhoneAlarm" WHERE id = ANY($1::uuid[])`, [[gone, no]])).map((row) => row.id)).toEqual([no])
  })
})
