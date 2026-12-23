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
import { uploadBody } from '../../../platform/files/testing/office-only'
import { ruleContext } from '../../../platform/notifications/fan-out'
import { systemContext } from '../../../platform/outbox/system'
import { hurtCallClosed } from './hurt-calls'
import { INCIDENT_RULES } from './notices'

/**
 * What a call for a hurt person leaves behind, read by the READY-MADE roles as they stand (never by a session made up for the test): the safety
 * people open who called and what was said, each opening recorded; everybody else finds no way to it, neither in the calls, nor in the history,
 * nor in what was refused on its way. On the real app and a throwaway database. Every name is made up.
 */

let h: Harness
let app: FastifyInstance
const ns = 'hurt-people'
const idOf = (key: string) => seedUuid(ns, key)
const A = {
  tenant: idOf('tenant'),
  companyA: idOf('company:A'),
  siteA1: idOf('site:A1'),
  operator: idOf('worker:A1:operator'),
  lead: idOf('worker:A1:lead'),
  phone: newId(),
  leadPhone: newId(),
}
const floorAt = (deviceId: string, actorId: string, permissions: Permission[]): SessionContext =>
  ({ audience: 'floor', tenantId: A.tenant, actorId, siteId: A.siteA1, deviceId, grants: [{ permissions, companies: [A.companyA], sites: [A.siteA1], parties: 'all' }] }) as SessionContext
const OFFICE_ROLES = SYSTEM_ROLE_TEMPLATES.filter((role) => role.audience === 'office')
const USER = new Map(OFFICE_ROLES.map((role) => [role.key, newId()]))
const SESSIONS: Record<string, SessionContext> = {
  phone: floorAt(A.phone, A.operator, ['floor.work']),
  helper: floorAt(A.leadPhone, A.lead, ['floor.work', 'floor.lead', 'production.calls.answer'] as Permission[]),
}
for (const role of OFFICE_ROLES) {
  SESSIONS[role.key] = { audience: 'office', tenantId: A.tenant, actorId: USER.get(role.key)!, grants: [{ permissions: role.permissions as Permission[], companies: 'all', sites: 'all', parties: 'all' }] } as SessionContext
}
const SAFETY_ROLES = OFFICE_ROLES.filter((role) => role.permissions.includes('safety.incidents.people')).map((role) => role.key)
const OTHERS = OFFICE_ROLES.filter((role) => !role.permissions.includes('safety.incidents.people')).map((role) => role.key)

type Json = Record<string, any>
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await h.db.admin.query(sql, values)).rows as T[]
const run = randomBytes(4).toString('hex')
let count = 0
const call = (session: string, method: 'GET' | 'POST' | 'PATCH', url: string, payload?: object) =>
  app.inject({ method, url, headers: { 'x-test-session': session, ...(method === 'GET' ? {} : { 'idempotency-key': `p-${run}-${++count}` }) }, ...(payload ? { payload } : {}) })
const ok = async (session: string, method: 'GET' | 'POST' | 'PATCH', url: string, payload?: object): Promise<Json> => {
  const response = await call(session, method, url, payload)
  expect([200, 201], `${session} ${url} ${response.body}`).toContain(response.statusCode)
  return response.json()
}
const hurt = async (session: string, note?: string): Promise<string> => (await ok(session, 'POST', '/production/calls/station', { code: 'SAFETY', clientEventId: `people-${run}-${++count}`, ...(note ? { note } : {}) })).call.id
const system = () => callerFor(h.database, systemContext(A.tenant, newId()))
const waiting = async (session: string, id: string) => ((await ok(session, 'GET', '/safety/incidents/calls')).calls as Json[]).find((row) => row.id === id)

let NAME: string
const WORDS = 'Made-up: bleeding at the hand'
const ANSWER = 'Made-up: bandaged and brought to the doctor'

beforeAll(async () => {
  h = await startHarness('hurt_people')
  await seedCore({ db: h.database, namespace: ns })
  await seedReasons({ db: h.database, namespace: ns })
  await seedAndon({ db: h.database, namespace: ns })
  await seedFiles({ db: h.database, namespace: ns })
  await seedNumbering({ db: h.database, namespace: ns })
  const phone = `INSERT INTO "Device" (id, "tenantId", "companyId", "siteId", mode, "personalWorkerId", name, kind, status, "enrolledAt") VALUES ($1, $2, $3, $4, 'PHONE', $5, $6, 'HANDHELD', 'ACTIVE', now())`
  await admin(phone, [A.phone, A.tenant, A.companyA, A.siteA1, A.operator, 'Made-up phone of one person'])
  await admin(phone, [A.leadPhone, A.tenant, A.companyA, A.siteA1, A.lead, 'Leader phone'])
  for (const [key, id] of USER) await admin(`INSERT INTO "User" (id, "tenantId", email, "displayName", status) VALUES ($1, $2, $3, $4, 'ACTIVE')`, [id, A.tenant, `${id}@example.test`, `Made-up ${key}`])
  NAME = (await admin<{ name: string }>(`SELECT "displayName" AS name FROM "Worker" WHERE id = $1`, [A.operator]))[0]!.name
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database: h.database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null) },
  )
}, 600_000)

afterAll(async () => {
  await app?.close()
  await h?.close()
}, 60_000)

describe('what a call for a hurt person leaves behind', () => {
  let solved: string
  let fileId: string

  it('the safety people are the ready-made roles with the right, and hold no right to the calls themselves', () => {
    expect(SAFETY_ROLES.sort()).toEqual(['hr', 'owner', 'safety_officer'])
    for (const key of ['hr', 'safety_officer']) expect(OFFICE_ROLES.find((role) => role.key === key)!.permissions).not.toContain('production.calls.view')
  })

  it('each of them opens who called, the words, the answer and the files, from the call that waits; every opening is recorded', async () => {
    solved = await hurt('phone', WORDS)
    // A photo, really sent: the store is asked for it when somebody opens it.
    const { bytes, body } = uploadBody('made-up-hand.jpg', 'image/jpeg')
    const announced = await ok('phone', 'POST', `/production/calls/${solved}/files`, body)
    const put = await app.inject({ method: 'PUT', url: announced.upload.url, headers: announced.upload.headers, payload: bytes })
    expect(put.statusCode, put.body).toBeLessThan(300)
    fileId = announced.file.id
    await ok('phone', 'POST', `/production/calls/${solved}/files/${fileId}/complete`)
    await ok('helper', 'POST', `/production/calls/${solved}/on-the-way`, {})
    await ok('helper', 'POST', `/production/calls/${solved}/here`, {})
    await ok('helper', 'POST', `/production/calls/${solved}/solve`, { resolutionNote: ANSWER })
    for (const key of SAFETY_ROLES) {
      expect(await waiting(key, solved), key).toMatchObject({ canOpen: true, calledOff: false, takenBack: false })
      const opened = await ok(key, 'POST', `/safety/incidents/calls/${solved}/open`)
      expect(opened, key).toMatchObject({ recorded: true, calls: [{ id: solved, caller: NAME, words: WORDS, answer: ANSWER, erased: false, files: [{ id: fileId, kind: 'PHOTO' }] }] })
      expect((await ok(key, 'POST', `/safety/incidents/calls/${solved}/files/${fileId}/open`)).download.url, key).toEqual(expect.any(String))
      expect(await admin(`SELECT what::text AS what, "employeeId" FROM "ProtectedView" WHERE "recordType" = 'HURT_CALL' AND "recordId" = $1 AND "viewerId" = $2 ORDER BY "viewedAt"`, [solved, USER.get(key)])).toEqual([{ what: 'OPEN', employeeId: null }, { what: 'COPY', employeeId: null }])
    }
    // Neither the kept answers of the openings nor the history hold a word or a name of it.
    const kept = JSON.stringify([await admin(`SELECT response FROM "IdempotencyReceipt" WHERE scope LIKE 'safety.%'`), await admin(`SELECT "before", "after", reason FROM "AuditLog" WHERE action LIKE 'safety.open%'`)])
    expect(kept).not.toMatch(/bleeding|bandaged/)
    expect(kept).not.toContain(NAME)
  })

  it('no other ready-made role opens them, and a wrong id says the same as none', async () => {
    for (const key of OTHERS) {
      for (const url of [`/safety/incidents/calls/${solved}/open`, `/safety/incidents/calls/${solved}/files/${fileId}/open`]) {
        const answer = await call(key, 'POST', url)
        expect([403, 404], `${key} ${answer.body}`).toContain(answer.statusCode)
        expect(answer.body, key).not.toMatch(/bleeding|bandaged/)
      }
    }
    expect((await call('phone', 'POST', `/safety/incidents/calls/${solved}/open`)).statusCode).toBeGreaterThanOrEqual(401)
    expect((await call('hr', 'POST', `/safety/incidents/calls/${newId()}/open`)).statusCode).toBe(404)
    expect((await call('hr', 'POST', `/safety/incidents/calls/${solved}/files/${newId()}/open`)).statusCode).toBe(404)
  })

  it('once the report is made of it, the same opens from the report', async () => {
    const { incident } = await ok('safety_officer', 'POST', '/safety/incidents', { companyId: A.companyA, siteId: A.siteA1, kind: 'INJURY', occurredAt: new Date(Date.now() - 60_000).toISOString(), what: 'Made-up cut', place: 'Seed hall', helpCallId: solved })
    const read = await ok('hr', 'GET', `/safety/incidents/${incident.id}`)
    expect(read.incident).toMatchObject({ canPeople: true, fromCall: { id: solved } })
    expect((await ok('hr', 'POST', `/safety/incidents/calls/${read.incident.fromCall.id}/open`)).calls[0]).toMatchObject({ caller: NAME, words: WORDS })
    expect(await waiting('hr', solved)).toBeUndefined()
  })

  it('taken back by the one who called after somebody stood there: it waits; before anybody came: it asks nothing', async () => {
    const helped = await hurt('phone', WORDS)
    await ok('helper', 'POST', `/production/calls/${helped}/on-the-way`, {})
    await ok('helper', 'POST', `/production/calls/${helped}/here`, {})
    await ok('phone', 'POST', `/production/calls/station/${helped}/cancel`, {})
    expect(await hurtCallClosed(system(), { callId: helped })).toBe(true)
    expect(await waiting('safety_officer', helped)).toMatchObject({ takenBack: true, calledOff: false, closedByNobody: false })

    const onTheirWay = await hurt('phone')
    await ok('helper', 'POST', `/production/calls/${onTheirWay}/on-the-way`, {})
    await ok('phone', 'POST', `/production/calls/station/${onTheirWay}/cancel`, {})
    expect(await hurtCallClosed(system(), { callId: onTheirWay })).toBe(false)
    expect(await waiting('safety_officer', onTheirWay)).toBeUndefined()
  })

  it('the history says that it was pressed, never who and on which device, but to the safety people; asked for the person it finds nothing', async () => {
    const auditors = OFFICE_ROLES.filter((role) => role.permissions.includes('audit.read')).map((role) => role.key)
    expect(auditors).toEqual(expect.arrayContaining(['admin', 'owner', 'production_manager']))
    // The same person works too: those rows stay as they are.
    const [mine] = await admin<{ requestId: string }>(`SELECT "requestId" FROM "AuditLog" WHERE "recordType" = 'HelpCall' AND "recordId" = $1 AND "actorId" = $2 LIMIT 1`, [solved, A.operator])
    for (const key of auditors) {
      const reads = SAFETY_ROLES.includes(key)
      const bodies = [
        (await ok(key, 'GET', `/audit?recordType=HelpCall&recordId=${solved}`)).entries,
        (await ok(key, 'GET', `/audit/HelpCall/${solved}`)).entries,
        (await ok(key, 'GET', `/audit/search?recordType=HelpCall&recordId=${solved}`)).entries,
        (await ok(key, 'GET', `/audit/search?requestId=${encodeURIComponent(mine!.requestId)}`)).entries,
      ] as Json[][]
      for (const entries of bodies) {
        const pressed = entries.filter((row) => row.audience === 'FLOOR')
        expect(pressed.length, key).toBeGreaterThan(0)
        for (const row of pressed) expect([row.actorId === null, row.deviceId === null], `${key} ${row.action}`).toEqual(reads ? [false, false] : [true, true])
        if (!reads) for (const secret of [A.operator, A.phone, NAME]) expect(JSON.stringify(pressed), key).not.toContain(secret)
      }
      const found = (await ok(key, 'GET', `/audit?actorId=${A.operator}&recordType=HelpCall`)).entries as Json[]
      expect(found.length > 0, key).toBe(reads)
      expect(((await ok(key, 'GET', `/audit/search?actorId=${A.operator}&recordType=HelpCall`)).entries as Json[]).length > 0, key).toBe(reads)
      const one = bodies[0]!.find((row) => row.audience === 'FLOOR' && row.action === 'production.sendCall')!
      const entry = await ok(key, 'GET', `/audit/entries/${one.id}`)
      expect(entry.entry.actorId === null, key).toBe(!reads)
      expect(JSON.stringify(entry).includes(A.operator), key).toBe(reads)
    }
  })

  it('one that was refused on its way: whole while it is open, somebody may be hurt; closed it says neither who nor where from', async () => {
    const refusedId = newId()
    const viewers = OFFICE_ROLES.filter((role) => role.permissions.includes('floorsync.view')).map((role) => role.key)
    expect(viewers).toEqual(expect.arrayContaining(['admin', 'production_manager']))
    await admin(`DO $$ BEGIN SET LOCAL session_replication_role = replica;
      INSERT INTO "FloorRefusedAction" (id, "tenantId", "companyId", "siteId", "deviceId", "clientEventId", kind, "deviceSeq", code, message, fix, final, summary, payload, "workerId", "createdById", "serverTime", status, "updatedAt")
      VALUES ('${refusedId}', '${A.tenant}', '${A.companyA}', '${A.siteA1}', '${A.phone}', 'made-up-refused', 'andon.call.send', 1, 'TYPE_INACTIVE', 'Made-up refusal', 'Ask your leader', true, '{}', '${JSON.stringify({ code: 'SAFETY', note: WORDS })}', '${A.operator}', '${A.operator}', now(), 'OPEN', now());
      INSERT INTO "AuditLog" (id, "tenantId", "companyId", "siteId", at, audience, "actorId", "deviceId", action, "recordType", "recordId", "requestId")
      VALUES (gen_random_uuid(), '${A.tenant}', '${A.companyA}', '${A.siteA1}', now(), 'FLOOR', '${A.operator}', '${A.phone}', 'floorsync.recordRefused', 'FloorRefusedAction', '${refusedId}', 'made-up-refused-request');
      END $$`)
    for (const key of viewers) expect((await ok(key, 'GET', `/floor-sync/refused/${refusedId}`)).refused, key).toMatchObject({ healthHidden: false, deviceId: A.phone, payload: { note: WORDS } })
    const closed = await ok('production_manager', 'POST', `/floor-sync/refused/${refusedId}/discard`, { reason: 'Made-up: Seed was brought to the doctor', version: 1 })
    expect(closed.refused).toMatchObject({ status: 'DISCARDED', healthHidden: true, deviceId: null, discardReason: null })
    for (const key of viewers) {
      const reads = SAFETY_ROLES.includes(key)
      const one = (await ok(key, 'GET', `/floor-sync/refused/${refusedId}`)).refused as Json
      const row = ((await ok(key, 'GET', '/floor-sync/refused?status=ALL')).refused as Json[]).find((entry) => entry.id === refusedId)!
      expect([one.healthHidden, row.healthHidden], key).toEqual([!reads, !reads])
      if (reads) continue
      expect(one, key).toMatchObject({ worker: null, workerHidden: true, device: null, payload: {} })
      for (const body of [JSON.stringify(one), JSON.stringify(row)]) for (const secret of [A.operator, A.phone, NAME, 'bleeding', 'doctor']) expect(body, key).not.toContain(secret)
    }
    // Asked for the phone it came from, it is not in the answer: the question itself would name the person.
    for (const [key, there] of [['production_manager', false], ['owner', true]] as const) {
      expect(((await ok(key, 'GET', `/floor-sync/refused?status=ALL&deviceId=${A.phone}`)).refused as Json[]).some((entry) => entry.id === refusedId), key).toBe(there)
    }
    const history = async (key: string) => (await ok(key, 'GET', `/audit/FloorRefusedAction/${refusedId}`)).entries as Json[]
    expect(JSON.stringify(await history('owner'))).toContain(A.operator)
    expect(JSON.stringify(await history('production_manager'))).not.toMatch(new RegExp(`${A.operator}|${A.phone}|doctor`))
  })

  it('a refused answer is as open as the call it answers; a refused call nobody closed is whole for one day', async () => {
    const [answerId, oldId, eventId, pauseId] = [newId(), newId(), newId(), newId()]
    const row = (id: string, kind: string, payload: object, age: string) => `INSERT INTO "FloorRefusedAction" (id, "tenantId", "companyId", "siteId", "deviceId", "clientEventId", kind, "deviceSeq", code, message, fix, final, summary, payload, "workerId", "createdById", "serverTime", status, "updatedAt")
      VALUES ('${id}', '${A.tenant}', '${A.companyA}', '${A.siteA1}', '${A.leadPhone}', '${id}', '${kind}', 1, 'CALL_CLOSED', 'Made-up refusal', 'Ask your leader', true, '{}', '${JSON.stringify(payload)}', '${A.lead}', '${A.lead}', now() - interval '${age}', 'OPEN', now());`
    // A call that arrived and was sent again because its answer was lost: only the ledger of the device says it.
    await admin(`DO $$ BEGIN SET LOCAL session_replication_role = replica;
      ${row(answerId, 'andon.call.answer', { callId: solved, step: 'SOLVE', resolutionNote: ANSWER }, '1 minute')}
      ${row(oldId, 'andon.call.send', { code: 'SAFETY', note: WORDS }, '25 hours')}
      INSERT INTO "FloorSyncEvent" (id, "tenantId", "siteId", "deviceId", "clientEventId", kind, "deviceSeq", "serverTime", outcome, "resultType", "resultId", "requestId")
      VALUES ('${eventId}', '${A.tenant}', '${A.siteA1}', '${A.phone}', 'made-up-again', 'andon.call.send', 7, now(), 'ACCEPTED', 'HelpCall', '${solved}', 'made-up-again-request');
      INSERT INTO "AuditLog" (id, "tenantId", "companyId", "siteId", at, audience, "actorId", "deviceId", action, "recordType", "recordId", "requestId")
      VALUES (gen_random_uuid(), '${A.tenant}', '${A.companyA}', '${A.siteA1}', now(), 'FLOOR', '${A.operator}', '${A.phone}', 'floorsync.recordEvent', 'FloorSyncEvent', '${eventId}', 'made-up-again-request');
      INSERT INTO "AuditLog" (id, "tenantId", "companyId", "siteId", at, audience, "actorId", "deviceId", action, "recordType", "recordId", "requestId")
      VALUES (gen_random_uuid(), '${A.tenant}', '${A.companyA}', '${A.siteA1}', now(), 'FLOOR', '${A.operator}', '${A.phone}', 'production.bookWaiting', 'OffStandardEntry', '${pauseId}', 'made-up-again-request');
      END $$`)
    for (const id of [answerId, oldId]) {
      expect((await ok('production_manager', 'GET', `/floor-sync/refused/${id}`)).refused).toMatchObject({ status: 'OPEN', healthHidden: true, worker: null, device: null, payload: {} })
      expect((await ok('owner', 'GET', `/floor-sync/refused/${id}`)).refused).toMatchObject({ status: 'OPEN', healthHidden: false })
    }
    const pressed = async (key: string, url: string) => ((await ok(key, 'GET', url)).entries as Json[]).filter((entry) => entry.requestId === 'made-up-again-request')
    expect(await pressed('production_manager', '/audit?recordType=FloorSyncEvent')).toMatchObject([{ actorId: null, deviceId: null, recordId: null }])
    expect(await pressed('production_manager', `/audit?actorId=${A.operator}`)).toEqual([])
    expect((await pressed('owner', `/audit?actorId=${A.operator}`)).map((entry) => entry.recordId).sort()).toEqual([eventId, pauseId].sort())
    // The pause the same press booked has a page that names the person: no way to it from the history.
    const [ledger] = await pressed('production_manager', '/audit?recordType=FloorSyncEvent')
    expect((await ok('production_manager', 'GET', `/audit/entries/${ledger!.id}`)).siblings).toMatchObject([{ recordType: 'OffStandardEntry', recordId: null }])
    expect((await ok('owner', 'GET', `/audit/entries/${ledger!.id}`)).siblings).toMatchObject([{ recordType: 'OffStandardEntry', recordId: pauseId }])
  })

  it('a refused report of an accident says who was hurt to the safety people only, from the moment it came', async () => {
    const [named, words, plain] = [newId(), newId(), newId()]
    const report = (id: string, payload: object) => `INSERT INTO "FloorRefusedAction" (id, "tenantId", "companyId", "siteId", "deviceId", "clientEventId", kind, "deviceSeq", code, message, fix, final, summary, payload, "workerId", "createdById", "serverTime", status, "updatedAt")
      VALUES ('${id}', '${A.tenant}', '${A.companyA}', '${A.siteA1}', '${A.phone}', '${id}', 'safety.incident.report', 1, 'INVALID', 'Made-up refusal', 'Ask your leader', true, '{}', '${JSON.stringify(payload)}', '${A.operator}', '${A.operator}', now(), 'OPEN', now());`
    const people = [{ who: 'COLLEAGUE', outsideName: 'Made-up Nina', involvement: 'INVOLVED' }]
    await admin(`DO $$ BEGIN SET LOCAL session_replication_role = replica;
      ${report(named, { kind: 'NEAR_MISS', place: 'Made-up yard', people })}
      ${report(words, { kind: 'INJURY', place: 'Made-up yard', what: WORDS })}
      ${report(plain, { kind: 'HAZARD', place: 'Made-up yard', what: 'Made-up: oil on the floor' })}
      END $$`)
    for (const id of [named, words]) {
      const one = (await ok('production_manager', 'GET', `/floor-sync/refused/${id}`)).refused
      expect(one).toMatchObject({ status: 'OPEN', healthHidden: true, worker: null, device: null, payload: {} })
      expect(JSON.stringify(one)).not.toMatch(/Nina|bleeding/)
      expect((await ok('owner', 'GET', `/floor-sync/refused/${id}`)).refused).toMatchObject({ healthHidden: false, deviceId: A.phone })
    }
    expect((await ok('production_manager', 'GET', `/floor-sync/refused/${plain}`)).refused).toMatchObject({ healthHidden: false, payload: { kind: 'HAZARD' } })
  })

  it('one door: the pages of the calls and the file routes show a closed one to nobody of the office, the safety people neither', async () => {
    for (const key of OFFICE_ROLES.filter((role) => role.permissions.includes('production.calls.view')).map((role) => role.key)) {
      const { call: seen } = await ok(key, 'GET', `/production/calls/${solved}`)
      expect(seen, key).toMatchObject({ note: null, resolutionNote: null, caller: null, healthHidden: true, healthOpens: SAFETY_ROLES.includes(key) })
      expect(JSON.stringify(seen), key).not.toContain(NAME)
    }
    for (const key of SAFETY_ROLES) {
      expect((await call(key, 'GET', `/files/${fileId}`)).statusCode, key).toBe(404)
      expect(((await ok(key, 'GET', `/files?recordType=HelpCall&recordId=${solved}`)).files as Json[]).length, key).toBe(0)
      expect((await call(key, 'POST', `/safety/incidents/calls/${solved}/open`)).statusCode, key).toBe(200)
    }
  })
})

describe('a report of an accident that did not arrive', () => {
  const refusedOf = async (payload: object, extra: { readonly status?: string } = {}) => {
    const id = newId()
    await admin(`DO $$ BEGIN SET LOCAL session_replication_role = replica;
      INSERT INTO "FloorRefusedAction" (id, "tenantId", "companyId", "siteId", "deviceId", "clientEventId", kind, "deviceSeq", code, message, fix, final, summary, payload, "workerId", "createdById", "deviceTime", "serverTime", status, "discardedAt", "discardedBy", "discardReason", "updatedAt")
      VALUES ('${id}', '${A.tenant}', '${A.companyA}', '${A.siteA1}', '${A.phone}', '${id}', 'safety.incident.report', 1, 'INVALID', 'Made-up: the place is gone', 'Ask your leader', true, '{}', '${JSON.stringify(payload)}', '${A.operator}', '${A.operator}', now() - interval '2 hours', now(), '${extra.status ?? 'OPEN'}', ${extra.status ? "now(), 'FLOOR', 'Discarded on the phone'" : 'NULL, NULL, NULL'}, now());
      END $$`)
    return id
  }
  const HURT_ONE = { kind: 'INJURY', what: 'Made-up: fell from the ladder', machineId: newId(), language: 'en', people: [{ who: 'ME', involvement: 'INVOLVED' }, { who: 'WORKER', workerId: A.lead, involvement: 'INJURED', bodyParts: ['HAND'], nature: 'CUT' }, { who: 'COLLEAGUE', involvement: 'INJURED' }] }
  const listed = async (key: string, id: string) => ((await ok(key, 'GET', '/safety/incidents/refused')).reports as Json[]).find((row) => row.id === id)

  it('rings for the safety people of that site only, and says neither who nor which device', async () => {
    const id = await refusedOf(HURT_ONE)
    // Two people of the office with roles as they stand: one of the safety office, one of production.
    const office = await Promise.all(
      ['safety_officer', 'production_manager'].map(async (key) => {
        const [user, role] = [newId(), newId()]
        const { permissions } = OFFICE_ROLES.find((entry) => entry.key === key)!
        await admin(`INSERT INTO "User" (id, "tenantId", email, "displayName", status, locale) VALUES ($1, $2, $3, $4, 'ACTIVE', 'en')`, [user, A.tenant, `${user}@example.test`, `Made-up bell ${key}`])
        await admin(`INSERT INTO "Role" (id, "tenantId", key, name, audience, permissions) VALUES ($1, $2, $3, 'Made up', 'OFFICE', $4::text[])`, [role, A.tenant, `bell_${key}`, permissions])
        await admin(`INSERT INTO "RoleAssignment" (id, "tenantId", "userId", "roleId", "allCompanies", "validFrom") VALUES ($1, $2, $3, $4, true, now() - interval '1 day')`, [newId(), A.tenant, user, role])
        return user
      }),
    )
    const rule = INCIDENT_RULES.find((entry) => entry.name === 'safety.reportRefused')!
    const ring = (kind: string) => system().withClient((client) => client.$transaction((tx) => rule.drafts(ruleContext(tx, A.tenant, new Date()), { refusedId: id, deviceId: A.phone, kind, code: 'INVALID', final: true })))
    const drafts = await ring('safety.incident.report')
    expect(drafts.map((draft) => draft.userId)).toContain(office[0])
    expect(drafts.map((draft) => draft.userId)).not.toContain(office[1])
    for (const draft of drafts) {
      expect(draft).toMatchObject({ category: 'ALERT', messageKey: 'notifications.safety.reportRefused', anchor: `refused-report:${id}` })
      expect(JSON.stringify(draft)).not.toMatch(/Made-up phone|ladder/)
      expect(JSON.stringify(draft)).not.toContain(NAME)
    }
    expect(await ring('production.scan.report')).toEqual([])
  })

  it('the safety people see that it waits, without a name; they open it, each opening recorded; nobody else finds it', async () => {
    const id = await refusedOf(HURT_ONE)
    const lead = (await admin<{ name: string }>(`SELECT "displayName" AS name FROM "Worker" WHERE id = $1`, [A.lead]))[0]!.name
    for (const key of SAFETY_ROLES) {
      const row = await listed(key, id)
      expect(row, key).toMatchObject({ kind: 'INJURY', hurt: true, fromOwnPhone: true, thrownAway: false })
      for (const secret of [NAME, lead, 'ladder', 'Made-up phone']) expect(JSON.stringify(row), key).not.toContain(secret)
      const { report, recorded } = await ok(key, 'POST', `/safety/incidents/refused/${id}/open`)
      expect(recorded).toBe(true)
      expect(report).toMatchObject({ sender: NAME, what: 'Made-up: fell from the ladder', why: 'Made-up: the place is gone' })
      expect((report.people as Json[]).map((person) => [person.name, person.unnamed, person.involvement])).toEqual([[NAME, false, 'INVOLVED'], [lead, false, 'INJURED'], ['A colleague', true, 'INJURED']])
      expect(await admin(`SELECT what::text AS what, "employeeId" FROM "ProtectedView" WHERE "recordType" = 'REFUSED_REPORT' AND "recordId" = $1 AND "viewerId" = $2`, [id, USER.get(key)])).toEqual([{ what: 'OPEN', employeeId: null }])
    }
    for (const key of OTHERS) {
      expect((await call(key, 'GET', '/safety/incidents/refused')).statusCode, key).toBe(403)
      for (const act of ['open', 'report', 'bring-back']) expect([403, 404], `${key} ${act}`).toContain((await call(key, 'POST', `/safety/incidents/refused/${id}/${act}`)).statusCode)
    }
    const kept = JSON.stringify([await admin(`SELECT response FROM "IdempotencyReceipt" WHERE scope LIKE 'safety.%'`), await admin(`SELECT "before", "after", reason FROM "AuditLog" WHERE action LIKE 'safety.%efused%'`)])
    expect(kept).not.toMatch(/ladder/)
    expect((await call('hr', 'POST', `/safety/incidents/refused/${newId()}/open`)).statusCode).toBe(404)
  })

  it('one press makes the report of it, once, with what still holds; the report taken back as a mistake lets it wait again', async () => {
    const id = await refusedOf(HURT_ONE, { status: 'DISCARDED' })
    expect(await listed('safety_officer', id)).toMatchObject({ thrownAway: true })
    const { incident } = await ok('safety_officer', 'POST', `/safety/incidents/refused/${id}/report`)
    expect(await listed('safety_officer', id)).toBeUndefined()
    const second = await call('hr', 'POST', `/safety/incidents/refused/${id}/report`)
    expect([second.statusCode, second.json().error.issues[0].path]).toEqual([409, 'refusal/REFUSED_REPORT_DONE'])
    const record = (await ok('safety_officer', 'GET', `/safety/incidents/${incident.id}`)).incident
    expect(record).toMatchObject({ kind: 'INJURY', what: 'Made-up: fell from the ladder', people: { count: 3, injured: 2, unnamed: 1 }, reporter: { kind: 'USER' }, place: 'The place named in the report is not there any more' })
    // Nobody said how serious it is, then somebody who was hurt is not named yet: it cannot be closed, and says why.
    const closing = async (version: number) => {
      const close = await call('safety_officer', 'POST', `/safety/incidents/${incident.id}/close`, { version })
      return [close.statusCode, close.json().error.issues[0].path]
    }
    expect(await closing(record.version)).toEqual([409, 'refusal/NO_SEVERITY'])
    const { version } = (await ok('safety_officer', 'PATCH', `/safety/incidents/${incident.id}`, { version: record.version, severity: 'FIRST_AID' })).incident
    expect(await closing(version)).toEqual([409, 'refusal/PERSON_NOT_NAMED'])
    await ok('safety_officer', 'POST', `/safety/incidents/${incident.id}/cancel`, { version, reason: 'Made-up: pressed by mistake' })
    expect(await listed('safety_officer', id)).toBeDefined()
  })

  it('put away with one of two reasons, and brought back', async () => {
    const id = await refusedOf({ kind: 'HAZARD', place: 'Made-up yard', what: 'Made-up: oil on the floor' })
    expect(await listed('hr', id)).toMatchObject({ kind: 'HAZARD', hurt: false })
    await ok('hr', 'POST', `/safety/incidents/refused/${id}/put-away`, { reason: 'HERE_ALREADY' })
    expect(await listed('hr', id)).toBeUndefined()
    await ok('hr', 'POST', `/safety/incidents/refused/${id}/bring-back`)
    expect(await listed('hr', id)).toBeDefined()
    expect((await call('hr', 'POST', `/safety/incidents/refused/${id}/put-away`, { reason: 'made up' })).statusCode).toBe(400)
  })

  it('who was hurt was there then: a worker switched off before the phone came online is no reason to refuse the report', async () => {
    const setStatus = (status: string) => admin(`DO $$ BEGIN SET LOCAL session_replication_role = replica; UPDATE "Worker" SET status = '${status}' WHERE id = '${A.lead}'; END $$`)
    await setStatus('INACTIVE')
    try {
      const { incident } = await ok('phone', 'POST', '/safety/floor/incidents', { kind: 'INJURY', place: 'Seed hall', language: 'en', people: [{ who: 'WORKER', workerId: A.lead, involvement: 'INJURED' }] })
      expect((await ok('hr', 'GET', `/safety/incidents/${incident.id}`)).incident.people).toMatchObject({ injured: 1, unnamed: 0 })
    } finally {
      await setStatus('ACTIVE')
    }
  })
})

describe('an accident report from an own phone', () => {
  it('a colleague is a colleague: picked by name, or written by hand, or not named yet; the record says it came from an own phone, never whose', async () => {
    const lead = (await admin<{ name: string }>(`SELECT "displayName" AS name FROM "Worker" WHERE id = $1`, [A.lead]))[0]!.name
    const start = await ok('phone', 'GET', '/safety/floor/incidents/start')
    expect((start.colleagues as Json[]).map((row) => row.id)).toEqual(expect.arrayContaining([A.lead, A.operator]))
    const { incident } = await ok('phone', 'POST', '/safety/floor/incidents', {
      kind: 'INJURY', place: 'Seed hall', language: 'en',
      people: [{ who: 'WORKER', workerId: A.lead, involvement: 'INJURED' }, { who: 'COLLEAGUE', involvement: 'INVOLVED' }, { who: 'COLLEAGUE', outsideName: 'Made-up Nina', involvement: 'INVOLVED' }, { who: 'OUTSIDE', outsideName: 'Made-up driver', involvement: 'INVOLVED' }],
    })
    const { people } = await ok('hr', 'POST', `/safety/incidents/${incident.id}/people/open`)
    const said = (people as Json[]).map((person) => [person.employee?.name ?? person.outsideName, person.employee === null && !person.colleague])
    expect(said).toEqual(expect.arrayContaining([[lead, false], ['A colleague', false], ['Made-up Nina', false], ['Made-up driver', true]]))
    // The office says who it was: from the staff list, and back again. Before it the report to INAIL cannot name them, after it it can.
    const employee = newId()
    await admin(`INSERT INTO "Employee" (id, "tenantId", "companyId", "siteId", "firstName", "lastName", "displayName", "startDate", "updatedAt") VALUES ($1, $2, $3, $4, 'Made-up', 'Tina', 'Made-up Tina', '2024-01-01', now())`, [employee, A.tenant, A.companyA, A.siteA1])
    const second = (await ok('phone', 'POST', '/safety/floor/incidents', { kind: 'INJURY', place: 'Seed hall', language: 'en', people: [{ who: 'COLLEAGUE', involvement: 'INJURED', bodyParts: ['HAND'], nature: 'CUT' }] })).incident
    const opened = async () => ((await ok('hr', 'POST', `/safety/incidents/${second.id}/people/open`)).people as Json[])[0]!
    const unnamed = await opened()
    expect(unnamed).toMatchObject({ employee: null, outsideName: 'A colleague', colleague: true })
    const filing = () => call('hr', 'POST', `/safety/incidents/${second.id}/filings`, { incidentPersonId: unnamed.id, expectedAbsenceDays: 5 })
    expect((await filing()).statusCode).toBe(409)
    const injury = { involvement: 'INJURED', bodyParts: unnamed.bodyParts, bodySide: unnamed.bodySide, nature: unnamed.nature, firstAidGiven: false, sentToHospital: false }
    const named = await ok('hr', 'PATCH', `/safety/incidents/${second.id}/people/${unnamed.id}`, { ...injury, employeeId: employee, version: unnamed.version })
    expect(await opened()).toMatchObject({ employee: { id: employee, name: 'Made-up Tina' }, outsideName: null, colleague: false, bodyParts: ['HAND'], nature: 'CUT' })
    const back = await ok('hr', 'PATCH', `/safety/incidents/${second.id}/people/${unnamed.id}`, { ...injury, outsideName: 'A colleague', colleague: true, version: named.person.version })
    expect(await opened()).toMatchObject({ employee: null, outsideName: 'A colleague', colleague: true })
    await ok('hr', 'PATCH', `/safety/incidents/${second.id}/people/${unnamed.id}`, { ...injury, employeeId: employee, version: back.person.version })
    expect([200, 201]).toContain((await filing()).statusCode)
    const { incident: record } = await ok('safety_officer', 'GET', `/safety/incidents/${incident.id}`)
    expect(record.reporter).toMatchObject({ kind: 'WORKER', ownPhone: true, device: null })
    // The phone becomes a station's tablet later: the report still says how it came, never the name the phone had.
    await admin(`DO $$ BEGIN SET LOCAL session_replication_role = replica; UPDATE "Device" SET mode = 'STATION', "personalWorkerId" = NULL WHERE id = '${A.phone}'; END $$`)
    expect((await ok('safety_officer', 'GET', `/safety/incidents/${incident.id}`)).incident.reporter).toMatchObject({ ownPhone: true, device: null })
    await admin(`DO $$ BEGIN SET LOCAL session_replication_role = replica; UPDATE "Device" SET mode = 'PHONE', "personalWorkerId" = '${A.operator}' WHERE id = '${A.phone}'; END $$`)
    expect(JSON.stringify(record)).not.toContain('Made-up phone of one person')
    // A site that keeps no names gives none: there it is "a colleague".
    await admin(`DO $$ BEGIN SET LOCAL session_replication_role = replica;
      DELETE FROM "ProductionSettings" WHERE "siteId" = '${A.siteA1}';
      INSERT INTO "ProductionSettings" (id, "tenantId", "companyId", "siteId", "scanSubject", "updatedAt") VALUES (gen_random_uuid(), '${A.tenant}', '${A.companyA}', '${A.siteA1}', 'STATION', now());
      END $$`)
    expect((await ok('phone', 'GET', '/safety/floor/incidents/start')).colleagues).toEqual([])
  })
})
