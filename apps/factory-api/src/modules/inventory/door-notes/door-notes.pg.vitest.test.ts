import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Permission } from '@nexus/factory-domain/core/permissions'
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedFiles } from '../../../../../../packages/factory-db/seed/files'
import { seed as seedNumbering } from '../../../../../../packages/factory-db/seed/numbering'
import { seed as seedProduction } from '../../../../../../packages/factory-db/seed/production'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { startHarness, type Harness } from '../../../platform/auth/sessions/testing/harness'

/**
 * "Written at the door": who receives writes what they cannot add; who may takes the goods in from it, with one press and its way back; the
 * walls: the phone's own plant, one's own note, no new right, no worker's name while the plant's gate is closed, nothing for the floor's own
 * database role. A throwaway PostgreSQL 17 database. Every name and number is made up.
 */
let h: Harness
let app: FastifyInstance
const idOf = (key: string) => seedUuid('door', key)
const A = { tenant: idOf('tenant'), companyA: idOf('company:A'), siteA1: idOf('site:A1'), worker: idOf('worker:w1') }
let otherSite = ''
let worker = ''
let secondWorker = ''
const RECEIVE: Permission[] = ['inventory.receive', 'inventory.stock.view', 'inventory.locations.view']
const PEOPLE: Record<string, readonly Permission[]> = {
  owner: [...RECEIVE, 'inventory.reverse', 'inventory.unplanned.decide', 'parties.view', 'parties.manage', 'product.materials.view', 'product.materials.manage', 'home.view', 'tasks.manage', 'threads.read'],
  /** Decides, adds neither a supplier nor a material. */
  warehouse: [...RECEIVE, 'inventory.reverse', 'inventory.unplanned.decide', 'home.view', 'tasks.manage'],
  operator: RECEIVE,
  viewer: ['inventory.stock.view'],
}
const IDS: Record<string, string> = Object.fromEntries(Object.keys(PEOPLE).map((key) => [key, newId()]))
const SESSIONS: Record<string, SessionContext> = {}
type Json = Record<string, any>
const admin = async (sql: string, values: unknown[] = []): Promise<Json[]> => (await h.db.admin.query(sql, values)).rows as Json[]
const run = randomBytes(4).toString('hex')
let counter = 0
const call = (session: string, method: 'GET' | 'POST', url: string, payload?: unknown, key = `door-${run}-${++counter}`) => app.inject({ method, url, headers: { 'x-test-session': session, 'idempotency-key': key }, ...(payload === undefined ? {} : { payload: payload as object }) })
async function ok(session: string, method: 'GET' | 'POST', url: string, payload?: unknown, status = 200): Promise<Json> {
  const response = await call(session, method, url, payload)
  expect(response.statusCode, response.body).toBe(status)
  return response.json() as Json
}
async function refused(session: string, method: 'GET' | 'POST', url: string, payload: unknown, status: number): Promise<Json> {
  const response = await call(session, method, url, payload)
  expect(response.statusCode, response.body).toBe(status)
  return (response.json() as Json).error
}
const NOTES = '/inventory/door-notes'
const WORDS = { supplierName: '  Conceria   del Lago ', lines: [{ name: 'Pelle rossa', kind: 'LEATHER', uom: 'FT2', quantity: '90', hides: 2 }, { name: 'Cosa strana', quantity: '4' }], paper: '12' }
const taskOf = async (noteId: string) => (await admin(`SELECT t.status::text AS status, t."assigneeId", t.title, t.description FROM "Task" t JOIN "DoorNote" n ON n."taskId" = t.id WHERE n.id = $1`, [noteId]))[0]!
const count = async (table: 'Party' | 'Item' | 'GoodsReceipt' | 'StockMove') => Number((await admin(`SELECT count(*) AS n FROM "${table}" WHERE "tenantId" = $1`, [A.tenant]))[0]!.n)

beforeAll(async () => {
  h = await startHarness('door')
  await seedCore({ db: h.database, namespace: 'door' })
  await seedProduction({ db: h.database, namespace: 'door' })
  await seedNumbering({ db: h.database, namespace: 'door' })
  await seedFiles({ db: h.database, namespace: 'door' })
  for (const [key, permissions] of Object.entries(PEOPLE)) {
    const roleId = newId()
    await admin(`INSERT INTO "User" (id, "tenantId", email, "displayName", status) VALUES ($1, $2, $3, $4, 'ACTIVE')`, [IDS[key], A.tenant, `${key}-${run}@example.com`, `Seed ${key}`])
    await admin(`INSERT INTO "Role" (id, "tenantId", key, name, permissions, grains) VALUES ($1, $2, $3, $4, $5, '{}')`, [roleId, A.tenant, `custom.door_${key}`, key, permissions])
    await admin(`INSERT INTO "RoleAssignment" (id, "tenantId", "userId", "roleId", "allCompanies", "companyIds", "siteIds", "validFrom") VALUES ($1, $2, $3, $4, true, '{}', '{}', '2020-01-01')`, [newId(), A.tenant, IDS[key], roleId])
    SESSIONS[key] = { audience: 'office', tenantId: A.tenant, actorId: IDS[key]!, grants: [{ permissions: [...permissions], companies: 'all', sites: 'all', parties: 'all' }] }
  }
  otherSite = (await admin(`SELECT id FROM "Site" WHERE "tenantId" = $1 AND id <> $2 ORDER BY code LIMIT 1`, [A.tenant, A.siteA1]))[0]!.id
  ;[worker, secondWorker] = (await admin(`SELECT id FROM "Worker" WHERE "tenantId" = $1 ORDER BY id LIMIT 2`, [A.tenant])).map((row) => row.id as string) as [string, string]
  const phone = (actorId: string, siteId: string): SessionContext => ({ audience: 'floor', tenantId: A.tenant, siteId, actorId, deviceId: newId(), grants: [{ permissions: ['inventory.receive'], companies: 'all', sites: [siteId], parties: 'all' }] }) as SessionContext
  Object.assign(SESSIONS, { phone: phone(worker, A.siteA1), colleague: phone(secondWorker, A.siteA1), elsewhere: phone(worker, otherSite) })
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database: h.database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null) },
  )
}, 900_000)
afterAll(async () => {
  await app?.close()
  await h?.close()
}, 60_000)

describe('written at the door', () => {
  let noteId = ''
  it('is only words: no supplier, no material, no receipt, no stock; who may add both is asked', async () => {
    const before = [await count('Party'), await count('Item'), await count('GoodsReceipt'), await count('StockMove')]
    const done = await ok('operator', 'POST', NOTES, { siteId: A.siteA1, ...WORDS }, 201)
    noteId = done.note.id
    expect(done).toMatchObject({ asked: expect.any(String), note: { status: 'WAITING', supplier: { id: null, name: 'Conceria del Lago' }, by: 'Seed operator', mine: true, may: { use: false, close: false }, lines: [{ name: 'Pelle rossa', kind: 'LEATHER', hides: 2 }, { name: 'Cosa strana', kind: null, uom: null }] } })
    expect([await count('Party'), await count('Item'), await count('GoodsReceipt'), await count('StockMove')]).toEqual(before)
    const task = await taskOf(noteId)
    expect(task).toMatchObject({ status: 'OPEN', title: expect.stringContaining('Conceria del Lago') })
    expect(task.assigneeId).not.toBe(IDS.warehouse)
    expect(task.assigneeId).not.toBe(IDS.operator)
  })

  it('is taken in from the same window with one press; the note names the delivery, its task is done; Undo gives the note back', async () => {
    const seen = (await ok('owner', 'GET', `${NOTES}/${noteId}`)).note
    expect(seen.may).toEqual({ use: true, close: true })
    const take = { siteId: A.siteA1, doorNoteId: noteId, keep: true, newSupplier: { name: seen.supplier.name }, lines: [{ newItem: { name: 'Pelle rossa', kind: 'LEATHER', uom: 'FT2' }, quantity: '90', hideCount: 2 }, { newItem: { name: 'Cosa strana', kind: 'HARDWARE', uom: 'PCS' }, quantity: '4' }] }
    const done = await ok('owner', 'POST', '/inventory/deliveries/without-order', take, 201)
    expect((await ok('owner', 'GET', `${NOTES}/${noteId}`)).note).toMatchObject({ status: 'USED', receipt: { id: done.receipt.id }, may: { use: false, close: false } })
    expect((await taskOf(noteId)).status).toBe('DONE')
    // The same note never brings the same goods twice; nothing of the second press stays.
    const receipts = await count('GoodsReceipt')
    await refused('owner', 'POST', '/inventory/deliveries/without-order', take, 409)
    expect(await count('GoodsReceipt')).toBe(receipts)

    await ok('owner', 'POST', `/inventory/deliveries/${done.receipt.id}/back`, {})
    expect((await ok('owner', 'GET', `${NOTES}/${noteId}`)).note).toMatchObject({ status: 'WAITING', receipt: null, endedAt: null })
    expect((await taskOf(noteId)).status).toBe('OPEN')
  })

  it('"not ours" closes it with a word; it stays, with who and when, and is not in the list of what waits', async () => {
    const { version } = (await ok('warehouse', 'GET', `${NOTES}/${noteId}`)).note
    await refused('operator', 'POST', `${NOTES}/${noteId}/close`, { version, word: 'x' }, 403)
    await refused('warehouse', 'POST', `${NOTES}/${noteId}/close`, { version: version + 5, word: 'x' }, 409)
    const closed = await ok('warehouse', 'POST', `${NOTES}/${noteId}/close`, { version, word: 'For the neighbour (made-up).' })
    expect(closed.note).toMatchObject({ status: 'SENT_BACK', endedWord: 'For the neighbour (made-up).', endedAt: expect.any(String), by: 'Seed operator' })
    expect((await taskOf(noteId)).status).toBe('DONE')
    expect((await ok('operator', 'GET', NOTES)).notes.map((note: Json) => note.id)).not.toContain(noteId)
    expect((await ok('operator', 'GET', `${NOTES}?all=true`)).notes.map((note: Json) => note.id)).toContain(noteId)
  })
})

describe('the walls', () => {
  it('a phone writes and reads for its own plant only', async () => {
    const { note } = await ok('phone', 'POST', NOTES, WORDS, 201)
    expect(note).toMatchObject({ site: { id: A.siteA1 }, mine: true, may: { use: false, close: false } })
    expect((await ok('colleague', 'GET', NOTES)).notes.map((row: Json) => row.id)).toContain(note.id)
    expect((await ok('elsewhere', 'GET', NOTES)).notes.map((row: Json) => row.id)).not.toContain(note.id)
    await refused('elsewhere', 'GET', `${NOTES}/${note.id}`, undefined, 404)
    await refused('elsewhere', 'POST', `${NOTES}/${note.id}/back`, { version: note.version }, 404)
    await refused('elsewhere', 'POST', NOTES, { siteId: A.siteA1, ...WORDS }, 404)
    await refused('phone', 'POST', `${NOTES}/${note.id}/close`, { version: note.version, word: 'x' }, 403)
  })

  it('only who wrote it takes it back, and only while it waits', async () => {
    const { note } = await ok('phone', 'POST', NOTES, WORDS, 201)
    await refused('colleague', 'POST', `${NOTES}/${note.id}/back`, { version: note.version }, 403)
    await refused('owner', 'POST', `${NOTES}/${note.id}/back`, { version: note.version }, 403)
    const now = (await ok('phone', 'GET', `${NOTES}/${note.id}`)).note
    expect((await ok('phone', 'POST', `${NOTES}/${note.id}/back`, { version: now.version })).note.status).toBe('TAKEN_BACK')
    await refused('phone', 'POST', `${NOTES}/${note.id}/back`, { version: now.version + 1 }, 409)
  })

  it('a photo of the paper: from who wrote it alone; the office sees it on the note', async () => {
    const { note } = await ok('phone', 'POST', NOTES, WORDS, 201)
    const photo = { originalName: 'paper.jpg', contentType: 'image/jpeg', sizeBytes: 4, sha256: 'a'.repeat(64) }
    await refused('colleague', 'POST', `${NOTES}/${note.id}/photos`, photo, 404)
    await refused('elsewhere', 'POST', `${NOTES}/${note.id}/photos`, photo, 404)
    const { file } = await ok('phone', 'POST', `${NOTES}/${note.id}/photos`, photo, 201)
    expect((await admin(`SELECT "recordType", "recordId", "floorSiteId" FROM "StoredFile" WHERE id = $1`, [file.id]))[0]).toEqual({ recordType: 'DoorNote', recordId: note.id, floorSiteId: A.siteA1 })
    expect((await ok('owner', 'GET', `${NOTES}/${note.id}`)).note.photos).toEqual([])
    await admin(`UPDATE "StoredFile" SET status = 'AVAILABLE', "availableAt" = now() WHERE id = $1`, [file.id]).catch(() => admin(`UPDATE "StoredFile" SET status = 'AVAILABLE' WHERE id = $1`, [file.id]))
    expect((await ok('owner', 'GET', `${NOTES}/${note.id}`)).note.photos).toEqual([file.id])
    expect((await ok('phone', 'GET', `${NOTES}/${note.id}`)).note.photos).toEqual([])
  })

  it('a worker’s name is told to nobody while the plant’s gate is closed: not in the note, not in the task', async () => {
    const { note } = await ok('phone', 'POST', NOTES, WORDS, 201)
    const [person] = await admin(`SELECT "displayName" AS name FROM "Worker" WHERE id = $1`, [worker])
    expect(note.by).toBe(person!.name)
    expect((await ok('owner', 'GET', `${NOTES}/${note.id}`)).note.by).toBe(null)
    const task = await taskOf(note.id)
    expect(`${task.title} ${task.description}`).not.toContain(person!.name)
  })

  it('no new right: who may not receive writes nothing; who may not add both can not take the goods in from it', async () => {
    await refused('viewer', 'POST', NOTES, { siteId: A.siteA1, ...WORDS }, 403)
    const { note } = await ok('operator', 'POST', NOTES, { siteId: A.siteA1, ...WORDS }, 201)
    await refused('warehouse', 'POST', '/inventory/deliveries/without-order', { siteId: A.siteA1, doorNoteId: note.id, keep: true, newSupplier: { name: 'Conceria del Lago due' }, lines: [{ newItem: { name: 'Altra cosa', kind: 'TRIM', uom: 'PCS' }, quantity: '1' }] }, 403)
    expect((await ok('operator', 'GET', `${NOTES}/${note.id}`)).note.status).toBe('WAITING')
  })

  it('the floor’s own database role can not even look; what was written never changes and is never deleted', async () => {
    await admin('BEGIN')
    try {
      await admin('SET LOCAL ROLE factory_floor_runtime')
      await expect(admin(`SELECT id FROM "DoorNote"`)).rejects.toThrow(/permission denied/)
    } finally {
      await admin('ROLLBACK')
    }
    await expect(admin(`UPDATE "DoorNote" SET "supplierName" = 'Somebody else'`)).rejects.toThrow(/never changes/)
    await expect(admin(`DELETE FROM "DoorNote"`)).rejects.toThrow(/never deleted/)
  })
})
