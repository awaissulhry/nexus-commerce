import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seed as seedAuth } from '../seed/auth'
import { seed as seedCore } from '../seed/_core'
import { compareSnapshots, snapshot, type Snapshot } from '../seed-proto/counts.mts'
import { deleteListOf, loadProtoFiles, runProto } from '../seed-proto/_proto'
import { openFactoryDatabase, type FactoryDatabase } from './client'
import { RUNTIME_LOGIN } from './roles'
import { seedUuid } from './seeding'
import { migratedDatabase, type MigratedDatabase } from './testing/database'

/**
 * owr-b-48 — the data pack's runner on a REAL database (a throwaway PostgreSQL 17 from the migrations; the runtime login, so row-level
 * security is real): the base seed's core and its owner (namespace 'seed', as on a test server), then the pack's files (today: the one
 * example) — the counts check says only growth; a second run adds nothing and changes nothing. Run with
 * `node scripts/factory/run-pg-tests.mjs packages/factory-db/src/seed-proto`.
 */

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
    const outcome = await runProto(factory, { now: NOW, files: await loadProtoFiles() })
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
    const outcome = await runProto(factory, { now: new Date(NOW.getTime() + 3600_000), files: await loadProtoFiles() })
    expect(outcome.records.map((record) => record.key)).toEqual(['project:example'])
    const report = compareSnapshots(afterFirst, await snapshot(db.url('postgres')), true)
    expect(report).toEqual({ growth: [], problems: [], volatile: [] })
  })

  it('the delete list names the row, last written first', async () => {
    const outcome = await runProto(factory, { now: NOW, files: await loadProtoFiles() })
    expect(deleteListOf(outcome.records)).toContain(`| 1 | Project | project:example | ${seedUuid('proto', 'project:example')} | 00-example.ts |`)
  })
})
