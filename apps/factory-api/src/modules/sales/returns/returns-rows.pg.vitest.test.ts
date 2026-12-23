import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Permission } from '@nexus/factory-domain/core/permissions'
import { NO_GOODS_EXPECTED_WORDS } from '@nexus/factory-domain/sales/returns/rules'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedReasons } from '../../../../../../packages/factory-db/seed/reasons'
import { seed as seedReturns } from '../../../../../../packages/factory-db/seed/returns'
import { seed as seedSchedule } from '../../../../../../packages/factory-db/seed/schedule'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { callerFor } from '../../../core/command'
import { SLOW_TEST_TIMEOUT_MS } from '../../../testing/timeouts'
import { useAbuseGuard } from '../../../platform/abuse/guard'
import { usePortalOptions } from '../../../platform/auth/portal/service'
import { freshGuard, mailedCode, portalBrowser, portalWorld } from '../../../platform/auth/portal/testing/portal'
import { applySystemRoleChanges, systemRoleChanges } from '../../../platform/auth/roles/system-roles'
import { addUser, type Browser, startHarness, type Harness, type TestTenant } from '../../../platform/auth/sessions/testing/harness'
import { returnCreditNotes } from '../../invoicing/credit-note/from-return'
import { authoriseReturn } from '../portal-returns/office'
import { splitLine } from '../returns-outcomes/split'
import { decideReturn, previewDecisions } from './decide'
import { getDock, gradeReturn, receiveReturn } from './dock'
import { linkLine } from './link'
import { listReturns } from './list'
import { sayProtective } from './protective'
import { listReturnable } from './returnable'
import { addLines, cancelReturn, createReturn, getReturn, putBackLine, removeLine } from './rma'

/**
 * s4 (helper C1; N28, N29; plan-server S6, S7, S11; review #4, #5, #6, #10, #12, #17): the row lifecycle of a return on the
 * local stack — free rows in the customer's words and a wish per row, rows taken out (never deleted) and put back, a free row
 * linked to what was sold — through the real app for the portal (the real sign-in by code) and the office's own functions.
 * The factory-db seeds up to returns: P1 was invoiced two sample jackets on FT-2026-00001 (SEED-RMA-0001 takes one back:
 * one left, 250.00 each; the office's tests take it), and SH-0001 shipped one RED 52 of SEED-JKT-02 (a PPE garment, 400.00:
 * one left; the portal's tests take it) from site A1. Brand Alpha (the portal world's party) is another customer: brand B.
 * Every name, number and price is made up. Run with
 * `node scripts/factory/run-pg-tests.mjs modules/sales/returns`.
 */

let h: Harness
const NS = 's4-returns-rows-a'
const idIn = (key: string) => seedUuid(NS, key)
const T = idIn('tenant')
const companyA = idIn('company:A')
const siteA = idIn('site:A1')
const P1 = idIn('party:P1')
const RED_LINE = idIn('production:sales-order:SO-0002:20')
const SAMPLE_LINE = idIn('money:line:FT-2026-00001:1')
const tenant: TestTenant = { id: T, slug: NS, companies: [{ id: companyA, code: 'SCA' }] }

type Json = Record<string, any>
const admin = async <R = Json>(sql: string, values: unknown[] = []): Promise<R[]> => (await h.db.admin.query(sql, values)).rows as R[]
const one = async <R = Json>(sql: string, values: unknown[] = []): Promise<R> => (await admin<R>(sql, values))[0]!
const events = async (type: string, returnId: string) => (await admin<{ payload: Json }>(`SELECT payload FROM "OutboxEvent" WHERE "tenantId" = $1 AND type = $2 AND subject = $3 ORDER BY "occurredAt", id`, [T, type, returnId])).map((row) => row.payload)
const rowsOf = (returnId: string) =>
  admin<{ id: string; seq: number; kind: string; outcomeWanted: string | null; description: string; quantity: number; removedAt: Date | null; removedById: string | null; removeReason: string | null; salesOrderLineId: string | null; size: string | null; unitPrice: string | null }>(
    `SELECT id, seq, kind::text AS kind, "outcomeWanted"::text AS "outcomeWanted", description, quantity, "removedAt", "removedById", "removeReason", "salesOrderLineId", size, "unitPrice"::text AS "unitPrice" FROM "ReturnLine" WHERE "returnId" = $1 ORDER BY seq`,
    [returnId],
  )
const versionOf = async (returnId: string) => (await one<{ version: number }>('SELECT version FROM "ReturnAuthorisation" WHERE id = $1', [returnId])).version
/** A write past the database's guards (the seed's facts only: never what the test then proves). */
async function force(sql: string, values: unknown[] = []): Promise<void> {
  await admin('SET session_replication_role = replica')
  try {
    await admin(sql, values)
  } finally {
    await admin('SET session_replication_role = DEFAULT')
  }
}

const people = { buyer: 'rita.rows@seed-racing.example', other: 'olga.other@brand-alpha.example' }
const browsers = {} as Record<keyof typeof people, Browser>
const userIds = {} as Record<keyof typeof people, string>
let officeId = ''

let keyCount = 0
const key = () => `s4-rows-${process.pid}-${++keyCount}-${Date.now()}`
const send = (browser: Browser, method: 'POST' | 'PATCH', url: string, body: unknown = {}) => browser.send(method, url, body, { headers: { 'idempotency-key': key() } })

// The office: makes, changes, receives and decides returns, and reads prices (the credit of a linked row).
const OFFICE: Permission[] = ['sales.returns.view', 'sales.returns.manage', 'sales.returns.decide', 'sales.returns.receive', 'sales.returns.inspect', 'orders.view', 'files.read', 'files.upload', 'money.price' as Permission]
const officeCaller = () => callerFor(h.database, { audience: 'office', tenantId: T, actorId: officeId, requestId: newId(), grants: [{ permissions: OFFICE, companies: 'all', sites: 'all', parties: 'all' }] })

async function partnerPerson(email: string, partyId: string, roleKeys: string[]): Promise<string> {
  const id = newId()
  await h.database.withScope({ audience: 'office', tenantId: T, actorId: newId() }, async (client) => {
    await client.user.create({ data: { id, email, displayName: email.split('@')[0]!, locale: 'en', status: 'ACTIVE', audience: 'PARTNER', partyId, partnerKind: 'CUSTOMER' }, select: { id: true } })
    for (const roleKey of roleKeys) {
      const role = await client.role.findUniqueOrThrow({ where: { tenantId_key: { tenantId: T, key: roleKey } }, select: { id: true } })
      await client.roleAssignment.create({ data: { id: newId(), userId: id, roleId: role.id, allCompanies: true, partyIds: [partyId], validFrom: new Date(h.clock.now().getTime() - 60_000) }, select: { id: true } })
    }
  })
  return id
}

async function signedIn(email: string): Promise<Browser> {
  const browser = await portalBrowser(h)
  h.clock.advance(61_000)
  expect((await browser.post('/portal/signin/start', { tenant: NS, company: 'SCA', email })).status).toBe(200)
  await h.auth.settled()
  const answer = await browser.post('/portal/signin/code', { tenant: NS, company: 'SCA', email, code: mailedCode(h, email)!.code })
  expect(answer.status, JSON.stringify(answer.body)).toBe(200)
  const terms = await browser.get('/portal/terms?locale=en')
  expect((await browser.post('/portal/first-visit', { noticeId: terms.body.notice.id, noticeLocale: terms.body.notice.locale, sha256: terms.body.notice.sha256 })).status).toBe(200)
  return browser
}

async function ok(browser: Browser, url: string): Promise<Json> {
  const answer = await browser.get(url)
  expect(answer.status, `${url}: ${JSON.stringify(answer.body)}`).toBe(200)
  return answer.body as Json
}

beforeAll(async () => {
  h = await startHarness('returns_rows')
  h.clock.set(new Date())
  usePortalOptions({ answerFloorMs: 0 })
  await seedCore({ db: h.database, namespace: NS })
  await seedReturns({ db: h.database, namespace: NS })
  await seedReasons({ db: h.database, namespace: NS })
  await seedSchedule({ db: h.database, namespace: NS })
  const actorId = newId()
  await h.database.withScope({ audience: 'office', tenantId: T, actorId }, async (client) => {
    await applySystemRoleChanges(client, await systemRoleChanges(client), { now: h.clock.now(), actorId })
    const accountId = newId()
    await client.integrationAccount.create({ data: { id: accountId, provider: 'SES', code: 'ses-portal', label: 'Mail (fake)', mode: 'FAKE', rateLimitPerMinute: 6000, rateLimitBurst: 1000 } })
    const domain = `mail.${NS}.example.com`
    await client.emailIdentity.create({
      data: { id: newId(), companyId: companyA, kind: 'NOTIFICATION', domain, fromAddress: `noreply@${domain}`, displayName: 'Seed A', displayNamePolicy: 'COMPANY', replyDomain: `reply.${NS}.example.com`, accountId, verificationStatus: 'SUCCESS', dkimStatus: 'SUCCESS', isDefault: true },
    })
    if (!(await client.portalSettings.findUnique({ where: { id: P1 }, select: { id: true } }))) await client.portalSettings.create({ data: { id: P1, partyId: P1, portalOn: true }, select: { id: true } })
  })
  await admin(`UPDATE "IntegrationAccount" SET "rateLimitPerMinute" = 6000, "rateLimitBurst" = 1000 WHERE "tenantId" = $1 AND provider = 'R2'`, [T])
  // The letterhead the instructions need (c.c. art. 2250), made up: the refusal below is the rows', never the letterhead's.
  await admin(`UPDATE "Company" SET "vatNumber" = 'IT00000003038', "fiscalCode" = '00000003038', "reaOffice" = 'MI', "reaNumber" = '0000001' WHERE id = $1`, [companyA])
  const world = await portalWorld(h, tenant)
  freshGuard(h)
  userIds.buyer = await partnerPerson(people.buyer, P1, ['customer-buyer', 'partner-comment', 'partner-upload'])
  userIds.other = await partnerPerson(people.other, world.partyId, ['customer-buyer'])
  for (const name of Object.keys(people) as (keyof typeof people)[]) browsers[name] = await signedIn(people[name])
  await admin(`INSERT INTO "Role" (id, "tenantId", key, name, permissions, "requireMfa") VALUES ($1, $2, 'rows-desk-s4', 'Rows desk (test)', $3, false)`, [newId(), T, ['home.view', ...OFFICE.filter((permission) => !permission.startsWith('money.'))]])
  officeId = (await addUser(h, tenant, { email: 'rosa.rows.s4@example.com', role: 'rows-desk-s4' })).id
}, 300_000)

beforeEach(() => {
  freshGuard(h)
})

afterAll(async () => {
  useAbuseGuard(undefined)
  usePortalOptions({})
  await h?.close()
})

let requested: Json
let rowIds: string[] = []

describe('s4 portal: free rows and a wish per row (S6)', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('the new window: picked lines + free rows with a wish each make one RMA REQUESTED, lines in body order, lineIds back; already-asked counts leave taken-out rows out', async () => {
    const red = (items: Json[]) => items.find((entry: Json) => entry.salesOrderLineId === RED_LINE && entry.size === '52')
    expect(red((await ok(browsers.buyer, '/portal/returns/returnable')).items)).toMatchObject({ canReturn: 1 })
    const body = {
      lines: [
        { kind: 'FREE', description: 'The spare zip pullers that came with the jackets are missing.', quantity: 2, reasonCode: 'WRONG_ITEM', wish: 'REPAIR' },
        { salesOrderLineId: RED_LINE, size: '52', quantity: 1, reasonCode: 'WRONG_SIZE', wish: 'CREDIT' },
        { kind: 'FREE', description: 'The sleeve of the second jacket is shorter than the first.', quantity: 1, reasonCode: 'WRONG_SIZE', wish: 'REMAKE' },
      ],
      customerRef: 'RITA-ROWS-1',
    }
    // REFUSED: a free row names nothing sold, and says what it is about (400 at the row's field).
    const shapeless = await send(browsers.buyer, 'POST', '/portal/returns', { lines: [{ kind: 'FREE', description: ' ', quantity: 1, reasonCode: 'WRONG_ITEM' }, { kind: 'FREE', description: 'x', invoiceLineId: SAMPLE_LINE, quantity: 1, reasonCode: 'WRONG_ITEM' }] })
    expect(shapeless.status, JSON.stringify(shapeless.body)).toBe(400)
    expect(shapeless.body.error.issues.map((issue: Json) => issue.path)).toEqual(expect.arrayContaining(['body/lines/0/description', 'body/lines/1/invoiceLineId']))

    const sent = await send(browsers.buyer, 'POST', '/portal/returns', body)
    expect(sent.status, JSON.stringify(sent.body)).toBe(201)
    requested = sent.body.return
    rowIds = sent.body.lineIds
    expect(requested).toMatchObject({ status: 'REQUESTED', yourRef: 'RITA-ROWS-1' })
    expect(rowIds).toHaveLength(3)
    // The rows in the body's order, each with its kind and wish; a FREE row keeps its words and names nothing sold.
    const rows = await rowsOf(requested.id)
    expect(rows.map((row) => [row.id, row.seq, row.kind, row.outcomeWanted])).toEqual([
      [rowIds[0], 10, 'FREE', 'REPAIR'],
      [rowIds[1], 20, 'SOLD', 'CREDIT'],
      [rowIds[2], 30, 'FREE', 'REMAKE'],
    ])
    expect(rows[0]).toMatchObject({ description: 'The spare zip pullers that came with the jackets are missing.', quantity: 2, salesOrderLineId: null, size: null, unitPrice: null })
    expect(requested.request.lines.map((line: Json) => line.id)).toEqual(rowIds)
    // The case's wish stays as sent (none); each row's wish is its own.
    expect(await one('SELECT "outcomeWanted"::text AS wish, channel::text AS channel FROM "ReturnAuthorisation" WHERE id = $1', [requested.id])).toEqual({ wish: null, channel: 'PORTAL' })
    // review #17: the REMAKE row asks the remake as the portal's remake door does (one audit, one event), the case keeps no wish.
    expect(await events('return.remake_asked', requested.id)).toEqual([expect.objectContaining({ returnId: requested.id, lineIds: [rowIds[2]], via: 'PORTAL', partyId: P1 })])
    expect(await admin(`SELECT after FROM "AuditLog" WHERE "recordType" = 'ReturnAuthorisation' AND "recordId" = $1 AND action = 'returnsOutcomes.remakeAsked'`, [requested.id])).toHaveLength(1)
    // Each row's history says its kind and wish, by the customer.
    const added = await admin<{ after: Json }>(`SELECT after FROM "AuditLog" WHERE "recordType" = 'ReturnLine' AND "recordId" = $1 AND action = 'returns.addLine'`, [rowIds[0]])
    expect(added[0]?.after).toMatchObject({ kind: 'FREE', outcomeWanted: 'REPAIR', byPartner: true })
    expect((await events('return_request.sent', requested.id))[0]).toMatchObject({ lineIds: rowIds, pieces: 4 })

    // The sold item is asked: nothing of it may be asked again …
    expect(red((await ok(browsers.buyer, '/portal/returns/returnable')).items)?.canReturn ?? 0).toBe(0)
    // … until its row is taken out: a taken-out row counts nothing (the guard's sums and the reads leave it out).
    const out = await send(browsers.buyer, 'POST', `/portal/returns/${requested.id}/lines/${rowIds[1]}/take-out`, { version: requested.version, reason: 'Kept it after all.' })
    expect(out.status, JSON.stringify(out.body)).toBe(200)
    expect(red((await ok(browsers.buyer, '/portal/returns/returnable')).items)).toMatchObject({ canReturn: 1 })
    const back = await send(browsers.buyer, 'POST', `/portal/returns/${requested.id}/lines/${rowIds[1]}/put-back`, { version: out.body.return.version })
    expect(back.status, JSON.stringify(back.body)).toBe(200)
    expect(red((await ok(browsers.buyer, '/portal/returns/returnable')).items)?.canReturn ?? 0).toBe(0)
    requested = back.body.return
  })

  it('a free-only request gets a site (review #6): the site of the customer\'s latest shipment', async () => {
    const sent = await send(browsers.buyer, 'POST', '/portal/returns', { lines: [{ kind: 'FREE', description: 'A jacket of last winter: the lining tore at the pocket.', quantity: 1, reasonCode: 'WRONG_ITEM', wish: 'NOTICE_ONLY' }] })
    expect(sent.status, JSON.stringify(sent.body)).toBe(201)
    expect(await one('SELECT "siteId", status::text AS status FROM "ReturnAuthorisation" WHERE id = $1', [sent.body.return.id])).toEqual({ siteId: siteA, status: 'REQUESTED' })
    // Never the last live row: the request is cancelled instead.
    const last = await send(browsers.buyer, 'POST', `/portal/returns/${sent.body.return.id}/lines/${sent.body.lineIds[0]}/take-out`, { version: sent.body.return.version })
    expect(last.status, JSON.stringify(last.body)).toBe(409)
    expect(last.body.error.message).toBe('The last row of a request is never taken out: cancel the request instead.')
    expect((await rowsOf(sent.body.return.id))[0]?.removedAt).toBeNull()
  })

  it('brand B cannot add, change, take out or put back A\'s rows → 404, nothing written', async () => {
    const version = await versionOf(requested.id)
    const before = await rowsOf(requested.id)
    const tries = [
      () => send(browsers.other, 'POST', `/portal/returns/${requested.id}/lines`, { version, lines: [{ kind: 'FREE', description: 'Not mine to add.', quantity: 1, reasonCode: 'WRONG_ITEM' }] }),
      () => send(browsers.other, 'PATCH', `/portal/returns/${requested.id}/lines/${rowIds[0]}`, { version, quantity: 5 }),
      () => send(browsers.other, 'POST', `/portal/returns/${requested.id}/lines/${rowIds[0]}/take-out`, { version }),
      () => send(browsers.other, 'POST', `/portal/returns/${requested.id}/lines/${rowIds[0]}/put-back`, { version }),
    ]
    for (const attempt of tries) {
      const answer = await attempt()
      expect(answer.status, JSON.stringify(answer.body)).toBe(404)
      expect(answer.body.error.message).toBe('Return not found.')
      expect(JSON.stringify(answer.body)).not.toContain(requested.number)
    }
    expect(await versionOf(requested.id)).toBe(version)
    expect(await rowsOf(requested.id)).toEqual(before)
    // A line of another return is no line of this one, for its own customer too.
    const own = await send(browsers.buyer, 'PATCH', `/portal/returns/${requested.id}/lines/${newId()}`, { version, quantity: 1 })
    expect(own.status).toBe(404)
    expect(own.body.error.message).toBe('Return line not found.')
  })

  it('while REQUESTED the customer adds, changes, takes out and puts back rows; after AUTHORISED only photos and the amount (held words)', async () => {
    let version = await versionOf(requested.id)
    // Add: a FREE row after the last seq (the taken-out rows' seqs count too), its id back.
    const added = await send(browsers.buyer, 'POST', `/portal/returns/${requested.id}/lines`, { version, lines: [{ kind: 'FREE', description: 'The hood cord is frayed.', quantity: 1, reasonCode: 'WRONG_ITEM', wish: 'REPAIR' }] })
    expect(added.status, JSON.stringify(added.body)).toBe(201)
    const [hood] = added.body.lineIds as string[]
    expect((await rowsOf(requested.id)).find((row) => row.id === hood)).toMatchObject({ seq: 40, kind: 'FREE', outcomeWanted: 'REPAIR' })
    expect((await events('return.lines_changed', requested.id)).at(-1)).toMatchObject({ change: 'ADDED', lineIds: [hood], partyId: P1 })
    version = added.body.return.version
    // REFUSED: the same sold item again when its only piece is in a row of this return.
    const twin = await send(browsers.buyer, 'POST', `/portal/returns/${requested.id}/lines`, { version, lines: [{ salesOrderLineId: RED_LINE, size: '52', quantity: 1, reasonCode: 'WRONG_SIZE' }] })
    expect(twin.status, JSON.stringify(twin.body)).toBe(409)
    expect(twin.body.error.issues[0]).toEqual({ path: 'body/lines/0/quantity', message: 'Nothing of it can come back: 1 sold, 1 on other rows of this return.' })

    // Change: a FREE row's words and the wish; a sold item keeps its own words.
    const changed = await send(browsers.buyer, 'PATCH', `/portal/returns/${requested.id}/lines/${hood}`, { version, description: 'The hood cord is frayed at both ends.', wish: 'CREDIT', quantity: 2 })
    expect(changed.status, JSON.stringify(changed.body)).toBe(200)
    expect((await rowsOf(requested.id)).find((row) => row.id === hood)).toMatchObject({ description: 'The hood cord is frayed at both ends.', outcomeWanted: 'CREDIT', quantity: 2 })
    const audit = await one<{ actorId: string; after: Json }>(`SELECT "actorId", after FROM "AuditLog" WHERE "recordType" = 'ReturnLine' AND "recordId" = $1 AND action = 'returns.changeLine'`, [hood])
    expect(audit).toMatchObject({ actorId: userIds.buyer, after: { outcomeWanted: 'CREDIT', byPartner: true } })
    version = changed.body.return.version
    const words = await send(browsers.buyer, 'PATCH', `/portal/returns/${requested.id}/lines/${rowIds[1]}`, { version, description: 'My own words.' })
    expect(words.status, JSON.stringify(words.body)).toBe(400)
    // REFUSED: a stale version (the page read an older return).
    expect((await send(browsers.buyer, 'PATCH', `/portal/returns/${requested.id}/lines/${hood}`, { version: version - 1, quantity: 1 })).status).toBe(409)

    // Take out (never deleted: when, by whom, why) and put back.
    const out = await send(browsers.buyer, 'POST', `/portal/returns/${requested.id}/lines/${hood}/take-out`, { version, reason: 'Not worth sending.' })
    expect(out.status, JSON.stringify(out.body)).toBe(200)
    expect(out.body.return.request.lines.map((line: Json) => line.id)).not.toContain(hood)
    expect((await rowsOf(requested.id)).find((row) => row.id === hood)).toMatchObject({ removedById: userIds.buyer, removeReason: 'Not worth sending.' })
    expect((await events('return.lines_changed', requested.id)).at(-1)).toMatchObject({ change: 'REMOVED', lineIds: [hood] })
    // A taken-out row changes no more until it is put back.
    const frozen = await send(browsers.buyer, 'PATCH', `/portal/returns/${requested.id}/lines/${hood}`, { version: out.body.return.version, quantity: 1 })
    expect(frozen.status).toBe(409)
    expect(frozen.body.error.message).toBe('Line 40 is taken out: put it back first.')
    // The grid says the customer may put its own back.
    const inGrid = async (lineId: string) => ((await ok(browsers.buyer, '/portal/returns/grid?tab=ALL&removed=1')).cases as Json[]).find((entry) => entry.id === requested.id)!.rows.find((row: Json) => row.id === lineId)
    expect(await inGrid(hood!)).toMatchObject({ removed: { byYou: true, reason: 'Not worth sending.' }, may: { putBack: { allowed: true, held: null } } })
    const back = await send(browsers.buyer, 'POST', `/portal/returns/${requested.id}/lines/${hood}/put-back`, { version: out.body.return.version })
    expect(back.status, JSON.stringify(back.body)).toBe(200)
    expect((await rowsOf(requested.id)).find((row) => row.id === hood)).toMatchObject({ removedAt: null, removedById: null, removeReason: null })
    expect((await events('return.lines_changed', requested.id)).at(-1)).toMatchObject({ change: 'PUT_BACK', lineIds: [hood] })
    expect(await admin(`SELECT 1 FROM "AuditLog" WHERE "recordType" = 'ReturnLine' AND "recordId" = $1 AND action = 'returns.putBackLine'`, [hood])).toHaveLength(1)

    // What the FACTORY took out, the factory puts back: not the customer (held in words), neither as a change nor as the same item again.
    const factoryWords = 'The factory took this row out: write to us in the messages.'
    const red = (await rowsOf(requested.id)).find((row) => row.seq === 20)!
    await removeLine(officeCaller(), requested.id, red.id, { version: back.body.return.version, reason: 'Not ours.' })
    version = await versionOf(requested.id)
    for (const answer of [
      await send(browsers.buyer, 'POST', `/portal/returns/${requested.id}/lines/${red.id}/put-back`, { version }),
      await send(browsers.buyer, 'PATCH', `/portal/returns/${requested.id}/lines/${red.id}`, { version, quantity: 1 }),
    ]) {
      expect(answer.status, JSON.stringify(answer.body)).toBe(409)
      expect(answer.body.error.message).toBe(factoryWords)
    }
    // The grid holds the act with the same words, never the factory's reason.
    expect(await inGrid(red.id)).toMatchObject({ removed: { byYou: false, reason: null }, may: { putBack: { allowed: false, held: { en: factoryWords } } } })
    const again = await send(browsers.buyer, 'POST', `/portal/returns/${requested.id}/lines`, { version, lines: [{ salesOrderLineId: RED_LINE, size: '52', quantity: 1, reasonCode: 'WRONG_SIZE' }] })
    expect(again.status, JSON.stringify(again.body)).toBe(400)
    expect(again.body.error.issues[0].message).toBe(factoryWords)
    expect(await versionOf(requested.id)).toBe(version)
    await putBackLine(officeCaller(), requested.id, red.id, { version })
    version = await versionOf(requested.id)

    // The office says yes: the rows no longer change from the portal (rowHeld's words); photos still go on.
    await authoriseReturn(officeCaller(), requested.id, { version })
    version = await versionOf(requested.id)
    const held = 'We have your request: rows no longer change here. Write to us in the messages.'
    for (const answer of [
      await send(browsers.buyer, 'POST', `/portal/returns/${requested.id}/lines`, { version, lines: [{ kind: 'FREE', description: 'One more.', quantity: 1, reasonCode: 'WRONG_ITEM' }] }),
      await send(browsers.buyer, 'PATCH', `/portal/returns/${requested.id}/lines/${hood}`, { version, quantity: 1 }),
      await send(browsers.buyer, 'POST', `/portal/returns/${requested.id}/lines/${hood}/take-out`, { version }),
      await send(browsers.buyer, 'POST', `/portal/returns/${requested.id}/lines/${hood}/put-back`, { version }),
    ]) {
      expect(answer.status, JSON.stringify(answer.body)).toBe(409)
      expect(answer.body.error.message).toBe(held)
    }
    expect(await versionOf(requested.id)).toBe(version)
    const photo = await send(browsers.buyer, 'POST', `/portal/returns/${requested.id}/photos`, { lineId: hood, originalName: 'cord.jpg', contentType: 'image/jpeg', sizeBytes: 10, sha256: 'a'.repeat(64) })
    expect(photo.status, JSON.stringify(photo.body)).toBe(201)
  })
})

describe('s4 office: rows taken out and put back, free rows linked (S7)', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  let kept: Json

  it('a line is taken out (soft) with its reason and put back; never the last live line', async () => {
    const made = await createReturn(officeCaller(), {
      companyId: companyA,
      partyId: P1,
      siteId: siteA,
      lines: [
        { invoiceLineId: SAMPLE_LINE, quantity: 1, reasonCode: 'WRONG_SIZE', wish: 'REPLACE' },
        { kind: 'FREE', description: 'Two spare buttons were not in the bag.', quantity: 2, reasonCode: 'WRONG_ITEM' },
      ],
    })
    kept = made.return
    const [sample, buttons] = (await rowsOf(kept.id)).map((row) => row.id) as [string, string]
    expect((await rowsOf(kept.id)).map((row) => [row.kind, row.outcomeWanted])).toEqual([['SOLD', 'REPLACE'], ['FREE', null]])
    const left = async () => (await listReturnable(officeCaller(), { companyId: companyA, partyId: P1 })).lines.find((line) => line.invoiceLineId === SAMPLE_LINE)?.left ?? 0
    expect(await left()).toBe(0)

    // Taken out: when, by whom, why kept; the row out of the record and of the sums; the history and the event say so.
    const out = await removeLine(officeCaller(), kept.id, sample, { version: kept.version, reason: 'The customer keeps the jacket.' })
    expect(out.return.lines.map((line) => line.id)).toEqual([buttons])
    expect((await rowsOf(kept.id))[0]).toMatchObject({ id: sample, removedById: officeId, removeReason: 'The customer keeps the jacket.' })
    expect((await rowsOf(kept.id))[0]?.removedAt).not.toBeNull()
    expect(await left()).toBe(1)
    expect(await one(`SELECT reason FROM "AuditLog" WHERE "recordType" = 'ReturnLine' AND "recordId" = $1 AND action = 'returns.removeLine'`, [sample])).toEqual({ reason: 'The customer keeps the jacket.' })
    expect((await events('return.lines_changed', kept.id)).at(-1)).toMatchObject({ change: 'REMOVED', lineIds: [sample] })

    // Never the last live line; a taken-out line is not taken out twice; the same sold line again says "put it back".
    await expect(removeLine(officeCaller(), kept.id, buttons, { version: out.return.version })).rejects.toThrow('The last row of a return is never taken out: cancel the return instead.')
    await expect(removeLine(officeCaller(), kept.id, sample, { version: out.return.version })).rejects.toThrow('Line 10 is taken out already.')
    await expect(addLines(officeCaller(), kept.id, { version: out.return.version, lines: [{ invoiceLineId: SAMPLE_LINE, quantity: 1, reasonCode: 'WRONG_SIZE' }] })).rejects.toThrow('Line 10 was taken out: put it back.')
    expect((await rowsOf(kept.id)).map((row) => row.id)).toEqual([sample, buttons])

    // Put back: the sums run again, the trio cleared, the history and the event say so.
    const back = await putBackLine(officeCaller(), kept.id, sample, { version: out.return.version })
    expect(back.return.lines.map((line) => line.id)).toEqual([sample, buttons])
    expect((await rowsOf(kept.id))[0]).toMatchObject({ removedAt: null, removedById: null, removeReason: null })
    expect(await left()).toBe(0)
    expect((await events('return.lines_changed', kept.id)).at(-1)).toMatchObject({ change: 'PUT_BACK', lineIds: [sample] })
    expect(await admin(`SELECT 1 FROM "AuditLog" WHERE "recordType" = 'ReturnLine' AND "recordId" = $1 AND action = 'returns.putBackLine'`, [sample])).toHaveLength(1)
    await expect(putBackLine(officeCaller(), kept.id, sample, { version: back.return.version })).rejects.toThrow('Line 10 is not taken out.')
    kept = back.return
  })

  it('a free row gets no credit at Decide until linked; the link copies the price and runs the sums', async () => {
    const made = await createReturn(officeCaller(), { companyId: companyA, partyId: P1, siteId: siteA, lines: [{ kind: 'FREE', description: 'A sample jacket of the first invoice: the zip broke.', quantity: 1, reasonCode: 'WRONG_SIZE', wish: 'CREDIT' }] })
    const free = made.return.lines[0]!.id as string
    const received = await receiveReturn(officeCaller(), made.return.id, { version: made.return.version, parcels: 1, parcelCondition: 'INTACT', lines: [{ lineId: free, quantity: 1 }] })
    expect(received.return.status).toBe('RECEIVED')
    const graded = await gradeReturn(officeCaller(), made.return.id, { version: received.return.version, lines: [{ lineId: free, grade: 'NEW', cause: 'NO_FAULT' }] })
    // Decide: a free row is credited only once it names what was sold (said at the row's credit, nothing decided).
    await expect(decideReturn(officeCaller(), made.return.id, { version: graded.return.version, lines: [{ lineId: free, disposition: 'CREDIT_ONLY', goodsOutcome: 'SCRAP' }] })).rejects.toMatchObject({
      issues: [{ path: 'body/lines/0/creditAmount', message: 'Link this free row to a delivered line first: a free row is credited only once it names what was sold.' }],
    })
    expect(await one('SELECT disposition FROM "ReturnLine" WHERE id = $1', [free])).toEqual({ disposition: null })

    // The link runs the sums: the sample jacket is on the first return still (nothing of it may come back) …
    await expect(linkLine(officeCaller(), made.return.id, free, { version: graded.return.version, invoiceLineId: SAMPLE_LINE })).rejects.toThrow(/^Nothing of it can come back: 2 sold, 2 already on other returns\.$/)
    expect((await rowsOf(made.return.id))[0]).toMatchObject({ kind: 'FREE', salesOrderLineId: null, unitPrice: null })
    // … and once that return is cancelled, the free row becomes the sold line with its price; its words and wish kept.
    await cancelReturn(officeCaller(), kept.id, { version: kept.version, reason: 'The customer sends the jacket on the other return.' })
    const linked = await linkLine(officeCaller(), made.return.id, free, { version: graded.return.version, invoiceLineId: SAMPLE_LINE, reason: 'The customer named the invoice on the phone.' })
    expect(linked.return.lines).toHaveLength(1)
    const row = await one<{ kind: string; invoiceLineId: string; unitPrice: string; description: string; outcomeWanted: string }>(
      `SELECT kind::text AS kind, "invoiceLineId", "unitPrice"::text AS "unitPrice", description, "outcomeWanted"::text AS "outcomeWanted" FROM "ReturnLine" WHERE id = $1`,
      [free],
    )
    expect(row).toMatchObject({ kind: 'SOLD', invoiceLineId: SAMPLE_LINE, description: 'A sample jacket of the first invoice: the zip broke.', outcomeWanted: 'CREDIT' })
    expect(Number(row.unitPrice)).toBe(250)
    expect((await events('return.lines_changed', made.return.id)).at(-1)).toMatchObject({ change: 'LINKED', lineIds: [free] })
    const audit = await one<{ after: Json; reason: string }>(`SELECT after, reason FROM "AuditLog" WHERE "recordType" = 'ReturnLine' AND "recordId" = $1 AND action = 'returns.linkLine'`, [free])
    expect(audit).toMatchObject({ reason: 'The customer named the invoice on the phone.', after: { kind: 'SOLD', invoiceLineId: SAMPLE_LINE } })
    // The sample jacket is taken again: nothing more of it may come back.
    expect((await listReturnable(officeCaller(), { companyId: companyA, partyId: P1 })).lines.find((line) => line.invoiceLineId === SAMPLE_LINE)?.left ?? 0).toBe(0)
    // Linked once: never again, never back.
    await expect(linkLine(officeCaller(), made.return.id, free, { version: linked.return.version, invoiceLineId: SAMPLE_LINE })).rejects.toThrow('Line 10 names what was sold already.')
    // Now Decide credits it: at most what its piece is worth (250.00), above 0.
    const decided = await decideReturn(officeCaller(), made.return.id, { version: linked.return.version, lines: [{ lineId: free, disposition: 'CREDIT_ONLY', goodsOutcome: 'SCRAP' }] })
    expect(decided.return.status).toBe('INSPECTED')
    const credit = await one<{ creditAmount: number; disposition: string }>('SELECT "creditAmount", disposition::text AS disposition FROM "ReturnLine" WHERE id = $1', [free])
    expect(credit.disposition).toBe('CREDIT_ONLY')
    expect(Number(credit.creditAmount)).toBeGreaterThan(0)
    expect(Number(credit.creditAmount)).toBeLessThanOrEqual(25_000)
  })

  it('a FREE row splits after a partial receipt (review #5): the rest is FREE with the same wish', async () => {
    const made = await createReturn(officeCaller(), { companyId: companyA, partyId: P1, siteId: siteA, lines: [{ kind: 'FREE', description: 'Two gloves of the trial pair, both torn at the thumb.', quantity: 2, reasonCode: 'WRONG_ITEM', wish: 'REPAIR' }] })
    const line = made.return.lines[0]!.id as string
    const received = await receiveReturn(officeCaller(), made.return.id, { version: made.return.version, parcels: 1, parcelCondition: 'INTACT', lines: [{ lineId: line, quantity: 1 }] })
    const split = await splitLine(officeCaller(), made.return.id, line, { version: received.return.version })
    expect(split.line).toMatchObject({ id: line, quantity: 1 })
    const rows = await rowsOf(made.return.id)
    expect(rows.find((row) => row.id === split.newLine.id)).toMatchObject({ kind: 'FREE', outcomeWanted: 'REPAIR', quantity: 1, description: 'Two gloves of the trial pair, both torn at the thumb.', salesOrderLineId: null, unitPrice: null })
  })

  it('"We did not order it": it is ours — named by its label, into the stock, no credit, and no right to prices needed; the customer reads it', async () => {
    const made = await createReturn(officeCaller(), { companyId: companyA, partyId: P1, siteId: siteA, lines: [{ kind: 'FREE', description: 'A jacket we did not order.', quantity: 1, reasonCode: 'WRONG_ITEM' }] } as never)
    const lineId = made.return.lines[0]!.id as string
    const received = await receiveReturn(officeCaller(), made.return.id, { version: made.return.version, parcels: 1, parcelCondition: 'INTACT', lines: [{ lineId, quantity: 1 }] })
    const graded = await gradeReturn(officeCaller(), made.return.id, { version: received.return.version, lines: [{ lineId, grade: 'NEW', cause: 'NO_FAULT' }] })
    const version = graded.return.version
    const sales = (parties: 'all' | string[] = 'all') => callerFor(h.database, { audience: 'office', tenantId: T, actorId: officeId, requestId: newId(), grants: [{ permissions: OFFICE.filter((permission) => !permission.startsWith('money.')), companies: 'all', sites: 'all', parties }] } as never)
    const ours = (garment?: string) => ({ lineId, disposition: 'OURS' as const, goodsOutcome: 'RESTOCK' as const, ...(garment === undefined ? {} : { garment }) })
    const says = async (line: object, caller = sales()) => (await previewDecisions(caller, made.return.id, { lines: [line as never] })).lines[0]!

    // One of the seed's numbered garments; its colour and size has no item code yet.
    const [numbered] = await admin<{ serial: string; styleId: string; colourwayId: string; size: string; code: string }>(`SELECT g.serial, s."styleId", s."colourwayId", s.size, t.code FROM "GarmentSerial" g JOIN "WorkOrderSize" s ON s.id = g."workOrderSizeId" JOIN "Style" t ON t.id = s."styleId" WHERE g."tenantId" = $1 ORDER BY g.serial LIMIT 1`, [T])
    expect((await says(ours(numbered!.serial))).problems).toContainEqual({ path: 'body/lines/0/garment', message: expect.stringContaining('has no item code yet: make the product') })
    await admin(`INSERT INTO "Variant" SELECT (jsonb_populate_record(v, jsonb_build_object('id', $1::text, 'styleId', $2::text, 'colourwayId', $3::text, 'size', $4::text, 'sku', 'SEED-OURS-1', 'gtin', NULL))).* FROM "Variant" v WHERE v."tenantId" = $5 LIMIT 1`, [newId(), numbered!.styleId, numbered!.colourwayId, numbered!.size, T])
    const serial = { ...numbered!, sku: 'SEED-OURS-1' }
    // The stock has to know it: nothing said, and a number of nobody.
    expect((await says(ours())).problems).toEqual([{ path: 'body/lines/0/garment', message: 'Say which garment it is: its number, or the code on its label.' }])
    expect((await says(ours('NO-SUCH-NUMBER'))).problems).toEqual([{ path: 'body/lines/0/garment', message: 'No garment of ours has this number or code. Look at its label once more.' }])
    // By its number, however it is typed, or by its item code; offered for this row, not for one that names what was sold.
    for (const label of [` ${serial.serial.toLowerCase()} `, serial.sku]) expect(await says(ours(label))).toMatchObject({ problems: [], garment: { code: serial.code, size: serial.size }, followUp: null })
    expect((await says(ours(serial.serial))).options.map((option) => option.disposition)).toContain('OURS')
    // Another brand's garment is as unknown as a wrong number to who does not reach that brand.
    const other = (await admin<{ id: string }>(`SELECT id FROM "Party" WHERE "tenantId" = $1 AND id <> $2 ORDER BY id LIMIT 1`, [T, P1]))[0]!.id
    await force(`UPDATE "Style" SET "brandPartyId" = $2 WHERE id = $1`, [serial.styleId, other])
    expect((await says(ours(serial.serial), sales([P1]))).problems).toEqual([{ path: 'body/lines/0/garment', message: 'No garment of ours has this number or code. Look at its label once more.' }])
    await force(`UPDATE "Style" SET "brandPartyId" = NULL WHERE id = $1`, [serial.styleId])

    const decided = await decideReturn(sales(), made.return.id, { version, lines: [ours(serial.serial)] })
    expect(decided.return.status).toBe('INSPECTED')
    expect(await one('SELECT disposition::text AS disposition, "goodsOutcome"::text AS outcome, "creditAmount" AS credit FROM "ReturnLine" WHERE id = $1', [lineId])).toEqual({ disposition: 'OURS', outcome: 'RESTOCK', credit: 0 })
    expect(await one(`SELECT m.reason::text AS reason, m.quantity::int AS pieces, v.sku FROM "StockMove" m JOIN "Item" i ON i.id = m."itemId" JOIN "Variant" v ON v.id = i."variantId" WHERE m."returnLineId" = $1`, [lineId])).toEqual({ reason: 'CUSTOMER_RETURN', pieces: 1, sku: serial.sku })
    expect((await one<{ after: Json }>(`SELECT after FROM "AuditLog" WHERE "recordId" = $1 AND action = 'returns.decideLine'`, [lineId])).after).toMatchObject({ disposition: 'OURS', garment: { sku: serial.sku } })
    expect(JSON.stringify((await ok(browsers.buyer, `/portal/returns/${made.return.id}`)).return)).toContain('t is ours: it stays with us, you owe nothing')
    // A row that names what was sold to them is never "ours": the rule, and the database.
    const [soldLine] = await admin<{ id: string }>(`SELECT id FROM "ReturnLine" WHERE "tenantId" = $1 AND kind = 'SOLD' AND disposition IS NULL LIMIT 1`, [T])
    await expect(force(`UPDATE "ReturnLine" SET disposition = 'OURS' WHERE id = $1`, [soldLine!.id])).rejects.toThrow(/ReturnLine_ours_check/)
  })

  it('NOTICE_ONLY rows are not late and not awaited at the dock (review #10)', async () => {
    const made = await createReturn(officeCaller(), { companyId: companyA, partyId: P1, siteId: siteA, lines: [{ kind: 'FREE', description: 'Only telling you: the care label of the last delivery is printed crooked.', quantity: 1, reasonCode: 'WRONG_ITEM', wish: 'NOTICE_ONLY' }] })
    // No goods come back: no deadline for them.
    expect(made.return.goodsDueBy).toBeNull()
    // Even with a deadline gone by (set past the guards: the seed's fact, not what is proved), it is never late.
    await force(`UPDATE "ReturnAuthorisation" SET "goodsDueBy" = CURRENT_DATE - 2 WHERE id = $1`, [made.return.id])
    expect((await getReturn(officeCaller(), made.return.id)).return.late).toBe(false)
    const late = await listReturns(officeCaller(), { view: 'late' })
    expect(late.returns.map((row) => row.id)).not.toContain(made.return.id)
    const all = await listReturns(officeCaller(), { view: 'all' })
    expect(all.returns.find((row) => row.id === made.return.id)?.late).toBe(false)
    // The dock awaits nothing of it, and says so if goods come anyway; they are received all the same.
    const dock = await getDock(officeCaller(), made.return.id)
    expect(dock.return.lines[0]).toMatchObject({ expected: 0, noGoodsExpected: NO_GOODS_EXPECTED_WORDS })
    const received = await receiveReturn(officeCaller(), made.return.id, { version: dock.return.version, parcels: 1, parcelCondition: 'INTACT', lines: [{ lineId: made.return.lines[0]!.id, quantity: 1 }] })
    expect(received.return.status).toBe('RECEIVED')
    expect((await one<{ after: Json }>(`SELECT after FROM "AuditLog" WHERE "recordType" = 'ReturnLine' AND "recordId" = $1 AND action = 'returns.receiveLine'`, [made.return.lines[0]!.id])).after).toMatchObject({ receivedQuantity: 1, noGoodsExpected: true })
    // The customer is offered no packing paper for a return whose rows only tell us.
    const another = await createReturn(officeCaller(), { companyId: companyA, partyId: P1, siteId: siteA, lines: [{ kind: 'FREE', description: 'Only telling you: one sleeve tag is missing.', quantity: 1, reasonCode: 'WRONG_ITEM', wish: 'NOTICE_ONLY' }] })
    expect((await ok(browsers.buyer, `/portal/returns/${another.return.id}`)).return.progress.instructions).toBe(false)
    const paper = await browsers.buyer.get(`/portal/returns/${another.return.id}/instructions?language=en`)
    expect(paper.status, JSON.stringify(paper.body)).toBe(409)
    expect((paper.body as Json).error.message).toBe('No goods come back on this return (you only told us): no instructions to print.')
  })
})

describe('two garments of one size, each with its own fault', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  let version = 0
  let made: Json
  const red = { salesOrderLineId: RED_LINE, size: '52' }
  const canReturn = async () => (await ok(browsers.buyer, '/portal/returns/returnable')).items.find((entry: Json) => entry.salesOrderLineId === RED_LINE && entry.size === '52')?.canReturn ?? 0

  it('the customer asks for both in one request, a row each; together never more than was sold', async () => {
    // Three more of the size went out.
    await force(`UPDATE "ShipmentLine" SET quantity = quantity + 3 WHERE "salesOrderLineId" = $1 AND size = '52'`, [RED_LINE])
    await force(`UPDATE "SalesOrderLineSize" SET quantity = quantity + 3 WHERE "salesOrderLineId" = $1 AND size = '52'`, [RED_LINE]).catch(() => undefined)
    const free = await canReturn()
    expect(free).toBe(3)

    const row = (quantity: number, reasonNote: string) => ({ ...red, quantity, reasonCode: 'DEFECT', reasonNote })
    const tooMany = await send(browsers.buyer, 'POST', '/portal/returns', { lines: [row(2, 'The zip is stuck.'), row(2, 'A seam is open.')] })
    expect(tooMany.status, JSON.stringify(tooMany.body)).toBe(409)
    expect(tooMany.body.error.issues).toEqual([{ path: 'body/lines/1/quantity', message: expect.stringMatching(/^At most 1 can come back: \d+ sold, .*2 on other rows of this return\.$/) }])

    const sent = await send(browsers.buyer, 'POST', '/portal/returns', { lines: [row(1, 'The zip is stuck.'), row(1, 'A seam is open under the arm.')] })
    expect(sent.status, JSON.stringify(sent.body)).toBe(201)
    made = sent.body.return
    version = made.version
    expect((await rowsOf(made.id)).map((line) => [line.seq, line.kind, line.salesOrderLineId, line.size, line.quantity])).toEqual([[10, 'SOLD', RED_LINE, '52', 1], [20, 'SOLD', RED_LINE, '52', 1]])
    expect((await admin('SELECT "reasonNote" FROM "ReturnLine" WHERE "returnId" = $1 ORDER BY seq', [made.id])).map((line) => line.reasonNote)).toEqual(['The zip is stuck.', 'A seam is open under the arm.'])
    expect(await canReturn()).toBe(1)
  })

  it('one more is added later, by the office too; the last piece is the last', async () => {
    const third = await addLines(officeCaller(), made.id, { version, lines: [{ ...red, quantity: 1, reasonCode: 'WRONG_SIZE' }] })
    expect(third.return.lines.map((line) => line.seq)).toEqual([10, 20, 30])
    await expect(addLines(officeCaller(), made.id, { version: third.return.version, lines: [{ ...red, quantity: 1, reasonCode: 'WRONG_SIZE' }] })).rejects.toMatchObject({ issues: [{ path: 'body/lines/0/quantity', message: expect.stringMatching(/^Nothing of it can come back: \d+ sold, .*3 on other rows of this return\.$/) }] })
    // The database holds the same sum, whoever writes.
    await expect(admin('UPDATE "ReturnLine" SET quantity = 2 WHERE "returnId" = $1 AND seq = 10', [made.id])).rejects.toThrow(/takes back 2 pieces/)
    // Taken out and put back beside its twins: a way back.
    const thirdId = third.lineIds[0]!
    const out = await removeLine(officeCaller(), made.id, thirdId, { version: third.return.version })
    // The very same row again: put it back. Another fault: a row of its own.
    await expect(addLines(officeCaller(), made.id, { version: out.return.version, lines: [{ ...red, quantity: 1, reasonCode: 'WRONG_SIZE' }] })).rejects.toThrow('Line 30 was taken out: put it back.')
    const back = await putBackLine(officeCaller(), made.id, thirdId, { version: out.return.version })
    expect(back.return.lines.map((line) => line.seq)).toEqual([10, 20, 30])
  })
})

describe('which garment is it, and what may go back into stock', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  const arrived = async (line: Json, grade: Json) => {
    const made = await createReturn(officeCaller(), { companyId: companyA, partyId: P1, siteId: siteA, lines: [line as never] })
    const lineId = made.return.lines[0]!.id as string
    const received = await receiveReturn(officeCaller(), made.return.id, { version: made.return.version, parcels: 1, parcelCondition: 'INTACT', lines: [{ lineId, quantity: 1 }] })
    const graded = await gradeReturn(officeCaller(), made.return.id, { version: received.return.version, lines: [{ lineId, ...grade } as never] })
    return { id: made.return.id as string, lineId, version: graded.return.version, dock: graded.return.lines[0]! }
  }
  const lineNow = async (id: string) => (await getReturn(officeCaller(), id)).return.lines[0]!

  it('a free row counts as a protective garment until somebody says it is none; the answer can be taken back until it is decided', async () => {
    const jacket = await arrived({ kind: 'FREE', description: 'a jacket, size 52, broken seam', quantity: 1, reasonCode: 'DEFECT' }, { grade: 'LIKE_NEW' })
    // Nobody said what it is: treated as a protective garment, never offered for the stock.
    expect(await lineNow(jacket.id)).toMatchObject({ kind: 'FREE', protective: null, asksWhich: true, ppe: true, safety: true, suggestedOutcome: 'REPAIR' })
    // The dock reads the same: treat it as one.
    expect(jacket.dock).toMatchObject({ kind: 'FREE', ppe: true, ppeKnown: false, suggestedOutcome: 'REPAIR' })
    // It never goes back to the customer as it came, nor into any place of the stock.
    await expect(decideReturn(officeCaller(), jacket.id, { version: jacket.version, lines: [{ lineId: jacket.lineId, disposition: 'RETURN_UNCHANGED' }] })).rejects.toMatchObject({ issues: [{ path: 'body/lines/0/goodsOutcome', message: expect.stringMatching(/only after a safety check/) }] })
    const offered = await previewDecisions(officeCaller(), jacket.id, { lines: [{ lineId: jacket.lineId, disposition: 'REPLACE' }] })
    expect(offered.lines[0]).toMatchObject({ goodsOutcome: 'REPAIR', problems: [] })
    expect(offered.lines[0]!.options.find((option) => option.disposition === 'REPLACE')!.outcomes.filter((entry) => entry.held === null).map((entry) => entry.outcome)).toEqual(['REPAIR', 'SCRAP'])

    // "Yes": a safety return for certain; the PPE register needs it, by hand (a free row names no shipment).
    const yes = await sayProtective(officeCaller(), jacket.id, jacket.lineId, { version: jacket.version, protective: true })
    expect(yes.registerEntries).toEqual([expect.objectContaining({ seq: 10, entryId: null, words: 'Line 10 names no shipment: record line 10 in Compliance › PPE register by hand.' })])
    expect(yes.return.lines[0]).toMatchObject({ protective: true, asksWhich: false, safety: true })
    // Taken back, then "no": it may go back to the customer; the fault still keeps the stock away.
    const undone = await sayProtective(officeCaller(), jacket.id, jacket.lineId, { version: yes.return.version, protective: null })
    expect(undone.return.lines[0]).toMatchObject({ protective: null, asksWhich: true })
    // "No" takes a gate away: it says why, and the words stay in the history.
    await expect(sayProtective(officeCaller(), jacket.id, jacket.lineId, { version: undone.return.version, protective: false, reason: ' ' })).rejects.toThrow('Say why it is not a protective garment.')
    const no = await sayProtective(officeCaller(), jacket.id, jacket.lineId, { version: undone.return.version, protective: false, reason: 'A fashion jacket: no label, no protectors.' })
    expect(no.return.lines[0]).toMatchObject({ protective: false, ppe: false, safety: false, suggestedOutcome: 'REPAIR', restockAsksWhy: true })
    expect(await one(`SELECT reason FROM "AuditLog" WHERE "recordId" = $1 AND action = 'returns.sayProtective' AND reason IS NOT NULL`, [jacket.lineId])).toEqual({ reason: 'A fashion jacket: no label, no protectors.' })
    expect((await admin(`SELECT after FROM "AuditLog" WHERE "recordId" = $1 AND action = 'returns.sayProtective' ORDER BY "at", id`, [jacket.lineId])).map((row) => row.after.protective)).toEqual([true, null, false])
    const decided = await decideReturn(officeCaller(), jacket.id, { version: no.return.version, lines: [{ lineId: jacket.lineId, disposition: 'RETURN_UNCHANGED' }] })
    // Decided: the answer stands, in the database too.
    await expect(sayProtective(officeCaller(), jacket.id, jacket.lineId, { version: decided.return.version, protective: true })).rejects.toThrow('Line 10 is decided already.')
    await expect(admin('UPDATE "ReturnLine" SET protective = true WHERE id = $1', [jacket.lineId])).rejects.toThrow(/is decided/)
  })

  it('a named garment answers by its product; who may not change returns, and another return’s line, get nothing', async () => {
    const sold = await arrived({ invoiceLineId: SAMPLE_LINE, quantity: 1, reasonCode: 'WRONG_SIZE' }, { grade: 'NEW' }).catch((error: unknown) => error)
    const row = await one<{ id: string; returnId: string }>(`SELECT id, "returnId" FROM "ReturnLine" WHERE kind = 'SOLD' AND "salesOrderLineId" IS NOT NULL AND "removedAt" IS NULL AND disposition IS NULL AND "returnId" IN (SELECT id FROM "ReturnAuthorisation" WHERE status IN ('AUTHORISED', 'RECEIVED')) LIMIT 1`)
    expect(row, String(sold)).toBeTruthy()
    const version = await versionOf(row.returnId)
    await expect(sayProtective(officeCaller(), row.returnId, row.id, { version, protective: false, reason: 'x' })).rejects.toThrow(/its product says if it is a protective garment/)
    await expect(sayProtective(officeCaller(), row.returnId, newId(), { version, protective: false, reason: 'x' })).rejects.toThrow('Return line not found.')
    await expect(admin('UPDATE "ReturnLine" SET protective = false WHERE id = $1', [row.id])).rejects.toThrow(/its product says/)
    const reader = callerFor(h.database, { audience: 'office', tenantId: T, actorId: officeId, requestId: newId(), grants: [{ permissions: ['sales.returns.view'], companies: 'all', sites: 'all', parties: 'all' }] } as never)
    await expect(sayProtective(reader, row.returnId, row.id, { version, protective: true })).rejects.toMatchObject({ code: 'forbidden' })
  })

  it('a garment with an open seam: never suggested for the stock; whoever puts it there says why, and it is kept', async () => {
    const pants = await one<{ protective: string; styleId: string }>('SELECT s."ppeCategory"::text AS protective, s.id AS "styleId" FROM "SalesOrderLine" l JOIN "Style" s ON s.id = l."styleId" WHERE l.id = $1', [RED_LINE])
    await force(`UPDATE "ShipmentLine" SET quantity = quantity + 2 WHERE "salesOrderLineId" = $1 AND size = '52'`, [RED_LINE])
    await force(`UPDATE "Style" SET "ppeCategory" = 'NOT_PPE' WHERE id = $1`, [pants.styleId])
    try {
      const seam = await arrived({ salesOrderLineId: RED_LINE, size: '52', quantity: 1, reasonCode: 'WRONG_SIZE', reasonNote: 'Too small. A seam is open too.' }, { grade: 'LIKE_NEW' })
      expect(await lineNow(seam.id)).toMatchObject({ ppe: false, suggestedOutcome: 'REPAIR', restockHeld: null, restockAsksWhy: true, outcomeReason: null })
      const back = { lineId: seam.lineId, disposition: 'REPLACE', goodsOutcome: 'RESTOCK' } as const
      await expect(decideReturn(officeCaller(), seam.id, { version: seam.version, lines: [back] })).rejects.toMatchObject({ issues: expect.arrayContaining([{ path: 'body/lines/0/outcomeReason', message: 'A fault was named: say why it goes back into stock all the same.' }]) })
      const why = 'Only a loose thread: cut off, looked at twice.'
      const preview = await previewDecisions(officeCaller(), seam.id, { lines: [{ ...back, outcomeReason: why }] })
      expect(preview.lines[0]!.problems.filter((problem) => problem.path.endsWith('outcomeReason'))).toEqual([])
      if (preview.lines[0]!.problems.length === 0) {
        const decided = await decideReturn(officeCaller(), seam.id, { version: seam.version, lines: [{ ...back, outcomeReason: `  ${why} ` }] })
        expect(decided.return.lines[0]).toMatchObject({ goodsOutcome: 'RESTOCK', outcomeReason: why })
        expect((await one(`SELECT after FROM "AuditLog" WHERE "recordId" = $1 AND action = 'returns.decideLine'`, [seam.lineId])).after).toMatchObject({ goodsOutcome: 'RESTOCK', outcomeReason: why })
        expect((await one('SELECT note FROM "StockMove" WHERE "returnLineId" = $1', [seam.lineId])).note).toContain(`Why: ${why}`)
      } else expect.fail(JSON.stringify(preview.lines[0]!.problems))
    } finally {
      await force(`UPDATE "Style" SET "ppeCategory" = $2::"PpeCategory" WHERE id = $1`, [pants.styleId, pants.protective])
    }
  })

  it('second quality is asked for its place once: never the place of the good garments; the next time the last one stands', async () => {
    await force(`UPDATE "ShipmentLine" SET quantity = quantity + 2 WHERE "salesOrderLineId" = $1 AND size = '52'`, [RED_LINE])
    const good = async () => arrived({ salesOrderLineId: RED_LINE, size: '52', quantity: 1, reasonCode: 'WRONG_SIZE' }, { grade: 'GOOD', cause: 'NO_FAULT' })
    const first = await good()
    const second = { lineId: first.lineId, disposition: 'REPLACE', goodsOutcome: 'SECOND_QUALITY' } as const
    const asked = (await previewDecisions(officeCaller(), first.id, { lines: [second] })).lines[0]!
    expect(asked).toMatchObject({ place: null, problems: [{ path: 'body/lines/0/toLocationId' }] })
    // The shelves of the site outside the finished goods; never the dock or the quality shelf.
    const kinds = await admin<{ id: string; kind: string }>('SELECT id, kind::text AS kind FROM "Location" WHERE id = ANY($1::uuid[])', [asked.places.map((place) => place.id)])
    expect(kinds.length).toBeGreaterThan(0)
    for (const { kind } of kinds) expect(['WAREHOUSE', 'ZONE', 'BIN', 'BULK', 'PICK_FACE']).toContain(kind)
    const restock = (await previewDecisions(officeCaller(), first.id, { lines: [{ ...second, goodsOutcome: 'RESTOCK' }] })).lines[0]!
    expect(asked.places.map((place) => place.id)).not.toContain(restock.place?.id)
    await expect(decideReturn(officeCaller(), first.id, { version: first.version, lines: [{ ...second, toLocationId: restock.place!.id }] })).rejects.toMatchObject({ issues: [{ path: 'body/lines/0/toLocationId', message: expect.stringMatching(/holds the good garments/) }] })
    const shelf = asked.places[0]!
    const decided = await decideReturn(officeCaller(), first.id, { version: first.version, lines: [{ ...second, toLocationId: shelf.id }] })
    expect(decided.return.lines[0]).toMatchObject({ goodsOutcome: 'SECOND_QUALITY', stock: [{ locationId: shelf.id }] })
    // The next garment: the same place, not asked again.
    const next = await good()
    expect((await previewDecisions(officeCaller(), next.id, { lines: [{ ...second, lineId: next.lineId }] })).lines[0]).toMatchObject({ place: { id: shelf.id }, problems: [] })
    // No shelf left but the good garments': none is offered.
    await force(`UPDATE "Location" SET status = 'ARCHIVED' WHERE id = ANY($1::uuid[])`, [asked.places.map((place) => place.id)])
    try {
      expect((await previewDecisions(officeCaller(), next.id, { lines: [{ ...second, lineId: next.lineId }] })).lines[0]).toMatchObject({ place: null, places: [] })
    } finally {
      await force(`UPDATE "Location" SET status = 'ACTIVE' WHERE id = ANY($1::uuid[])`, [asked.places.map((place) => place.id)])
    }
  })

  it('a protective garment goes to the stock, to second quality or back to the customer only after somebody said what was found', async () => {
    const style = await one<{ styleId: string; category: string }>('SELECT s.id AS "styleId", s."ppeCategory"::text AS category FROM "SalesOrderLine" l JOIN "Style" s ON s.id = l."styleId" WHERE l.id = $1', [RED_LINE])
    await force(`UPDATE "ShipmentLine" SET quantity = quantity + 1 WHERE "salesOrderLineId" = $1 AND size = '52'`, [RED_LINE])
    await force(`UPDATE "Style" SET "ppeCategory" = 'CATEGORY_II' WHERE id = $1`, [style.styleId])
    try {
      // Words that no list knows.
      const garment = await arrived({ salesOrderLineId: RED_LINE, size: '52', quantity: 1, reasonCode: 'WRONG_SIZE', reasonNote: 'Si è aperta sotto il braccio.' }, { grade: 'GOOD' })
      const asked = [{ path: 'body/lines/0/cause', message: expect.stringMatching(/say first what was found/) }]
      for (const line of [{ lineId: garment.lineId, disposition: 'REPLACE', goodsOutcome: 'SECOND_QUALITY' }, { lineId: garment.lineId, disposition: 'RETURN_UNCHANGED' }] as const) await expect(decideReturn(officeCaller(), garment.id, { version: garment.version, lines: [line] }), JSON.stringify(line)).rejects.toMatchObject({ issues: expect.arrayContaining(asked) })
      const asNew = await gradeReturn(officeCaller(), garment.id, { version: garment.version, lines: [{ lineId: garment.lineId, grade: 'NEW' }] as never })
      await expect(decideReturn(officeCaller(), garment.id, { version: asNew.return.version, lines: [{ lineId: garment.lineId, disposition: 'REPLACE', goodsOutcome: 'RESTOCK', outcomeReason: 'Looks fine.' }] })).rejects.toMatchObject({ issues: expect.arrayContaining(asked) })
      // "No fault found" and a fault in the same words: asked which is right, taken with one more press, and the history keeps that it was asked.
      const slip = { lineId: garment.lineId, grade: 'NEW', cause: 'NO_FAULT', conditionNote: 'A seam is open.' } as const
      await expect(gradeReturn(officeCaller(), garment.id, { version: asNew.return.version, lines: [slip] as never })).rejects.toMatchObject({ issues: [{ path: 'body/lines/0/noFaultStands', message: expect.stringMatching(/which is right/) }] })
      const stands = await gradeReturn(officeCaller(), garment.id, { version: asNew.return.version, lines: [{ ...slip, noFaultStands: true }] as never })
      expect((await one(`SELECT after FROM "AuditLog" WHERE "recordId" = $1 AND action = 'returns.gradeLine' ORDER BY "at" DESC, id DESC LIMIT 1`, [garment.lineId])).after).toMatchObject({ cause: 'NO_FAULT', noFaultStands: true })
      const looked = await gradeReturn(officeCaller(), garment.id, { version: stands.return.version, lines: [{ lineId: garment.lineId, grade: 'GOOD', cause: 'WEAR' }] as never })
      const back = await decideReturn(officeCaller(), garment.id, { version: looked.return.version, lines: [{ lineId: garment.lineId, disposition: 'RETURN_UNCHANGED' }] })
      expect(back.return.lines[0]).toMatchObject({ goodsOutcome: 'BACK_TO_CUSTOMER' })
    } finally {
      await force(`UPDATE "Style" SET "ppeCategory" = $2::"PpeCategory" WHERE id = $1`, [style.styleId, style.category])
    }
  })

  it('a protective garment with a defect stays out of the stock, whatever is written', async () => {
    const style = await one<{ styleId: string; category: string }>('SELECT s.id AS "styleId", s."ppeCategory"::text AS category FROM "SalesOrderLine" l JOIN "Style" s ON s.id = l."styleId" WHERE l.id = $1', [RED_LINE])
    await force(`UPDATE "Style" SET "ppeCategory" = 'CATEGORY_II' WHERE id = $1`, [style.styleId])
    try {
      const seam = await arrived({ salesOrderLineId: RED_LINE, size: '52', quantity: 1, reasonCode: 'DEFECT', reasonNote: 'A seam is open.' }, { grade: 'NEW' })
      expect(await lineNow(seam.id)).toMatchObject({ ppe: true, safety: true, suggestedOutcome: 'QUARANTINE' })
      await expect(decideReturn(officeCaller(), seam.id, { version: seam.version, lines: [{ lineId: seam.lineId, disposition: 'REPLACE', goodsOutcome: 'RESTOCK', outcomeReason: 'It looks fine to me.' }] })).rejects.toMatchObject({ issues: expect.arrayContaining([{ path: 'body/lines/0/goodsOutcome', message: expect.stringMatching(/only after a safety check/) }]) })
    } finally {
      await force(`UPDATE "Style" SET "ppeCategory" = $2::"PpeCategory" WHERE id = $1`, [style.styleId, style.category])
    }
  })
})

describe('all rows of one invoice line are its amount to the cent', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('two pieces billed 90.05 come back in two rows: 45.03 and 45.02, on one credit note of 90.05', async () => {
    // A made-up issued invoice line of two pieces, 90.05 net.
    const line = newId()
    await force(`INSERT INTO "InvoiceLine" SELECT * FROM jsonb_populate_record(NULL::"InvoiceLine", (SELECT to_jsonb(l) || $1::jsonb FROM "InvoiceLine" l WHERE l.id = $2))`, [JSON.stringify({ id: line, seq: 90, quantity: 2, unitPrice: 45.025, discountPct: null, netAmount: 9005, description: 'Made-up gloves, a pair' }), SAMPLE_LINE])
    const row = (reasonNote: string) => ({ invoiceLineId: line, quantity: 1, reasonCode: 'WRONG_SIZE', reasonNote })
    const made = await createReturn(officeCaller(), { companyId: companyA, partyId: P1, siteId: siteA, lines: [row('Too small.'), row('Too large.')] })
    const ids = made.return.lines.map((entry) => entry.id as string)
    const received = await receiveReturn(officeCaller(), made.return.id, { version: made.return.version, parcels: 1, parcelCondition: 'INTACT', lines: ids.map((lineId) => ({ lineId, quantity: 1 })) })
    const graded = await gradeReturn(officeCaller(), made.return.id, { version: received.return.version, lines: ids.map((lineId) => ({ lineId, grade: 'NEW', cause: 'NO_FAULT' }) as never) })
    const plain = (value: unknown): unknown => JSON.parse(JSON.stringify(value))
    expect((await getReturn(officeCaller(), made.return.id)).return.lines.map((entry) => plain(entry.receivedValue))).toEqual([4503, 4502])
    const credit = (lineId: string) => ({ lineId, disposition: 'CREDIT_ONLY', goodsOutcome: 'SCRAP' }) as const
    const preview = await previewDecisions(officeCaller(), made.return.id, { lines: ids.map(credit) })
    expect(preview.lines.map((entry) => plain(entry.creditAmount))).toEqual([4503, 4502])
    // Decided one after the other, the second first: the same sum.
    const second = await decideReturn(officeCaller(), made.return.id, { version: graded.return.version, lines: [credit(ids[1]!)] })
    await decideReturn(officeCaller(), made.return.id, { version: second.return.version, lines: [credit(ids[0]!)] })
    const credited = await admin<{ creditAmount: number }>('SELECT "creditAmount" FROM "ReturnLine" WHERE "returnId" = $1 ORDER BY seq', [made.return.id])
    expect(credited.map((entry) => entry.creditAmount)).toEqual([4502, 4503])
    const finance = callerFor(h.database, { audience: 'office', tenantId: T, actorId: officeId, requestId: newId(), grants: [{ permissions: [...OFFICE, 'invoices.view'], companies: 'all', sites: 'all', parties: 'all' }] } as never)
    const { toCredit } = await returnCreditNotes(finance, made.return.id)
    expect(toCredit.map((note) => [plain(note.netTotal), note.lines.length])).toEqual([[9005, 2]])
  })
})
