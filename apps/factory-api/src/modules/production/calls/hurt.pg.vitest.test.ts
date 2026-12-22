import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Permission } from '@nexus/factory-domain/core/permissions'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedAndon } from '../../../../../../packages/factory-db/seed/andon'
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedReasons } from '../../../../../../packages/factory-db/seed/reasons'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { callerFor } from '../../../core/command'
import { testAuthenticator, type RequestContext, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { startHarness, type Harness } from '../../../platform/auth/sessions/testing/harness'
import { applyQueued } from '../../../platform/floor-sync/kinds'

/**
 * The red button "a person is hurt" on the real app and a throwaway database: it sends the SAFETY call from every device, by its code. Plant
 * A1 of the seed has no such kind (it names workers); plant B1 has none either and names stations. Every name is made up.
 */

let h: Harness
let app: FastifyInstance
const ns = 'hurt-a'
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
const SESSIONS: Record<string, SessionContext> = {
  phone: floorAt(A.phone, A.operator),
  tablet: floorAt(A.tablet, A.operator),
  looseTablet: floorAt(A.looseTablet, A.operator),
  leadPhone: floorAt(A.leadPhone, A.lead),
  b1Phone: floorAt(A.b1Phone, A.b1Operator, { companyId: A.companyB, siteId: A.siteB1 }),
}
type Json = Record<string, any>
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await h.db.admin.query(sql, values)).rows as T[]
const run = randomBytes(4).toString('hex')
let count = 0
const clientId = () => `hurt-${run}-${++count}`
const call = (session: string, method: 'GET' | 'POST', url: string, payload?: object) =>
  app.inject({ method, url, headers: { 'x-test-session': session, ...(method === 'GET' ? {} : { 'idempotency-key': `h-${run}-${++count}` }) }, ...(payload ? { payload } : {}) })
async function hurt(session: string, extra: object = {}): Promise<Json> {
  const response = await call(session, 'POST', '/production/calls/station', { code: 'SAFETY', clientEventId: clientId(), ...extra })
  expect([200, 201], response.body).toContain(response.statusCode)
  return response.json()
}
const typesOf = (siteId: string) => admin(`SELECT id, active, kind::text AS kind, "escalateAfterMinutes" AS minutes, "createdById" FROM "HelpCallType" WHERE "siteId" = $1 AND code = 'SAFETY'`, [siteId])
const rowOf = async (id: string) => (await admin('SELECT status::text AS status, "standsElsewhere", place, "stationId", "workerId", "sentAt" FROM "HelpCall" WHERE id = $1', [id]))[0]!
const close = (session: string, id: string) => call(session, 'POST', `/production/calls/station/${id}/solve`, {}).then((response) => expect(response.statusCode, response.body).toBe(200))
const queued = (session: string, event: object, deviceId: string) =>
  applyQueued(callerFor(h.database, { ...(SESSIONS[session] as SessionContext), requestId: `hurt-${run}` } as RequestContext), event as never, { key: `${deviceId}.${(event as { clientEventId: string }).clientEventId}` })

beforeAll(async () => {
  h = await startHarness('hurt')
  await seedCore({ db: h.database, namespace: ns })
  await seedReasons({ db: h.database, namespace: ns })
  await seedAndon({ db: h.database, namespace: ns })
  const tablet = `INSERT INTO "Device" (id, "tenantId", "companyId", "siteId", "stationId", mode, name, kind, status, "enrolledAt") VALUES ($1, $2, $3, $4, $5, 'STATION', $6, 'TABLET', 'ACTIVE', now())`
  await admin(tablet, [A.tablet, A.tenant, A.companyA, A.siteA1, A.sew1, 'Sewing tablet'])
  await admin(tablet, [A.looseTablet, A.tenant, A.companyA, A.siteA1, null, 'Tablet at no station'])
  const phone = `INSERT INTO "Device" (id, "tenantId", "companyId", "siteId", mode, "personalWorkerId", name, kind, status, "enrolledAt") VALUES ($1, $2, $3, $4, 'PHONE', $5, $6, 'HANDHELD', 'ACTIVE', now())`
  await admin(phone, [A.phone, A.tenant, A.companyA, A.siteA1, A.operator, 'Operator phone'])
  await admin(phone, [A.leadPhone, A.tenant, A.companyA, A.siteA1, A.lead, 'Leader phone'])
  await admin(phone, [A.b1Phone, A.tenant, A.companyB, A.siteB1, A.b1Operator, 'B1 phone'])
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database: h.database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null) },
  )
}, 600_000)

afterAll(async () => {
  await app?.close()
  await h?.close()
}, 60_000)

// Each case starts with a quiet hall, whatever the one before left open.
beforeEach(async () => {
  for (const row of await admin<{ id: string; siteId: string }>(`SELECT id, "siteId" FROM "HelpCall" WHERE "perPerson" AND status IN ('SENT', 'SEEN', 'ON_THE_WAY')`)) await admin(`UPDATE "HelpCall" SET status = 'CANCELLED', "cancelledAt" = now(), version = version + 1, "updatedAt" = now() WHERE id = $1`, [row.id])
})

describe('a person is hurt: the red button', () => {
  it('goes out from a phone with no station and no place, at a site that never had the kind: the site has it from then on', async () => {
    expect(await typesOf(A.siteA1)).toEqual([])
    const sent = await hurt('phone')
    expect(sent).toMatchObject({ existing: false, call: { type: { code: 'SAFETY' }, status: 'SENT', saidPlace: { name: null } } })
    expect(await rowOf(sent.call.id)).toMatchObject({ status: 'SENT', standsElsewhere: true, place: null, workerId: A.operator })
    const types = await typesOf(A.siteA1)
    expect(types).toMatchObject([{ active: true, kind: 'OTHER', minutes: 2, createdById: null }])
    // It is told: the office reads who made the kind, the devices read their tiles again, the call itself is an event.
    expect(await admin(`SELECT type FROM "OutboxEvent" WHERE subject = ANY($1::text[]) ORDER BY type`, [[types[0]!.id, sent.call.id]])).toEqual([{ type: 'help_call.raised' }, { type: 'help_call_type.changed' }])
    expect(await admin(`SELECT action FROM "AuditLog" WHERE "recordId" = $1`, [types[0]!.id])).toHaveLength(1)

    // The second tap shows the same call; the place is told after it went out.
    expect(await hurt('phone')).toMatchObject({ existing: true, call: { id: sent.call.id } })
    const department = (await admin<{ id: string }>(`SELECT id FROM "Department" WHERE "tenantId" = $1 ORDER BY id LIMIT 1`, [A.tenant]))[0]!.id
    const told = await call('phone', 'POST', `/production/calls/station/${sent.call.id}/details`, { departmentId: department })
    expect(told.statusCode, told.body).toBe(200)
    // The place reached the SAME call: still the only one, still open, and its own row and page say it.
    const place = (await rowOf(sent.call.id)).place as string
    expect(place.length).toBeGreaterThan(0)
    expect(told.json().call).toMatchObject({ id: sent.call.id, status: 'SENT', saidPlace: { name: place } })
    expect(await admin(`SELECT id, place FROM "HelpCall" WHERE "perPerson" AND status = 'SENT'`)).toEqual([{ id: sent.call.id, place }])
    expect((await call('phone', 'GET', '/production/calls/station')).json().open).toMatchObject([{ id: sent.call.id, saidPlace: { name: place } }])
    await close('phone', sent.call.id)
  })

  it('goes out from a tablet at a station (the station is said) and from one at no station; two people hurt are two calls', async () => {
    const there = await hurt('tablet')
    expect(await rowOf(there.call.id)).toMatchObject({ status: 'SENT', standsElsewhere: false, stationId: A.sew1 })
    const other = await hurt('leadPhone')
    expect(other).toMatchObject({ existing: false })
    expect(other.call.id).not.toBe(there.call.id)
    await close('tablet', there.call.id)
    await close('leadPhone', other.call.id)
    const loose = await hurt('looseTablet')
    expect(await rowOf(loose.call.id)).toMatchObject({ status: 'SENT', standsElsewhere: true })
    await close('looseTablet', loose.call.id)
  })

  it('goes out at a site that switched the kind off: it is switched on again, and its history says so', async () => {
    await admin(`UPDATE "HelpCallType" SET active = false WHERE "siteId" = $1 AND code = 'SAFETY'`, [A.siteA1])
    const sent = await hurt('phone')
    expect(sent.existing).toBe(false)
    const [type] = await typesOf(A.siteA1)
    expect(type).toMatchObject({ active: true })
    expect((await admin(`SELECT after FROM "AuditLog" WHERE "recordId" = $1 ORDER BY at DESC, id DESC LIMIT 1`, [type!.id]))[0]!.after).toMatchObject({ active: true })
    await close('phone', sent.call.id)
    // The same for a press that names the switched-off kind by its id (kept on a phone since before).
    await admin(`UPDATE "HelpCallType" SET active = false WHERE id = $1`, [type!.id])
    const byId = await call('phone', 'POST', '/production/calls/station', { typeId: type!.id, clientEventId: clientId() })
    expect(byId.statusCode, byId.body).toBe(201)
    await close('phone', byId.json().call.id)
  })

  it('from the phone\'s own queue at a site that never had the kind: taken, once', async () => {
    expect(await typesOf(A.siteB1)).toEqual([])
    const event = { clientEventId: clientId(), seq: ++count, kind: 'andon.call.send', occurredAt: new Date().toISOString(), payload: { code: 'SAFETY' } }
    const sync = async () => {
      const response = await call('b1Phone', 'POST', '/floor/sync', { events: [event] })
      expect(response.statusCode, response.body).toBe(200)
      return response.json().events[0]
    }
    const taken = await sync()
    expect(taken).toMatchObject({ status: 'accepted', result: { type: 'HelpCall' } })
    expect(await sync()).toMatchObject({ status: 'duplicate', result: { id: taken.result.id } })
    expect(await typesOf(A.siteB1)).toHaveLength(1)
  })

  it('ten presses in one moment while the kind is switched off: every press has a call, and the kind is there once, switched on', async () => {
    await admin(`UPDATE "HelpCallType" SET active = false WHERE "siteId" = $1 AND code = 'SAFETY'`, [A.siteB1])
    const all = await Promise.all(Array.from({ length: 10 }, () => call('b1Phone', 'POST', '/production/calls/station', { code: 'SAFETY', clientEventId: clientId() })))
    for (const response of all) expect([200, 201], response.body).toContain(response.statusCode)
    expect(await typesOf(A.siteB1)).toMatchObject([{ active: true }])
    expect((await admin(`SELECT count(*)::int AS open FROM "HelpCall" WHERE "siteId" = $1 AND status = 'SENT' AND "perPerson"`, [A.siteB1]))[0]!.open).toBeGreaterThanOrEqual(1)
  })

  it('kept on the phone with no network, it goes out once when the network is back, with the time it was pressed', async () => {
    const event = { clientEventId: clientId(), kind: 'andon.call.send', occurredAt: new Date(Date.now() - 6 * 60_000).toISOString(), payload: { code: 'SAFETY' } }
    const sent = await queued('b1Phone', event, A.b1Phone)
    expect(sent).toMatchObject({ status: 'accepted', result: { type: 'HelpCall' } })
    const id = (sent as { result: { id: string } }).result.id
    expect((await rowOf(id)).sentAt.toISOString()).toBe(event.occurredAt)
    expect(await queued('b1Phone', event, A.b1Phone)).toMatchObject({ status: 'duplicate', result: { id } })
    await close('b1Phone', id)
  })

  it('REFUSED: a press that names no kind, or both; any other kind by its code', async () => {
    for (const body of [{}, { code: 'MATERIAL' }, { code: 'SAFETY', typeId: newId() }]) expect((await call('phone', 'POST', '/production/calls/station', { ...body, clientEventId: clientId() })).statusCode, JSON.stringify(body)).toBe(400)
  })
})
