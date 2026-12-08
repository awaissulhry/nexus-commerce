import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Permission } from '@nexus/factory-domain/core/permissions'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedReasons } from '../../../../../../packages/factory-db/seed/reasons'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { startHarness, type Harness } from '../../../platform/auth/sessions/testing/harness'

/**
 * owr-a-ns6b (no-stops S6, the lead's yes of 2026-12-05) — `GET /production/scans/reasons` for every OFFICE or FLOOR session (SIGNED_IN),
 * never a portal or link one. Why: the Floor supervisor holds production.scan.correct (decides and, since owr-a-ns6, ASKS a report's
 * correction on Bundle › Scans) but not production.scan, so the reasons read was refused and its "Ask a correction…" window could not add
 * a reason the report did not have. The reasons are the factory's reference words: codes, labels, their look — no name, no count, no
 * money. On the local stack with the app's real routes (a throwaway PostgreSQL 17 database from the migrations: the runtime logins and
 * row-level security are real) and the factory-db seeds. Every name is made up. Run with
 * `node scripts/factory/run-pg-tests.mjs modules/production/scans/reasons-read-owr-a-ns6b`.
 */

let h: Harness
let app: FastifyInstance

const ns = 'reasons-read-ns6b'
const idOf = (key: string) => seedUuid(ns, key)
const A = { tenant: idOf('tenant'), companyA: idOf('company:A'), siteA1: idOf('site:A1'), party: newId() }

const office = (permissions: Permission[]): SessionContext => ({
  audience: 'office',
  tenantId: A.tenant,
  actorId: newId(),
  grants: permissions.length === 0 ? [] : [{ permissions, companies: [A.companyA], sites: [A.siteA1], parties: 'all' }],
})
const SESSIONS: Record<string, SessionContext> = {
  // The Floor supervisor's two rights this is about (template floor_supervisor: production.scan.correct and workorders.view, no production.scan).
  floorSupervisor: office(['production.scan.correct', 'workorders.view']),
  // Any office person: the reasons are reference words.
  anyOffice: office([]),
  // A portal session — even one holding the scan right — never reads them (not an audience of the route).
  portal: { audience: 'partner', tenantId: A.tenant, actorId: newId(), partyId: A.party, grants: [{ permissions: ['production.scan', 'production.scan.correct'], companies: 'all', sites: 'all', parties: [A.party] }] },
  link: { audience: 'link', tenantId: A.tenant, linkId: newId(), partyId: A.party, record: { type: 'SalesOrder', id: newId() }, grants: [] },
}

type Json = Record<string, any>
const read = (session: string) => app.inject({ method: 'GET', url: '/production/scans/reasons', headers: { 'x-test-session': session } })

/** What a reason may carry: its kind, code, words and look. */
const REASON_KEYS = ['code', 'colour', 'icon', 'kind', 'label', 'labelI18n', 'needsDetail', 'sortOrder']
const NAME_COUNT_MONEY = /"(name|displayName|worker\w*|person\w*|user\w*|count|quantity|qty|total|price\w*|amount\w*|cost\w*|money\w*)"\s*:/i

beforeAll(async () => {
  h = await startHarness('reasons_read_ns6b')
  await seedCore({ db: h.database, namespace: ns })
  await seedReasons({ db: h.database, namespace: ns })
  // The operation screen's scrap and rework reasons (ScrapReason; seed/production.ts writes W1's list with the whole plant): two made-up
  // ones here, in the tenant's office scope as that seed does.
  await h.database.withScope({ audience: 'office', tenantId: A.tenant, actorId: newId() }, (client) =>
    client.scrapReason.createMany({
      data: [
        { id: idOf('scrap-reason:SCRAP:TORN'), kind: 'SCRAP', code: 'TORN', labelIt: 'Strappato', labelEn: 'Torn', sortOrder: 10 },
        { id: idOf('scrap-reason:REWORK:SEAM'), kind: 'REWORK', code: 'SEAM', labelIt: 'Cucitura da rifare', labelEn: 'Seam to redo', sortOrder: 10 },
      ],
    }),
  )
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database: h.database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null) },
  )
}, 600_000)

afterAll(async () => {
  await app?.close()
  await h?.close()
}, 60_000)

describe('owr-a-ns6b — the scrap and rework reasons: every office or floor session, never a portal or link one', () => {
  it('the Floor supervisor (production.scan.correct, no production.scan) gets the list — scrap and rework, with their words', async () => {
    const response = await read('floorSupervisor')
    expect(response.statusCode, response.body).toBe(200)
    const reasons = (response.json() as Json).reasons as Json[]
    expect(reasons.some((reason) => reason.kind === 'SCRAP')).toBe(true)
    expect(reasons.some((reason) => reason.kind === 'REWORK')).toBe(true)
    for (const reason of reasons) expect(reason.label).toEqual({ it: expect.any(String), en: expect.any(String) })
  })

  it('any office session reads them too (signed in, no right needed)', async () => {
    const response = await read('anyOffice')
    expect(response.statusCode, response.body).toBe(200)
    expect(((response.json() as Json).reasons as Json[]).length).toBeGreaterThan(0)
  })

  it('a portal session — even one holding the scan rights — and a link are refused', async () => {
    for (const session of ['portal', 'link']) {
      const response = await read(session)
      expect(response.statusCode, `${session}: ${response.body}`).toBe(403)
      expect(response.body).not.toContain('"reasons"')
    }
  })

  it('the answer carries only codes, words and look — no name, no count, no money', async () => {
    const body = (await read('floorSupervisor')).body
    expect(body).not.toMatch(NAME_COUNT_MONEY)
    for (const reason of (JSON.parse(body) as Json).reasons as Json[]) expect(Object.keys(reason).sort()).toEqual(REASON_KEYS)
  })
})
