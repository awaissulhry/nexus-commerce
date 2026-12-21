import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seed as seedAuth } from '../seed/auth'
import { seed as seedCore } from '../seed/_core'
import { compareSnapshots, keeperRowsOf, snapshot, type Snapshot } from '../seed-proto/counts'
import { deleteListOf, loadProtoFiles, runProto, type ProtoFile } from '../seed-proto/_proto'
import { openFactoryDatabase, type FactoryDatabase } from './client'
import { RUNTIME_LOGIN } from './roles'
import { seedUuid } from './seeding'
import { migratedDatabase, type MigratedDatabase } from './testing/database'
import { seedPracticeWorld } from './testing/practice-world'

/**
 * owr-b-48 — the data pack's runner on a REAL database (a throwaway PostgreSQL 17 from the migrations; the runtime login, so row-level
 * security is real): the base seed's core and its owner (namespace 'seed', as on a test server), then ONE pack file of this test's own
 * (EXAMPLE) — the counts check says only growth; a second run adds nothing and changes nothing. Run with
 * `node scripts/factory/run-pg-tests.mjs packages/factory-db/src/seed-proto`.
 *
 * owr-b-51: the runner is tested with its own file, never the real seed-proto/ folder: the lanes' files need the whole base seed
 * (`10-people: Seed Racing (SEED-C1) is not in this database`), and running them all is the pack's dry run (S2), not this test.
 * The former seed-proto/00-example.ts is gone, so the dry run never writes PROTO-EX-1.
 *
 * FR-14 (R3 #16): the real 10-people and 20-products on a database of their own with the WHOLE base seed and the Owner's practice people
 * (testing/practice-world.ts): every product's revision 1 has an APPROVED measurement spec with a value for each of its sizes and points;
 * a made-to-measure suit has no sizes and no spec; a second run adds nothing.
 */

/** This test's pack file: one made-up project, written the way a lane's file writes (ctx.put finds first, creates only when missing). */
const EXAMPLE: ProtoFile = {
  name: '00-example.ts',
  run: (ctx) =>
    ctx.inTenant((client) =>
      ctx.put(client, 'Project', 'project:example', (id) =>
        client.project.create({
          data: {
            id,
            companyId: ctx.companyA,
            number: 'PROTO-EX-1',
            name: 'Made-up example of the data pack',
            goal: 'Made-up test data: shows how a pack file writes one row.',
            leadId: ctx.base('actor'),
            targetDate: ctx.ago({ days: -30 }),
            createdAt: ctx.ago({ days: 2 }),
            updatedAt: ctx.ago({ days: 2 }),
            createdById: ctx.base('actor'),
          },
          select: { id: true },
        }),
      ),
    ).then(() => undefined),
}

let db: MigratedDatabase
let factory: FactoryDatabase
let before: Snapshot
let afterFirst: Snapshot
const NOW = new Date()

beforeAll(async () => {
  db = await migratedDatabase('seedproto')
  factory = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 4 } })
  await seedCore({ db: factory, namespace: 'seed' })
  await seedAuth({ db: factory, namespace: 'seed' })
  before = await snapshot(db.url('postgres'))
}, 120_000)

afterAll(async () => {
  await factory?.close()
  await db?.close()
}, 60_000)

describe('owr-b-48: the pack runs additively and idempotently', () => {
  it('the first run writes the example\'s ONE row with the pack\'s id; the counts check: only growth', async () => {
    const outcome = await runProto(factory, { now: NOW, files: [EXAMPLE] })
    expect(outcome.files).toEqual(['00-example.ts'])
    expect(outcome.records).toEqual([{ table: 'Project', key: 'project:example', id: seedUuid('proto', 'project:example'), file: '00-example.ts' }])
    const row = (await db.admin.query(`SELECT number, "companyId"::text AS "companyId", "createdAt" FROM "Project" WHERE id = $1`, [seedUuid('proto', 'project:example')])).rows[0]
    expect(row).toMatchObject({ number: 'PROTO-EX-1', companyId: seedUuid('seed', 'company:A') })
    expect(new Date(row.createdAt).getTime()).toBe(NOW.getTime() - 2 * 24 * 3600_000)
    afterFirst = await snapshot(db.url('postgres'))
    const report = compareSnapshots(before, afterFirst, false)
    expect(report.problems).toEqual([])
    expect(report.growth).toContainEqual(['Project', 1])
  })

  it('the second run (another moment) adds nothing and changes nothing: the first run\'s times stay', async () => {
    const outcome = await runProto(factory, { now: new Date(NOW.getTime() + 3600_000), files: [EXAMPLE] })
    expect(outcome.records.map((record) => record.key)).toEqual(['project:example'])
    const report = compareSnapshots(afterFirst, await snapshot(db.url('postgres')), true)
    expect(report).toEqual({ growth: [], problems: [], volatile: [] })
  })

  it('rule 9: company A\'s portal label may change; company B\'s branding, or a Company row, may not', async () => {
    const [a, b] = [seedUuid('seed', 'company:A'), seedUuid('seed', 'company:B')]
    const tenant = seedUuid('seed', 'tenant')
    for (const [id, companyId] of [[seedUuid('seed', 'test:branding:A'), a], [seedUuid('seed', 'test:branding:B'), b]] as const) {
      await db.admin.query(`INSERT INTO "CompanyBranding" (id, "tenantId", "companyId", "portalLabel") VALUES ($1, $2, $3, 'Seed A') ON CONFLICT DO NOTHING`, [id, tenant, companyId])
    }
    const start = await snapshot(db.url('postgres'))
    await db.admin.query(`UPDATE "CompanyBranding" SET "portalLabel" = 'Seed Factory A', version = version + 1, "updatedAt" = now() WHERE "companyId" = $1`, [a])
    expect(compareSnapshots(start, await snapshot(db.url('postgres')), false).problems).toEqual([])
    const labelled = await snapshot(db.url('postgres'))
    await db.admin.query(`UPDATE "CompanyBranding" SET "portalLabel" = 'Not allowed' WHERE "companyId" = $1`, [b])
    await db.admin.query(`UPDATE "Company" SET "tradeName" = 'Seed Factory A' WHERE id = $1`, [a])
    expect(compareSnapshots(labelled, await snapshot(db.url('postgres')), false).problems).toEqual([
      expect.stringMatching(/^Company: 1 row\(s\) that were there CHANGED$/),
      expect.stringMatching(/^CompanyBranding: 1 row\(s\) that were there CHANGED/),
    ])
  })

  it('the delete list names the row, last written first', async () => {
    const outcome = await runProto(factory, { now: NOW, files: [EXAMPLE] })
    expect(deleteListOf(outcome.records)).toContain(`| 1 | Project | project:example | ${seedUuid('proto', 'project:example')} | 00-example.ts |`)
  })

  it('owr-b-53: keeperRowsOf reads (read only) the keeper\'s rows of the pack\'s orders — none in this database', async () => {
    expect(await keeperRowsOf(db.url('postgres'), new Set([seedUuid('proto', 'project:example')]))).toEqual([])
  })
})

describe('FR-14: every pack product\'s revision 1 has an APPROVED spec for each of its sizes (R3 #16)', () => {
  let world: MigratedDatabase
  let worldFactory: FactoryDatabase
  let styleIds: string[] = []
  const LANES = ['10-people.ts', '20-products.ts']
  const WORLD_NOW = new Date()

  interface SpecRow {
    readonly code: string
    readonly sizes: string[]
    readonly revisionStatus: string
    readonly specStatus: string | null
    readonly baseSize: string | null
    readonly approvedBy: string | null
    readonly sizesMeasured: string[] | null
    readonly points: number
    readonly values: number
  }
  const specs = async (): Promise<SpecRow[]> =>
    (
      await world.admin.query(
        `SELECT s.code, s.sizes, r.status::text AS "revisionStatus", m.status::text AS "specStatus", m."baseSize",
                u.email AS "approvedBy",
                (SELECT array_agg(DISTINCT v.size ORDER BY v.size) FROM "MeasurementSpecValue" v WHERE v."specId" = m.id) AS "sizesMeasured",
                (SELECT count(DISTINCT v."pointOfMeasureId")::int FROM "MeasurementSpecValue" v WHERE v."specId" = m.id) AS points,
                (SELECT count(*)::int FROM "MeasurementSpecValue" v WHERE v."specId" = m.id) AS values
           FROM "Style" s
           JOIN "StyleRevision" r ON r."styleId" = s.id AND r.revision = 1
           LEFT JOIN "MeasurementSpec" m ON m."revisionId" = r.id AND m.status <> 'ARCHIVED'
           LEFT JOIN "User" u ON u.id = m."approvedById"
          WHERE s.id = ANY($1::uuid[])
          ORDER BY s.code`,
        [styleIds],
      )
    ).rows as SpecRow[]

  beforeAll(async () => {
    world = await migratedDatabase('seedproto_specs')
    worldFactory = await openFactoryDatabase({ connectionString: world.url(RUNTIME_LOGIN), pool: { max: 4 } })
    const outcome = await seedPracticeWorld(world, worldFactory, { lanes: LANES, now: WORLD_NOW })
    styleIds = outcome.records.filter((record) => record.table === 'Style').map((record) => record.id)
  }, 600_000)

  afterAll(async () => {
    await worldFactory?.close()
    await world?.close()
  }, 60_000)

  it('the products the pack writes: 14 styles, each with its revision 1', async () => {
    expect(styleIds).toHaveLength(14)
    expect((await specs()).map((row) => row.code)).toEqual(Array.from({ length: 14 }, (_, index) => `ST-${String(index + 1).padStart(4, '0')}`))
  })

  it('a product made in sizes: revision 1 holds ONE live spec, APPROVED by Olivia, its base one of the sizes, a value for every size and every point', async () => {
    const sized = (await specs()).filter((row) => row.sizes.length > 0)
    expect(sized.map((row) => row.code)).toEqual(['ST-0001', 'ST-0002', 'ST-0003', 'ST-0004', 'ST-0005', 'ST-0006', 'ST-0014'])
    for (const row of sized) {
      expect(row.specStatus, row.code).toBe('APPROVED')
      expect(row.approvedBy, row.code).toBe('ot.owner@example.com')
      expect(row.sizes, row.code).toContain(row.baseSize)
      expect([...(row.sizesMeasured ?? [])].sort(), row.code).toEqual([...row.sizes].sort())
      expect(row.points, row.code).toBeGreaterThanOrEqual(2)
      expect(row.values, row.code).toBe(row.sizes.length * row.points)
    }
    // Released as before (the spec written while the revision was a DRAFT); the rain over-jacket stays a draft with its approved spec.
    expect(sized.filter((row) => row.revisionStatus === 'RELEASED').map((row) => row.code)).toEqual(['ST-0001', 'ST-0002', 'ST-0003', 'ST-0004', 'ST-0006', 'ST-0014'])
    expect(sized.find((row) => row.code === 'ST-0005')?.revisionStatus).toBe('DRAFT')
  })

  it('a customer\'s made-to-measure suit has no sizes, so no spec (ST-0011 stays the repro of a base size outside the range)', async () => {
    const madeToMeasure = (await specs()).filter((row) => row.sizes.length === 0)
    expect(madeToMeasure.map((row) => row.code)).toEqual(['ST-0007', 'ST-0008', 'ST-0009', 'ST-0010', 'ST-0011', 'ST-0012', 'ST-0013'])
    for (const row of madeToMeasure) expect([row.code, row.specStatus, row.values]).toEqual([row.code, null, 0])
  })

  it('every value is the garment\'s (a GARMENT point), above 0, with its tolerances', async () => {
    const bad = (
      await world.admin.query(
        `SELECT s.code, p.code AS point, v.size FROM "MeasurementSpecValue" v
           JOIN "MeasurementSpec" m ON m.id = v."specId" JOIN "Style" s ON s.id = m."styleId" JOIN "PointOfMeasure" p ON p.id = v."pointOfMeasureId"
          WHERE s.id = ANY($1::uuid[]) AND (p.kind <> 'GARMENT' OR v.nominal <= 0 OR v."toleranceMinus" <= 0 OR v."tolerancePlus" <= 0)`,
        [styleIds],
      )
    ).rows
    expect(bad).toEqual([])
  })

  it('a second run of the same lanes adds nothing and changes nothing', async () => {
    const start = await snapshot(world.url('postgres'))
    const files = (await loadProtoFiles()).filter((file) => LANES.includes(file.name))
    await runProto(worldFactory, { now: new Date(WORLD_NOW.getTime() + 3600_000), files })
    expect(compareSnapshots(start, await snapshot(world.url('postgres')), true).problems).toEqual([])
  })
})
