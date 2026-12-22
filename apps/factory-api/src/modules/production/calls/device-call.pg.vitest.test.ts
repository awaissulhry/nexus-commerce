import { randomBytes } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedAndon } from '../../../../../../packages/factory-db/seed/andon'
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedNumbering } from '../../../../../../packages/factory-db/seed/numbering'
import { seed as seedReasons } from '../../../../../../packages/factory-db/seed/reasons'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { DEVICE_COOKIE } from '../../../platform/auth/floor/cookies'
import { floorHash, mintSiteToken } from '../../../platform/auth/floor/tokens'
import { Browser, startHarness, type Harness } from '../../../platform/auth/sessions/testing/harness'
import { runCallEscalation } from './escalation'

/**
 * A person is hurt and nobody is signed in on the device: the enrolled device calls by itself, through the app's real routes and with its
 * real token. It opens nothing else: only this kind of call, at its own site, one open call for each device, no name in any answer.
 */
let h: Harness
const ns = 'device-hurt'
const idOf = (key: string) => seedUuid(ns, key)
const T = idOf('tenant')
const siteA1 = idOf('site:A1')
const siteB1 = idOf('site:B1')
const lead = idOf('worker:A1:lead')
const devices = { station: newId(), loose: newId(), other: newId(), off: newId() }
const run = randomBytes(4).toString('hex')
let count = 0
const press = () => ({ clientEventId: `alone-${run}-${++count}` })
type Json = Record<string, any>
const admin = async <Row = Json>(sql: string, values: unknown[] = []): Promise<Row[]> => (await h.db.admin.query(sql, values)).rows as Row[]
const open = () => admin<{ id: string; siteId: string; workerId: string | null; deviceId: string; code: string; standsElsewhere: boolean }>(`SELECT h.id, h."siteId", h."workerId", h."deviceId", t.code, h."standsElsewhere" FROM "HelpCall" h JOIN "HelpCallType" t ON t.id = h."typeId" WHERE h."tenantId" = $1 AND h.status IN ('SENT', 'SEEN', 'ON_THE_WAY') AND h."deviceId" = ANY($2::uuid[]) ORDER BY h."sentAt", h.id`, [T, Object.values(devices)])
async function replica(sql: string, values: unknown[]): Promise<void> {
  await admin('BEGIN')
  await admin("SET LOCAL session_replication_role = 'replica'")
  await admin(sql, values)
  await admin('COMMIT')
}

const tokens: Record<string, string> = {}
async function browserOf(token: string | null): Promise<Browser> {
  const browser = new Browser(h.app)
  if (token) browser.cookies.set(DEVICE_COOKIE, token)
  await browser.get('/auth/csrf')
  return browser
}
const URL = '/production/calls/device/hurt'

beforeAll(async () => {
  h = await startHarness('device_hurt')
  await seedCore({ db: h.database, namespace: ns })
  await seedReasons({ db: h.database, namespace: ns })
  await seedAndon({ db: h.database, namespace: ns })
  await seedNumbering({ db: h.database, namespace: ns })
  for (const [name, company, site, station, status] of [['station', 'A', siteA1, idOf('site:A1:station:SEW-01'), 'ACTIVE'], ['loose', 'A', siteA1, null, 'ACTIVE'], ['other', 'B', siteB1, null, 'ACTIVE'], ['off', 'A', siteA1, null, 'REVOKED']] as const) {
    const token = mintSiteToken(T, site, devices[name])
    tokens[name] = token.value
    await admin(`INSERT INTO "Device" (id, "tenantId", "companyId", "siteId", "stationId", name, kind, status, "enrolledAt", "tokenHash") VALUES ($1, $2, $3, $4, $5, $6, 'TABLET', $7::"DeviceStatus", now(), $8)`, [devices[name], T, idOf(`company:${company}`), site, station, `Seed ${name}`, status, floorHash(token.value)])
  }
}, 600_000)
afterAll(async () => {
  await h?.close()
})
const closeAll = () => replica(`UPDATE "HelpCall" SET status = 'CANCELLED', "cancelledAt" = now() - interval '2 hours', "sentAt" = "sentAt" - interval '3 hours' WHERE "tenantId" = $1 AND status IN ('SENT', 'SEEN', 'ON_THE_WAY')`, [T])
beforeEach(closeAll)

describe('nobody is signed in, and a person is hurt', () => {
  it('the device calls by itself: the call names nobody, is of its own site, and stands where the device stands', async () => {
    const tablet = await browserOf(tokens.station!)
    const sent = await tablet.post(URL, press())
    expect(sent.status, JSON.stringify(sent.body)).toBe(201)
    expect(await open()).toEqual([{ id: sent.body.call.id, siteId: siteA1, workerId: null, deviceId: devices.station, code: 'SAFETY', standsElsewhere: false }])
    const loose = await browserOf(tokens.loose!)
    const second = await loose.post(URL, press())
    expect((await open())[1]).toMatchObject({ id: second.body.call.id, deviceId: devices.loose, standsElsewhere: true })
    // Another company's site, whose list has no such kind yet: it goes out there, and only there.
    const other = await browserOf(tokens.other!)
    expect((await other.post(URL, press())).status).toBe(201)
    expect((await open()).map((call) => call.siteId)).toEqual([siteA1, siteA1, siteB1])
  })

  it('a call the phone kept while its person\'s session ended: where they stood yesterday is no place of today, so none is named', async () => {
    const phone = newId()
    const token = mintSiteToken(T, siteA1, phone)
    const [department] = await admin<{ id: string }>(`SELECT id FROM "Department" WHERE "tenantId" = $1 AND status = 'ACTIVE' ORDER BY seq LIMIT 1`, [T])
    await admin(`INSERT INTO "Device" (id, "tenantId", "companyId", "siteId", mode, "personalWorkerId", name, kind, status, "enrolledAt", "tokenHash") VALUES ($1, $2, $3, $4, 'PHONE', $5, 'Made-up phone', 'HANDHELD', 'ACTIVE', now(), $6)`, [phone, T, idOf('company:A'), siteA1, lead, floorHash(token.value)])
    // Taken over from the day before (no placeToldAt), never said today; then the session ended with the call still on the phone.
    await replica(
      `INSERT INTO "FloorSession" (id, "tenantId", "siteId", "deviceId", "workerId", "departmentId", "stationId", "tokenHash", "startedAt", "lastSeenAt", "idleExpiresAt", "endsAt", "endedAt") VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now() - interval '2 hours', now() - interval '5 minutes', now(), now(), now())`,
      [newId(), T, siteA1, phone, lead, department!.id, idOf('site:A1:station:SEW-01'), `made-up-kept-${run}`],
    )
    const kept = await browserOf(token.value)
    const sent = await kept.post(URL, { ...press(), occurredAt: new Date(Date.now() - 6 * 60_000).toISOString() })
    expect(sent.status, JSON.stringify(sent.body)).toBe(201)
    expect(await admin(`SELECT "standsElsewhere" AS elsewhere, place FROM "HelpCall" WHERE id = $1`, [sent.body.call.id])).toEqual([{ elsewhere: true, place: null }])
  })

  it('one open call for each device: a press while it is open rings everybody again; the same press sent twice is one', async () => {
    const tablet = await browserOf(tokens.loose!)
    const first = press()
    const sent = await tablet.post(URL, first)
    expect(await tablet.post(URL, first)).toMatchObject({ status: 200, body: { call: { id: sent.body.call.id }, existing: true } })
    await replica(`UPDATE "HelpCall" SET "sentAt" = now() - interval '5 minutes' WHERE id = $1`, [sent.body.call.id])
    for (const answer of await Promise.all([tablet.post(URL, press()), tablet.post(URL, press())])) expect(answer).toMatchObject({ status: 200, body: { call: { id: sent.body.call.id } } })
    expect(await open()).toHaveLength(1)
    expect(await admin(`SELECT payload->>'cause' AS cause FROM "OutboxEvent" WHERE type = 'help_call.rung' AND subject = $1`, [sent.body.call.id])).toEqual([{ cause: 'PRESSED' }])
    // An old one that nobody closed gives way to a new call.
    await replica(`UPDATE "HelpCall" SET "sentAt" = now() - interval '4 days', "createdAt" = now() - interval '4 days', "rungAt" = NULL, "pressedAgainAt" = NULL WHERE id = $1`, [sent.body.call.id])
    const today = await tablet.post(URL, press())
    expect(today.status).toBe(201)
    expect((await open()).map((call) => call.id)).toEqual([today.body.call.id])
  })

  it('a press of while somebody was signed in says the department they had picked; one of after that says that the place is not known', async () => {
    const [department] = await admin<{ id: string; names: string[] }>(`SELECT id, ARRAY[name, "nameI18n"->>'en', "nameI18n"->>'it'] AS names FROM "Department" WHERE "tenantId" = $1 AND number = 1`, [T])
    const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000)
    await replica(
      `INSERT INTO "FloorSession" (id, "tenantId", "siteId", "deviceId", "workerId", "departmentId", "placeToldAt", "tokenHash", "startedAt", "lastSeenAt", "idleExpiresAt", "endsAt", "endedAt", "endReason") VALUES ($1, $2, $3, $4, $5, $6, $8, $7, $8, $9, $10, $11, $10, 'IDLE')`,
      [newId(), T, siteA1, devices.loose, lead, department!.id, `made-up-${run}`, ago(30), ago(20), ago(10), ago(-300)],
    )
    const tablet = await browserOf(tokens.loose!)
    const placeOf = async (id: string) => (await admin<{ place: string | null; workerId: string | null }>('SELECT place, "workerId" FROM "HelpCall" WHERE id = $1', [id]))[0]!
    const then = await placeOf((await tablet.post(URL, { ...press(), occurredAt: ago(15).toISOString() })).body.call.id)
    expect(department!.names).toContain(then.place)
    expect(then.workerId).toBeNull()
    await closeAll()
    expect((await placeOf((await tablet.post(URL, press())).body.call.id)).place).toBeNull()
  })

  it('a tablet whose clock is twenty minutes slow: every press rings, and nobody there rings every two minutes', async () => {
    const tablet = await browserOf(tokens.loose!)
    const slow = () => new Date(Date.now() - 20 * 60_000).toISOString()
    const pressSlow = () => tablet.post(URL, { ...press(), occurredAt: slow(), sentAt: slow() })
    const { id } = (await pressSlow()).body.call
    const [row] = await admin<{ late: number }>(`SELECT extract(epoch FROM now() - "sentAt")::int AS late FROM "HelpCall" WHERE id = $1`, [id])
    expect(row!.late).toBeLessThan(60)
    const rings = async () => (await admin<{ cause: string }>(`SELECT payload->>'cause' AS cause FROM "OutboxEvent" WHERE type = 'help_call.rung' AND subject = $1 ORDER BY "occurredAt", id`, [id])).map((event) => event.cause)
    const back = () => replica(`UPDATE "HelpCall" SET "sentAt" = "sentAt" - interval '3 minutes', "createdAt" = "createdAt" - interval '3 minutes', "rungAt" = "rungAt" - interval '3 minutes', "pressedAgainAt" = "pressedAgainAt" - interval '3 minutes' WHERE id = $1`, [id])
    for (let time = 1; time < 5; time++) {
      await back()
      expect(await pressSlow()).toMatchObject({ status: 200, body: { call: { id } } })
      expect(await rings()).toEqual(Array.from({ length: time }, () => 'PRESSED'))
    }
    await back()
    await runCallEscalation({ database: h.database, log: { info: () => undefined, warn: () => undefined, error: () => undefined, debug: () => undefined } as never })
    expect((await rings()).at(-1)).toBe('TIME')
  })

  it('ten presses of ten devices in one moment, and two of one: each device has its one call', async () => {
    const tablet = await browserOf(tokens.station!)
    const loose = await browserOf(tokens.loose!)
    for (const answer of await Promise.all([tablet, loose, tablet, loose].map((browser) => browser.post(URL, press())))) expect([200, 201], JSON.stringify(answer.body)).toContain(answer.status)
    expect((await open()).map((call) => call.deviceId).sort()).toEqual([devices.station, devices.loose].sort())
  })

  it('the page reads how it stands, with the number of the site and no name of anybody', async () => {
    const tablet = await browserOf(tokens.loose!)
    expect((await tablet.get(URL)).body).toEqual({ emergency: '112', call: null, closed: null })
    const { call } = (await tablet.post(URL, press())).body
    expect((await tablet.get(URL)).body).toMatchObject({ call: { id: call.id, status: 'SENT', minutes: 0, comers: [] }, closed: null })
    await admin(`INSERT INTO "HelpCallComer" (id, "tenantId", "siteId", "callId", "personId", "comingAt") VALUES ($1, $2, $3, $4, $5, now())`, [newId(), T, siteA1, call.id, lead])
    const seen = (await tablet.get(URL)).body
    expect(seen.call).toMatchObject({ status: 'ON_THE_WAY', comers: [{ minutes: 0, here: false }] })
    expect(JSON.stringify(seen)).not.toContain('Seed Worker')
    await replica(`UPDATE "HelpCall" SET status = 'SOLVED', "solvedAt" = now(), "solvedById" = $2 WHERE id = $1`, [call.id, lead])
    expect((await tablet.get(URL)).body).toMatchObject({ call: null, closed: { id: call.id } })
  })

  it('opens no other door: no token, a revoked device, no CSRF token: refused; and no other kind of call can be named', async () => {
    expect((await (await browserOf(null)).post(URL, press())).status).toBe(401)
    expect((await (await browserOf(tokens.off!)).post(URL, press())).status).toBe(401)
    expect((await (await browserOf(null)).get(URL)).status).toBe(401)
    const tablet = await browserOf(tokens.loose!)
    expect((await tablet.post(URL, press(), { csrf: false })).status).toBe(403)
    for (const more of [{ typeId: newId() }, { code: 'MATERIAL' }, { workerId: lead }, { stationId: idOf('site:A1:station:SEW-01') }, { siteId: siteB1 }]) expect((await tablet.post(URL, { ...press(), ...more })).status, JSON.stringify(more)).toBe(400)
    expect(await open()).toEqual([])
    // The token alone sends nothing else and reads no list.
    expect((await tablet.post('/production/calls/station', { code: 'SAFETY', ...press() })).status).toBe(401)
    expect((await tablet.get('/production/calls/for-me')).status).toBe(401)
  })
})
