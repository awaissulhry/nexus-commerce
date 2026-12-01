import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seed as seedCore, type CoreSeed } from '../seed/_core'
import { openFactoryDatabase, type FactoryClient, type FactoryDatabase, type FactoryScope } from './client'
import { RUNTIME_LOGIN } from './roles'
import { seedUuid } from './seeding'
import { migratedDatabase, type MigratedDatabase } from './testing/database'

/**
 * owr-s5-9 (lane owr-, S5 small wave, ADDITIVE; build/briefs/owr-s5-9.md step 1; design chat.js:90 "Voice · 0:06"): a voice note keeps
 * its length — StoredFile.durationSeconds and its CHECK `StoredFile_durationSeconds_voice` (202611300800_files_voice_duration, provisional
 * number) — on a database built from the migrations, through the real login and the scoped client:
 *   - the CHECK     NULL, or an AUDIO file's length of 1 to 120 whole seconds; 0, 121 and -1 refused; any length on a photo, a document
 *                   or a video clip refused — for every login, the owner with every trigger off too (a CHECK is no trigger);
 *   - old rows      a file written without it reads NULL (no default);
 *   - the guards    the office's write after the announce passes factory_stored_file_guard (not a content column); the floor's own
 *                   guard refuses a floor UPDATE of it (factory_stored_file_floor_guard: not in floor_allowed);
 *   - the walls     the floor reads it on its own site's files only (row-level security); owr-s1-25 (the Owner's 2A, 2026-12-01
 *                   23:19): the partner role READS it (SELECT only, no write) on its own party's rows only, as every column it reads;
 *                   another party reads no row; its other hidden columns stay hidden ("permission denied").
 * Files are planted by the owner with triggers off (rows only an upload reaches). The refusals are check_violation (SQLSTATE 23514), a
 * grant's "permission denied". Every name is made up. Written, not run (Owner rule: checks at the end).
 */

const NS = 'owr-s5-9-voice-duration'
const DENIED = /permission denied/
const LENGTH = /StoredFile_durationSeconds_voice|check constraint/
const FLOOR_ONLY = /the floor confirms the upload of its own photos and voice notes/

let db: MigratedDatabase
let factory: FactoryDatabase
let a: CoreSeed

const key = (name: string): string => seedUuid(NS, name)
const companyA = key('company:A')
const siteA = key('site:A1')
const siteB = key('site:B1')
const office = (): FactoryScope => ({ audience: 'office', tenantId: a.tenantId, actorId: a.actorId })
const floorAt = (siteId: string): FactoryScope => ({ audience: 'floor', tenantId: a.tenantId, actorId: randomUUID(), siteId })
const partner = (): FactoryScope => ({ audience: 'partner', tenantId: a.tenantId, actorId: randomUUID(), partyId: randomUUID() })
const as = <T>(scope: FactoryScope, work: (client: FactoryClient) => Promise<T>): Promise<T> => factory.withScope(scope, work)
const run = (scope: FactoryScope, text: string, ...values: unknown[]) => as(scope, (client) => client.$executeRawUnsafe(text, ...values))
const sql = (scope: FactoryScope, text: string, ...values: unknown[]) => as(scope, (client) => client.$queryRawUnsafe<Record<string, unknown>[]>(text, ...values))
const admin = async (text: string, values: unknown[] = []) => (await db.admin.query(text, values)).rows as Record<string, unknown>[]
const lengthOf = async (id: string): Promise<unknown> => (await admin('SELECT "durationSeconds" FROM "StoredFile" WHERE id = $1', [id]))[0]!.durationSeconds
const setLength = (scope: FactoryScope, id: string, value: number | null) => run(scope, 'UPDATE "StoredFile" SET "durationSeconds" = $2 WHERE id = $1::uuid', id, value)
const refusalOf = (work: Promise<unknown>): Promise<string | null> => work.then(() => null, (error: Error) => error.message)

/** The owner, with every trigger (and so every reference check) off for one statement: a row only an upload reaches. */
async function replica(text: string, values: unknown[]): Promise<void> {
  await db.admin.query('BEGIN')
  try {
    await db.admin.query("SET LOCAL session_replication_role = 'replica'")
    await db.admin.query(text, values)
    await db.admin.query('COMMIT')
  } catch (error) {
    await db.admin.query('ROLLBACK')
    throw error
  }
}

/**
 * A file planted by the owner (every NOT NULL column named): by default an AVAILABLE voice note (AUDIO, audio/webm) of company A's work
 * order chat, shared with A1's floor, with no length (as every file before owr-s5-9). `changes` override any column.
 */
async function plantFile(changes: Record<string, unknown> = {}): Promise<string> {
  const id = randomUUID()
  const row: Record<string, unknown> = {
    id,
    tenantId: a.tenantId,
    companyId: companyA,
    recordType: 'WorkOrder',
    recordId: randomUUID(),
    kind: 'AUDIO',
    originalName: 'Made-up voice note.webm',
    contentType: 'audio/webm',
    sizeBytes: 2048,
    sha256: 'b'.repeat(64),
    storeAccountId: key('files:account:r2'),
    storageKey: `t/${a.tenantId}/c/${companyA}/2026/${randomUUID()}`,
    status: 'AVAILABLE',
    availableAt: new Date().toISOString(),
    visibility: ['OFFICE', 'FLOOR'],
    floorSiteId: siteA,
    priced: false,
    ...changes,
  }
  const columns = Object.keys(row).map((column) => `"${column}"`).join(', ')
  await replica(`INSERT INTO "StoredFile" (${columns}) SELECT ${columns} FROM jsonb_populate_record(NULL::"StoredFile", $1::jsonb)`, [JSON.stringify(row)])
  return id
}

beforeAll(async () => {
  db = await migratedDatabase('filesvoiceduration')
  factory = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 4 } })
  a = await seedCore({ db: factory, namespace: NS })
}, 600_000)

afterAll(async () => {
  await factory?.close()
  await db?.close()
}, 60_000)

describe('StoredFile.durationSeconds — a voice note keeps its length (owr-s5-9)', () => {
  it('a file written without it reads NULL: no default, nothing back-filled', async () => {
    const voice = await plantFile()
    const photo = await plantFile({ kind: 'PHOTO', contentType: 'image/jpeg', originalName: 'Made-up photo.jpg' })
    expect(await lengthOf(voice)).toBeNull()
    expect(await lengthOf(photo)).toBeNull()
    const [column] = await admin(`SELECT is_nullable, column_default, data_type FROM information_schema.columns WHERE table_name = 'StoredFile' AND column_name = 'durationSeconds'`)
    expect(column).toEqual({ is_nullable: 'YES', column_default: null, data_type: 'integer' })
  })

  it('the office writes a voice note\'s length once after the announce: 1 to 120 pass factory_stored_file_guard (not content)', async () => {
    const voice = await plantFile({ status: 'PENDING_UPLOAD', availableAt: null })
    expect(await setLength(office(), voice, 6)).toBe(1)
    expect(await lengthOf(voice)).toBe(6)
    for (const edge of [1, 120]) {
      const other = await plantFile()
      expect(await setLength(office(), other, edge), String(edge)).toBe(1)
      expect(await lengthOf(other)).toBe(edge)
    }
  })

  it('the CHECK refuses 0, 121 and -1 seconds, for the office and for the owner with every trigger off', async () => {
    const voice = await plantFile()
    for (const wrong of [0, 121, -1]) {
      expect(await refusalOf(setLength(office(), voice, wrong)), String(wrong)).toMatch(LENGTH)
      await expect(replica('UPDATE "StoredFile" SET "durationSeconds" = $2 WHERE id = $1', [voice, wrong]), String(wrong)).rejects.toThrow(LENGTH)
      await expect(plantFile({ durationSeconds: wrong }), String(wrong)).rejects.toThrow(LENGTH)
    }
    expect(await lengthOf(voice)).toBeNull()
  })

  it('only a voice note (AUDIO) takes a length: a photo, a document and a video clip are refused, by every login', async () => {
    const others = [
      { kind: 'PHOTO', contentType: 'image/jpeg', originalName: 'Made-up photo.jpg' },
      { kind: 'DOCUMENT', contentType: 'application/pdf', originalName: 'Made-up sheet.pdf', visibility: ['OFFICE'], floorSiteId: null },
      // A floor note's clip is a PHOTO file of a video type (floornotes: kind PHOTO, clip): it keeps no length either.
      { kind: 'PHOTO', contentType: 'video/mp4', originalName: 'Made-up clip.mp4' },
    ]
    for (const changes of others) {
      const id = await plantFile(changes)
      expect(await refusalOf(setLength(office(), id, 6)), changes.originalName).toMatch(LENGTH)
      await expect(plantFile({ ...changes, durationSeconds: 6 }), changes.originalName).rejects.toThrow(LENGTH)
      expect(await lengthOf(id)).toBeNull()
    }
    // A voice note planted with its length: the row an upload leaves.
    expect(await lengthOf(await plantFile({ durationSeconds: 6 }))).toBe(6)
  })

  it('the floor reads it on its own site\'s files only; it never writes it (its own guard)', async () => {
    const voice = await plantFile({ durationSeconds: 42 })
    expect(await sql(floorAt(siteA), 'SELECT "durationSeconds" FROM "StoredFile" WHERE id = $1::uuid', voice)).toEqual([{ durationSeconds: 42 }])
    // Another site's floor: the row is not there (row-level security on floorSiteId).
    expect(await sql(floorAt(siteB), 'SELECT "durationSeconds" FROM "StoredFile" WHERE id = $1::uuid', voice)).toEqual([])
    expect(await refusalOf(setLength(floorAt(siteA), voice, 7))).toMatch(FLOOR_ONLY)
    expect(await lengthOf(voice)).toBe(42)
  })

  it('owr-s1-25 (the Owner\'s 2A): the partner reads it on its own party\'s rows only, never writes it; its other hidden columns stay hidden', async () => {
    const partyX = randomUUID()
    const ofX: FactoryScope = { audience: 'partner', tenantId: a.tenantId, actorId: randomUUID(), partyId: partyX }
    const shared = await plantFile({ partyId: partyX, visibility: ['OFFICE', 'PARTNER'], floorSiteId: null, recordType: 'SalesOrder', durationSeconds: 9 })
    const ofOthers = await plantFile({ partyId: randomUUID(), visibility: ['OFFICE', 'PARTNER'], floorSiteId: null, recordType: 'SalesOrder', durationSeconds: 11 })
    const read = 'SELECT id::text AS id, "durationSeconds" FROM "StoredFile" WHERE id = ANY($1::uuid[]) ORDER BY id'
    expect(await sql(ofX, read, [shared, ofOthers])).toEqual([{ id: shared, durationSeconds: 9 }])
    expect(await sql(partner(), read, [shared, ofOthers])).toEqual([])
    // No write: the partner role holds SELECT only.
    expect(await refusalOf(setLength(ofX, shared, 3))).toMatch(DENIED)
    expect(await lengthOf(shared)).toBe(9)
    // Its other hidden columns: as before.
    await expect(sql(ofX, 'SELECT * FROM "StoredFile" LIMIT 1')).rejects.toThrow(DENIED)
    for (const column of ['legalHold', 'floorSiteId', 'createdById', 'deleteAfter']) await expect(sql(ofX, `SELECT "${column}" FROM "StoredFile" LIMIT 1`), column).rejects.toThrow(DENIED)
    const grants = await admin(
      `SELECT grantee, privilege_type FROM information_schema.column_privileges WHERE table_name = 'StoredFile' AND column_name = 'durationSeconds' AND grantee IN ('factory_partner_runtime', 'factory_floor_runtime') ORDER BY grantee, privilege_type`,
    )
    expect(grants.filter((row) => row.grantee === 'factory_partner_runtime').map((row) => row.privilege_type)).toEqual(['SELECT'])
    expect(grants.filter((row) => row.grantee === 'factory_floor_runtime').map((row) => row.privilege_type)).toEqual(['INSERT', 'SELECT', 'UPDATE'])
  })
})
