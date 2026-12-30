import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { periodOfMonth } from '@nexus/factory-domain/accounting/periods'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Permission } from '@nexus/factory-domain/core/permissions'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedAccounting } from '../../../../../../packages/factory-db/seed/accounting'
import { seed as seedBank, type BankSeed } from '../../../../../../packages/factory-db/seed/bank'
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { startHarness, type Harness } from '../../../platform/auth/sessions/testing/harness'
import { readPeriodFacts } from '../../accounting/facts'
import { invoicesBetween } from '../../accounting/guest/store'

/**
 * What was open on the first day here, on a throwaway PostgreSQL 17 database: old invoices of customers and of suppliers, typed many at once; what a
 * customer owes counts them everywhere, the bank's line finds and pays them, the books never see them; taken out again while nothing was paid. Every
 * name, number and amount is made up. Run with `node scripts/factory/run-pg-tests.mjs modules/payments/from-before`.
 */

let h: Harness
let app: FastifyInstance
let bank: BankSeed
let customer: { id: string; name: string }
let supplier: { id: string; name: string }
type Json = Record<string, any>
const ns = 'payments-before'
const tenantId = seedUuid(ns, 'tenant')
const companyId = seedUuid(ns, 'company:A')
const [franco, sara] = [seedUuid(ns, 'actor'), newId()]
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await h.db.admin.query(sql, values)).rows as T[]
const ALL: Permission[] = [
  'payments.view', 'payments.record', 'payments.void', 'payments.bank.view', 'payments.bank.import', 'payments.bank.match', 'files.upload', 'money.price', 'money.cost', 'receivables.view', 'parties.view', 'parties.manage',
  'payables.view', 'payables.manage', 'payables.approve', 'payables.pay', 'purchasing.view', 'invoices.view', 'invoices.issue', 'invoices.manage', 'accounting.view', 'accounting.lock',
]
const office = (permissions: Permission[], actorId = franco, over: Json = {}): SessionContext => ({ audience: 'office', tenantId, actorId, grants: [{ permissions, companies: 'all', sites: 'all', parties: 'all', ...over }] })
const SESSIONS: Record<string, SessionContext> = {
  franco: office(ALL),
  /** Another person: the one who says yes. */
  sara: office(ALL, sara),
  /** Takes the customers' money, sees no supplier and names nobody new. */
  till: office(['payments.view', 'payments.record', 'money.price']),
  /** Sees both sides, and no amount. */
  blind: office(['payments.view', 'payables.view']),
  elsewhere: office(ALL, franco, { companies: [seedUuid(ns, 'company:B')] }),
}
const call = (who: string, method: 'GET' | 'POST', url: string, payload?: unknown, key = `before-${newId()}`) =>
  app.inject({ method, url, headers: { 'x-test-session': who, ...(method === 'GET' ? {} : { 'idempotency-key': key }) }, ...(payload === undefined ? {} : { payload: payload as object }) })
async function ok(who: string, method: 'GET' | 'POST', url: string, payload?: unknown, status = 200): Promise<Json> {
  const response = await call(who, method, url, payload)
  expect(response.statusCode, `${method} ${url} ${response.body}`).toBe(status)
  return response.json()
}
const back = (days: number): string => new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10)
type Side = 'payments' | 'payables'
const list = (side: Side, who = 'franco') => ok(who, 'GET', `/${side}/from-before?companyId=${companyId}`)
const find = async (side: Side, id: string, who?: string) => ((await list(side, who)).items as Json[]).find((row) => row.id === id)
const write = async (side: Side, rows: Json[], who = 'franco') => (await ok(who, 'POST', `/${side}/from-before`, { companyId, rows })).rows as Json[]
const out = (side: Side, ids: string[], who = 'franco') => ok(who, 'POST', `/${side}/from-before/out`, { ids, reason: 'Made up: written by mistake' })
const open = async (partyId: string) => (await ok('franco', 'GET', `/payments/open-items?companyId=${companyId}&partyId=${partyId}`)).items as Json[]
const owed = async (partyId: string): Promise<number> => ((await ok('franco', 'GET', `/receivables/ageing?companyId=${companyId}&partyId=${partyId}`)).customers as Json[]).reduce((sum, row) => sum + row.open, 0)

let lines = 0
/** The bank's file of yesterday with one movement; answers its line. */
async function moved(cents: number, text: string, who: string): Promise<Json> {
  const words = `T-BEFORE-${++lines}`
  const yesterday = back(1)
  const dmy = `${yesterday.slice(8, 10)}/${yesterday.slice(5, 7)}/${yesterday.slice(0, 4)}`
  const amount = `${cents < 0 ? '-' : ''}${Math.floor(Math.abs(cents) / 100)},${String(Math.abs(cents) % 100).padStart(2, '0')}`
  const body = Buffer.from(['Data contabile;Data valuta;Importo;Causale;Ordinante;IBAN ordinante;Riferimento banca', `${dmy};${dmy};${amount};${text};${who};;${words}`].join('\n'), 'utf8')
  const announced = await ok('franco', 'POST', '/payments/bank/statements/uploads', { companyId, originalName: `${words}.csv`, sizeBytes: body.length, sha256: createHash('sha256').update(body).digest('hex') }, 201)
  expect((await app.inject({ method: 'PUT', url: announced.upload.url, headers: announced.upload.headers, payload: body })).statusCode).toBe(200)
  await ok('franco', 'POST', `/files/${announced.file.id}/complete`)
  await ok('franco', 'POST', '/payments/bank/statements', { fileId: announced.file.id, bankAccountId: bank.bankAccountIds.companyA }, 201)
  const [line] = await admin<{ id: string }>('SELECT id FROM "BankLine" WHERE "bankReference" = $1', [words])
  return (await ok('franco', 'GET', `/payments/bank/lines/${line!.id}`)).line
}

beforeAll(async () => {
  h = await startHarness('payments_before')
  h.clock.set(new Date())
  await seedCore({ db: h.database, namespace: ns })
  await seedAccounting({ db: h.database, namespace: ns })
  bank = await seedBank({ db: h.database, namespace: ns })
  const party = async (role: string) => (await admin<{ id: string; name: string }>(`SELECT id, "legalName" AS name FROM "Party" WHERE $1 = ANY(roles::text[]) AND status = 'ACTIVE' ORDER BY code LIMIT 1`, [role]))[0]!
  customer = await party('CUSTOMER')
  supplier = await party('SUPPLIER')
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database: h.database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null), logger: false },
  )
}, 240_000)
afterAll(async () => {
  await app?.close()
  await h?.close()
}, 60_000)

describe('what customers owed on the first day here', () => {
  it('is written many at once: each by itself, a known name is found, a new one is made once', async () => {
    const before = await owed(customer.id)
    const rows = await write('payments', [
      { name: `  ${customer.name.toUpperCase()} `, number: '2025/118', day: back(120), due: back(90), amount: 120_000 },
      { name: 'Made-up Riders', number: 'A-1', day: back(60), amount: 5_000 },
      { name: 'Made-up Riders', number: 'A-2', day: back(50), amount: 7_000 },
      { name: 'Made-up Riders', number: 'A-3', day: back(-3), amount: 7_000 },
      { name: supplier.name, number: 'A-4', day: back(3), amount: 100 },
    ])
    expect(rows.map((row) => [row.state, row.why, row.madeParty])).toEqual([['IN', null, false], ['IN', null, true], ['IN', null, false], ['NO', 'dayLater', false], ['NO', 'OTHER_ROLE', false]])
    expect(await admin(`SELECT status::text AS status, roles::text[] AS roles FROM "Party" WHERE "legalName" = 'Made-up Riders'`)).toEqual([{ status: 'PROSPECT', roles: ['CUSTOMER'] }])
    expect(await find('payments', rows[0]!.id)).toMatchObject({ party: { id: customer.id }, number: '2025/118', day: back(120), due: back(90), amount: 120_000, openAmount: 120_000, state: 'OPEN', mayGoOut: true })
    // The same sheet again: nothing is written twice.
    expect((await write('payments', [{ partyId: customer.id, number: '2025/118', day: back(120), amount: 120_000 }]))[0]).toMatchObject({ state: 'HERE', id: rows[0]!.id })
    expect(await owed(customer.id)).toBe(before + 120_000)
  })

  it('counts where a customer’s debt is said: the money page, the ledger, what may be paid; never as an invoice of ours', async () => {
    const [row] = await write('payments', [{ partyId: customer.id, number: 'OLD-77', day: back(40), due: back(20), amount: 33_000 }])
    expect((await open(customer.id)).find((item) => item.id === row!.id)).toMatchObject({ target: 'DEPOSIT_REQUEST', number: 'OLD-77', code: null, fromBefore: true, date: back(40), dueDate: back(20), openAmount: 33_000, fiscalDocument: 'NONE', orderNumber: null })
    const statement = await ok('franco', 'GET', `/receivables/customers/${customer.id}/statement?companyId=${companyId}&from=${back(45)}&language=it`)
    expect((statement.lines as Json[]).find((line) => line.recordId === row!.id)).toMatchObject({ kind: 'INVOICE', recordType: 'DepositRequest', label: 'Fattura OLD-77', debit: 33_000, dueDate: back(20) })
    expect((statement.openItems as Json[]).find((item) => item.invoiceId === row!.id)).toMatchObject({ number: 'OLD-77', docType: 'FROM_BEFORE', open: 33_000, daysLate: 20 })
    // No invoice of ours comes of it, and no link asks for it.
    expect((await call('franco', 'POST', `/payments/deposit-requests/${row!.id}/invoice`, {})).statusCode).toBeGreaterThanOrEqual(400)
    expect((await call('franco', 'POST', `/payments/deposit-requests/${row!.id}/link`, {})).statusCode).toBeGreaterThanOrEqual(400)
    expect(await admin(`SELECT count(*)::int AS n FROM "Invoice" WHERE "depositRequestId" = $1`, [row!.id])).toEqual([{ n: 0 }])
  })

  it('the bank’s line finds it by its number and pays it; then it stays, and the money can be taken back', async () => {
    const [row] = await write('payments', [{ partyId: customer.id, number: 'FT-9981', day: back(30), amount: 41_250 }])
    const line = await moved(41_250, 'Bonifico fattura FT-9981', 'Somebody')
    const match = (line.suggestions as Json[]).find((entry) => entry.items.some((item: Json) => item.id === row!.id))!
    expect(match).toMatchObject({ confidence: 'HIGH', items: [{ kind: 'DEPOSIT_REQUEST', number: 'FT-9981', docType: 'FROM_BEFORE' }] })
    await ok('franco', 'POST', `/payments/bank/matches/${match.id}/accept`, { version: match.version })
    expect(await find('payments', row!.id)).toMatchObject({ state: 'DONE', openAmount: 0, mayGoOut: false })
    expect((await open(customer.id)).some((item) => item.id === row!.id)).toBe(false)
    expect(await out('payments', [row!.id])).toEqual({ out: 0, stay: ['FT-9981'] })
    // The accountant reads which old invoice was paid, and no deposit: the VAT of a deposit is due when it is paid.
    const [paid] = await admin<{ id: string; day: string }>(`SELECT p.id, to_char(p."receivedOn", 'YYYY-MM-DD') AS day FROM "Payment" p JOIN "PaymentAllocation" a ON a."paymentId" = p.id WHERE a."depositRequestId" = $1`, [row!.id])
    const books = await h.database.withScope({ audience: 'office', tenantId, actorId: franco }, async (client) => readPeriodFacts(client, await client.company.findUniqueOrThrow({ where: { id: companyId } }), periodOfMonth(paid!.day.slice(0, 7)), ['PAYMENTS']))
    expect((books.payments ?? []).find((payment) => payment.id === paid!.id)).toMatchObject({ paysInvoices: ['FT-9981 (before the first day)'], paysDeposits: 0 })
    const accepted = (await ok('franco', 'GET', `/payments/bank/lines/${line.id}`)).line.accepted
    await ok('franco', 'POST', `/payments/bank/matches/${accepted.id}/reverse`, { version: accepted.version, reason: 'Made up: another customer' })
    expect(await find('payments', row!.id)).toMatchObject({ state: 'OPEN', openAmount: 41_250, mayGoOut: true })
  })

  it('without a due day the customer’s own terms count, else 30 days: never late on its first day', async () => {
    const [plain] = await write('payments', [{ name: 'Made-up Terms', number: 'TE-1', day: back(9), amount: 100 }])
    const { party, due } = (await find('payments', plain!.id))!
    expect(due).toBe(back(-21))
    const [terms] = await admin<{ id: string }>(`SELECT id FROM "PaymentTerms" WHERE "tenantId" = $1 AND ("companyId" IS NULL OR "companyId" = $2) AND NOT "fromEndOfMonth" AND "skipMonths" = '{}' ORDER BY code LIMIT 1`, [tenantId, companyId])
    await admin(`UPDATE "PaymentTerms" SET instalments = '[{"sharePct":"50.0000","from":"INVOICE","days":10,"endOfMonth":false},{"sharePct":"50.0000","from":"INVOICE","days":60,"endOfMonth":false}]' WHERE id = $1`, [terms!.id])
    await admin(`UPDATE "Party" SET "paymentTermsId" = $2 WHERE id = $1`, [party.id, terms!.id])
    const [agreed, typed] = await write('payments', [{ partyId: party.id, number: 'TE-2', day: back(9), amount: 100 }, { partyId: party.id, number: 'TE-3', day: back(9), due: back(9), amount: 100 }])
    expect([(await find('payments', agreed!.id))!.due, (await find('payments', typed!.id))!.due]).toEqual([back(-51), back(9)])
  })

  it('a sum without a currency is the company’s money, whatever the customer is kept in; the list says both', async () => {
    const [made] = await write('payments', [{ name: 'Made-up Outfitters', number: 'US-0', day: back(9), amount: 100 }])
    const { party } = (await find('payments', made!.id))!
    await admin(`UPDATE "Party" SET currency = 'USD' WHERE id = $1`, [party.id])
    const rows = await write('payments', [{ partyId: party.id, number: 'US-1', day: back(8), amount: 100_000 }, { partyId: party.id, number: 'US-2', day: back(7), amount: 100_000, currency: 'USD' }])
    expect([(await find('payments', rows[0]!.id))!.currency, (await find('payments', rows[1]!.id))!.currency]).toEqual(['EUR', 'USD'])
    const list = await ok('franco', 'GET', `/payments/from-before?companyId=${companyId}`)
    expect([list.currency, (list.known as Json[]).find((one) => one.id === party.id)!.currency]).toEqual(['EUR', 'USD'])
  })

  it('taken out, it is gone everywhere, and may be written again', async () => {
    const before = await owed(customer.id)
    const again = { partyId: customer.id, number: 'OUT-1', day: back(10), amount: 900 }
    const [row] = await write('payments', [again])
    expect(await owed(customer.id)).toBe(before + 900)
    expect(await out('payments', [row!.id])).toEqual({ out: 1, stay: [] })
    expect([await find('payments', row!.id), await owed(customer.id)]).toEqual([undefined, before])
    expect((await write('payments', [again]))[0]).toMatchObject({ state: 'IN' })
  })

  it('two people with the same sheet: each line once, each new name once', async () => {
    const rows = [1, 2, 3].map((n) => ({ name: 'Made-up Twins', number: `TW-${n}`, day: back(9), amount: n * 100 }))
    const answers = await Promise.all([write('payments', rows), write('payments', rows, 'sara')])
    expect(answers.flat().map((row) => row.state).sort()).toEqual(['HERE', 'HERE', 'HERE', 'IN', 'IN', 'IN'])
    expect(await admin(`SELECT count(*)::int AS n FROM "Party" WHERE "legalName" = 'Made-up Twins'`)).toEqual([{ n: 1 }])
  })
})

describe('what we owed suppliers on the first day here', () => {
  it('stands in "We must pay" and waits for the yes of another person; then the bank’s line pays it', async () => {
    const [row] = await write('payables', [{ partyId: supplier.id, number: 'S-2025-9', day: back(70), due: back(2), amount: 88_000 }])
    const toPay = async (who = 'franco') => ((await ok(who, 'GET', '/payables/to-pay')).rows as Json[]).find((entry) => entry.id === row!.id)
    expect(await toPay()).toMatchObject({ state: 'SAY_YES', mine: true, amount: 88_000, number: 'S-2025-9' })
    const { version } = (await toPay())!
    expect((await call('franco', 'POST', `/payables/invoices/${row!.id}/approve`, { version })).statusCode).toBe(409)
    await ok('sara', 'POST', `/payables/invoices/${row!.id}/approve`, { version })
    // Somebody said yes: it is not taken out from under them.
    expect([(await find('payables', row!.id))!.mayGoOut, await out('payables', [row!.id])]).toEqual([false, { out: 0, stay: ['S-2025-9'] }])
    await moved(-88_000, 'Pagamento fattura S-2025-9', supplier.name)
    const { bankSays, version: now } = (await toPay())!
    expect(bankSays).toMatchObject({ amount: 88_000, fits: true })
    await ok('franco', 'POST', `/payables/invoices/${row!.id}/pay-from-bank`, { version: now, matchId: bankSays.matchId })
    expect(await find('payables', row!.id)).toMatchObject({ state: 'DONE', openAmount: 0 })
  })

  it('says what it is, and stands still: no line, no order and no sum of it changes; taken out, it is written again', async () => {
    const [row] = await write('payables', [{ partyId: supplier.id, number: 'S-2025-10', day: back(71), amount: 61_000 }])
    const read = async () => (await ok('franco', 'GET', `/payables/invoices/${row!.id}`)).invoice as Json
    const invoice = await read()
    expect(invoice).toMatchObject({ fromBefore: true, fromFile: false, grossTotal: 61_000 })
    expect(((await ok('franco', 'GET', '/payables/to-pay')).rows as Json[]).find((entry) => entry.id === row!.id)).toMatchObject({ fromBefore: true, what: null, orders: [] })
    const line = invoice.lines[0].id as string
    const version = invoice.version as number
    const tries: [string, string, Json][] = [
      ['POST', `/payables/invoices/${row!.id}/lines`, { version, kind: 'SERVICE', description: 'Made up: one more', netAmount: 5_000, vatRatePct: '0' }],
      ['PATCH', `/payables/invoices/${row!.id}/lines/${line}`, { version, netAmount: 5_000 }],
      ['PATCH', `/payables/invoices/${row!.id}/lines/${line}`, { version, kind: 'GOODS' }],
      ['DELETE', `/payables/invoices/${row!.id}/lines/${line}`, { version }],
      ['PATCH', `/payables/invoices/${row!.id}`, { version, netTotal: 5_000, grossTotal: 5_000 }],
    ]
    for (const [method, url, body] of tries) {
      const answer = await call('franco', method as 'POST', url, body)
      expect([method, answer.statusCode, (answer.json() as Json).error?.issues?.[0]?.path], answer.body).toEqual([method, 409, 'refusal/FROM_BEFORE'])
    }
    expect(await read()).toMatchObject({ version, grossTotal: 61_000, lines: [{ kind: 'SERVICE' }] })
    expect(await out('payables', [row!.id])).toEqual({ out: 1, stay: [] })
  })

  it('is no purchase of the books here: no register, no accountant’s file, no self-invoice, nothing that holds a month', async () => {
    await admin(`UPDATE "Party" SET country = 'DE' WHERE id = $1`, [supplier.id])
    const waits = async () => (await ok('franco', 'GET', `/accounting/locks/waiting?companyId=${companyId}&month=${back(0).slice(0, 7)}`)).supplierInvoices
    const [candidates, waiting] = [async () => (await ok('franco', 'GET', `/invoicing/self-invoices/candidates?companyId=${companyId}`)).candidates as Json[], await waits()]
    const [row] = await write('payables', [{ partyId: supplier.id, number: 'S-DE-1', day: back(200), amount: 12_000 }])
    // An invoice of ours beside it, of the same supplier and typed the same day: the books see that one, so they do look.
    const today = await ok('franco', 'POST', '/payables/invoices', { companyId, partyId: supplier.id, source: 'MANUAL', number: 'S-DE-NOW', issueDate: back(0), currency: 'EUR', lines: [{ kind: 'SERVICE', description: 'Made-up service', netAmount: 7_000, vatRatePct: '0', vatNature: 'N2.1' }] }, 201)
    const seen = (await candidates()).map((entry) => entry.supplierInvoiceId)
    expect([seen.includes(today.invoice.id), seen.includes(row!.id)]).toEqual([true, false])
    expect(await waits()).toBe(waiting + 1)
    const period = periodOfMonth(back(0).slice(0, 7))
    const { journal, wait, accountant } = await h.database.withScope({ audience: 'office', tenantId, actorId: franco }, async (client) => {
      const facts = await readPeriodFacts(client, await client.company.findUniqueOrThrow({ where: { id: companyId } }), period, ['PURCHASES_JOURNAL', 'VAT_REGISTERS'])
      return { journal: (facts.purchases ?? []).map((invoice) => invoice.id), wait: facts.waiting.map((invoice) => invoice.id), accountant: (await invoicesBetween(client, companyId, period.start, period.end)).map((invoice) => invoice.id) }
    })
    for (const [name, ids] of Object.entries({ journal, wait, accountant })) expect([ids.includes(today.invoice.id), ids.includes(row!.id)], name).toEqual([true, false])
    expect((await call('franco', 'POST', '/invoicing/self-invoices', { supplierInvoiceId: row!.id, kind: 'TD17' })).statusCode).toBeGreaterThanOrEqual(400)
  })

  it('a new supplier is made once; taken out by Undo, written again', async () => {
    const ask = { name: 'Made-up Tannery', number: 'T-1', day: back(33), amount: 4_400 }
    const [row] = await write('payables', [ask])
    expect(row).toMatchObject({ state: 'IN', madeParty: true })
    expect(await out('payables', [row!.id])).toEqual({ out: 1, stay: [] })
    expect(await find('payables', row!.id)).toBeUndefined()
    expect((await write('payables', [ask]))[0]).toMatchObject({ state: 'IN', madeParty: false })
  })
})

describe('who may, and what the database itself holds', () => {
  it('each side by its own right; amounts only for who may see them; no other company', async () => {
    expect((await list('payments', 'till')).may).toEqual({ write: true, newOnes: false })
    expect((await write('payments', [{ name: 'Made-up Nobody', number: 'N-1', day: back(4), amount: 100 }], 'till'))[0]).toMatchObject({ state: 'NO', why: 'NEW_NOT_YOU' })
    expect((await call('till', 'GET', `/payables/from-before?companyId=${companyId}`)).statusCode).toBe(403)
    expect((await call('till', 'POST', '/payables/from-before', { companyId, rows: [{ partyId: supplier.id, number: 'N-2', day: back(4), amount: 100 }] })).statusCode).toBe(403)
    for (const side of ['payments', 'payables'] as const) {
      const seen = await list(side, 'blind')
      expect(seen.items.length).toBeGreaterThan(0)
      expect([JSON.stringify(seen).includes('mount'), seen.known, seen.may]).toEqual([false, [], { write: false, newOnes: false }])
      expect((await call('blind', 'POST', `/${side}/from-before`, { companyId, rows: [{ partyId: customer.id, number: 'N-3', day: back(4), amount: 100 }] })).statusCode).toBe(403)
      expect((await call('elsewhere', 'GET', `/${side}/from-before?companyId=${companyId}`)).statusCode).toBe(404)
    }
  })

  it('an old invoice names no order and makes no invoice; what is from before has no VAT and stays that', async () => {
    const request = (sets: string) => admin(`INSERT INTO "DepositRequest" SELECT (jsonb_populate_record(NULL::"DepositRequest", to_jsonb(d) || jsonb_build_object('id', gen_random_uuid(), 'oldNumber', 'DB-1') || $1::jsonb)).* FROM "DepositRequest" d WHERE d."oldNumber" = '2025/118'`, [sets])
    await expect(request('{"fiscalDocument":"TD02"}')).rejects.toThrow(/stands for an old invoice/)
    await expect(request('{"oldDate":null}')).rejects.toThrow(/stands for an old invoice/)
    await expect(request('{"oldNumber":null,"oldDate":null}')).rejects.toThrow(/names its accepted quote version/)
    await expect(admin(`UPDATE "DepositRequest" SET "oldNumber" = 'X' WHERE "oldNumber" = '2025/118'`)).rejects.toThrow(/never change/)
    await expect(admin(`UPDATE "SupplierInvoice" SET "fromBefore" = false WHERE number = 'S-DE-1'`)).rejects.toThrow(/said once/)
    await expect(admin(`UPDATE "SupplierInvoice" SET "vatTotal" = 100, "grossTotal" = "grossTotal" + 100 WHERE number = 'S-DE-1'`)).rejects.toThrow(/before the first day/)
  })
})
