import { createHash, randomBytes } from 'node:crypto'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { openFactoryDatabase, RUNTIME_LOGIN, type FactoryDatabase } from '@nexus/factory-db'
import { migratedDatabase, type MigratedDatabase } from '@nexus/factory-db/testing'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant } from '@nexus/factory-domain/core/permissions'
import { localFileStore, type LocalFileStore } from '../../adapters/local-files/local'
import { buildApp } from '../../core/app'
import { callerFor } from '../../core/command'
import { testAuthenticator, type SessionContext } from '../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../env'
import { createGateway, ProviderError } from '../gateway/gateway'
import { useGateway } from '../gateway/service'
import { systemContext } from '../outbox/system'
import { testRedis, type TestRedis } from '../outbox/testing'
import { createSecretsService } from '../secrets/envelope'
import { localKeyProvider } from '../secrets/local'
import { useThreadRecords } from '../threads/records'
import { sweepDeleted, SWEEP } from './gone'
import { createFilesRuntime, processFiles, useFiles } from './service'
import { encodeJpeg } from './thumbs/codec/jpeg-encode'
import { smallKeyOf } from './thumbs/small'
import { makeStrippedCopy } from './thumbs/strip-copy'

/**
 * A deleted file is gone from the store too (gone.ts): the file, its stripped copy and its small preview, at once or by the nightly
 * sweep. A throwaway PostgreSQL 17 database from the migrations (row-level security and the files guards are real), the local file store
 * behind the real gateway; the store refuses to remove what a test names. Made-up pictures.
 */

let db: MigratedDatabase
let database: FactoryDatabase
let app: FastifyInstance
let redis: TestRedis
let localRoot: string
/** What the store does not remove: a key, or everything ('all'). */
const refuses = new Set<string>()
/** Runs once, as the store has taken the next copy of a picture. */
let afterPut: (() => Promise<void>) | null = null
let asked = 0

const tenant = newId()
const company = newId()
const party = newId()
const user = newId()
const quote = newId()
const store = newId()

const grant = (permissions: Grant['permissions']): Grant => ({ permissions, companies: 'all', sites: 'all', parties: 'all' })
const SESSIONS: Record<string, SessionContext> = {
  admin: { audience: 'office', tenantId: tenant, actorId: user, grants: [grant(['files.read', 'files.upload', 'files.manage', 'files.delete', 'quotes.view'])] },
}

type Json = Record<string, any>
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await db.admin.query(sql, values)).rows as T[]
const call = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: unknown) => app.inject({ method, url, headers: { 'x-test-session': 'admin' }, ...(payload === undefined ? {} : { payload: payload as object }) })
const sha256 = (body: Uint8Array): string => createHash('sha256').update(body).digest('hex')
const system = () => callerFor(database, systemContext(tenant, newId()))
const inStore = (key: string): boolean => existsSync(join(localRoot, key))
const markers = (fileId: string) => admin<{ after: Json }>(`SELECT after FROM "AuditLog" WHERE "recordId" = $1 AND action = 'files.contentRemoved'`, [fileId])
/** A night `hours` from now, with what it logged. */
async function night(hours = 2) {
  const lines: string[] = []
  const log = { info: (fields: object, message: string) => void lines.push(JSON.stringify([fields, message])), warn() {}, error: (fields: object, message: string) => void lines.push(`ERROR ${message}: ${String((fields as { err?: unknown }).err)}`) }
  asked = 0
  const counts = await sweepDeleted({ database, log: log as never, clock: { now: () => new Date(Date.now() + hours * 3_600_000) } })
  return { counts, lines, asked }
}

let shade = 0
/** A picture of its own, announced; `put` sends its bytes. */
async function announced() {
  const data = new Uint8ClampedArray(400 * 300 * 3).fill((shade += 7) % 256)
  const body = encodeJpeg({ width: 400, height: 300, channels: 3, data }, 90)
  const answer = await call('POST', '/files', { companyId: company, recordType: 'Quote', recordId: quote, kind: 'PHOTO', originalName: 'made-up-name.jpg', contentType: 'image/jpeg', sizeBytes: body.length, sha256: sha256(body) })
  expect(answer.statusCode, answer.body).toBe(201)
  const { file, upload } = answer.json() as { file: { id: string }; upload: { url: string; headers: Record<string, string> } }
  return { id: file.id, put: async () => expect((await app.inject({ method: 'PUT', url: upload.url, headers: upload.headers, payload: Buffer.from(body) })).statusCode).toBe(200) }
}
/** … uploaded and confirmed. */
async function uploaded(): Promise<string> {
  const { id, put } = await announced()
  await put()
  expect((await call('POST', `/files/${id}/complete`)).statusCode).toBe(200)
  return id
}
/** … with its copies, and the keys of all three. */
async function picture() {
  const id = await uploaded()
  expect((await makeStrippedCopy(processFiles(), system(), id)).outcome).toBe('made')
  const [row] = await admin<{ storageKey: string; thumbnailKey: string }>('SELECT "storageKey", "thumbnailKey" FROM "StoredFile" WHERE id = $1', [id])
  const keys = [row!.storageKey, row!.thumbnailKey, smallKeyOf(row!.thumbnailKey)] as const
  expect(keys.map(inStore)).toEqual([true, true, true])
  return { id, keys }
}
/** DELETED by whatever deleted it, with nothing taken from the store (as every delete before this job left it). */
const deletedOnly = (id: string) => admin(`UPDATE "StoredFile" SET status = 'DELETED', "deletedAt" = now() WHERE id = $1`, [id])

beforeAll(async () => {
  useThreadRecords({ Quote: async (_client, id) => (id === quote ? { companyId: company, siteId: null, partyId: party } : null) })
  db = await migratedDatabase('files_gone')
  database = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 6 } })
  redis = testRedis()
  localRoot = mkdtempSync(join(tmpdir(), 'factory-files-gone-test-'))
  await admin('INSERT INTO "Tenant" (id, slug, name) VALUES ($1, $2, $2)', [tenant, 'files-gone'])
  await admin(`INSERT INTO "Company" (id, "tenantId", code, "legalName") VALUES ($1, $2, 'FGO', 'Made-up Pictures S.r.l.')`, [company, tenant])
  await admin(`INSERT INTO "Party" (id, "tenantId", "companyId", code, kind, "legalName", roles) VALUES ($1, $2, NULL, 'ALPHA', 'ORGANISATION', 'Brand Alpha', '{CUSTOMER}')`, [party, tenant])
  await admin(`INSERT INTO "IntegrationAccount" (id, "tenantId", provider, code, label, mode, "rateLimitPerMinute", "rateLimitBurst") VALUES ($1, $2, 'R2', 'files', 'Files', 'FAKE', 6000, 1000)`, [store, tenant])
  const secrets = createSecretsService({ providers: [localKeyProvider({ masterKey: randomBytes(32), environment: 'test' })] })
  const gateway = createGateway({ environment: 'test', redis: redis.connect(), prefix: redis.prefix, secrets, sleep: async () => {}, log: { info() {}, warn() {}, error() {} } })
  useGateway(gateway)
  const local = localFileStore({ root: localRoot, environment: 'test' })
  const watched: LocalFileStore = {
    ...local,
    async remove(at, key) {
      asked++
      if (refuses.has('all') || refuses.has(key)) throw new ProviderError('The store did not remove it (made up).', { httpStatus: 503, retryable: false })
      await local.remove(at, key)
    },
    async put(at, target) {
      await local.put(at, target)
      const then = afterPut
      afterPut = null
      await then?.()
    },
  }
  useFiles(createFilesRuntime({ gateway, local: watched }))
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database, routesRoot: fileURLToPath(new URL('../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null) },
  )
}, 600_000)

beforeEach(() => {
  refuses.clear()
})

afterAll(async () => {
  useThreadRecords(undefined)
  useFiles(undefined)
  useGateway(undefined)
  await app?.close()
  await redis?.cleanup()
  await database?.close()
  await db?.close()
  if (localRoot) rmSync(localRoot, { recursive: true, force: true })
}, 60_000)

describe('a deleted picture is gone', () => {
  it('at once: the file, its stripped copy and its small preview; the audit says so, and no sweep asks the store again', async () => {
    const { id, keys } = await picture()
    expect((await call('DELETE', `/files/${id}`)).statusCode).toBe(200)
    expect(keys.map(inStore)).toEqual([false, false, false])
    expect(await markers(id)).toEqual([{ after: { objects: 3 } }])
    expect(await night()).toMatchObject({ counts: { files: 0, copies: 0, left: 0, failed: 0 }, asked: 0, lines: [] })
  })

  it('one the store does not remove: the delete holds, the ledger has the failure, and the next night takes it, with a count and no name in the log', async () => {
    const { id, keys } = await picture()
    refuses.add(keys[2])
    expect((await call('DELETE', `/files/${id}`)).statusCode).toBe(200)
    expect(keys.map(inStore)).toEqual([false, false, true])
    expect(await markers(id)).toEqual([])
    const failed = await admin(`SELECT status::text AS status FROM "IntegrationCall" WHERE operation = 'files.delete' AND "requestSummary"->>'key' = $1`, [keys[2]])
    expect(failed).toEqual([{ status: 'FAILED' }])
    // Not within the hour (the delete may be at work); it fails once more; then it goes.
    expect((await night(0)).asked).toBe(0)
    expect((await night(2)).counts).toEqual({ unconfirmed: 0, files: 0, copies: 0, left: 1, failed: 0 })
    refuses.clear()
    const taken = await night(26)
    expect(taken.counts).toEqual({ unconfirmed: 0, files: 1, copies: 0, left: 0, failed: 0 })
    expect(keys.map(inStore)).toEqual([false, false, false])
    expect(taken.lines).toHaveLength(1)
    expect(taken.lines[0]).toMatch(/"files":1/)
    expect(taken.lines[0]).not.toMatch(new RegExp(`made-up-name|${id}|${keys.map((key) => key.split('/').at(-1)).join('|')}`))
    expect(await night(50)).toMatchObject({ asked: 0, lines: [] })
  })

  it('deleted while it was still being uploaded: nobody says it is gone before the upload can no longer arrive, and the night takes it', async () => {
    const { id, put } = await announced()
    const [row] = await admin<{ key: string }>('SELECT "storageKey" AS key FROM "StoredFile" WHERE id = $1', [id])
    expect((await call('DELETE', `/files/${id}`)).statusCode).toBe(200)
    expect(await markers(id)).toEqual([])
    await put()
    expect(inStore(row!.key)).toBe(true)
    expect((await night()).counts).toEqual({ unconfirmed: 0, files: 1, copies: 0, left: 0, failed: 0 })
    expect(inStore(row!.key)).toBe(false)
    expect(await markers(id)).toEqual([{ after: { objects: 1 } }])
  })

  it('whoever deleted it, also long ago: the sweep takes what was left', async () => {
    const [one, two] = [await picture(), await picture()]
    for (const { id } of [one, two]) await deletedOnly(id)
    expect((await night()).counts).toEqual({ unconfirmed: 0, files: 2, copies: 0, left: 0, failed: 0 })
    expect([...one.keys, ...two.keys].map(inStore)).toEqual(Array(6).fill(false))
    expect([await markers(one.id), await markers(two.id)]).toEqual([[{ after: { objects: 3 } }], [{ after: { objects: 3 } }]])
  })

  it('never a file in use, one taken out of its record that can be put back, or one on legal hold', async () => {
    const [used, removed, held] = [await picture(), await picture(), await picture()]
    await admin(`UPDATE "StoredFile" SET status = 'REMOVED' WHERE id = $1`, [removed.id])
    // The database refuses to delete a held file; one that is both is made up, past its guards.
    await admin('ALTER TABLE "StoredFile" DISABLE TRIGGER USER')
    await admin(`UPDATE "StoredFile" SET status = 'DELETED', "deletedAt" = now(), "legalHold" = true WHERE id = $1`, [held.id])
    await admin('ALTER TABLE "StoredFile" ENABLE TRIGGER USER')
    expect(await night()).toMatchObject({ counts: { files: 0, copies: 0, left: 0, failed: 0 }, asked: 0 })
    expect([...used.keys, ...removed.keys, ...held.keys].map(inStore)).toEqual(Array(9).fill(true))
  })

  it('deleted while its copy was being made: a copy no file names, and the store did not remove, goes the next night', async () => {
    const id = await uploaded()
    const before = new Set((await admin<{ key: string }>(`SELECT "requestSummary"->>'key' AS key FROM "IntegrationCall" WHERE operation = 'files.put'`)).map(({ key }) => key))
    afterPut = async () => {
      expect((await call('DELETE', `/files/${id}`)).statusCode).toBe(200)
      refuses.add('all')
    }
    expect((await makeStrippedCopy(processFiles(), system(), id)).outcome).toBe('not_available')
    const copies = (await admin<{ key: string }>(`SELECT "requestSummary"->>'key' AS key FROM "IntegrationCall" WHERE operation = 'files.put'`)).map(({ key }) => key).filter((key) => !before.has(key))
    expect(copies.map(inStore)).toEqual([true, true])
    refuses.clear()
    expect((await night()).counts).toEqual({ unconfirmed: 0, files: 0, copies: 2, left: 0, failed: 0 })
    expect(copies.map(inStore)).toEqual([false, false])
    expect((await night(26)).asked).toBe(0)
  })

  it('the small preview of a picture in use stays, also when the ledger holds a removal of it that failed', async () => {
    const { keys } = await picture()
    refuses.add(keys[2])
    await expect(processFiles().storage.remove(system(), store, { key: keys[2], legalHold: false, retainUntil: null }, new Date())).rejects.toThrow()
    refuses.clear()
    expect(await night()).toMatchObject({ counts: { files: 0, copies: 0, left: 0, failed: 0 }, asked: 0 })
    expect(keys.map(inStore)).toEqual([true, true, true])
  })

  it('a file the store never gives up does not stand in the way of those after it', async () => {
    const [stuck, after] = [await picture(), await picture()]
    for (const { id } of [stuck, after]) await deletedOnly(id)
    for (const key of stuck.keys) refuses.add(key)
    expect((await night()).counts).toEqual({ unconfirmed: 0, files: 1, copies: 0, left: 1, failed: 0 })
    expect([...stuck.keys, ...after.keys].map(inStore)).toEqual([true, true, true, false, false, false])
    refuses.clear()
    expect((await night(26)).counts).toEqual({ unconfirmed: 0, files: 1, copies: 0, left: 0, failed: 0 })
  })

  it('a store that is down is left alone after a few tries, and everything goes the next night', async () => {
    const all = [await picture(), await picture(), await picture(), await picture()]
    for (const { id } of all) await deletedOnly(id)
    refuses.add('all')
    const down = await night()
    expect(down.counts).toEqual({ unconfirmed: 0, files: 0, copies: 0, left: 4, failed: 0 })
    expect(down.asked).toBe(SWEEP.failures)
    refuses.clear()
    expect((await night(26)).counts).toMatchObject({ files: 4, left: 0, failed: 0 })
    expect(all.flatMap(({ keys }) => keys).map(inStore)).toEqual(Array(12).fill(false))
  })

  // Last: what stays announced here would be given up in the nights of the tests above.
  it('announced and never confirmed: after a day it is deleted and its bytes go, whoever sent them; a fresh one, one in parts and one on hold stay', async () => {
    const sentOnly = async () => {
      const { id, put } = await announced()
      await put()
      const [row] = await admin<{ storageKey: string }>('SELECT "storageKey" FROM "StoredFile" WHERE id = $1', [id])
      return { id, key: row!.storageKey }
    }
    const [sent, fresh, held, parts] = [await sentOnly(), await sentOnly(), await sentOnly(), await sentOnly()]
    for (const one of [sent, fresh, held, parts]) expect(inStore(one.key)).toBe(true)
    await admin('SET session_replication_role = replica')
    await admin(`UPDATE "StoredFile" SET "createdAt" = "createdAt" - interval '25 hours' WHERE id = ANY($1::uuid[])`, [[sent.id, held.id, parts.id]])
    await admin(`UPDATE "StoredFile" SET "legalHold" = true WHERE id = $1`, [held.id])
    await admin(`INSERT INTO "FileUploadSession" (id, "tenantId", "fileId", "uploadId", "partSizeBytes", "expiresAt", "updatedAt") VALUES ($1, $2, $3, 'made-up', 5242880, now() + interval '1 day', now())`, [newId(), tenant, parts.id])
    await admin('SET session_replication_role = DEFAULT')
    expect((await night(0)).counts).toMatchObject({ unconfirmed: 1 })
    expect(inStore(sent.key)).toBe(false)
    for (const one of [fresh, held, parts]) expect(inStore(one.key)).toBe(true)
    const [row] = await admin<{ status: string; reason: string }>(`SELECT f.status::text AS status, a.reason FROM "StoredFile" f JOIN "AuditLog" a ON a."recordId" = f.id AND a.action = 'files.delete' WHERE f.id = $1`, [sent.id])
    expect(row).toEqual({ status: 'DELETED', reason: 'The upload was announced and never confirmed.' })
    // The next night says that it is gone, and finds nothing more to give up.
    expect((await night(2)).counts).toMatchObject({ unconfirmed: 0 })
    expect(await markers(sent.id)).toHaveLength(1)
  })
})
