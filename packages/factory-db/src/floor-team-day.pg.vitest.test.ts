import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seed as seedCore, type CoreSeed } from '../seed/_core'
import { seed as seedAndon, type AndonSeed } from '../seed/andon'
import type { ProductionSeed } from '../seed/production'
import { openFactoryDatabase, type FactoryClient, type FactoryDatabase, type FactoryScope } from './client'
import { RUNTIME_LOGIN } from './roles'
import { seedUuid } from './seeding'
import { migratedDatabase, type MigratedDatabase } from './testing/database'
import { seedTeamDay, type TeamDayFixture } from './testing/team-day'

/**
 * owb-fl-lm4 (order workflow build, S5 LM round; build/briefs/owb-fl-lm4.md): the rules of …_floor_team_day_guards on a database built
 * from the migrations and seeded, through the real login and the scoped client. Plant A1 of company A: team L1-A and A1's team lead
 * (seed/people.ts, seed/production.ts), the help-call types (seed/andon.ts: the three team asks on every site), and the fixture's row
 * (testing/team-day.ts: L1-A has 2 people missing on 27 Nov).
 *   - TeamDayMissing   0 to 9 (10 and -1 refused); one row per team and day; the floor sets and changes the number at its own site,
 *                      never at another; the team, site and day never change; never deleted or truncated; the office reads, never
 *                      writes.
 *   - HelpCall.teamId  a team ask names its team when it is sent; the team never changes after.
 *   - the seed         the three team ask types on A1 and B1: never escalated, routed to the office (no responder team), no waiting.
 * The refusals are check_violation (SQLSTATE 23514; a key a unique_violation, a grant "permission denied", a wall "row-level
 * security"). Every name is made up.
 */

const NS = 'owb-fl-lm4-team-day'
const DENIED = /permission denied/
const RLS = /row-level security/
const UNIQUE = /Unique constraint|duplicate key|unique/i
const RANGE = /TeamDayMissing_missing_range|check constraint/
const KEPT = /keeps its team, site and day; only the number and who set it change/
const NEVER_DELETED = /is changed, never deleted/
const TRUNCATE = /TRUNCATE on "TeamDayMissing" is refused/
const TEAM_KEPT = /keeps the team it was sent for/

let db: MigratedDatabase
let factory: FactoryDatabase
let a: CoreSeed
let andon: AndonSeed
let production: ProductionSeed
let fx: TeamDayFixture

const key = (name: string): string => seedUuid(NS, name)
const companyA = key('company:A')
const siteA = key('site:A1')
const siteB = key('site:B1')
const office = (): FactoryScope => ({ audience: 'office', tenantId: a.tenantId, actorId: a.actorId })
const lead = (): FactoryScope => ({ audience: 'floor', tenantId: a.tenantId, actorId: production.leadId, siteId: siteA })
const as = <T>(scope: FactoryScope, work: (client: FactoryClient) => Promise<T>): Promise<T> => factory.withScope(scope, work)
const run = (scope: FactoryScope, text: string, ...values: unknown[]) => as(scope, (client) => client.$executeRawUnsafe(text, ...values))
const admin = async (text: string, values: unknown[] = []) => (await db.admin.query(text, values)).rows as Record<string, unknown>[]
const insert = (scope: FactoryScope, row: Record<string, unknown>) => {
  const columns = Object.keys(row).map((column) => `"${column}"`).join(', ')
  return run(scope, `INSERT INTO "TeamDayMissing" (${columns}) SELECT ${columns} FROM jsonb_populate_record(NULL::"TeamDayMissing", $1::jsonb)`, JSON.stringify(row))
}
const refusalOf = (work: Promise<unknown>): Promise<string | null> => work.then(() => null, (error: Error) => error.message)

/** A row of team L1-A at A1 for `day` (every NOT NULL column named). */
const row = (day: string, changes: Record<string, unknown> = {}): Record<string, unknown> => ({
  id: randomUUID(),
  companyId: companyA,
  siteId: siteA,
  teamId: fx.teamId,
  day,
  missing: 1,
  deviceId: fx.deviceId,
  clientEventId: `tdm-${randomUUID().slice(0, 8)}`,
  ...changes,
})

beforeAll(async () => {
  db = await migratedDatabase('floorteamday')
  factory = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 4 } })
  a = await seedCore({ db: factory, namespace: NS })
  andon = await seedAndon({ db: factory, namespace: NS })
  production = andon.production
  fx = await seedTeamDay({ db: factory, namespace: NS })
}, 1_500_000)

afterAll(async () => {
  await factory?.close()
  await db?.close()
}, 60_000)

describe('TeamDayMissing: "People missing today", a number of the team (owb-fl-lm4)', () => {
  it('takes 0 to 9 only; one row per team and day', async () => {
    expect(await refusalOf(insert(lead(), row('2026-11-20', { missing: 10 })))).toMatch(RANGE)
    expect(await refusalOf(insert(lead(), row('2026-11-20', { missing: -1 })))).toMatch(RANGE)
    expect(await insert(lead(), row('2026-11-20', { missing: 0 }))).toBe(1)
    expect(await insert(lead(), row('2026-11-21', { missing: 9 }))).toBe(1)
    expect(await refusalOf(insert(lead(), row('2026-11-21', { missing: 3 })))).toMatch(UNIQUE)
  })

  it('the floor changes the number and who set it; the team, site and day never change', async () => {
    const id = fx.ids.missing
    expect(await run(lead(), `UPDATE "TeamDayMissing" SET "missing" = 3, "version" = "version" + 1, "clientEventId" = 'tdm-change-1' WHERE id = $1::uuid`, id)).toBe(1)
    expect((await admin(`SELECT missing, version FROM "TeamDayMissing" WHERE id = $1::uuid`, [id]))[0]).toEqual({ missing: 3, version: 2 })
    // An update that changes nothing passes.
    expect(await run(lead(), `UPDATE "TeamDayMissing" SET "missing" = "missing" WHERE id = $1::uuid`, id)).toBe(1)
    expect(await refusalOf(run(lead(), `UPDATE "TeamDayMissing" SET "day" = '2026-11-26' WHERE id = $1::uuid`, id))).toMatch(KEPT)
    expect(await refusalOf(run(lead(), `UPDATE "TeamDayMissing" SET "version" = "version" + 5 WHERE id = $1::uuid`, id))).toMatch(KEPT)
    // The owner too: its creation is kept by the guard; another site's team is refused by the reference first (or the guard).
    expect(await refusalOf(db.admin.query(`UPDATE "TeamDayMissing" SET "createdAt" = "createdAt" - interval '1 day' WHERE id = $1::uuid`, [id]))).toMatch(KEPT)
    expect(await refusalOf(db.admin.query(`UPDATE "TeamDayMissing" SET "teamId" = $2::uuid WHERE id = $1::uuid`, [id, key('people:team:B1:L1-B')]))).toMatch(/keeps its team, site and day|foreign key|_fkey/)
  })

  it('is never deleted or truncated, by any login', async () => {
    expect(await refusalOf(run(lead(), `DELETE FROM "TeamDayMissing" WHERE id = $1::uuid`, fx.ids.missing))).toMatch(DENIED)
    expect(await refusalOf(db.admin.query(`DELETE FROM "TeamDayMissing" WHERE id = $1::uuid`, [fx.ids.missing]))).toMatch(NEVER_DELETED)
    expect(await refusalOf(db.admin.query('TRUNCATE "TeamDayMissing"'))).toMatch(TRUNCATE)
  })

  it('the floor writes only at its own site; the office reads every number and writes none', async () => {
    const teamB = key('people:team:B1:L1-B')
    expect(await refusalOf(insert(lead(), row('2026-11-22', { companyId: key('company:B'), siteId: siteB, teamId: teamB, deviceId: null })))).toMatch(RLS)
    const seen = await as(office(), (client) => client.teamDayMissing.findMany({ where: { teamId: fx.teamId }, select: { id: true } }))
    expect(seen.map((one) => one.id)).toContain(fx.ids.missing)
    expect(await refusalOf(insert(office(), row('2026-11-23')))).toMatch(DENIED)
    expect(await refusalOf(run(office(), `UPDATE "TeamDayMissing" SET "missing" = 1 WHERE id = $1::uuid`, fx.ids.missing))).toMatch(DENIED)
  })
})

describe('HelpCall.teamId and the team ask types (owb-fl-lm4)', () => {
  it('seeds the three team asks on every site: never escalated, the office answers (no responder team), no waiting', async () => {
    const types = await admin(`SELECT code, "siteId"::text AS site, "escalateAfterMinutes" AS minutes, "responderTeamId" AS team, "offStandardCodeId" AS waiting, active FROM "HelpCallType" WHERE "tenantId" = $1::uuid AND code LIKE 'TEAM\\_%' AND code <> 'TEAM_LEADER' ORDER BY "siteId", "sortOrder"`, [a.tenantId])
    expect(types.map((type) => `${type.site === siteA ? 'A1' : type.site === siteB ? 'B1' : '?'}:${String(type.code)}`)).toEqual(
      [siteA, siteB].sort().flatMap((site) => ['TEAM_PEOPLE', 'TEAM_OTHER_TEAM', 'TEAM_LESS_WORK'].map((code) => `${site === siteA ? 'A1' : 'B1'}:${code}`)),
    )
    expect(types.every((type) => type.minutes === null && type.team === null && type.waiting === null && type.active === true)).toBe(true)
  })

  it('a team ask names its team when sent; the team never changes after', async () => {
    const [type] = await admin(`SELECT id::text AS id FROM "HelpCallType" WHERE "tenantId" = $1::uuid AND "siteId" = $2::uuid AND code = 'TEAM_PEOPLE'`, [a.tenantId, siteA])
    const [station] = await admin(`SELECT id::text AS id, "lineId"::text AS line FROM "Station" WHERE "tenantId" = $1::uuid AND "siteId" = $2::uuid AND status::text = 'ACTIVE' ORDER BY code LIMIT 1`, [a.tenantId, siteA])
    const callId = randomUUID()
    const now = new Date().toISOString()
    await as(lead(), (client) =>
      client.helpCall.createMany({ data: [{ id: callId, siteId: siteA, typeId: String(type!.id), stationId: String(station!.id), lineId: (station!.line as string | null) ?? null, teamId: fx.teamId, status: 'SENT', sentAt: now, deviceId: fx.deviceId, clientEventId: `tdm-ask-${randomUUID().slice(0, 8)}`, createdAt: now, updatedAt: now }] }),
    )
    expect((await admin(`SELECT "teamId"::text AS team FROM "HelpCall" WHERE id = $1::uuid`, [callId]))[0]).toEqual({ team: fx.teamId })
    expect(await refusalOf(run(lead(), `UPDATE "HelpCall" SET "teamId" = NULL WHERE id = $1::uuid`, callId))).toMatch(TEAM_KEPT)
    // Another site's team is no team of the call's site (the reference).
    expect(await refusalOf(db.admin.query(`UPDATE "HelpCall" SET "teamId" = $2::uuid WHERE id = $1::uuid`, [callId, key('people:team:B1:L1-B')]))).toMatch(/keeps the team|foreign key|_fkey/)
  })
})
