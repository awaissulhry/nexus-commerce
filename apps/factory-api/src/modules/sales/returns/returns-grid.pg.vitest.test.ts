import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { templateOf } from '@nexus/factory-domain/auth/roles/templates'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
import { AGREED_ABOVE_VALUE_WORDS } from '@nexus/factory-domain/sales/returns/rules'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedReasons } from '../../../../../../packages/factory-db/seed/reasons'
import { seed as seedSchedule } from '../../../../../../packages/factory-db/seed/schedule'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { seedReturnsGrid, type ReturnsGridFixture } from '../../../../../../packages/factory-db/src/testing/returns-grid'
import { buildApp } from '../../../core/app'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { startHarness, type Harness } from '../../../platform/auth/sessions/testing/harness'
import { madeUpJpeg } from '../../../testing/pictures'

/**
 * s4 (session 4 of the Owner round 2026-12-17, N28-N30; plan S11 office tests 1, 4, 5, 6, 7, 8): the office's returns grid, the
 * factory's amount of a row, Decide and the credit without goods from the agreed amount, the dock without amounts, the events and
 * a complaint opened from a row, on the local stack (the runtime login: row-level security, the floor's column grants and the
 * guards are real), the real app with test sessions. One made-up tenant from the factory-db seeds up to returns and reasons, plus
 * the wave's fixture (testing/returns-grid.ts): SEED-RMA-0001 AUTHORISED takes back one of P1's two sample jackets of
 * FT-2026-00001 (250.00 each) with P1's amount 240.00 in force; SEED-RMA-0091 REQUESTED from the portal with two FREE rows (10
 * wish REPAIR, Agreed at 40.00; 20 wish NOTICE_ONLY). Every name, price and number is made up. Run with
 * `node scripts/factory/run-pg-tests.mjs modules/sales/returns`.
 */

let h: Harness
let app: FastifyInstance
let grid: ReturnsGridFixture

const NS = 's4-returns-grid'
const idIn = (key: string) => seedUuid(NS, key)
const T = idIn('tenant')
const companyA = idIn('company:A')
const siteA = idIn('site:A1')
const P1 = idIn('party:P1')
const SAMPLE_LINE = idIn('money:line:FT-2026-00001:1')

type Json = Record<string, any>
const admin = async <R = Json>(sql: string, values: unknown[] = []): Promise<R[]> => (await h.db.admin.query(sql, values)).rows as R[]
let counter = 0
const key = (label = 'k'): string => `s4-grid-${label}-${++counter}-${newId()}`

const grant = (permissions: Permission[], parties: Grant['parties'] = 'all'): Grant => ({ permissions, companies: 'all', sites: 'all', parties })
const office = (permissions: Permission[], parties: Grant['parties'] = 'all', actorId = newId()): (() => SessionContext) => () => ({ audience: 'office', tenantId: T, actorId, grants: [grant(permissions, parties)] })
// B-CP-011 (the money wall): Sales decides returns without the price grain; the Owner holds it.
const SALES: Permission[] = ['sales.returns.view', 'sales.returns.manage', 'sales.returns.decide', 'sales.returns.receive', 'sales.returns.inspect', 'orders.view', 'files.upload', 'files.read']
const OWNER = templateOf('owner')!
const PRICE = 'money.price' as Permission
const OTHER_PARTY = newId()
const SESSIONS: Record<string, () => SessionContext> = {
  sales: office(SALES),
  owner: office([...OWNER.permissions, ...OWNER.grains.map((grain) => `money.${grain}` as Permission)]),
  /** Sees prices and reads returns, decides none. */
  viewerPrice: office(['sales.returns.view', 'files.read', PRICE]),
  /** Reads the audit without the price grain. */
  auditor: office(['audit.read', 'sales.returns.view']),
  /** A person of another customer's returns only (party-limited), with the price grain and files.read (review #8). */
  otherDesk: office(['sales.returns.view', 'files.read', PRICE], [OTHER_PARTY]),
  /** Quality: logs and reads complaints, reads returns. */
  quality: office(['sales.returns.view', 'quality.complaints.view', 'quality.complaints.log', 'files.read']),
  dock: () => ({ audience: 'floor', tenantId: T, actorId: newId(), siteId: siteA, deviceId: newId(), grants: [{ permissions: ['floor.work' as Permission, 'sales.returns.receive', 'sales.returns.inspect'], companies: [companyA], sites: [siteA], parties: 'all' }] }),
}

async function call(session: string, method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', url: string, body?: unknown, idempotencyKey = key(session)) {
  const response = await app.inject({ method, url, headers: { 'x-test-session': session, ...(method === 'GET' ? {} : { 'idempotency-key': idempotencyKey }) }, ...(body === undefined ? {} : { payload: body as object }) })
  return { status: response.statusCode, body: response.json() as Json }
}
async function ok(session: string, method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', url: string, body?: unknown, status = 200): Promise<Json> {
  const answer = await call(session, method, url, body)
  expect(answer.status, `${method} ${url}: ${JSON.stringify(answer.body)}`).toBe(status)
  return answer.body
}
async function status(session: string, method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', url: string, body?: unknown): Promise<number> {
  return (await call(session, method, url, body)).status
}
/** A write past the database's guards (the seed's facts only: never what the test then proves). */
async function force(sql: string, values: unknown[] = []): Promise<void> {
  await admin('SET session_replication_role = replica')
  try {
    await admin(sql, values)
  } finally {
    await admin('SET session_replication_role = DEFAULT')
  }
}
const events = (type: string, subject: string) => admin<{ payload: Json }>(`SELECT payload FROM "OutboxEvent" WHERE type = $1 AND subject = $2 ORDER BY "occurredAt", id`, [type, subject])
const readGrid = (session: string, query = 'tab=ALL') => ok(session, 'GET', `/sales/returns/grid?${query}`)
const caseIn = (answer: Json, returnId: string): Json | undefined => (answer.cases as Json[]).find((entry) => entry.id === returnId)
const rowIn = (answer: Json, returnId: string, lineId: string): Json | undefined => (caseIn(answer, returnId)?.rows as Json[] | undefined)?.find((row) => row.id === lineId)
const versionOf = async (returnId: string): Promise<number> => (await ok('sales', 'GET', `/sales/returns/${returnId}`)).return.version as number
/** Ids only: every value of an event's payload is an id, a list of ids, a number or a code — never words or an amount's note. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const idsOnly = (payload: Json) =>
  Object.values(payload).every((value) => value === null || typeof value === 'number' || typeof value === 'boolean' || (typeof value === 'string' && (UUID.test(value) || /^[A-Z_]+$/.test(value))) || (Array.isArray(value) && value.every((item) => typeof item === 'string' && UUID.test(item))))

beforeAll(async () => {
  h = await startHarness('sales_returns_grid')
  h.clock.set(new Date())
  await seedCore({ db: h.database, namespace: NS })
  grid = await seedReturnsGrid({ db: h.database, namespace: NS })
  await seedReasons({ db: h.database, namespace: NS })
  await seedSchedule({ db: h.database, namespace: NS })
  await admin(`UPDATE "IntegrationAccount" SET "rateLimitPerMinute" = 6000, "rateLimitBurst" = 1000 WHERE provider = 'R2'`)
  // The customer's words on its portal request (the office's new place to read them).
  await force(`UPDATE "ReturnAuthorisation" SET "customerNote" = 'Seed: please call before you collect.' WHERE id = $1`, [grid.freeReturnId])
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database: h.database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])]?.() ?? null) },
  )
}, 300_000)

afterAll(async () => {
  await app?.close()
  await h?.close()
}, 60_000)

describe('the office’s returns grid (s4 N28-N30)', () => {
  it('one row per line with the customer wish, note and channel; money only with the price grain (owner vs sales); removed rows only on request; the asked tile', async () => {
    const owner = await readGrid('owner')
    expect(caseIn(owner, grid.freeReturnId)).toMatchObject({ number: 'SEED-RMA-0091', channel: 'PORTAL', status: 'REQUESTED', customerNote: 'Seed: please call before you collect.', party: { id: P1 }, rowsTakenOut: 0 })
    expect(caseIn(owner, grid.freeReturnId)!.rows.map((row: Json) => [row.seq, row.kind, row.wish.code])).toEqual([[10, 'FREE', 'REPAIR'], [20, 'FREE', 'NOTICE_ONLY']])
    expect(rowIn(owner, grid.freeReturnId, grid.freeLineIds.noticeOnly)!.state).toEqual({ en: 'Nothing to send back', it: 'Nulla da rispedire' })
    expect(rowIn(owner, grid.soldReturnId, grid.soldLineId)).toMatchObject({ kind: 'SOLD', item: { invoice: { number: expect.any(String) } }, money: { brandAmount: 24_000, factoryAmount: null, amountMatch: 'NONE', currency: grid.soldCurrency } })
    expect(rowIn(owner, grid.freeReturnId, grid.freeLineIds.repair)!.money).toMatchObject({ amountMatch: 'AGREED', agreedAmount: 4_000 })
    expect(owner.seesPrices).toBe(true)
    expect(owner).toHaveProperty('notEqualCount')

    // Sales: the same rows, no money at all (B-CP-011).
    const sales = await readGrid('sales')
    expect(sales.seesPrices).toBe(false)
    expect(sales).not.toHaveProperty('notEqualCount')
    expect(caseIn(sales, grid.soldReturnId)).not.toHaveProperty('sums')
    expect(rowIn(sales, grid.soldReturnId, grid.soldLineId)).not.toHaveProperty('money')
    expect(rowIn(sales, grid.soldReturnId, grid.soldLineId)).not.toHaveProperty('creditAmount')
    expect(JSON.stringify(sales)).not.toMatch(/"(brandAmount|factoryAmount|agreedAmount|lineValue|amountDiff)"/)
    expect((await call('sales', 'GET', '/sales/returns/grid?tab=NOT_EQUAL')).status).toBe(403)

    // A taken-out row: left out unless asked for; then with when, who and why.
    const takenBy = newId()
    await force(`UPDATE "ReturnLine" SET "removedAt" = now(), "removedById" = $2, "removeReason" = 'Seed: asked twice.' WHERE id = $1`, [grid.freeLineIds.noticeOnly, takenBy])
    try {
      const live = await readGrid('owner')
      expect(rowIn(live, grid.freeReturnId, grid.freeLineIds.noticeOnly)).toBeUndefined()
      expect(caseIn(live, grid.freeReturnId)!.rowsTakenOut).toBe(1)
      const all = await readGrid('owner', 'tab=ALL&removed=1')
      expect(rowIn(all, grid.freeReturnId, grid.freeLineIds.noticeOnly)!.removed).toMatchObject({ byId: takenBy, byOffice: false, reason: 'Seed: asked twice.' })
      expect(rowIn(all, grid.freeReturnId, grid.freeLineIds.repair)).toMatchObject({ removed: null, stays: null })
    } finally {
      await force(`UPDATE "ReturnLine" SET "removedAt" = NULL, "removedById" = NULL, "removeReason" = NULL WHERE id = $1`, [grid.freeLineIds.noticeOnly])
    }

    // The asked tile and tab: the customer's own requests waiting for the office's yes.
    const counts = await ok('sales', 'GET', '/sales/returns/counts')
    expect(counts.counts.asked).toBeGreaterThanOrEqual(1)
    const asked = await readGrid('sales', 'tab=ASKED')
    expect((asked.cases as Json[]).map((entry) => entry.id)).toContain(grid.freeReturnId)
    expect((asked.cases as Json[]).map((entry) => entry.id)).not.toContain(grid.soldReturnId)
    expect((asked.tabs as Json[]).find((entry) => entry.tab === 'ASKED')!.count).toBe(counts.counts.asked)

    // Review #8: the pictures of returns the reader does not reach are dropped without a word.
    expect(await ok('otherDesk', 'POST', '/sales/returns/pictures', { returnIds: [grid.freeReturnId, grid.soldReturnId] })).toMatchObject({ photos: [], products: [] })
    expect((await readGrid('otherDesk')).cases).toEqual([])
  })

  it('Our offer and Accept need decide + price; ReturnPriceProposal history hidden without the price grain (GET /audit, record history)', async () => {
    const row = `/sales/returns/${grid.freeReturnId}/lines/${grid.freeLineIds.repair}`
    // Decide without the price grain, the price grain without decide: refused, nothing written.
    const before = (await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "ReturnPriceProposal" WHERE "returnLineId" = $1`, [grid.freeLineIds.repair]))[0]!.n
    expect(await status('sales', 'PUT', `${row}/amount`, { amount: 5_000 })).toBe(403)
    expect(await status('viewerPrice', 'PUT', `${row}/amount`, { amount: 5_000 })).toBe(403)
    expect(await status('sales', 'POST', `${row}/amount/accept`, { brandAmount: 4_000, reason: 'Seed: fine.' })).toBe(403)
    expect((await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "ReturnPriceProposal" WHERE "returnLineId" = $1`, [grid.freeLineIds.repair]))[0]!.n).toBe(before)

    // The owner: a new offer over the customer's accept opens the row again (a warning, never a refusal).
    const offered = await ok('owner', 'PUT', `${row}/amount`, { amount: 5_000, note: 'Seed: the zip and a new puller.' })
    expect(offered).toMatchObject({ lineId: grid.freeLineIds.repair, changed: true, money: { amountMatch: 'NOT_EQUAL', factoryAmount: 5_000, brandAmount: 4_000, amountDiff: 1_000 } })
    expect((offered.warnings as Json[]).map((warning) => warning.code)).toContain('REOPENED')
    // Accept says why (3 to 500), as read.
    expect(await status('owner', 'POST', `${row}/amount/accept`, { brandAmount: 4_000, reason: 'ok' })).toBe(400)
    expect(await status('owner', 'POST', `${row}/amount/accept`, { brandAmount: 3_999, reason: 'Seed: we take theirs.' })).toBe(409)
    expect(await ok('owner', 'POST', `${row}/amount/accept`, { brandAmount: 4_000, reason: 'Seed: we take theirs.' })).toMatchObject({ money: { amountMatch: 'AGREED', agreedAmount: 4_000 } })
    expect((await ok('owner', 'POST', `${row}/amount/take-back`, { reason: 'Seed: the workshop said more.' })).money).toMatchObject({ amountMatch: 'NONE', factoryAmount: null, brandAmount: 4_000 })

    // The history: the price holder reads it through the row; without the grain none of it (the record's history, GET /audit).
    const history = await ok('owner', 'GET', `/audit/ReturnPriceProposal/${grid.freeLineIds.repair}`)
    expect((history.entries as Json[]).length).toBeGreaterThanOrEqual(3)
    expect(await ok('auditor', 'GET', `/audit/ReturnPriceProposal/${grid.freeLineIds.repair}`)).toEqual({ entries: [] })
    expect(JSON.stringify(await ok('auditor', 'GET', '/audit?recordType=ReturnPriceProposal'))).not.toContain(grid.freeLineIds.repair)
    expect(JSON.stringify(await ok('owner', 'GET', '/audit?recordType=ReturnPriceProposal'))).toContain(grid.freeLineIds.repair)
  })

  it('Decide and credit-without-goods start from the agreed amount on CREDIT_ONLY, never above the value (preview says why)', async () => {
    const returnId = grid.soldReturnId
    const lineId = grid.soldLineId
    // Both sides at 240.00 (the jacket is worth 250.00): Equal, agreed.
    expect((await ok('owner', 'PUT', `/sales/returns/${returnId}/lines/${lineId}/amount`, { amount: 24_000 })).money).toMatchObject({ amountMatch: 'EQUAL', agreedAmount: 24_000, aboveValue: false })
    // The credit without the goods starts from the agreed amount.
    const withoutGoods = await ok('owner', 'POST', `/sales/returns/${returnId}/lines/${lineId}/credit-without-return/preview`, {})
    expect(withoutGoods).toMatchObject({ creditAmount: 24_000 })
    expect(withoutGoods.value).toBeGreaterThan(24_000)

    // The goods come back; Decide starts from the agreed amount on CREDIT_ONLY.
    const received = await ok('sales', 'POST', `/sales/returns/${returnId}/receipts`, { version: await versionOf(returnId), parcels: 1, parcelCondition: 'INTACT', lines: [{ lineId, quantity: 1 }] }, 201)
    await ok('sales', 'POST', `/sales/returns/${returnId}/grades`, { version: received.return.version, lines: [{ lineId, grade: 'NEW', cause: 'NO_FAULT' }] })
    const preview = await ok('owner', 'POST', `/sales/returns/${returnId}/decisions/preview`, { lines: [{ lineId, disposition: 'CREDIT_ONLY', goodsOutcome: 'SCRAP' }] })
    const value = preview.lines[0].receivedValue as number
    expect(preview.lines[0]).toMatchObject({ creditAmount: 24_000, agreedAmount: 24_000, agreedAboveValue: false })
    expect((preview.lines[0].options as Json[]).find((option) => option.disposition === 'CREDIT_ONLY')).toMatchObject({ defaultCredit: 24_000 })

    // Agreed above the value (the customer's figure taken): Decide starts from the value, and says why.
    await force(`UPDATE "ReturnPriceProposal" SET "withdrawnAt" = now(), "withdrawnById" = $2, "withdrawReason" = 'Seed: replaced.' WHERE "returnLineId" = $1 AND side = 'BRAND' AND "withdrawnAt" IS NULL`, [lineId, newId()])
    await admin(
      `INSERT INTO "ReturnPriceProposal" (id, "tenantId", "companyId", "partyId", "returnId", "returnLineId", side, amount, currency, note, "enteredById", "createdAt") VALUES ($1, $2, $3, $4, $5, $6, 'BRAND', $7, $8, 'Seed: with the shipping.', $9, now())`,
      [newId(), T, companyA, P1, returnId, lineId, value + 500, grid.soldCurrency, newId()],
    )
    await ok('owner', 'POST', `/sales/returns/${returnId}/lines/${lineId}/amount/accept`, { brandAmount: value + 500, reason: 'Seed: we take theirs.' })
    const above = await ok('owner', 'POST', `/sales/returns/${returnId}/decisions/preview`, { lines: [{ lineId, disposition: 'CREDIT_ONLY', goodsOutcome: 'SCRAP' }] })
    expect(above.lines[0]).toMatchObject({ creditAmount: value, agreedAmount: value + 500, agreedAboveValue: true })
    expect(above.lines[0].agreedWords).toContainEqual(AGREED_ABOVE_VALUE_WORDS)
    // Sales previews the same decision without a figure.
    const blind = await ok('sales', 'POST', `/sales/returns/${returnId}/decisions/preview`, { lines: [{ lineId, disposition: 'CREDIT_ONLY', goodsOutcome: 'SCRAP' }] })
    expect(blind.lines[0]).not.toHaveProperty('agreedAmount')
    expect(blind.lines[0]).not.toHaveProperty('agreedWords')
  })

  it('the dock reads no proposal and no new money column', async () => {
    const dock = await ok('dock', 'GET', `/sales/returns/${grid.soldReturnId}/dock`)
    const text = JSON.stringify(dock)
    expect(text).not.toMatch(/brandAmount|factoryAmount|amountMatch|agreedAmount|proposal/i)
    for (const id of Object.values(grid.proposalIds)) expect(text).not.toContain(id)
    // The dock's reads name no proposal at all (the floor's role has no grant on the table).
    const source = readFileSync(fileURLToPath(new URL('./dock.ts', import.meta.url)), 'utf8')
    expect(source).not.toMatch(/returnPriceProposal|ReturnPriceProposal|amounts-store/)
  })

  it('events carry ids only and partyId: return.amounts_changed, return.lines_changed PUT_BACK/LINKED; a photo order sends no event', async () => {
    // return.amounts_changed: the return and the customer, nothing else.
    const amounts = await events('return.amounts_changed', grid.freeReturnId)
    expect(amounts.length).toBeGreaterThan(0)
    for (const { payload } of amounts) expect(payload).toEqual({ returnId: grid.freeReturnId, partyId: P1 })

    // A row's photo order: one audit row, no event (review #25).
    const photoIds: string[] = []
    for (const name of ['bench-1', 'bench-2']) {
      const body = madeUpJpeg(`made-up jpeg bytes ${name} ${newId()}`)
      const url = `/sales/returns/${grid.freeReturnId}/lines/${grid.freeLineIds.repair}/photos`
      const announced = await ok('sales', 'POST', url, { originalName: `${name}.jpg`, contentType: 'image/jpeg', sizeBytes: body.length, sha256: createHash('sha256').update(body).digest('hex') }, 201)
      const sent = await app.inject({ method: 'PUT', url: announced.upload.url, headers: announced.upload.headers, payload: body })
      expect(sent.statusCode, sent.body).toBe(200)
      photoIds.push((await ok('sales', 'POST', `${url}/${announced.file.id}/complete`)).file.id as string)
    }
    const ordered = await ok('sales', 'PUT', `/sales/returns/${grid.freeReturnId}/lines/${grid.freeLineIds.repair}/photos/order`, { ids: [...photoIds].reverse() })
    expect(ordered).toEqual({ photos: [...photoIds].reverse().map((id) => ({ id })), unchanged: false })
    expect(await status('dock', 'PUT', `/sales/returns/${grid.freeReturnId}/lines/${grid.freeLineIds.repair}/photos/order`, { ids: photoIds })).toBe(403)
    expect(await admin(`SELECT 1 FROM "OutboxEvent" WHERE type = 'file.reordered'`)).toEqual([])

    // return.lines_changed: a row taken out and put back (PUT_BACK), a free row linked to what was sold (LINKED).
    const rowUrl = `/sales/returns/${grid.freeReturnId}/lines/${grid.freeLineIds.noticeOnly}`
    await ok('sales', 'DELETE', `${rowUrl}?version=${await versionOf(grid.freeReturnId)}&reason=${encodeURIComponent('Seed: asked twice.')}`)
    await ok('sales', 'POST', `${rowUrl}/put-back`, { version: await versionOf(grid.freeReturnId) })
    await ok('sales', 'POST', `${rowUrl}/link`, { version: await versionOf(grid.freeReturnId), invoiceLineId: SAMPLE_LINE })
    const changes = (await events('return.lines_changed', grid.freeReturnId)).map((row) => row.payload)
    const caseNumber = (await ok('sales', 'GET', `/sales/returns/${grid.freeReturnId}`)).return.number as string
    expect(changes.map((payload) => payload.change)).toEqual(expect.arrayContaining(['PUT_BACK', 'LINKED']))
    for (const payload of changes) {
      // The catalogue's payload since B-W2a-43: ids, the case's own number (the customer's too) and the change; nothing more.
      expect(Object.keys(payload).sort()).toEqual(['change', 'lineIds', 'number', 'partyId', 'returnId'])
      const { number, ...rest } = payload
      expect(number).toBe(caseNumber)
      expect(payload).toMatchObject({ returnId: grid.freeReturnId, partyId: P1 })
      expect(idsOnly(rest), JSON.stringify(payload)).toBe(true)
    }
  })

  it('a quality complaint opened from a row names the return', async () => {
    const logged = await ok('quality', 'POST', '/quality/complaints', { companyId: companyA, partyId: P1, channel: 'RETURN', receivedAt: new Date(Math.min(Date.now(), h.clock.now().getTime()) - 3_600_000).toISOString(), description: 'Seed: the zip of the returned jacket pulls off again.', returnId: grid.freeReturnId }, 201)
    // The complaint names its return as every link of it: { id, number, status } (complaints/store.ts rowView).
    expect(logged.complaint).toMatchObject({ return: { id: grid.freeReturnId } })
    // Review #18: on the grid's case only for a reader of complaints; Sales reads none (null: not a reader).
    const quality = await readGrid('quality')
    expect(caseIn(quality, grid.freeReturnId)!.complaints).toEqual([expect.objectContaining({ id: logged.complaint.id, number: logged.complaint.number })])
    expect(caseIn(await readGrid('sales'), grid.freeReturnId)!.complaints).toBeNull()
  })
})
