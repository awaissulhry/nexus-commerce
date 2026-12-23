import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openFactoryDatabase, RUNTIME_LOGIN, type FactoryDatabase } from '@nexus/factory-db'
import { migratedDatabase, type MigratedDatabase } from '@nexus/factory-db/testing'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant } from '@nexus/factory-domain/core/permissions'
import { buildApp } from '../../core/app'
import { testAuthenticator, type SessionContext } from '../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../env'

/**
 * GET /audit (B-W0-28, SCR-018): the log across records, newest first, scoped to the companies a grant reaches, with
 * its filters, its saved views and their counts, the office person's name and the floor device's name — never a floor
 * worker's (Owner answer W1) — and paging that neither repeats nor skips a row.
 */

let db: MigratedDatabase
let database: FactoryDatabase
let app: FastifyInstance
const tenant = newId()
const otherTenant = newId()
const companyOne = newId()
const companyTwo = newId()
const site = newId()
const person = newId()
const worker = newId()
const device = newId()
const series = newId()

const grant = (permissions: Grant['permissions'], companies: Grant['companies'] = 'all'): Grant => ({ permissions, companies, sites: 'all', parties: 'all' })
const SESSIONS: Record<string, SessionContext> = {
  auditor: { audience: 'office', tenantId: tenant, actorId: person, grants: [grant(['audit.read'])] },
  'auditor-two': { audience: 'office', tenantId: tenant, actorId: person, grants: [grant(['audit.read'], [companyTwo])] },
  other: { audience: 'office', tenantId: otherTenant, actorId: person, grants: [grant(['audit.read'])] },
  nobody: { audience: 'office', tenantId: tenant, actorId: person, grants: [grant(['numbering.view'])] },
}
const get = async (session: string, url: string) => app.inject({ method: 'GET', url, headers: { 'x-test-session': session } })
type Entry = { id: string; action: string; actorName: string | null; deviceName: string | null; audience: string; companyId: string | null; requestId: string; idempotencyKey: string | null }
type Page = { entries: Entry[]; nextBefore: string | null; counts: Record<string, number> | null }

async function row(minutesAgo: number, action: string, extra: Partial<{ audience: string; actorId: string; companyId: string | null; siteId: string | null; deviceId: string | null; recordType: string; recordId: string; requestId: string; tenantId: string; idempotencyKey: string }> = {}) {
  await db.admin.query(
    `INSERT INTO "AuditLog" (id, "tenantId", "companyId", "siteId", at, audience, "actorId", "deviceId", action, "recordType", "recordId", before, after, "requestId", "idempotencyKey")
     VALUES ($1, $2, $3, $4, now() - ($5 || ' minutes')::interval, $6, $7, $8, $9, $10, $11, '{"status":"ACTIVE"}', '{"status":"CLOSED"}', $12, $13)`,
    [
      newId(),
      extra.tenantId ?? tenant,
      extra.companyId === undefined ? companyOne : extra.companyId,
      extra.siteId ?? null,
      String(minutesAgo),
      extra.audience ?? 'OFFICE',
      extra.actorId ?? person,
      extra.deviceId ?? null,
      action,
      extra.recordType ?? 'NumberSeries',
      extra.recordId ?? series,
      extra.requestId ?? `req-${minutesAgo}`,
      extra.idempotencyKey ?? null,
    ],
  )
}

beforeAll(async () => {
  db = await migratedDatabase('audit_list')
  database = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 4 } })
  await db.admin.query('INSERT INTO "Tenant" (id, slug, name) VALUES ($1, $2, $2), ($3, $4, $4)', [tenant, 'al-a', otherTenant, 'al-b'])
  for (const [index, companyId] of [companyOne, companyTwo].entries()) {
    await db.admin.query('INSERT INTO "Company" (id, "tenantId", code, "legalName") VALUES ($1, $2, $3, $3)', [companyId, tenant, `al-${index}`])
  }
  await db.admin.query(`INSERT INTO "Site" (id, "tenantId", "companyId", code, name, kind) VALUES ($1, $2, $3, 'S1', 'Site one', 'PLANT')`, [site, tenant, companyOne])
  await db.admin.query(`INSERT INTO "User" (id, "tenantId", email, "displayName") VALUES ($1, $2, 'ada@example.com', 'Ada Demo')`, [person, tenant])
  await db.admin.query(`INSERT INTO "Device" (id, "tenantId", "companyId", "siteId", name) VALUES ($1, $2, $3, $4, 'Cutting tablet 2')`, [device, tenant, companyOne, site])
  await row(1, 'numbering.closeSeries', { requestId: 'req-close', idempotencyKey: 'key-1' })
  await row(2, 'numbering.createSeries', { requestId: 'req-close' })
  await row(3, 'roles.assign', { recordType: 'User', recordId: person, companyId: null })
  await row(4, 'auth.signIn', { recordType: 'User', recordId: person, companyId: null })
  await row(5, 'production.reportScan', { audience: 'FLOOR', actorId: worker, deviceId: device, siteId: site, recordType: 'Bundle', recordId: newId() })
  await row(6, 'org.editCompany', { companyId: companyTwo, recordType: 'Company', recordId: companyTwo })
  await row(7, 'files.delete', { recordType: 'StoredFile', recordId: newId() })
  await row(60 * 24 * 3, 'org.createCompany', { recordType: 'Company', recordId: companyOne })
  await row(2, 'org.editCompany', { tenantId: otherTenant, companyId: null, recordType: 'Company', recordId: newId() })
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    {
      database,
      routesRoot: fileURLToPath(new URL('../..', import.meta.url)),
      authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null),
    },
  )
}, 180_000)

afterAll(async () => {
  await app?.close()
  await database?.close()
  await db?.close()
})

describe('GET /audit', () => {
  it('lists the tenant\'s writes newest first with the person\'s and the device\'s names, never a floor worker\'s', async () => {
    const response = await get('auditor', '/audit')
    expect(response.statusCode).toBe(200)
    const page = response.json() as Page
    expect(page.entries.map((entry) => entry.action)).toEqual(['numbering.closeSeries', 'numbering.createSeries', 'roles.assign', 'auth.signIn', 'production.reportScan', 'org.editCompany', 'files.delete', 'org.createCompany'])
    expect(page.entries[0]).toMatchObject({ actorName: 'Ada Demo', deviceName: null, requestId: 'req-close', idempotencyKey: 'key-1', before: { status: 'ACTIVE' }, after: { status: 'CLOSED' } })
    expect(page.entries[4]).toMatchObject({ audience: 'FLOOR', actorName: null, deviceName: 'Cutting tablet 2' })
    expect(page.nextBefore).toBeNull()
    expect(page.counts).toBeNull()
  })

  it('keeps to the companies a grant reaches (rows without a company stay); another tenant\'s never; the right is needed', async () => {
    const two = (await get('auditor-two', '/audit')).json() as Page
    expect(two.entries.map((entry) => entry.action)).toEqual(['roles.assign', 'auth.signIn', 'org.editCompany'])
    expect(((await get('other', '/audit')).json() as Page).entries).toHaveLength(1)
    expect((await get('nobody', '/audit')).statusCode).toBe(403)
  })

  it('filters by action, record, surface, company, request and time window', async () => {
    const actions = async (query: string) => ((await get('auditor', `/audit?${query}`)).json() as Page).entries.map((entry) => entry.action)
    expect(await actions('action=numbering.')).toEqual(['numbering.closeSeries', 'numbering.createSeries'])
    expect(await actions(`recordType=Company&recordId=${companyTwo}`)).toEqual(['org.editCompany'])
    expect(await actions('audience=FLOOR')).toEqual(['production.reportScan'])
    expect(await actions(`companyId=${companyTwo}`)).toEqual(['org.editCompany'])
    expect(await actions('requestId=req-close')).toEqual(['numbering.closeSeries', 'numbering.createSeries'])
    expect(await actions(`actorId=${worker}`)).toEqual(['production.reportScan'])
    const from = new Date(Date.now() - 24 * 3_600_000).toISOString()
    expect(await actions(`from=${encodeURIComponent(from)}`)).not.toContain('org.createCompany')
    expect((await get('auditor', '/audit?action=Bad action')).statusCode).toBe(400)
  })

  it('answers the saved views and counts them over the same window', async () => {
    const view = async (name: string) => ((await get('auditor', `/audit?view=${name}`)).json() as Page).entries.map((entry) => entry.action)
    expect(await view('roles')).toEqual(['roles.assign'])
    expect(await view('access')).toEqual(['auth.signIn'])
    expect(await view('deletes')).toEqual(['numbering.closeSeries', 'files.delete'])
    expect(await view('settings')).toEqual(['numbering.closeSeries', 'numbering.createSeries', 'org.editCompany', 'org.createCompany'])
    const from = new Date(Date.now() - 24 * 3_600_000).toISOString()
    const counted = (await get('auditor', `/audit?withCounts=true&from=${encodeURIComponent(from)}`)).json() as Page
    expect(counted.counts).toEqual({ roles: 1, access: 1, deletes: 2, settings: 3 })
  })

  it('pages newest first without repeating or skipping a row', async () => {
    const seen: string[] = []
    let before: string | null = null
    do {
      const query: string = before ? `limit=3&before=${before}` : 'limit=3'
      const page = (await get('auditor', `/audit?${query}`)).json() as Page
      seen.push(...page.entries.map((entry) => entry.id))
      before = page.nextBefore
    } while (before)
    expect(seen).toHaveLength(8)
    expect(new Set(seen).size).toBe(8)
    expect((await get('auditor', `/audit?before=${newId()}`)).statusCode).toBe(400)
  })
})

// ── FR-1m (fix round 2026-12-21; review F-L2, the per-company wall) ──────────────────────────────────────────────────────────────
/**
 * A person who reaches every customer at company B but only customer P1 at company A read every office row of company A (no party:
 * office rows carry none) — in the log, the search, one entry and a record's history. Now rows of no party are read only at the
 * companies where the person reaches every customer. Who reaches every customer at every company — one grant, or grants that name
 * every company of the tenant (the lock-out guard: a person listed per company in a one-company tenant) — and the person limited to
 * P1 read exactly what they read before. Own tenants, so the log above keeps its rows.
 */
describe('FR-1m: the audit log per company (review F-L2)', () => {
  const wall = newId()
  const wallA = newId()
  const wallB = newId()
  const sole = newId()
  const soleCompany = newId()
  const P1 = newId()
  const workOrderA = newId()
  const workOrderB = newId()
  const soleRecord = newId()
  const rows: Record<string, string> = {}
  const audit = (companies: Grant['companies'], parties: Grant['parties']): Grant => ({ permissions: ['audit.read'], companies, sites: 'all', parties })
  const PEOPLE: Record<string, SessionContext> = {
    'fr1m-every': { audience: 'office', tenantId: wall, actorId: person, grants: [audit('all', 'all')] },
    'fr1m-mixed': { audience: 'office', tenantId: wall, actorId: person, grants: [audit([wallB], 'all'), audit([wallA], [P1])] },
    'fr1m-p1': { audience: 'office', tenantId: wall, actorId: person, grants: [audit('all', [P1])] },
    'fr1m-listed-both': { audience: 'office', tenantId: wall, actorId: person, grants: [audit([wallA], 'all'), audit([wallB], 'all')] },
    'fr1m-sole-every': { audience: 'office', tenantId: sole, actorId: person, grants: [audit('all', 'all')] },
    'fr1m-sole-listed': { audience: 'office', tenantId: sole, actorId: person, grants: [audit([soleCompany], 'all')] },
  }
  async function planted(name: string, tenantId: string, companyId: string | null, partyId: string | null, action: string, recordType: string, recordId: string): Promise<void> {
    const id = newId()
    await db.admin.query(
      `INSERT INTO "AuditLog" (id, "tenantId", "companyId", "partyId", at, audience, "actorId", action, "recordType", "recordId", before, after, "requestId")
       VALUES ($1, $2, $3, $4, now() - interval '1 minute', $5, $6, $7, $8, $9, NULL, '{"status":"RELEASED"}', $10)`,
      [id, tenantId, companyId, partyId, partyId ? 'PARTNER' : 'OFFICE', person, action, recordType, recordId, `req-fr1m-${name}`],
    )
    rows[name] = id
  }
  const ids = async (session: string, url: string): Promise<string[]> => {
    const response = await get(session, url)
    expect(response.statusCode, `${session} ${url}: ${response.body}`).toBe(200)
    return (response.json() as Page).entries.map((entry) => entry.id).sort()
  }
  const named = (...names: string[]) => names.map((name) => rows[name]!).sort()

  beforeAll(async () => {
    Object.assign(SESSIONS, PEOPLE)
    await db.admin.query('INSERT INTO "Tenant" (id, slug, name) VALUES ($1, $2, $2), ($3, $4, $4)', [wall, 'fr1m-wall', sole, 'fr1m-sole'])
    await db.admin.query('INSERT INTO "Company" (id, "tenantId", code, "legalName") VALUES ($1, $2, $3, $3), ($4, $2, $5, $5), ($6, $7, $8, $8)', [wallA, wall, 'fr1m-a', wallB, 'fr1m-b', soleCompany, sole, 'fr1m-s'])
    await planted('officeA', wall, wallA, null, 'production.release', 'WorkOrder', workOrderA) // company A's office row: no party
    await planted('p1A', wall, wallA, P1, 'portal.ask', 'WorkOrder', workOrderA) // stamped with P1 at company A
    await planted('officeB', wall, wallB, null, 'production.release', 'WorkOrder', workOrderB)
    await planted('tenantWide', wall, null, null, 'roles.assign', 'Role', newId()) // no company (tenant-wide)
    await planted('soleOffice', sole, soleCompany, null, 'production.release', 'WorkOrder', soleRecord)
    await planted('soleWide', sole, null, null, 'production.release', 'WorkOrder', soleRecord)
  })

  it('the log, the search and one entry: the mixed person reads no office row of company A; the others read what they read before', async () => {
    // Every company: every row. The mixed person: company B's, the tenant-wide one, and P1's stamped row at A — not A's office row.
    expect(await ids('fr1m-every', '/audit')).toEqual(named('officeA', 'p1A', 'officeB', 'tenantWide'))
    expect(await ids('fr1m-mixed', '/audit')).toEqual(named('p1A', 'officeB', 'tenantWide'))
    // P1 everywhere: the stamped row only, as before. Listed at both companies: every company of the tenant, every row, as before.
    expect(await ids('fr1m-p1', '/audit')).toEqual(named('p1A'))
    expect(await ids('fr1m-listed-both', '/audit')).toEqual(named('officeA', 'p1A', 'officeB', 'tenantWide'))
    // The search and its one entry read the same scope.
    expect(await ids('fr1m-mixed', '/audit/search?recordType=WorkOrder&limit=50')).toEqual(named('p1A', 'officeB'))
    expect(await ids('fr1m-every', '/audit/search?recordType=WorkOrder&limit=50')).toEqual(named('officeA', 'p1A', 'officeB'))
    expect((await get('fr1m-mixed', `/audit/entries/${rows.officeA}`)).statusCode).toBe(404)
    expect((await get('fr1m-every', `/audit/entries/${rows.officeA}`)).statusCode).toBe(200)
    expect((await get('fr1m-listed-both', `/audit/entries/${rows.officeA}`)).statusCode).toBe(200)
    // A one-company tenant: the person listed at its company reads what the every-company person reads, the tenant-wide row too.
    expect(await ids('fr1m-sole-listed', '/audit')).toEqual(await ids('fr1m-sole-every', '/audit'))
    expect(await ids('fr1m-sole-listed', '/audit')).toEqual(named('soleOffice', 'soleWide'))
  })

  it("one record's history: company A's work order is not the mixed person's; the others read it as before", async () => {
    const history = (session: string, recordId: string) => ids(session, `/audit/WorkOrder/${recordId}`)
    // A work order not found reads as every customer's (history-scope: unknown): whole at a company only to who reaches every customer there.
    expect(await history('fr1m-mixed', workOrderA)).toEqual(named('p1A'))
    expect(await history('fr1m-mixed', workOrderB)).toEqual(named('officeB'))
    expect(await history('fr1m-every', workOrderA)).toEqual(named('officeA', 'p1A'))
    expect(await history('fr1m-listed-both', workOrderA)).toEqual(named('officeA', 'p1A'))
    expect(await history('fr1m-p1', workOrderA)).toEqual(named('p1A'))
    // GET /audit naming the record reads its history the same way.
    expect(await ids('fr1m-mixed', `/audit?recordType=WorkOrder&recordId=${workOrderA}`)).toEqual(named('p1A'))
    // A one-company tenant: its row of no company too, as before.
    expect(await history('fr1m-sole-listed', soleRecord)).toEqual(named('soleOffice', 'soleWide'))
    expect(await history('fr1m-sole-every', soleRecord)).toEqual(named('soleOffice', 'soleWide'))
  })
})

// ── FR-1n (fix round 2026-12-21; review N-M3, N-M4, the per-company wall on real records) ─────────────────────────────────────────
/**
 * The doors above name a work order that does not exist (read as every customer's). Here two REAL work orders of company A: one of
 * customer P1, one of customer P2. The person who reaches every customer at company B and only P1 at company A reads P1's work order
 * whole — its office row at A too — and not P2's; the record timeline shows each row's values by the same rule. A record's wider branch
 * is that record's rows only: paging its history from another record's row is refused (N-M3). Own tenant, so the doors above keep
 * their rows. The work orders are planted without their style, site or customer rows: the wall reads the work order row alone.
 */
describe('FR-1n: real work orders per company (review N-M3, N-M4)', () => {
  const tenantN = newId()
  const companyA = newId()
  const companyB = newId()
  const P1 = newId()
  const P2 = newId()
  const orderP1 = newId()
  const orderP2 = newId()
  const rows: Record<string, string> = {}
  const rights = (permissions: Grant['permissions'], companies: Grant['companies'], parties: Grant['parties']): Grant => ({ permissions, companies, sites: 'all', parties })
  const BOTH: Grant['permissions'] = ['audit.read', 'threads.read']
  const PEOPLE: Record<string, SessionContext> = {
    'fr1n-every': { audience: 'office', tenantId: tenantN, actorId: person, grants: [rights(BOTH, 'all', 'all')] },
    'fr1n-mixed': { audience: 'office', tenantId: tenantN, actorId: person, grants: [rights(BOTH, [companyB], 'all'), rights(BOTH, [companyA], [P1])] },
    // Every thread, but the log as the mixed person: a thread it opens shows a row's values only by the log's wall.
    'fr1n-threads': { audience: 'office', tenantId: tenantN, actorId: person, grants: [rights(['threads.read'], 'all', 'all'), rights(['audit.read'], [companyB], 'all'), rights(['audit.read'], [companyA], [P1])] },
  }
  async function workOrder(id: string, number: string, partyId: string): Promise<void> {
    await db.admin.query('BEGIN')
    try {
      await db.admin.query('SET LOCAL session_replication_role = replica')
      await db.admin.query(
        `INSERT INTO "WorkOrder" (id, "tenantId", "companyId", "siteId", number, kind, "styleId", "partyId") VALUES ($1, $2, $3, $4, $5, 'SIZE_GRID', $6, $7)`,
        [id, tenantN, companyA, newId(), number, newId(), partyId],
      )
      await db.admin.query('COMMIT')
    } catch (error) {
      await db.admin.query('ROLLBACK')
      throw error
    }
  }
  async function planted(name: string, partyId: string | null, recordId: string): Promise<void> {
    const id = newId()
    await db.admin.query(
      `INSERT INTO "AuditLog" (id, "tenantId", "companyId", "partyId", at, audience, "actorId", action, "recordType", "recordId", before, after, "requestId")
       VALUES ($1, $2, $3, $4, now() - interval '1 minute', $5, $6, $7, 'WorkOrder', $8, NULL, '{"status":"RELEASED"}', $9)`,
      [id, tenantN, companyA, partyId, partyId ? 'PARTNER' : 'OFFICE', person, partyId ? 'portal.ask' : 'production.release', recordId, `req-fr1n-${name}`],
    )
    rows[name] = id
  }
  const ids = async (session: string, url: string): Promise<string[]> => {
    const response = await get(session, url)
    expect(response.statusCode, `${session} ${url}: ${response.body}`).toBe(200)
    return (response.json() as Page).entries.map((entry) => entry.id).sort()
  }
  const named = (...names: string[]) => names.map((name) => rows[name]!).sort()
  type Change = { kind: string; id: string; after: unknown }
  // Each change row of a record's timeline with its values (null: the reader sees that it changed, never to what).
  const values = async (session: string, recordId: string): Promise<Record<string, unknown>> => {
    const response = await get(session, `/threads/WorkOrder/${recordId}/timeline?kinds=change`)
    expect(response.statusCode, `${session} ${recordId}: ${response.body}`).toBe(200)
    const changes = (response.json() as { entries: Change[] }).entries.filter((entry) => entry.kind === 'change')
    return Object.fromEntries(changes.map((entry) => [Object.keys(rows).find((name) => rows[name] === entry.id) ?? entry.id, entry.after]))
  }
  const RELEASED = { status: 'RELEASED' }

  beforeAll(async () => {
    Object.assign(SESSIONS, PEOPLE)
    await db.admin.query('INSERT INTO "Tenant" (id, slug, name) VALUES ($1, $2, $2)', [tenantN, 'fr1n-wall'])
    await db.admin.query('INSERT INTO "Company" (id, "tenantId", code, "legalName") VALUES ($1, $2, $3, $3), ($4, $2, $5, $5)', [companyA, tenantN, 'fr1n-a', companyB, 'fr1n-b'])
    await workOrder(orderP1, 'FR1N-WO-P1', P1)
    await workOrder(orderP2, 'FR1N-WO-P2', P2)
    await planted('officeP1', null, orderP1) // company A's office row on P1's work order: no party
    await planted('stampedP1', P1, orderP1)
    await planted('officeP2', null, orderP2) // company A's office row on P2's work order
    await planted('stampedP2', P2, orderP2)
  })

  it("the mixed person reads P1's work order at company A whole, its office row too; P2's not; every customer: both", async () => {
    const history = (session: string, recordId: string) => ids(session, `/audit/WorkOrder/${recordId}`)
    expect(await history('fr1n-mixed', orderP1)).toEqual(named('officeP1', 'stampedP1'))
    expect(await history('fr1n-mixed', orderP2)).toEqual([])
    expect(await history('fr1n-every', orderP1)).toEqual(named('officeP1', 'stampedP1'))
    expect(await history('fr1n-every', orderP2)).toEqual(named('officeP2', 'stampedP2'))
    // GET /audit naming the record: the same; the log itself still shows the mixed person no office row of company A.
    expect(await ids('fr1n-mixed', `/audit?recordType=WorkOrder&recordId=${orderP1}`)).toEqual(named('officeP1', 'stampedP1'))
    expect(await ids('fr1n-mixed', `/audit?recordType=WorkOrder&recordId=${orderP2}`)).toEqual([])
    expect(await ids('fr1n-mixed', '/audit')).toEqual(named('stampedP1'))
  })

  it("review N-M3: a record's history pages from its own rows only — another record's office row at the same company is no anchor", async () => {
    const page = (before: string) => get('fr1n-mixed', `/audit?recordType=WorkOrder&recordId=${orderP1}&before=${before}`)
    expect((await page(rows.officeP1!)).statusCode).toBe(200)
    expect((await page(rows.officeP2!)).statusCode).toBe(400)
    expect((await page(rows.stampedP2!)).statusCode).toBe(400)
  })

  it("the record timeline's values per row: P1's work order shows every row's values to the mixed person; P2's to every customer only", async () => {
    expect(await values('fr1n-mixed', orderP1)).toEqual({ officeP1: RELEASED, stampedP1: RELEASED })
    expect((await get('fr1n-mixed', `/threads/WorkOrder/${orderP2}/timeline?kinds=change`)).statusCode).toBe(404) // the thread is P2's
    // A person who opens every thread but reads the log as the mixed person: P2's rows are listed, their values are not.
    expect(await values('fr1n-threads', orderP1)).toEqual({ officeP1: RELEASED, stampedP1: RELEASED })
    expect(await values('fr1n-threads', orderP2)).toEqual({ officeP2: null, stampedP2: null })
    expect(await values('fr1n-every', orderP2)).toEqual({ officeP2: RELEASED, stampedP2: RELEASED })
  })
})
