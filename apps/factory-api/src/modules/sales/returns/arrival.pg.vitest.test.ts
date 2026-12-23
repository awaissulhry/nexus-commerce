import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
import type { EventEnvelope } from '@nexus/factory-domain/events/envelope'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedReasons } from '../../../../../../packages/factory-db/seed/reasons'
import { seed as seedReturns, type ReturnsSeed } from '../../../../../../packages/factory-db/seed/returns'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { callerFor } from '../../../core/command'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { useServerClock } from '../../../core/time'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { applySystemRoleChanges, systemRoleChanges } from '../../../platform/auth/roles/system-roles'
import { startHarness, type Harness } from '../../../platform/auth/sessions/testing/harness'
import { fanOut } from '../../../platform/notifications/fan-out'
import { systemContext } from '../../../platform/outbox/system'
import { rebuildIndex } from '../../../platform/search/indexing'
import { returnLabelsUsedHandler, undoIsOverMs } from '../../shipping/return-labels/used'
import { loadIndexers } from '../../../platform/search/registry'

/**
 * A customer's return at the warehouse's door, on real PostgreSQL through the app's real routes: two customers who both have a "Return #4", what
 * finds it (parcel, paper, the customer's own reference, the desk's search) and who does not, "The goods are here" and the way back, two presses
 * at once, what Quality reads on Today and what the return's owner hears. Everything is made up.
 */

type Json = Record<string, any>
let h: Harness
let app: FastifyInstance
let seeded: ReturnsSeed
const NS = 'returns-arrival'
const SRC = fileURLToPath(new URL('../../..', import.meta.url))
const T = seedUuid(NS, 'tenant')
const siteA = seedUuid(NS, 'site:A1')
const P1 = seedUuid(NS, 'party:P1')
const other = newId()
const owner = newId()
const keeper = newId()
const ana = newId()

const grant = (permissions: Permission[], parties: Grant['parties'] = 'all'): Grant => ({ permissions, companies: 'all', sites: 'all', parties })
const office = (permissions: Permission[], parties: Grant['parties'] = 'all'): SessionContext => ({ audience: 'office', tenantId: T, actorId: newId(), grants: [grant(permissions, parties)] })
const floor = (actorId: string, siteId = siteA, parties: Grant['parties'] = 'all', permissions: Permission[] = ['floor.work', 'sales.returns.receive']): SessionContext => ({ audience: 'floor', tenantId: T, actorId, siteId, deviceId: newId(), grants: [grant(permissions, parties)] }) as SessionContext
const SESSIONS: Record<string, SessionContext> = {
  ana: floor(ana),
  ben: floor(newId()),
  elsewhere: floor(newId(), seedUuid(NS, 'site:B1')),
  oneCustomer: floor(newId(), siteA, [other]),
  sewer: floor(newId(), siteA, 'all', ['floor.work']),
  sales: office(['sales.returns.view', 'sales.returns.manage', 'sales.returns.receive', 'orders.view']),
  salesOfOther: office(['home.view', 'sales.returns.view', 'sales.returns.inspect', 'orders.view'], [other]),
  decider: office(['sales.returns.view', 'sales.returns.decide']),
  quality: office(['home.view', 'sales.returns.view', 'sales.returns.inspect']),
}

let serial = 0
const idem = () => `arrival-${Date.now()}-${++serial}`
const admin = async <R = Json>(sql: string, values: unknown[] = []): Promise<R[]> => (await h.db.admin.query(sql, values)).rows as R[]
async function call(session: string, method: 'GET' | 'POST', url: string, payload?: unknown, key = idem()) {
  const answer = await app.inject({ method, url, headers: { 'x-test-session': session, ...(method === 'GET' ? {} : { 'idempotency-key': key }) }, ...(payload === undefined ? {} : { payload: payload as object }) })
  return { status: answer.statusCode, body: answer.json() as Json }
}
async function ok(session: string, method: 'GET' | 'POST', url: string, payload?: unknown, status = 200, key?: string): Promise<Json> {
  const answer = await call(session, method, url, payload, key)
  expect(answer.status, JSON.stringify(answer.body)).toBe(status)
  return answer.body
}
const why = (answer: { body: Json }): string | undefined => (answer.body.error?.issues as Json[] | undefined)?.map((issue) => String(issue.path)).find((path) => path.startsWith('refusal/'))
const returnsFor = async (session: string, code?: string) => (await ok(session, 'GET', `/inventory/warehouse-phone/returns${code === undefined ? '' : `?code=${encodeURIComponent(code)}`}`)).returns as Json[]
const dockOf = async (id: string) => (await ok('ana', 'GET', `/sales/returns/${id}/dock`)).return as Json
const said = (dock: Json, counts: number[] = []) => ({ version: dock.version, parcels: 1, parcelCondition: 'INTACT', lines: dock.lines.map((line: Json, at: number) => ({ lineId: line.id, quantity: counts[at] ?? line.expected })) })
const statusOf = async (id: string) => (await admin(`SELECT status::text, "receivedAt" FROM "ReturnAuthorisation" WHERE id = $1`, [id]))[0]!

/** A copy of a seeded row, its own facts over it; written past the triggers (a fact before the test, never what the test proves). */
async function plant(rows: readonly { table: string; from: string; over: Json }[]) {
  await admin('BEGIN')
  await admin(`SET LOCAL session_replication_role = 'replica'`)
  for (const { table, from, over } of rows) await admin(`INSERT INTO "${table}" SELECT * FROM jsonb_populate_record(NULL::"${table}", (SELECT to_jsonb(r) || $1::jsonb FROM "${table}" r WHERE r.id = $2::uuid))`, [JSON.stringify(over), from])
  await admin('COMMIT')
}
/** An authorised return of a customer with its rows. */
async function aReturn(partyId: string, seq: number, over: Json = {}, lines: readonly Json[] = [{ quantity: 2 }, { quantity: 1 }]) {
  const id = newId()
  await plant([
    { table: 'ReturnAuthorisation', from: seeded.waitingReturnId, over: { id, partyId, customerSeq: seq, number: `T-RMA-${seq}-${id.slice(-5)}`, customerRef: null, contactId: null, scanCode: null, ownerId: owner, ...over } },
    ...lines.map((line, at) => ({ table: 'ReturnLine', from: seeded.waitingLineId, over: { id: newId(), returnId: id, partyId, seq: (at + 1) * 10, description: 'Demo jacket', ...line } })),
  ])
  return id
}
async function eventsOf(type: string, subject: string): Promise<EventEnvelope[]> {
  return (await admin(`SELECT * FROM "OutboxEvent" WHERE type = $1 AND subject = $2 ORDER BY "occurredAt", id`, [type, subject])).map((row) => ({ ...row, eventId: row.id }) as unknown as EventEnvelope)
}
const hear = (event: EventEnvelope) => fanOut(callerFor(h.database, systemContext(T, `arrival-${event.eventId}`)), event)
const heard = (returnId: string) => admin(`SELECT "userId"::text AS "userId", "messageKey", params FROM "Notification" WHERE "recordId" = $1 ORDER BY "createdAt", id`, [returnId])

let four: string
let fourOther: string
let fortyTwo: string

beforeAll(async () => {
  h = await startHarness('returns_arrival')
  h.clock.set(new Date())
  await seedCore({ db: h.database, namespace: NS })
  seeded = await seedReturns({ db: h.database, namespace: NS })
  await seedReasons({ db: h.database, namespace: NS })
  await h.database.withScope({ audience: 'office', tenantId: T, actorId: newId() }, async (client) => {
    await applySystemRoleChanges(client, await systemRoleChanges(client), { now: h.clock.now(), actorId: owner })
    const role = await client.role.findFirstOrThrow({ where: { key: 'sales', system: true }, select: { id: true } })
    for (const [id, name] of [[owner, 'olga'], [keeper, 'karl']] as const) {
      await client.user.create({ data: { id, email: `${name}@arrival.example`, displayName: name, status: 'ACTIVE' }, select: { id: true } })
      await client.roleAssignment.create({ data: { id: newId(), userId: id, roleId: role.id, allCompanies: true, partyIds: [], validFrom: new Date(h.clock.now().getTime() - 60_000) }, select: { id: true } })
    }
  })
  await plant([{ table: 'Party', from: P1, over: { id: other, code: 'C-OTHER', legalName: 'Second Brand Srl', tradeName: 'Second Brand', vatNumber: null, fiscalCode: null } }])
  // Enough was sold for every return made here.
  await admin('BEGIN')
  await admin(`SET LOCAL session_replication_role = 'replica'`)
  await admin(`UPDATE "InvoiceLine" SET quantity = 500 WHERE id = (SELECT "invoiceLineId" FROM "ReturnLine" WHERE id = $1)`, [seeded.waitingLineId])
  await admin('COMMIT')
  four = await aReturn(P1, 4, { customerRef: 'THEIR-REF-77', scanCode: 'RTN4DEMO' })
  fourOther = await aReturn(other, 4, {}, [{ description: 'Demo gloves', quantity: 5 }])
  fortyTwo = await aReturn(P1, 42)
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database: h.database, routesRoot: SRC, authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null), logger: false },
  )
}, 300_000)

afterAll(async () => {
  await app?.close()
  await h?.close()
}, 60_000)

describe('"Return #4" is found', () => {
  it('on the phone: by what stands on the parcel, by the paper, by the customer’s own reference; both customers’ #4, no name of either', async () => {
    for (const code of ['Return #4', 'Reso #4', '#4', '4', 'Made-up Brand · Return #4']) expect((await returnsFor('ana', code)).map((row) => row.id).sort(), code).toEqual([four, fourOther].sort())
    for (const code of ['THEIR-REF-77', 'their-ref-77', 'RTN4DEMO']) expect((await returnsFor('ana', code)).map((row) => row.id), code).toEqual([four])
    expect(await returnsFor('ana', 'Return #5')).toEqual([])
    const answer = JSON.stringify(await returnsFor('ana'))
    expect(answer).toContain('Demo gloves')
    for (const name of ['Second Brand', 'C-OTHER', (await admin(`SELECT "legalName" FROM "Party" WHERE id = $1`, [P1]))[0]!.legalName]) expect(answer).not.toContain(name)
  })
  it('the walls: another plant, a grant for one customer, no right', async () => {
    expect(await returnsFor('elsewhere', 'Return #4')).toEqual([])
    expect((await returnsFor('oneCustomer', 'Return #4')).map((row) => row.id)).toEqual([fourOther])
    expect((await call('sewer', 'GET', '/inventory/warehouse-phone/returns')).status).toBe(403)
  })
  it('on the tablet: one of them opens; two with the same number are never guessed', async () => {
    expect((await ok('oneCustomer', 'GET', `/sales/returns/dock?code=${encodeURIComponent('Return #4')}`)).return).toMatchObject({ id: fourOther, customerNumber: '#4' })
    const two = await call('ana', 'GET', `/sales/returns/dock?code=${encodeURIComponent('Return #4')}`)
    expect([two.status, why(two)]).toEqual([409, 'refusal/SEVERAL'])
  })
  it('at the desk: #4 and not #42, first in the list; the wall holds', async () => {
    await rebuildIndex(callerFor(h.database, systemContext(T, 'arrival-search')), await loadIndexers(SRC), { recordTypes: ['ReturnAuthorisation'], key: idem() })
    const search = async (session: string, q: string) => ((await ok(session, 'GET', `/search?q=${encodeURIComponent(q)}`)).results as Json[]).filter((row) => row.recordType === 'ReturnAuthorisation').map((row) => row.recordId)
    for (const q of ['Return #4', 'reso #4', 'return 4']) expect((await search('sales', q)).slice(0, 2).sort(), q).toEqual([four, fourOther].sort())
    expect(await search('sales', 'Second Brand · Return #4')).toEqual([fourOther])
    expect(await search('sales', 'Return #4')).not.toContain(fortyTwo)
    expect(await search('salesOfOther', 'Return #4')).toEqual([fourOther])
  })
})

describe('"The goods are here"', () => {
  const today = async (session = 'quality') => ((await ok(session, 'GET', '/home/today')).items as Json[]).filter((item) => item.kind === 'RETURN_TO_INSPECT')

  it('one press: the pieces, Quality has it on Today, the owner hears it; taken back, all of it is as before', async () => {
    const before = await dockOf(four)
    const key = idem()
    const here = await ok('ana', 'POST', `/inventory/warehouse-phone/returns/${four}/here`, said(before, [2, 1]), 201, key)
    expect(here).toMatchObject({ number: '#4', pieces: 3, missing: 0 })
    expect(here.undoSeconds).toBeGreaterThan(200)
    // The answer was lost, the same press again: the same receipt.
    expect((await ok('ana', 'POST', `/inventory/warehouse-phone/returns/${four}/here`, said(before, [2, 1]), 201, key)).receiptId).toBe(here.receiptId)
    expect((await statusOf(four)).status).toBe('RECEIVED')
    expect((await returnsFor('ana')).map((row) => row.id)).not.toContain(four)

    const [row] = await today()
    expect(row).toMatchObject({ record: { type: 'ReturnAuthorisation', id: four }, words: { sentence: { params: { number: '#4', count: 3 } } } })
    expect(await today('salesOfOther')).toEqual([])
    const [came] = await eventsOf('return.received', four)
    expect(came!.payload).toMatchObject({ returnId: four, receiptId: here.receiptId, pieces: 3, first: true })
    await hear(came!)
    expect(await heard(four)).toMatchObject([{ userId: owner, messageKey: 'notifications.returns.here', params: { pieces: '3' } }])

    const notMine = await call('ben', 'POST', `/inventory/warehouse-phone/returns/${four}/here/back`, { receiptId: here.receiptId })
    expect([notMine.status, why(notMine)]).toEqual([409, 'refusal/NOT_YOURS'])
    await ok('ana', 'POST', `/inventory/warehouse-phone/returns/${four}/here/back`, { receiptId: here.receiptId })
    expect(await statusOf(four)).toMatchObject({ status: 'AUTHORISED', receivedAt: null })
    const after = await dockOf(four)
    expect([after.receipts, after.lines.map((line: Json) => [line.expected, line.receivedQuantity])]).toEqual([[], [[2, 0], [1, 0]]])
    expect(await today()).toEqual([])
    const [back] = await eventsOf('return.received_back', four)
    await hear(back!)
    expect((await heard(four)).map((entry) => entry.messageKey)).toEqual(['notifications.returns.here', 'notifications.returns.notHere'])
    // And it can be said again.
    await ok('ben', 'POST', `/inventory/warehouse-phone/returns/${four}/here`, said(after), 201)
  })

  it('less came: it is said, the rest still comes; the second box taken back leaves the first', async () => {
    const id = await aReturn(P1, 6)
    const first = await ok('ana', 'POST', `/inventory/warehouse-phone/returns/${id}/here`, { ...said(await dockOf(id)), lines: [{ lineId: (await dockOf(id)).lines[0].id, quantity: 2 }] }, 201)
    expect(first).toMatchObject({ pieces: 2, missing: 1 })
    expect((await returnsFor('ana', '#6'))[0]).toMatchObject({ pieces: 1, cameBefore: true })
    const dock = await dockOf(id)
    const second = await ok('ana', 'POST', `/inventory/warehouse-phone/returns/${id}/here`, { ...said(dock), lines: [{ lineId: dock.lines.find((line: Json) => line.expected > 0).id, quantity: 1 }] }, 201)
    await ok('ana', 'POST', `/inventory/warehouse-phone/returns/${id}/here/back`, { receiptId: second.receiptId })
    expect((await statusOf(id)).status).toBe('RECEIVED')
    expect((await dockOf(id)).receipts.map((receipt: Json) => receipt.id)).toEqual([first.receiptId])
  })

  it('two people press at once: one receipt; the other looks again', async () => {
    const id = await aReturn(P1, 7)
    const body = said(await dockOf(id))
    const answers = await Promise.all(['ana', 'ben'].map((who) => call(who, 'POST', `/inventory/warehouse-phone/returns/${id}/here`, body)))
    expect(answers.map((answer) => answer.status).sort()).toEqual([201, 409])
    expect(await admin(`SELECT id FROM "ReturnReceipt" WHERE "returnId" = $1`, [id])).toHaveLength(1)
  })

  it('no way back once somebody looked at the goods, or the minutes are over; nobody hears of a mistake that was taken back at once', async () => {
    const id = await aReturn(P1, 8)
    const here = await ok('ana', 'POST', `/inventory/warehouse-phone/returns/${id}/here`, said(await dockOf(id)), 201)
    await plantGrade(id, 'GOOD')
    const looked = await call('ana', 'POST', `/inventory/warehouse-phone/returns/${id}/here/back`, { receiptId: here.receiptId })
    expect([looked.status, why(looked)]).toEqual([409, 'refusal/CHANGED'])
    await plantGrade(id, null)
    // Six minutes later.
    useServerClock({ now: () => new Date(Date.now() + 6 * 60_000) })
    const late = await call('ana', 'POST', `/inventory/warehouse-phone/returns/${id}/here/back`, { receiptId: here.receiptId }).finally(() => useServerClock(undefined))
    expect([late.status, why(late)]).toEqual([409, 'refusal/TOO_LATE'])
    await ok('ana', 'POST', `/inventory/warehouse-phone/returns/${id}/here/back`, { receiptId: here.receiptId })
    await hear((await eventsOf('return.received', id))[0]!)
    await hear((await eventsOf('return.received_back', id))[0]!)
    expect(await heard(id)).toEqual([])
  })

  it('a return label is used by an arrival that stands, and only once nobody can take it back: a customer never reads of a mistake', async () => {
    const id = await aReturn(P1, 12)
    const label = newId()
    await admin('BEGIN')
    await admin(`SET LOCAL session_replication_role = 'replica'`)
    await admin(
      `INSERT INTO "ReturnLabel" (id, "tenantId", "companyId", "siteId", "partyId", "returnId", "carrierCode", status, "bookingReference", "labelFileId", "createdAt", "updatedAt", "createdById")
       SELECT $1, "tenantId", "companyId", "siteId", "partyId", id, 'DEMO', 'BOOKED', 'DEMO-TRACK-1', $3, now() - interval '1 day', now() - interval '1 day', $4 FROM "ReturnAuthorisation" WHERE id = $2`,
      [label, id, newId(), owner],
    )
    await admin('COMMIT')
    const work = (event: EventEnvelope) => returnLabelsUsedHandler().handle(event, { caller: callerFor(h.database, systemContext(T, `label-${event.eventId}`)) } as never)
    const labelNow = async () => (await admin(`SELECT status::text AS status, "usedAt" FROM "ReturnLabel" WHERE id = $1`, [label]))[0]!
    const here = await ok('ana', 'POST', `/inventory/warehouse-phone/returns/${id}/here`, said(await dockOf(id)), 201)
    const [came] = await eventsOf('return.received', id)
    const wait = returnLabelsUsedHandler().delayMs!({ ...came!, occurredAt: new Date(came!.occurredAt).toISOString() }, new Date())
    expect(wait).toBeGreaterThan(4 * 60_000)
    expect(undoIsOverMs(new Date(Date.now() - 6 * 60_000).toISOString(), new Date())).toBe(0)
    await ok('ana', 'POST', `/inventory/warehouse-phone/returns/${id}/here/back`, { receiptId: here.receiptId })
    await work(came!)
    expect(await labelNow()).toEqual({ status: 'BOOKED', usedAt: null })
    await ok('ana', 'POST', `/inventory/warehouse-phone/returns/${id}/here`, said(await dockOf(id)), 201)
    await work((await eventsOf('return.received', id))[1]!)
    expect((await labelNow()).status).toBe('USED')
    expect((await ok('sales', 'GET', `/sales/returns/${id}`)).return.customerNumber).toBe('#12')
  })

  it('two boxes were said: the first one is taken back and the return stays received; both back, nothing of it is here', async () => {
    const id = await aReturn(P1, 13)
    const rows = (await dockOf(id)).lines as Json[]
    const say = async (row: Json) => ok('ana', 'POST', `/inventory/warehouse-phone/returns/${id}/here`, { ...said(await dockOf(id)), lines: [{ lineId: row.id, quantity: row.expected }] }, 201)
    const first = await say(rows[0]!)
    const second = await say(rows[1]!)
    const since = (await statusOf(id)).receivedAt
    await ok('ana', 'POST', `/inventory/warehouse-phone/returns/${id}/here/back`, { receiptId: first.receiptId })
    expect(await statusOf(id)).toEqual({ status: 'RECEIVED', receivedAt: since })
    expect((await dockOf(id)).lines.map((line: Json) => line.receivedQuantity)).toEqual([0, 1])
    await ok('ana', 'POST', `/inventory/warehouse-phone/returns/${id}/here/back`, { receiptId: second.receiptId })
    expect(await statusOf(id)).toEqual({ status: 'AUTHORISED', receivedAt: null })
  })

  it('the last piece comes after the others were looked at: it still counts as coming, and stands on a row of its own for Quality', async () => {
    const id = await aReturn(P1, 14, {}, [{ quantity: 2 }])
    const [row] = (await dockOf(id)).lines as Json[]
    await ok('ana', 'POST', `/inventory/warehouse-phone/returns/${id}/here`, { ...said(await dockOf(id)), lines: [{ lineId: row!.id, quantity: 1 }] }, 201)
    await ok('quality', 'POST', `/sales/returns/${id}/grades`, { version: (await dockOf(id)).version, lines: [{ lineId: row!.id, grade: 'LIKE_NEW', cause: 'NO_FAULT', conditionNote: null }] })
    expect((await returnsFor('ana', '#14'))[0]).toMatchObject({ pieces: 1 })
    expect((await today()).map((item) => item.record.id)).not.toContain(id)
    const key = idem()
    const body = said(await dockOf(id))
    const late = await ok('ben', 'POST', `/inventory/warehouse-phone/returns/${id}/here`, body, 201, key)
    expect(late).toMatchObject({ pieces: 1, missing: 0 })
    // The answer was lost: the same press splits nothing twice.
    expect((await ok('ben', 'POST', `/inventory/warehouse-phone/returns/${id}/here`, body, 201, key)).receiptId).toBe(late.receiptId)
    expect((await dockOf(id)).lines.map((line: Json) => [line.quantity, line.receivedQuantity, line.grade])).toEqual([[1, 1, 'LIKE_NEW'], [1, 1, null]])
    expect((await today()).find((item) => item.record.id === id)).toMatchObject({ words: { sentence: { params: { count: 1 } } } })
    // A mistake: the first piece keeps its grade, and the late one still comes.
    await ok('ben', 'POST', `/inventory/warehouse-phone/returns/${id}/here/back`, { receiptId: late.receiptId })
    expect((await dockOf(id)).lines.map((line: Json) => [line.expected, line.grade])).toEqual([[0, 'LIKE_NEW'], [1, null]])
  })

  it('an older press sent again after the pieces were looked at: its first answer, and what is missing is still missing', async () => {
    const id = await aReturn(P1, 15, {}, [{ quantity: 3 }])
    const [row] = (await dockOf(id)).lines as Json[]
    const key = idem()
    const body = { ...said(await dockOf(id)), lines: [{ lineId: row!.id, quantity: 2 }] }
    const first = await ok('ana', 'POST', `/inventory/warehouse-phone/returns/${id}/here`, body, 201, key)
    await grade(id, row!.id)
    expect(await ok('ana', 'POST', `/inventory/warehouse-phone/returns/${id}/here`, body, 201, key)).toMatchObject({ receiptId: first.receiptId, pieces: 2, missing: 1 })
    expect((await dockOf(id)).lines.map((line: Json) => [line.quantity, line.receivedQuantity])).toEqual([[3, 2]])
    // The same words as a new press are no second arrival.
    expect((await call('ben', 'POST', `/inventory/warehouse-phone/returns/${id}/here`, body)).status).toBe(409)
    expect(await admin(`SELECT id FROM "ReturnReceipt" WHERE "returnId" = $1`, [id])).toHaveLength(1)
  })

  it('a second box taken back after all of the first was decided: the return is inspected, not waiting for a look that nobody owes', async () => {
    const id = await aReturn(P1, 16)
    const rows = (await dockOf(id)).lines as Json[]
    const say = async (line: Json) => ok('ana', 'POST', `/inventory/warehouse-phone/returns/${id}/here`, { ...said(await dockOf(id)), lines: [{ lineId: line.id, quantity: line.expected }] }, 201)
    await say(rows[0]!)
    const second = await say(rows[1]!)
    await grade(id, rows[0]!.id)
    await ok('decider', 'POST', `/sales/returns/${id}/decisions`, { version: (await dockOf(id)).version, lines: [{ lineId: rows[0]!.id, disposition: 'RETURN_UNCHANGED', goodsOutcome: 'BACK_TO_CUSTOMER' }] })
    expect((await statusOf(id)).status).toBe('RECEIVED')
    await h.database.withScope({ audience: 'office', tenantId: T, actorId: newId() }, async (client) => {
      for (const userId of [owner, keeper]) await client.recordFollower.create({ data: { id: newId(), recordType: 'ReturnAuthorisation', recordId: id, userId, reason: 'CHOSE' }, select: { id: true } })
    })
    await hear((await eventsOf('return.received', id))[1]!)
    await ok('ana', 'POST', `/inventory/warehouse-phone/returns/${id}/here/back`, { receiptId: second.receiptId })
    expect((await statusOf(id)).status).toBe('INSPECTED')
    // The owner hears that the second box is not here, and not a second time as a follower; a decision that ends in the same status is news.
    const moved = (await eventsOf('return.status_changed', id)).at(-1)!
    expect(moved.payload).toMatchObject({ from: 'RECEIVED', to: 'INSPECTED' })
    await hear(moved)
    await hear((await eventsOf('return.received_back', id))[0]!)
    const heardBy = async (userId: string) => (await heard(id)).filter((entry) => entry.userId === userId).map((entry) => entry.messageKey)
    expect(await heardBy(owner)).toEqual(['notifications.returns.here', 'notifications.returns.notHere'])
    expect(await heardBy(keeper)).toEqual(['notifications.following.changed'])
    await hear({ ...moved, eventId: newId(), correlationId: newId() })
    expect(await heardBy(owner)).toHaveLength(3)
  })

  it('nobody owns the return: whoever keeps returns hears it', async () => {
    const id = await aReturn(P1, 9, { ownerId: null })
    await ok('ana', 'POST', `/inventory/warehouse-phone/returns/${id}/here`, said(await dockOf(id)), 201)
    await hear((await eventsOf('return.received', id))[0]!)
    expect((await heard(id)).map((entry) => entry.userId)).toEqual(expect.arrayContaining([owner, keeper]))
  })

  it('who owns the return and follows it hears one bell for one arrival; a colleague who only follows hears that it changed', async () => {
    const id = await aReturn(P1, 21)
    await h.database.withScope({ audience: 'office', tenantId: T, actorId: newId() }, async (client) => {
      for (const userId of [owner, keeper]) await client.recordFollower.create({ data: { id: newId(), recordType: 'ReturnAuthorisation', recordId: id, userId, reason: 'CHOSE' }, select: { id: true } })
    })
    const heardBy = async (userId: string) => (await heard(id)).filter((entry) => entry.userId === userId).map((entry) => entry.messageKey)
    const here = await ok('ana', 'POST', `/inventory/warehouse-phone/returns/${id}/here`, said(await dockOf(id)), 201)
    for (const type of ['return.status_changed', 'return.received']) await hear((await eventsOf(type, id))[0]!)
    expect(await heardBy(owner)).toEqual(['notifications.returns.here'])
    expect(await heardBy(keeper)).toEqual(['notifications.following.changed'])
    await ok('ana', 'POST', `/inventory/warehouse-phone/returns/${id}/here/back`, { receiptId: here.receiptId })
    await hear((await eventsOf('return.status_changed', id))[1]!)
    await hear((await eventsOf('return.received_back', id))[0]!)
    expect(await heardBy(owner)).toEqual(['notifications.returns.here', 'notifications.returns.notHere'])
    expect(await heardBy(keeper)).toEqual(['notifications.following.changed', 'notifications.following.changed'])
  })

  it('the wall: another plant and another customer’s worker press nothing', async () => {
    const id = await aReturn(P1, 10)
    const body = said(await dockOf(id))
    for (const who of ['elsewhere', 'oneCustomer', 'sewer']) expect([403, 404], who).toContain((await call(who, 'POST', `/inventory/warehouse-phone/returns/${id}/here`, body)).status)
    expect((await statusOf(id)).status).toBe('AUTHORISED')
  })

  it('the database itself: a received return does not go back while its receipt stands, and a row of a mistake is never changed', async () => {
    const id = await aReturn(P1, 11)
    const here = await ok('ana', 'POST', `/inventory/warehouse-phone/returns/${id}/here`, said(await dockOf(id)), 201)
    await expect(admin(`UPDATE "ReturnAuthorisation" SET status = 'AUTHORISED', "receivedAt" = NULL WHERE id = $1`, [id])).rejects.toThrow()
    await expect(admin(`INSERT INTO "ReturnReceiptBack" (id, "tenantId", "siteId", "returnId", "receiptId", "requestId") VALUES ($1, $2, $3, $4, $5, 'x')`, [newId(), T, siteA, id, here.receiptId])).rejects.toThrow(/taken back/)
    await expect(admin(`DELETE FROM "ReturnReceiptBack"`)).rejects.toThrow()
  })
})

/** Quality looks at a row. */
const grade = async (id: string, lineId: string) => ok('quality', 'POST', `/sales/returns/${id}/grades`, { version: (await dockOf(id)).version, lines: [{ lineId, grade: 'LIKE_NEW', cause: 'NO_FAULT', conditionNote: null }] })

/** Somebody graded the goods meanwhile (grading itself is proven in returns.pg.vitest.test.ts). */
async function plantGrade(returnId: string, grade: string | null) {
  await admin('BEGIN')
  await admin(`SET LOCAL session_replication_role = 'replica'`)
  await admin(`UPDATE "ReturnLine" SET grade = $2::"ReturnGrade" WHERE "returnId" = $1`, [returnId, grade])
  await admin('COMMIT')
}
