import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openFactoryDatabase, RUNTIME_LOGIN, type FactoryDatabase } from '@nexus/factory-db'
import { migratedDatabase, type MigratedDatabase } from '@nexus/factory-db/testing'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
import { buildApp } from '../../../core/app'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { useScanner } from '../../files/scan/service'

/**
 * The facts of the page Settings with the app's real route on a throwaway PostgreSQL 17 database: each part only for who holds its right
 * and only for the companies and sites they reach, and never a value (a bank account, an address, a name of a person). Made-up names.
 * Run with `node scripts/factory/run-pg-tests.mjs platform/admin/settings`.
 */

let db: MigratedDatabase
let database: FactoryDatabase
let app: FastifyInstance

const tenant = newId()
const [first, second, away] = [newId(), newId(), newId()]
const [plant, warehouse, other] = [newId(), newId(), newId()]
const user = newId()
const colleague = newId()
const IBAN = 'IT60X0542811101000000123456'
const ALL: Permission[] = ['companies.bank.view', 'companies.bank.manage', 'integrations.view', 'users.view', 'roles.view', 'documents.view', 'documents.templates.manage', 'sites.view', 'print.view']

const grant = (permissions: Permission[], reach: Partial<Pick<Grant, 'companies' | 'sites' | 'parties'>> = {}): Grant => ({ permissions, companies: 'all', sites: 'all', parties: 'all', ...reach })
const office = (...grants: Grant[]): SessionContext => ({ audience: 'office', tenantId: tenant, actorId: user, grants })
const SESSIONS: Record<string, SessionContext> = {
  owner: office(grant(ALL)),
  secondOnly: office(grant(ALL, { companies: [second], sites: [other] })),
  oneCustomer: office(grant(ALL, { parties: [newId()] })),
  printers: office(grant(['print.view'])),
  stranger: office(grant(['parties.view'])),
  // Both may change the security settings; only the first one holds the Owner's role.
  theOwner: office(grant(['security.view', 'security.settings.manage'])),
  anAdmin: { audience: 'office', tenantId: tenant, actorId: colleague, grants: [grant(['security.view', 'security.settings.manage'])] },
}

type Json = Record<string, any>
const admin = async (sql: string, values: unknown[] = []): Promise<void> => void (await db.admin.query(sql, values))
async function facts(session: string): Promise<Json> {
  const response = await app.inject({ method: 'GET', url: '/admin/settings', headers: { 'x-test-session': session } })
  expect(response.statusCode, response.body).toBe(200)
  return response.json()
}
const person = (id: string, name: string, status: string, lastSignInAt: string | null) =>
  admin(`INSERT INTO "User" (id, "tenantId", email, "displayName", status, "lastSignInAt") VALUES ($1, $2, $3, $4, $5::"UserStatus", $6::timestamptz)`, [id, tenant, `${name.toLowerCase().replace(' ', '.')}@seed.example`, name, status, lastSignInAt])

beforeAll(async () => {
  db = await migratedDatabase('admin_settings')
  database = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 6 } })
  await admin('INSERT INTO "Tenant" (id, slug, name) VALUES ($1, $2, $2)', [tenant, 'settings'])
  await admin(`INSERT INTO "Company" (id, "tenantId", code, "legalName", "tradeName", country) VALUES ($1, $2, 'SA', 'Seed A Srl', 'Seed A', 'IT')`, [first, tenant])
  await admin(`INSERT INTO "Company" (id, "tenantId", code, "legalName", country) VALUES ($1, $2, 'SB', 'Seed B Ltd', 'PK')`, [second, tenant])
  await admin(`INSERT INTO "Company" (id, "tenantId", code, "legalName", country, status) VALUES ($1, $2, 'SC', 'Seed C Ltd', 'GB', 'ARCHIVED')`, [away, tenant])
  await admin(`UPDATE "Company" SET "bankAccountHolder" = 'Seed A Srl', iban = $2 WHERE id = $1`, [first, IBAN])
  await admin(`INSERT INTO "Site" (id, "tenantId", "companyId", code, name, kind, "floorLocales") VALUES ($1, $2, $3, 'A1', 'Seed plant A1', 'PLANT', '{it,en}')`, [plant, tenant, first])
  await admin(`INSERT INTO "Site" (id, "tenantId", "companyId", code, name, kind, "floorLocales") VALUES ($1, $2, $3, 'A2', 'Seed warehouse A2', 'WAREHOUSE', '{it}')`, [warehouse, tenant, first])
  await admin(`INSERT INTO "Site" (id, "tenantId", "companyId", code, name, kind, "floorLocales") VALUES ($1, $2, $3, 'B1', 'Seed plant B1', 'PLANT', '{en,ur}')`, [other, tenant, second])
  await person(user, 'Seed Owner', 'ACTIVE', new Date().toISOString())
  await person(newId(), 'Seed Sleeper', 'ACTIVE', new Date(Date.now() - 40 * 86_400_000).toISOString())
  // Joined by their invitation today: they came in, though never by the sign-in page.
  const joined = newId()
  await person(joined, 'Seed Joined', 'ACTIVE', null)
  await admin(`INSERT INTO "Session" (id, "tenantId", "userId", "tokenHash", "createdAt", "lastSeenAt", "idleExpiresAt", "absoluteExpiresAt") VALUES ($1, $2, $3, $4, now(), now(), now() + interval '8 hours', now() + interval '7 days')`, [newId(), tenant, joined, 'a'.repeat(64)])
  await person(newId(), 'Seed Invited', 'INVITED', null)
  await person(newId(), 'Seed Gone', 'DEACTIVATED', null)
  await admin(`INSERT INTO "Role" (id, "tenantId", key, name, system, audience, permissions) VALUES ($1, $2, 'sales', 'Sales', true, 'OFFICE', '{home.view}')`, [newId(), tenant])
  await admin(`INSERT INTO "Role" (id, "tenantId", key, name, system, audience, permissions) VALUES ($1, $2, 'our-own', 'Our own', false, 'OFFICE', '{home.view}')`, [newId(), tenant])
  const mail = newId()
  await admin(`INSERT INTO "IntegrationAccount" (id, "tenantId", "companyId", provider, code, label, mode, status) VALUES ($1, $2, $3, 'SES', 'mail', 'Seed mail', 'FAKE', 'ACTIVE')`, [mail, tenant, first])
  await admin(
    `INSERT INTO "EmailIdentity" (id, "tenantId", "companyId", kind, domain, "fromAddress", "displayName", "replyDomain", "accountId", "verificationStatus", "dkimStatus", "isDefault", status)
     VALUES ($1, $2, $3, 'CONVERSATION', 'seed.example', 'factory@seed.example', 'Seed A', 'reply.seed.example', $4, 'SUCCESS', 'SUCCESS', true, 'ACTIVE')`,
    [newId(), tenant, first, mail],
  )
  const printer = newId()
  await admin(`INSERT INTO "Printer" (id, "tenantId", "companyId", "siteId", code, name, kind, relay, "relayTarget", dpi, "labelWidthMm", "labelHeightMm") VALUES ($1, $2, $3, $4, 'P1', 'Seed printer', 'LABEL_ZPL', 'FAKE', 'seed-printer:9100', 203, 100, 100)`, [printer, tenant, first, plant])
  const job = (status: string, at: string) =>
    admin(
      `INSERT INTO "PrintJob" (id, "tenantId", "companyId", "siteId", "printerId", "recordType", "recordId", "payloadKind", "labelKind", "scanId", zpl, status, "printedAt", "failedAt", "createdAt")
       VALUES ($1, $2, $3, $4, $5, 'Location', $6, 'ZPL', 'LOCATION', 'LC-7K-0003RJ-M', '^XA^XZ', $7::"PrintJobStatus", CASE WHEN $7 = 'PRINTED' THEN $8::timestamptz END, CASE WHEN $7 = 'FAILED' THEN $8::timestamptz END, $8::timestamptz)`,
      [newId(), tenant, first, plant, printer, newId(), status, at],
    )
  await job('PRINTED', new Date(Date.now() - 3_600_000).toISOString())
  await job('PRINTED', new Date(Date.now() - 7_200_000).toISOString())
  await job('FAILED', new Date(Date.now() - 1_800_000).toISOString())
  await job('FAILED', new Date(Date.now() - 20 * 86_400_000).toISOString())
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

describe('GET /admin/settings', () => {
  it('says what is set in every active company, and never the value', async () => {
    const response = await app.inject({ method: 'GET', url: '/admin/settings', headers: { 'x-test-session': 'owner' } })
    const answer = response.json() as Json
    expect(answer.bank).toEqual([
      { companyId: first, name: 'Seed A', set: true, may: true },
      { companyId: second, name: 'Seed B Ltd', set: false, may: true },
    ])
    expect(answer.mail).toEqual([
      { companyId: first, name: 'Seed A', state: 'TEST' },
      { companyId: second, name: 'Seed B Ltd', state: 'NONE' },
    ])
    expect(answer.office).toEqual({ people: 3, thisWeek: 2, waiting: 1 })
    expect(answer.roles).toEqual({ all: 2, own: 1 })
    expect(answer.papers.map((row: Json) => [row.name, row.logo, row.look, row.may])).toEqual([['Seed A', false, false, true], ['Seed B Ltd', false, false, true]])
    expect(answer.floorLanguages).toEqual(['en', 'it', 'ur'])
    expect(answer.prints.failed).toBe(1)
    expect(Date.now() - Date.parse(answer.prints.lastAt)).toBeLessThan(2 * 3_600_000)
    for (const secret of [IBAN, 'seed.example', 'Seed Owner', 'Seed C']) expect(response.body, secret).not.toContain(secret)
  })

  it("the factory's own mailbox is said in the words of Connections: paused or stopped is not \"not connected\"", async () => {
    const state = async (status: string, more: Record<string, unknown>) => {
      const settings = { way: 'SMTP', service: 'GMAIL', address: 'orders@seed-a.example', host: 'smtp.gmail.com', port: 465, dailyLimit: 500, connectedAt: '2026-12-01T08:00:00.000Z', testedAt: null, problem: null, problemAt: null, limitHitAt: null, ...more }
      await admin(`UPDATE "IntegrationAccount" SET provider = 'MAILBOX', "companyId" = NULL, mode = 'LIVE', status = $2, settings = $3 WHERE "tenantId" = $1 AND code = 'mail'`, [tenant, status, settings])
      await admin(`UPDATE "EmailIdentity" SET "verificationStatus" = $2, "dkimStatus" = $2 WHERE "tenantId" = $1`, [tenant, status === 'ACTIVE' && Object.keys(more).length === 0 ? 'SUCCESS' : 'PENDING'])
      return (await facts('owner')).mail[0].state
    }
    try {
      expect(await state('ACTIVE', {})).toBe('WORKS')
      expect(await state('PAUSED', {})).toBe('PAUSED')
      expect(await state('ACTIVE', { problem: 'WRONG_PASSWORD', problemAt: '2026-12-02T08:00:00.000Z' })).toBe('STOPPED')
      expect(await state('DISABLED', { connectedAt: null })).toBe('NONE')
    } finally {
      await admin(`UPDATE "IntegrationAccount" SET provider = 'SES', "companyId" = $2, mode = 'FAKE', status = 'ACTIVE', settings = '{}' WHERE "tenantId" = $1 AND code = 'mail'`, [tenant, first])
      await admin(`UPDATE "EmailIdentity" SET "verificationStatus" = 'SUCCESS', "dkimStatus" = 'SUCCESS' WHERE "tenantId" = $1`, [tenant])
    }
  })

  it('a mail service that is paused or live is said as it is', async () => {
    await admin(`UPDATE "IntegrationAccount" SET status = 'PAUSED' WHERE "tenantId" = $1 AND provider = 'SES'`, [tenant])
    expect((await facts('owner')).mail[0].state).toBe('PAUSED')
    await admin(`UPDATE "IntegrationAccount" SET status = 'ACTIVE' WHERE "tenantId" = $1 AND provider = 'SES'`, [tenant])
    await admin(`UPDATE "EmailIdentity" SET "dkimStatus" = 'PENDING' WHERE "tenantId" = $1`, [tenant])
    expect((await facts('owner')).mail[0].state).toBe('NONE')
    await admin(`UPDATE "EmailIdentity" SET "dkimStatus" = 'SUCCESS' WHERE "tenantId" = $1`, [tenant])
  })

  it('a person of one company reads only that company, and its own site', async () => {
    const answer = await facts('secondOnly')
    expect(answer.bank.map((row: Json) => row.companyId)).toEqual([second])
    expect(answer.mail.map((row: Json) => row.companyId)).toEqual([second])
    expect(answer.papers.map((row: Json) => row.companyId)).toEqual([second])
    expect(answer.floorLanguages).toEqual(['en', 'ur'])
    expect(answer.prints).toEqual({ lastAt: null, failed: 0 })
    expect(JSON.stringify(answer)).not.toContain('Seed A')
  })

  it('a part without its right is null; who reaches one customer does not count the office and dresses no papers', async () => {
    const nothing = { bank: null, mail: null, office: null, roles: null, papers: null, floorLanguages: null, prints: null, outsideFiles: null }
    expect(await facts('stranger')).toEqual(nothing)
    expect(await facts('printers')).toEqual({ ...nothing, prints: { lastAt: expect.any(String), failed: 1 } })
    const one = await facts('oneCustomer')
    expect(one.office).toBeNull()
    expect(one.papers.every((row: Json) => row.may === false)).toBe(true)
  })
})

describe('"Customers and suppliers may send files" (PUT /admin/settings/outside-files)', () => {
  const clamav = { kind: 'clamav' as const, scan: async () => ({ verdict: 'CLEAN' as const, engine: 'ClamAV made-up' }) }
  /** The live server: its doors are guarded. FACTORY_ENV is read per call and put back. */
  async function onTheServer<T>(work: () => Promise<T>): Promise<T> {
    const before = process.env.FACTORY_ENV
    process.env.FACTORY_ENV = 'own-server'
    useScanner(clamav)
    try {
      return await work()
    } finally {
      if (before === undefined) delete process.env.FACTORY_ENV
      else process.env.FACTORY_ENV = before
      useScanner(undefined)
    }
  }
  const press = (session: string, allowed: boolean, key = newId()) => app.inject({ method: 'PUT', url: '/admin/settings/outside-files', headers: { 'x-test-session': session, 'idempotency-key': key }, payload: { allowed } })
  const history = async () => (await db.admin.query(`SELECT "actorId", before, after FROM "AuditLog" WHERE action = 'settings.outsideFiles' ORDER BY at, id`)).rows as Json[]

  beforeAll(async () => {
    await person(colleague, 'Seed Admin', 'ACTIVE', null)
    const owner = newId()
    await admin(`INSERT INTO "Role" (id, "tenantId", key, name, system, audience, permissions) VALUES ($1, $2, 'owner', 'Owner', true, 'OFFICE', '{home.view}')`, [owner, tenant])
    await admin(`INSERT INTO "RoleAssignment" (id, "tenantId", "userId", "roleId", "allCompanies", "validFrom") VALUES ($1, $2, $3, $4, true, now() - interval '1 day')`, [newId(), tenant, user, owner])
  })

  it('is no until the Owner says yes; one press, and the same press back; each stands in the history', async () => {
    await onTheServer(async () => {
      expect((await facts('theOwner')).outsideFiles).toEqual({ allowed: false, since: null, scanner: 'WORKS', room: true, may: true, record: tenant })
      const yes = await press('theOwner', true)
      expect(yes.statusCode, yes.body).toBe(200)
      expect(yes.json().outsideFiles).toEqual({ allowed: true, since: expect.stringMatching(/^\d{4}-/), scanner: 'WORKS', room: true, may: true, record: tenant })
      const key = newId()
      expect((await press('theOwner', false, key)).json().outsideFiles).toMatchObject({ allowed: false })
      // Pressed again because the answer never came: it is one act.
      expect((await press('theOwner', false, key)).statusCode).toBe(200)
      expect(await history()).toEqual([
        { actorId: user, before: { outsideFiles: false }, after: { outsideFiles: true } },
        { actorId: user, before: { outsideFiles: true }, after: { outsideFiles: false } },
      ])
    })
  })

  it('nobody but the Owner: an admin with the same right reads it and may not press', async () => {
    await onTheServer(async () => {
      expect((await facts('anAdmin')).outsideFiles).toMatchObject({ may: false })
      const no = await press('anAdmin', true)
      expect([no.statusCode, no.json().error.issues[0].path]).toEqual([403, 'outsideFiles/onlyOwner'])
      expect((await press('stranger', true)).statusCode).toBe(403)
      expect((await facts('stranger')).outsideFiles).toBeNull()
      expect((await facts('theOwner')).outsideFiles).toMatchObject({ allowed: false })
    })
  })

  it('says that no scanner works, whatever the Owner said; on a practice machine there is no door to guard', async () => {
    await onTheServer(async () => {
      expect((await press('theOwner', true)).statusCode).toBe(200)
      useScanner(null)
      expect((await facts('theOwner')).outsideFiles).toMatchObject({ allowed: true, scanner: 'SILENT' })
    })
    expect((await facts('theOwner')).outsideFiles).toBeNull()
  })
})
