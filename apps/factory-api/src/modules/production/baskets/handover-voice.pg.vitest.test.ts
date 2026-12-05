import { createHash, randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Permission } from '@nexus/factory-domain/core/permissions'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedAndon } from '../../../../../../packages/factory-db/seed/andon'
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedNumbering } from '../../../../../../packages/factory-db/seed/numbering'
import { seed as seedReasons } from '../../../../../../packages/factory-db/seed/reasons'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { applySystemRoleChanges, systemRoleChanges } from '../../../platform/auth/roles/system-roles'
import { startHarness, type Harness } from '../../../platform/auth/sessions/testing/harness'
import { HANDOVER_VOICE_RECORD } from './handover-voice-contract'

/**
 * owr-s5-6 step 2 (F3; P/fplus.js fhand) — the handover window's note: its 6 topics, its words and its voice, on the local stack with
 * the app's real routes (a throwaway PostgreSQL 17 database from the migrations) and the factory-db seeds (plant A1: team L1-A on line
 * L1, its lead behind A1's team leader sign-in). Written, not run (Owner rule: checks at the end). Every name is made up. Run with
 * `node scripts/factory/run-pg-tests.mjs modules/production/baskets/handover-voice`.
 *
 *   the note     today's POST /production/dispatch/handover on the team's line, topics + text → the team read shows its topics and
 *                words (`handover.topics`), no voice yet
 *   the voice    announced on the note (an AUDIO file of the HandoverNote: no schema change), PUT, completed → the team read's
 *                `handover.voice`; played back through …/download (a presigned GET)
 *   refused      a note not on the leader's team's line (404), a worker who leads nothing (403), a picture as a voice (400), more than
 *                two minutes (400)
 *   walls        the team read carries no price, no customer name, never who wrote the note; the voice file names no worker or device
 *
 * owr-s5-25 step 8 (first run; red on plain main too): the team read showed the SEEDS' note of line L1, not the one written here — seed/
 * andon writes it on 17 November, the seeds' future, so the seeds' calendar moves it on by whole weeks (8 December on 1 December) and
 * "the line's newest note" by its day was that one. The read now takes the newest note of a shift that has begun (team.ts, the
 * write's own rule "a note is written in its shift, not ahead of it"); the first case pins that the seeded note still stands ahead.
 */

let h: Harness
let app: FastifyInstance

const ns = 'handover-voice'
const idOf = (key: string) => seedUuid(ns, key)
const A = {
  tenant: idOf('tenant'),
  companyA: idOf('company:A'),
  siteA1: idOf('site:A1'),
  lineL1: idOf('site:A1:line:L1'),
  teamA: idOf('people:team:A1:L1-A'),
  operator: idOf('worker:A1:operator'),
  lead: idOf('worker:A1:lead'),
  leadTablet: newId(),
  operatorTablet: newId(),
}

const floorAt = (deviceId: string, actorId: string, permissions: Permission[]): SessionContext => ({
  audience: 'floor',
  tenantId: A.tenant,
  actorId,
  siteId: A.siteA1,
  deviceId,
  grants: [{ permissions, companies: [A.companyA], sites: [A.siteA1], parties: 'all' }],
})
const SESSIONS: Record<string, SessionContext> = {
  lead: floorAt(A.leadTablet, A.lead, ['floor.work', 'floor.lead', 'production.scan', 'production.dispatch.view', 'production.dispatch.handover']),
  worker: floorAt(A.operatorTablet, A.operator, ['floor.work', 'production.scan']),
}

type Json = Record<string, any>
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await h.db.admin.query(sql, values)).rows as T[]
const run = randomBytes(4).toString('hex')
let keys = 0
const freshKey = () => `hov-${run}-${++keys}`
const call = (session: string, method: 'GET' | 'POST', url: string, payload?: unknown) =>
  app.inject({ method, url, headers: { 'x-test-session': session, ...(method === 'GET' ? {} : { 'idempotency-key': freshKey() }) }, ...(payload === undefined ? {} : { payload: payload as object }) })
async function ok(session: string, method: 'GET' | 'POST', url: string, payload?: unknown, status = 200): Promise<Json> {
  const response = await call(session, method, url, payload)
  expect(response.statusCode, response.body).toBe(status)
  return response.json()
}
const PRICE_KEY = /"(price|unitPrice|amount|amountMinor|cost|margin|total)[A-Za-z]*"\s*:/i
const CUSTOMER_NAME = /Seed Customer One|Seed Racing/

const bytes = Buffer.from(`made-up voice note ${run}`)
const sha256 = createHash('sha256').update(bytes).digest('hex')
const voice = { originalName: 'handover.webm', contentType: 'audio/webm', sizeBytes: bytes.length, sha256, durationSeconds: 12 }

beforeAll(async () => {
  h = await startHarness('handover_voice')
  await seedCore({ db: h.database, namespace: ns })
  await seedReasons({ db: h.database, namespace: ns })
  await seedAndon({ db: h.database, namespace: ns })
  await seedNumbering({ db: h.database, namespace: ns })
  await h.database.withScope({ audience: 'office', tenantId: A.tenant, actorId: newId() }, async (client) =>
    applySystemRoleChanges(client, await systemRoleChanges(client), { now: h.clock.now(), actorId: newId() }),
  )
  for (const [id, name] of [[A.leadTablet, 'Leader tablet'], [A.operatorTablet, 'Operator tablet']] as const) {
    await admin(`INSERT INTO "Device" (id, "tenantId", "companyId", "siteId", mode, name, kind, status, "enrolledAt") VALUES ($1, $2, $3, $4, 'STATION', $5, 'TABLET', 'ACTIVE', now())`, [id, A.tenant, A.companyA, A.siteA1, name])
  }
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database: h.database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null) },
  )
}, 600_000)

afterAll(async () => {
  await app?.close()
  await h?.close()
}, 60_000)

describe('the handover window: the note, then its voice', () => {
  let noteId = ''

  it('the note with two topics and words goes to the team\'s line; the team read shows them, no voice yet', async () => {
    const team = await ok('lead', 'GET', '/production/baskets/team')
    expect(team.team).toMatchObject({ id: A.teamA, lineId: A.lineL1 })
    const written = await ok('lead', 'POST', '/production/dispatch/handover', { lineId: A.lineL1, topics: ['PROBLEMS', 'MACHINES'], text: 'Made-up: needle 3 is broken.' })
    noteId = written.note.id
    expect(written.note.topics.map((topic: Json) => topic.topic)).toEqual(['PROBLEMS', 'MACHINES'])
    // owr-s5-25 step 8: the seeds' own note of this line is of an EARLIER shift (seed/andon's 17 November: it happened, as written,
    // owr-b-89); the team read shows the newest note of a shift that has begun — the one written here — never that one.
    expect((await admin<{ n: number }>('SELECT count(*)::int AS n FROM "HandoverNote" WHERE "lineId" = $1 AND "shiftDate" < current_date', [A.lineL1]))[0]!.n).toBeGreaterThan(0)
    const read = await ok('lead', 'GET', '/production/baskets/team')
    expect(read.handover).toMatchObject({ id: noteId, topics: ['PROBLEMS', 'MACHINES'], text: 'Made-up: needle 3 is broken.', voice: null })
    // Walls: no price, no customer name, never who wrote it.
    const body = JSON.stringify(read)
    expect(body).not.toMatch(PRICE_KEY)
    expect(body).not.toMatch(CUSTOMER_NAME)
    expect(JSON.stringify(read.handover)).not.toContain(A.lead)
  })

  it('the voice: announced on the note, sent, completed → the team read\'s `handover.voice`; played back', async () => {
    const announced = await ok('lead', 'POST', `/production/baskets/team/handover/${noteId}/voice`, voice, 201)
    const sent = await app.inject({ method: 'PUT', url: announced.upload.url, headers: announced.upload.headers, payload: bytes })
    expect(sent.statusCode, sent.body).toBeLessThan(300)
    const done = await ok('lead', 'POST', `/production/baskets/team/handover/${noteId}/voice/${announced.file.id}/complete`)
    expect(done.file.id).toBe(announced.file.id)
    const [file] = await admin<{ recordType: string; recordId: string; kind: string; visibility: string[]; createdById: string | null }>('SELECT "recordType", "recordId"::text AS "recordId", kind::text AS kind, visibility::text[] AS visibility, "createdById"::text AS "createdById" FROM "StoredFile" WHERE id = $1', [announced.file.id])
    expect(file).toEqual({ recordType: HANDOVER_VOICE_RECORD, recordId: noteId, kind: 'AUDIO', visibility: ['OFFICE', 'FLOOR'], createdById: null })
    // owr-s5-9 (design chat.js:90 "Voice · 0:06"): the voice keeps the phone's length (12 s) on its file.
    expect((await admin<{ seconds: number | null }>('SELECT "durationSeconds" AS seconds FROM "StoredFile" WHERE id = $1', [announced.file.id]))[0]!.seconds).toBe(12)
    const read = await ok('lead', 'GET', '/production/baskets/team')
    expect(read.handover.voice).toEqual({ fileId: announced.file.id })
    const played = await ok('lead', 'GET', `/production/baskets/team/handover/${noteId}/voice/${announced.file.id}/download`)
    expect(played.download.url).toEqual(expect.any(String))
  })

  // ---- owr-f1-wall3 (the floor file walls, row 8): the leader completes only a voice shared with ITS floor ----------------------
  // Before: the complete looked the file up by id, note and AUDIO only, through the site's SYSTEM uploader, and answered its OFFICE view
  // (the team read hands out the note's newest voice id, whoever's). Now an office-only file of the note is "File not found."
  const officeOnlyVoice = async (status: 'AVAILABLE' | 'PENDING_UPLOAD'): Promise<{ id: string; name: string; sha: string }> => {
    const id = newId()
    const name = `Made-up office voice ${run} ${status}.webm`
    const sha = createHash('sha256').update(`office-only ${id}`).digest('hex')
    const store = (await admin<{ id: string }>(`SELECT id FROM "IntegrationAccount" WHERE "tenantId" = $1 AND provider = 'R2' ORDER BY id LIMIT 1`, [A.tenant]))[0]!.id
    const company = (await admin<{ companyId: string }>('SELECT "companyId"::text AS "companyId" FROM "StoredFile" WHERE "recordType" = $1 AND "recordId" = $2 LIMIT 1', [HANDOVER_VOICE_RECORD, noteId]))[0]!.companyId
    await admin(
      `INSERT INTO "StoredFile" (id, "tenantId", "companyId", "recordType", "recordId", kind, "originalName", "contentType", "sizeBytes", sha256, "storeAccountId", "storageKey", status, visibility, "floorSiteId", "availableAt", priced)
       VALUES ($1, $2, $3, $4, $5, 'AUDIO', $6, 'audio/webm', 100, $7, $8, $9, $10::"FileStatus", '{OFFICE}'::"FileAudience"[], NULL, CASE WHEN $10 = 'AVAILABLE' THEN now() END, true)`,
      [id, A.tenant, company, HANDOVER_VOICE_RECORD, noteId, name, sha, store, `t/${A.tenant}/c/${company}/2026/${newId()}`, status],
    )
    return { id, name, sha }
  }
  const voiceRow = async (fileId: string) => (await admin<{ status: string; version: number; visibility: string[] }>('SELECT status::text AS status, version, visibility::text[] AS visibility FROM "StoredFile" WHERE id = $1', [fileId]))[0]!
  const completeVoice = (fileId: string) => call('lead', 'POST', `/production/baskets/team/handover/${noteId}/voice/${fileId}/complete`)

  it('owr-f1-wall3: the leader\'s own voice answers the floor\'s view; an OFFICE-ONLY (priced) file of the note, AVAILABLE → 404 "File not found." as an unknown id, unnamed, unchanged', async () => {
    const own = (await admin<{ id: string }>(`SELECT id::text AS id FROM "StoredFile" WHERE "recordType" = $1 AND "recordId" = $2 AND 'FLOOR' = ANY(visibility) LIMIT 1`, [HANDOVER_VOICE_RECORD, noteId]))[0]!.id
    const again = await ok('lead', 'POST', `/production/baskets/team/handover/${noteId}/voice/${own}/complete`)
    expect(again.file).toMatchObject({ id: own, status: 'AVAILABLE', visibility: ['OFFICE', 'FLOOR'] })
    for (const column of ['partyId', 'legalHold', 'scanEngine', 'scanFinding', 'seriesId', 'sourceFileId', 'priced']) expect(again.file, column).not.toHaveProperty(column)
    const office = await officeOnlyVoice('AVAILABLE')
    const before = await voiceRow(office.id)
    const refused = await completeVoice(office.id)
    expect(refused.statusCode, refused.body).toBe(404)
    expect(refused.json().error.message).toBe('File not found.')
    const unknown = await completeVoice(newId())
    expect(unknown.statusCode).toBe(404)
    expect(unknown.json().error.message).toBe('File not found.')
    for (const secret of [office.name, office.sha]) expect(refused.body).not.toContain(secret)
    expect(await voiceRow(office.id)).toEqual(before)
  })

  it('owr-f1-wall3: a PENDING office-only upload of the note → the same 404; still pending', async () => {
    const pending = await officeOnlyVoice('PENDING_UPLOAD')
    const refused = await completeVoice(pending.id)
    expect(refused.statusCode, refused.body).toBe(404)
    expect(refused.json().error.message).toBe('File not found.')
    for (const secret of [pending.name, pending.sha]) expect(refused.body).not.toContain(secret)
    expect(await voiceRow(pending.id)).toEqual({ status: 'PENDING_UPLOAD', version: 1, visibility: ['OFFICE'] })
  })
  // ---- end owr-f1-wall3

  // ---- owr-f1-wall4 (the floor file walls, row 17): the team read hands the floor only a voice shared with ITS floor ------------------
  // Before: the team read (a floor read, in the tenant's system view) took the note's newest AVAILABLE AUDIO file, whoever's, and handed
  // its id to the leader's phone. Now only a voice shared with the floor of the device's site: an office file of the note, however new,
  // never gives the floor its id.
  it('owr-f1-wall4: an OFFICE-ONLY audio file of the note, newer than the leader\'s own voice → the team read still shows the leader\'s voice id, never the office file\'s', async () => {
    const own = (await admin<{ id: string }>(`SELECT id::text AS id FROM "StoredFile" WHERE "recordType" = $1 AND "recordId" = $2 AND status = 'AVAILABLE' AND 'FLOOR' = ANY(visibility) AND "floorSiteId" = $3 ORDER BY "createdAt" DESC, id LIMIT 1`, [HANDOVER_VOICE_RECORD, noteId, A.siteA1]))[0]!
    const office = await officeOnlyVoice('AVAILABLE')
    // The newest file of the note for sure (newer than the leader's voice and every file written before): planted past the guard that
    // keeps createdAt (a test's fact only, never what the test then proves).
    await h.db.admin.query(
      `BEGIN; SET LOCAL session_replication_role = replica; UPDATE "StoredFile" SET "createdAt" = (SELECT max("createdAt") FROM "StoredFile" WHERE "recordType" = '${HANDOVER_VOICE_RECORD}' AND "recordId" = '${noteId}') + interval '1 minute' WHERE id = '${office.id}'; COMMIT;`,
    )
    const newest = (await admin<{ id: string }>(`SELECT id::text AS id FROM "StoredFile" WHERE "recordType" = $1 AND "recordId" = $2 AND kind = 'AUDIO' AND status = 'AVAILABLE' ORDER BY "createdAt" DESC, id LIMIT 1`, [HANDOVER_VOICE_RECORD, noteId]))[0]!.id
    expect(newest).toBe(office.id)
    const read = await ok('lead', 'GET', '/production/baskets/team')
    expect(read.handover).toMatchObject({ id: noteId, voice: { fileId: own.id } })
    const body = JSON.stringify(read)
    for (const secret of [office.id, office.name, office.sha]) expect(body).not.toContain(secret)
  })
  // ---- end owr-f1-wall4

  it('refused: another line\'s note (404), a worker who leads nothing (403), a picture (400), more than two minutes (400)', async () => {
    expect((await call('lead', 'POST', `/production/baskets/team/handover/${newId()}/voice`, voice)).statusCode).toBe(404)
    expect((await call('worker', 'POST', `/production/baskets/team/handover/${noteId}/voice`, voice)).statusCode).toBe(403)
    expect((await call('lead', 'POST', `/production/baskets/team/handover/${noteId}/voice`, { ...voice, contentType: 'image/jpeg' })).statusCode).toBe(400)
    expect((await call('lead', 'POST', `/production/baskets/team/handover/${noteId}/voice`, { ...voice, durationSeconds: 121 })).statusCode).toBe(400)
  })

  it('a second save in the same shift edits the note (one note per line and shift): its topics and words change', async () => {
    const written = await ok('lead', 'POST', '/production/dispatch/handover', { lineId: A.lineL1, topics: ['MATERIAL'], text: null })
    expect(written.note.id).toBe(noteId)
    const read = await ok('lead', 'GET', '/production/baskets/team')
    expect(read.handover).toMatchObject({ id: noteId, topics: ['MATERIAL'], text: null })
  })
})
