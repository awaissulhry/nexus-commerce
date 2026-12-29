import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openFactoryDatabase, RUNTIME_LOGIN, type FactoryDatabase } from '@nexus/factory-db'
import { migratedDatabase, type MigratedDatabase } from '@nexus/factory-db/testing'
import { grainPermission } from '@nexus/factory-domain/auth/grains/grains'
import { templateOf } from '@nexus/factory-domain/auth/roles/templates'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
import { HEARS_MONEY_WAITS, READS_PRICE_WORDS } from '@nexus/factory-domain/sales/orders/money-waits'
import { buildApp } from '../../core/app'
import { callerFor } from '../../core/command'
import { testAuthenticator, type SessionContext } from '../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../env'
import { auditSearchExport } from './search/export-source'

/**
 * The rule of an order's own history holds in the log of everything (./money-words): an act of a payment is a row of who hears that an order waits for
 * money, and what was typed about a price, a payment or the credit is read by who reads prices or has the order in hand. Every door: GET /audit, a
 * record's history, the search, its export, one entry, its siblings, the record's timeline. The rows are planted; every name and word is made up.
 */
const tenant = newId()
const companyA = newId()
const companyB = newId()
const P1 = newId()
const P2 = newId()
const person = newId()
const orderP1 = newId()
const orderP2 = newId()
const quote = newId()
const askPrice = newId()
const askStock = newId()
/** Questions to customer P1: a changed order (its words can hold an amount) and a sample; the second person asked for the office's own answer to each. */
const questionMoney = newId()
const questionSample = newId()
const forMoney = newId()
const forSample = newId()
/** The same for the changed order, still waiting: for a person who reads no prices, and for one who does. */
const waitsBlind = newId()
const waitsReader = newId()
const questionBlind = newId()
const questionReader = newId()
const priceReader = newId()
const decider = newId()
const asker = newId()
/** Typed about money: in no answer for who may not read it, whichever field holds it. */
const TYPED = 'made-up words of money'
/** Typed about something else: read as before. */
const OTHER = 'made-up words of a date'
/** Typed about an order's margin: read by who reads margins. */
const MARGIN = 'made-up words of a margin'
/** Typed at a question to a customer that can hold an amount: by customer, so read apart from the others. */
const ASKED = 'made-up words of a fee'

const ROWS = {
  payment: { action: 'orders.scheduleReopened', type: 'SalesOrder', id: orderP1, before: { status: 'PAID' }, after: { status: 'OPEN', words: TYPED }, reason: TYPED },
  priceNo: { action: 'orders.priceApprovalNo', type: 'SalesOrder', id: orderP1, before: null, after: { taskId: askPrice }, reason: TYPED },
  creditPassed: { action: 'orders.confirm', type: 'SalesOrder', id: orderP1, before: null, after: { status: 'CONFIRMED', overridden: { codes: ['CREDIT_HOLD'], reason: TYPED } }, reason: TYPED },
  datePassed: { action: 'orders.move', type: 'SalesOrder', id: orderP1, before: null, after: { status: 'CONFIRMED', overridden: { codes: ['DATE_TOO_EARLY'], reason: OTHER } }, reason: OTHER },
  // Goods held for credit, asked about once more: the word to who decides.
  creditAgain: { action: 'shipping.askCredit', type: 'SalesOrder', id: orderP1, before: null, after: { answer: 'ASKED' }, reason: TYPED },
  priceAsk: { action: 'approvals.reject', type: 'ApprovalTask', id: askPrice, before: { status: 'PENDING' }, after: { status: 'REJECTED' }, reason: TYPED },
  stockAsk: { action: 'approvals.reject', type: 'ApprovalTask', id: askStock, before: { status: 'PENDING' }, after: { status: 'REJECTED' }, reason: OTHER },
  quoteAsk: { action: 'quotes.askApproval', type: 'Quote', id: quote, before: null, after: { status: 'PENDING_APPROVAL', reasons: ['PRICE_LIST'], note: TYPED }, reason: null },
  quoteNo: { action: 'quotes.reject', type: 'Quote', id: quote, before: null, after: { status: 'DRAFT' }, reason: TYPED },
  paymentP2: { action: 'orders.scheduleReopened', type: 'SalesOrder', id: orderP2, before: { status: 'PAID' }, after: { status: 'OPEN' }, reason: TYPED },
  priceNoP2: { action: 'orders.priceApprovalNo', type: 'SalesOrder', id: orderP2, before: null, after: {}, reason: TYPED },
  changeNo: { action: 'orders.changeTurnedDown', type: 'SalesOrder', id: orderP1, before: null, after: { taskId: askPrice, reason: TYPED, putBack: 'POST /made-up' }, reason: null },
  quoteBack: { action: 'quotes.reopen', type: 'Quote', id: quote, before: null, after: { status: 'DRAFT' }, reason: TYPED },
  margin: { action: 'orders.marginTarget', type: 'SalesOrder', id: orderP1, before: null, after: {}, reason: MARGIN },
  // Asked by the act that confirms the order: a payment by its record, not by the act's name.
  depositAsked: { action: 'orders.confirm', type: 'DepositRequest', id: newId(), before: null, after: { status: 'OPEN', note: TYPED }, reason: null },
  // A row of Today put away with a note: a quote's (on the quote, and on the row's own entry), and one of an order.
  quoteAway: { action: 'insights.resolveRow', type: 'Quote', id: quote, before: null, after: { key: `QUOTE_ORDER_WAITS:${quote}`, verb: 'RESOLVED', note: TYPED }, reason: TYPED },
  quoteAwayRow: { action: 'insights.resolveRow', type: 'AttentionAction', id: newId(), before: null, after: { key: `QUOTE_ORDER_WAITS:${quote}`, verb: 'RESOLVED', note: TYPED }, reason: TYPED },
  otherAway: { action: 'insights.resolveRow', type: 'AttentionAction', id: newId(), before: null, after: { key: `WORK_ORDER_HELD:${orderP1}`, verb: 'RESOLVED', note: OTHER }, reason: OTHER },
  questionDecided: { action: 'approvalsOut.decideForParty', type: 'ApprovalRequest', id: questionMoney, before: { status: 'OPEN' }, after: { status: 'APPROVED', overridden: { codes: ['OWN_WORD'], reason: ASKED } }, reason: ASKED },
  questionBack: { action: 'approvalsOut.withdraw', type: 'ApprovalRequest', id: questionMoney, before: { status: 'OPEN' }, after: { status: 'WITHDRAWN' }, reason: ASKED },
  sampleBack: { action: 'approvalsOut.withdraw', type: 'ApprovalRequest', id: questionSample, before: { status: 'OPEN' }, after: { status: 'WITHDRAWN' }, reason: OTHER },
  forMoneyNo: { action: 'approvals.reject', type: 'ApprovalTask', id: forMoney, before: { status: 'PENDING' }, after: { status: 'REJECTED' }, reason: ASKED },
  forSampleNo: { action: 'approvals.reject', type: 'ApprovalTask', id: forSample, before: { status: 'PENDING' }, after: { status: 'REJECTED' }, reason: OTHER },
  offer: { action: 'orders.changeRequestCountered', type: 'SalesOrder', id: orderP1, before: null, after: { kind: 'CHANGE', date: '2026-12-10', note: TYPED, priced: true }, reason: null },
  bankAccount: { action: 'payments.bank.addAccount', type: 'BankAccount', id: newId(), before: null, after: { note: TYPED }, reason: null },
} as const
type Name = keyof typeof ROWS
const NAMES = Object.keys(ROWS) as Name[]
const ids = Object.fromEntries(NAMES.map((name) => [name, newId()])) as Record<Name, string>
const PAYMENTS: readonly Name[] = ['payment', 'paymentP2', 'depositAsked']
const without = (list: readonly Name[], out: readonly Name[]): Name[] => list.filter((name) => !out.includes(name)).sort()

const grant = (permissions: readonly string[], companies: Grant['companies'] = 'all', parties: Grant['parties'] = 'all'): Grant => ({ permissions: permissions as Permission[], companies, sites: 'all', parties })
const by = (actorId: string, ...grants: Grant[]): SessionContext => ({ audience: 'office', tenantId: tenant, actorId, grants })
const session = (...grants: Grant[]): SessionContext => by(person, ...grants)
const as = (role: string): SessionContext => {
  const template = templateOf(role)!
  return session(grant([...template.permissions, ...template.grains.map((grain) => grainPermission(grain))]))
}
const READS = ['audit.read', 'threads.read', 'orders.view', 'approvals.view', 'quotes.view', 'partners.approvals.view', 'sales.samples.view', 'production.brand.override'] as const
const SESSIONS: Record<string, SessionContext> = {
  ...Object.fromEntries(['admin', 'buyer', 'production_manager', 'read_only', 'sales', 'finance', 'owner'].map((role) => [role, as(role)])),
  'log-only': session(grant(READS)),
  'print-right': session(grant([...READS, 'production.print.start'])),
  'order-in-hand': session(grant([...READS, 'orders.manage'])),
  // The whole log, but the order in hand for customer P1 only; and at company B only.
  'hand-p1': session(grant(READS), grant(['orders.manage'], 'all', [P1])),
  'hand-b': session(grant(READS), grant(['orders.manage'], [companyB])),
  'who-asked': by(asker, grant(READS)),
  'who-decided': by(decider, grant(READS)),
  'waits-blind': by(decider, grant([...READS, 'approvals.decide'])),
  'waits-reader': by(priceReader, grant([...READS, 'approvals.decide', 'orders.manage'])),
  // Customer P1 alone, the order in hand.
  'rep-p1': session(grant([...READS, 'orders.manage'], 'all', [P1])),
}

let db: MigratedDatabase
let database: FactoryDatabase
let app: FastifyInstance
type Entry = { id: string; action: string; after: unknown; reason?: string | null }
const get = (who: string, url: string) => app.inject({ method: 'GET', url, headers: { 'x-test-session': who } })
async function entries(who: string, url: string): Promise<{ body: string; names: Name[]; rows: Entry[] }> {
  const response = await get(who, url)
  expect(response.statusCode, `${who} ${url}: ${response.body}`).toBe(200)
  const rows = (response.json() as { entries: Entry[] }).entries
  return { body: response.body, rows, names: rows.map((row) => NAMES.find((name) => ids[name] === row.id)!).sort() }
}

beforeAll(async () => {
  db = await migratedDatabase('audit_money_words')
  database = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 4 } })
  await db.admin.query('INSERT INTO "Tenant" (id, slug, name) VALUES ($1, $2, $2)', [tenant, 'money-words'])
  await db.admin.query('INSERT INTO "Company" (id, "tenantId", code, "legalName") VALUES ($1, $2, $3, $3), ($4, $2, $5, $5)', [companyA, tenant, 'mw-a', companyB, 'mw-b'])
  await db.admin.query(`INSERT INTO "Party" (id, "tenantId", code, kind, "legalName", roles) VALUES ($1, $2, 'MW-P1', 'ORGANISATION', 'Made-up customer one', '{CUSTOMER}'), ($3, $2, 'MW-P2', 'ORGANISATION', 'Made-up customer two', '{CUSTOMER}')`, [P1, tenant, P2])
  await db.admin.query('BEGIN')
  try {
    // Planted without their customer, style and rule rows: the walls read the record's own row.
    await db.admin.query('SET LOCAL session_replication_role = replica')
    for (const [id, party, number] of [[orderP1, P1, 'MW-1'], [orderP2, P2, 'MW-2']]) {
      await db.admin.query('INSERT INTO "SalesOrder" (id, "tenantId", "companyId", "partyId", number, "orderDate", "billTo", "shipTo") VALUES ($1, $2, $3, $4, $5, current_date, \'{}\', \'{}\')', [id, tenant, companyA, party, number])
    }
    for (const [id, kind, type, record] of [[askPrice, 'SALES_ORDER', 'SalesOrder', orderP1], [askStock, 'STOCK_ADJUSTMENT', 'StockAdjustment', newId()]]) {
      await db.admin.query(
        `INSERT INTO "ApprovalTask" (id, "tenantId", kind, "recordType", "recordId", "companyId", summary, preview, fingerprint, "requestedById", "approverUserId", status, "decidedAt", "decidedById", "rejectReasonCode", "rejectReason")
         VALUES ($1, $2, $3, $4, $5, $6, 'Made-up request', '{"changes":[]}', repeat('a', 64), $7, $8, 'REJECTED', now(), $8, 'OTHER', $9)`,
        [id, tenant, kind, type, record, companyA, asker, decider, TYPED],
      )
      for (const [action, by, mins] of [['REQUESTED', asker, 9], ['REJECTED', decider, 8]]) {
        await db.admin.query(
          `INSERT INTO "ApprovalEvent" (id, "tenantId", "companyId", "taskId", "recordType", "recordId", action, "byId", at, words, "reasonCode")
           VALUES ($1, $2, $3, $4, $5, $6, $7::"ApprovalEventAction", $8, now() - make_interval(mins => $9), $10, $11)`,
          [newId(), tenant, companyA, id, type, record, action, by, mins, TYPED, action === 'REJECTED' ? 'OTHER' : null],
        )
      }
    }
    for (const [id, kind, type, words] of [[questionMoney, 'REVISED_ORDER', 'SalesOrderAmendment', ASKED], [questionSample, 'SAMPLE', 'SampleRound', OTHER]]) {
      await db.admin.query(
        `INSERT INTO "ApprovalRequest" (id, "tenantId", "companyId", "recordType", "recordId", "partyId", kind, question, "dueAt", status, answer, "typedName", "answeredAt", "decidedForPartyById", "decidedForPartyReason", "reversedAt", "reversedById", "reverseReason", version, "createdAt", "updatedAt", "createdById")
         VALUES ($1, $2, $3, $4, $5, $6, $7::"ApprovalKind", $8, now() + interval '3 days', 'APPROVED_WITH_CHANGES', $8, 'Made-up Person', now(), $9, $8, now(), $9, $8, 1, now(), now(), $10)`,
        [id, tenant, companyA, type, newId(), P1, kind, words, decider, asker],
      )
    }
    for (const [id, question, words] of [[forMoney, questionMoney, ASKED], [forSample, questionSample, OTHER]]) {
      await db.admin.query(
        `INSERT INTO "ApprovalTask" (id, "tenantId", kind, "recordType", "recordId", "companyId", summary, preview, fingerprint, "requestedById", "approverUserId", status, "decidedAt", "decidedById", "rejectReasonCode", "rejectReason")
         VALUES ($1, $2, 'BRAND_OVERRIDE', 'ApprovalRequest', $3, $4, 'Made-up request', $5, repeat('a', 64), $6, $7, 'REJECTED', now(), $7, 'OTHER', $8)`,
        [id, tenant, question, companyA, JSON.stringify({ changes: [{ field: 'act', from: null, to: 'DECIDE_FOR' }, { field: 'status', from: 'OPEN', to: 'REFUSED' }, ...['answer', 'reason', 'overrideReason'].map((field) => ({ field, from: null, to: words }))] }), asker, decider, words],
      )
    }
    for (const [task, question, approver] of [[waitsBlind, questionBlind, decider], [waitsReader, questionReader, priceReader]]) {
      await db.admin.query(
        `INSERT INTO "ApprovalRequest" (id, "tenantId", "companyId", "recordType", "recordId", "partyId", kind, question, "dueAt", status, version, "createdAt", "updatedAt", "createdById")
         VALUES ($1, $2, $3, 'SalesOrderAmendment', $4, $5, 'REVISED_ORDER', $6, now() + interval '3 days', 'OPEN', 1, now(), now(), $7)`,
        [question, tenant, companyA, newId(), P1, ASKED, person],
      )
      await db.admin.query(
        `INSERT INTO "ApprovalTask" (id, "tenantId", kind, "recordType", "recordId", "companyId", summary, preview, fingerprint, "requestedById", "approverUserId", status)
         VALUES ($1, $2, 'BRAND_OVERRIDE', 'ApprovalRequest', $3, $4, 'Made-up request', $5, repeat('a', 64), $6, $7, 'PENDING')`,
        [task, tenant, question, companyA, JSON.stringify({ changes: [{ field: 'act', from: null, to: 'DECIDE_FOR' }, { field: 'reason', from: null, to: ASKED }] }), asker, approver],
      )
    }
    await db.admin.query('COMMIT')
  } catch (error) {
    await db.admin.query('ROLLBACK')
    throw error
  }
  for (const [index, name] of NAMES.entries()) {
    const row = ROWS[name]
    await db.admin.query(
      `INSERT INTO "AuditLog" (id, "tenantId", "companyId", at, audience, "actorId", action, "recordType", "recordId", before, after, reason, "requestId")
       VALUES ($1, $2, $3, now() - make_interval(mins => $4), 'OFFICE', $5, $6, $7, $8, $9, $10, $11, 'req-money-words')`,
      [ids[name], tenant, companyA, index + 1, person, row.action, row.type, row.id, row.before && JSON.stringify(row.before), JSON.stringify(row.after), row.reason],
    )
  }
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET, rateLimit: { max: 10_000, timeWindowMs: 60_000 } },
    { database, routesRoot: fileURLToPath(new URL('../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null) },
  )
}, 120_000)

afterAll(async () => {
  await app?.close()
  await database?.close()
  await db?.close()
})

/** What one person reads at every door of the log: which rows, and whether what was typed about money is in any answer. */
async function doors(who: string): Promise<{ rows: Name[]; typed: boolean }> {
  const log = await entries(who, '/audit?limit=200')
  const search = await entries(who, '/audit/search?limit=50')
  expect(search.names, `${who}: the search`).toEqual(log.names)
  const caller = callerFor(database, { ...SESSIONS[who]!, requestId: 'test-export' } as never)
  const exported = await auditSearchExport.read(caller, auditSearchExport.query(new URLSearchParams('')), null, 50)
  expect((exported.rows as unknown as Entry[]).map((row) => NAMES.find((name) => ids[name] === row.id)!).sort(), `${who}: the export`).toEqual(log.names)
  const bodies = [log.body, search.body, JSON.stringify(exported.rows)]
  for (const name of NAMES) {
    const one = await get(who, `/audit/entries/${ids[name]}`)
    expect(one.statusCode, `${who}: ${name}`).toBe(log.names.includes(name) ? 200 : 404)
    if (one.statusCode !== 200) continue
    bodies.push(one.body)
    const siblings = (one.json() as { siblings: Entry[] }).siblings.map((row) => row.id)
    expect(siblings.sort(), `${who}: the siblings of ${name}`).toEqual(log.names.filter((other) => other !== name).map((other) => ids[other]).sort())
  }
  // What was typed about anything else is read by all of them.
  expect(log.body, who).toContain(OTHER)
  return { rows: log.names, typed: bodies.some((body) => body.includes(TYPED)) }
}
/** One order's history and its timeline: the same rows, the same words. */
async function order(who: string, id: string): Promise<{ rows: Name[]; typed: boolean }> {
  const history = await entries(who, `/audit/SalesOrder/${id}`)
  expect((await entries(who, `/audit?recordType=SalesOrder&recordId=${id}`)).names, who).toEqual(history.names)
  return { rows: history.names, typed: history.body.includes(TYPED) }
}
async function timeline(who: string, id: string): Promise<{ rows: Name[]; typed: boolean }> {
  const read = await entries(who, `/threads/SalesOrder/${id}/timeline?kinds=change`)
  return { rows: read.names, typed: read.body.includes(TYPED) }
}

describe('payments and typed words of money, at every door of the log', () => {
  it('who hears of no payment reads neither its rows nor the words; other rows stay', async () => {
    for (const who of ['admin', 'buyer', 'log-only']) expect(await doors(who), who).toEqual({ rows: without(NAMES, PAYMENTS), typed: false })
  })

  it('who starts the work, or reads payments, reads the rows without the words', async () => {
    for (const who of ['production_manager', 'read_only', 'print-right']) expect(await doors(who), who).toEqual({ rows: without(NAMES, []), typed: false })
  })

  it('who reads prices or has the order in hand reads rows and words', async () => {
    for (const who of ['sales', 'finance', 'owner', 'order-in-hand']) expect(await doors(who), who).toEqual({ rows: without(NAMES, []), typed: true })
  })

  it('the row stays without its words: which stop was passed, that the answer was a no', async () => {
    const { rows } = await entries('admin', '/audit?limit=200')
    const of = (name: Name) => rows.find((row) => row.id === ids[name])!
    expect(of('creditAgain')).toMatchObject({ reason: null, after: { answer: 'ASKED' } })
    expect(of('creditPassed')).toMatchObject({ reason: null, after: { status: 'CONFIRMED', overridden: { codes: ['CREDIT_HOLD'] } } })
    expect(of('priceNo')).toMatchObject({ reason: null, after: { taskId: askPrice } })
    expect(of('priceAsk')).toMatchObject({ reason: null, after: { status: 'REJECTED' } })
    expect(of('quoteAsk').after).toEqual({ status: 'PENDING_APPROVAL' })
    expect(of('datePassed')).toMatchObject({ reason: OTHER, after: { overridden: { codes: ['DATE_TOO_EARLY'], reason: OTHER } } })
    expect(of('stockAsk')).toMatchObject({ reason: OTHER })
    expect(of('changeNo').after).toEqual({ taskId: askPrice, putBack: 'POST /made-up' })
    expect(of('offer').after).toEqual({ kind: 'CHANGE', date: '2026-12-10' })
    expect(of('quoteBack')).toMatchObject({ reason: null, after: { status: 'DRAFT' } })
    for (const name of ['quoteAway', 'quoteAwayRow'] as const) expect([of(name).reason, of(name).after], name).toEqual([null, { key: `QUOTE_ORDER_WAITS:${quote}`, verb: 'RESOLVED' }])
    expect(of('otherAway')).toMatchObject({ reason: OTHER, after: { note: OTHER } })
    // Who changed a setting of the company, and when, is everybody's row: without its values.
    expect(of('bankAccount')).toMatchObject({ action: 'payments.bank.addAccount', after: null })
    expect(of('margin').reason).toBeNull()
    const reasonOf = async (who: string) => (await entries(who, '/audit?limit=200')).rows.find((row) => row.id === ids.margin)!.reason
    expect([await reasonOf('order-in-hand'), await reasonOf('owner'), await reasonOf('finance')]).toEqual([null, MARGIN, MARGIN])
  })

  it("one order's history and its timeline: by the customer of the order", async () => {
    const all: Name[] = without(['payment', 'priceNo', 'creditPassed', 'creditAgain', 'datePassed', 'changeNo', 'margin', 'offer'], [])
    const held = without(all, PAYMENTS)
    for (const read of [order, timeline]) {
      expect(await read('log-only', orderP1), read.name).toEqual({ rows: held, typed: false })
      expect(await read('print-right', orderP1), read.name).toEqual({ rows: all, typed: false })
      expect(await read('order-in-hand', orderP1), read.name).toEqual({ rows: all, typed: true })
      expect(await read('hand-p1', orderP1), read.name).toEqual({ rows: all, typed: true })
      expect(await read('hand-p1', orderP2), read.name).toEqual({ rows: ['priceNoP2'], typed: false })
      expect(await read('hand-b', orderP1), read.name).toEqual({ rows: held, typed: false })
      expect(await read('rep-p1', orderP1), read.name).toEqual({ rows: all, typed: true })
    }
    expect((await get('rep-p1', `/audit/SalesOrder/${orderP2}`)).json()).toEqual({ entries: [] })
  })

  it('in the whole log a row that names no customer is read by who holds the right for every customer there', async () => {
    for (const who of ['hand-p1', 'hand-b']) expect(await doors(who), who).toEqual({ rows: without(NAMES, PAYMENTS), typed: false })
  })

  it("a request about a price: its page and its record's history keep the line, and the words for who asked, who decides and who reads prices", async () => {
    type Task = { task: { status: string; decided: { reason: string | null; reasonCode: string | null }; history: { action: string; words: string | null }[] } }
    const page = async (who: string) => {
      const [one, history] = [await get(who, `/approvals/tasks/${askPrice}`), await get(who, `/approvals/history/SalesOrder/${orderP1}`)]
      expect([one.statusCode, history.statusCode], `${who}: ${one.body} ${history.body}`).toEqual([200, 200])
      const { task } = one.json() as Task
      const { lines } = history.json() as { lines: Task['task']['history'] }
      expect(task.status, who).toBe('REJECTED')
      expect(task.decided.reasonCode, who).toBe('OTHER')
      expect(lines.map((line) => line.action), who).toEqual(['REJECTED', 'REQUESTED'])
      return [task.decided.reason, ...task.history.map((line) => line.words), ...lines.map((line) => line.words)]
    }
    for (const who of ['log-only', 'print-right', 'hand-b']) expect(await page(who), who).toEqual([null, null, null, null, null])
    for (const who of ['order-in-hand', 'sales', 'hand-p1', 'rep-p1', 'who-asked', 'who-decided']) expect(await page(who), who).toEqual([TYPED, TYPED, TYPED, TYPED, TYPED])
  })

  it('a question to a customer that can hold an amount: the log keeps its rows, and the words by the customer it asks', async () => {
    const read = async (who: string) => {
      const { rows, body } = await entries(who, '/audit?limit=200')
      const of = (name: Name) => rows.find((row) => row.id === ids[name])!
      expect([of('sampleBack').reason, of('forSampleNo').reason], who).toEqual([OTHER, OTHER])
      expect(of('questionDecided').after, who).toMatchObject({ status: 'APPROVED', overridden: { codes: ['OWN_WORD'] } })
      return { typed: body.includes(ASKED), reasons: [of('questionDecided').reason, of('questionBack').reason, of('forMoneyNo').reason] }
    }
    for (const who of ['admin', 'production_manager', 'read_only', 'log-only', 'print-right', 'hand-b']) expect(await read(who), who).toEqual({ typed: false, reasons: [null, null, null] })
    for (const who of ['sales', 'finance', 'owner', 'order-in-hand']) expect(await read(who), who).toEqual({ typed: true, reasons: [ASKED, ASKED, ASKED] })
    expect((await read('hand-p1')).reasons.slice(0, 2)).toEqual([ASKED, ASKED])
  })

  it('the question itself: what was asked, what was answered and why the office acted, for who reads such words of the order, and each their own', async () => {
    type Question = { request: { status: string; question: string | null; answer: { words: string | null; typedName: string }; decidedForParty: { reason: string | null }; reversed: { reason: string | null } } }
    const page = async (who: string, id: string) => {
      const response = await get(who, `/approvals-out/${id}`)
      expect(response.statusCode, `${who}: ${response.body}`).toBe(200)
      const { request } = response.json() as Question
      expect([request.status, request.answer.typedName], who).toEqual(['APPROVED_WITH_CHANGES', 'Made-up Person'])
      return [request.question, request.answer.words, request.decidedForParty.reason, request.reversed.reason]
    }
    for (const who of ['log-only', 'print-right', 'hand-b']) expect(await page(who, questionMoney), who).toEqual([null, null, null, null])
    for (const who of ['order-in-hand', 'sales', 'hand-p1', 'rep-p1']) expect(await page(who, questionMoney), who).toEqual([ASKED, ASKED, ASKED, ASKED])
    expect(await page('who-asked', questionMoney)).toEqual([ASKED, null, null, null])
    expect(await page('who-decided', questionMoney)).toEqual([null, null, ASKED, ASKED])
    for (const who of ['log-only', 'print-right', 'hand-b', 'sales']) expect(await page(who, questionSample), who).toEqual([OTHER, OTHER, OTHER, OTHER])
  })

  it('the second yes to an answer in the name of a customer: the act stays, the words by the same rule', async () => {
    type Task = { task: { status: string; decided: { reason: string | null }; changes?: { field: string }[] } }
    const page = async (who: string, id: string) => {
      const response = await get(who, `/approvals/tasks/${id}`)
      expect(response.statusCode, `${who}: ${response.body}`).toBe(200)
      expect((response.json() as Task).task.status, who).toBe('REJECTED')
      expect(response.body, who).toContain('DECIDE_FOR')
      return response.body.includes(id === forMoney ? ASKED : OTHER)
    }
    for (const who of ['log-only', 'print-right', 'hand-b']) expect([await page(who, forMoney), await page(who, forSample)], who).toEqual([false, true])
    for (const who of ['order-in-hand', 'hand-p1', 'rep-p1', 'who-asked']) expect(await page(who, forMoney), who).toBe(true)
    // Who said no without prices reads their own no, and nothing else that was typed.
    const { task } = (await get('who-decided', `/approvals/tasks/${forMoney}`)).json() as { task: { changes: { field: string }[]; decided: { reason: string | null }; asked: unknown } }
    expect(task).toMatchObject({ decided: { reason: ASKED }, asked: { question: null } })
    expect(task.changes.map((change) => change.field)).toEqual(['act', 'status'])
  })

  it('who the second yes waits for: who reads prices reads the question and says yes; another reads that it speaks of money, says no if they like, and never yes', async () => {
    type Task = { task: { version: number; approve: { allowed: boolean; why: string | null }; reject: { allowed: boolean }; approveHeld: { it: string; en: string } | null; asked: { question: string | null } | null } }
    const blind = await get('waits-blind', `/approvals/tasks/${waitsBlind}`)
    expect(blind.statusCode, blind.body).toBe(200)
    expect(blind.body).not.toContain(ASKED)
    const { task } = blind.json() as Task
    expect(task.asked).toEqual({ question: null })
    expect(task.approveHeld?.en).toMatch(/^This question speaks of money\. Who reads prices/)
    expect(task.approveHeld?.it).toMatch(/^Questa domanda parla di soldi\. Risponde chi legge i prezzi/)
    expect([task.approve.allowed, task.reject.allowed]).toEqual([false, true])
    const yes = await app.inject({ method: 'POST', url: `/approvals/tasks/${waitsBlind}/approve`, headers: { 'x-test-session': 'waits-blind', 'idempotency-key': newId() }, payload: { version: task.version, comment: null } })
    expect([yes.statusCode, (yes.json() as { error: { issues: { path: string }[] } }).error.issues[0]?.path], yes.body).toEqual([403, 'refusal/MONEY'])

    const reader = await get('waits-reader', `/approvals/tasks/${waitsReader}`)
    expect(reader.statusCode, reader.body).toBe(200)
    expect(reader.json() as Task).toMatchObject({ task: { asked: { question: ASKED }, approveHeld: null, reject: { allowed: true } } })
  })

  it('the two lists of rights are those of the order (sales/orders/money-waits)', () => {
    expect([...HEARS_MONEY_WAITS].sort()).toEqual(['money.price', 'orders.manage', 'orders.moneyPlan', 'payments.view', 'production.print.start'])
    expect([...READS_PRICE_WORDS].sort()).toEqual(['money.price', 'orders.manage'])
  })
})
