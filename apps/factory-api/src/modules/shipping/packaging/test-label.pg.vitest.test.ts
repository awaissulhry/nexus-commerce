import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import sharp from 'sharp'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { openFactoryDatabase, RUNTIME_LOGIN, type FactoryDatabase } from '@nexus/factory-db'
import { migratedDatabase, type MigratedDatabase } from '@nexus/factory-db/testing'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedParties } from '../../../../../../packages/factory-db/seed/parties'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'

/**
 * "Print a test label" (box labels, 2026-12-22) with the app's real routes on a throwaway PostgreSQL database: the template of the
 * body as a PDF, who may ask for it, and the brand wall of its logos. Only the file store's bytes are made up (every stored file is
 * the same picture): which files a label may use is decided by the real rows and the real rule.
 */

const store = vi.hoisted(() => ({ picture: Buffer.alloc(0), asked: [] as string[] }))
vi.mock('../../../platform/branding/logo', async (original) => ({
  ...(await original<typeof import('../../../platform/branding/logo')>()),
  logoBytes: async (_caller: unknown, file: { id: string }) => {
    store.asked.push(file.id)
    return { bytes: store.picture, contentType: 'image/png' }
  },
}))

let db: MigratedDatabase
let database: FactoryDatabase
let app: FastifyInstance

const ns = 'test-label'
const idOf = (key: string) => seedUuid(ns, key)
const A = { tenant: idOf('tenant'), companyA: idOf('company:A'), companyB: idOf('company:B'), siteA1: idOf('site:A1'), brand: idOf('party:P1'), otherBrand: idOf('party:P3'), operator: idOf('worker:A1:operator') }
const grant = (permissions: Permission[], companies: Grant['companies'] = 'all'): Grant => ({ permissions, companies, sites: 'all', parties: 'all' })
const office = (grants: Grant[]): SessionContext => ({ audience: 'office', tenantId: A.tenant, actorId: newId(), grants })
const KEEPS: Permission[] = ['shipping.settings.view', 'shipping.packaging.manage']
const SESSIONS: Record<string, SessionContext> = {
  warehouse: office([grant(KEEPS)]),
  viewer: office([grant(['shipping.settings.view'])]),
  companyB: office([grant(KEEPS, [A.companyB])]),
  floor: { audience: 'floor', tenantId: A.tenant, actorId: A.operator, siteId: A.siteA1, deviceId: newId(), grants: [grant(['floor.work', 'shipping.pack'], [A.companyA])] },
}

const URL_ = '/shipping/packaging/mark-templates/test-label'
const ROWS = [
  { kind: 'FIELD', field: 'CARTON_NUMBER', on: true, name: null, big: true },
  { kind: 'FIELD', field: 'SIZES', on: true, name: null, big: false },
  { id: 'season', kind: 'OWN', on: true, name: 'Season', text: null, perShipment: true, big: false },
]
const ask = (session: string, body: object = {}) =>
  app.inject({ method: 'POST', url: URL_, headers: { 'x-test-session': session, 'idempotency-key': `test-label-${newId()}` }, payload: { companyId: A.companyA, language: 'en', rows: ROWS, ...body } })
const pictures = (pdf: Buffer) => pdf.toString('latin1').match(/\/Subtype \/Image\b/g)?.length ?? 0

/** A stored picture of the record (written by SQL, past the upload's guards). */
async function storedPicture(recordType: 'Company' | 'Party', recordId: string, partyId: string | null = null): Promise<string> {
  const id = newId()
  await db.admin.query('SET session_replication_role = replica')
  try {
    await db.admin.query(
      `INSERT INTO "StoredFile" (id, "tenantId", "companyId", "recordType", "recordId", kind, "originalName", "contentType", "sizeBytes", sha256, "storeAccountId", "storageKey", status, "partyId", "availableAt")
       VALUES ($1, $2, $3, $4, $5, 'PHOTO', 'logo.png', 'image/png', 100, $6, $7, $8, 'AVAILABLE', $9, now())`,
      [id, A.tenant, A.companyA, recordType, recordId, createHash('sha256').update(id).digest('hex'), newId(), `t/${A.tenant}/c/${A.companyA}/2026/${newId()}`, partyId],
    )
  } finally {
    await db.admin.query('SET session_replication_role = DEFAULT')
  }
  return id
}

beforeAll(async () => {
  store.picture = await sharp({ create: { width: 120, height: 40, channels: 3, background: '#ffffff' } })
    .composite([{ input: { create: { width: 60, height: 20, channels: 3, background: '#000000' } }, left: 20, top: 10 }])
    .png()
    .toBuffer()
  db = await migratedDatabase('test_label')
  database = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 4 } })
  await seedCore({ db: database, namespace: ns })
  await seedParties({ db: database, namespace: ns })
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null) },
  )
}, 180_000)

afterAll(async () => {
  await app?.close()
  await database?.close()
  await db?.close()
}, 60_000)

describe('POST /shipping/packaging/mark-templates/test-label', () => {
  it('answers the unsaved template as a one-page PDF, kept nowhere', async () => {
    const templates = async () => Number((await db.admin.query('SELECT count(*) AS n FROM "ShippingMarkTemplate"')).rows[0].n)
    const before = await templates()
    const answer = await ask('warehouse')
    expect(answer.statusCode, answer.body).toBe(200)
    expect(answer.headers['content-type']).toMatch(/application\/pdf/)
    expect(answer.headers['cache-control']).toBe('no-store')
    expect(answer.rawPayload.subarray(0, 5).toString()).toBe('%PDF-')
    expect(answer.rawPayload.toString('latin1').match(/\/Type \/Page\b/g)).toHaveLength(1)
    expect(await templates()).toBe(before)
  })

  it('nothing is required: no rows, no code, in Italian', async () => {
    const answer = await ask('warehouse', { rows: [], showCode: false, language: 'it' })
    expect(answer.statusCode, answer.body).toBe(200)
  })

  it('refuses a wrong row in words at its field, as saving it does', async () => {
    const answer = await ask('warehouse', { rows: [{ kind: 'OWN', on: true, name: 'Care', text: null, perShipment: false, big: false }] })
    expect(answer.statusCode).toBe(400)
    expect(answer.json().error.issues[0].path).toBe('body/rows/0/text')
  })

  it('only who keeps the packaging of this company: not a reader, not another company, not the floor', async () => {
    expect((await ask('viewer')).statusCode).toBe(403)
    expect((await ask('companyB')).statusCode).toBe(404)
    expect((await ask('floor')).statusCode).toBe(403)
    expect((await ask('nobody')).statusCode).toBe(401)
    expect((await ask('warehouse', { partyId: newId() })).statusCode).toBe(400)
  })

  it("prints the company's own logo and the customer's own; another customer's never (the brand wall)", async () => {
    const ours = await storedPicture('Company', A.companyA)
    const theirs = await storedPicture('Party', A.brand, A.brand)
    const print = async (body: object) => {
      store.asked.length = 0
      const answer = await ask('warehouse', body)
      expect(answer.statusCode, answer.body).toBe(200)
      return { pictures: pictures(answer.rawPayload), asked: [...store.asked] }
    }
    expect(await print({ logos: [{ fileId: ours }] })).toEqual({ pictures: 1, asked: [ours] })
    expect((await print({ partyId: A.brand, logos: [{ fileId: ours }, { fileId: theirs }] })).pictures).toBe(2)
    // On another customer's label, and on the label of all customers: its bytes are not even read.
    expect(await print({ partyId: A.otherBrand, logos: [{ fileId: theirs }] })).toEqual({ pictures: 0, asked: [] })
    expect(await print({ logos: [{ fileId: theirs }] })).toEqual({ pictures: 0, asked: [] })
    expect(await print({ logos: [{ fileId: newId() }] })).toEqual({ pictures: 0, asked: [] })
  })
})
