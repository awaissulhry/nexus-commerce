import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { FactoryDatabase } from '@nexus/factory-db'
import type { MigratedDatabase } from '@nexus/factory-db/testing'
import { APPROVAL_MAIL_TEMPLATES } from '@nexus/factory-domain/approvals-out/mail'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedAndon } from '../../../../../../packages/factory-db/seed/andon'
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedShipping } from '../../../../../../packages/factory-db/seed/shipping'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { textOf } from '../../../adapters/ses/fake'
import { buildApp } from '../../../core/app'
import { callerFor } from '../../../core/command' // owr-s3-asks
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { startHarness, type Harness } from '../../../platform/auth/sessions/testing/harness'
import { systemContext } from '../../../platform/outbox/system' // owr-s3-asks
import { ACCEPTANCE_HELD } from './acceptance-state'
import { NEEDS_ASK_RIGHT } from './ask-acceptance'
import { followFloorReply } from './asks-follow' // owr-s3-asks
import { CHARGE_AMOUNT_WORDS, CHARGE_NEEDS_PRICES } from './add-charge' // owr-s2-9b G3
import { basketNameOfCode } from '../../production/baskets/name'

/**
 * owr-s2-9 G1 + G2 (the walk gaps; LF2/plan/PL-walks.md § B) through the app's real routes on a throwaway PostgreSQL 17 database from the
 * migrations (the runtime login: row-level security and the guards are real), on the seeds up to shipping (SEED-SO-0002 = customer P1's,
 * made by WO-0001 with its baskets) and the andon seed (the ask codes). A floor ask, an amendment saved without the tick and the
 * customer's buyer are planted with the database's rules off. Every name is made up. Tests WRITTEN, run at the end run (the Owner's
 * rule): `node scripts/factory/run-pg-tests.mjs modules/sales/orders/owr-walk-gaps`.
 * owr-s2-fx7: the database and the services come from the office sign-in's test harness (platform/auth/sessions/testing/harness.ts),
 * as approvals-out.pg and blind-price-acts.pg build theirs: the app holds the office sign-in (G2's ask goes through approvals-out's
 * askApproval, which takes its clock and its link from it), email out on a FAKE SES account whose mailbox the test reads (`h.ses`),
 * the files runtime, and a clock the test sets. The people stay test sessions with their own grants (testAuthenticator).
 *
 *   G1    the order's floor asks; "Ask the customer" → ONE factory message in the customer's order chat (no author, no worker, no basket
 *         number, nobody who asked) and the ask WITH_CUSTOMER; twice refused; "Give the answer to the floor" → the call SOLVED with the
 *         customer's words (resolution ANSWERED); WALLS: another customer's role 404, someone with neither right 403
 *   G2    "Ask <customer> to accept" a change saved without the tick → the order waits, a REVISED_ORDER request on that amendment to the
 *         buyer; ONE mail, the request's, to the buyer only (owr-s2-fx7); the Changes tab's state follows (may → held "asked already");
 *         without partners.approvals.ask: refused BEFORE any write
 *   G3    owr-s2-9b "Add a charge": the price grain only (Sales without it 403 in words, before anything); another customer's role 404;
 *         an amount of 0 400 in words; a stale version 409; the charge → a FEE line of fee kind CHARGE (its words the description, one
 *         piece), the order's net up by its amount, the next revision with the line in its snapshot, the audit row; the order read says
 *         `feeKind` CHARGE, its amount for the price grain only
 */

vi.setConfig({ testTimeout: 120_000 })

let h: Harness // owr-s2-fx7
let db: MigratedDatabase
let database: FactoryDatabase
let app: FastifyInstance

const NS = 'owr-s2-9-walk-gaps'
const tenant = seedUuid(NS, 'tenant')
const PEOPLE = { sales: newId(), salesNoAsk: newId(), designer: newId(), onlyOther: newId(), nobody: newId(), /* owr-s2-9b G3 */ priced: newId(), /* owr-b-90 */ floorView: newId() }
const OTHER_PARTY = newId()
const grant = (permissions: readonly string[], parties: Grant['parties'] = 'all'): Grant => ({ permissions: permissions as Permission[], companies: 'all', sites: 'all', parties })
const SALES = ['orders.view', 'orders.manage', 'files.read', 'threads.read', 'threads.post', 'partners.approvals.ask', 'partners.approvals.view', 'production.calls.answer']
const DESIGNER = ['home.view', 'files.read', 'threads.read', 'threads.post', 'parties.view', 'orders.view.own', 'production.calls.answer']
const SESSIONS: Record<string, () => SessionContext> = {
  sales: () => ({ audience: 'office', tenantId: tenant, actorId: PEOPLE.sales, grants: [grant(SALES)] }),
  salesNoAsk: () => ({ audience: 'office', tenantId: tenant, actorId: PEOPLE.salesNoAsk, grants: [grant(SALES.filter((right) => right !== 'partners.approvals.ask'))] }),
  designer: () => ({ audience: 'office', tenantId: tenant, actorId: PEOPLE.designer, grants: [grant(DESIGNER)] }),
  onlyOther: () => ({ audience: 'office', tenantId: tenant, actorId: PEOPLE.onlyOther, grants: [grant(SALES, [OTHER_PARTY])] }),
  nobody: () => ({ audience: 'office', tenantId: tenant, actorId: PEOPLE.nobody, grants: [grant(['home.view'])] }),
  // owr-s2-9b G3: Sales with the price grain (the Owner's or Finance's).
  priced: () => ({ audience: 'office', tenantId: tenant, actorId: PEOPLE.priced, grants: [grant([...SALES, 'money.price'])] }),
  // owr-b-90: an office person who sees where the bundles are.
  floorView: () => ({ audience: 'office', tenantId: tenant, actorId: PEOPLE.floorView, grants: [grant(['production.bundles.view'])] }),
}

type Json = Record<string, any>
let serial = 0
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await db.admin.query(sql, values)).rows as T[]
const one = async <T = Json>(sql: string, values: unknown[] = []): Promise<T> => (await admin<T>(sql, values))[0]!
const get = (who: string, url: string) => app.inject({ method: 'GET', url, headers: { 'x-test-session': who } })
const post = (who: string, url: string, payload: unknown = {}) => app.inject({ method: 'POST', url, payload: payload as object, headers: { 'x-test-session': who, 'idempotency-key': `owr-s2-9-${++serial}` } })

async function planted(rows: readonly { readonly sql: string; readonly values: unknown[] }[]): Promise<void> {
  await db.admin.query('BEGIN')
  try {
    await db.admin.query("SET LOCAL session_replication_role = 'replica'")
    for (const row of rows) await db.admin.query(row.sql, row.values)
    await db.admin.query('COMMIT')
  } catch (error) {
    await db.admin.query('ROLLBACK')
    throw error
  }
}

const S = { so2: '', company: '', party: '', call: newId(), basketCode: '', amendment: newId(), buyerEmail: '' }

beforeAll(async () => {
  // owr-s2-fx7: the harness's database (from the migrations, the runtime login) and its office sign-in, FAKE mailbox, files and clock.
  h = await startHarness('owr_s2_9_walk_gaps')
  db = h.db
  database = h.database
  await seedCore({ db: database, namespace: NS })
  await seedShipping({ db: database, namespace: NS })
  await seedAndon({ db: database, namespace: NS })
  const so2 = await one<{ id: string; companyId: string; partyId: string }>(`SELECT id, "companyId", "partyId" FROM "SalesOrder" WHERE "tenantId" = $1 AND number = 'SEED-SO-0002'`, [tenant])
  Object.assign(S, { so2: so2.id, company: so2.companyId, party: so2.partyId })
  // owr-s2-fx7 (G2's mail): the order's company sends through the harness's FAKE SES account, as approvals-out.pg sets it up. An office
  // person's ask goes from the company's CONVERSATION identity (platform/approvals-out/mail.ts identityFor); nothing leaves the process.
  const ses = newId()
  await admin(`INSERT INTO "IntegrationAccount" (id, "tenantId", provider, code, label, mode, "rateLimitPerMinute", "rateLimitBurst") VALUES ($1, $2, 'SES', 'ses-gaps', 'Mail', 'FAKE', 6000, 1000)`, [ses, tenant])
  await admin(
    `INSERT INTO "EmailIdentity" (id, "tenantId", "companyId", kind, domain, "fromAddress", "displayName", "displayNamePolicy", "replyDomain", "accountId", "verificationStatus", "dkimStatus", "isDefault")
     SELECT $1, $2, $3, 'CONVERSATION', 'mail.owr-walk-gaps.example.com', 'orders@mail.owr-walk-gaps.example.com', 'Made-up factory', 'COMPANY', 'reply.owr-walk-gaps.example.com', $4, 'SUCCESS', 'SUCCESS', true
     WHERE NOT EXISTS (SELECT 1 FROM "EmailIdentity" WHERE "tenantId" = $2 AND "companyId" = $3 AND kind = 'CONVERSATION' AND "isDefault")`,
    [newId(), tenant, S.company, ses],
  )
  const basket = await one<{ id: string; workOrderId: string; siteId: string; code: string }>(`SELECT b.id, b."workOrderId", b."siteId", b.code FROM "Bundle" b JOIN "WorkOrder" w ON w.id = b."workOrderId" WHERE w."tenantId" = $1 AND w.number = 'SEED-WO-0001' ORDER BY b.code LIMIT 1`, [tenant])
  S.basketCode = basket.code
  const type = await one<{ id: string }>(`SELECT id FROM "HelpCallType" WHERE "tenantId" = $1 AND "siteId" = $2 AND code = 'ASK_LOGO'`, [tenant, basket.siteId])
  const station = await one<{ id: string }>(`SELECT id FROM "Station" WHERE "tenantId" = $1 AND "siteId" = $2 ORDER BY id LIMIT 1`, [tenant, basket.siteId])
  S.buyerEmail = 'bea.buyer@owr-walk-gaps.example.com'
  await planted([
    ...Object.entries(PEOPLE).map(([key, userId]) => ({ sql: `INSERT INTO "User" (id, "tenantId", email, "displayName", status, audience) VALUES ($1, $2, $3, $4, 'ACTIVE', 'OFFICE')`, values: [userId, tenant, `owr.gaps.${key}@example.com`, `Made-up ${key}`] })),
    // The designer is on SEED-SO-0002.
    { sql: `INSERT INTO "RecordFollower" (id, "tenantId", "recordType", "recordId", "userId", reason) VALUES ($1, $2, 'SalesOrder', $3, $4, 'ADDED')`, values: [newId(), tenant, S.so2, PEOPLE.designer] },
    // G1: a worker's ask on WO-0001's basket (the worker stays out of every answer).
    {
      sql: `INSERT INTO "HelpCall" (id, "tenantId", "siteId", "typeId", "stationId", "workOrderId", "bundleId", status, "sentAt", version, "createdAt", "updatedAt")
            VALUES ($1, $2, $3, $4, $5, $6, $7, 'SENT', now() - interval '1 hour', 1, now() - interval '1 hour', now() - interval '1 hour')`,
      values: [S.call, tenant, basket.siteId, type.id, station.id, basket.workOrderId, basket.id],
    },
    // G2: a change saved WITHOUT the tick (the snapshots as stored: the asking reads none of them), and the customer's buyer.
    {
      sql: `INSERT INTO "SalesOrderAmendment" (id, "tenantId", "companyId", "orderId", "partyId", revision, reason, before, after, "netAmountBefore", "netAmountAfter", "grossAmountBefore", "grossAmountAfter", "reacceptanceNeeded", "requestId", "createdAt", "createdById")
            VALUES ($1, $2, $3, $4, $5, 99, 'Made-up change', '{"header":{},"lines":[]}'::jsonb, '{"header":{},"lines":[]}'::jsonb, 0, 0, 0, 0, false, 'owr-s2-9-test', now(), $6)`,
      values: [S.amendment, tenant, S.company, S.so2, S.party, PEOPLE.sales],
    },
    { sql: `UPDATE "SalesOrder" SET "reapprovalNeededAt" = NULL WHERE id = $1`, values: [S.so2] },
    { sql: `INSERT INTO "PartyContact" (id, "tenantId", "partyId", name, email, roles, status, version, "createdAt", "updatedAt") VALUES ($1, $2, $3, 'Made-up Bea', $4, ARRAY['ORDERS']::"PartyContactRole"[], 'ACTIVE', 1, now(), now())`, values: ['00000000-0000-4000-8000-00000000b0b0', tenant, S.party, S.buyerEmail] },
  ])
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    // owr-s2-fx7: with the harness's office sign-in (G2's askApproval answered 503 `not_ready` without it), as blind-price-acts.pg does.
    { database, officeAuth: h.auth, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])]?.() ?? null) },
  )
}, 900_000)

afterAll(async () => {
  await app?.close()
  await h?.close() // the harness's app, email and files runtimes, Redis prefix, database pool and throwaway database
}, 60_000)

describe('G1 a worker\'s question passed to the customer', () => {
  it('the order\'s floor asks: the ask with its basket (office only), may ask the customer', async () => {
    const read = await get('sales', `/sales/orders/${S.so2}/floor-asks`)
    expect(read.statusCode, read.body.slice(0, 300)).toBe(200)
    const ask = (read.json().asks as Json[]).find((row) => row.callId === S.call)
    // owr-s5-38 (S2's yes; P rec.js:463): the row names the basket as the floor does (its NAME), never its card code.
    expect(ask).toMatchObject({ typeCode: 'ASK_LOGO', to: 'DESIGNER', state: 'ASKED', basketCode: basketNameOfCode(S.basketCode), customerAskedAt: null, may: { askCustomer: true, giveAnswer: false } })
    expect(ask!.basketCode).not.toMatch(/^BN-/)
    // owr-s2-9c (web B's ask 08:58): the piece picture, as the order read's line picture of the basket's line (or null: none to open).
    expect(ask).toHaveProperty('picture')
    const linePictures = ((await get('sales', `/sales/orders/${S.so2}`)).json().order.lines as Json[]).map((row) => row.picture?.fileId ?? null)
    if (ask!.picture !== null) {
      expect(ask!.picture).toMatchObject({ fileId: expect.any(String), contentType: expect.stringMatching(/^image\//) })
      expect(linePictures).toContain(ask!.picture.fileId)
    }
    // Only the file, its type and the small address: never a storage key (files.read over the file's company is linePictureFiles's rule).
    expect(JSON.stringify(ask)).not.toMatch(/storageKey|thumbnailKey|storeAccountId/)
  })

  it('WALLS: another customer\'s role 404; someone with neither right 403', async () => {
    expect((await get('onlyOther', `/sales/orders/${S.so2}/floor-asks`)).statusCode).toBe(404)
    expect((await get('nobody', `/sales/orders/${S.so2}/floor-asks`)).statusCode).toBe(403)
    expect((await post('onlyOther', `/sales/orders/${S.so2}/floor-asks/${S.call}/ask-customer`)).statusCode).toBe(404)
  })

  it('THE DESIGNER\'S WALL: the designer on the order reads the question and asks no customer — nothing goes out; the office does', async () => {
    const seen = await get('designer', `/sales/orders/${S.so2}/floor-asks`)
    expect(seen.statusCode, seen.body.slice(0, 300)).toBe(200)
    expect((seen.json().asks as Json[]).find((row) => row.callId === S.call)).toMatchObject({ state: 'ASKED', may: { askCustomer: false, giveAnswer: false } })
    const messages = () => one<{ n: number }>(`SELECT count(*)::int AS n FROM "Message" m JOIN "Thread" t ON t.id = m."threadId" WHERE t."recordId" = $1`, [S.so2])
    const before = await messages()
    const refused = await post('designer', `/sales/orders/${S.so2}/floor-asks/${S.call}/ask-customer`)
    expect(refused.statusCode, refused.body.slice(0, 300)).toBe(403)
    expect(refused.json().error.issues).toEqual([expect.objectContaining({ path: 'refusal/DESIGNER_ONLY_OFFICE_ASKS' })])
    expect(await messages()).toEqual(before)
    expect((await one<Json>(`SELECT "customerAskedAt" FROM "HelpCall" WHERE id = $1`, [S.call])).customerAskedAt).toBeNull()
  })

  it('"Ask the customer": ONE factory message — no author, no worker, no basket number, nobody who asked — and the ask WITH_CUSTOMER; once', async () => {
    const asked = await post('sales', `/sales/orders/${S.so2}/floor-asks/${S.call}/ask-customer`)
    expect(asked.statusCode, asked.body.slice(0, 300)).toBe(200)
    expect(asked.json().ask).toMatchObject({ callId: S.call, state: 'WITH_CUSTOMER', may: { askCustomer: false, giveAnswer: true } })
    const message = await one<Json>(`SELECT direction, audience, "authorKind", "authorId", "authorName", "bodyText" FROM "Message" WHERE id = $1`, [asked.json().messageId])
    expect(message).toMatchObject({ authorKind: 'SYSTEM', authorId: null, authorName: null })
    expect(message.bodyText).toMatch(/question from the factory|domanda dalla fabbrica/i)
    expect(message.bodyText).not.toContain(S.basketCode)
    expect(message.bodyText).not.toContain(basketNameOfCode(S.basketCode))
    expect(message.bodyText).not.toMatch(/Made-up|worker|operaio/i)
    const call = await one<Json>(`SELECT "customerAskedAt", "customerAskedById" FROM "HelpCall" WHERE id = $1`, [S.call])
    expect(call.customerAskedById).toBe(PEOPLE.sales)
    expect((await post('sales', `/sales/orders/${S.so2}/floor-asks/${S.call}/ask-customer`)).statusCode).toBe(409)
  })

  // owr-s3-asks (N14 item 3): the question waits for the customer as ONE request of its portal list; its reply in the order's chat ends it
  // and is read beside the question. Another customer's message, or one on another order, ends nothing.
  it('the question is a thing that waits: one open request at its message; the customer\'s reply ends it and is read beside the question', async () => {
    const tasks = () => admin<Json>(`SELECT status::text AS status, kind::text AS kind, "sourceKey", "partyId" FROM "PartnerTask" WHERE "sourceKey" LIKE $1`, [`FloorAsk:${S.call}:%`])
    const [task] = await tasks()
    expect(task).toMatchObject({ status: 'OPEN', kind: 'ANSWER_MESSAGE', partyId: S.party })
    const questionId = String(task!.sourceKey).split(':')[2]!
    const reply = async (over: Json) => {
      const id = newId()
      await planted([
        {
          sql: `INSERT INTO "Message" SELECT * FROM jsonb_populate_record(NULL::"Message", (SELECT to_jsonb(m) || $1::jsonb FROM "Message" m WHERE m.id = $2::uuid))`,
          values: [JSON.stringify({ id, direction: 'INBOUND', audience: 'PARTNER', authorKind: 'PARTY', authorId: null, authorName: 'Made-up Buyer', bodyText: 'Made-up: use the 2026 logo.', replyToMessageId: questionId, at: new Date().toISOString(), createdAt: new Date().toISOString(), ...over }), questionId],
        },
      ])
      return id
    }
    const system = callerFor(h.database, systemContext(tenant, newId()))
    expect(await followFloorReply(system, { orderId: S.so2, messageId: await reply({ partyId: newId() }) })).toBe(false)
    expect((await tasks()).map((row) => row.status)).toEqual(['OPEN'])
    const answerId = await reply({})
    // The same reply told twice in one moment (both wait at the order's lock): one ends the question, the other finds nothing left and is no error.
    await admin('BEGIN')
    let both: Promise<boolean[]> | null = null
    try {
      await admin(`SELECT id FROM "SalesOrder" WHERE id = $1 FOR UPDATE`, [S.so2])
      both = Promise.all([1, 2].map(() => followFloorReply(system, { orderId: S.so2, messageId: answerId })))
      both.catch(() => undefined)
      let waiting = 0
      for (let turn = 0; turn < 100 && waiting < 2; turn += 1) {
        await admin('SELECT pg_stat_clear_snapshot()')
        waiting = (await one<{ n: number }>(`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`)).n
        if (waiting < 2) await new Promise((resolve) => setTimeout(resolve, 100))
      }
      expect(waiting).toBe(2)
    } finally {
      await admin('COMMIT')
    }
    expect((await both!).sort()).toEqual([false, true])
    expect(await followFloorReply(system, { orderId: S.so2, messageId: answerId })).toBe(false) // a repeat changes nothing
    expect((await tasks()).map((row) => row.status)).toEqual(['DONE'])
    const ask = ((await get('sales', `/sales/orders/${S.so2}/floor-asks`)).json().asks as Json[]).find((row) => row.callId === S.call)!
    expect(ask).toMatchObject({ state: 'WITH_CUSTOMER', customerReply: { messageId: answerId, text: 'Made-up: use the 2026 logo.' } })
  })

  it('"Give the answer to the floor": the call SOLVED with the customer\'s words, resolution ANSWERED', async () => {
    expect((await post('sales', `/sales/orders/${S.so2}/floor-asks/${S.call}/customer-answer`, { answer: '   ' })).statusCode).toBe(400)
    const done = await post('sales', `/sales/orders/${S.so2}/floor-asks/${S.call}/customer-answer`, { answer: 'Use the logo of the 2026 file.' })
    expect(done.statusCode, done.body.slice(0, 300)).toBe(200)
    expect(done.json()).toEqual({ callId: S.call, done: true })
    const call = await one<Json>(`SELECT status, "resolutionCode", "resolutionNote" FROM "HelpCall" WHERE id = $1`, [S.call])
    expect(call).toMatchObject({ status: 'SOLVED', resolutionCode: 'ANSWERED', resolutionNote: 'Use the logo of the 2026 file.' })
    expect(((await get('sales', `/sales/orders/${S.so2}/floor-asks`)).json().asks as Json[]).some((row) => row.callId === S.call)).toBe(false)
  })
})

describe('owr-s5-15 (W-19, S2\'s yes): an ask names who answers it', () => {
  it('a need the code sends to the designer, asked of the TEAM LEADER (HelpCall.askTo), is listed for the team leader', async () => {
    const base = await one<{ siteId: string; stationId: string; workOrderId: string; bundleId: string }>(
      `SELECT "siteId", "stationId", "workOrderId", "bundleId" FROM "HelpCall" WHERE id = $1`, [S.call])
    // Two OPEN asks of this test's own (the G1 call above is answered by now): ASK_PATCH asked of the team leader, and ASK_LOGO that names nobody.
    const open = async (code: string, to: string | null): Promise<string> => {
      const id = newId()
      const type = await one<{ id: string }>(`SELECT id FROM "HelpCallType" WHERE "tenantId" = $1 AND "siteId" = $2 AND code = $3`, [tenant, base.siteId, code])
      await admin(
        // The andon guard: a call carries the line of its station.
        `INSERT INTO "HelpCall" (id, "tenantId", "siteId", "typeId", "stationId", "lineId", "workOrderId", "bundleId", status, "sentAt", "askTo", version, "createdAt", "updatedAt")
         VALUES ($1, $2, $3, $4, $5, (SELECT "lineId" FROM "Station" WHERE id = $5), $6, $7, 'SENT', now() - interval '30 minutes', $8::"HelpCallAskTo", 1, now() - interval '30 minutes', now() - interval '30 minutes')`,
        [id, tenant, base.siteId, type.id, base.stationId, base.workOrderId, base.bundleId, to])
      return id
    }
    const call = await open('ASK_PATCH', 'TEAM_LEADER')
    const byCode = await open('ASK_LOGO', null)
    try {
      const asks = (await get('sales', `/sales/orders/${S.so2}/floor-asks`)).json().asks as Json[]
      expect(asks.find((row) => row.callId === call)).toMatchObject({ typeCode: 'ASK_PATCH', to: 'TEAM_LEADER' })
      // An ask that names nobody still goes by its code (ASK_LOGO → the designer).
      expect(asks.find((row) => row.callId === byCode)).toMatchObject({ typeCode: 'ASK_LOGO', to: 'DESIGNER' })
    } finally {
      // The andon guard keeps every call ("solved or cancelled, never deleted"): the test's own rows go as the setup's rows came.
      await planted([{ sql: `DELETE FROM "HelpCall" WHERE id = ANY($1::uuid[])`, values: [[call, byCode]] }])
    }
  })
})

describe('G2 ask the customer to accept a change saved without the tick', () => {
  it('without partners.approvals.ask: refused BEFORE any write (the order does not wait)', async () => {
    const order = await one<{ version: number }>(`SELECT version FROM "SalesOrder" WHERE id = $1`, [S.so2])
    const refused = await post('salesNoAsk', `/sales/orders/${S.so2}/ask-acceptance`, { version: order.version })
    expect(refused.statusCode).toBe(403)
    expect(refused.json().error.message).toBe(NEEDS_ASK_RIGHT)
    expect((await one<Json>(`SELECT "reapprovalNeededAt" FROM "SalesOrder" WHERE id = $1`, [S.so2])).reapprovalNeededAt).toBeNull()
  })

  // gh-s1-rest (glitch hunt S1-B2): the order's wait and the request are ONE command — an ask refused on the way (here the buyer's
  // address is blocked: it bounced) writes nothing: the order does not wait, its version stays, no request, no link, no mail.
  it('an ask refused on the way (the buyer\'s address bounced) writes nothing: the order does not wait without its request', async () => {
    const block = newId()
    await admin(`INSERT INTO "Suppression" (id, "tenantId", address, reason, at) VALUES ($1, $2, $3, 'BOUNCE', now())`, [block, tenant, S.buyerEmail])
    try {
      const before = await one<{ version: number }>(`SELECT version FROM "SalesOrder" WHERE id = $1`, [S.so2])
      h.clock.set(new Date())
      const mailsBefore = h.ses.mails.length
      const refused = await post('sales', `/sales/orders/${S.so2}/ask-acceptance`, { version: before.version })
      expect(refused.statusCode, refused.body.slice(0, 400)).toBe(409)
      expect((refused.json().error.issues as Json[]).map((issue) => issue.path)).toContain('refusal/SUPPRESSED')
      expect(await one<Json>(`SELECT version, "reapprovalNeededAt" FROM "SalesOrder" WHERE id = $1`, [S.so2])).toEqual({ version: before.version, reapprovalNeededAt: null })
      expect(await admin(`SELECT id FROM "ApprovalRequest" WHERE "recordType" = 'SalesOrderAmendment' AND "recordId" = $1`, [S.amendment])).toEqual([])
      expect(await admin(`SELECT id FROM "AuditLog" WHERE action = 'orders.askAcceptance' AND "recordId" = $1`, [S.so2])).toEqual([])
      expect(h.ses.mails).toHaveLength(mailsBefore)
      // The Changes tab still offers the ask (nothing waits).
      expect((await get('sales', `/sales/orders/${S.so2}/amendments`)).json().askAcceptance).toEqual({ may: true, held: null, heldCode: null })
    } finally {
      await planted([{ sql: `DELETE FROM "Suppression" WHERE id = $1`, values: [block] }])
    }
  })

  it('the Changes tab says it applies; the ask: the order waits, a REVISED_ORDER request on that amendment to the buyer', async () => {
    const before = await get('sales', `/sales/orders/${S.so2}/amendments`)
    // owr-s2-9c (web B's ask 08:58; pin moved: + heldCode): the held words' code beside them, null with them.
    expect(before.json().askAcceptance).toEqual({ may: true, held: null, heldCode: null })
    const order = await one<{ version: number }>(`SELECT version FROM "SalesOrder" WHERE id = $1`, [S.so2])
    // owr-s2-fx7: askApproval reads the office sign-in's clock (the answer's due date, the link's end, the mail's sent time): now, as the
    // server's (the harness's clock starts on a fixed day), as blind-price-acts.pg sets it before its accepts.
    h.clock.set(new Date())
    const mailsBefore = h.ses.mails.length
    const asked = await post('sales', `/sales/orders/${S.so2}/ask-acceptance`, { version: order.version })
    expect(asked.statusCode, asked.body.slice(0, 400)).toBe(200)
    expect(asked.json()).toMatchObject({ orderId: S.so2, version: order.version + 1, amendment: { id: S.amendment, revision: 99 }, sentTo: S.buyerEmail })
    expect((await one<Json>(`SELECT "reapprovalNeededAt" FROM "SalesOrder" WHERE id = $1`, [S.so2])).reapprovalNeededAt).not.toBeNull()
    const request = await one<Json>(`SELECT kind, status, "recordType", "recordId", "partyId" FROM "ApprovalRequest" WHERE id = $1`, [asked.json().approvalRequestId])
    expect(request).toMatchObject({ kind: 'REVISED_ORDER', status: 'OPEN', recordType: 'SalesOrderAmendment', recordId: S.amendment, partyId: S.party })
    const link = await one<Json>(`SELECT id, email FROM "OneOffLink" WHERE "recordId" = $1`, [asked.json().approvalRequestId])
    expect(link.email).toBe(S.buyerEmail)
    // owr-s2-fx7: the ask sent ONE mail (the FAKE SES mailbox), the request's with its link, to the buyer only: no other address, no Cc, no
    // Bcc. Its outbound row says SENT, to the buyer alone, about the request's link.
    const mails = h.ses.mails.slice(mailsBefore)
    expect(mails).toHaveLength(1)
    expect(mails[0]).toMatchObject({ templateKey: APPROVAL_MAIL_TEMPLATES.request, to: [S.buyerEmail], cc: [], bcc: [] })
    expect(textOf(mails[0]!.raw)).toMatch(/version 99|versione 99/)
    const outbound = await one<Json>(`SELECT status::text AS status, "to", "recordType", "recordId" FROM "EmailOutbound" WHERE id = $1`, [mails[0]!.outboundId])
    expect(outbound).toEqual({ status: 'SENT', to: [S.buyerEmail], recordType: 'OneOffLink', recordId: link.id })
    // Asked once: the tab says why not now; a second ask is refused in the same words, and sends nothing.
    expect((await get('sales', `/sales/orders/${S.so2}/amendments`)).json().askAcceptance).toEqual({ may: false, held: ACCEPTANCE_HELD.waiting, heldCode: 'waiting' })
    const again = await post('sales', `/sales/orders/${S.so2}/ask-acceptance`, { version: order.version + 1 })
    expect(again.statusCode).toBe(409)
    expect(again.json().error.message).toBe(ACCEPTANCE_HELD.waiting)
    expect(h.ses.mails).toHaveLength(mailsBefore + 1)
  })

  it('WALLS: another customer\'s role does not find the order; the designer (no orders.manage) is refused', async () => {
    expect((await post('onlyOther', `/sales/orders/${S.so2}/ask-acceptance`, { version: 1 })).statusCode).toBe(404)
    expect((await post('designer', `/sales/orders/${S.so2}/ask-acceptance`, { version: 1 })).statusCode).toBe(403)
  })
})

describe('G3 (owr-s2-9b) Add a charge', () => {
  const version = async (): Promise<number> => (await one<{ version: number }>(`SELECT version FROM "SalesOrder" WHERE id = $1`, [S.so2])).version

  it('the price grain only: Sales without it 403 in words before anything; another customer\'s role 404; the designer 403', async () => {
    const before = await version()
    const refused = await post('sales', `/sales/orders/${S.so2}/charges`, { version: before, label: 'Rush fee', amount: '40.00' })
    expect(refused.statusCode).toBe(403)
    // The platform's grain filter refuses a money field a reader may not see BEFORE the command (platform/auth/roles/grain-filter.ts).
    expect(refused.json().error.message).toBe('This request sends money fields you may not see.')
    // Without the amount the request passes the filter, and the command's own rule answers in its words — still before anything is written.
    const bare = await post('sales', `/sales/orders/${S.so2}/charges`, { version: before, label: 'Rush fee' })
    expect(bare.statusCode).toBe(403)
    expect(bare.json().error.message).toBe(CHARGE_NEEDS_PRICES)
    // Another customer's role: with an amount the grain filter answers first (403, it says nothing of the order); without one the brand wall: 404.
    expect((await post('onlyOther', `/sales/orders/${S.so2}/charges`, { version: before, label: 'Rush fee', amount: '40.00' })).statusCode).toBe(403)
    expect((await post('onlyOther', `/sales/orders/${S.so2}/charges`, { version: before, label: 'Rush fee' })).statusCode).toBe(404)
    expect((await post('designer', `/sales/orders/${S.so2}/charges`, { version: before, label: 'Rush fee', amount: '40.00' })).statusCode).toBe(403)
    expect(await version()).toBe(before)
  })

  it('an amount of 0: 400 in words; a stale version: 409', async () => {
    const zero = await post('priced', `/sales/orders/${S.so2}/charges`, { version: await version(), label: 'Rush fee', amount: '0' })
    expect(zero.statusCode).toBe(400)
    expect(zero.json().error.message).toBe(CHARGE_AMOUNT_WORDS)
    expect((await post('priced', `/sales/orders/${S.so2}/charges`, { version: 1, label: 'Rush fee', amount: '40.00' })).statusCode).toBe(409)
  })

  it('the charge: a FEE line of kind CHARGE, the order\'s net up by it, the next revision with the line, the audit row; the read says CHARGE', async () => {
    const before = await one<{ version: number; netAmount: number }>(`SELECT version, "netAmount" FROM "SalesOrder" WHERE id = $1`, [S.so2])
    const revisions = (await admin<{ revision: number }>(`SELECT revision FROM "SalesOrderAmendment" WHERE "orderId" = $1`, [S.so2])).map((row) => row.revision)
    const added = await post('priced', `/sales/orders/${S.so2}/charges`, { version: before.version, label: 'Rush fee', amount: '40.00' })
    expect(added.statusCode, added.body.slice(0, 400)).toBe(200)
    const body = added.json()
    expect(body).toMatchObject({ orderId: S.so2, version: before.version + 1, charge: { label: 'Rush fee', amount: expect.any(Number) } })
    const line = await one<Json>(`SELECT kind::text AS kind, "feeKind"::text AS "feeKind", description, quantity, "netAmount", seq FROM "SalesOrderLine" WHERE id = $1`, [body.charge.lineId])
    expect(line).toMatchObject({ kind: 'FEE', feeKind: 'CHARGE', description: 'Rush fee', quantity: 1, netAmount: body.charge.amount, seq: body.charge.seq })
    expect((await one<{ netAmount: number }>(`SELECT "netAmount" FROM "SalesOrder" WHERE id = $1`, [S.so2])).netAmount).toBe(before.netAmount + body.charge.amount)
    const amendment = await one<Json>(`SELECT revision, after FROM "SalesOrderAmendment" WHERE "orderId" = $1 ORDER BY revision DESC LIMIT 1`, [S.so2])
    expect(amendment.revision).toBe(Math.max(0, ...revisions) + 1)
    expect((amendment.after.lines as Json[]).some((row) => row.id === body.charge.lineId && row.kind === 'FEE' && row.description === 'Rush fee')).toBe(true)
    expect(await admin(`SELECT 1 FROM "AuditLog" WHERE "tenantId" = $1 AND "recordId" = $2 AND action = 'orders.addCharge'`, [tenant, S.so2])).toHaveLength(1)
    // The customer is asked for its yes to the new total in the same step: ONE ask, on the newest revision (nobody asks after this window).
    expect(await admin(`SELECT a.revision FROM "ApprovalRequest" r JOIN "SalesOrderAmendment" a ON a.id = r."recordId" WHERE r.kind = 'REVISED_ORDER' AND r.status = 'OPEN' AND a."orderId" = $1`, [S.so2])).toEqual([{ revision: amendment.revision }])
    // The order read: feeKind for everyone on it; the amount only for the price grain.
    const priced = (await get('priced', `/sales/orders/${S.so2}`)).json()
    expect((priced.order.lines as Json[]).find((row) => row.id === body.charge.lineId)).toMatchObject({ kind: 'FEE', feeKind: 'CHARGE', description: 'Rush fee', netAmount: body.charge.amount })
    const plain = (await get('sales', `/sales/orders/${S.so2}`)).json()
    const seen = (plain.order.lines as Json[]).find((row) => row.id === body.charge.lineId)
    expect(seen).toMatchObject({ kind: 'FEE', feeKind: 'CHARGE' })
    expect(seen?.netAmount ?? null).toBeNull()
  })
})

describe('owr-b-90: a basket whose garment left never sits at Cutting', () => {
  it("SEED-BN-0001 (its BLK 50 left in SH-0001) stands at Packing by the office's hand move, made before SH-0001 was packed; SEED-BN-0002 (not released, not shipped) is not moved", async () => {
    const pack = seedUuid(NS, 'production:WO-0001:operation:40')
    const [left, inWork] = [seedUuid(NS, 'production:bundle:WO-0001:1'), seedUuid(NS, 'production:bundle:WO-0001:2')]
    const read = await get('floorView', `/production/baskets/${left}`)
    expect(read.statusCode, read.body).toBe(200)
    const basket = read.json() as Json
    expect(basket.place.operationId).toBe(pack)
    const moves = (basket.history as Json[]).filter((entry) => entry.what === 'MOVED_FORWARD')
    expect(moves).toEqual([expect.objectContaining({ toOperationId: pack, who: expect.objectContaining({ face: 'OFFICE' }) })])
    const shipment = await one<{ packedAt: Date }>(`SELECT "packedAt" FROM "Shipment" WHERE "tenantId" = $1 AND number = 'SEED-SH-0001'`, [tenant])
    // owr-b-89: both happened, as written — the move before the packing, and both before today.
    expect(Date.parse(moves[0]!.at)).toBeLessThan(shipment.packedAt.getTime())
    expect(shipment.packedAt.getTime()).toBeLessThan(Date.now())
    const other = await get('floorView', `/production/baskets/${inWork}`)
    expect(other.statusCode, other.body).toBe(200)
    expect((other.json() as Json).place.operationId).not.toBe(pack)
    expect(((other.json() as Json).history as Json[]).filter((entry) => entry.what === 'MOVED_FORWARD')).toEqual([])
  })
})
