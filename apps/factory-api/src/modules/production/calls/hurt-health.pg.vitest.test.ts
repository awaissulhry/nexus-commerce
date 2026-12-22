import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { SYSTEM_ROLE_TEMPLATES } from '@nexus/factory-domain/auth/roles/templates'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Permission } from '@nexus/factory-domain/core/permissions'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedAndon } from '../../../../../../packages/factory-db/seed/andon'
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedFiles } from '../../../../../../packages/factory-db/seed/files'
import { seed as seedNumbering } from '../../../../../../packages/factory-db/seed/numbering'
import { seed as seedReasons } from '../../../../../../packages/factory-db/seed/reasons'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { callerFor } from '../../../core/command'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { startHarness, type Harness } from '../../../platform/auth/sessions/testing/harness'
import { systemContext } from '../../../platform/outbox/system'
import { hurtCallClosed } from '../../safety/incidents/hurt-calls'

/**
 * Who reads the health in a call for a person who is hurt, on the real app and a throwaway database (safety/incidents/call-health, THE rule):
 * everybody who hears it while it is open; once it is closed the one who called; the safety people through their own door, which records it. The words, the answer, the name, the
 * photos and voice notes, the history and the kept answers of the commands. And what the record keeps for safety: everybody who came, and
 * the report made of the call. Every name is made up.
 */

let h: Harness
let app: FastifyInstance
const ns = 'hurt-health'
const idOf = (key: string) => seedUuid(ns, key)
const A = {
  tenant: idOf('tenant'),
  companyA: idOf('company:A'),
  companyB: idOf('company:B'),
  siteA1: idOf('site:A1'),
  siteB1: idOf('site:B1'),
  sew1: idOf('site:A1:station:SEW-01'),
  operator: idOf('worker:A1:operator'),
  lead: idOf('worker:A1:lead'),
  b1Operator: idOf('worker:B1:operator'),
  tablet: newId(),
  looseTablet: newId(),
  phone: newId(),
  leadPhone: newId(),
  b1Phone: newId(),
}
const floorAt = (deviceId: string, actorId: string, site = { companyId: A.companyA, siteId: A.siteA1 }): SessionContext => ({
  audience: 'floor',
  tenantId: A.tenant,
  actorId,
  siteId: site.siteId,
  deviceId,
  grants: [{ permissions: ['floor.work'] as Permission[], companies: [site.companyId], sites: [site.siteId], parties: 'all' }],
})
const OFFICE = newId()
const SAFETY = newId()
const officeWith = (actorId: string, permissions: Permission[]): SessionContext => ({ audience: 'office', tenantId: A.tenant, actorId, grants: [{ permissions, companies: 'all', sites: 'all', parties: 'all' }] }) as SessionContext
const SESSIONS: Record<string, SessionContext> = {
  phone: floorAt(A.phone, A.operator),
  tablet: floorAt(A.tablet, A.operator),
  looseTablet: floorAt(A.looseTablet, A.operator),
  leadPhone: floorAt(A.leadPhone, A.lead),
  b1Phone: floorAt(A.b1Phone, A.b1Operator, { companyId: A.companyB, siteId: A.siteB1 }),
  // Who answers calls: a leader on their own phone, and two of the office; only one of the office keeps the health of an accident.
  helper: { ...floorAt(A.leadPhone, A.lead), grants: [{ permissions: ['floor.work', 'floor.lead', 'production.calls.answer'] as Permission[], companies: [A.companyA], sites: [A.siteA1], parties: 'all' }] } as SessionContext,
  office: officeWith(OFFICE, ['production.calls.view', 'production.calls.answer', 'files.read']),
  safety: officeWith(SAFETY, ['production.calls.view', 'production.calls.answer', 'files.read', 'safety.incidents.view', 'safety.incidents.report', 'safety.incidents.manage', 'safety.incidents.people']),
}
/** Every ready-made office role that reads the calls for help and is not of the safety people: the production manager, the supervisor, maintenance, the warehouse, quality … */
const READERS = SYSTEM_ROLE_TEMPLATES.filter((role) => role.audience === 'office' && role.permissions.includes('production.calls.view') && !role.permissions.includes('safety.incidents.people'))
for (const role of READERS) SESSIONS[role.key] = officeWith(newId(), role.permissions as Permission[])

type Json = Record<string, any>
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await h.db.admin.query(sql, values)).rows as T[]
const run = randomBytes(4).toString('hex')
let count = 0
const clientId = () => `health-${run}-${++count}`
const call = (session: string, method: 'GET' | 'POST', url: string, payload?: object) =>
  app.inject({ method, url, headers: { 'x-test-session': session, ...(method === 'GET' ? {} : { 'idempotency-key': `h-${run}-${++count}` }) }, ...(payload ? { payload } : {}) })
async function hurt(session: string, extra: object = {}): Promise<Json> {
  const response = await call(session, 'POST', '/production/calls/station', { code: 'SAFETY', clientEventId: clientId(), ...extra })
  expect([200, 201], response.body).toContain(response.statusCode)
  return response.json()
}

beforeAll(async () => {
  h = await startHarness('hurt_health')
  await seedCore({ db: h.database, namespace: ns })
  await seedReasons({ db: h.database, namespace: ns })
  await seedAndon({ db: h.database, namespace: ns })
  await seedFiles({ db: h.database, namespace: ns })
  await seedNumbering({ db: h.database, namespace: ns })
  const tablet = `INSERT INTO "Device" (id, "tenantId", "companyId", "siteId", "stationId", mode, name, kind, status, "enrolledAt") VALUES ($1, $2, $3, $4, $5, 'STATION', $6, 'TABLET', 'ACTIVE', now())`
  await admin(tablet, [A.tablet, A.tenant, A.companyA, A.siteA1, A.sew1, 'Sewing tablet'])
  await admin(tablet, [A.looseTablet, A.tenant, A.companyA, A.siteA1, null, 'Tablet at no station'])
  const phone = `INSERT INTO "Device" (id, "tenantId", "companyId", "siteId", mode, "personalWorkerId", name, kind, status, "enrolledAt") VALUES ($1, $2, $3, $4, 'PHONE', $5, $6, 'HANDHELD', 'ACTIVE', now())`
  await admin(phone, [A.phone, A.tenant, A.companyA, A.siteA1, A.operator, 'Operator phone'])
  await admin(phone, [A.leadPhone, A.tenant, A.companyA, A.siteA1, A.lead, 'Leader phone'])
  await admin(phone, [A.b1Phone, A.tenant, A.companyB, A.siteB1, A.b1Operator, 'B1 phone'])
  for (const [id, name] of [[OFFICE, 'Made-up Office'], [SAFETY, 'Made-up Safety']] as const) await admin(`INSERT INTO "User" (id, "tenantId", email, "displayName", status) VALUES ($1, $2, $3, $4, 'ACTIVE')`, [id, A.tenant, `${id}@example.test`, name])
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database: h.database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null) },
  )
}, 600_000)

afterAll(async () => {
  await app?.close()
  await h?.close()
}, 60_000)


const WORDS = 'Made-up: bleeding at the hand'
const ANSWER = 'Made-up: bandaged and brought to the doctor'
const ok = async (session: string, method: 'GET' | 'POST', url: string, payload?: object): Promise<Json> => {
  const response = await call(session, method, url, payload)
  expect([200, 201], response.body).toContain(response.statusCode)
  return response.json()
}
/** What the safety people read of a closed call, through the door that records who looked. */
const opened = async (id: string): Promise<Json> => (await ok('safety', 'POST', `/safety/incidents/calls/${id}/open`)).calls.find((entry: Json) => entry.id === id)
/** Everything the database keeps for good or answers again: the history and the commands' kept answers. */
const kept = async () => JSON.stringify([await admin('SELECT "before", "after", reason FROM "AuditLog" WHERE "recordType" = \'HelpCall\''), await admin(`SELECT response FROM "IdempotencyReceipt" WHERE scope LIKE 'production.%'`)])

describe('the health in a call for a person who is hurt', () => {
  let id: string

  it('while it is open everybody who hears it reads its words: they must find the person and know what to bring', async () => {
    const sent = await hurt('phone', { note: WORDS })
    id = sent.call.id
    expect(sent.call.note).toBe(WORDS)
    for (const reader of ['office', 'safety']) expect((await ok(reader, 'GET', `/production/calls/${id}`)).call).toMatchObject({ note: WORDS, healthHidden: false })
    // Two come; one of them cannot after all.
    expect((await ok('helper', 'POST', `/production/calls/${id}/on-the-way`, {})).call.note).toBe(WORDS)
    await ok('office', 'POST', `/production/calls/${id}/on-the-way`, {})
    await ok('office', 'POST', `/production/calls/${id}/not-coming`, {})
    await ok('helper', 'POST', `/production/calls/${id}/here`, {})
  })

  it('once it is closed only the one who called reads the words, the answer and the name, and safety through their door', async () => {
    const solved = (await ok('helper', 'POST', `/production/calls/${id}/solve`, { resolutionNote: ANSWER })).call
    expect(solved).toMatchObject({ status: 'SOLVED', note: null, resolutionNote: null, caller: null, healthHidden: true })
    const office = (await ok('office', 'GET', `/production/calls/${id}`)).call
    expect(office).toMatchObject({ note: null, resolutionNote: null, caller: null, calledBy: null, healthHidden: true, report: null })
    const listed = (await ok('office', 'GET', `/production/calls?siteId=${A.siteA1}&status=ANSWERED`).catch(() => ok('office', 'GET', `/production/calls?siteId=${A.siteA1}`))).calls as Json[]
    for (const row of listed.filter((entry) => entry.id === id)) expect(row).toMatchObject({ note: null, calledBy: null, healthHidden: true })
    // The safety people read it through their door only.
    expect((await ok('safety', 'GET', `/production/calls/${id}`)).call).toMatchObject({ note: null, resolutionNote: null, healthHidden: true, healthOpens: true })
    expect(await opened(id)).toMatchObject({ words: WORDS, answer: ANSWER })
  })

  it('no ready-made role of the office reads them through any route: the list, the call, its files, the paid pause; only place, time and state', async () => {
    const keys = READERS.map((role) => role.key)
    for (const key of ['production_manager', 'floor_supervisor', 'maintenance', 'quality_inspector', 'warehouse', 'read_only']) expect(keys).toContain(key)
    const name = (await admin<{ name: string }>(`SELECT "displayName" AS name FROM "Worker" WHERE id = $1`, [A.operator]))[0]!.name
    for (const key of keys) {
      const one = await call(key, 'GET', `/production/calls/${id}`)
      expect(one.statusCode, `${key} ${one.body}`).toBe(200)
      expect(one.json().call, key).toMatchObject({ status: 'SOLVED', note: null, resolutionNote: null, caller: null, calledBy: null, waiting: null, healthHidden: true })
      const all = await call(key, 'GET', `/production/calls?siteId=${A.siteA1}`)
      expect(all.statusCode, `${key} ${all.body}`).toBe(200)
      const row = (all.json().calls as Json[]).find((entry) => entry.id === id)
      if (row) expect(row, key).toMatchObject({ note: null, calledBy: null, healthHidden: true })
      for (const body of [one.body, JSON.stringify(row ?? {})]) {
        expect(body, key).not.toMatch(/bleeding|bandaged/)
        expect(body, key).not.toContain(name)
      }
    }
  })

  it('who closed their own call is not named by it, and the pause it booked shows no way from their name to it', async () => {
    const own = (await hurt('tablet', { note: WORDS })).call.id as string
    await ok('tablet', 'POST', `/production/calls/station/${own}/solve`, {})
    const blocks = await admin<{ id: string }>(`SELECT id FROM "OffStandardEntry" WHERE "helpCallId" = $1`, [own])
    const seen = (await ok('office', 'GET', `/production/calls/${own}`)).call
    expect((seen.timeline as Json[]).find((step) => step.step === 'SOLVED')).toMatchObject({ by: { kind: 'WORKER', name: null } })
    expect(seen.waiting).toBeNull()
    for (const block of blocks) {
      const answer = await call('production_manager', 'GET', `/production/offstandard/blocks/${block.id}`)
      if (answer.statusCode === 200) expect(answer.json().block.helpCallId).toBeNull()
    }
    // The history: that words were written, that somebody was named, never who (its actor is who pressed, as in every history).
    const rows = await admin<{ after: Json }>(`SELECT after FROM "AuditLog" WHERE "recordType" = 'HelpCall' AND "recordId" = $1`, [own])
    expect(JSON.stringify(rows)).not.toContain(A.operator)
  })

  it('the record says everybody who came, with their times, also the one who could not', async () => {
    const { call: record } = await ok('safety', 'GET', `/production/calls/${id}`)
    expect(record.comers).toEqual([])
    expect((record.came as Json[]).map((one) => [one.by.kind, one.here !== null, one.ended])).toEqual([
      ['WORKER', true, 'CLOSED'],
      ['USER', false, 'WITHDREW'],
    ])
    // The list of what waits for a report has them too, for the draft; the one of the office by name.
    const { calls } = await ok('safety', 'GET', '/safety/incidents/calls')
    const row = (calls as Json[]).find((entry) => entry.id === id)!
    expect(row).toMatchObject({ closedByNobody: false })
    expect((row.came as Json[]).map((one) => [one.office, one.name === null, one.withdrew])).toEqual([[false, expect.any(Boolean), false], [true, false, true]])
    expect(JSON.stringify(row)).not.toMatch(/bleeding|bandaged/)
  })

  it('no history row and no kept answer of a command holds a word of it, only that words were written', async () => {
    const found = await kept()
    expect(found).not.toMatch(/bleeding|bandaged/)
    expect(found).toContain('(words were written)')
    // Taken back with a reason: the reason joins the words of the call, for who may read them.
    const second = (await hurt('tablet')).call.id as string
    await ok('office', 'POST', `/production/calls/${second}/cancel`, { reason: 'Made-up: only a scratch' })
    expect(await kept()).not.toContain('only a scratch')
    expect((await opened(second)).words).toBe('Made-up: only a scratch')
    expect((await ok('office', 'GET', `/production/calls/${second}`)).call.note).toBeNull()
    // Somebody else said that it was a mistake: safety asks first. Their own mistake asks nothing.
    const systemCaller = callerFor(h.database, systemContext(A.tenant, newId()))
    expect(await hurtCallClosed(systemCaller, { callId: second })).toBe(true)
    const own = (await hurt('tablet')).call.id as string
    await ok('tablet', 'POST', `/production/calls/station/${own}/cancel`, {})
    expect(await hurtCallClosed(systemCaller, { callId: own })).toBe(false)
    const { calls } = await ok('safety', 'GET', '/safety/incidents/calls')
    expect((calls as Json[]).find((entry) => entry.id === second)).toMatchObject({ calledOff: true, closedByNobody: false })
    expect((calls as Json[]).some((entry) => entry.id === own)).toBe(false)
    await ok('safety', 'POST', `/safety/incidents/calls/${second}/no-report`, { reason: 'BY_MISTAKE' })
  })

  it('its photos and voice notes: open for who hears it, then for safety only', async () => {
    const third = (await hurt('phone')).call.id as string
    const fileId = newId()
    await admin(`DO $$ BEGIN SET LOCAL session_replication_role = replica;
      INSERT INTO "StoredFile" (id, "tenantId", "companyId", "storeAccountId", "storageKey", kind, "contentType", "sizeBytes", sha256, "originalName", "recordType", "recordId", visibility, "floorSiteId", status, "availableAt")
      SELECT '${fileId}', '${A.tenant}', '${A.companyA}', (SELECT id FROM "IntegrationAccount" WHERE "tenantId" = '${A.tenant}' AND provider = 'R2' LIMIT 1), 'made-up/${fileId}', 'PHOTO', 'image/jpeg', 3, repeat('a', 64), 'photo.jpg', 'HelpCall', '${third}', '{OFFICE,FLOOR}', '${A.siteA1}', 'AVAILABLE', now();
      END $$`)
    const sees = async (session: string) => [(await call(session, 'GET', `/files/${fileId}`)).statusCode, ((await ok(session, 'GET', `/files?recordType=HelpCall&recordId=${third}`)).files as Json[]).length]
    expect(await sees('office')).toEqual([200, 1])
    await ok('phone', 'POST', `/production/calls/station/${third}/solve`, {})
    expect(await sees('office')).toEqual([404, 0])
    expect(await sees('safety')).toEqual([404, 0])
    expect((await opened(third)).files).toMatchObject([{ id: fileId }])
  })

  it('a call nobody closed, closed by the system when its person calls anew, waits for a report as well', async () => {
    const old = (await hurt('phone')).call.id as string
    await admin(`DO $$ BEGIN SET LOCAL session_replication_role = replica; UPDATE "HelpCall" SET "sentAt" = "sentAt" - interval '3 hours', "createdAt" = "createdAt" - interval '3 hours', "rungAt" = NULL, "pressedAgainAt" = NULL WHERE id = '${old}'; END $$`)
    const anew = await hurt('phone')
    expect(anew.call.id).not.toBe(old)
    expect(await hurtCallClosed(callerFor(h.database, systemContext(A.tenant, newId())), { callId: old })).toBe(true)
    const { calls } = await ok('safety', 'GET', '/safety/incidents/calls')
    expect((calls as Json[]).find((entry) => entry.id === old)).toMatchObject({ closedByNobody: true })
    // The new one is open: it asks nothing yet.
    expect((calls as Json[]).some((entry) => entry.id === anew.call.id)).toBe(false)
  })

  it('the report made of it stands on the call', async () => {
    const made = (await ok('safety', 'POST', '/safety/incidents', { companyId: A.companyA, siteId: A.siteA1, kind: 'INJURY', occurredAt: new Date(Date.now() - 60_000).toISOString(), what: 'Made-up cut', place: 'Seed hall', helpCallId: id })).incident
    expect((await ok('office', 'GET', `/production/calls/${id}`)).call.report).toEqual({ id: made.id, number: made.number })
  })
})
