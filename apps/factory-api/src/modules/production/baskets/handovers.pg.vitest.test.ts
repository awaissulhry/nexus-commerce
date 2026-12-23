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
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { applySystemRoleChanges, systemRoleChanges } from '../../../platform/auth/roles/system-roles'
import { startHarness, type Harness } from '../../../platform/auth/sessions/testing/harness'

/**
 * The handover between two team leaders of teams that have no line (./handovers.ts, ../dispatch/handover.ts), on a throwaway PostgreSQL 17
 * with the app's real routes. Plant A1 names workers; team L1-A loses its line here; it has one leader at a time, so a second person
 * takes it over in some cases; "Line Two" (no line) is led by a third one. Every name is made up.
 *
 *   write     one note for each team and shift, a second save edits it; the same tap twice is one act; with no line named only on the floor
 *   read      the next leader sees it, its writer does not; the notes of the running shift are not shown to another team; "Seen" tells the
 *             writer when, never who; new words are unread again
 *   take back its writer, before anybody read it; saved again it stands again
 *   walls     a worker, another site, another leader's take back, a team that has a line
 */


let h: Harness
let app: FastifyInstance

const ns = 'handovers'
const idOf = (key: string) => seedUuid(ns, key)
const A = {
  tenant: idOf('tenant'),
  companyA: idOf('company:A'),
  companyB: idOf('company:B'),
  siteA1: idOf('site:A1'),
  siteB1: idOf('site:B1'),
  operator: idOf('worker:A1:operator'),
  lead: idOf('worker:A1:lead'),
  second: newId(),
  secondEmployee: newId(),
  teamA: idOf('people:team:A1:L1-A'),
  teamB: newId(),
  wo1: idOf('production:work-order:WO-0001'),
  bundle1: idOf('production:bundle:WO-0001:1'),
  cut: idOf('production:WO-0001:operation:10'),
  phone: newId(),
  phoneSession: newId(),
  leadPhone: newId(),
  otherSiteTablet: newId(),
}

const LEAD_RIGHTS: Permission[] = ['production.dispatch.handover', 'floor.work', 'floor.lead', 'production.scan', 'production.scan.behalf', 'production.dispatch.manage', 'production.baskets.move']
const floorAt = (deviceId: string, actorId: string, permissions: Permission[], siteId = A.siteA1, companyId = A.companyA): SessionContext => ({
  audience: 'floor',
  tenantId: A.tenant,
  actorId,
  siteId,
  deviceId,
  grants: [{ permissions, companies: [companyId], sites: [siteId], parties: 'all' }],
})
const office = (permissions: Permission[], parties: Grant['parties'] = 'all', sites: Grant['sites'] = 'all'): SessionContext => ({ audience: 'office', tenantId: A.tenant, actorId: newId(), grants: [{ permissions, companies: 'all', sites, parties }] })
const OFFICE_RIGHTS: Permission[] = ['workorders.view', 'orders.view', 'production.dispatch.manage', 'production.scan.behalf']
const SESSIONS: Record<string, SessionContext> = {
  worker: floorAt(A.phone, A.operator, ['floor.work', 'production.scan']),
  lead: floorAt(A.leadPhone, A.lead, LEAD_RIGHTS),
  second: floorAt(A.phone, A.second, LEAD_RIGHTS),
  otherTeam: floorAt(A.phone, A.operator, LEAD_RIGHTS),
  otherSite: floorAt(A.otherSiteTablet, A.lead, LEAD_RIGHTS, A.siteB1, A.companyB),
  supervisor: office(OFFICE_RIGHTS),
  officeWriter: office(['production.dispatch.handover', 'production.dispatch.view']),
  salesOffice: office(['orders.manage', 'workorders.view']),
  // The same rights: another person, and one of the other site only. Then who may move a basket back.
  colleague: office(OFFICE_RIGHTS),
  supervisorB1: office(OFFICE_RIGHTS, 'all', [A.siteB1]),
  // As the roles that move baskets in the office hold them: both rights. Then the second one alone.
  mover: office([...OFFICE_RIGHTS, 'production.baskets.move', 'production.baskets.route']),
  backOnly: office([...OFFICE_RIGHTS, 'production.baskets.route']),
  otherBrandMover: office([...OFFICE_RIGHTS, 'production.baskets.route'], [idOf('party:P2')]),
  routeReader: office([...OFFICE_RIGHTS, 'production.bundles.view']),
  // Production › Who had what.
  reader: office(['production.dispatch.view']),
  readerOtherBrand: office(['production.dispatch.view'], [idOf('party:P2')]),
  // The brand wall: every right, limited to another customer.
  otherBrand: office(OFFICE_RIGHTS, [idOf('party:P2')]),
}

type Json = Record<string, any>
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await h.db.admin.query(sql, values)).rows as T[]
/** The owner, with every trigger off for one statement (a fact only time or another module reaches). */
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
let events = 0
const eventId = () => `hand-${run}-${String(++events).padStart(4, '0')}`
/** An act that carries its own client id is sent under it (onbehalf/routes.ts sameKey). */
const keyOf = (payload: unknown): string => (payload as { readonly clientScanId?: string } | undefined)?.clientScanId ?? eventId()
const call = (session: string, method: 'GET' | 'POST', url: string, payload?: unknown, key = keyOf(payload)) =>
  app.inject({ method, url, headers: { 'x-test-session': session, ...(method === 'GET' ? {} : { 'idempotency-key': key }) }, ...(payload === undefined ? {} : { payload: payload as object }) })
async function ok(session: string, method: 'GET' | 'POST', url: string, payload?: unknown, status = 200): Promise<Json> {
  const response = await call(session, method, url, payload)
  expect(response.statusCode, response.body).toBe(status)
  return response.json()
}
const PRICE_KEY = /"(price|unitPrice|amount|amountMinor|cost|margin|total)[A-Za-z]*"\s*:/i
const CUSTOMER_NAME = /Seed Customer One|Seed Racing/
/** A floor answer: no money, no customer name. */
function floorSafe(body: string): void {
  expect(body).not.toMatch(PRICE_KEY)
  expect(body).not.toMatch(CUSTOMER_NAME)
}

let orderId = ''
let order: { id: string; companyId: string; partyId: string }
const acknowledge = (workerId: string) =>
  admin('INSERT INTO "WorkerNoticeAck" (id, "tenantId", "siteId", "workerId", "noticeId", "noticeVersion", locale, "noticeSha256", channel, "deviceId", "deviceTime", "serverTime") SELECT gen_random_uuid(), a."tenantId", a."siteId", $1, a."noticeId", a."noticeVersion", a.locale, a."noticeSha256", a.channel, a."deviceId", a."deviceTime", a."serverTime" FROM "WorkerNoticeAck" a WHERE a."workerId" = $2', [workerId, A.operator])

beforeAll(async () => {
  h = await startHarness('handovers')
  await seedCore({ db: h.database, namespace: ns })
  await seedReasons({ db: h.database, namespace: ns })
  await seedProduct({ db: h.database, namespace: ns })
  await seedAndon({ db: h.database, namespace: ns })
  await seedNumbering({ db: h.database, namespace: ns })
  await h.database.withScope({ audience: 'office', tenantId: A.tenant, actorId: newId() }, async (client) =>
    applySystemRoleChanges(client, await systemRoleChanges(client), { now: h.clock.now(), actorId: newId() }),
  )
  await acknowledge(A.lead)
  await admin(`INSERT INTO "Device" (id, "tenantId", "companyId", "siteId", mode, "personalWorkerId", name, kind, status, "enrolledAt") VALUES ($1, $2, $3, $4, 'PHONE', $5, 'Operator phone', 'HANDHELD', 'ACTIVE', now())`, [A.phone, A.tenant, A.companyA, A.siteA1, A.operator])
  await admin(`INSERT INTO "Device" (id, "tenantId", "companyId", "siteId", mode, "personalWorkerId", name, kind, status, "enrolledAt") VALUES ($1, $2, $3, $4, 'PHONE', $5, 'Leader phone', 'HANDHELD', 'ACTIVE', now())`, [A.leadPhone, A.tenant, A.companyA, A.siteA1, A.lead])
  await admin(`INSERT INTO "Device" (id, "tenantId", "companyId", "siteId", mode, name, kind, status, "enrolledAt") VALUES ($1, $2, $3, $4, 'STATION', 'B1 tablet', 'TABLET', 'ACTIVE', now())`, [A.otherSiteTablet, A.tenant, A.companyB, A.siteB1])
  await admin(
    `INSERT INTO "FloorSession" (id, "tenantId", "siteId", "deviceId", "workerId", "tokenHash", "startedAt", "lastSeenAt", "idleExpiresAt", "endsAt") VALUES ($1, $2, $3, $4, $5, $6, now(), now(), now() + interval '1 hour', now() + interval '8 hours')`,
    [A.phoneSession, A.tenant, A.siteA1, A.phone, A.operator, randomBytes(32).toString('hex')],
  )
  await admin('UPDATE "Device" SET "currentSessionId" = $2, "inUseSince" = now() WHERE id = $1', [A.phone, A.phoneSession])

  // A second worker of L1-A: a copy of the operator's rows under a made-up name (no notice acknowledged, no qualification).
  const copy = async (table: 'Employee' | 'Worker', from: string, changes: Record<string, string>) => {
    const columns = (await admin<{ name: string }>(`SELECT column_name AS name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = $1 AND is_generated = 'NEVER'`, [table])).map((row) => row.name)
    const values = columns.map((name) => (name in changes ? `'${changes[name]}'` : `"${name}"`))
    await replica(`INSERT INTO "${table}" (${columns.map((name) => `"${name}"`).join(', ')}) SELECT ${values.join(', ')} FROM "${table}" WHERE id = $1`, [from])
  }
  const [operator] = await admin<{ employeeId: string }>('SELECT "employeeId"::text AS "employeeId" FROM "Worker" WHERE id = $1', [A.operator])
  await copy('Employee', operator!.employeeId, { id: A.secondEmployee, ...(await namesOf('Employee')) })
  await copy('Worker', A.operator, { id: A.second, employeeId: A.secondEmployee, ...(await namesOf('Worker')) })
  await replica('DELETE FROM "TeamMember" WHERE "employeeId" = ANY($1::uuid[])', [[operator!.employeeId, A.secondEmployee]])
  for (const employeeId of [operator!.employeeId, A.secondEmployee])
    await replica(`INSERT INTO "TeamMember" (id, "tenantId", "siteId", "teamId", "employeeId", "isLead", since) VALUES ($1, $2, $3, $4, $5, false, current_date - 30)`, [newId(), A.tenant, A.siteA1, A.teamA, employeeId])
  await replica(`INSERT INTO "Team" (id, "tenantId", "companyId", "siteId", code, name) VALUES ($1, $2, $3, $4, 'L2-${run}', 'Line Two')`, [A.teamB, A.tenant, A.companyA, A.siteA1])

  const [found] = await admin<{ id: string; companyId: string; partyId: string }>(
    `SELECT o.id::text AS id, o."companyId"::text AS "companyId", o."partyId"::text AS "partyId" FROM "Bundle" b JOIN "WorkOrderSize" c ON c.id = b."workOrderSizeId" JOIN "SalesOrderLine" l ON l.id = c."salesOrderLineId" JOIN "SalesOrder" o ON o.id = l."orderId" WHERE b.id = $1`,
    [A.bundle1],
  )
  expect(found, "WO-0001's cell names its order line (seed/production.ts)").toBeDefined()
  order = found!
  orderId = order.id
  await replica('UPDATE "OrderTeam" SET "endedAt" = now() WHERE "salesOrderId" = $1 AND "endedAt" IS NULL', [orderId])
  await replica(`INSERT INTO "OrderTeam" (id, "tenantId", "companyId", "partyId", "siteId", "salesOrderId", "teamId", "inCharge") VALUES ($1, $2, $3, $4, $5, $6, $7, true)`, [newId(), A.tenant, order.companyId, order.partyId, A.siteA1, orderId, A.teamA])

  // No lines here: both teams are teams of the site. The operator leads "Line Two".
  await replica('UPDATE "Team" SET "lineId" = NULL WHERE id = $1', [A.teamA])
  await replica('UPDATE "TeamMember" SET "isLead" = true, "teamId" = $2 WHERE "employeeId" = $1', [operator!.employeeId, A.teamB])

  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database: h.database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null) },
  )
}, 600_000)

/** The columns of a person's copy that must not repeat: a made-up name, and any badge, code or number of their own. */
async function namesOf(table: 'Employee' | 'Worker'): Promise<Record<string, string>> {
  const columns = (await admin<{ name: string }>(`SELECT column_name AS name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = $1 AND data_type = 'text'`, [table])).map((row) => row.name)
  return Object.fromEntries(columns.filter((name) => /^(code|number|badgeCode|employeeCode|employeeNumber|displayName|name|fullName)$/.test(name)).map((name) => [name, /name/i.test(name) ? 'Second Person' : `S2-${run}`]))
}

afterAll(async () => {
  await app?.close()
  await h?.close()
}, 60_000)

const WRITE = '/production/dispatch/handover'
const TEAM = '/production/baskets/team'
const notes = async (session: string): Promise<{ notes: Json[]; mine: Json | null }> => (await ok(session, 'GET', TEAM)).handovers
const news = async (session: string): Promise<Json[]> => ((await ok(session, 'GET', TEAM)).forYou as Json[]).filter((item) => item.kind === 'HANDOVER')
const seen = (session: string, noteId: string, key = eventId()) => call(session, 'POST', `${TEAM}/handover/${noteId}/seen`, {}, key)
const takeBack = (session: string, noteId: string) => call(session, 'POST', `${TEAM}/handover/${noteId}/take-back`, {})
/** The shift of a note is over: it was written the day before. */
const yesterday = (noteId: string) => replica(`UPDATE "HandoverNote" SET "shiftDate" = "shiftDate" - 1, "createdAt" = "createdAt" - interval '20 hours', "updatedAt" = "updatedAt" - interval '20 hours', "seenAt" = NULL WHERE id = $1`, [noteId])
const write = async (session: string, body: Json, key = eventId()): Promise<Json> => {
  const response = await call(session, 'POST', WRITE, body, key)
  expect(response.statusCode, response.body).toBe(200)
  return response.json() as Json
}
/** Who leads L1-A from now on: a team has one leader at a time. */
const leads = async (who: 'lead' | 'second') => {
  const [lead] = await admin<{ employeeId: string }>('SELECT "employeeId"::text AS "employeeId" FROM "Worker" WHERE id = $1', [A.lead])
  await replica('UPDATE "TeamMember" SET "isLead" = false WHERE "teamId" = $1', [A.teamA])
  await replica('UPDATE "TeamMember" SET "isLead" = true WHERE "teamId" = $1 AND "employeeId" = $2', [A.teamA, who === 'lead' ? lead!.employeeId : A.secondEmployee])
}
const clear = async () => {
  await leads('lead')
  await replica('DELETE FROM "HandoverNote" WHERE "siteId" = $1', [A.siteA1])
}

const signedIn: string[] = []
/** They signed in this many minutes ago; `over`: and signed out again. */
const came = async (workerId: string, minutes: number) => {
  const id = newId()
  await replica(`INSERT INTO "FloorSession" (id, "tenantId", "siteId", "deviceId", "workerId", "tokenHash", "startedAt", "lastSeenAt", "idleExpiresAt", "endsAt", "endedAt", "endReason") SELECT $1, "tenantId", "siteId", "deviceId", $2, $3, now() - $5::int * interval '1 minute', now(), now(), now() + interval '8 hours', now(), 'SIGNED_OUT' FROM "FloorSession" WHERE id = $4`, [id, workerId, randomBytes(32).toString('hex'), A.phoneSession, minutes])
  signedIn.push(id)
}
/** The site's clock says this hour now (a zone without summer time), with these shifts every day, in minutes of the day. */
const at = async (hour: number, shifts: (minuteNow: number) => readonly { readonly label: string; readonly start: number; readonly end: number }[], work: () => Promise<void>) => {
  await clear()
  const east = (((hour - new Date().getUTCHours()) % 24) + 24) % 24
  const zone = east <= 12 ? `Etc/GMT-${east}` : `Etc/GMT+${24 - east}`
  const [site] = await admin<{ zone: string }>('SELECT timezone AS zone FROM "Site" WHERE id = $1', [A.siteA1])
  const [pattern, calendar] = [newId(), newId()]
  await replica('UPDATE "Site" SET timezone = $2 WHERE id = $1', [A.siteA1, zone])
  await replica(`UPDATE "WorkCalendar" SET status = 'ARCHIVED' WHERE scope IN ('SITE', 'LINE') AND "siteId" = $1`, [A.siteA1])
  await replica(`INSERT INTO "ShiftPattern" (id, "tenantId", code, name) VALUES ($1, $2, $3, 'Shifts')`, [pattern, A.tenant, `S-${pattern.slice(-8)}`])
  for (const weekday of [1, 2, 3, 4, 5, 6, 7]) for (const shift of shifts(hour * 60 + new Date().getUTCMinutes())) await replica(`INSERT INTO "ShiftSegment" (id, "tenantId", "patternId", weekday, kind, label, "startMinute", "endMinute") VALUES ($1, $2, $3, $4, 'SHIFT', $5, $6, $7)`, [newId(), A.tenant, pattern, weekday, shift.label, shift.start, shift.end])
  await replica(`INSERT INTO "WorkCalendar" (id, "tenantId", scope, "companyId", "siteId", name, "workingWeekdays", "shiftPatternId") VALUES ($1, $2, 'SITE', $3, $4, 'Shift calendar', '{1,2,3,4,5,6,7}', $5)`, [calendar, A.tenant, A.companyA, A.siteA1, pattern])
  for (const back of [0, 1]) await replica(`INSERT INTO "CalendarDay" (id, "tenantId", "calendarId", date, kind, name) VALUES ($1, $2, $3, (now() AT TIME ZONE '${zone}')::date - $4::int, 'WORKING', 'A made-up working day')`, [newId(), A.tenant, calendar, back])
  try {
    await work()
  } finally {
    await replica('DELETE FROM "FloorSession" WHERE id = ANY($1::uuid[])', [signedIn.splice(0)])
    await replica('DELETE FROM "CalendarDay" WHERE "calendarId" = $1', [calendar])
    await replica('DELETE FROM "WorkCalendar" WHERE id = $1', [calendar])
    await replica(`UPDATE "WorkCalendar" SET status = 'ACTIVE' WHERE scope IN ('SITE', 'LINE') AND "siteId" = $1`, [A.siteA1])
    await replica('UPDATE "Site" SET timezone = $2 WHERE id = $1', [A.siteA1, site!.zone])
  }
}
/** 10:00 at the site, in the middle of its one shift. */
const inTheShift = (work: () => Promise<void>) => at(10, (now) => [{ label: 'Day', start: now - 180, end: now + 300 }], work)

describe('a team that has no line hands over', () => {
  it('one note a shift: a second save edits it, the same tap twice is one act; its writer reads it as theirs', async () => {
    await clear()
    const key = eventId()
    const first = await write('lead', { topics: ['HALF_DONE_BUNDLES'] }, key)
    expect(first).toMatchObject({ created: true, note: { lineId: null, topics: [{ topic: 'HALF_DONE_BUNDLES' }] } })
    expect((await write('lead', { topics: ['HALF_DONE_BUNDLES'] }, key)).note.id).toBe(first.note.id)
    expect(await write('lead', { topics: ['MACHINES'], text: 'Needle 3 is slow.' })).toMatchObject({ created: false, note: { id: first.note.id, text: 'Needle 3 is slow.' } })
    expect(await admin('SELECT "teamId"::text AS team, "lineId"::text AS line FROM "HandoverNote" WHERE "siteId" = $1', [A.siteA1])).toEqual([{ team: A.teamA, line: null }])
    expect((await notes('lead')).mine).toMatchObject({ id: first.note.id, seenAt: null })
    expect(await news('lead')).toEqual([])
  })

  it('two saves of one team at the same moment: one note stands, no second one', async () => {
    await clear()
    const answers = await Promise.all([call('lead', 'POST', WRITE, { topics: ['PROBLEMS'] }), call('lead', 'POST', WRITE, { topics: ['QUALITY'] })])
    expect(answers.map((one) => one.statusCode)).toEqual([200, 200])
    expect(await admin('SELECT id FROM "HandoverNote" WHERE "siteId" = $1', [A.siteA1])).toHaveLength(1)
  })

  it('REFUSED: a worker (403), an office page that names no line (400), a leader of another site who leads no team there (404)', async () => {
    expect((await call('worker', 'POST', WRITE, { topics: ['OTHER'] })).statusCode).toBe(403)
    expect((await call('officeWriter', 'POST', WRITE, { topics: ['OTHER'] })).statusCode).toBe(400)
    expect((await call('otherSite', 'POST', WRITE, { topics: ['OTHER'] })).statusCode).toBe(404)
  })
})

describe('the next leader reads it', () => {
  it('sees it first, says Seen once; the writer learns when, never who; new words are unread again', async () => {
    await clear()
    const { note } = await write('lead', { topics: ['HALF_DONE_BUNDLES'], text: 'Two suits lie on table 4.' })
    await yesterday(note.id)
    // Reading one's own note tells nobody anything.
    expect(await news('lead')).toEqual([])
    expect((await seen('lead', note.id)).json()).toMatchObject({ note: { seenAt: null } })
    await leads('second')
    expect(await news('second')).toMatchObject([{ noteId: note.id, words: 'Two suits lie on table 4.' }])
    const key = eventId()
    const first = (await seen('second', note.id, key)).json() as Json
    expect(first.note.seenAt).toEqual(expect.any(String))
    expect((await seen('second', note.id, key)).json()).toMatchObject({ note: first.note, replayed: true })
    expect(await news('second')).toEqual([])
    await leads('lead')
    const read = await call('lead', 'GET', TEAM)
    expect((read.json() as Json).handovers.notes).toMatchObject([{ id: note.id, mine: true, seenAt: first.note.seenAt }])
    expect(read.body).not.toMatch(/seenBy|readBy/)
    floorSafe(read.body)
  })

  it('the phone’s queue takes "Seen" too', async () => {
    await clear()
    const { note } = await write('lead', { topics: ['MATERIAL'] })
    await yesterday(note.id)
    await leads('second')
    const [event] = (await ok('second', 'POST', '/floor/sync', { events: [{ clientEventId: eventId(), seq: 1, kind: 'andon.handover.seen', occurredAt: new Date().toISOString(), payload: { noteId: note.id } }] })).events as Json[]
    expect(event, JSON.stringify(event)).toMatchObject({ status: 'accepted', result: { type: 'HandoverNote', id: note.id } })
    expect(await news('second')).toEqual([])
  })

  it('another team had the shift before: its note is shown with its name; a note of the running shift is not', async () => {
    await inTheShift(async () => {
      const running = await write('otherTeam', { topics: ['MACHINES'], text: 'Not for you yet.' })
      expect((await notes('lead')).notes).toEqual([])
      await yesterday(running.note.id)
      expect((await notes('lead')).notes).toMatchObject([{ id: running.note.id, team: 'Line Two', mine: false }])
      // Read by a leader of another team: its writer learns it the next day, when the last shift was somebody else's.
      const read = (await seen('lead', running.note.id)).json() as Json
      expect(read.note.seenAt).toEqual(expect.any(String))
      expect((await ok('otherTeam', 'GET', TEAM)).handovers).toMatchObject({ mine: null, readAt: read.note.seenAt })
      // The own team worked that shift too: its own note is the one.
      await leads('second')
      const own = await write('second', { topics: ['QUALITY'] })
      await yesterday(own.note.id)
      await leads('lead')
      expect((await notes('lead')).notes).toMatchObject([{ id: own.note.id, team: null }])
    })
  })
})

describe('taken back', () => {
  it('by its writer before anybody read it: nobody reads it; saved again it stands again', async () => {
    await clear()
    const { note } = await write('lead', { topics: ['OTHER'], text: 'By mistake.' })
    await leads('second')
    expect((await takeBack('second', note.id)).statusCode).toBe(404)
    await leads('lead')
    expect((await takeBack('otherSite', note.id)).statusCode).toBe(404)
    expect((await takeBack('lead', note.id)).statusCode).toBe(200)
    expect((await notes('lead')).mine).toBeNull()
    expect(await write('lead', { topics: ['OTHER'], text: 'As I meant it.' })).toMatchObject({ created: false, note: { id: note.id } })
    await yesterday(note.id)
    await leads('second')
    await seen('second', note.id)
    await leads('lead')
    const refused = await takeBack('lead', note.id)
    expect(refused.statusCode).toBe(409)
    expect(refused.body).toContain('NOTE_READ')
  })

  it('the database keeps it: a note is of a line or of a team, never of both or none; never deleted', async () => {
    await clear()
    const { note } = await write('lead', { topics: ['OTHER'] })
    await expect(admin('UPDATE "HandoverNote" SET "teamId" = NULL WHERE id = $1', [note.id])).rejects.toThrow(/never change|one line/)
    await expect(admin('DELETE FROM "HandoverNote" WHERE id = $1', [note.id])).rejects.toThrow(/never deleted/)
  })
})

describe('the note is of its writer’s own shift', () => {
  const local = async () => (await admin<{ day: string }>('SELECT (now() AT TIME ZONE timezone)::date::text AS day FROM "Site" WHERE id = $1', [A.siteA1]))[0]!.day
  const before = (day: string) => new Date(Date.parse(`${day}T00:00:00.000Z`) - 86_400_000).toISOString().slice(0, 10)

  it('5 minutes after the end of the morning: it is the morning’s, the afternoon’s leader reads it, and their own note leaves it as it is', async () => {
    await at(14, (now) => [{ label: 'Morning', start: now - 485, end: now - 5 }, { label: 'Afternoon', start: now - 5, end: now + 475 }], async () => {
      await came(A.lead, 480)
      const { note } = await write('lead', { topics: ['MACHINES'], text: 'Machine 3 is broken.' })
      expect(note).toMatchObject({ shiftDate: await local(), shiftLabel: 'Morning' })
      expect((await notes('lead')).mine).toMatchObject({ id: note.id })
      await leads('second')
      await came(A.second, 1)
      expect(await news('second')).toMatchObject([{ noteId: note.id, words: 'Machine 3 is broken.' }])
      // A leader of another team reads their own team's note first; with none, this one.
      await came(A.operator, 1)
      expect(await news('otherTeam')).toMatchObject([{ noteId: note.id }])
      const own = await write('second', { topics: ['OTHER'], text: 'All is well.' })
      expect(own).toMatchObject({ created: true, note: { shiftLabel: 'Afternoon' } })
      expect(await admin('SELECT text FROM "HandoverNote" WHERE id = $1', [note.id])).toEqual([{ text: 'Machine 3 is broken.' }])
      expect(await news('second')).toMatchObject([{ noteId: note.id }])
    })
  })

  it('at 5:00 of a night shift: it is of the night that began yesterday, and the morning’s leader reads it', async () => {
    await at(5, () => [{ label: 'Morning', start: 360, end: 840 }, { label: 'Night', start: 1320, end: 1800 }], async () => {
      await came(A.lead, 7 * 60 + new Date().getUTCMinutes())
      const { note } = await write('lead', { topics: ['MACHINES'], text: 'Machine 3 is broken.' })
      expect(note).toMatchObject({ shiftDate: before(await local()), shiftLabel: 'Night' })
      expect((await notes('lead')).mine).toMatchObject({ id: note.id })
      // The morning's leader comes: from 5:00 on the shift that begins at 6:00 is theirs.
      await leads('second')
      await came(A.second, 0)
      expect(await news('second')).toMatchObject([{ noteId: note.id, words: 'Machine 3 is broken.' }])
    })
  })

  // The site's clock is at 14:47, the shifts change at 14:00.
  const day = (now: number) => [{ label: 'Morning', start: now - 527, end: now - 47 }, { label: 'Afternoon', start: now - 47, end: now + 433 }]
  it('the reader looked at their phone at home hours before the shift: the note of the morning is there all the same', async () => {
    await at(14, day, async () => {
      await came(A.lead, 520)
      const { note } = await write('lead', { topics: ['MACHINES'], text: 'Machine 5 is broken.' })
      expect(note.shiftLabel).toBe('Morning')
      await leads('second')
      await came(A.second, 347)
      expect(await news('second')).toMatchObject([{ noteId: note.id }])
      await came(A.second, 45)
      expect(await news('second')).toMatchObject([{ noteId: note.id }])
      expect(await write('second', { topics: ['OTHER'] })).toMatchObject({ created: true, note: { shiftLabel: 'Afternoon' } })
      expect(await news('second')).toMatchObject([{ noteId: note.id }])
    })
  })

  it('the writer looked at their phone at home: 13 minutes before the end the note is of their own shift, not of the night', async () => {
    await at(21, (now) => [{ label: 'Afternoon', start: now - 467, end: now + 13 }, { label: 'Night', start: now + 13, end: now + 493 }], async () => {
      await came(A.lead, 767)
      await came(A.lead, 472)
      const { note } = await write('lead', { topics: ['MACHINES'], text: 'Machine 5 is broken.' })
      expect(note).toMatchObject({ shiftDate: await local(), shiftLabel: 'Afternoon' })
      await leads('second')
      await came(A.second, 5)
      expect(await news('second')).toMatchObject([{ noteId: note.id }])
    })
  })

  it('of another team only what is of the shift that runs by the clock is hidden, whatever shift the reader is taken for', async () => {
    const written = (noteId: string, minutes: number) => replica(`UPDATE "HandoverNote" SET "updatedAt" = now() - $2::int * interval '1 minute' WHERE id = $1`, [noteId, minutes])
    // 14:47 at the site, the shifts change at 14:00: written at 14:27 it is the morning's, written at 15:07 it would be the afternoon's.
    await at(14, day, async () => {
      const { note } = await write('otherTeam', { topics: ['MACHINES'] })
      await written(note.id, 20)
      expect(await news('lead')).toMatchObject([{ noteId: note.id }])
    })
    // 16:00, the afternoon began at 14:00: 40 minutes after its start, and 80.
    await at(16, (now) => [{ label: 'Morning', start: now - 600, end: now - 120 }, { label: 'Afternoon', start: now - 120, end: now + 360 }], async () => {
      const { note } = await write('otherTeam', { topics: ['MACHINES'] })
      await written(note.id, 80)
      expect(await news('lead')).toMatchObject([{ noteId: note.id }])
      await written(note.id, 40)
      expect(await news('lead')).toEqual([])
      // Taken for somebody of the morning still: the clock says the same.
      await came(A.lead, 590)
      expect(await news('lead')).toEqual([])
    })
    // Between two shifts none runs: nothing is hidden. Half an hour before the next one its leader reads what this one leaves.
    await at(13, (now) => [{ label: 'Morning', start: now - 420, end: now - 30 }, { label: 'Afternoon', start: now + 30, end: now + 500 }], async () => {
      const { note } = await write('otherTeam', { topics: ['MACHINES'] })
      expect(await news('lead')).toMatchObject([{ noteId: note.id }])
    })
    await at(13, (now) => [{ label: 'Morning', start: now - 420, end: now + 30 }, { label: 'Afternoon', start: now + 30, end: now + 500 }], async () => {
      const { note } = await write('otherTeam', { topics: ['MACHINES'] })
      await came(A.lead, 0)
      expect(await news('lead')).toMatchObject([{ noteId: note.id }])
    })
  })

  it('a note of the own team nobody read is shown whatever its shift, also beside another team’s newer one', async () => {
    await clear()
    const old = await write('lead', { topics: ['MATERIAL'], text: 'The blue leather is at the end.' })
    for (const _ of [1, 2, 3, 4, 5, 6]) await yesterday(old.note.id)
    const other = await write('otherTeam', { topics: ['MACHINES'] })
    await yesterday(other.note.id)
    await leads('second')
    expect((await news('second')).map((item) => item.noteId)).toEqual([old.note.id, other.note.id])
    await seen('second', old.note.id)
    expect((await news('second')).map((item) => item.noteId)).toEqual([other.note.id])
  })

  it('two writers of one shift: two notes, neither goes over the other; the next leader reads both', async () => {
    await clear()
    const first = await write('lead', { topics: ['MACHINES'], text: 'Machine 3 is broken.' })
    await leads('second')
    const second = await write('second', { topics: ['MATERIAL'], text: 'The blue leather is at the end.' })
    expect(second).toMatchObject({ created: true })
    expect(second.note.id).not.toBe(first.note.id)
    // Each edits their own.
    expect(await write('second', { topics: ['MATERIAL'], text: 'The blue leather came.' })).toMatchObject({ created: false, note: { id: second.note.id } })
    expect((await notes('second')).mine).toMatchObject({ id: second.note.id })
    expect((await admin<{ text: string }>('SELECT text FROM "HandoverNote" WHERE "siteId" = $1 ORDER BY "createdAt"', [A.siteA1])).map((row) => row.text)).toEqual(['Machine 3 is broken.', 'The blue leather came.'])
    for (const id of [first.note.id, second.note.id]) await yesterday(id)
    await replica('UPDATE "HandoverNote" SET "createdById" = $2 WHERE id = $1', [second.note.id, newId()])
    expect((await news('second')).map((item) => item.noteId).sort()).toEqual([first.note.id, second.note.id].sort())
  })
})

describe('"Seen" is of the words that were read, by whom the note is for', () => {
  it('words saved since stay unread; without a version it is of the words that stand', async () => {
    await clear()
    const { note } = await write('lead', { topics: ['MACHINES'], text: 'Machine 3 is slow.' })
    await yesterday(note.id)
    await leads('second')
    const [read] = await news('second')
    await replica(`UPDATE "HandoverNote" SET text = 'Machine 3 is broken.', version = version + 1, "updatedAt" = now() WHERE id = $1`, [note.id])
    const old = await call('second', 'POST', `${TEAM}/handover/${note.id}/seen`, { version: read!.noteVersion })
    expect(old.statusCode).toBe(200)
    expect(old.json()).toMatchObject({ note: { seenAt: null } })
    const [again] = await news('second')
    expect(again).toMatchObject({ noteId: note.id, words: 'Machine 3 is broken.' })
    expect(again!.at).not.toBe(read!.at)
    expect((await call('second', 'POST', `${TEAM}/handover/${note.id}/seen`, { version: again!.noteVersion })).json()).toMatchObject({ note: { seenAt: expect.any(String) } })
    expect(await news('second')).toEqual([])
  })

  it('a leader of another team who was not offered the note marks nothing: its writer can still take it back', async () => {
    await inTheShift(async () => {
      const { note } = await write('lead', { topics: ['MACHINES'] })
      expect((await seen('otherTeam', note.id)).json()).toMatchObject({ note: { seenAt: null } })
      expect((await takeBack('lead', note.id)).statusCode).toBe(200)
    })
  })
})
