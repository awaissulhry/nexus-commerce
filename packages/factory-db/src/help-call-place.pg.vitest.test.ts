import { randomUUID } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { PER_PERSON_CODES } from '@nexus/factory-domain/production/calls/place'
import { CALL_LIMITS } from '@nexus/factory-domain/production/calls/rules'
import { seed as seedCore, type CoreSeed } from '../seed/_core'
import { seed as seedAndon, type AndonSeed } from '../seed/andon'
import { openFactoryDatabase, type FactoryDatabase, type FactoryScope } from './client'
import { RUNTIME_LOGIN } from './roles'
import { seedUuid } from './seeding'
import { migratedDatabase, type MigratedDatabase } from './testing/database'
import { MIGRATIONS_DIR } from './tools'

/**
 * A call for help is never refused and never waits behind the call of another person (…_production_help_call_place_guards), on a database
 * built from the migrations and seeded, through the floor's login:
 *   - the place        a call that hangs elsewhere keeps the place its sender said; whether they stand at the station never changes;
 *                      a SAFETY call is one for each person, set by the database whoever writes it.
 *   - one open call    of a station and kind only for the calls really sent from it; of a device, kind and person for those that hang
 *                      elsewhere; of a person for SAFETY (only a second tap, ten seconds: who calls may call for two people); a team
 *                      leader's ask is no call of its station.
 *   - the old rows     the same migration once more on a database with calls in it, the first lines of their notes as the app wrote them:
 *                      only a line that is surely the app's moves to the new column; no old row stops the migration.
 * Every name is made up.
 */

const NS = 'help-call-place'
const UNIQUE = /duplicate key|Unique constraint/i
/** The rule of the moment speaks for itself (a trigger, with the code of a second row). */
const SAME_MOMENT = /23505[\s\S]*HelpCall_one_open_per_moment/
const key = (name: string): string => seedUuid(NS, name)
const siteA = key('site:A1')
const sew1 = key('site:A1:station:SEW-01')
const lineL1 = key('site:A1:line:L1')

let db: MigratedDatabase
let factory: FactoryDatabase
let a: CoreSeed
let andon: AndonSeed
let safety = ''
const devices = { tablet: randomUUID(), phone: randomUUID(), other: randomUUID() }

const floor = (): FactoryScope => ({ audience: 'floor', tenantId: a.tenantId, actorId: andon.production.operatorId, siteId: siteA })
const admin = async (text: string, values: unknown[] = []) => (await db.admin.query(text, values)).rows as Record<string, unknown>[]
const run = (text: string, ...values: unknown[]) => factory.withScope(floor(), (client) => client.$executeRawUnsafe(text, ...values))
/** A call sent from the floor; its id. */
async function send(row: Record<string, unknown>): Promise<string> {
  const id = randomUUID()
  const whole = { id, siteId: siteA, stationId: sew1, lineId: lineL1, sentAt: new Date().toISOString(), ...row }
  const columns = Object.keys(whole).map((column) => `"${column}"`).join(', ')
  await run(`INSERT INTO "HelpCall" (${columns}) SELECT ${columns} FROM jsonb_populate_record(NULL::"HelpCall", $1::jsonb)`, JSON.stringify(whole))
  return id
}
const cancelAll = () => admin(`UPDATE "HelpCall" SET status = 'CANCELLED', "cancelledAt" = greatest(now(), "sentAt") WHERE status IN ('SENT', 'SEEN', 'ON_THE_WAY')`)
const rowOf = async (id: string) => (await admin('SELECT "standsElsewhere", place, "perPerson", note FROM "HelpCall" WHERE id = $1::uuid', [id]))[0]

beforeAll(async () => {
  db = await migratedDatabase('helpcallplace')
  factory = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 4 } })
  a = await seedCore({ db: factory, namespace: NS })
  andon = await seedAndon({ db: factory, namespace: NS })
  safety = randomUUID()
  await admin(`INSERT INTO "HelpCallType" (id, "tenantId", "companyId", "siteId", code, kind) VALUES ($1, $2, $3, $4, 'SAFETY', 'OTHER')`, [safety, a.tenantId, key('company:A'), siteA])
  const device = `INSERT INTO "Device" (id, "tenantId", "companyId", "siteId", "stationId", mode, "personalWorkerId", name, kind, status, "enrolledAt") VALUES ($1, $2, $3, $4, $5, $6::"DeviceMode", $7, $8, $9::"DeviceKind", 'ACTIVE', now())`
  await admin(device, [devices.tablet, a.tenantId, key('company:A'), siteA, sew1, 'STATION', null, 'Made-up tablet', 'TABLET'])
  await admin(device, [devices.phone, a.tenantId, key('company:A'), siteA, null, 'PHONE', andon.production.operatorId, 'Made-up phone', 'HANDHELD'])
  await admin(device, [devices.other, a.tenantId, key('company:A'), siteA, null, 'PHONE', andon.production.leadId, 'Another made-up phone', 'HANDHELD'])
  await cancelAll()
}, 1_500_000)

afterAll(async () => {
  await factory?.close()
  await db?.close()
}, 60_000)

describe('where the sender stands', () => {
  it('a place only on a call that hangs elsewhere, one line, told while it is open; whether they stand there never changes', async () => {
    const away = await send({ typeId: andon.typeIds.material, deviceId: devices.phone, standsElsewhere: true })
    expect(await rowOf(away)).toEqual({ standsElsewhere: true, place: null, perPerson: false, note: null })
    expect(await run(`UPDATE "HelpCall" SET place = 'Cutting' WHERE id = $1::uuid`, away)).toBe(1)
    for (const bad of [' Cutting', '', 'Two\nlines', 'x'.repeat(201)]) await expect(run(`UPDATE "HelpCall" SET place = $2 WHERE id = $1::uuid`, away, bad)).rejects.toThrow(/HelpCall_place_text|check constraint/)
    await expect(run(`UPDATE "HelpCall" SET "standsElsewhere" = false, place = NULL WHERE id = $1::uuid`, away)).rejects.toThrow(/never changes/)
    const here = await send({ typeId: andon.typeIds.material, deviceId: devices.tablet })
    await expect(run(`UPDATE "HelpCall" SET place = 'Cutting' WHERE id = $1::uuid`, here)).rejects.toThrow(/HelpCall_place_elsewhere|check constraint/)
    await expect(db.admin.query(`UPDATE "HelpCall" SET "standsElsewhere" = true WHERE id = $1::uuid`, [here])).rejects.toThrow(/never changes/)
    await cancelAll()
    await expect(run(`UPDATE "HelpCall" SET place = 'Packing' WHERE id = $1::uuid`, away)).rejects.toThrow(/while it is open/)
  })

  it('SAFETY is one for each person: the database says so, whoever writes the call and whatever they write', async () => {
    expect(PER_PERSON_CODES).toEqual(['SAFETY'])
    const hurt = await send({ typeId: safety, deviceId: devices.tablet, perPerson: false })
    const machine = await send({ typeId: andon.typeIds.maintenance, deviceId: devices.tablet, perPerson: true })
    expect([(await rowOf(hurt))!.perPerson, (await rowOf(machine))!.perPerson]).toEqual([true, false])
    await expect(run(`UPDATE "HelpCall" SET "perPerson" = false WHERE id = $1::uuid`, hurt)).rejects.toThrow(/never changes/)
    await cancelAll()
  })
})

describe('one open call: of whom', () => {
  it('any number of calls hang on one station, one for each device; whoever stands there still has the station to call from', async () => {
    const typeId = andon.typeIds.material
    await send({ typeId, deviceId: devices.phone, standsElsewhere: true })
    await send({ typeId, deviceId: devices.other, standsElsewhere: true })
    await send({ typeId, deviceId: devices.tablet })
    await expect(send({ typeId, deviceId: devices.phone, standsElsewhere: true })).rejects.toThrow(UNIQUE)
    // The station's own: one for each kind, from any device, as before.
    await expect(send({ typeId, deviceId: devices.other })).rejects.toThrow(UNIQUE)
    await cancelAll()
    expect(await send({ typeId, deviceId: devices.phone, standsElsewhere: true })).toBeTruthy()
    await cancelAll()
  })

  it('two people hurt at one station are two calls; the second tap of one person is one, on any device; later they may call for somebody else', async () => {
    const employee = (await admin('SELECT "employeeId" FROM "Worker" WHERE id = $1::uuid', [andon.production.operatorId]))[0]!.employeeId as string
    const operator = { workerId: andon.production.operatorId, employeeId: employee }
    await send({ typeId: safety, deviceId: devices.tablet, ...operator })
    // Somebody else on the same tablet, whom the call does not name.
    await send({ typeId: safety, deviceId: devices.tablet })
    await expect(send({ typeId: safety, deviceId: devices.tablet })).rejects.toThrow(SAME_MOMENT)
    await expect(send({ typeId: safety, deviceId: devices.phone, standsElsewhere: true, ...operator })).rejects.toThrow(SAME_MOMENT)
    await send({ typeId: safety, deviceId: devices.other, standsElsewhere: true })
    await send({ typeId: safety, deviceId: devices.phone, standsElsewhere: true, ...operator, sentAt: new Date(Date.now() - 30_000).toISOString() })
    expect((await admin(`SELECT count(*)::int AS n FROM "HelpCall" WHERE "typeId" = $1::uuid AND status = 'SENT'`, [safety]))[0]).toEqual({ n: 4 })
    await cancelAll()
  })

  it('a SAFETY call that names nobody holds back only a second tap, ten seconds, also of two taps in one moment: a second person hurt in the same minute gets through', async () => {
    const at = (seconds: number) => new Date(Date.now() - 600_000 + seconds * 1000).toISOString()
    const nobody = (seconds: number) => send({ typeId: safety, deviceId: devices.tablet, sentAt: at(seconds) })
    // The app keeps the minute for a press that does not say it is for somebody else.
    expect([CALL_LIMITS.samePressMs, CALL_LIMITS.anotherPressMs]).toEqual([60_000, 10_000])
    await nobody(0)
    await expect(nobody(9)).rejects.toThrow(SAME_MOMENT)
    // One kept on the device comes in with its own time, before the first.
    expect(await nobody(11)).toBeTruthy()
    expect(await nobody(-11)).toBeTruthy()
    await cancelAll()
    const moment = new Date().toISOString()
    const taps = await Promise.allSettled([0, 1].map(() => send({ typeId: safety, deviceId: devices.tablet, sentAt: moment })))
    expect(taps.map((tap) => tap.status).sort()).toEqual(['fulfilled', 'rejected'])
    await cancelAll()
  })

  it('where who called is since stands beside the place, only of a person hurt and only while the call is open; at its station a call has no other place', async () => {
    const hurt = await send({ typeId: safety, deviceId: devices.tablet })
    const machine = await send({ typeId: andon.typeIds.material, deviceId: devices.tablet })
    const say = (id: string, change: string) => admin(`UPDATE "HelpCall" SET ${change} WHERE id = $1::uuid`, [id])
    await say(hurt!, `"callerPlace" = 'Packing'`)
    await say(hurt!, `"callerPlace" = 'Cutting'`)
    await say(hurt!, `"callerPlace" = NULL`)
    await expect(say(machine!, `"callerPlace" = 'Packing'`)).rejects.toThrow(/HelpCall_caller_place/)
    await expect(say(hurt!, `"place" = 'Packing'`)).rejects.toThrow(/HelpCall_place_elsewhere/)
    for (const wrong of [`' Packing'`, `''`, `E'Two\\nlines'`]) await expect(say(hurt!, `"callerPlace" = ${wrong}`), wrong).rejects.toThrow(/HelpCall_caller_place_text/)
    await cancelAll()
    await expect(say(hurt!, `"callerPlace" = 'Packing'`)).rejects.toThrow(/while it is open/)
  })

  it("two teams that ask the office the same from one station are two asks, and neither is the station's call", async () => {
    const [type] = await admin(`SELECT id::text AS id FROM "HelpCallType" WHERE "siteId" = $1::uuid AND code = 'TEAM_PEOPLE'`, [siteA])
    const team = key('people:team:A1:L1-A')
    const ask = (id: string) => send({ typeId: type!.id, teamId: team, deviceId: id })
    expect(await ask(devices.phone)).toBeTruthy()
    expect(await ask(devices.other)).toBeTruthy()
    await cancelAll()
  })
})

describe('the rows of before', () => {
  const guards = (): string => {
    const folder = readdirSync(MIGRATIONS_DIR).filter((name) => name.endsWith('_production_help_call_place_guards'))
    expect(folder).toHaveLength(1)
    return readFileSync(join(MIGRATIONS_DIR, folder[0]!, 'migration.sql'), 'utf8')
  }

  it('moves only what is surely the app\'s own line, keeps every other note, and no old row stops it', async () => {
    // The database as it was: no new rule (with every trigger that runs it), the old two indexes (…_owr_wave2_guards).
    await db.admin.query(`
      DROP FUNCTION "factory_help_call_place_check"() CASCADE;
      ALTER TABLE "HelpCall" DROP CONSTRAINT "HelpCall_place_elsewhere", DROP CONSTRAINT "HelpCall_place_text";
      DROP INDEX "HelpCall_one_open_per_device_type", "HelpCall_one_open_per_station_type", "HelpCall_one_open_per_station_type_basket";
      CREATE UNIQUE INDEX "HelpCall_one_open_per_station_type" ON "HelpCall" ("tenantId", "stationId", "typeId") WHERE "status" IN ('SENT', 'SEEN', 'ON_THE_WAY') AND "bundleId" IS NULL;
      CREATE UNIQUE INDEX "HelpCall_one_open_per_station_type_basket" ON "HelpCall" ("tenantId", "stationId", "typeId", "bundleId") WHERE "status" IN ('SENT', 'SEEN', 'ON_THE_WAY') AND "bundleId" IS NOT NULL;`)
    const stations = await admin(`SELECT id::text AS id, "lineId"::text AS line FROM "Station" WHERE "siteId" = $1::uuid AND status = 'ACTIVE' ORDER BY code`, [siteA])
    expect(stations.length).toBeGreaterThanOrEqual(3)
    const at = (index: number) => ({ stationId: stations[index]!.id, lineId: stations[index]!.line })
    const { material, maintenance, teamLeader } = andon.typeIds
    const minute = (n: number) => new Date(Date.now() - (60 - n) * 60_000).toISOString()

    const notSaid = await send({ typeId: material, deviceId: devices.phone, note: 'Where: not said yet\nThe belt is loose', ...at(0), sentAt: minute(1) })
    // The same device and kind twice (a tap from before the rule): the first moves, the second stays as it is.
    const again = await send({ typeId: material, deviceId: devices.phone, note: 'Dove: non ancora detto', ...at(1), sentAt: minute(2) })
    const department = (await admin(`SELECT name FROM "Department" WHERE "tenantId" = $1::uuid AND number = 2`, [a.tenantId]))[0]!.name as string
    const near = await send({ typeId: maintenance, deviceId: devices.other, note: `Where: ${department}`, ...at(0), sentAt: minute(3) })
    // A person's own words: at a station, or a place nobody knows.
    const typed = await send({ typeId: maintenance, deviceId: devices.tablet, note: `Where: ${department}`, ...at(1), sentAt: minute(4) })
    const typedToo = await send({ typeId: maintenance, deviceId: devices.phone, note: 'Where: behind the press', ...at(2), sentAt: minute(5) })
    const told = await send({ typeId: teamLeader, deviceId: devices.phone, note: 'Where: Made-up corner\nCome quickly', ...at(0), sentAt: minute(6) })
    const carried = await send({ typeId: teamLeader, deviceId: devices.tablet, note: 'Station: SEW-01 · Sewing 1', ...at(1), sentAt: minute(7) })
    const claimed = await send({ typeId: teamLeader, deviceId: devices.other, note: 'Station: the last one', ...at(2), sentAt: minute(8) })
    const audit = (id: string, after: Record<string, unknown>) =>
      admin(`INSERT INTO "AuditLog" (id, "tenantId", audience, "actorId", action, "recordType", "recordId", after, "requestId") VALUES ($1, $2, 'FLOOR', $3, 'production.sendCall', 'HelpCall', $4, $5::jsonb, 'made-up')`, [randomUUID(), a.tenantId, andon.production.operatorId, id, JSON.stringify(after)])
    await audit(told, { note: 'Where: not said yet' })
    await audit(carried, { note: 'Station: SEW-01 · Sewing 1', standsAtStationId: sew1 })
    // Two SAFETY calls of one device that name nobody (maybe two people), two of one person, and a closed one.
    const hurt = await send({ typeId: safety, deviceId: devices.tablet, ...at(0), sentAt: minute(9) })
    const hurtAgain = await send({ typeId: safety, deviceId: devices.tablet, ...at(1), sentAt: minute(10) })
    const employeeId = (await admin('SELECT "employeeId" FROM "Worker" WHERE id = $1::uuid', [andon.production.operatorId]))[0]!.employeeId as string
    const operator = { workerId: andon.production.operatorId, employeeId }
    expect(stations.length).toBeGreaterThanOrEqual(5)
    const ada = await send({ typeId: safety, deviceId: devices.phone, ...operator, ...at(3), sentAt: minute(13) })
    const adaAgain = await send({ typeId: safety, deviceId: devices.other, ...operator, ...at(4), sentAt: minute(14) })
    const plain = await send({ typeId: safety, deviceId: devices.other, note: 'My hand', ...at(2), sentAt: minute(11), status: 'CANCELLED', cancelledAt: minute(12) })

    await db.admin.query(guards())

    expect(await rowOf(notSaid)).toEqual({ standsElsewhere: true, place: null, perPerson: false, note: 'The belt is loose' })
    expect(await rowOf(again)).toEqual({ standsElsewhere: false, place: null, perPerson: false, note: 'Dove: non ancora detto' })
    expect(await rowOf(near)).toEqual({ standsElsewhere: true, place: department, perPerson: false, note: null })
    expect(await rowOf(typed)).toEqual({ standsElsewhere: false, place: null, perPerson: false, note: `Where: ${department}` })
    expect(await rowOf(typedToo)).toEqual({ standsElsewhere: false, place: null, perPerson: false, note: 'Where: behind the press' })
    expect(await rowOf(told)).toEqual({ standsElsewhere: true, place: 'Made-up corner', perPerson: false, note: 'Come quickly' })
    expect(await rowOf(carried)).toEqual({ standsElsewhere: true, place: 'SEW-01 · Sewing 1', perPerson: false, note: null })
    expect(await rowOf(claimed)).toEqual({ standsElsewhere: false, place: null, perPerson: false, note: 'Station: the last one' })
    expect([(await rowOf(hurt))!.perPerson, (await rowOf(hurtAgain))!.perPerson]).toEqual([true, true])
    expect([(await rowOf(ada))!.perPerson, (await rowOf(adaAgain))!.perPerson]).toEqual([true, false])
    expect(await rowOf(plain)).toEqual({ standsElsewhere: false, place: null, perPerson: true, note: 'My hand' })
    // The rules hold again.
    await expect(send({ typeId: material, deviceId: devices.phone, standsElsewhere: true })).rejects.toThrow(UNIQUE)
  })
})
