import { randomUUID } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seed as seedCore, type CoreSeed } from '../seed/_core'
import { seed as seedFiles } from '../seed/files'
import { openFactoryDatabase, type FactoryClient, type FactoryDatabase, type FactoryScope } from './client'
import { RUNTIME_LOGIN } from './roles'
import { seedUuid } from './seeding'
import { migratedDatabase, type MigratedDatabase } from './testing/database'

/**
 * The trace reports made before FR-1c move to their own record type (…_files_trace_reports_guards), on a database built from
 * the migrations and seeded, through the real login and as the owner. Since FR-1c a trace report file is kept under 'TraceReport'
 * (its one door is the module's route); an older one still hangs on its start record (Lot, Hide, Bundle, WorkOrder, GarmentSerial,
 * Shipment), where the generic files routes reach it. The migration moves exactly the files BOTH audit rows of their report name
 * (the start record's `inventory.traceReport` row with after.fileId, the file's own row with after.documentType TRACE_REPORT), on
 * the same start record, with nothing else changed; with none it changes nothing, and a second run changes nothing. The content
 * guard lets that one move pass and no other: the runtime may not make it, and the owner may not make another.
 */

const NS = 'fr1c-trace-files'
const TRACE = 'inventory.traceReport'

let db: MigratedDatabase
let factory: FactoryDatabase
let a: CoreSeed

const companyA = seedUuid(NS, 'company:A')
const officeFile = seedUuid(NS, 'files:office')
const office = (): FactoryScope => ({ audience: 'office', tenantId: a.tenantId, actorId: a.actorId })
const as = <T>(scope: FactoryScope, work: (client: FactoryClient) => Promise<T>): Promise<T> => factory.withScope(scope, work)
const run = (scope: FactoryScope, text: string, ...values: unknown[]) => as(scope, (client) => client.$executeRawUnsafe(text, ...values))
const admin = async (text: string, values: unknown[] = []) => (await db.admin.query(text, values)).rows as Record<string, unknown>[]
const COPY = `INSERT INTO "StoredFile" SELECT * FROM jsonb_populate_record(NULL::"StoredFile", (SELECT to_jsonb(r) || $1::jsonb FROM "StoredFile" r WHERE r.id = $2::uuid))`

/** The whole migration, found by its name whatever its timestamp (the lead may renumber it when it lands); run as the owner. */
function migration(): string {
  const migrations = new URL('../prisma/migrations/', import.meta.url)
  const folder = readdirSync(migrations).find((name) => name.endsWith('_files_trace_reports_guards'))
  expect(folder).toBeDefined()
  return readFileSync(new URL(`${folder}/migration.sql`, migrations), 'utf8')
}
const migrate = async (): Promise<void> => {
  await db.admin.query(migration())
}

/** Every file as it is now, by id. */
async function files(): Promise<Map<string, Record<string, unknown>>> {
  const rows = await admin(`SELECT id::text AS id, to_jsonb(f) AS row FROM "StoredFile" f`)
  return new Map(rows.map((row) => [row.id as string, row.row as Record<string, unknown>]))
}
/** The audit log, whole: how many rows and a digest of every one. */
const auditLog = async () => (await admin(`SELECT count(*)::int AS n, md5(coalesce(string_agg(to_jsonb(l)::text, ',' ORDER BY l.id), '')) AS digest FROM "AuditLog" l`))[0]
const fileOf = async (id: string) => (await admin(`SELECT to_jsonb(f) AS row FROM "StoredFile" f WHERE f.id = $1::uuid`, [id]))[0]!.row as Record<string, unknown>

async function audit(action: string, recordType: string, recordId: string, after: Record<string, unknown>): Promise<void> {
  await admin(
    `INSERT INTO "AuditLog" (id, "tenantId", "companyId", audience, "actorId", action, "recordType", "recordId", after, "requestId")
     VALUES ($1::uuid, $2::uuid, $3::uuid, 'OFFICE', $4::uuid, $5, $6, $7::uuid, $8::jsonb, 'fr1c-trace-files')`,
    [randomUUID(), a.tenantId, companyA, a.actorId, action, recordType, recordId, JSON.stringify(after)],
  )
}

interface Marks {
  /** The start record's row that names the file: on the file's own record unless given; none when false. */
  readonly start?: { readonly recordType?: string; readonly recordId?: string; readonly action?: string } | false
  /** The file's own row: TRACE_REPORT unless given; none when false. */
  readonly own?: { readonly documentType?: string; readonly action?: string } | false
}
/** A report file of `recordType` `recordId` (a copy of the seeded office document, as the API made one), with its audit rows. */
async function report(recordType: string, recordId: string, marks: Marks = {}): Promise<string> {
  const id = randomUUID()
  const row = { id, recordType, recordId, originalName: `Trace report ${id.slice(0, 8)}.pdf`, storageKey: `t/${a.tenantId}/c/${companyA}/2026/${randomUUID()}` }
  expect(await run(office(), COPY, JSON.stringify(row), officeFile)).toBe(1)
  if (marks.start !== false) {
    const start = marks.start ?? {}
    await audit(start.action ?? TRACE, start.recordType ?? recordType, start.recordId ?? recordId, { fileId: id, startCode: 'T-START-1', counts: { nodes: 3 } })
  }
  if (marks.own !== false) {
    const own = marks.own ?? {}
    await audit(own.action ?? TRACE, 'StoredFile', id, { id, recordType, recordId, documentType: own.documentType ?? 'TRACE_REPORT', number: 'T-START-1', language: 'it' })
  }
  return id
}

beforeAll(async () => {
  db = await migratedDatabase('filestracereports')
  factory = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 4 } })
  a = await seedCore({ db: factory, namespace: NS })
  await seedFiles({ db: factory, namespace: NS })
}, 300_000)

afterAll(async () => {
  await factory?.close()
  await db?.close()
}, 60_000)

describe('the trace reports made before FR-1c (…_files_trace_reports_guards)', () => {
  it('with no old report it changes nothing', async () => {
    const before = await files()
    const log = await auditLog()
    await migrate()
    expect(await files()).toEqual(before)
    expect(await auditLog()).toEqual(log)
  })

  it('moves exactly the files both audit rows of a report name, to TraceReport on the same start record; nothing else changes', async () => {
    const lot = randomUUID()
    const workOrder = randomUUID()
    const shipment = randomUUID()
    const moved = [await report('Lot', lot), await report('WorkOrder', workOrder), await report('Shipment', shipment)]
    const stays = [
      // Only one of the two rows.
      await report('Lot', lot, { own: false }),
      await report('Lot', lot, { start: false }),
      // The start row names it from another record; the file's own row is of another document; another action wrote them.
      await report('Lot', lot, { start: { recordId: randomUUID() } }),
      await report('Lot', lot, { own: { documentType: 'LOT_LABEL' } }),
      await report('Lot', lot, { start: { action: 'inventory.lots.label' }, own: { action: 'inventory.lots.label' } }),
      // Not a start record type.
      await report('Company', companyA),
      // Made after FR-1c: already on its own record type.
      await report('TraceReport', lot, { start: { recordType: 'Lot' } }),
    ]
    const before = await files()
    const log = await auditLog()

    await migrate()

    const after = await files()
    expect([...after.keys()].sort()).toEqual([...before.keys()].sort())
    for (const id of moved) {
      const was = before.get(id)!
      const now = after.get(id)!
      expect(now.recordType).toBe('TraceReport')
      expect(now.recordId).toBe(was.recordId)
      expect(now.version).toBe((was.version as number) + 1)
      expect({ ...now, recordType: was.recordType, version: was.version, updatedAt: was.updatedAt }).toEqual(was)
    }
    // Every other file, the seeded ones and the look-alikes, as it was.
    for (const [id, was] of before) if (!moved.includes(id)) expect(after.get(id)).toEqual(was)
    for (const id of stays) expect(after.get(id)).toEqual(before.get(id))
    // No audit row written or changed; every StoredFile trigger still on.
    expect(await auditLog()).toEqual(log)
    expect(await admin(`SELECT tgname FROM pg_trigger WHERE tgrelid = '"StoredFile"'::regclass AND NOT tgisinternal AND tgenabled = 'D'`)).toEqual([])
  })

  it('a second run changes nothing', async () => {
    const before = await files()
    const log = await auditLog()
    await migrate()
    expect(await files()).toEqual(before)
    expect(await auditLog()).toEqual(log)
  })

  it('the guard lets that one move pass and no other: not by the runtime, not elsewhere, not with anything else changed, not back', async () => {
    const lot = randomUUID()
    const old = await report('Lot', lot)
    const unnamed = await report('Lot', lot, { own: false })
    const was = await fileOf(old)
    const refused = /never changes/
    // The office (the runtime role) may not make it, even for a file both rows name.
    await expect(run(office(), `UPDATE "StoredFile" SET "recordType" = 'TraceReport', version = version + 1 WHERE id = $1::uuid`, old)).rejects.toThrow(refused)
    // The owner: not to another record type, not to another record, not without the version, not with anything else changed.
    await expect(admin(`UPDATE "StoredFile" SET "recordType" = 'Shipment', version = version + 1 WHERE id = $1::uuid`, [old])).rejects.toThrow(refused)
    await expect(admin(`UPDATE "StoredFile" SET "recordType" = 'TraceReport', "recordId" = $2::uuid, version = version + 1 WHERE id = $1::uuid`, [old, randomUUID()])).rejects.toThrow(refused)
    await expect(admin(`UPDATE "StoredFile" SET "recordType" = 'TraceReport' WHERE id = $1::uuid`, [old])).rejects.toThrow(refused)
    await expect(admin(`UPDATE "StoredFile" SET "recordType" = 'TraceReport', "originalName" = 'Renamed.pdf', version = version + 1 WHERE id = $1::uuid`, [old])).rejects.toThrow(refused)
    // Not a file only one row names.
    await expect(admin(`UPDATE "StoredFile" SET "recordType" = 'TraceReport', version = version + 1 WHERE id = $1::uuid`, [unnamed])).rejects.toThrow(refused)
    expect(await fileOf(old)).toEqual(was)

    // The migration moves it; nothing moves it back.
    await migrate()
    expect(await fileOf(old)).toMatchObject({ recordType: 'TraceReport', recordId: lot, version: (was.version as number) + 1 })
    expect(await fileOf(unnamed)).toMatchObject({ recordType: 'Lot', recordId: lot })
    await expect(admin(`UPDATE "StoredFile" SET "recordType" = 'Lot', version = version + 1 WHERE id = $1::uuid`, [old])).rejects.toThrow(refused)
  })
})
