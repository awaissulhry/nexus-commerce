import { createHash, randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { EVERY_PARTY_WORDS, type Grant, type Permission } from '@nexus/factory-domain/core/permissions'
import { businessDate } from '@nexus/factory-domain/core/time'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedBank, type BankSeed } from '../../../../../../packages/factory-db/seed/bank'
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedReceivables, type ReceivablesSeed } from '../../../../../../packages/factory-db/seed/receivables'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { callerFor } from '../../../core/command'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { applySystemRoleChanges, systemRoleChanges } from '../../../platform/auth/roles/system-roles'
import { addUser, Browser, enrolTotp, startHarness, stepUp, type Harness, type TestTenant } from '../../../platform/auth/sessions/testing/harness'
import { systemContext } from '../../../platform/outbox/system'
import { ownAccount } from '../../invoicing/terms'
import { suggestionHandlers } from '../matching/suggest'

/**
 * B-W2b-393 — bank statements, matching, the unapplied cash queue and write-offs on the local stack, through the app's
 * real routes: a throwaway PostgreSQL 17 database from the migrations (the runtime login: row-level security and the
 * …_bank_bridge_w2b_guards triggers are real), the factory-db seeds of one tenant (company A's account, a camt.053
 * statement with five lines, the tenant-wide write-off tolerance of 1.00), the local file store, test sessions.
 *   FIN-130  a CSV statement uploaded, dry run (NEW, DUPLICATE, ERROR), imported; the same lines again refused; camt.053
 *            and OFX picked by the file's IBAN
 *   FIN-132  suggestions with how sure and why; accept (the payment recorded and placed), choose another (a split), accept a
 *            money-out match, take an acceptance back (the payment voided); the worker's look again after a payment
 *   FIN-117  a payment not placed waits in one queue
 *   FIN-119  a small difference written off at matching and on a payment, within the tolerance; over it refused
 * Every name, number, IBAN (bank and branch code 00000) and amount is made up. Run with
 * `node scripts/factory/run-pg-tests.mjs modules/payments`.
 */

let h: Harness
let app: FastifyInstance
let bank: BankSeed
let receivables: ReceivablesSeed

const NS = 'w2b393-bank-a'
const id = (name: string) => seedUuid(NS, name)
const A = { tenant: id('tenant'), company: id('company:A'), P1: id('party:P1'), P2: id('party:P2'), actor: id('actor') }
const PAYER = 'IT27X0000000000000000370003'
const SELLER = { vatNumber: '00000003038', name: 'Seed Company A', taxRegime: 'RF01' }
const BILL_TO = { kind: 'IT_BUSINESS', vatNumber: '00000001016', name: 'Seed Customer One S.r.l.', sdiCode: 'SEEDC01' }

const grant = (permissions: Permission[]): Grant => ({ permissions, companies: 'all', sites: 'all', parties: 'all' })
const office = (permissions: Permission[]): SessionContext => ({ audience: 'office', tenantId: A.tenant, actorId: newId(), grants: [grant(permissions)] })
const FINANCE: Permission[] = ['payments.view', 'payments.record', 'payments.void', 'payments.writeOff', 'payments.bank.view', 'payments.bank.import', 'payments.bank.match', 'files.upload', 'files.read', 'invoices.view', 'receivables.view', 'receivables.settings.manage', 'payables.view', 'money.price']
const SESSIONS: Record<string, SessionContext> = {
  finance: office(FINANCE),
  viewer: office(['payments.view', 'payments.bank.view', 'money.price']),
  /** Keeps the books: reads what waits before a month is locked. */
  books: office(['payments.bank.view', 'accounting.view']),
  matcher: office(['payments.view', 'payments.bank.view', 'payments.bank.match', 'money.price']),
  blind: office(['payments.view', 'payments.bank.view']),
  /** Pays the suppliers; `payer` says too what the bank's lines are, `teller` only that an invoice is paid. */
  payer: office(['payables.view', 'payables.pay', 'payables.proposals.manage', 'payments.bank.view', 'payments.bank.match', 'money.cost', 'money.price', 'purchasing.view']),
  teller: office(['payables.view', 'payables.pay', 'money.cost']),
  /** Matches the bank's lines and pays the suppliers; `watcher` matches lines and sees the invoices, and pays nobody. */
  both: office([...FINANCE, 'payables.view', 'payables.pay', 'money.cost']),
  /** Says yes to the suppliers' papers, and touches no bank. */
  yes: office(['payables.view', 'payables.approve', 'money.cost', 'purchasing.view']),
  watcher: office(['payments.view', 'payables.view', 'payments.bank.view', 'payments.bank.match', 'money.cost', 'money.price']),
  /** gh-c WS-PA-1: the finance rights over the customer P1 only (never every customer). */
  kept: { audience: 'office', tenantId: A.tenant, actorId: newId(), grants: [{ permissions: FINANCE, companies: 'all', sites: 'all', parties: [A.P1] }] },
  /** The same, of one other customer. */
  elsewhere: { audience: 'office', tenantId: A.tenant, actorId: newId(), grants: [{ permissions: FINANCE, companies: 'all', sites: 'all', parties: [newId()] }] },
}

type Json = Record<string, any>
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await h.db.admin.query(sql, values)).rows as T[]
let keys = 0
const call = (session: string, method: 'GET' | 'POST' | 'PUT', url: string, payload?: unknown) =>
  app.inject({ method, url, headers: { 'x-test-session': session, ...(method === 'GET' ? {} : { 'idempotency-key': `w2b393-${++keys}-${newId()}` }) }, ...(payload === undefined ? {} : { payload: payload as object }) })
async function ok(session: string, method: 'GET' | 'POST' | 'PUT', url: string, payload?: unknown, status = 200): Promise<Json> {
  const response = await call(session, method, url, payload)
  expect(response.statusCode, response.body).toBe(status)
  return response.json()
}
async function refused(session: string, method: 'GET' | 'POST' | 'PUT', url: string, payload: unknown, status: number): Promise<Json> {
  const response = await call(session, method, url, payload)
  expect(response.statusCode, response.body).toBe(status)
  return response.json().error
}
const insertSql = (table: string, row: Record<string, unknown>): [string, string] => {
  const columns = Object.keys(row).map((column) => `"${column}"`).join(', ')
  return [`INSERT INTO "${table}" (${columns}) SELECT ${columns} FROM jsonb_populate_record(NULL::"${table}", $1::jsonb)`, JSON.stringify(row)]
}

let owner: { browser: Browser; secret: string; name: string }
const asOwner = async (url: string, payload: unknown): Promise<{ status: number; body: Json }> => {
  const answer = await owner.browser.send('POST', url, payload, { headers: { 'idempotency-key': `w2b393-${++keys}-${newId()}` } })
  return { status: answer.status, body: answer.body as Json }
}

const TODAY = businessDate(new Date())
const YESTERDAY = businessDate(new Date(Date.now() - 86_400_000))
const dmy = (day: string) => `${day.slice(8, 10)}/${day.slice(5, 7)}/${day.slice(0, 4)}`

/** An issued TD01 of P1 (written as the issuing command writes it); answers its id and number. */
async function issuedInvoice(net: number): Promise<{ id: string; number: string }> {
  const invoiceId = randomUUID()
  const vat = Math.round((net * 22) / 100)
  const number = `T-W2B393-${invoiceId.slice(0, 6).toUpperCase()}`
  await h.database.withScope({ audience: 'office', tenantId: A.tenant, actorId: A.actor }, (client) =>
    client.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(...insertSql('Invoice', { id: invoiceId, companyId: A.company, buyerPartyId: A.P1, docType: 'TD01', priceBasis: 'NET', billTo: BILL_TO, netTotal: net, vatTotal: vat, grossTotal: net + vat, vatSummary: [{ rate: '22.00', nature: null, legalRef: null, taxable: net, vat, rounding: 0 }] }))
      await tx.$executeRawUnsafe(...insertSql('InvoiceLine', { id: randomUUID(), invoiceId, buyerPartyId: A.P1, seq: 1, kind: 'GOODS', description: 'Test jacket', quantity: '1', unitPrice: `${net / 100}`, netAmount: net, vatRatePct: '22.00' }))
      await tx.$executeRawUnsafe(
        ...insertSql('NumberAllocation', { id: randomUUID(), companyId: A.company, seriesId: receivables.money.invoiceSeriesId, kind: 'INVOICE', value: 500_000 + ++keys, formatted: number, documentDate: YESTERDAY, recordType: 'Invoice', recordId: invoiceId, allocatedAt: new Date().toISOString(), allocatedById: A.actor, requestId: `test-${invoiceId.slice(0, 8)}` }),
      )
      await tx.$executeRawUnsafe(
        `UPDATE "Invoice" SET status = 'ISSUED', "numberSeriesId" = $2::uuid, number = $3, year = $6::int, "issueDate" = $7::date, "issuedAt" = now(), "issuedById" = $4::uuid, "partyId" = "buyerPartyId", seller = $5::jsonb WHERE id = $1::uuid`,
        invoiceId,
        receivables.money.invoiceSeriesId,
        number,
        A.actor,
        JSON.stringify(SELLER),
        Number(YESTERDAY.slice(0, 4)),
        YESTERDAY,
      )
    }),
  )
  return { id: invoiceId, number }
}

/** A statement file announced, sent and confirmed: answers its file id. */
async function upload(name: string, content: string | Buffer): Promise<string> {
  const body = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8')
  const announced = await ok('finance', 'POST', '/payments/bank/statements/uploads', { companyId: A.company, originalName: name, sizeBytes: body.length, sha256: createHash('sha256').update(body).digest('hex') }, 201)
  const sent = await app.inject({ method: 'PUT', url: announced.upload.url, headers: announced.upload.headers, payload: body })
  expect(sent.statusCode, sent.body).toBe(200)
  await ok('finance', 'POST', `/files/${announced.file.id}/complete`)
  return announced.file.id
}

const lineOf = async (lineId: string) => (await ok('finance', 'GET', `/payments/bank/lines/${lineId}`)).line

let accountIban = ''
let invoice1 = { id: '', number: '' }
let invoice2 = { id: '', number: '' }
let csvLines: string[] = []

beforeAll(async () => {
  h = await startHarness('payments_bank')
  // The file store's presigned requests run on the real clock (this test's dates are today's).
  h.clock.set(new Date())
  await seedCore({ db: h.database, namespace: NS })
  receivables = await seedReceivables({ db: h.database, namespace: NS })
  bank = await seedBank({ db: h.database, namespace: NS })
  // Every upload and every read of a statement is a call to the (fake) file store: room for this file's many.
  await admin(`UPDATE "IntegrationAccount" SET "rateLimitPerMinute" = 6000, "rateLimitBurst" = 1000 WHERE "tenantId" = $1 AND provider = 'R2'`, [A.tenant])
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database: h.database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null), logger: false },
  )
  await h.database.withScope({ audience: 'office', tenantId: A.tenant, actorId: A.actor }, async (client) => applySystemRoleChanges(client, await systemRoleChanges(client), { now: h.clock.now(), actorId: A.actor }))
  const slug = (await admin<{ slug: string }>('SELECT slug FROM "Tenant" WHERE id = $1', [A.tenant]))[0]!.slug
  const user = await addUser(h, { id: A.tenant, slug } as TestTenant, { email: `owner-${newId().slice(-6)}@example.test`, role: 'owner' })
  const browser = new Browser(h.app)
  const signed = await browser.signIn(slug, user.email, user.password)
  if (signed.body.status !== 'signed_in') throw new Error(`owner sign-in: ${signed.status} ${JSON.stringify(signed.body)}`)
  owner = { browser, secret: await enrolTotp(h, browser), name: (await admin<{ displayName: string }>('SELECT "displayName" FROM "User" WHERE id = $1', [user.id]))[0]!.displayName }
  accountIban = (await admin<{ iban: string }>('SELECT iban FROM "BankAccount" WHERE id = $1', [bank.bankAccountIds.companyA]))[0]!.iban
  invoice1 = await issuedInvoice(100000)
  invoice2 = await issuedInvoice(24590)
}, 240_000)

afterAll(async () => {
  await app?.close()
  await h?.close()
}, 60_000)

const CSV_HEADER = 'Data contabile;Data valuta;Importo;Causale;Ordinante;IBAN ordinante;Riferimento banca'

describe('a CSV statement: upload, dry run, import, the same lines refused (FIN-130)', () => {
  it('the dry run maps the Italian headers and answers NEW and ERROR lines; nothing is written', async () => {
    csvLines = [
      `${dmy(YESTERDAY)};${dmy(YESTERDAY)};1.219,70;Saldo fattura ${invoice1.number};Seed Customer One S.r.l.;${PAYER};BNK-T393-0001`,
      `${dmy(TODAY)};;500,00;Pagamento;Test Walk-in Payer;;BNK-T393-0002`,
      `${dmy(TODAY)};;-12,50;Commissioni bonifico;;;BNK-T393-0003`,
      `;;9,99;Saldo finale;;;`,
    ]
    const fileId = await upload('estratto-conto.csv', [CSV_HEADER, ...csvLines].join('\n'))
    const run = await ok('finance', 'POST', '/payments/bank/statements/dry-run', { fileId, bankAccountId: bank.bankAccountIds.companyA })
    expect(run).toMatchObject({ format: 'CSV', ready: true, account: { id: bank.bankAccountIds.companyA }, counts: { new: 3, duplicate: 0, error: 1 }, totals: { moneyIn: 171970, moneyOut: 1250 }, period: { start: YESTERDAY, end: TODAY } })
    expect(run.mapping.issues).toEqual([])
    expect(run.lines[3]).toMatchObject({ verdict: 'ERROR', problems: [{ code: 'NO_DATE' }] })
    expect((await admin('SELECT id FROM "BankStatement" WHERE "fileId" = $1', [fileId])).length).toBe(0)
    // Lines that cannot be read are imported only when the person says so.
    const unread = await refused('finance', 'POST', '/payments/bank/statements', { fileId, bankAccountId: bank.bankAccountIds.companyA }, 409)
    expect(unread.issues).toEqual([expect.objectContaining({ path: 'import/LINES_UNREADABLE' })])
    const imported = await ok('finance', 'POST', '/payments/bank/statements', { fileId, bankAccountId: bank.bankAccountIds.companyA, skipErrors: true, expectNew: 3 }, 201)
    expect(imported.lineIds).toHaveLength(3)
    expect(imported.suggested).toBeGreaterThan(0)
    const stored = await admin<{ kind: string; retainUntil: Date | null }>('SELECT kind, "retainUntil" FROM "StoredFile" WHERE id = $1', [fileId])
    expect(stored[0]!.kind).toBe('DOCUMENT')
    expect(stored[0]!.retainUntil!.getUTCFullYear()).toBeGreaterThanOrEqual(new Date().getUTCFullYear() + 9)
  })

  it('a later file with a line imported before: DUPLICATE in the dry run, only the new one imported; all duplicates refused', async () => {
    const overlap = [CSV_HEADER, csvLines[0]!, `${dmy(TODAY)};;75,00;Rimborso spese;Test Walk-in Payer;;BNK-T393-0004`].join('\n')
    const fileId = await upload('estratto-conto-2.csv', overlap)
    const run = await ok('finance', 'POST', '/payments/bank/statements/dry-run', { fileId, bankAccountId: bank.bankAccountIds.companyA })
    expect(run.counts).toEqual({ new: 1, duplicate: 1, error: 0 })
    expect(run.lines.map((line: Json) => line.verdict)).toEqual(['DUPLICATE', 'NEW'])
    const changed = await refused('finance', 'POST', '/payments/bank/statements', { fileId, bankAccountId: bank.bankAccountIds.companyA, expectNew: 2 }, 409)
    expect(changed.issues[0].path).toBe('import/CHANGED_SINCE_DRY_RUN')
    await ok('finance', 'POST', '/payments/bank/statements', { fileId, bankAccountId: bank.bankAccountIds.companyA, expectNew: 1 }, 201)
    const again = await upload('estratto-conto-3.csv', overlap)
    const none = await refused('finance', 'POST', '/payments/bank/statements', { fileId: again, bankAccountId: bank.bankAccountIds.companyA }, 409)
    expect(none.issues[0].path).toBe('import/NOTHING_NEW')
    expect((await refused('finance', 'POST', '/payments/bank/statements/dry-run', { fileId }, 409)).issues[0].path).toBe('import/FILE_USED')
  })

  it('camt.053 and OFX pick the account by the file’s IBAN; a sheet without an account chosen is refused', async () => {
    const camt = `<?xml version="1.0" encoding="UTF-8"?><Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.02"><BkToCstmrStmt><GrpHdr><MsgId>T393</MsgId></GrpHdr><Stmt><Id>T393</Id><Acct><Id><IBAN>${accountIban}</IBAN></Id><Ccy>EUR</Ccy></Acct>
<Ntry><Amt Ccy="EUR">33.00</Amt><CdtDbtInd>CRDT</CdtDbtInd><Sts>BOOK</Sts><BookgDt><Dt>${YESTERDAY}</Dt></BookgDt><AcctSvcrRef>CAMT-T393-1</AcctSvcrRef><NtryDtls><TxDtls><RltdPties><Dbtr><Nm>Test Walk-in Payer</Nm></Dbtr></RltdPties><RmtInf><Ustrd>Contributo</Ustrd></RmtInf></TxDtls></NtryDtls></Ntry></Stmt></BkToCstmrStmt></Document>`
    const camtFile = await upload('statement.xml', camt)
    const camtRun = await ok('finance', 'POST', '/payments/bank/statements', { fileId: camtFile }, 201)
    expect(camtRun).toMatchObject({ format: 'CAMT053', fileIban: accountIban, account: { id: bank.bankAccountIds.companyA }, counts: { new: 1 } })
    expect((await admin<{ kind: string }>('SELECT kind FROM "StoredFile" WHERE id = $1', [camtFile]))[0]!.kind).toBe('FISCAL_ARCHIVE')
    const ofx = `OFXHEADER:100\nDATA:OFXSGML\n\n<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><CURDEF>EUR<BANKACCTFROM><ACCTID>${accountIban}</BANKACCTFROM><BANKTRANLIST><STMTTRN><DTPOSTED>${YESTERDAY.replaceAll('-', '')}<TRNAMT>-4.00<FITID>OFX-T393-1<NAME>Test Bank<MEMO>Canone</STMTTRN></BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`
    expect(await ok('finance', 'POST', '/payments/bank/statements', { fileId: await upload('statement.ofx', ofx) }, 201)).toMatchObject({ format: 'OFX', counts: { new: 1 } })
    const sheet = await upload('senza-conto.csv', [CSV_HEADER, `${dmy(TODAY)};;1,00;x;;;BNK-T393-0009`].join('\n'))
    expect((await refused('finance', 'POST', '/payments/bank/statements/dry-run', { fileId: sheet }, 409)).issues[0].path).toBe('import/ACCOUNT_NEEDED')
  })

  it('the first file of an account asks if it is ours: the yes is for who may change the company’s account, with a fresh code; two at once make one', async () => {
    const camt = (iban: string, reference: string, said = '') =>
      `<?xml version="1.0" encoding="UTF-8"?><Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.02"><BkToCstmrStmt><GrpHdr><MsgId>${reference}</MsgId></GrpHdr><Stmt><Id>${reference}</Id><Acct><Id><IBAN>${iban}</IBAN></Id><Ccy>EUR</Ccy>${said}</Acct><Ntry><Amt Ccy="EUR">21.00</Amt><CdtDbtInd>CRDT</CdtDbtInd><Sts>BOOK</Sts><BookgDt><Dt>${YESTERDAY}</Dt></BookgDt><AcctSvcrRef>${reference}</AcctSvcrRef></Ntry></Stmt></BkToCstmrStmt></Document>`
    const accounts = (iban: string) => admin(`SELECT id, holder, "bankName", bic, currency, active FROM "BankAccount" WHERE "companyId" = $1 AND iban = $2`, [A.company, iban])
    const iban = 'GB82WEST12345698765432'
    const fileId = await upload('first.xml', camt(iban, 'CAMT-FIRST-1', '<Ownr><Nm>Made-up Tannery Ltd</Nm></Ownr><Svcr><FinInstnId><BIC>WESTGB22</BIC><Nm>Made-up Bank</Nm></FinInstnId></Svcr>'))
    const run = await ok('finance', 'POST', '/payments/bank/statements/dry-run', { fileId })
    expect(run).toMatchObject({ account: { id: null, iban }, asks: { iban, holder: 'Made-up Tannery Ltd', bankName: 'Made-up Bank', bic: 'WESTGB22' }, counts: { new: 1 } })
    // Customers may be asked to pay to an account of the company: the right to import does not make one, and it is said whom to ask.
    expect(run.asks.mayAdd).toBe(false)
    expect(run.asks.who).toContain(owner.name)
    expect((await refused('finance', 'POST', '/payments/bank/statements', { fileId, expectNew: 1, ourAccount: iban }, 403)).issues[0].path).toBe('import/ACCOUNT_NOT_YOURS_TO_ADD')
    expect(await accounts(iban)).toEqual([])
    const ours = async () => (await callerFor(h.database, systemContext(A.tenant, newId())).withClient((db) => ownAccount(db, A.company, iban)))
    expect(await ours()).toBe(false)
    expect((await asOwner('/payments/bank/statements/dry-run', { fileId })).body.asks).toMatchObject({ mayAdd: true, who: [] })
    const unsaid = await asOwner('/payments/bank/statements', { fileId, expectNew: 1 })
    expect([unsaid.status, unsaid.body.error.issues[0].path]).toEqual([409, 'import/ACCOUNT_TO_CONFIRM'])
    const noCode = await asOwner('/payments/bank/statements', { fileId, expectNew: 1, ourAccount: iban })
    expect([noCode.status, noCode.body.error.issues.map((issue: Json) => issue.path)]).toEqual([403, ['stepUp']])
    expect(await accounts(iban)).toEqual([])
    await stepUp(h, owner.browser, owner.secret)
    const done = await asOwner('/payments/bank/statements', { fileId, expectNew: 1, ourAccount: iban })
    expect(done.status, JSON.stringify(done.body)).toBe(201)
    const imported = done.body
    expect(await ours()).toBe(true)
    const [made] = await accounts(iban)
    expect(made).toMatchObject({ id: imported.account.id, holder: 'Made-up Tannery Ltd', bankName: 'Made-up Bank', bic: 'WESTGB22', currency: 'EUR', active: true })
    expect((await admin(`SELECT count(*)::int AS n FROM "AuditLog" WHERE action = 'payments.bank.addAccount' AND "recordId" = $1`, [made!.id]))[0]!.n).toBe(1)
    // Every Owner hears it: the event with its last four and who said yes (platform/notifications/rules/bank-account).
    expect(await admin(`SELECT payload FROM "OutboxEvent" WHERE type = 'bank_account.added' AND subject = $1`, [made!.id])).toEqual([{ payload: { bankAccountId: made!.id, companyId: expect.any(String), ends: iban.slice(-4), byId: expect.any(String) } }])
    // The next one goes in without a question.
    expect(await ok('finance', 'POST', '/payments/bank/statements/dry-run', { fileId: await upload('second.xml', camt(iban, 'CAMT-FIRST-2')) })).toMatchObject({ account: { id: made!.id }, asks: null })
    // Two people with a first file of the same account in the same moment.
    const other = 'DE89370400440532013000'
    const files = [await upload('a.xml', camt(other, 'CAMT-FIRST-3')), await upload('b.xml', camt(other, 'CAMT-FIRST-4'))]
    const answers = await Promise.all(files.map((id) => asOwner('/payments/bank/statements', { fileId: id, ourAccount: other })))
    // Who is second reads the file again, or finds the account made already and goes in without a question: one account, made once.
    expect(answers.map((answer) => (answer.status === 409 ? answer.body.error.issues[0].path : answer.status)).sort()).toEqual([201, expect.toBeOneOf([201, 'import/CHANGED_SINCE_DRY_RUN'])])
    const both = await accounts(other)
    expect(both).toHaveLength(1)
    expect((await admin(`SELECT count(*)::int AS n FROM "AuditLog" WHERE action = 'payments.bank.addAccount' AND "recordId" = $1`, [both[0]!.id]))[0]!.n).toBe(1)
    // The account of another company of the factory is never made one of this company, whoever presses.
    const [sister] = await admin<{ iban: string }>(`SELECT iban FROM "BankAccount" WHERE "tenantId" = $1 AND "companyId" <> $2 LIMIT 1`, [A.tenant, A.company])
    const theirs = await upload('sister.xml', camt(sister!.iban, 'CAMT-FIRST-5'))
    const wrong = await asOwner('/payments/bank/statements/dry-run', { fileId: theirs })
    expect([wrong.status, wrong.body.error.issues[0].path]).toEqual([409, 'import/ACCOUNT_OF_ANOTHER_COMPANY'])
  })

  it('refusals: importing needs payments.bank.import; amounts travel only with the price grain', async () => {
    await refused('viewer', 'POST', '/payments/bank/statements/dry-run', { fileId: newId() }, 403)
    const tiles = await ok('blind', 'GET', `/payments/bank/lines/counts?companyId=${A.company}`)
    expect(tiles.toMatch).toBeGreaterThan(0)
    const { lines } = await ok('blind', 'GET', `/payments/bank/lines?companyId=${A.company}&limit=5`)
    expect(lines[0].amount).toBeUndefined()
  })

  it('N33: the filter bar narrows the lines, a statement and the tiles; a payer is a name; an amount is the size of the line and needs the price grain', async () => {
    const read = async (f: string, session = 'finance') => (await ok(session, 'GET', `/payments/bank/lines?companyId=${A.company}&view=ALL&limit=200&f=${encodeURIComponent(f)}`)).lines
    const payers = (await ok('finance', 'GET', `/list-filters/finance.bank.lines/payer?q=walk-in`)).choices
    expect(payers).toEqual([{ value: expect.any(String), label: 'Test Walk-in Payer' }])
    const walkIn = await read(`payer:${payers[0].value};direction:IN;booked:last-30-days;amount>=3300;amount<=3300`)
    expect(walkIn.map((line: Json) => line.bankReference)).toEqual(['CAMT-T393-1'])
    expect((await read('amount>=400;amount<=400;direction:OUT')).map((line: Json) => line.bankReference)).toEqual(['OFX-T393-1'])
    expect(await read(`payer:${payers[0].value};direction:OUT`)).toEqual([])
    const statement = async (f: string) => (await ok('finance', 'GET', `/payments/bank/statements/${walkIn[0].statementId}?f=${encodeURIComponent(f)}`)).lines
    expect(await statement('direction:IN')).toHaveLength(1)
    expect(await statement('direction:OUT')).toEqual([])
    expect((await ok('finance', 'GET', `/payments/bank/lines/counts?companyId=${A.company}&f=${encodeURIComponent(`payer:${payers[0].value};amount>=3300;amount<=3300`)}`)).toMatch).toBe(1)
    expect((await call('blind', 'GET', `/payments/bank/lines?companyId=${A.company}&f=${encodeURIComponent('amount>=1')}`)).statusCode).toBe(403)
  })
})

describe('matching with how sure and why, the unapplied queue, write-offs (FIN-132, FIN-117, FIN-119)', () => {
  let lineId = ''
  let matchId = ''
  let paymentId = ''

  // gh-c wall sweep (lead 43, 12-07; WS-PA-1, WS-PA-2): a bank line is the company's money before it is matched — every customer's —
  // and every bank read refuses a person limited to some. Matching, accepting (one or many) and the suggestions' refresh wrote on it
  // with the match's own customer checked only. Now they need every party too: 403 in the every-party words; nothing is written.
  it('a person limited to the customer P1 neither matches, accepts nor refreshes: 403 in the every-party words, the line untouched', async () => {
    const line = (await admin<{ id: string }>('SELECT id FROM "BankLine" WHERE "bankReference" = $1', ['BNK-T393-0001']))[0]!.id
    const best = (await lineOf(line)).suggestions[0]
    const inWords = async (url: string, payload: unknown) => {
      const response = await call('kept', 'POST', url, payload)
      expect(response.statusCode, response.body).toBe(403)
      expect(response.json().error.message).toBe(EVERY_PARTY_WORDS.en)
    }
    await inWords(`/payments/bank/matches/${best.id}/accept`, { version: best.version })
    await inWords('/payments/bank/matches/accept', { companyId: A.company, matches: [{ matchId: best.id, version: best.version }] })
    await inWords(`/payments/bank/lines/${line}/match`, { partyId: A.P1, items: [{ invoiceId: invoice1.id }] })
    await inWords('/payments/bank/suggestions/refresh', { companyId: A.company })
    expect((await lineOf(line)).state).toBe('TO_MATCH')
    expect(await admin(`SELECT id FROM "Payment" WHERE "externalRef" = 'BNK-T393-0001'`)).toEqual([])
  })

  it('the line quoting the invoice 0.30 short is a HIGH suggestion; accepting it records, places and writes off 0.30', async () => {
    lineId = (await admin<{ id: string }>('SELECT id FROM "BankLine" WHERE "bankReference" = $1', ['BNK-T393-0001']))[0]!.id
    const line = await lineOf(lineId)
    expect(line.state).toBe('TO_MATCH')
    const best = line.suggestions[0]
    expect(best).toMatchObject({ confidence: 'HIGH', partyId: A.P1, items: [{ id: invoice1.id, openAmount: 122000 }], difference: { kind: 'UNDERPAYMENT', amount: 30, writable: true } })
    expect(best.reasons.map((reason: Json) => reason.code)).toEqual(['AMOUNT_WITHIN_TOLERANCE', 'NUMBER_IN_REFERENCE', 'IBAN_KNOWN', 'NAME_MATCHES'])
    expect(best.reasons[1].words).toBe('number in the reference')
    // Recording a payment needs payments.record.
    await refused('matcher', 'POST', `/payments/bank/matches/${best.id}/accept`, { version: best.version }, 403)
    const accepted = await ok('finance', 'POST', `/payments/bank/matches/${best.id}/accept`, { version: best.version, writeOff: { reason: 'ROUNDING' } })
    expect(accepted).toMatchObject({ recorded: true })
    matchId = best.id
    paymentId = accepted.paymentId
    const payment = (await ok('finance', 'GET', `/payments/${paymentId}`)).payment
    expect(payment).toMatchObject({ amount: 121970, externalRef: 'BNK-T393-0001', receivedOn: YESTERDAY, allocated: 121970, unallocated: 0 })
    const open = await ok('finance', 'GET', `/payments/open-items?companyId=${A.company}&partyId=${A.P1}`)
    expect(open.items.find((item: Json) => item.id === invoice1.id)).toBeUndefined()
    const writeOffs = await ok('finance', 'GET', `/payments/${paymentId}/write-offs`)
    expect(writeOffs.writeOffs).toEqual([expect.objectContaining({ kind: 'UNDERPAYMENT', amount: 30, reason: 'ROUNDING', toleranceAmount: 100 })])
    const tab = await ok('finance', 'GET', `/payments/${paymentId}/bank-line`)
    expect(tab).toMatchObject({ recordedByHand: false, line: { id: lineId, counterpartyIban: PAYER, match: { confidence: 'HIGH' } } })
    expect((await lineOf(lineId)).state).toBe('MATCHED')
  })

  it('a person’s own choice places 500.00 on a 300.00 invoice; the 200.00 left waits in the unapplied queue and is over the tolerance', async () => {
    const walkIn = (await admin<{ id: string }>('SELECT id FROM "BankLine" WHERE "bankReference" = $1', ['BNK-T393-0002']))[0]!.id
    const chosen = await ok('finance', 'POST', `/payments/bank/lines/${walkIn}/match`, { partyId: A.P1, items: [{ invoiceId: invoice2.id }] }, 201)
    expect(chosen.recorded).toBe(true)
    const match = (await lineOf(walkIn)).accepted
    expect(match.chosenByPerson).toBe(true)
    expect(match.reasons.map((reason: Json) => reason.code)).toContain('CHOSEN_BY_PERSON')
    const queue = await ok('finance', 'GET', `/payments/unapplied?companyId=${A.company}`)
    const waiting = queue.payments.find((entry: Json) => entry.id === chosen.paymentId)
    expect(waiting).toMatchObject({ unplacedAmount: 20000, writeOffWithinTolerance: false, bankLine: { id: walkIn } })
    expect(queue.totals.count).toBeGreaterThan(0)
    // N33: the filter bar narrows the queue and its totals before the page is cut; a person of some customers has only their choices.
    const bar = async (term: string, session = 'finance') => ok(session, 'GET', `/payments/unapplied?companyId=${A.company}&limit=1&f=${encodeURIComponent(term)}`)
    expect(await bar('writeOff:yes')).toMatchObject({ totals: { count: queue.payments.filter((entry: Json) => entry.writeOffWithinTolerance).length } })
    const exact = await bar(`customer:${A.P1};notPlaced>=20000;notPlaced<=20000`)
    expect(exact.totals.count).toBe(queue.payments.filter((entry: Json) => entry.partyId === A.P1 && entry.unplacedAmount === 20000).length)
    expect(exact.payments).toHaveLength(1)
    const choices = (await ok('kept', 'GET', '/list-filters/finance.payments.not-placed/customer')).choices.map((choice: Json) => choice.value)
    expect(choices.every((value: string) => value === A.P1)).toBe(true)
    const over = await refused('finance', 'POST', `/payments/${chosen.paymentId}/write-offs`, { kind: 'OVERPAYMENT', reason: 'OTHER', note: 'Test' }, 409)
    expect(over.issues[0].path).toBe('writeOff/OVER_TOLERANCE')
    // 42.00 too much of a payment by hand: with the most the Owner may set it is closed, seen under who did it, and taken back again.
    expect((await ok('finance', 'GET', `/payments/write-offs/tolerance?companyId=${A.company}`)).inForce).toEqual({ amount: 100, source: 'TENANT' })
    await admin(`UPDATE "ReceivablesSettings" SET "writeOffToleranceAmount" = 5000 WHERE "tenantId" = $1 AND "companyId" IS NULL`, [A.tenant])
    const loose = newId()
    await admin(`INSERT INTO "Payment" (id, "tenantId", "companyId", "partyId", amount, currency, "receivedOn", "externalRef") VALUES ($1, $2, $3, $4, 4200, 'EUR', $5, 'TEST-LOOSE-42')`, [loose, A.tenant, A.company, A.P1, YESTERDAY])
    const month = async (session = 'finance') => ok(session, 'GET', `/payments/write-offs/month?companyId=${A.company}`)
    const before = await month()
    const written = await ok('finance', 'POST', `/payments/${loose}/write-offs`, { kind: 'OVERPAYMENT', reason: 'OTHER', note: 'Test: kept as agreed' }, 201)
    expect(written.amount).toBe(4200)
    expect((await ok('finance', 'GET', `/payments/unapplied?companyId=${A.company}`)).payments.some((entry: Json) => entry.id === loose)).toBe(false)
    const after = await month()
    const sum = (answer: Json) => answer.people.flatMap((row: Json) => row.sums).reduce((total: Json, row: Json) => ({ short: total.short + row.short, over: total.over + row.over }), { short: 0, over: 0 })
    expect(sum(after)).toEqual({ short: sum(before).short, over: sum(before).over + 4200 })
    // Of the customers a reader works for: these are one customer's, nobody else's.
    expect(sum(await month('kept'))).toEqual(sum(after))
    expect((await month('elsewhere')).people).toEqual([])
    // The write-off of the bank's line above is there too: 0.30 too little, given up.
    expect(sum(after).short).toBeGreaterThanOrEqual(30)
    expect(after.people.every((row: Json) => row.person.id && row.count > 0)).toBe(true)
    await ok('finance', 'POST', `/payments/${loose}/write-offs/${written.writeOffId}/reverse`, { note: 'Test: refund instead' })
    expect(sum(await month())).toEqual(sum(before))
    expect((await ok('finance', 'GET', `/payments/unapplied?companyId=${A.company}`)).payments.some((entry: Json) => entry.id === loose)).toBe(true)
    await admin(`UPDATE "ReceivablesSettings" SET "writeOffToleranceAmount" = 100 WHERE "tenantId" = $1 AND "companyId" IS NULL`, [A.tenant])
  })

  it('the bank kept 0.60: money written down with the tick closes its invoice, everywhere; taken back, it is open again', async () => {
    const invoice = await issuedInvoice(10_000)
    const read = async () => (await ok('finance', 'GET', `/invoicing/invoices/${invoice.id}`)).invoice
    const listed = async () => (await ok('finance', 'GET', `/invoicing/invoices?partyId=${A.P1}&limit=100`)).invoices.find((row: Json) => row.id === invoice.id)
    const asked = async () => (await ok('finance', 'GET', `/payments/open-items?companyId=${A.company}&partyId=${A.P1}`)).items.find((row: Json) => row.id === invoice.id)
    expect((await ok('finance', 'GET', `/payments/open-items?companyId=${A.company}&partyId=${A.P1}`)).closeWithin).toBe(100)
    const money = (amount: number, reference: string) => ({ companyId: A.company, partyId: A.P1, amount, currency: 'EUR', receivedOn: YESTERDAY, externalRef: reference, notTheSame: true, closeShort: true, allocations: [{ invoiceId: invoice.id, amount }] })
    // Two euros are more than the company's limit, and nothing missing is nothing to close: then nothing is written at all.
    for (const [amount, code] of [[12_000, 'OVER_TOLERANCE'], [12_200, 'NOTHING_LEFT']] as const) expect((await refused('finance', 'POST', '/payments', money(amount, `TEST-SHORT-${amount}`), 409)).issues[0].path).toBe(`writeOff/${code}`)
    expect((await asked()).openAmount).toBe(12_200)
    const { payment } = await ok('finance', 'POST', '/payments', money(12_140, 'TEST-SHORT-1'), 201)
    expect(await read()).toMatchObject({ paidAmount: 12_140, writtenOffAmount: 60, openAmount: 0, refundDueAmount: 0 })
    expect(await listed()).toMatchObject({ paidAmount: 12_140, openAmount: 0 })
    expect(await asked()).toBeUndefined()
    await ok('finance', 'POST', `/payments/${payment.id}/take-back`, { reason: 'Test: of another customer' })
    expect(await read()).toMatchObject({ paidAmount: 0, writtenOffAmount: 0, openAmount: 12_200 })
  })

  it('money out: the seeded suggestion of the supplier invoice is accepted without a payment', async () => {
    const line = await lineOf(bank.lineIds.toP2)
    const suggestion = line.suggestions.find((entry: Json) => entry.supplierInvoiceId === bank.supplierInvoiceId)
    expect(suggestion).toBeDefined()
    const accepted = await ok('finance', 'POST', `/payments/bank/matches/${suggestion.id}/accept`, { version: suggestion.version })
    expect(accepted).toMatchObject({ recorded: false, paymentId: null })
    expect((await lineOf(bank.lineIds.toP2)).state).toBe('MATCHED')
  })

  it('a wrong acceptance taken back: its write-off and allocation reversed, the payment voided, the line to match again', async () => {
    const before = (await lineOf(lineId)).accepted
    const reversed = await ok('finance', 'POST', `/payments/bank/matches/${matchId}/reverse`, { version: before.version, reason: 'Test: the wrong customer' })
    expect(reversed).toMatchObject({ voided: true, paymentId })
    expect((await ok('finance', 'GET', `/payments/${paymentId}`)).payment.status).toBe('VOIDED')
    const sums = await admin<{ sum: string }>('SELECT sum(amount)::text AS sum FROM "PaymentWriteOff" WHERE "paymentId" = $1', [paymentId])
    expect(sums[0]!.sum).toBe('0')
    const line = await lineOf(lineId)
    expect(line.state).toBe('TO_MATCH')
    expect(line.reversed).toEqual([expect.objectContaining({ id: matchId, reverseReason: 'Test: the wrong customer' })])
    expect(line.suggestions[0]).toMatchObject({ confidence: 'HIGH', items: [{ id: invoice1.id }] })
    await refused('finance', 'POST', `/payments/bank/matches/${matchId}/reverse`, { version: before.version + 1, reason: 'again' }, 409)
  })

  it('a payment typed by hand pays the invoice: the worker’s look again drops the suggestion naming it', async () => {
    await ok('finance', 'POST', '/payments', { companyId: A.company, partyId: A.P1, amount: 122000, receivedOn: TODAY, externalRef: 'TRN-T393-HAND-1', allocations: [{ invoiceId: invoice1.id }] }, 201)
    const handler = suggestionHandlers()[0]!
    const envelope = { eventId: newId(), type: 'payment.allocated', version: 1, tenantId: A.tenant, companyId: A.company, payload: {} } as never
    await handler.handle(envelope, { caller: callerFor(h.database, systemContext(A.tenant, newId())), attempt: 1 } as never)
    const line = await lineOf(lineId)
    expect(line.suggestions.some((entry: Json) => entry.items.some((item: Json) => item.id === invoice1.id))).toBe(false)
    const tiles = await ok('finance', 'GET', `/payments/bank/lines/counts?companyId=${A.company}`)
    expect(tiles).toMatchObject({ oldAfterDays: 7, lastStatementOn: TODAY })
  })
})

describe("a supplier's invoice that the bank paid already", () => {
  const invoiceId = () => bank.supplierInvoiceId
  const row = async (session = 'payer') => (await ok(session, 'GET', `/payables/to-pay?companyId=${A.company}`)).rows.find((entry: Json) => entry.id === invoiceId())
  const matches = () => admin<{ id: string; accepted: boolean; reversed: boolean }>(`SELECT id, "acceptedAt" IS NOT NULL AS accepted, "reversedAt" IS NOT NULL AS reversed FROM "BankMatch" WHERE "supplierInvoiceId" = $1 ORDER BY "createdAt", id`, [invoiceId()])
  const invoice = async () => (await admin<{ status: string; paidOn: string | null; paymentRef: string | null; version: number }>(`SELECT status::text AS status, "paidOn"::text AS "paidOn", "paymentRef", version FROM "SupplierInvoice" WHERE id = $1`, [invoiceId()]))[0]!
  const pay = async (over: Json = {}) => (await ok('payer', 'POST', '/payables/invoices/pay', { items: [{ id: invoiceId(), version: (await invoice()).version }], paidOn: TODAY, ...over })).results[0]
  const back = async (over: Json = {}) => (await ok('payer', 'POST', '/payables/invoices/take-back', { items: [{ id: invoiceId(), version: (await invoice()).version }], reason: 'Made-up: not this one', ...over })).results[0]

  it('is said beside it, before its yes too; the list of the week leaves it out by itself', async () => {
    // A person accepted the line before (above): said so, then taken back.
    const before = (await row()).bankSays
    expect(before).toMatchObject({ accepted: true, fits: true })
    const [version] = await admin<{ version: number }>('SELECT version FROM "BankMatch" WHERE id = $1', [before.matchId])
    await ok('payer', 'POST', `/payments/bank/matches/${before.matchId}/reverse`, { version: version!.version, reason: 'Made-up: look again' })
    // Its difference is not taken yet: the bank's word stands there all the same.
    expect(await row()).toMatchObject({ state: 'DIFFERENT', bankSays: { day: expect.any(String), amount: 56913, accepted: false, fits: true, may: true } })
    expect((await row('teller')).bankSays).toMatchObject({ amount: 56913, may: false })
    // The difference is taken and somebody else said yes.
    await admin('ALTER TABLE "SupplierInvoiceMatch" DISABLE TRIGGER USER')
    await admin(`UPDATE "SupplierInvoiceMatch" SET "acceptedAt" = now(), "acceptedById" = $2, "acceptNote" = 'Made-up: agreed' WHERE "invoiceId" = $1`, [invoiceId(), newId()])
    await admin('ALTER TABLE "SupplierInvoiceMatch" ENABLE TRIGGER USER')
    await admin('ALTER TABLE "SupplierInvoice" DISABLE TRIGGER USER')
    await admin(`UPDATE "SupplierInvoice" SET status = 'APPROVED', "approvedAt" = now(), "approvedById" = $2, "matchStatus" = 'MATCHED', "dueDate" = NULL WHERE id = $1`, [invoiceId(), newId()])
    await admin('ALTER TABLE "SupplierInvoice" ENABLE TRIGGER USER')
    expect(await row()).toMatchObject({ state: 'RIGHT', bankSays: { fits: true } })
    const { proposal } = await ok('payer', 'GET', `/payables/proposals/${bank.proposalId}`)
    expect(proposal.lines[0]).toMatchObject({ bankPaidOn: (await row()).bankSays.day })
    const { items } = await ok('payer', 'GET', `/payables/proposals/candidates?companyId=${A.company}&weekStart=2026-11-23`)
    expect(items.find((entry: Json) => entry.invoiceId === invoiceId())).toMatchObject({ bankPaidOn: (await row()).bankSays.day })
  })

  it('is not paid a second time without a word; another payment is said to be another one', async () => {
    const no = await pay()
    expect(no).toMatchObject({ paid: false, refusals: [{ code: 'BANK_SAYS_PAID' }] })
    expect((await invoice()).status).toBe('APPROVED')
    expect(await pay({ bankOther: true })).toMatchObject({ paid: true })
    expect(await invoice()).toMatchObject({ status: 'PAID', paidOn: TODAY })
    expect((await matches()).filter((match) => !match.reversed).map((match) => match.accepted)).toEqual([false])
    expect(await back()).toMatchObject({ takenBack: true })
  })

  it('"it is this one": one press, the day and the words of the bank; Undo takes both back, and the line is to match again', async () => {
    const { bankSays, version } = await row()
    expect((await refused('teller', 'POST', `/payables/invoices/${invoiceId()}/pay-from-bank`, { version, matchId: bankSays.matchId }, 403)).code).toBe('forbidden')
    expect(await invoice()).toMatchObject({ status: 'APPROVED', paidOn: null })
    expect((await refused('payer', 'POST', `/payables/invoices/${invoiceId()}/pay-from-bank`, { version, matchId: newId() }, 409)).issues[0].path).toBe('refusal/BANK_LINE_CHANGED')
    const paid = (await ok('payer', 'POST', `/payables/invoices/${invoiceId()}/pay-from-bank`, { version, matchId: bankSays.matchId })).invoice
    expect(paid).toMatchObject({ status: 'PAID' })
    expect(await invoice()).toMatchObject({ status: 'PAID', paidOn: bankSays.day, paymentRef: 'SEED-BNK-0005' })
    expect((await matches()).filter((match) => !match.reversed)).toEqual([{ id: bankSays.matchId, accepted: true, reversed: false }])
    const list = await ok('payer', 'GET', `/payables/to-pay?companyId=${A.company}`)
    expect(list.paid.find((entry: Json) => entry.id === invoiceId())).toMatchObject({ byBank: true, paidOn: bankSays.day })
    // Without the bank's line it stays paid; with it both go back, and the line finds its invoice again.
    expect(await back()).toMatchObject({ takenBack: false, refusals: [{ code: 'BANK_LINE' }] })
    expect(await back({ bankLine: true })).toMatchObject({ takenBack: true })
    expect(await invoice()).toMatchObject({ status: 'APPROVED', paidOn: null })
    expect((await matches()).filter((match) => !match.reversed).map((match) => match.accepted)).toEqual([false])
    expect(await row()).toMatchObject({ bankSays: { accepted: false, fits: true } })
  })

  it('the bank paid the whole while a credit note of the supplier waits for its invoice: it is paid whole, and the credit note stays open', async () => {
    const credit = newId()
    await admin('ALTER TABLE "SupplierInvoice" DISABLE TRIGGER USER')
    await admin(
      `INSERT INTO "SupplierInvoice" SELECT (jsonb_populate_record(NULL::"SupplierInvoice", to_jsonb(i) || jsonb_build_object('id', $2::text, 'number', 'T-CREDIT-1', 'kind', 'CREDIT_NOTE', 'status', 'RECEIVED', 'grossTotal', 5000, 'netTotal', 4098, 'vatTotal', 902, 'withholdingAmount', NULL, 'approvedAt', NULL, 'approvedById', NULL, 'xmlFileId', NULL, 'pdfFileId', NULL, 'sdiFileId', NULL, 'sdiIdentifier', NULL))).* FROM "SupplierInvoice" i WHERE i.id = $1`,
      [invoiceId(), credit],
    )
    await admin('ALTER TABLE "SupplierInvoice" ENABLE TRIGGER USER')
    const { bankSays, version } = await row()
    expect(bankSays).toMatchObject({ amount: 56913, fits: true })
    expect((await ok('payer', 'POST', `/payables/invoices/${invoiceId()}/pay-from-bank`, { version, matchId: bankSays.matchId })).invoice).toMatchObject({ status: 'PAID' })
    expect(await admin(`SELECT status::text AS status, "paidOn" FROM "SupplierInvoice" WHERE id = $1`, [credit])).toEqual([{ status: 'RECEIVED', paidOn: null }])
    expect(await back({ bankLine: true })).toMatchObject({ takenBack: true })
    await admin('ALTER TABLE "SupplierInvoice" DISABLE TRIGGER USER')
    await admin(`DELETE FROM "SupplierInvoice" WHERE id = $1`, [credit])
    await admin('ALTER TABLE "SupplierInvoice" ENABLE TRIGGER USER')
  })

  it('accepted in Bank by who does not pay suppliers: the invoice stays, says what the bank paid, and is written on that day without a question', async () => {
    const { bankSays } = await row()
    const said = await ok('watcher', 'POST', `/payments/bank/matches/${bankSays.matchId}/accept`, { version: (await admin<{ version: number }>('SELECT version FROM "BankMatch" WHERE id = $1', [bankSays.matchId]))[0]!.version })
    expect(said).toMatchObject({ suppliers: [{ did: 'NO_RIGHT' }], recorded: false })
    expect(await invoice()).toMatchObject({ status: 'APPROVED' })
    expect((await row()).bankSays).toMatchObject({ accepted: true, day: bankSays.day })
    expect(await pay()).toMatchObject({ paid: false, refusals: [{ code: 'BANK_SAYS_PAID' }] })
    expect(await pay({ paidOn: bankSays.day })).toMatchObject({ paid: true })
    expect(await back({ bankLine: true })).toMatchObject({ takenBack: true })
  })

  it('accepted in Bank by who pays suppliers: it is paid with it, on the bank’s day and with its words; taken back there, both go back', async () => {
    const { bankSays } = await row()
    const [match] = await admin<{ version: number }>('SELECT version FROM "BankMatch" WHERE id = $1', [bankSays.matchId])
    await refused('payer', 'POST', `/payments/bank/matches/${bankSays.matchId}/accept`, { version: match!.version + 7 }, 409)
    const said = await ok('payer', 'POST', `/payments/bank/matches/${bankSays.matchId}/accept`, { version: match!.version })
    expect(said).toMatchObject({ suppliers: [{ did: 'PAID' }], recorded: false, version: match!.version + 1 })
    expect(await invoice()).toMatchObject({ status: 'PAID', paidOn: bankSays.day, paymentRef: 'SEED-BNK-0005' })
    expect(await row()).toBeUndefined()
    // Who does not pay suppliers does not take a payment back.
    expect((await refused('watcher', 'POST', `/payments/bank/matches/${bankSays.matchId}/reverse`, { version: said.version, reason: 'Made-up: not this one' }, 409)).issues[0].path).toBe('refusal/PAID_A_SUPPLIER')
    expect(await invoice()).toMatchObject({ status: 'PAID' })
    expect(await ok('payer', 'POST', `/payments/bank/matches/${bankSays.matchId}/reverse`, { version: said.version, reason: 'Made-up: not this one' })).toMatchObject({ unpaid: true })
    expect(await invoice()).toMatchObject({ status: 'APPROVED', paidOn: null, paymentRef: null })
    expect((await row()).bankSays).toMatchObject({ accepted: false, fits: true })
  })

  it('accepted before its yes: matched, not paid; the page says what the bank paid, and after the yes one press pays it', async () => {
    const { bankSays } = await row()
    const status = async (to: string) => {
      await admin('ALTER TABLE "SupplierInvoice" DISABLE TRIGGER USER')
      await admin(`UPDATE "SupplierInvoice" SET status = $2::"SupplierInvoiceStatus", "approvedAt" = CASE WHEN $2 = 'APPROVED' THEN now() END, "approvedById" = CASE WHEN $2 = 'APPROVED' THEN $3::uuid END WHERE id = $1`, [invoiceId(), to, newId()])
      await admin('ALTER TABLE "SupplierInvoice" ENABLE TRIGGER USER')
    }
    await status('RECEIVED')
    const [match] = await admin<{ version: number }>('SELECT version FROM "BankMatch" WHERE id = $1', [bankSays.matchId])
    expect(await ok('payer', 'POST', `/payments/bank/matches/${bankSays.matchId}/accept`, { version: match!.version })).toMatchObject({ suppliers: [{ did: 'WAITS_YES' }] })
    expect((await row()).bankSays).toMatchObject({ accepted: true, fits: true })
    await status('APPROVED')
    expect(await pay()).toMatchObject({ paid: false, refusals: [{ code: 'BANK_SAYS_PAID' }] })
    const { version } = await row()
    expect((await ok('payer', 'POST', `/payables/invoices/${invoiceId()}/pay-from-bank`, { version, matchId: bankSays.matchId })).invoice).toMatchObject({ status: 'PAID' })
    expect(await back({ bankLine: true })).toMatchObject({ takenBack: true })
  })

  it('another amount than the invoice asks is never taken without a word, and never among the sure ones; said so, the invoice stays to pay', async () => {
    await ok('both', 'POST', '/payments/bank/statements', { fileId: await upload('due-fatture.csv', [CSV_HEADER, `${dmy(YESTERDAY)};${dmy(YESTERDAY)};-624,03;Pagamento fatture 2026/0412 e 2026/0415;Seed Supplier;;T-TWO-1`].join('\n')), bankAccountId: bank.bankAccountIds.companyA }, 201)
    const [line] = await admin<{ id: string }>(`SELECT id FROM "BankLine" WHERE "bankReference" = 'T-TWO-1'`)
    const [suggestion] = ((await ok('both', 'GET', `/payments/bank/lines/${line!.id}`)).line.suggestions as Json[]).filter((match) => match.supplierInvoiceId === invoiceId())
    expect(suggestion).toMatchObject({ confidence: expect.not.stringMatching('HIGH'), beside: 'MORE' })
    const accept = (over: Json = {}) => [`/payments/bank/matches/${suggestion!.id}/accept`, { version: suggestion!.version, ...over }] as const
    expect((await refused('both', 'POST', ...accept(), 409)).issues[0].path).toBe('refusal/BANK_PAID_MORE')
    expect((await refused('both', 'POST', '/payments/bank/matches/accept', { companyId: A.company, matches: [{ matchId: suggestion!.id, version: suggestion!.version }] }, 409)).issues[0].path).toBe('refusal/BANK_PAID_MORE')
    expect((await refused('both', 'POST', `/payments/bank/lines/${line!.id}/match`, { partyId: suggestion!.partyId, supplierInvoiceId: invoiceId() }, 409)).issues[0].path).toBe('refusal/BANK_PAID_MORE')
    const said = await ok('both', 'POST', ...accept({ allTheSame: true }))
    expect(said).toMatchObject({ suppliers: [{ did: 'AMOUNT' }] })
    expect(await invoice()).toMatchObject({ status: 'APPROVED' })
    expect(await ok('both', 'POST', `/payments/bank/matches/${suggestion!.id}/reverse`, { version: said.version, reason: 'Made-up: two invoices' })).toMatchObject({ unpaid: false })
  })

  it('"accept all": three customers and two suppliers in one press; nothing of it is left to pay, and one way back brings all of it back', async () => {
    const second = newId()
    await admin('ALTER TABLE "SupplierInvoice" DISABLE TRIGGER USER')
    await admin(
      `INSERT INTO "SupplierInvoice" SELECT (jsonb_populate_record(NULL::"SupplierInvoice", to_jsonb(i) || jsonb_build_object('id', $2::text, 'number', 'T-ALL-117', 'grossTotal', 120000, 'netTotal', 98361, 'vatTotal', 21639, 'withholdingAmount', NULL, 'sdiIdentifier', 'T-ALL-SDI-1'))).* FROM "SupplierInvoice" i WHERE i.id = $1`,
      [invoiceId(), second],
    )
    await admin('ALTER TABLE "SupplierInvoice" ENABLE TRIGGER USER')
    const customers = [await issuedInvoice(11000), await issuedInvoice(12000), await issuedInvoice(13000)]
    const gross = async (id: string) => Number((await admin<{ gross: number }>('SELECT "grossTotal" AS gross FROM "Invoice" WHERE id = $1', [id]))[0]!.gross)
    const euro = (cents: number) => `${Math.trunc(cents / 100)},${String(cents % 100).padStart(2, '0')}`
    const lines = [`${dmy(YESTERDAY)};${dmy(YESTERDAY)};-1200,00;Pagamento fattura T-ALL-117;;;T-ALL-OUT-2`]
    for (const [index, customer] of customers.entries()) lines.push(`${dmy(YESTERDAY)};${dmy(YESTERDAY)};${euro(await gross(customer.id))};Saldo fattura ${customer.number};Seed Customer One S.r.l.;${PAYER};T-ALL-IN-${index}`)
    await ok('both', 'POST', '/payments/bank/statements', { fileId: await upload('tutti.csv', [CSV_HEADER, ...lines].join('\n')), bankAccountId: bank.bankAccountIds.companyA }, 201)
    const suggested = await admin<{ id: string; version: number; supplier: string | null }>(
      `SELECT m.id, m.version, m."supplierInvoiceId" AS supplier FROM "BankMatch" m JOIN "BankLine" l ON l.id = m."bankLineId" WHERE m."acceptedAt" IS NULL AND m.confidence = 'HIGH' AND (l."bankReference" LIKE 'T-ALL-%' OR m."supplierInvoiceId" = $1) ORDER BY m.id`,
      [invoiceId()],
    )
    expect(suggested).toHaveLength(5)
    expect(suggested.filter((match) => match.supplier !== null)).toHaveLength(2)
    const { accepted } = await ok('both', 'POST', '/payments/bank/matches/accept', { companyId: A.company, matches: suggested.map(({ id: matchId, version }) => ({ matchId, version })) })
    expect(accepted.map((entry: Json) => entry.suppliers.map((supplier: Json) => supplier.did).join()).sort()).toEqual(['', '', '', 'PAID', 'PAID'])
    expect(accepted.filter((entry: Json) => entry.recorded)).toHaveLength(3)
    const paidNow = () => admin<{ status: string; day: string | null }>(`SELECT status::text AS status, "paidOn"::text AS day FROM "SupplierInvoice" WHERE id = ANY($1::uuid[]) ORDER BY number`, [[invoiceId(), second]])
    expect((await paidNow()).map((entry) => entry.status)).toEqual(['PAID', 'PAID'])
    expect((await paidNow()).map((entry) => entry.day)).toContain(YESTERDAY)
    const toPay = (await ok('payer', 'GET', `/payables/to-pay?companyId=${A.company}`)).rows.map((entry: Json) => entry.id)
    for (const id of [invoiceId(), second]) expect(toPay).not.toContain(id)
    // One Undo: each line goes back, and with it what it paid.
    for (const entry of accepted as Json[]) await ok('both', 'POST', `/payments/bank/matches/${entry.matchId}/reverse`, { version: entry.version, reason: 'Made-up: taken back at once' })
    expect((await paidNow()).map((entry) => entry.status)).toEqual(['APPROVED', 'APPROVED'])
    for (const customer of customers) expect(Number((await admin<{ sum: string | null }>('SELECT sum(amount)::text AS sum FROM "PaymentAllocation" WHERE "invoiceId" = $1', [customer.id]))[0]!.sum)).toBe(0)

    // A supplier's line never stops the customers' money. In the week's list with its yes: accepted, said paid there. In a closed month: left out, by name.
    const again = async () => (await admin<{ id: string; version: number; supplier: string | null }>(
      `SELECT m.id, m.version, m."supplierInvoiceId" AS supplier FROM "BankMatch" m JOIN "BankLine" l ON l.id = m."bankLineId" WHERE m."acceptedAt" IS NULL AND m.confidence = 'HIGH' AND (l."bankReference" LIKE 'T-ALL-%') ORDER BY m.id`,
    )).map(({ id: matchId, version, supplier }) => ({ matchId, version, supplier }))
    const press = async () => ok('both', 'POST', '/payments/bank/matches/accept', { companyId: A.company, matches: (await again()).map(({ matchId, version }) => ({ matchId, version })) })
    const undo = async (rows: Json[]) => { for (const entry of rows) await ok('both', 'POST', `/payments/bank/matches/${entry.matchId}/reverse`, { version: entry.version, reason: 'Made-up: taken back at once' }) }
    const proposal = newId()
    await admin('ALTER TABLE "PaymentProposal" DISABLE TRIGGER USER')
    await admin('ALTER TABLE "PaymentProposalLine" DISABLE TRIGGER USER')
    await admin(`INSERT INTO "PaymentProposal" SELECT (jsonb_populate_record(NULL::"PaymentProposal", to_jsonb(p) || jsonb_build_object('id', $2::text, 'status', 'APPROVED', 'weekStart', '2030-01-07', 'approvedAt', now(), 'approvedById', $3::text))).* FROM "PaymentProposal" p WHERE p.id = $1`, [bank.proposalId, proposal, newId()])
    await admin(`INSERT INTO "PaymentProposalLine" (id, "tenantId", "companyId", "proposalId", "partyId", "supplierInvoiceId", amount) SELECT $1, "tenantId", "companyId", $2, "partyId", id, 120000 FROM "SupplierInvoice" WHERE id = $3`, [newId(), proposal, second])
    const inList = await press()
    expect(inList.accepted).toHaveLength(4)
    expect(inList.accepted.find((entry: Json) => entry.suppliers.length > 0)).toMatchObject({ suppliers: [{ did: 'IN_LIST', number: 'T-ALL-117', paidOn: null }] })
    expect((await paidNow()).map((entry) => entry.status)).toEqual(['APPROVED', 'APPROVED'])
    await undo(inList.accepted)
    await admin(`DELETE FROM "PaymentProposalLine" WHERE "proposalId" = $1`, [proposal])
    await admin(`DELETE FROM "PaymentProposal" WHERE id = $1`, [proposal])
    await admin('ALTER TABLE "PaymentProposalLine" ENABLE TRIGGER USER')
    await admin('ALTER TABLE "PaymentProposal" ENABLE TRIGGER USER')

    // The supplier's line lies in a month that is closed: it alone is left out, by name; alone it asks why.
    const past = (await admin<{ day: string }>(`SELECT "issueDate"::text AS day FROM "SupplierInvoice" WHERE id = $1`, [second]))[0]!.day
    const first = `${past.slice(0, 7)}-01`
    const last = new Date(Date.UTC(Number(past.slice(0, 4)), Number(past.slice(5, 7)), 0)).toISOString().slice(0, 10)
    const lineDay = async (day: string) => {
      await admin('ALTER TABLE "BankLine" DISABLE TRIGGER USER')
      await admin(`UPDATE "BankLine" SET "bookedOn" = $1::date, "valueOn" = $1::date WHERE "bankReference" = 'T-ALL-OUT-2'`, [day])
      await admin('ALTER TABLE "BankLine" ENABLE TRIGGER USER')
    }
    await lineDay(past)
    const lock = newId()
    await admin('ALTER TABLE "PeriodLock" DISABLE TRIGGER USER')
    await admin(`INSERT INTO "PeriodLock" (id, "tenantId", "companyId", "periodStart", "periodEnd", level, "lockedAt", "lockedById") VALUES ($1, $2, $3, $4::date, $5::date, 'SOFT', now(), $6)`, [lock, A.tenant, A.company, first, last, newId()])
    const closed = await press()
    expect(closed.accepted.filter((entry: Json) => entry.recorded)).toHaveLength(3)
    expect(closed.left).toEqual([expect.objectContaining({ number: 'T-ALL-117', why: 'CLOSED_MONTH' })])
    await undo(closed.accepted)
    // A customer's line in that month: left out by the number it pays, and the others go in.
    await admin('ALTER TABLE "BankLine" DISABLE TRIGGER USER')
    await admin(`UPDATE "BankLine" SET "bookedOn" = $1::date, "valueOn" = $1::date WHERE "bankReference" = 'T-ALL-IN-0'`, [past])
    await admin('ALTER TABLE "BankLine" ENABLE TRIGGER USER')
    const both = await press()
    expect(both.accepted.filter((entry: Json) => entry.recorded)).toHaveLength(2)
    expect(both.left.map((entry: Json) => [entry.number, entry.why]).sort()).toEqual([[customers[0]!.number, 'CLOSED_MONTH'], ['T-ALL-117', 'CLOSED_MONTH']].sort())
    await undo(both.accepted)
    await admin('ALTER TABLE "BankLine" DISABLE TRIGGER USER')
    await admin(`UPDATE "BankLine" SET "bookedOn" = $1::date, "valueOn" = $1::date WHERE "bankReference" = 'T-ALL-IN-0'`, [YESTERDAY])
    await admin('ALTER TABLE "BankLine" ENABLE TRIGGER USER')
    const [alone] = (await again()).filter((match) => match.supplier !== null)
    await refused('both', 'POST', `/payments/bank/matches/${alone!.matchId}/accept`, { version: alone!.version }, 409)
    const why = await ok('both', 'POST', `/payments/bank/matches/${alone!.matchId}/accept`, { version: alone!.version, periodLockOverride: { reason: 'Made-up: it belongs there' } })
    expect(why).toMatchObject({ suppliers: [{ did: 'PAID', paidOn: past }] })
    await ok('both', 'POST', `/payments/bank/matches/${alone!.matchId}/reverse`, { version: why.version, reason: 'Made-up: back', periodLockOverride: { reason: 'Made-up: it belongs there' } })
    await admin(`DELETE FROM "PeriodLock" WHERE id = $1`, [lock])
    await admin('ALTER TABLE "PeriodLock" ENABLE TRIGGER USER')
    await lineDay(YESTERDAY)

    // Said paid by hand on quite another day, then the bank's line: asked by name.
    const setPaid = async (day: string | null) => {
      await admin('ALTER TABLE "SupplierInvoice" DISABLE TRIGGER USER')
      await admin(`UPDATE "SupplierInvoice" SET status = $2::"SupplierInvoiceStatus", "paidOn" = $3::date, "paymentRef" = $4 WHERE id = $1`, [second, day ? 'PAID' : 'APPROVED', day, day ? 'T-BY-HAND' : null])
      await admin('ALTER TABLE "SupplierInvoice" ENABLE TRIGGER USER')
    }
    for (const [day, does] of [['2026-01-15', 'PAID_TWICE'], [YESTERDAY, 'PAID_BEFORE']] as const) {
      await setPaid(day)
      const [one] = (await again()).filter((match) => match.supplier !== null)
      const said = await ok('both', 'POST', `/payments/bank/matches/${one!.matchId}/accept`, { version: one!.version })
      expect(said).toMatchObject({ suppliers: [{ did: does, number: 'T-ALL-117', paidOn: day }] })
      // What a person wrote stays when the line goes back.
      expect(await ok('both', 'POST', `/payments/bank/matches/${one!.matchId}/reverse`, { version: said.version, reason: 'Made-up: look again' })).toMatchObject({ unpaid: false })
    }
    await setPaid(null)
    await admin('ALTER TABLE "SupplierInvoice" DISABLE TRIGGER USER')
    await admin(`UPDATE "SupplierInvoice" SET status = 'VOIDED', "voidedAt" = now(), "voidReason" = 'Made up' WHERE id = $1`, [second])
    await admin('ALTER TABLE "SupplierInvoice" ENABLE TRIGGER USER')
  })
})

describe('a line of the bank that matches nothing of ours', () => {
  const counts = async () => (await ok('finance', 'GET', `/payments/bank/lines/counts?companyId=${A.company}`)).toMatch as number
  const idsOf = async (view: string) => (await ok('finance', 'GET', `/payments/bank/lines?companyId=${A.company}&view=${view}`)).lines.map((line: Json) => line.id) as string[]
  const say = (lineIds: readonly string[], as: string | null) => ({ companyId: A.company, lineIds, as })
  const URL = '/payments/bank/lines/put-away'
  let costs: string[] = []
  let moneyIn = ''

  beforeAll(async () => {
const row = (amount: string, words: string, reference: string) => `${dmy(YESTERDAY)};;${amount};${words};;;${reference}`
    const statement = [CSV_HEADER, row('-6,50', 'Canone mensile', 'TRN-ASIDE-1'), row('-1,20', 'Spese bonifico', 'TRN-ASIDE-2'), row('3,10', 'Interessi', 'TRN-ASIDE-3')].join('\n')
    await ok('finance', 'POST', '/payments/bank/statements', { fileId: await upload('spese.csv', statement), bankAccountId: bank.bankAccountIds.companyA }, 201)
    const rows = await admin<{ id: string; reference: string }>(`SELECT id, "bankReference" AS reference FROM "BankLine" WHERE "bankReference" LIKE 'TRN-ASIDE-%' ORDER BY "bankReference"`)
    costs = rows.slice(0, 2).map((row) => row.id)
    moneyIn = rows[2]!.id
  })

  it('goes away with one press and the number falls; nothing is booked by it; the way back is the same press', async () => {
    const before = await counts()
    // The number on the tab is the number of the page.
    const tab = async () => (await ok('finance', 'GET', `/invoicing/numbers?companyId=${A.company}`)).waiting.bank as number
    expect(await tab()).toBe(before)
    // And the number the month's lock says: a line that is put away waits for nobody there either.
    const lock = async () => (await ok('books', 'GET', `/accounting/locks/waiting?companyId=${A.company}&month=2099-12`)).bankLines as number
    expect(await lock()).toBe(before)
    await ok('finance', 'POST', URL, say([costs[0]!], 'BANK_COST'))
    expect(await counts()).toBe(before - 1)
    expect(await tab()).toBe(before - 1)
    expect(await lock()).toBe(before - 1)
    expect(await lineOf(costs[0]!)).toMatchObject({ state: 'ASIDE', aside: { as: 'BANK_COST' }, accepted: null, suggestions: [] })
    expect(await idsOf('TO_MATCH')).not.toContain(costs[0])
    expect(await idsOf('ASIDE')).toEqual([costs[0]])
    expect(await admin('SELECT id FROM "BankMatch" WHERE "bankLineId" = $1', [costs[0]])).toEqual([])
    // Who looks again for matches never finds it, and a person cannot match it meanwhile.
    await ok('finance', 'POST', '/payments/bank/suggestions/refresh', { companyId: A.company })
    expect((await lineOf(costs[0]!)).state).toBe('ASIDE')
    await ok('finance', 'POST', URL, say([costs[0]!], null))
    expect(await counts()).toBe(before)
    expect(await lineOf(costs[0]!)).toMatchObject({ state: 'TO_MATCH', aside: null })
  })

  it('several together, all or none; money that came in is no cost of the bank; a matched line stays where it is', async () => {
    const before = await counts()
    expect((await refused('finance', 'POST', URL, say([...costs, moneyIn], 'BANK_COST'), 409)).issues[0].path).toBe('line/MONEY_IN')
    expect(await counts()).toBe(before)
    await ok('finance', 'POST', URL, say([...costs, moneyIn], 'NOT_OURS'))
    expect(await counts()).toBe(before - 3)
    // Nobody matches a line that is put away.
    expect((await refused('finance', 'POST', `/payments/bank/lines/${moneyIn}/match`, { partyId: A.P1, items: [{ invoiceId: invoice2.id }] }, 409)).message).toMatch(/put away/)
    // Two people at the same moment: what is back is back.
    await ok('finance', 'POST', URL, say([moneyIn], null))
    expect((await refused('finance', 'POST', URL, say([moneyIn], null), 409)).issues[0].path).toBe('line/NOT_AWAY')
    const [matched] = await idsOf('MATCHED')
    expect((await refused('finance', 'POST', URL, say([matched!], 'NOT_OURS'), 409)).issues[0].path).toBe('line/MATCHED')
    await ok('finance', 'POST', URL, say(costs, null))
    expect(await counts()).toBe(before)
  })

  it('money of a customer who owes nothing is taken as their credit in one press; taken back on the line or on the payment, both go', async () => {
    const take = (body: Json, status = 201) => (status === 201 ? ok('finance', 'POST', `/payments/bank/lines/${moneyIn}/match`, body, 201) : refused('finance', 'POST', `/payments/bank/lines/${moneyIn}/match`, body, status))
    const statusOf = async (paymentId: string) => (await admin<{ status: string }>(`SELECT status::text AS status FROM "Payment" WHERE id = $1`, [paymentId]))[0]!.status
    await take({ partyId: A.P1, credit: true, items: [{ invoiceId: invoice2.id }] }, 400)
    const first = await take({ partyId: A.P1, credit: true })
    expect(first.recorded).toBe(true)
    const payment = (await ok('finance', 'GET', `/payments/${first.paymentId}`)).payment
    expect(payment).toMatchObject({ status: 'RECEIVED', allocated: 0, unallocated: payment.amount })
    // The line's own way back: the money it had recorded goes with it.
    expect(await ok('finance', 'POST', `/payments/bank/matches/${first.matchId}/reverse`, { version: first.version, reason: 'Of somebody else' })).toMatchObject({ voided: true })
    expect(await statusOf(first.paymentId)).toBe('VOIDED')
    // The payment's own way back: the line is to match again.
    const second = await take({ partyId: A.P1, credit: true })
    expect((await ok('finance', 'POST', `/payments/${second.paymentId}/take-back`, { reason: 'Of somebody else' })).takenBack).toMatchObject({ bankLine: true })
    expect(await statusOf(second.paymentId)).toBe('VOIDED')
    expect((await ok('finance', 'GET', `/payments/bank/lines/${moneyIn}`)).line.accepted).toBeNull()
  })

  it('is for who may match; what the bank said itself never changes', async () => {
    await refused('viewer', 'POST', URL, say([costs[0]!], 'BANK_COST'), 403)
    await refused('kept', 'POST', URL, say([costs[0]!], 'BANK_COST'), 403)
    await expect(admin('UPDATE "BankLine" SET amount = -1 WHERE id = $1', [costs[0]])).rejects.toThrow(/never changes/)
    const rows = await admin<{ kind: string; back: boolean }>(`SELECT kind::text AS kind, "backAt" IS NOT NULL AND "backById" IS NOT NULL AS back FROM "BankLineAside" WHERE "bankLineId" = $1 ORDER BY id`, [costs[0]])
    expect(rows).toEqual([{ kind: 'BANK_COST', back: true }, { kind: 'NOT_OURS', back: true }])
    await expect(admin('DELETE FROM "BankLineAside" WHERE "bankLineId" = $1', [costs[0]])).rejects.toThrow(/deleted/)
    await expect(admin(`UPDATE "BankLineAside" SET "backAt" = NULL WHERE "bankLineId" = $1 AND kind = 'BANK_COST'`, [costs[0]])).rejects.toThrow(/taken back once/)
    const audit = await admin<{ action: string }>(`SELECT action FROM "AuditLog" WHERE "recordId" = $1 ORDER BY id`, [costs[0]])
    expect(audit.map((row) => row.action)).toEqual(expect.arrayContaining(['payments.bank.putAway', 'payments.bank.putBack']))
  })
})

describe("one transfer for several of a supplier's invoices", () => {
  let first = ''
  let second = ''
  let serial = 0
  const free = async (table: string, sql: string, values: unknown[]) => {
    await admin(`ALTER TABLE "${table}" DISABLE TRIGGER USER`)
    await admin(sql, values)
    await admin(`ALTER TABLE "${table}" ENABLE TRIGGER USER`)
  }
  /** A copy of the seeded supplier invoice with its yes; `over`: what is different. */
  const copy = async (number: string, gross: number, over: Json = {}): Promise<string> => {
    const id = newId()
    const net = Math.round(gross / 1.22)
    await free('SupplierInvoice', `INSERT INTO "SupplierInvoice" SELECT (jsonb_populate_record(NULL::"SupplierInvoice", to_jsonb(i) || jsonb_build_object('id', $2::text, 'number', $3::text, 'sdiIdentifier', $3::text, 'kind', 'INVOICE', 'status', 'APPROVED', 'approvedAt', now(), 'approvedById', $4::text, 'matchStatus', 'MATCHED', 'grossTotal', $5::int, 'netTotal', $6::int, 'vatTotal', $5::int - $6::int, 'withholdingAmount', NULL, 'dueDate', NULL, 'paidOn', NULL, 'paymentRef', NULL) || $7::jsonb)).* FROM "SupplierInvoice" i WHERE i.id = $1`, [bank.supplierInvoiceId, id, number, newId(), gross, net, JSON.stringify(over)])
    return id
  }
  const invoice = async (id: string) => (await admin<{ status: string; paidOn: string | null; paymentRef: string | null; version: number }>(`SELECT status::text AS status, "paidOn"::text AS "paidOn", "paymentRef", version FROM "SupplierInvoice" WHERE id = $1`, [id]))[0]!
  const states = async () => [(await invoice(first)).status, (await invoice(second)).status]
  const row = async (id: string) => (await ok('payer', 'GET', `/payables/to-pay?companyId=${A.company}`)).rows.find((entry: Json) => entry.id === id) as Json
  const back = async (id: string, over: Json = {}) => (await ok('payer', 'POST', '/payables/invoices/take-back', { items: [{ id, version: (await invoice(id)).version }], reason: 'Made-up: not this one', ...over })).results[0]
  /** A movement of the bank; answers its line and the suggestion that names `first`. */
  const moved = async (amount: string, words: string) => {
    const reference = `T-SEV-${++serial}`
    await ok('both', 'POST', '/payments/bank/statements', { fileId: await upload(`sev-${serial}.csv`, [CSV_HEADER, `${dmy(YESTERDAY)};${dmy(YESTERDAY)};${amount};${words};Seed Supplier;;${reference}`].join('\n')), bankAccountId: bank.bankAccountIds.companyA }, 201)
    const [line] = await admin<{ id: string }>(`SELECT id FROM "BankLine" WHERE "bankReference" = $1`, [reference])
    const read = async () => (await ok('both', 'GET', `/payments/bank/lines/${line!.id}`)).line as Json
    return { id: line!.id, reference, read, suggestion: async () => ((await read()).suggestions as Json[]).find((match) => (match.supplierInvoices as Json[]).some((entry) => entry.id === first)) as Json }
  }
  const away = async (lineId: string) => ok('finance', 'POST', '/payments/bank/lines/put-away', { companyId: A.company, lineIds: [lineId], as: 'NOT_OURS' })
  let line: Awaited<ReturnType<typeof moved>>

  beforeAll(async () => {
    first = await copy('T-SEV-A1', 50_000)
    second = await copy('T-SEV-B2', 12_000)
    line = await moved('-620,00', 'Pagamento fatture T-SEV-A1 e T-SEV-B2')
  })

  it('is found as one: both invoices, what they ask together, and each says it beside itself', async () => {
    const match = await line.suggestion()
    expect(match).toMatchObject({ confidence: 'HIGH', beside: 'FITS', supplierInvoices: [{ id: first, number: 'T-SEV-A1' }, { id: second, number: 'T-SEV-B2' }] })
    expect([(await row(first)).bankSays, (await row(second)).bankSays]).toMatchObject([{ matchId: match.id, fits: true, amount: 62_000, together: ['T-SEV-B2'] }, { matchId: match.id, fits: true, amount: 62_000, together: ['T-SEV-A1'] }])
    // Neither is paid a second time without a word.
    for (const id of [first, second]) expect((await ok('payer', 'POST', '/payables/invoices/pay', { items: [{ id, version: (await invoice(id)).version }], paidOn: TODAY })).results[0]).toMatchObject({ paid: false, refusals: [{ code: 'BANK_SAYS_PAID' }] })
  })

  it('accepted in Bank: both are paid on its day with its words; taken back there, both go back', async () => {
    const match = await line.suggestion()
    const said = await ok('payer', 'POST', `/payments/bank/matches/${match.id}/accept`, { version: match.version })
    expect(said.suppliers).toEqual([{ number: 'T-SEV-A1', paidOn: YESTERDAY, did: 'PAID' }, { number: 'T-SEV-B2', paidOn: YESTERDAY, did: 'PAID' }])
    for (const id of [first, second]) expect(await invoice(id)).toMatchObject({ status: 'PAID', paidOn: YESTERDAY, paymentRef: line.reference })
    // Not one of them alone: the bank's line paid both.
    expect(await back(second)).toMatchObject({ takenBack: false, refusals: [{ code: 'BANK_LINE' }] })
    await expect(admin(`UPDATE "SupplierInvoice" SET status = 'APPROVED', "paidOn" = NULL, "paymentRef" = NULL WHERE id = $1`, [second])).rejects.toThrow(/the bank says supplier invoice/)
    expect(await ok('payer', 'POST', `/payments/bank/matches/${match.id}/reverse`, { version: said.version, reason: 'Made-up: not these' })).toMatchObject({ unpaid: true })
    expect(await states()).toEqual(['APPROVED', 'APPROVED'])
  })

  it('"it is this one" on one of them writes both; taken back on the other, both are to pay again and the line finds them again', async () => {
    const { bankSays, version } = await row(second)
    expect((await ok('payer', 'POST', `/payables/invoices/${second}/pay-from-bank`, { version, matchId: bankSays.matchId })).invoice).toMatchObject({ status: 'PAID' })
    expect(await states()).toEqual(['PAID', 'PAID'])
    expect((await ok('payer', 'GET', `/payables/to-pay?companyId=${A.company}`)).paid.filter((entry: Json) => [first, second].includes(entry.id)).map((entry: Json) => entry.byBank)).toEqual([true, true])
    expect(await back(first, { bankLine: true })).toMatchObject({ takenBack: true })
    expect(await states()).toEqual(['APPROVED', 'APPROVED'])
    expect((await row(second)).bankSays).toMatchObject({ accepted: false, fits: true })
  })

  it('one of them waits for its yes: the other is paid; after the yes one press writes it, and nothing asks for another payment', async () => {
    await free('SupplierInvoice', `UPDATE "SupplierInvoice" SET status = 'RECEIVED', "approvedAt" = NULL, "approvedById" = NULL WHERE id = $1`, [second])
    const match = await line.suggestion()
    const said = await ok('payer', 'POST', `/payments/bank/matches/${match.id}/accept`, { version: match.version })
    expect(said.suppliers).toMatchObject([{ number: 'T-SEV-A1', did: 'PAID' }, { number: 'T-SEV-B2', did: 'WAITS_YES', paidOn: null }])
    expect((await row(second)).bankSays).toMatchObject({ accepted: true, fits: true, together: ['T-SEV-A1'] })
    await free('SupplierInvoice', `UPDATE "SupplierInvoice" SET status = 'APPROVED', "approvedAt" = now(), "approvedById" = $2 WHERE id = $1`, [second, newId()])
    expect((await ok('payer', 'POST', `/payables/invoices/${second}/pay-from-bank`, { version: (await row(second)).version, matchId: match.id })).invoice).toMatchObject({ status: 'PAID' })
    expect(await back(second, { bankLine: true })).toMatchObject({ takenBack: true })
    expect(await states()).toEqual(['APPROVED', 'APPROVED'])
  })

  it('a credit note of the first is taken off in the transfer: both are paid, and it is settled', async () => {
    const credit = await copy('T-SEV-NC', 5_000, { kind: 'CREDIT_NOTE', creditOfId: first })
    await away(line.id)
    const less = await moved('-570,00', 'Pagamento fatture T-SEV-A1 e T-SEV-B2 meno nota credito')
    const match = await less.suggestion()
    expect(match.beside).toBe('FITS')
    const said = await ok('payer', 'POST', `/payments/bank/matches/${match.id}/accept`, { version: match.version })
    expect(said.suppliers).toMatchObject([{ did: 'PAID' }, { did: 'PAID' }])
    expect([...(await states()), (await invoice(credit)).status]).toEqual(['PAID', 'PAID', 'PAID'])
    await ok('payer', 'POST', `/payments/bank/matches/${match.id}/reverse`, { version: said.version, reason: 'Made-up: look again' })
    expect([...(await states()), (await invoice(credit)).status]).toEqual(['APPROVED', 'APPROVED', 'APPROVED'])
    await free('SupplierInvoice', `UPDATE "SupplierInvoice" SET status = 'VOIDED', "voidedAt" = now(), "voidReason" = 'Made up' WHERE id = $1`, [credit])
    await away(less.id)
  })

  it('the first went less its credit note while the second waited for its yes, and then the second gets a credit note too: it is paid whole, as the bank paid it', async () => {
    const taken = await copy('T-SEV-NC1', 5_000, { kind: 'CREDIT_NOTE', creditOfId: first })
    await free('SupplierInvoice', `UPDATE "SupplierInvoice" SET status = 'RECEIVED', "approvedAt" = NULL, "approvedById" = NULL WHERE id = $1`, [second])
    const less = await moved('-570,00', 'Pagamento fatture T-SEV-A1 e T-SEV-B2')
    const match = await less.suggestion()
    const said = await ok('payer', 'POST', `/payments/bank/matches/${match.id}/accept`, { version: match.version })
    expect(said.suppliers).toMatchObject([{ did: 'PAID' }, { did: 'WAITS_YES' }])
    // Its history names both invoices, as when a person chose them.
    expect(await admin(`SELECT after->'supplierInvoiceId' AS one, after->'moreSupplierInvoiceIds' AS more FROM "AuditLog" WHERE action = 'payments.bank.accept' AND "recordId" = $1`, [match.id])).toEqual([{ one: first, more: [second] }])
    const later = await copy('T-SEV-NC2', 2_000, { kind: 'CREDIT_NOTE', creditOfId: second })
    await free('SupplierInvoice', `UPDATE "SupplierInvoice" SET status = 'APPROVED', "approvedAt" = now(), "approvedById" = $2 WHERE id = $1`, [second, newId()])
    const { bankSays, version } = await row(second)
    expect(bankSays).toMatchObject({ accepted: true, fits: true, together: ['T-SEV-A1'] })
    expect((await ok('payer', 'POST', `/payables/invoices/${second}/pay-from-bank`, { version, matchId: bankSays.matchId })).invoice).toMatchObject({ status: 'PAID' })
    // The bank took nothing off for the second one: its credit note comes off another time.
    expect([(await invoice(taken)).status, (await invoice(later)).status]).toEqual(['PAID', 'APPROVED'])
    expect(await back(second, { bankLine: true })).toMatchObject({ takenBack: true })
    expect([...(await states()), (await invoice(taken)).status]).toEqual(['APPROVED', 'APPROVED', 'APPROVED'])
    await free('SupplierInvoice', `UPDATE "SupplierInvoice" SET status = 'VOIDED', "voidedAt" = now(), "voidReason" = 'Made up' WHERE id = ANY($1::uuid[])`, [[taken, later]])
    await away(less.id)
  })

  it('a yes to the credit note of the second while the line is accepted: both are paid, and the credit note went with them or waits, never half', async () => {
    const source = await admin<{ id: string }>('SELECT id FROM "SupplierInvoiceLine" WHERE "invoiceId" = $1 ORDER BY seq LIMIT 1', [bank.supplierInvoiceId])
    expect(source).toHaveLength(1)
    const linesFor = (noteId: string) => free('SupplierInvoiceLine', `INSERT INTO "SupplierInvoiceLine" SELECT (jsonb_populate_record(NULL::"SupplierInvoiceLine", to_jsonb(l) || jsonb_build_object('id', gen_random_uuid(), 'invoiceId', $2::text))).* FROM "SupplierInvoiceLine" l WHERE l.id = $1`, [source[0]!.id, noteId])
    const seen = new Set<string>()
    for (let round = 0; round < 12; round += 1) {
      const note = await copy(`T-SEV-Y${round}`, 2_000, { kind: 'CREDIT_NOTE', creditOfId: second, status: 'RECEIVED', approvedAt: null, approvedById: null })
      await linesFor(note)
      // Even rounds: the bank paid the whole. Odd ones: it took the credit note off, so the line fits only once the yes is there.
      const paid = await moved(round % 2 === 0 ? '-620,00' : '-600,00', 'Pagamento fatture T-SEV-A1 e T-SEV-B2')
      const match = await paid.suggestion()
      const noteVersion = (await invoice(note)).version
      const presses = [() => call('yes', 'POST', `/payables/invoices/${note}/approve`, { version: noteVersion }), () => call('payer', 'POST', `/payments/bank/matches/${match.id}/accept`, { version: match.version })]
      const turned = round % 4 >= 2
      const answers = await Promise.all((turned ? presses.toReversed() : presses).map((press) => press()))
      const [yes, accepted] = turned ? answers.toReversed() : answers
      expect(yes!.statusCode, yes!.body).toBe(200)
      const after = [...(await states()), (await invoice(note)).status].join(' ')
      seen.add(`${round % 2 === 0 ? 'whole' : 'less'}: ${accepted!.statusCode} ${after}`)
      if (accepted!.statusCode === 200) expect(await back(first, { bankLine: true })).toMatchObject({ takenBack: true })
      expect([...(await states()), (await invoice(note)).status]).toEqual(['APPROVED', 'APPROVED', 'APPROVED'])
      await free('SupplierInvoice', `UPDATE "SupplierInvoice" SET status = 'VOIDED', "voidedAt" = now(), "voidReason" = 'Made up' WHERE id = $1`, [note])
      await away(paid.id)
    }
    const allowed = ['whole: 200 PAID PAID APPROVED', 'less: 200 PAID PAID PAID', 'less: 409 APPROVED APPROVED APPROVED']
    expect([...seen].filter((end) => !allowed.includes(end))).toEqual([])
  }, 120_000)

  it('by hand: a person names the invoices of a line without words; another sum needs a word, and only invoices of one supplier, each once', async () => {
    const [plain, other] = [await moved('-620,00', 'Bonifico'), await moved('-600,00', 'Bonifico')]
    const { partyId } = (await admin<{ partyId: string }>('SELECT "partyId" FROM "SupplierInvoice" WHERE id = $1', [first]))[0]!
    const by = (ids: string[], over: Json = {}) => ({ partyId, supplierInvoiceIds: ids, ...over })
    expect((await refused('both', 'POST', `/payments/bank/lines/${other.id}/match`, by([first, second]), 409)).issues[0].path).toBe('refusal/BANK_PAID_LESS')
    const [stranger] = await admin<{ id: string }>(`SELECT id FROM "SupplierInvoice" WHERE "partyId" <> $1 LIMIT 1`, [partyId])
    if (stranger) expect((await call('both', 'POST', `/payments/bank/lines/${plain.id}/match`, by([first, stranger.id]))).statusCode).toBeGreaterThanOrEqual(400)
    expect((await call('both', 'POST', `/payments/bank/lines/${plain.id}/match`, by([first, newId()]))).statusCode).toBeGreaterThanOrEqual(400)
    expect(await states()).toEqual(['APPROVED', 'APPROVED'])
    const said = await ok('both', 'POST', `/payments/bank/lines/${plain.id}/match`, by([first, second, first]), 201)
    expect(said.suppliers.map((supplier: Json) => supplier.did)).toEqual(['PAID', 'PAID'])
    // What a match names never changes: another one is a new match.
    await expect(admin(`UPDATE "BankMatch" SET "moreSupplierInvoiceIds" = '{}' WHERE id = $1`, [said.matchId])).rejects.toThrow(/never changes/)
    await ok('both', 'POST', `/payments/bank/matches/${said.matchId}/reverse`, { version: said.version, reason: 'Made-up: look again' })
    for (const id of [plain.id, other.id]) await away(id)
  })

  it('two people take the two back at the same moment: both are back, and nobody reads an error of ours', async () => {
    for (let round = 0; round < 4; round += 1) {
      const paid = await moved('-620,00', 'Pagamento fatture T-SEV-A1 e T-SEV-B2')
      const match = await paid.suggestion()
      await ok('payer', 'POST', `/payments/bank/matches/${match.id}/accept`, { version: match.version })
      const versions = [(await invoice(first)).version, (await invoice(second)).version]
      const answers = await Promise.all([first, second].map((id, index) => call('payer', 'POST', '/payables/invoices/take-back', { items: [{ id, version: versions[index] }], reason: 'Made-up: at once', bankLine: true })))
      // Nobody waits for the other in a circle: one is after the other, and none reads "busy".
      expect(answers.map((answer) => answer.statusCode).filter((code) => code >= 500)).toEqual([])
      if ((await states()).includes('PAID')) expect(await back((await states())[0] === 'PAID' ? first : second, { bankLine: true })).toMatchObject({ takenBack: true })
      expect(await states()).toEqual(['APPROVED', 'APPROVED'])
      await away(paid.id)
    }
  })
})
