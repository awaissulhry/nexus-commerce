import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Permission } from '@nexus/factory-domain/core/permissions'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedAccounting, type AccountingSeed } from '../../../../../../packages/factory-db/seed/accounting'
import { seed as seedBank, type BankSeed } from '../../../../../../packages/factory-db/seed/bank'
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedInventory } from '../../../../../../packages/factory-db/seed/inventory'
import { seed as seedSourcing, type SourcingSeed } from '../../../../../../packages/factory-db/seed/sourcing'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { startHarness, type Harness } from '../../../platform/auth/sessions/testing/harness'
import { keptWords } from '../from-file/beside'

/**
 * The bank paid a supplier's invoice less what a claim asks, to the cent: "we must pay" says so beside the invoice, and one press writes it as paid
 * and the claim as kept back. Its way back takes all of it back. A sum that is no claim's is another amount, as before. A throwaway PostgreSQL 17
 * database, a real file of the bank, copies of the seeded invoice and claim; every name and amount is made up. Run with
 * `node scripts/factory/run-pg-tests.mjs modules/payables/to-pay/bank-less-claim`.
 */

let h: Harness
let app: FastifyInstance
let accounting: AccountingSeed
let sourcing: SourcingSeed
let bank: BankSeed
type Json = Record<string, any>
const ns = 'payables-less'
const tenantId = seedUuid(ns, 'tenant')
const companyId = seedUuid(ns, 'company:A')
const people = { franco: seedUuid(ns, 'actor') }
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await h.db.admin.query(sql, values)).rows as T[]
const PAYS: Permission[] = ['purchasing.view', 'purchasing.claims.manage', 'payables.view', 'payables.manage', 'payables.approve', 'payables.pay', 'payments.view', 'payments.bank.view', 'payments.bank.import', 'payments.bank.match', 'files.upload', 'files.read', 'money.cost', 'money.price']
const office = (permissions: Permission[]): SessionContext => ({ audience: 'office', tenantId, actorId: people.franco, grants: [{ permissions, companies: 'all', sites: 'all', parties: 'all' }] })
const SESSIONS: Record<string, SessionContext> = {
  franco: office(PAYS),
  /** Pays the suppliers and says nothing of the bank's lines. */
  teller: office(['payables.view', 'payables.pay', 'purchasing.view', 'money.cost']),
  /** Sees what waits, and no amount. */
  blind: office(['payables.view', 'purchasing.view']),
}
const call = (who: string, method: 'GET' | 'POST', url: string, payload?: unknown) =>
  app.inject({ method, url, headers: { 'x-test-session': who, ...(method === 'GET' ? {} : { 'idempotency-key': `less-${newId()}` }) }, ...(payload === undefined ? {} : { payload: payload as object }) })
async function ok(who: string, method: 'GET' | 'POST', url: string, payload?: unknown, status = 200): Promise<Json> {
  const response = await call(who, method, url, payload)
  expect(response.statusCode, response.body).toBe(status)
  return response.json()
}

beforeAll(async () => {
  h = await startHarness('payables_less')
  h.clock.set(new Date())
  await seedCore({ db: h.database, namespace: ns })
  await seedInventory({ db: h.database, namespace: ns })
  accounting = await seedAccounting({ db: h.database, namespace: ns })
  sourcing = await seedSourcing({ db: h.database, namespace: ns })
  bank = await seedBank({ db: h.database, namespace: ns })
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database: h.database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null), logger: false },
  )
}, 240_000)

afterAll(async () => {
  await app?.close()
  await h?.close()
}, 60_000)

const free = async (table: string, sql: string, values: unknown[]) => {
  await admin(`ALTER TABLE "${table}" DISABLE TRIGGER USER`)
  await admin(sql, values)
  await admin(`ALTER TABLE "${table}" ENABLE TRIGGER USER`)
}
const YESTERDAY = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10)
/** 18.90 of broken goods, with 22 % VAT. */
const GROSS = 2_306
const invoiceOf = async (id: string) => (await admin<{ number: string; status: string; day: string | null; words: string | null; version: number }>(`SELECT number, status::text AS status, "paidOn"::text AS day, "paymentRef" AS words, version FROM "SupplierInvoice" WHERE id = $1`, [id]))[0]!
const list = (who = 'franco') => ok(who, 'GET', '/payables/to-pay')
const row = async (id: string, who?: string) => (await list(who)).rows.find((entry: Json) => entry.id === id) as Json
const kept = async (claimId: string) => (await list()).kept.find((entry: Json) => entry.claim.id === claimId) as Json | undefined
let counter = 0

/** Another invoice of the same order, with its yes. */
async function newInvoice(over: Json = {}): Promise<{ id: string; amount: number }> {
  const id = newId()
  const number = `T-INV-${++counter}`
  await free('SupplierInvoice', `INSERT INTO "SupplierInvoice" SELECT (jsonb_populate_record(NULL::"SupplierInvoice", to_jsonb(i) || jsonb_build_object('id', $2::text, 'number', $3::text, 'sdiIdentifier', $3::text, 'status', 'APPROVED', 'matchStatus', 'MATCHED', 'approvedAt', now(), 'approvedById', $4::text, 'withholdingAmount', NULL, 'issueDate', '2026-10-01', 'receivedOn', '2026-10-02') || $5::jsonb)).* FROM "SupplierInvoice" i WHERE i.id = $1`, [accounting.supplierInvoiceId, id, number, newId(), JSON.stringify(over)])
  await free('SupplierInvoiceLine', `INSERT INTO "SupplierInvoiceLine" SELECT (jsonb_populate_record(NULL::"SupplierInvoiceLine", to_jsonb(l) || jsonb_build_object('id', gen_random_uuid(), 'invoiceId', $2::text))).* FROM "SupplierInvoiceLine" l WHERE l."invoiceId" = $1`, [accounting.supplierInvoiceId, id])
  return { id, amount: (await admin<{ n: number }>('SELECT "grossTotal" AS n FROM "SupplierInvoice" WHERE id = $1', [id]))[0]!.n }
}
/** Another claim about the same goods, to which the supplier said yes. */
async function newClaim(): Promise<string> {
  const id = newId()
  await free('SupplierClaim', `INSERT INTO "SupplierClaim" SELECT (jsonb_populate_record(NULL::"SupplierClaim", to_jsonb(c) || jsonb_build_object('id', $2::text, 'number', $3::text, 'status', 'ACCEPTED', 'sentAt', '2026-10-05T08:00:00Z', 'sentById', $4::text, 'supplierAnswer', 'Made up: agreed', 'answeredAt', '2026-10-06T08:00:00Z'))).* FROM "SupplierClaim" c WHERE c.id = $1`, [sourcing.claimId, id, `T-CLM-${++counter}`, newId()])
  await free('SupplierClaimLine', `INSERT INTO "SupplierClaimLine" SELECT (jsonb_populate_record(NULL::"SupplierClaimLine", to_jsonb(l) || jsonb_build_object('id', gen_random_uuid(), 'claimId', $2::text, 'discrepancyId', NULL))).* FROM "SupplierClaimLine" l WHERE l."claimId" = $1`, [sourcing.claimId, id])
  return id
}
/** The supplier's credit note. */
async function newCredit(gross: number, over: Json = {}): Promise<string> {
  const id = newId()
  const number = `T-NC-${++counter}`
  const net = Math.round(gross / 1.22)
  await free('SupplierInvoice', `INSERT INTO "SupplierInvoice" SELECT (jsonb_populate_record(NULL::"SupplierInvoice", to_jsonb(i) || jsonb_build_object('id', $2::text, 'number', $3::text, 'sdiIdentifier', $3::text, 'kind', 'CREDIT_NOTE', 'status', 'APPROVED', 'matchStatus', 'MATCHED', 'approvedAt', now(), 'approvedById', $4::text, 'withholdingAmount', NULL, 'issueDate', '2026-10-12', 'receivedOn', '2026-10-12', 'netTotal', $5::int, 'grossTotal', $6::int, 'vatTotal', $6::int - $5::int) || $7::jsonb)).* FROM "SupplierInvoice" i WHERE i.id = $1`, [accounting.supplierInvoiceId, id, number, newId(), net, gross, JSON.stringify(over)])
  return id
}

/** The claims and the open credit notes of the last case are out of the way of the next. */
beforeEach(async () => {
  await free('SupplierInvoice', `UPDATE "SupplierInvoice" SET status = 'VOIDED', "voidedAt" = now(), "voidReason" = 'Made up' WHERE number LIKE 'T-NC-%' AND status <> 'PAID'`, [])
  await free('SupplierClaim', `UPDATE "SupplierClaim" SET status = 'CLOSED', "closedAt" = now(), "closeNote" = 'Made up' WHERE number LIKE 'T-CLM-%' AND status <> 'CLOSED'`, [])
})

/** The bank's file of yesterday with one movement that names the invoice; answers its line's id and words. */
async function moved(invoiceId: string, cents: number): Promise<{ id: string; words: string }> {
  const words = `T-LESS-${++counter}`
  const dmy = `${YESTERDAY.slice(8, 10)}/${YESTERDAY.slice(5, 7)}/${YESTERDAY.slice(0, 4)}`
  const amount = `-${Math.floor(cents / 100)},${String(cents % 100).padStart(2, '0')}`
  const body = Buffer.from(['Data contabile;Data valuta;Importo;Causale;Ordinante;IBAN ordinante;Riferimento banca', `${dmy};${dmy};${amount};Pagamento fattura ${(await invoiceOf(invoiceId)).number};Seed Supplier;;${words}`].join('\n'), 'utf8')
  const announced = await ok('franco', 'POST', '/payments/bank/statements/uploads', { companyId, originalName: `${words}.csv`, sizeBytes: body.length, sha256: createHash('sha256').update(body).digest('hex') }, 201)
  expect((await app.inject({ method: 'PUT', url: announced.upload.url, headers: announced.upload.headers, payload: body })).statusCode).toBe(200)
  await ok('franco', 'POST', `/files/${announced.file.id}/complete`)
  await ok('franco', 'POST', '/payments/bank/statements', { fileId: announced.file.id, bankAccountId: bank.bankAccountIds.companyA }, 201)
  return { id: (await admin<{ id: string }>('SELECT id FROM "BankLine" WHERE "bankReference" = $1', [words]))[0]!.id, words }
}
const press = async (id: string, matchId: string, lessClaims?: string[], who = 'franco') => call(who, 'POST', `/payables/invoices/${id}/pay-from-bank`, { version: (await invoiceOf(id)).version, matchId, ...(lessClaims ? { lessClaims } : {}) })
const why = (answer: { json: () => Json }) => answer.json().error?.issues?.map((issue: Json) => issue.path)

describe('the bank paid an invoice less a claim', () => {
  it('is said beside the invoice; one press writes the payment and what was kept back; the way back takes both back', async () => {
    const [invoice, claim] = [await newInvoice(), await newClaim()]
    const line = await moved(invoice.id, invoice.amount - GROSS)
    const { bankSays, claims } = await row(invoice.id)
    expect(bankSays).toMatchObject({ lineId: line.id, amount: invoice.amount - GROSS, fits: false, accepted: false, less: [claim], may: true })
    expect(claims).toMatchObject([{ id: claim, gross: GROSS, keep: true }])
    // Without the word it is another amount, as it always was; and no other claim is said in its place.
    expect(why(await press(invoice.id, bankSays.matchId))).toEqual(['refusal/BANK_AMOUNT'])
    expect(why(await press(invoice.id, bankSays.matchId, [newId()]))).toEqual(['refusal/BANK_AMOUNT'])
    expect((await press(invoice.id, bankSays.matchId, [claim], 'teller')).statusCode).toBe(403)

    const paid = await press(invoice.id, bankSays.matchId, [claim])
    expect(paid.statusCode, paid.body).toBe(200)
    expect(await invoiceOf(invoice.id)).toMatchObject({ status: 'PAID', day: YESTERDAY, words: line.words })
    expect((await list()).paid.find((entry: Json) => entry.id === invoice.id)).toMatchObject({ wentOut: invoice.amount - GROSS, byBank: true })
    expect(await kept(claim)).toMatchObject({ state: 'WAITS', open: GROSS })

    const back = (await ok('franco', 'POST', '/payables/invoices/take-back', { items: [{ id: invoice.id, version: (await invoiceOf(invoice.id)).version }], reason: 'Made-up: not this one', bankLine: true })).results[0]
    expect(back).toMatchObject({ takenBack: true })
    expect([(await invoiceOf(invoice.id)).status, await kept(claim), (await row(invoice.id)).bankSays]).toMatchObject(['APPROVED', undefined, { accepted: false, less: [claim] }])
  })

  it('two claims are both of it when their sums together are what is missing; two of the same sum are nobody’s guess', async () => {
    const [invoice, one, two] = [await newInvoice(), await newClaim(), await newClaim()]
    await moved(invoice.id, invoice.amount - 2 * GROSS)
    const { bankSays } = await row(invoice.id)
    expect([...bankSays.less].sort()).toEqual([one, two].sort())
    // One of the two is not what the bank paid.
    expect(why(await press(invoice.id, bankSays.matchId, [one]))).toEqual(['refusal/BANK_AMOUNT'])
    expect((await press(invoice.id, bankSays.matchId, [two, one])).statusCode).toBe(200)
    expect([(await kept(one))?.open, (await kept(two))?.open]).toEqual([GROSS, GROSS])

    const other = await newInvoice()
    const [three, four] = [await newClaim(), await newClaim()]
    await moved(other.id, other.amount - GROSS)
    const says = (await row(other.id)).bankSays
    expect(says).toMatchObject({ fits: false, less: [] })
    for (const claim of [three, four]) expect(why(await press(other.id, says.matchId, [claim]))).toEqual(['refusal/BANK_AMOUNT'])
  })

  it('accepted in Bank all the same, it stays to pay and says it is not written yet; the same press writes it', async () => {
    const [invoice, claim] = [await newInvoice(), await newClaim()]
    const line = await moved(invoice.id, invoice.amount - GROSS)
    const match = ((await ok('franco', 'GET', `/payments/bank/lines/${line.id}`)).line.suggestions as Json[]).find((entry) => entry.supplierInvoices.some((named: Json) => named.id === invoice.id))!
    const asked = await call('franco', 'POST', `/payments/bank/matches/${match.id}/accept`, { version: match.version })
    expect([asked.statusCode, why(asked)]).toEqual([409, ['refusal/BANK_PAID_LESS']])
    await ok('franco', 'POST', `/payments/bank/matches/${match.id}/accept`, { version: match.version, allTheSame: true })
    const { bankSays } = await row(invoice.id)
    expect(bankSays).toMatchObject({ accepted: true, fits: false, less: [claim] })
    expect((await press(invoice.id, bankSays.matchId, [claim])).statusCode).toBe(200)
    expect([(await invoiceOf(invoice.id)).status, (await kept(claim))?.open]).toEqual(['PAID', GROSS])
  })

  it('a claim that ended, or that another payment kept back, is behind no line; a line that fits takes no claim', async () => {
    const [first, second, claim] = [await newInvoice(), await newInvoice(), await newClaim()]
    await moved(second.id, second.amount - GROSS)
    expect((await row(second.id)).bankSays.less).toEqual([claim])
    const { matchId } = (await row(second.id)).bankSays
    await ok('franco', 'POST', '/payables/invoices/pay', { items: [{ id: first.id, version: (await invoiceOf(first.id)).version, lessClaims: [claim] }], paidOn: YESTERDAY })
    expect((await row(second.id)).bankSays.less).toEqual([])
    expect(why(await press(second.id, matchId, [claim]))).toEqual(['refusal/BANK_AMOUNT'])
    expect((await invoiceOf(second.id)).status).toBe('APPROVED')

    const [whole, open] = [await newInvoice(), await newClaim()]
    await moved(whole.id, whole.amount)
    const says = (await row(whole.id)).bankSays
    expect(says).toMatchObject({ fits: true, less: [] })
    expect(why(await press(whole.id, says.matchId, [open]))).toEqual(['refusal/BANK_AMOUNT'])
    expect((await press(whole.id, says.matchId)).statusCode).toBe(200)
    expect(await kept(open)).toBeUndefined()
  })

  it('two people at once, one through the bank and one by hand: one payment, one kept back, and nobody reads "busy"', async () => {
    for (let round = 0; round < 8; round += 1) {
      const [invoice, claim] = [await newInvoice(), await newClaim()]
      await moved(invoice.id, invoice.amount - GROSS)
      const { matchId } = (await row(invoice.id)).bankSays
      const version = (await invoiceOf(invoice.id)).version
      const presses = [() => call('franco', 'POST', `/payables/invoices/${invoice.id}/pay-from-bank`, { version, matchId, lessClaims: [claim] }), () => call('franco', 'POST', '/payables/invoices/pay', { items: [{ id: invoice.id, version, lessClaims: [claim] }], paidOn: YESTERDAY, bankOther: true })]
      const answers = await Promise.all((round % 2 === 0 ? presses : presses.toReversed()).map((entry) => entry()))
      expect(answers.filter((answer) => answer.statusCode >= 500).map((answer) => answer.body)).toEqual([])
      expect((await invoiceOf(invoice.id)).status).toBe('PAID')
      expect((await kept(claim))?.open).toBe(GROSS)
      expect((await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "AuditLog" WHERE action = 'payables.pay' AND "recordId" = $1`, [invoice.id]))[0]!.n).toBe(1)
      await free('SupplierClaim', `UPDATE "SupplierClaim" SET status = 'CLOSED', "closedAt" = now(), "closeNote" = 'Made up' WHERE id = $1`, [claim])
    }
  }, 120_000)

  it('a credit note is named to the invoice while its payment is written: it waits, and what went out stays what the bank moved', async () => {
    const [invoice, other] = [await newInvoice(), await newInvoice()]
    const [first, second] = [await newCredit(1_000, { creditOfId: invoice.id }), await newCredit(500, { creditOfId: other.id })]
    await moved(invoice.id, invoice.amount - 1_000)
    const { matchId, fits } = (await row(invoice.id)).bankSays
    expect(fits).toBe(true)
    const waiting = async (count: number) => {
      for (let look = 0; look < 300 && (await admin<{ n: number }>('SELECT count(*)::int AS n FROM pg_locks WHERE NOT granted'))[0]!.n < count; look += 1) await new Promise((resolve) => setTimeout(resolve, 10))
    }
    const named = async () => call('franco', 'POST', `/payables/invoices/${second}/names`, { version: (await invoiceOf(second)).version, creditOfId: invoice.id })
    // The line of the bank is held: the payment stands there with its sums counted, and the credit note comes now.
    await admin('BEGIN')
    await admin('SELECT id FROM "BankMatch" WHERE id = $1 FOR UPDATE', [matchId])
    const paid = press(invoice.id, matchId)
    await waiting(1)
    const naming = named()
    await waiting(2)
    await admin('COMMIT')
    const answers = [await paid, await naming]
    expect(answers.map((answer) => answer.statusCode), answers[1]!.body).toEqual([200, 200])
    expect((await list()).paid.find((entry: Json) => entry.id === invoice.id)).toMatchObject({ wentOut: invoice.amount - 1_000 })
    expect([(await invoiceOf(first)).status, (await invoiceOf(second)).status]).toEqual(['PAID', 'APPROVED'])
  })

  it('who sees no amount reads that a claim is behind it, and no sum', async () => {
    const [invoice, claim] = [await newInvoice(), await newClaim()]
    await moved(invoice.id, invoice.amount - GROSS)
    const seen = await row(invoice.id, 'blind')
    expect([seen.bankSays?.less, seen.bankSays?.may]).toEqual([[claim], false])
    expect(JSON.stringify(seen)).not.toContain(String(invoice.amount - GROSS))
  })

  it('a movement of the bank is a fact: it pays one that the tax office contradicts, while by hand nobody can', async () => {
    // It came from a file (the bytes do not matter here), has its yes, and then the tax office's own copy says another sum.
    const [stored] = await admin<{ id: string }>(`SELECT id FROM "StoredFile" WHERE "tenantId" = $1 ORDER BY id LIMIT 1`, [tenantId])
    const invoice = await newInvoice({ source: 'MANUAL', sdiIdentifier: null, xmlFileId: stored!.id })
    const account = newId()
    await admin(`INSERT INTO "IntegrationAccount" (id, "tenantId", "companyId", provider, code, label, mode, "rateLimitPerMinute", "rateLimitBurst") VALUES ($1, $2, $3, 'SDI', 'sdi-less', 'Made up', 'FAKE', 6000, 1000)`, [account, tenantId, companyId])
    const beside = { why: 'OTHER_SUM', invoiceId: invoice.id, number: (await invoiceOf(invoice.id)).number, here: invoice.amount, hereCurrency: 'EUR', now: 100, nowCurrency: 'EUR' } as const
    await admin(
      `INSERT INTO "SdiInboxItem" (id, "tenantId", "companyId", "accountId", "providerRef", "sdiIdentifier", "fileName", "receivedAt", problem, "problemText", "firstSeenAt", "lastTriedAt") VALUES ($1, $2, $3, $4, 'less-1', 'less-1', 'less.xml', now(), 'DUPLICATE_NUMBER', $5, now(), now())`,
      [newId(), tenantId, companyId, account, keptWords('Made up: another sum.', beside)],
    )
    const byHand = await call('franco', 'POST', `/payables/invoices/${invoice.id}/pay`, { version: (await invoiceOf(invoice.id)).version, paidOn: YESTERDAY })
    expect([byHand.statusCode, why(byHand)]).toEqual([409, ['refusal/TAX_OFFICE_OTHER']])

    await moved(invoice.id, invoice.amount)
    const { bankSays, taxOffice } = await row(invoice.id)
    expect([bankSays.fits, taxOffice]).toEqual([true, { why: 'OTHER_SUM', amount: 100, currency: 'EUR' }])
    expect((await press(invoice.id, bankSays.matchId)).statusCode).toBe(200)
    expect((await invoiceOf(invoice.id)).status).toBe('PAID')
    // Paid, and still told: somebody asks the supplier for the difference.
    expect((await list()).paid.find((entry: Json) => entry.id === invoice.id)).toMatchObject({ byBank: true, taxOffice: { why: 'OTHER_SUM', amount: 100 } })
  })
})
