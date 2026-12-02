import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedAndon } from '../../../../../../packages/factory-db/seed/andon'
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedNumbering } from '../../../../../../packages/factory-db/seed/numbering'
import { seed as seedProduct } from '../../../../../../packages/factory-db/seed/product'
import { seed as seedReasons } from '../../../../../../packages/factory-db/seed/reasons'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { basketNameOfCode } from './name'
import { SYSTEM_ACTOR_ID, testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { applySystemRoleChanges, systemRoleChanges } from '../../../platform/auth/roles/system-roles'
import { startHarness, type Harness } from '../../../platform/auth/sessions/testing/harness'

/**
 * owr-s5-29 (lane owr-, S5; build/briefs/owr-s5-29.md; design P/fplus.js:183-197 floorSec) — the office order's Production tab ›
 * "From the floor", on the local stack with the app's real routes (a throwaway PostgreSQL 17 database from the migrations: the runtime
 * logins, row-level security and every guard are real) and the factory-db seeds up to the line's signals (plant A1, WO-0001 of customer
 * P1 made for SEED-SO-0002, its bundles, its steps 10 cut / 20 sew / 30 QC / 40 pack). Written, not run (Owner rule: checks at the end).
 * Every name is made up. Run with `node scripts/factory/run-pg-tests.mjs modules/production/baskets/from-the-floor`.
 *
 *   step 1   the read's new fields: `started` (the order's own status), each photo's `what` and basket as STORED (the quality step's
 *            tick → QUALITY + its step's words; a floor note's audit row → STEP + the operation's name; nothing stored → null), each
 *            warning's `by` (behind the site's worker gate: closed → null, open → the leader's name) and `customerPhotos` (the floor's
 *            shared photos; the order chat's photos the customer sees — not held, not erased, shared with the party; null for a
 *            reader who may not read that chat)
 *   step 2   "Changed on the floor" (`changes`) left the answer: its keys are exactly the card's
 *   step 4   Keep inside, STORED (the lead's pick A): POST …/from-the-floor/photos/:fileId/keep keeps the photo (read back after a
 *            "reload", its audit row, its key's replay), once (a second keep, a shared photo: 409 in words); without files.manage
 *            and without orders.manage on the order refused in words by the handler (owr-s5-32 step 1: the route asks workorders.view;
 *            the act's right is files.upload + files.manage OR orders.manage on THAT order); another brand, an order not reached or a file that is not
 *            one of the order's floor photos: 404 "Photo not found."; a floor device and a portal refused at the route; the partner and
 *            the floor roles never read keptInsideAt / keptInsideById and the floor never writes them (no column grant:
 *            ownership/files.json hiddenColumns, "permission denied" — as files-voice-duration.pg proves durationSeconds)
 *
 * owr-s5-31 (build/briefs/owr-s5-31.md; look10 S5-19 (1), (3)):
 *   step 1   ONLY the floor's own uploads are listed (from-the-floor.ts floorPhotoWhere): the floor's files are planted as its paths
 *            store them — createdById NULL (the files platform writes a maker only for an office caller), never SYSTEM_ACTOR_ID, not a
 *            copy, OFFICE + FLOOR at the work order's site — and named by their act (the Photo button's and the Operation screen's
 *            floor note, the quality step's tick) or on a help call. Each floor kind IS listed; an office-made photo shared with the
 *            floor, the basket chat's photo and voice message, the cutting hide's photo, an upload no note named, an office "Use on" copy
 *            and a copy without a maker are NOT, and Keep inside on each answers 404 "Photo not found."
 *   step 2   the photo's and the warning's basket is the floor's NAME ("B-0001J2", ./name basketNameOfCode), never the card code
 *
 * owr-s5-37 (build/briefs/owr-s5-37.md; the lead d3 12-02 "B — follow the design", pick A; P fplus.js:195 `STG(m.step).en`):
 *   step 2   a floor note's picture that names an operation is titled by that operation's DEPARTMENT (S5's ONE step → department rule,
 *            store stepDepartmentsOf): `what` = { kind STEP, words = the department's stored name, department = its look as the floor's
 *            chips read it } — never the office's operation name (pins of owr-s5-29 step 1 and owr-s5-31 step 1 moved to it): Op 20
 *            "Sew and assemble the body" → 4 Stitching (it "Cucitura"), Op 30 "Final inspection" → 5 "Quality check" (it "Controllo
 *            qualità": the department's long name, never the chip's short "Quality"); an operation with no department (a subcontracted
 *            extra step) → null; QUALITY unchanged (department null)
 *
 * Rows only an upload, a note or the floor reaches are planted by the owner with every trigger off (as the files PG tests do).
 */

let h: Harness
let app: FastifyInstance

const ns = 'from-the-floor'
const idOf = (key: string) => seedUuid(ns, key)
const A = {
  tenant: idOf('tenant'),
  companyA: idOf('company:A'),
  siteA1: idOf('site:A1'),
  p1: idOf('party:P1'),
  p2: idOf('party:P2'),
  lead: idOf('worker:A1:lead'),
  order: idOf('production:sales-order:SO-0002'),
  wo1: idOf('production:work-order:WO-0001'),
  bundle1: idOf('production:bundle:WO-0001:1'),
  bundle2: idOf('production:bundle:WO-0001:2'),
  sew: idOf('production:WO-0001:operation:20'),
  qc: idOf('production:WO-0001:operation:30'),
  // owr-s5-37 step 2: an extra step of WO-0001 done outside (a SUBCONTRACT work centre, no routing step, no library operation): no department.
  outside: newId(),
  outsideCentre: newId(),
}

const office = (permissions: Permission[], parties: Grant['parties'] = 'all'): SessionContext => ({ audience: 'office', tenantId: A.tenant, actorId: newId(), grants: [{ permissions, companies: 'all', sites: 'all', parties }] })
const SESSIONS: Record<string, SessionContext> = {
  // Reads the order, its chat, shares and keeps (files.upload + files.manage AND orders.manage: owr-s5-32's mayDecide either way).
  sales: office(['workorders.view', 'orders.view', 'orders.manage', 'threads.read', 'files.read', 'files.upload', 'files.manage']),
  // A reader of the work orders who may not read the order's chat (no threads.read, no orders.view): fromChat null.
  noChat: office(['workorders.view']),
  // The brand wall: every right, limited to another customer.
  onlyP2: office(['workorders.view', 'orders.view', 'orders.manage', 'threads.read', 'files.read', 'files.upload', 'files.manage'], [idOf('party:P2')]),
  // owr-s5-29 step 4: no files.manage at all and (owr-s5-32 step 1) no orders.manage: refused by the handler in words (the route asks
  // workorders.view since owr-s5-32) …
  noManage: office(['workorders.view', 'orders.view', 'threads.read', 'files.read', 'files.upload']),
  // … and files.manage only over another customer, no orders.manage (the route lets it through; the handler refuses it over P1's order).
  manageOtherCustomer: {
    audience: 'office',
    tenantId: A.tenant,
    actorId: newId(),
    grants: [
      { permissions: ['workorders.view', 'files.read', 'files.upload'], companies: 'all', sites: 'all', parties: 'all' },
      { permissions: ['files.manage'], companies: 'all', sites: 'all', parties: [idOf('party:P2')] },
    ],
  },
  // A floor device and a portal person: Keep inside is the office's alone.
  floor: { audience: 'floor', tenantId: A.tenant, actorId: A.lead, siteId: A.siteA1, deviceId: newId(), grants: [{ permissions: ['floor.work', 'floor.lead', 'production.scan', 'files.upload', 'files.manage'], companies: [A.companyA], sites: [A.siteA1], parties: 'all' }] },
  portal: { audience: 'partner', tenantId: A.tenant, actorId: newId(), partyId: A.p1, grants: [{ permissions: ['orders.view', 'files.read', 'files.upload', 'files.manage'], companies: 'all', sites: 'all', parties: [A.p1] }] } as unknown as SessionContext,
}

type Json = Record<string, any>
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await h.db.admin.query(sql, values)).rows as T[]
/** The owner, with every trigger (and so every reference check) off for one statement: a row only an upload, a note or the floor reaches. */
async function replica(sql: string, values: unknown[] = []): Promise<void> {
  await h.db.admin.query('BEGIN')
  try {
    await h.db.admin.query("SET LOCAL session_replication_role = 'replica'")
    await h.db.admin.query(sql, values)
    await h.db.admin.query('COMMIT')
  } catch (error) {
    await h.db.admin.query('ROLLBACK')
    throw error
  }
}
const run = randomBytes(4).toString('hex')
let keys = 0
const freshKey = () => `ftf-${run}-${++keys}`
const call = (session: string, method: 'GET' | 'POST', url: string, payload?: unknown) =>
  app.inject({ method, url, headers: { 'x-test-session': session, ...(method === 'GET' ? {} : { 'idempotency-key': freshKey() }) }, ...(payload === undefined ? {} : { payload: payload as object }) })
async function ok(session: string, method: 'GET' | 'POST', url: string, payload?: unknown, status = 200): Promise<Json> {
  const response = await call(session, method, url, payload)
  expect(response.statusCode, response.body).toBe(status)
  return response.json()
}
const readAs = (session: string) => ok(session, 'GET', `/production/baskets/from-the-floor?salesOrderId=${A.order}`)
const photoOf = (read: Json, fileId: string): Json | undefined => (read.photos as Json[]).find((photo) => photo.fileId === fileId)
const codeOf = async (bundleId: string): Promise<string> => (await admin<{ code: string }>('SELECT code FROM "Bundle" WHERE id = $1', [bundleId]))[0]!.code
/** owr-s5-31 step 2: the basket's NAME as the floor says it ("B-0001J2"; ./name basketNameOfCode — the ONE rule), never its card code. */
const nameOf = async (bundleId: string): Promise<string> => basketNameOfCode(await codeOf(bundleId))
const PRICE_KEYS = /price|amount|cost|money|currency/i
/** Every key of a JSON value with its path (array places left out). */
const pathsOf = (value: unknown, at = ''): string[] =>
  Array.isArray(value) ? value.flatMap((item) => pathsOf(item, at)) : value && typeof value === 'object' ? Object.entries(value).flatMap(([key, item]) => [`${at}${key}`, ...pathsOf(item, `${at}${key}.`)]) : []

let minutes = 0
/** A moment a minute after the last one (the files' order is their creation's). */
const nextMoment = (): string => new Date(Date.UTC(2026, 10, 30, 8, ++minutes)).toISOString()

/**
 * A file planted by the owner, every NOT NULL column named: by default an AVAILABLE floor upload of WO-0001 for A1's floor, AS the floor's
 * paths store it (owr-s5-31 step 1): OFFICE + FLOOR at A1, createdById NULL — the site's system uploader is no office caller, and
 * platform/files/files.ts writes a maker only for one — and no source (not a copy). The file alone is not listed: a floor act names it
 * (plantFloorPhoto, plantTick). `changes` override any column.
 */
async function plantFile(changes: Record<string, unknown> = {}): Promise<string> {
  const id = newId()
  const row: Record<string, unknown> = {
    id,
    tenantId: A.tenant,
    companyId: A.companyA,
    recordType: 'WorkOrder',
    recordId: A.wo1,
    kind: 'PHOTO',
    originalName: `made-up-floor-photo-${run}.jpg`,
    contentType: 'image/jpeg',
    sizeBytes: 2048,
    sha256: 'c'.repeat(64),
    storeAccountId: newId(),
    storageKey: `t/${A.tenant}/c/${A.companyA}/2026/${newId()}`,
    status: 'AVAILABLE',
    availableAt: new Date().toISOString(),
    visibility: ['OFFICE', 'FLOOR'],
    floorSiteId: A.siteA1,
    priced: false,
    createdById: null,
    createdAt: nextMoment(),
    ...changes,
  }
  const columns = Object.keys(row).map((column) => `"${column}"`).join(', ')
  await replica(`INSERT INTO "StoredFile" (${columns}) SELECT ${columns} FROM jsonb_populate_record(NULL::"StoredFile", $1::jsonb)`, [JSON.stringify(row)])
  return id
}

/** The record's thread (the one a seed or an earlier step made, else a new one). */
async function threadOf(recordType: string, recordId: string, partyId: string | null): Promise<string> {
  const known = await admin<{ id: string }>('SELECT id FROM "Thread" WHERE "tenantId" = $1 AND "recordType" = $2 AND "recordId" = $3', [A.tenant, recordType, recordId])
  if (known[0]) return known[0].id
  const id = newId()
  await replica(`INSERT INTO "Thread" (id, "tenantId", "companyId", "partyId", "recordType", "recordId", "replyToken") VALUES ($1, $2, $3, $4, $5, $6, $7)`, [id, A.tenant, A.companyA, partyId, recordType, recordId, randomBytes(16).toString('hex')])
  return id
}

/** A message planted by the owner: an office note for the floor, or a message shared with the order's party. */
async function plantMessage(threadId: string, files: readonly string[], shape: { readonly shared: boolean; readonly held?: boolean }): Promise<string> {
  const id = newId()
  await replica(
    `INSERT INTO "Message" (id, "tenantId", "threadId", "partyId", direction, audience, channel, "authorKind", "authorId", "bodyText", "attachmentFileIds", "forFloor", held, at)
     VALUES ($1, $2, $3, $4, $5::"MessageDirection", $6::"MessageAudience", 'APP', $7::"MessageAuthorKind", $8, $9, $10::uuid[], $11, $12, now())`,
    [id, A.tenant, threadId, shape.shared ? A.p1 : null, shape.shared ? 'OUTBOUND' : 'INTERNAL_NOTE', shape.shared ? 'PARTNER' : 'OFFICE', shape.shared ? 'USER' : 'SYSTEM', shape.shared ? newId() : null, 'Made-up words.', [...files], !shape.shared, shape.held === true],
  )
  return id
}

/** A floor note's audit row as floornotes/notes.ts postFloorNote writes it (its message, its basket, its operation). */
async function plantNoteAudit(after: { readonly messageId: string; readonly bundleId: string | null; readonly operationId: string | null }): Promise<void> {
  await replica(
    `INSERT INTO "AuditLog" (id, "tenantId", "companyId", "siteId", audience, "actorId", action, "recordType", "recordId", after, "requestId") VALUES ($1, $2, $3, $4, 'SYSTEM', $5, 'production.postFloorNote', 'WorkOrder', $6, $7::jsonb, $8)`,
    [newId(), A.tenant, A.companyA, A.siteA1, SYSTEM_ACTOR_ID, A.wo1, JSON.stringify({ ...after, tileCode: 'OTHER', files: 1 }), `ftf-${run}`],
  )
}

/** owr-s5-31 step 1: a floor note on WO-0001's thread naming `files` — its message and its audit row, as postFloorNote writes them. */
async function plantNote(files: readonly string[], about: { readonly bundleId: string | null; readonly operationId: string | null }): Promise<string> {
  const messageId = await plantMessage(await threadOf('WorkOrder', A.wo1, null), files, { shared: false })
  await plantNoteAudit({ messageId, ...about })
  return messageId
}

/**
 * owr-s5-31 step 1: a floor photo as the basket's Photo button makes it — the floor's upload (plantFile's default) and the floor note
 * that names it: tile OTHER, the basket, no operation (floor/basket/photo/model.ts photoNotePayload). `changes` override the file's columns.
 */
async function plantFloorPhoto(changes: Record<string, unknown> = {}): Promise<string> {
  const id = await plantFile(changes)
  await plantNote([id], { bundleId: A.bundle1, operationId: null })
  return id
}

/** owr-s5-37 step 2: a department of the seed by its number, as the read sends its look (the floor's chips' columns). */
async function departmentNo(number: number): Promise<Json> {
  return (await admin('SELECT id, number, name, "shortName", tone, icon, "nameI18n" FROM "Department" WHERE "tenantId" = $1 AND number = $2', [A.tenant, number]))[0]!
}

/**
 * owr-s5-37 step 2: an extra step of WO-0001 that no department takes — done outside: a SUBCONTRACT work centre of A1 (factory-domain
 * departments/kinds: SUBCONTRACT → OUTSIDE), no routing step (routingSeq null), no library operation; not scanned (the basket's route
 * does not show it). Every NOT NULL column named.
 */
async function plantOutsideStep(): Promise<void> {
  await replica(`INSERT INTO "WorkCentre" (id, "tenantId", "companyId", "siteId", code, name, kind) VALUES ($1, $2, $3, $4, $5, 'Made-up workshop', 'SUBCONTRACT')`, [A.outsideCentre, A.tenant, A.companyA, A.siteA1, `OUT-${run}`])
  const revision = (await admin<{ styleRevisionId: string }>('SELECT "styleRevisionId" FROM "WorkOrder" WHERE id = $1', [A.wo1]))[0]!.styleRevisionId
  await replica(
    `INSERT INTO "WorkOrderOperation" (id, "tenantId", "siteId", "workOrderId", "styleRevisionId", seq, "routingSeq", "operationId", code, name, "standardMinutes", "scanRequired", "workCentreId") VALUES ($1, $2, $3, $4, $5, 90, NULL, NULL, 'X-OUT-90', 'Made-up outside step', 1, false, $6)`,
    [A.outside, A.tenant, A.siteA1, A.wo1, revision, A.outsideCentre],
  )
}

/** The quality step's tick that names a photo (OperationChecklistResult.fileId: baskets/photo.ts completePhoto), on the QC operation. */
async function plantTick(fileId: string, bundleId: string): Promise<void> {
  await replica(
    `INSERT INTO "OperationChecklistResult" (id, "tenantId", "siteId", "workOrderId", "workOrderOperationId", "bundleId", "stepCode", outcome, "serverTime", "fileId") VALUES ($1, $2, $3, $4, $5, $6, 'PHOTO_FRONT', 'DONE', now(), $7)`,
    [newId(), A.tenant, A.siteA1, A.wo1, A.qc, bundleId, fileId],
  )
}

/** owr-s5-31 step 1: a problem the floor sent on a basket of WO-0001 (a help call at A1; its type and station: the seed's, else made up). */
async function plantCall(bundleId: string): Promise<string> {
  const id = newId()
  const type = (await admin<{ id: string }>('SELECT id FROM "HelpCallType" WHERE "tenantId" = $1 AND "siteId" = $2 ORDER BY code LIMIT 1', [A.tenant, A.siteA1]))[0]?.id ?? newId()
  const station = (await admin<{ id: string }>('SELECT id FROM "Station" WHERE "tenantId" = $1 AND "siteId" = $2 ORDER BY id LIMIT 1', [A.tenant, A.siteA1]))[0]?.id ?? newId()
  await replica(
    `INSERT INTO "HelpCall" (id, "tenantId", "siteId", "typeId", "stationId", "workOrderId", "bundleId", status, "sentAt", version, "createdAt", "updatedAt") VALUES ($1, $2, $3, $4, $5, $6, $7, 'SENT', now(), 1, now(), now())`,
    [id, A.tenant, A.siteA1, type, station, A.wo1, bundleId],
  )
  return id
}

beforeAll(async () => {
  h = await startHarness('from_the_floor')
  await seedCore({ db: h.database, namespace: ns })
  await seedReasons({ db: h.database, namespace: ns })
  await seedProduct({ db: h.database, namespace: ns })
  await seedAndon({ db: h.database, namespace: ns })
  await seedNumbering({ db: h.database, namespace: ns })
  await h.database.withScope({ audience: 'office', tenantId: A.tenant, actorId: newId() }, async (client) =>
    applySystemRoleChanges(client, await systemRoleChanges(client), { now: h.clock.now(), actorId: newId() }),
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

describe('owr-s5-29 step 1 — what each photo shows, as stored (P fplus.js:195 "Quality check · front" / the step\'s department)', () => {
  const ids = { quality: '', note: '', noteNoStep: '', plain: '', noteQc: '', noteOutside: '' }

  beforeAll(async () => {
    // The quality step's checklist, typed in its routing step (as baskets.pg.vitest.test.ts sets it): a photo step on the QC operation.
    await replica(
      `UPDATE "RoutingOperation" r SET instructions = $2 FROM "WorkOrderOperation" o WHERE o.id = $1 AND r."revisionId" = o."styleRevisionId" AND r.seq = o."routingSeq"`,
      [A.qc, 'Check the jacket.\n[ ] SEAMS Check the seams\n[p] PHOTO_FRONT Photo of the front'],
    )
    // The quality step's photo: the file and its tick (OperationChecklistResult.fileId), on basket 2.
    ids.quality = await plantFile()
    await plantTick(ids.quality, A.bundle2)
    // A floor note's picture at Op 20 on basket 1: the note's message lists the file, its audit row names the basket and the operation.
    ids.note = await plantFile()
    await plantNote([ids.note], { bundleId: A.bundle1, operationId: A.sew })
    // A note that named the basket and no operation (the basket's Photo tile sends none).
    ids.noteNoStep = await plantFile()
    await plantNote([ids.noteNoStep], { bundleId: A.bundle2, operationId: null })
    // A floor upload nothing names (no tick, no note).
    ids.plain = await plantFile()
    // owr-s5-37 step 2: a floor note's picture at Op 30 (the quality operation, its department's long name differs from its short one) —
    // a STEP, not the quality step's photo (no tick names it) …
    ids.noteQc = await plantFile()
    await plantNote([ids.noteQc], { bundleId: A.bundle1, operationId: A.qc })
    // … and one at an extra step done outside, which no department takes.
    await plantOutsideStep()
    ids.noteOutside = await plantFile()
    await plantNote([ids.noteOutside], { bundleId: A.bundle2, operationId: A.outside })
  })

  it('the quality step\'s photo: QUALITY with its step\'s words ("Photo of the front"), and its basket', async () => {
    const read = await readAs('sales')
    expect(read.started).toBe(true)
    // owr-s5-37 step 2: QUALITY unchanged — its step's words; no department.
    expect(photoOf(read, ids.quality)).toMatchObject({ what: { kind: 'QUALITY', words: 'Photo of the front', department: null }, basketCode: await nameOf(A.bundle2), shared: false })
  })

  // owr-s5-37 step 2 (pin moved to the new truth): the STEP is the DEPARTMENT of the operation the note named — before, the operation's
  // name ("Sew and assemble the body").
  it('a floor note\'s picture: STEP with the DEPARTMENT of the operation the note named (never the operation\'s name), and the note\'s basket; a note with no operation: null and its basket', async () => {
    const read = await readAs('sales')
    const sewName = (await admin<{ name: string }>('SELECT name FROM "WorkOrderOperation" WHERE id = $1', [A.sew]))[0]!.name
    const stitching = await departmentNo(4)
    expect(photoOf(read, ids.note)).toMatchObject({
      what: { kind: 'STEP', words: 'Stitching', department: { id: stitching.id, number: 4, name: 'Stitching', shortName: 'Stitching', tone: stitching.tone, icon: stitching.icon, nameI18n: { en: 'Stitching', it: 'Cucitura' } } },
      basketCode: await nameOf(A.bundle1),
    })
    expect(Object.keys(photoOf(read, ids.note)!.what).sort()).toEqual(['department', 'kind', 'words'])
    expect(Object.keys(photoOf(read, ids.note)!.what.department).sort()).toEqual(['icon', 'id', 'name', 'nameI18n', 'number', 'shortName', 'tone'])
    expect(JSON.stringify(photoOf(read, ids.note))).not.toContain(sewName)
    expect(photoOf(read, ids.noteNoStep)).toMatchObject({ what: null, basketCode: await nameOf(A.bundle2) })
  })

  it('owr-s5-37 step 2: Op 30 "Final inspection" → 5 "Quality check", its long name in each language (it "Controllo qualità"), never the operation\'s name', async () => {
    const read = await readAs('sales')
    const qcName = (await admin<{ name: string }>('SELECT name FROM "WorkOrderOperation" WHERE id = $1', [A.qc]))[0]!.name
    const quality = await departmentNo(5)
    expect(photoOf(read, ids.noteQc)).toMatchObject({
      what: { kind: 'STEP', words: 'Quality check', department: { id: quality.id, number: 5, name: 'Quality check', shortName: 'Quality', nameI18n: { en: 'Quality check', it: 'Controllo qualità' } } },
      basketCode: await nameOf(A.bundle1),
    })
    expect(JSON.stringify(photoOf(read, ids.noteQc))).not.toContain(qcName)
  })

  it('owr-s5-37 step 2: an operation no department takes (an extra step done outside) → `what` null (the card says "Photo"), its basket kept', async () => {
    const read = await readAs('sales')
    expect(photoOf(read, ids.noteOutside)).toMatchObject({ what: null, basketCode: await nameOf(A.bundle2) })
    expect(JSON.stringify(photoOf(read, ids.noteOutside))).not.toContain('Made-up outside step')
  })

  // owr-s5-31 step 1 (pin moved to the new truth): a floor upload no tick and no note names is not one of the floor's photos for the office
  // (an upload whose note never went, the basket chat's photo): it is not listed — before, it was listed with `what` null and no basket.
  it('a floor upload nothing names (no tick, no note) is not listed — never a guess', async () => {
    expect(photoOf(await readAs('sales'), ids.plain)).toBeUndefined()
  })

  it('the answer carries no price key and no customer name; step 2: "Changed on the floor" (`changes`) left it', async () => {
    const read = await readAs('sales')
    // owr-s5-32 step 4 (pin moved to the new truth): + `mayDecide`.
    expect(Object.keys(read).sort()).toEqual(['customerPhotos', 'late', 'mayDecide', 'photos', 'started'])
    // step 4: + `kept` (stored).
    for (const photo of read.photos as Json[]) expect(Object.keys(photo).sort()).toEqual(['at', 'basketCode', 'fileId', 'kept', 'shared', 'src', 'what', 'workOrderId'])
    expect(pathsOf(read).filter((path) => PRICE_KEYS.test(path.split('.').at(-1)!))).toEqual([])
    expect(JSON.stringify(read)).not.toMatch(/Seed Customer One|Seed Racing/)
  })
})

describe('owr-s5-29 step 1 — who told the floor will be late (`by`), only behind the site\'s worker gate', () => {
  const lateId = newId()

  beforeAll(async () => {
    await replica(
      `INSERT INTO "FloorLateWarning" (id, "tenantId", "siteId", "workOrderId", "bundleId", days, reason, state, "workerId", "createdAt", "updatedAt") VALUES ($1, $2, $3, $4, $5, 2, 'MATERIAL', 'OPEN', $6, now(), now())`,
      [lateId, A.tenant, A.siteA1, A.wo1, A.bundle1, A.lead],
    )
  })

  it('the PERFORMANCE gate closed (the default): `by` null — the card says "The floor"; the leader\'s name is nowhere', async () => {
    const read = await readAs('sales')
    const late = (read.late as Json[]).find((row) => row.id === lateId)
    expect(late).toMatchObject({ days: 2, reason: 'MATERIAL', state: 'OPEN', by: null, basketCodes: [await nameOf(A.bundle1)] })
    const name = (await admin<{ displayName: string }>('SELECT "displayName" FROM "Worker" WHERE id = $1', [A.lead]))[0]!.displayName
    expect(JSON.stringify(read)).not.toContain(name)
  })

  it('the gate open: `by` is the team leader who told; closed again: null again', async () => {
    const gateId = newId()
    await replica(
      `INSERT INTO "PeopleLegalGate" (id, "tenantId", "companyId", "siteId", purpose, basis, "basisReference", "noticeId", "dpiaId", "switchedOnAt", "switchedOnById", "updatedAt")
       VALUES ($1, $2, $3, $4, 'PERFORMANCE', 'UNION_AGREEMENT', 'SAMPLE - made-up agreement for the test', $5, $6, now() - interval '1 minute', $7, now())`,
      [gateId, A.tenant, A.companyA, A.siteA1, newId(), newId(), newId()],
    )
    const name = (await admin<{ displayName: string }>('SELECT "displayName" FROM "Worker" WHERE id = $1', [A.lead]))[0]!.displayName
    expect(((await readAs('sales')).late as Json[]).find((row) => row.id === lateId)!.by).toBe(name)
    await replica(`UPDATE "PeopleLegalGate" SET "switchedOffAt" = now(), "switchedOffById" = $2, "switchOffReason" = 'Made-up test' WHERE id = $1`, [gateId, newId()])
    expect(((await readAs('sales')).late as Json[]).find((row) => row.id === lateId)!.by).toBeNull()
  })
})

describe('owr-s5-29 step 1 — the photos the customer has (P round 36 W3-26: "x photos with the customer: a from the floor, b from the chat.")', () => {
  it('fromFloor: the floor photos shared with the customer (a PARTNER copy names its source); fromChat: the order chat\'s photos the customer sees', async () => {
    const before = await readAs('sales')
    expect(typeof before.customerPhotos.fromChat).toBe('number')
    // A floor photo shared with the customer: the PARTNER copy on the order (today's use-on writes it).
    const floorPhoto = await plantFloorPhoto()
    await plantFile({ recordType: 'SalesOrder', recordId: A.order, visibility: ['OFFICE', 'PARTNER'], floorSiteId: null, partyId: A.p1, sourceFileId: floorPhoto, createdById: newId() })
    // The order's chat: two photos shared with the customer count; a held message, an erased one, an office note and an office-only
    // file of a shared message do not.
    const thread = await threadOf('SalesOrder', A.order, A.p1)
    const customerPhoto = () => plantFile({ recordType: 'SalesOrder', recordId: A.order, visibility: ['OFFICE', 'PARTNER'], floorSiteId: null, partyId: A.p1, createdById: newId() })
    await plantMessage(thread, [await customerPhoto(), await customerPhoto()], { shared: true })
    await plantMessage(thread, [await customerPhoto()], { shared: true, held: true })
    const erased = await plantMessage(thread, [await customerPhoto()], { shared: true })
    await replica(`INSERT INTO "MessageErasure" (id, "tenantId", "threadId", "messageId", "partyId", "byId", at) VALUES ($1, $2, $3, $4, $5, $6, now())`, [newId(), A.tenant, thread, erased, A.p1, newId()])
    await plantMessage(thread, [await customerPhoto()], { shared: false })
    await plantMessage(thread, [await plantFile({ recordType: 'SalesOrder', recordId: A.order, visibility: ['OFFICE'], floorSiteId: null, createdById: newId() })], { shared: true })

    const after = await readAs('sales')
    expect(photoOf(after, floorPhoto)).toMatchObject({ shared: true })
    expect(after.customerPhotos.fromFloor).toBe((after.photos as Json[]).filter((photo) => photo.shared).length)
    expect(after.customerPhotos.fromFloor).toBe(before.customerPhotos.fromFloor + 1)
    expect(after.customerPhotos.fromChat).toBe(before.customerPhotos.fromChat + 2)
  })

  it('a reader who may not read the order\'s chat (no threads.read, no orders.view — S2\'s order wall): fromChat null, the floor\'s count as before', async () => {
    const read = await readAs('noChat')
    expect(read.customerPhotos.fromChat).toBeNull()
    expect(read.customerPhotos.fromFloor).toBe((await readAs('sales')).customerPhotos.fromFloor)
  })

  it('the brand wall: a person limited to another customer reads nothing of the order (404)', async () => {
    expect((await call('onlyP2', 'GET', `/production/baskets/from-the-floor?salesOrderId=${A.order}`)).statusCode).toBe(404)
  })
})

describe('owr-s5-29 step 1 — `started` (P rec.js:472: the card only once the order is past the factory\'s yes)', () => {
  it('an order waiting for its yes (PENDING_APPROVAL): started false, no photo, no warning, nothing of the chat', async () => {
    await replica(`UPDATE "SalesOrder" SET status = 'PENDING_APPROVAL' WHERE id = $1`, [A.order])
    try {
      const read = await readAs('sales')
      expect(read).toMatchObject({ started: false, photos: [], late: [], customerPhotos: { fromFloor: 0, fromChat: null } })
    } finally {
      await replica(`UPDATE "SalesOrder" SET status = 'CONFIRMED' WHERE id = $1`, [A.order])
    }
    expect((await readAs('sales')).started).toBe(true)
  })
})

describe('owr-s5-29 step 4 — Keep inside, STORED (the lead\'s pick A; P fplus.js:215 fphKeep)', () => {
  const keepUrl = (fileId: string) => `/production/baskets/from-the-floor/photos/${fileId}/keep`
  const keptOf = async (fileId: string) => (await admin<{ keptInsideAt: Date | null; keptInsideById: string | null }>('SELECT "keptInsideAt", "keptInsideById" FROM "StoredFile" WHERE id = $1', [fileId]))[0]!
  const refusalOf = (body: Json): string => String(body.error?.issues?.[0]?.path ?? '')

  it('the office keeps a floor photo inside: the read says `kept` after a "reload" (no page memory), with its audit row; once — a second keep answers in words', async () => {
    const photo = await plantFloorPhoto()
    expect(photoOf(await readAs('sales'), photo)).toMatchObject({ kept: false, shared: false })
    const kept = await ok('sales', 'POST', keepUrl(photo), { salesOrderId: A.order })
    expect(kept).toMatchObject({ photo: { fileId: photo, kept: true }, replayed: false })
    // A new read, as a reload of the page: the photo is kept inside.
    expect(photoOf(await readAs('sales'), photo)).toMatchObject({ kept: true, shared: false })
    const row = await keptOf(photo)
    expect(row.keptInsideAt).not.toBeNull()
    const sales = SESSIONS.sales!
    expect(sales.audience).toBe('office')
    expect(row.keptInsideById).toBe(sales.audience === 'office' ? sales.actorId : 'not an office session')
    expect((await admin('SELECT after FROM "AuditLog" WHERE action = $1 AND "recordType" = $2 AND "recordId" = $3', ['production.keepFloorPhoto', 'StoredFile', photo]))).toHaveLength(1)
    // Once: a second keep is refused in words (409), nothing changes.
    const again = await call('sales', 'POST', keepUrl(photo), { salesOrderId: A.order })
    expect(again.statusCode, again.body).toBe(409)
    expect(refusalOf(again.json())).toBe('refusal/KEPT_INSIDE')
    expect((await keptOf(photo)).keptInsideAt).toEqual(row.keptInsideAt)
  })

  it('owr-s5-30: a keep writes ONE office row on the ORDER\'s Changes (FLOOR_PHOTO_KEPT, a lock; its after = the file id only), never a row the portal reads', async () => {
    const photo = await plantFloorPhoto()
    await ok('sales', 'POST', keepUrl(photo), { salesOrderId: A.order })
    const rows = await admin<{ audience: string; after: Json }>('SELECT audience, after FROM "AuditLog" WHERE action = $1 AND "recordType" = $2 AND "recordId" = $3 AND after->>\'fileId\' = $4', ['production.keepFloorPhoto', 'SalesOrder', A.order, photo])
    expect(rows).toHaveLength(1)
    expect(rows[0]!.audience).toBe('OFFICE')
    // The file's id only: never a file name or words in a log value.
    expect(rows[0]!.after).toEqual({ fileId: photo })
    // The office's Changes tab: the order log names it (S2's map), with no from / to values.
    const log = await ok('sales', 'GET', `/sales/orders/${A.order}/log`)
    const kept = (log.rows as Json[]).filter((row) => row.action === 'FLOOR_PHOTO_KEPT')
    expect(kept.length).toBeGreaterThanOrEqual(1)
    expect(kept[0]).toMatchObject({ icon: 'lock', from: null, to: null })
    // The customer's log never carries it (not on the ALLOW-list), whether or not the portal reads this order's log at all.
    const portal = await call('portal', 'GET', `/portal/sales-orders/${A.order}/log`)
    const portalRows = portal.statusCode === 200 ? ((portal.json() as Json).rows as Json[]) : []
    expect(portalRows.filter((row) => row.action === 'FLOOR_PHOTO_KEPT')).toEqual([])
  })

  it('the same key again answers the first keep (replayed), nothing written twice', async () => {
    const photo = await plantFloorPhoto()
    const key = `ftf-keep-${run}`
    const send = () => app.inject({ method: 'POST', url: keepUrl(photo), headers: { 'x-test-session': 'sales', 'idempotency-key': key }, payload: { salesOrderId: A.order } })
    const first = await send()
    expect(first.statusCode, first.body).toBe(200)
    const second = await send()
    expect(second.statusCode, second.body).toBe(200)
    expect(second.json()).toMatchObject({ photo: { fileId: photo, kept: true }, replayed: true })
    expect((await admin('SELECT id FROM "AuditLog" WHERE action = $1 AND "recordId" = $2', ['production.keepFloorPhoto', photo]))).toHaveLength(1)
  })

  it('a photo the customer has (a PARTNER copy names it) answers in words (409), and stays not kept', async () => {
    const photo = await plantFloorPhoto()
    await plantFile({ recordType: 'SalesOrder', recordId: A.order, visibility: ['OFFICE', 'PARTNER'], floorSiteId: null, partyId: A.p1, sourceFileId: photo, createdById: newId() })
    const refused = await call('sales', 'POST', keepUrl(photo), { salesOrderId: A.order })
    expect(refused.statusCode, refused.body).toBe(409)
    expect(refusalOf(refused.json())).toBe('refusal/SHARED')
    expect((await keptOf(photo)).keptInsideAt).toBeNull()
  })

  // owr-s5-32 step 1 (pin moved to the new truth): the route asks workorders.view now, so a person without files.manage reaches the handler,
  // which refuses in words unless they hold orders.manage on THAT order (neither session here does) — before, the route refused it.
  it('without files.manage and without orders.manage on the order: refused by the handler (403, in words); files.manage only over another customer: the same; nothing kept', async () => {
    const photo = await plantFloorPhoto()
    const none = await call('noManage', 'POST', keepUrl(photo), { salesOrderId: A.order })
    expect(none.statusCode, none.body).toBe(403)
    expect(none.body).toContain('manage this order')
    const other = await call('manageOtherCustomer', 'POST', keepUrl(photo), { salesOrderId: A.order })
    expect(other.statusCode, other.body).toBe(403)
    expect(other.body).toContain('manage files')
    expect((await keptOf(photo)).keptInsideAt).toBeNull()
  })

  it('the brand wall: another customer\'s person, an order nobody reaches, a file that is not one of the order\'s floor photos — all "Photo not found." (404)', async () => {
    const photo = await plantFloorPhoto()
    const notFound = async (session: string, fileId: string, salesOrderId: string) => {
      const answer = await call(session, 'POST', keepUrl(fileId), { salesOrderId })
      expect(answer.statusCode, answer.body).toBe(404)
      expect(answer.body).toContain('Photo not found.')
    }
    await notFound('onlyP2', photo, A.order)
    await notFound('sales', photo, newId())
    // The order's own customer photo (not a floor photo) and an office-only file of the work order the floor never saw.
    await notFound('sales', await plantFile({ recordType: 'SalesOrder', recordId: A.order, visibility: ['OFFICE', 'PARTNER'], floorSiteId: null, partyId: A.p1, createdById: newId() }), A.order)
    await notFound('sales', await plantFile({ visibility: ['OFFICE'], floorSiteId: null, createdById: newId() }), A.order)
    expect((await keptOf(photo)).keptInsideAt).toBeNull()
  })

  it('a floor device and a portal person are refused at the route (403)', async () => {
    const photo = await plantFloorPhoto()
    expect((await call('floor', 'POST', keepUrl(photo), { salesOrderId: A.order })).statusCode).toBe(403)
    expect((await call('portal', 'POST', keepUrl(photo), { salesOrderId: A.order })).statusCode).toBe(403)
    expect((await keptOf(photo)).keptInsideAt).toBeNull()
  })

  it('the partner and the floor roles never read keptInsideAt / keptInsideById, and the floor never writes them (no column grant)', async () => {
    const photo = await plantFile({ keptInsideAt: new Date().toISOString(), keptInsideById: newId() })
    const partnerScope = { audience: 'partner' as const, tenantId: A.tenant, actorId: newId(), partyId: A.p1 }
    const floorScope = { audience: 'floor' as const, tenantId: A.tenant, actorId: newId(), siteId: A.siteA1 }
    for (const scope of [partnerScope, floorScope]) {
      for (const column of ['keptInsideAt', 'keptInsideById']) {
        await expect(h.database.withScope(scope, (client) => client.$queryRawUnsafe(`SELECT "${column}" FROM "StoredFile" LIMIT 1`)), `${scope.audience} ${column}`).rejects.toThrow(/permission denied/)
      }
    }
    // The floor reads its own site's photo as before (its other columns) and may not write either column.
    expect(await h.database.withScope(floorScope, (client) => client.$queryRawUnsafe<Json[]>('SELECT id FROM "StoredFile" WHERE id = $1::uuid', photo))).toEqual([{ id: photo }])
    await expect(h.database.withScope(floorScope, (client) => client.$executeRawUnsafe('UPDATE "StoredFile" SET "keptInsideAt" = NULL WHERE id = $1::uuid', photo))).rejects.toThrow(/permission denied/)
    const grants = await admin<{ grantee: string; privilege_type: string }>(
      `SELECT grantee, privilege_type FROM information_schema.column_privileges WHERE table_name = 'StoredFile' AND column_name IN ('keptInsideAt', 'keptInsideById') AND grantee IN ('factory_partner_runtime', 'factory_floor_runtime', 'factory_runtime') ORDER BY grantee, privilege_type`,
    )
    expect(grants.filter((row) => row.grantee !== 'factory_runtime')).toEqual([])
    expect([...new Set(grants.filter((row) => row.grantee === 'factory_runtime').map((row) => row.privilege_type))].sort()).toEqual(['INSERT', 'SELECT', 'UPDATE'])
    // Both columns: nullable, no default (every row before owr-s5-29 reads null).
    expect(await admin(`SELECT column_name, is_nullable, column_default FROM information_schema.columns WHERE table_name = 'StoredFile' AND column_name IN ('keptInsideAt', 'keptInsideById') ORDER BY column_name`)).toEqual([
      { column_name: 'keptInsideAt', is_nullable: 'YES', column_default: null },
      { column_name: 'keptInsideById', is_nullable: 'YES', column_default: null },
    ])
  })

  it('the read: a kept photo no longer waits (the web\'s n counts NEW photos only), and Keep inside is never asked of the floor', async () => {
    const read = await readAs('sales')
    for (const photo of read.photos as Json[]) expect(typeof photo.kept).toBe('boolean')
    expect((read.photos as Json[]).some((photo) => photo.kept === true)).toBe(true)
  })
})

describe('owr-s5-31 step 1 — ONLY the floor\'s own uploads reach the card (floorPhotoWhere: no office maker, never a copy, named by a floor act)', () => {
  const keepUrl = (fileId: string) => `/production/baskets/from-the-floor/photos/${fileId}/keep`
  const listed = { basket: '', quality: '', note: '', problem: '' }
  const notListed: Record<string, string> = {}

  beforeAll(async () => {
    // Each floor kind, as its path stores it (plantFile's default: no maker, not a copy, OFFICE + FLOOR at A1):
    // the basket's Photo button — a floor note (tile OTHER, the basket, no operation) names the upload;
    listed.basket = await plantFloorPhoto()
    // the quality step's photo — its tick names it (baskets/photo.ts);
    listed.quality = await plantFile()
    await plantTick(listed.quality, A.bundle2)
    // the Operation screen's floor note — the basket and the operation;
    listed.note = await plantFile()
    await plantNote([listed.note], { bundleId: A.bundle2, operationId: A.sew })
    // a problem's photo — a PHOTO of the floor's help call on basket 2 (calls/floor.ts announceCallFile: OFFICE + FLOOR at the call's site).
    listed.problem = await plantFile({ recordType: 'HelpCall', recordId: await plantCall(A.bundle2) })

    // NOT the floor's own (each named where a floor note could name it, so only the mark keeps it out):
    // an office person's photo of the work order shared with A1's floor (files.ts requestUpload writes the office maker), named by a note;
    notListed.officeShared = await plantFile({ createdById: newId() })
    await plantNote([notListed.officeShared], { bundleId: A.bundle1, operationId: null })
    // the basket chat's photo — the same upload, but its act is the chat (threads.postFloorChat): a message, no floor note's audit row;
    notListed.chatPhoto = await plantFile()
    await plantMessage(await threadOf('WorkOrder', A.wo1, null), [notListed.chatPhoto], { shared: false })
    // the basket chat's voice message — another KIND: AUDIO of the work order, OFFICE + FLOOR, no maker (threads/floor/write.ts);
    notListed.chatVoice = await plantFile({ kind: 'AUDIO', contentType: 'audio/webm', originalName: `made-up-voice-${run}.webm` })
    await plantNote([notListed.chatVoice], { bundleId: A.bundle1, operationId: null })
    // the cutting hide's photo — another RECORD: a PHOTO of a Hide, OFFICE + FLOOR, no maker (production/cutting/photos.ts);
    notListed.hide = await plantFile({ recordType: 'Hide', recordId: newId() })
    // an upload no note named yet (the Photo button's note still waits in the device's queue);
    notListed.orphan = await plantFile()
    // an office "Use on" copy on the work order, as platform/files/use-on.ts writes it: the office's, office only, naming its source;
    notListed.useOn = await plantFile({ visibility: ['OFFICE'], floorSiteId: null, sourceFileId: listed.basket, createdById: newId() })
    // a copy without a maker, shared with the floor and named by a note (a version restored by the system: versions.ts) — still a copy.
    notListed.copy = await plantFile({ sourceFileId: listed.note })
    await plantNote([notListed.copy], { bundleId: A.bundle1, operationId: null })
  })

  it('each floor kind IS listed: the basket\'s Photo button, the quality step\'s photo, the floor note\'s picture, the problem\'s photo', async () => {
    const read = await readAs('sales')
    expect(photoOf(read, listed.basket)).toMatchObject({ what: null, basketCode: await nameOf(A.bundle1), workOrderId: A.wo1, shared: false, kept: false })
    expect(photoOf(read, listed.quality)).toMatchObject({ what: { kind: 'QUALITY' }, basketCode: await nameOf(A.bundle2), workOrderId: A.wo1 })
    // owr-s5-37 step 2 (pin moved): the floor note's step is its department (Op 20 → 4 Stitching).
    expect(photoOf(read, listed.note)).toMatchObject({ what: { kind: 'STEP', words: 'Stitching', department: { number: 4 } }, basketCode: await nameOf(A.bundle2), workOrderId: A.wo1 })
    expect(photoOf(read, listed.problem)).toMatchObject({ what: null, basketCode: await nameOf(A.bundle2), workOrderId: A.wo1 })
  })

  it('none of the others is listed, and Keep inside on each answers 404 "Photo not found." — nothing kept', async () => {
    const read = await readAs('sales')
    for (const [name, fileId] of Object.entries(notListed)) {
      expect(photoOf(read, fileId), name).toBeUndefined()
      const answer = await call('sales', 'POST', keepUrl(fileId), { salesOrderId: A.order })
      expect(answer.statusCode, `${name}: ${answer.body}`).toBe(404)
      expect(answer.body, name).toContain('Photo not found.')
      expect((await admin<{ keptInsideAt: Date | null }>('SELECT "keptInsideAt" FROM "StoredFile" WHERE id = $1', [fileId]))[0]!.keptInsideAt, name).toBeNull()
    }
  })

  it('the files of the floor are as its paths store them: no maker, not a copy (never SYSTEM_ACTOR_ID: the file store writes none for the floor)', async () => {
    const rows = await admin<{ id: string; createdById: string | null; sourceFileId: string | null }>('SELECT id, "createdById", "sourceFileId" FROM "StoredFile" WHERE id = ANY($1::uuid[])', [Object.values(listed)])
    expect(rows).toHaveLength(4)
    for (const row of rows) expect(row).toMatchObject({ createdById: null, sourceFileId: null })
  })

  it('Keep inside reaches a problem\'s photo as the card lists it (the help call\'s branch of the same where)', async () => {
    const kept = await ok('sales', 'POST', keepUrl(listed.problem), { salesOrderId: A.order })
    expect(kept).toMatchObject({ photo: { fileId: listed.problem, kept: true } })
    expect(photoOf(await readAs('sales'), listed.problem)).toMatchObject({ kept: true })
  })
})

describe('owr-s5-31 step 2 — a basket is named as the floor names it ("B-0001J2"; P "basket B-0402"), never by its card code', () => {
  it('each photo\'s basket and each warning\'s baskets are the floor\'s names (./name basketNameOfCode); no card code anywhere in the answer', async () => {
    const read = await readAs('sales')
    const codes = [await codeOf(A.bundle1), await codeOf(A.bundle2)]
    const names = codes.map((code) => basketNameOfCode(code))
    for (const [index, name] of names.entries()) {
      expect(name).toMatch(/^B-/)
      expect(name).not.toBe(codes[index])
    }
    const said: string[] = [...(read.photos as Json[]).map((photo): string | null => photo.basketCode), ...(read.late as Json[]).flatMap((late): string[] => late.basketCodes)].filter((value): value is string => value !== null)
    expect(said.length).toBeGreaterThan(0)
    for (const name of said) expect(names).toContain(name)
    for (const code of codes) expect(JSON.stringify(read)).not.toContain(code)
  })
})
