import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import sharp from 'sharp'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
import { businessDate } from '@nexus/factory-domain/core/time'
import { buildApp } from '../../core/app'
import { callerFor } from '../../core/command'
import { testAuthenticator, type SessionContext } from '../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../env'
import { addTenant, addUser, Browser, enrolTotp, startHarness, stepUp, type Harness, type TestTenant } from '../../platform/auth/sessions/testing/harness'
import { pdfFlatText } from '../../platform/documents/testing/pdf-text'
import { processFiles } from '../../platform/files/service'
import { systemContext } from '../../platform/outbox/system'
import { readableText } from '../../testing/readable'
import { issuedInvoiceOf } from './invoice-files'
import { reviewIssue } from './facts'
import { readInvoice, readLines } from './store'
import { lookAtIssue } from './paper-facts'
import { prepareCorrectedFiles } from './sdi/files'

/**
 * An invoice and the look of its paper (./look.ts, ./paper-facts.ts) on the local stack: a throwaway PostgreSQL 17 database, the
 * real sign-in of finance and an owner, the local file store, and a second app with test sessions for the walls. Every company,
 * customer, number and amount is made up.
 */

type Json = Record<string, any>

let h: Harness
let tenant: TestTenant
let walls: FastifyInstance
let finance: Browser
let financeSecret: string
let owner: Browser
let ownerSecret: string
let company: string
const customer = newId()
const other = newId()
const YEAR = businessDate(new Date()).slice(0, 4)

const admin = async (sql: string, values: unknown[] = []): Promise<Json[]> => (await h.db.admin.query(sql, values)).rows as Json[]
async function as(browser: Browser, method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, body?: unknown, status = 200): Promise<Json> {
  const answer = await browser.send(method, url, method === 'GET' ? undefined : (body ?? {}))
  expect(answer.status, `${method} ${url} ${JSON.stringify(answer.body)}`).toBe(status)
  return answer.body as Json
}

const grant = (permissions: Permission[], parties: Grant['parties'] = 'all'): Grant => ({ permissions, companies: 'all', sites: 'all', parties })
const office = (grants: Grant[]): SessionContext => ({ audience: 'office', tenantId: tenant.id, actorId: newId(), grants })
const READ: Permission[] = ['invoices.view', 'documents.view']
const SESSIONS: Record<string, () => SessionContext> = {
  noPrice: () => office([grant(READ)]),
  otherBrand: () => office([grant([...READ, 'invoices.manage', 'money.price'], [other])]),
}
async function wall(session: string, method: 'GET' | 'POST' | 'PUT', url: string, payload?: unknown) {
  const response = await walls.inject({ method, url, headers: { 'x-test-session': session }, ...(payload === undefined ? {} : { payload: payload as object }) })
  return { status: response.statusCode, body: (response.headers['content-type']?.toString().includes('json') ? response.json() : null) as Json }
}

async function addCustomer(id: string, code: string, vat: string) {
  await admin(`INSERT INTO "Party" (id, "tenantId", "companyId", code, kind, "legalName", roles, status, country) VALUES ($1, $2, $3, $4, 'ORGANISATION', $5, '{CUSTOMER}', 'ACTIVE', 'IT')`, [id, tenant.id, company, code, `Cliente Fittizio ${code} S.r.l.`])
  await admin(`INSERT INTO "PartyTaxIdentity" (id, "tenantId", "partyId", country, "taxMode", "vatNumber", "sdiRecipientCode", "validFrom") VALUES ($1, $2, $3, 'IT', 'IT_B2B', $4, 'FAKE001', '2026-01-01')`, [newId(), tenant.id, id, vat])
  await admin(
    `INSERT INTO "PartyAddress" (id, "tenantId", "partyId", kinds, line1, "postalCode", city, province, country, "isDefaultBillTo", "isDefaultShipTo") VALUES ($1, $2, $3, '{REGISTERED,BILL_TO,SHIP_TO}', 'Viale delle Prove 42', '40121', 'Bologna', 'BO', 'IT', true, true)`,
    [newId(), tenant.id, id],
  )
}
const draftFor = async (buyer = customer): Promise<Json> =>
  (await as(finance, 'POST', '/invoicing/invoices', { companyId: company, buyerPartyId: buyer, docType: 'TD01', payment: { method: 'MP05', dueDate: '2026-12-31' }, lines: [{ description: 'Tuta racing, nero, 52', itemCode: 'SUIT-1-BLK-52', quantity: '2', uom: 'PZ', unitPrice: '305.00' }] }, 201)).invoice
const issue = async (invoiceId: string): Promise<Json> => {
  await stepUp(h, finance, financeSecret)
  return (await as(finance, 'POST', `/invoicing/invoices/${invoiceId}/issue`, {})).invoice
}
const lookOf = async (invoiceId: string): Promise<string | null> => (await admin(`SELECT "documentLookId" AS id FROM "Invoice" WHERE id = $1`, [invoiceId]))[0]!.id
/** The bytes of a stored file, the way a browser downloads it. */
async function downloaded(fileId: string): Promise<Buffer> {
  const presigned = await as(finance, 'GET', `/files/${fileId}/download`)
  return (await h.app.inject({ method: 'GET', url: presigned.download.url })).rawPayload
}

beforeAll(async () => {
  h = await startHarness('invoicelooks')
  tenant = await addTenant(h, 'look-inv')
  company = tenant.companies[0]!.id
  await admin(
    `UPDATE "Company" SET "vatNumber" = 'IT12345670009', "fiscalCode" = '12345670009', "regimeFiscale" = 'RF01', "reaOffice" = 'MI', "reaNumber" = '0000001', address = $2::jsonb WHERE id = $1`,
    [company, JSON.stringify({ line1: 'Via dei Conciatori Finti 1', postalCode: '20121', city: 'Milano', province: 'MI', country: 'IT' })],
  )
  await admin(`INSERT INTO "NumberSeries" (id, "tenantId", "companyId", kind, code, "scopeKey", reset, pattern, fiscal) VALUES ($1, $2, $3, 'INVOICE', 'MAIN', $4, 'YEARLY', 'FT-{YYYY}-{N:5}', true)`, [newId(), tenant.id, company, YEAR])
  await admin(`INSERT INTO "IntegrationAccount" (id, "tenantId", provider, code, label, mode, "rateLimitPerMinute", "rateLimitBurst") VALUES ($1, $2, 'R2', 'files', 'Files', 'FAKE', 6000, 1000)`, [newId(), tenant.id])
  await addCustomer(customer, 'C-1', 'IT76543210009')
  await addCustomer(other, 'C-2', 'IT90010000009')

  const user = await addUser(h, tenant, { email: 'fiona.finance@look-inv.example.com', role: 'finance' })
  finance = new Browser(h.app)
  await finance.signIn(tenant.slug, user.email, user.password)
  financeSecret = await enrolTotp(h, finance)
  const boss = await addUser(h, tenant, { email: 'owner@look-inv.example.com', role: 'owner' })
  owner = new Browser(h.app)
  await owner.signIn(tenant.slug, boss.email, boss.password)
  ownerSecret = await enrolTotp(h, owner)
  walls = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database: h.database, routesRoot: fileURLToPath(new URL('../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])]?.() ?? null) },
  )
}, 600_000)

afterAll(async () => {
  await walls?.close()
  await h?.close()
}, 60_000)

describe('the look an invoice is issued with', () => {
  it('is kept with it: a later look dresses later invoices, never this one; the XML knows nothing of it', async () => {
    const plain = await issue((await draftFor()).id)
    expect(await lookOf(plain.id)).toBeNull()

    const { look: first } = await as(owner, 'POST', '/documents/looks/use-ready', { companyId: company, ready: 'CLEAR' }, 201)
    const dressed = await issue((await draftFor()).id)
    expect(await lookOf(dressed.id)).toBe(first.id)
    const [plainXml, dressedXml] = [(await downloaded(plain.xmlFileId)).toString('utf8'), (await downloaded(dressed.xmlFileId)).toString('utf8')]
    const bare = (xml: string, number: string): string => xml.replaceAll(number, 'N').replace(/<ProgressivoInvio>[^<]*</g, '<ProgressivoInvio><')
    expect(bare(dressedXml, dressed.number)).toBe(bare(plainXml, plain.number))

    // Another look comes into use: the issued one keeps the look its PDF was made with (that it prints the same: the last tests here).
    const { look: second } = await as(owner, 'POST', '/documents/looks/use-ready', { companyId: company, ready: 'BAND' }, 201)
    expect(await lookOf(dressed.id)).toBe(first.id)
    const system = callerFor(h.database, systemContext(tenant.id, newId()))
    expect((await system.withClient((client) => issuedInvoiceOf(client, dressed.id)))!.lookId).toBe(first.id)
    expect((await as(owner, 'GET', `/documents/looks?companyId=${company}`)).issuedInvoices).toBe(2)

    // Used by an invoice, the first is stopped when it is taken back, never a draft again; nothing newer than the second is.
    expect((await owner.send('POST', `/documents/looks/${first.id}/take-back`, {})).status).toBe(409)
    expect(await as(owner, 'POST', `/documents/looks/${second.id}/take-back`, { discard: true })).toEqual({ state: 'DELETED' })
    expect(await as(owner, 'POST', `/documents/looks/${first.id}/take-back`, {})).toEqual({ state: 'STOPPED' })
    expect(await lookOf(dressed.id)).toBe(first.id)
    expect(await lookOf((await issue((await draftFor()).id)).id)).toBeNull()
  })
})

describe('a look taken back after an invoice was issued with it', () => {
  it('is stopped; the next one brings the old words again, which the papers print in between', async () => {
    const id = newId()
    await admin(`INSERT INTO "DocumentTemplate" (id, "tenantId", "companyId", kind, language, revision, key, header, "fieldsShown") VALUES ($1, $2, $3, 'QUOTE', 'it', 1, $4, 'Condizioni di prova', '{}')`, [id, tenant.id, company, `doc:QUOTE:${company}:it:1`])
    await admin(`UPDATE "DocumentTemplate" SET status = 'ACTIVE', "publishedAt" = now(), "publishedById" = $2 WHERE id = $1`, [id, newId()])
    const wordsOf = async (lookId: string): Promise<string> => JSON.stringify((await as(owner, 'GET', `/documents/looks/${lookId}`)).look.design)
    const { look: first } = await as(owner, 'POST', '/documents/looks/use-ready', { companyId: company, ready: 'CLEAR' }, 201)
    expect(await wordsOf(first.id)).toContain('Condizioni di prova')
    await issue((await draftFor()).id)
    expect(await as(owner, 'POST', `/documents/looks/${first.id}/take-back`, { discard: true })).toEqual({ state: 'STOPPED' })
    const { look: second } = await as(owner, 'POST', '/documents/looks/use-ready', { companyId: company, ready: 'BAND' }, 201)
    expect(await wordsOf(second.id)).toContain('Condizioni di prova')
    expect(await as(owner, 'POST', `/documents/looks/${second.id}/take-back`, { discard: true })).toEqual({ state: 'DELETED' })
  })
})

describe('only this invoice', () => {
  it('a draft gets a look of its own, one press to use and one to go back; the next invoice looks as before; issued, it stays', async () => {
    const draft = await draftFor()
    const { lookId } = await as(finance, 'POST', `/invoicing/invoices/${draft.id}/look`, {}, 201)
    // Finance keeps no looks for everybody: this one is theirs because the invoice is.
    const page = await as(finance, 'GET', `/documents/looks/${lookId}`)
    expect(page).toMatchObject({ look: { scope: 'PAPER', party: { id: customer } }, may: { change: true, manage: false } })
    const design = { ...page.look.design, letters: 'BOOK' }
    const saved = await as(finance, 'PUT', `/documents/looks/${lookId}`, { version: page.look.version, design })
    expect(saved.look.version).toBe(page.look.version + 1)
    expect((await finance.send('POST', `/documents/looks/${lookId}/use`, { version: saved.look.version, papers: ['INVOICE'] })).status).toBe(403)

    const used = await as(finance, 'PUT', `/invoicing/invoices/${draft.id}/look`, { version: draft.version, lookId })
    expect(used).toEqual({ version: draft.version + 1, lookId })
    expect(await as(finance, 'DELETE', `/invoicing/invoices/${draft.id}/look`)).toEqual({ version: draft.version + 2, lookId: null })
    // The way back of the way back.
    expect((await as(finance, 'DELETE', `/invoicing/invoices/${draft.id}/look?back=${lookId}`)).lookId).toBe(lookId)

    expect(await lookOf((await issue(draft.id)).id)).toBe(lookId)
    expect(await lookOf((await issue((await draftFor()).id)).id)).toBeNull()
    for (const [method, url, body] of [
      ['POST', `/invoicing/invoices/${draft.id}/look`, {}],
      ['PUT', `/invoicing/invoices/${draft.id}/look`, { lookId }],
      ['DELETE', `/invoicing/invoices/${draft.id}/look`, {}],
      ['PUT', `/invoicing/invoices/${draft.id}/paper-words`, { words: {} }],
    ] as const) {
      expect((await finance.send(method, url, body)).status, `${method} ${url}`).toBe(409)
    }
  })

  it("a person's own words stand on their line, and go when the line goes", async () => {
    const draft = await draftFor()
    const paper = await as(finance, 'GET', `/invoicing/invoices/${draft.id}/paper`)
    expect(paper).toMatchObject({ draft: true, number: null, paper: 'INVOICE', language: 'it', mayChange: true, paperWords: {}, lineKeys: ['SUIT-1-BLK-52||Tuta racing, nero, 52'] })
    expect(paper.document.lines[0]).toMatchObject({ description: 'Tuta racing, nero, 52', amountMinor: 61000 })
    const [line] = paper.lineKeys as string[]
    await as(finance, 'PUT', `/invoicing/invoices/${draft.id}/paper-words`, { version: draft.version, words: { 'own:rider': { [line!]: ' Rossi ', gone: 'x' } } })
    const said = await as(finance, 'GET', `/invoicing/invoices/${draft.id}/paper`)
    expect(said.paperWords).toEqual({ 'own:rider': { [line!]: 'Rossi' } })
    expect(said.document.lines[0].own).toEqual({ 'own:rider': 'Rossi' })
    // The invoice page asks for them by the look's own columns, line by line.
    const { lookId } = await as(finance, 'POST', `/invoicing/invoices/${draft.id}/look`, {}, 201)
    const { look } = await as(finance, 'GET', `/documents/looks/${lookId}`)
    const sheet = look.design.papers.INVOICE.lines
    const columns = sheet.columns.map((column: Json) => (column.key === 'description' ? { ...column, width: column.width - 100 } : column))
    const rider = { ...look.design, papers: { ...look.design.papers, INVOICE: { ...look.design.papers.INVOICE, lines: { ...sheet, columns: [...columns, { key: 'own:rider', width: 100, label: { it: 'Pilota', en: 'Rider' } }] } } } }
    await as(finance, 'PUT', `/documents/looks/${lookId}`, { version: look.version, design: rider })
    await as(finance, 'PUT', `/invoicing/invoices/${draft.id}/look`, { lookId })
    expect(await as(finance, 'GET', `/invoicing/invoices/${draft.id}/paper`)).toMatchObject({ lookId, look: { id: lookId, own: true, ready: null }, ownColumns: [{ key: 'own:rider', label: { it: 'Pilota', en: 'Rider' } }], lineNames: ['Tuta racing, nero, 52'] })
    expect((await finance.send('PUT', `/invoicing/invoices/${draft.id}/paper-words`, { words: { amount: { [line!]: '1' } } })).status).toBe(400)
    // The line is said differently: its words go along. Another garment in its place never gets them.
    const line2 = { itemCode: 'SUIT-1-BLK-52', quantity: '2', uom: 'PZ', unitPrice: '305.00' }
    await as(finance, 'PUT', `/invoicing/invoices/${draft.id}/lines`, { lines: [{ ...line2, description: 'Tuta racing, nera, taglia 52' }] })
    expect((await as(finance, 'GET', `/invoicing/invoices/${draft.id}/paper`)).paperWords).toEqual({ 'own:rider': { 'SUIT-1-BLK-52||Tuta racing, nera, taglia 52': 'Rossi' } })
    await as(finance, 'PUT', `/invoicing/invoices/${draft.id}/lines`, { lines: [{ ...line2, itemCode: 'GLOVE-1', description: 'Guanti' }] })
    expect((await as(finance, 'GET', `/invoicing/invoices/${draft.id}/paper`)).paperWords).toEqual({ 'own:rider': {} })
  })

  it("names no bank account but the company's: not in its words, not in its look", async () => {
    const draft = await draftFor()
    const strange = 'DE89 3704 0044 0532 0130 00'
    const words = await finance.send('PUT', `/invoicing/invoices/${draft.id}/paper-words`, { words: { 'own:rider': { 'SUIT-1-BLK-52||Tuta racing, nero, 52': strange } } })
    expect([words.status, (words.body as Json).error.issues[0].path]).toEqual([400, 'body/words/account'])
    // Finance may change the company's account, and still not on one invoice.
    const { lookId } = await as(finance, 'POST', `/invoicing/invoices/${draft.id}/look`, {}, 201)
    const { look } = await as(finance, 'GET', `/documents/looks/${lookId}`)
    const top = [...look.design.top, { id: 'pay', cells: [{ at: 0, span: 12, thing: { id: 'payt', kind: 'text', words: { it: `Paga qui: ${strange}`, en: '' }, size: 14, bold: true, italic: false, ink: 'MINE' } }] }]
    const answer = await finance.send('PUT', `/documents/looks/${lookId}`, { version: look.version, design: { ...look.design, top } })
    expect([answer.status, (answer.body as Json).error.issues[0].path]).toEqual([400, 'body/design/account'])
    // A look somebody wrote for everybody and that is in use nowhere is no way around it.
    await admin(`UPDATE "DocumentLook" SET scope = 'EVERYBODY', "partyId" = NULL, revision = 900, key = $2, design = $3::jsonb WHERE id = $1`, [lookId, `look:${company}:everybody:900`, JSON.stringify({ ...look.design, top })])
    const used = await owner.send('PUT', `/invoicing/invoices/${draft.id}/look`, { lookId })
    expect([used.status, (used.body as Json).error.issues[0].path]).toEqual([400, 'body/design/account'])
    await admin(`DELETE FROM "DocumentLook" WHERE id = $1`, [lookId])
  })

  it("asks to pay to an account of the company, whoever writes the draft and whenever that account changes", async () => {
    const [ours, strange] = ['IT60X0542811101000000123456', 'DE89370400440532013000']
    const account = (iban: string | null) => admin(`UPDATE "Company" SET "bankAccountHolder" = $2, iban = $3 WHERE id = $1`, [company, iban ? 'Seed Factory' : null, iban])
    await account(ours)
    const lines = [{ description: 'Tuta racing, nero, 52', itemCode: 'SUIT-1-BLK-52', quantity: '2', uom: 'PZ', unitPrice: '305.00' }]
    const made = await finance.send('POST', '/invoicing/invoices', { companyId: company, buyerPartyId: customer, docType: 'TD01', payment: { method: 'MP05', dueDate: '2026-12-31', iban: strange }, lines })
    expect([made.status, (made.body as Json).error.issues[0].path]).toEqual([400, 'body/payment/iban'])
    const draft = await draftFor()
    const changed = await finance.send('PATCH', `/invoicing/invoices/${draft.id}`, { payment: { method: 'MP05', dueDate: '2026-12-31', iban: strange } })
    expect([changed.status, (changed.body as Json).error.issues[0].path]).toEqual([400, 'body/payment/iban'])
    await as(finance, 'PATCH', `/invoicing/invoices/${draft.id}`, { payment: { method: 'MP05', dueDate: '2026-12-31', iban: 'IT60 X054 2811 1010 0000 0123 456' } })
    // The company changed its account since: the old one is not asked for any more.
    await account('GB82WEST12345698765432')
    await stepUp(h, finance, financeSecret)
    const stopped = await finance.send('POST', `/invoicing/invoices/${draft.id}/issue`, {})
    expect([stopped.status, (stopped.body as Json).error.issues.map((issue: Json) => issue.path)]).toEqual([409, ['payment/iban']])
    await account(ours)
    expect((await issue(draft.id)).status).not.toBe('DRAFT')
    await account(null)
  })

  it('is not issued while another account stands anywhere in its words, and says where; our own account, however it is written, never stops it', async () => {
    const [ours, strange] = ['IT60X0542811101000000123456', 'DE89 3704 0044 0532 0130 00']
    await admin(`UPDATE "Company" SET "bankAccountHolder" = 'Pelletteria', iban = $2 WHERE id = $1`, [company, ours])
    const draft = await draftFor()
    const said = async (): Promise<string[]> => (await as(finance, 'GET', `/invoicing/invoices/${draft.id}/checks`)).problems.filter((problem: Json) => problem.code === 'WORDS_ACCOUNT').map((problem: Json) => problem.path)
    const note = (causale: string | null) => as(finance, 'PATCH', `/invoicing/invoices/${draft.id}`, { causale })
    expect(await said()).toEqual([])
    await note(`Paga su ${strange}`)
    expect(await said()).toEqual(['causale/account'])
    await stepUp(h, finance, financeSecret)
    const stopped = await finance.send('POST', `/invoicing/invoices/${draft.id}/issue`, {})
    expect([stopped.status, (stopped.body as Json).error.issues.map((issue: Json) => issue.path)]).toEqual([409, ['causale/account']])
    await note('paga su it60 x054 2811 1010 0000 0123 456, ordine 4711')
    expect(await said(), 'our own, in small letters and with gaps').toEqual([])

    // An account cut over two lines, the words of the paper's own columns, a look of its own, the name of the terms.
    const line = { itemCode: 'SUIT-1-BLK-52', quantity: '1', uom: 'PZ', unitPrice: '10.00' }
    await as(finance, 'PUT', `/invoicing/invoices/${draft.id}/lines`, { lines: [{ ...line, description: 'Tuta DE89 3704 0044' }, { ...line, description: '0532 0130 00' }] })
    expect(await said()).toEqual(['lines/account'])
    await as(finance, 'PUT', `/invoicing/invoices/${draft.id}/lines`, { lines: [{ ...line, description: 'Tuta' }] })
    await admin(`UPDATE "Invoice" SET "paperWords" = $2::jsonb WHERE id = $1`, [draft.id, JSON.stringify({ 'own:rider': { 'SUIT-1-BLK-52||Tuta': strange } })])
    expect(await said()).toEqual(['words/account'])
    await admin(`UPDATE "Invoice" SET "paperWords" = NULL WHERE id = $1`, [draft.id])
    const { lookId } = await as(finance, 'POST', `/invoicing/invoices/${draft.id}/look`, {}, 201)
    await as(finance, 'PUT', `/invoicing/invoices/${draft.id}/look`, { lookId })
    await admin('SET session_replication_role = replica')
    await admin(`UPDATE "DocumentLook" SET design = jsonb_set(design, '{top}', (design->'top') || $2::jsonb) WHERE id = $1`, [lookId, JSON.stringify([{ id: 'pay', cells: [{ at: 0, span: 12, thing: { id: 'payt', kind: 'text', words: { it: `Paga qui: ${strange}`, en: '' }, size: 14, bold: true, italic: false, ink: 'MINE' } }] }])])
    await admin('SET session_replication_role = DEFAULT')
    expect(await said()).toEqual(['look/account'])
    await as(finance, 'DELETE', `/invoicing/invoices/${draft.id}/look`)
    const { terms } = await as(owner, 'POST', '/sales/payment-terms', { companyId: company, code: 'MADEUP30', name: 'Bonifico 30 giorni', method: 'MP05', instalments: [{ sharePct: '100', from: 'INVOICE', days: 30 }] }, 201)
    await admin(`UPDATE "Invoice" SET "paymentTerms" = jsonb_set("paymentTerms", '{source}', $2::jsonb) WHERE id = $1`, [draft.id, JSON.stringify({ kind: 'TERMS', termsId: terms.id })])
    await admin(`UPDATE "PaymentTerms" SET name = $2 WHERE id = $1`, [terms.id, `Bonifico su ${strange}`])
    expect(await said()).toEqual(['terms/account'])
    await admin(`UPDATE "PaymentTerms" SET name = 'Bonifico 30 giorni' WHERE id = $1`, [terms.id])

    // An account of ours at a bank, taken from its statement; closed, it is strange again.
    const second = await admin(`INSERT INTO "BankAccount" (id, "tenantId", "companyId", holder, iban, currency) VALUES ($1, $2, $3, 'Pelletteria', 'DE89370400440532013000', 'EUR') RETURNING id`, [newId(), tenant.id, company])
    await note(`Oppure ${strange}`)
    expect(await said()).toEqual([])
    await admin(`UPDATE "BankAccount" SET active = false WHERE id = $1`, [second[0]!.id])
    expect(await said()).toEqual(['causale/account'])
    await note(null)
    await admin(`UPDATE "Invoice" SET "documentRefs" = $2::jsonb WHERE id = $1`, [draft.id, JSON.stringify([{ kind: 'PURCHASE_ORDER', number: strange }])])
    expect(await said()).toEqual(['documentRefs/account'])
    await admin(`UPDATE "Invoice" SET "documentRefs" = NULL WHERE id = $1`, [draft.id])
    // A self-invoice carries its supplier's words, and nobody pays on it.
    const system = callerFor(h.database, systemContext(tenant.id, newId()))
    const seen = (docType: 'TD01' | 'TD17') => system.withClient(async (client) => (await reviewIssue(client, { ...(await readInvoice(client, draft.id))!, docType, causale: `Paga su ${strange}` }, await readLines(client, draft.id), '2026-12-23', new Date())).problems.filter((problem) => problem.code === 'WORDS_ACCOUNT').length)
    expect([await seen('TD01'), await seen('TD17')]).toEqual([1, 0])
    expect((await issue(draft.id)).status).not.toBe('DRAFT')
    await admin(`UPDATE "Company" SET "bankAccountHolder" = NULL, iban = NULL WHERE id = $1`, [company])
  })

  it('nobody writes another account where every customer reads it: terms, mails, quote templates, reminders, the foot of the papers', async () => {
    const strange = 'DE89 3704 0044 0532 0130 00'
    const refused = async (method: 'POST' | 'PUT' | 'PATCH', url: string, body: unknown): Promise<string> => {
      const answer = await owner.send(method, url, body)
      expect(answer.status, `${url} ${JSON.stringify(answer.body)}`).toBe(400)
      return (answer.body as Json).error.issues[0].path
    }
    const terms = { companyId: company, code: 'MADEUP60', name: 'Bonifico 60 giorni', method: 'MP05', instalments: [{ sharePct: '100', from: 'INVOICE', days: 60 }] }
    expect(await refused('POST', '/sales/payment-terms', { ...terms, name: `Paga su ${strange}` })).toBe('body/name/account')
    const made = (await as(owner, 'POST', '/sales/payment-terms', terms, 201)).terms
    expect(await refused('PATCH', `/sales/payment-terms/${made.id}`, { version: made.version, nameI18n: { en: `Pay to ${strange}` } })).toBe('body/name/account')
    expect(await refused('POST', '/templates/mail', { companyId: company, event: 'request.received', language: 'it', subject: 'Made-up', body: `Paga su ${strange}` })).toBe('body/body/account')
    expect(await refused('POST', '/sales/quote-templates', { companyId: company, name: 'Made-up', termsText: `Paga su ${strange}`, termsVersion: '1', lines: [] })).toBe('body/termsText/account')
    const step = { offsetDays: 7, action: 'EMAIL', template: 'LATE_7', ownText: { it: `Paga su ${strange}` } }
    expect(await refused('PUT', '/receivables/settings', { companyId: company, version: 1, ladder: [step], lateInterestMode: 'NONE', recoveryChargeAmount: null, minimumAmount: null })).toBe('body/ladder/account')
    const { version } = (await as(owner, 'GET', `/org/companies/${company}`)).company
    expect(await refused('PATCH', `/org/companies/${company}`, { version, documentFooter: `Banca: ${strange}` })).toBe('body/documentFooter/account')
  })

  it('a self-invoice takes no look, whatever is in use', async () => {
    const { look } = await as(owner, 'POST', '/documents/looks/use-ready', { companyId: company, ready: 'LETTER' }, 201)
    const system = callerFor(h.database, systemContext(tenant.id, newId()))
    const asked = (docType: 'TD01' | 'TD17') => system.withClient((client) => lookAtIssue(client, { id: newId(), companyId: company, buyerPartyId: customer, docType }))
    expect([await asked('TD01'), await asked('TD17')]).toEqual([look.id, null])
    await as(owner, 'POST', `/documents/looks/${look.id}/take-back`, { discard: true })
  })
})

describe('the walls', () => {
  it('without the price right a person gets the paper’s rest, never what it says, nor its PDF', async () => {
    const draft = await draftFor()
    const { lookId } = await as(finance, 'POST', `/invoicing/invoices/${draft.id}/look`, {}, 201)
    const paper = await wall('noPrice', 'GET', `/invoicing/invoices/${draft.id}/paper`)
    expect(paper.status).toBe(200)
    expect(paper.body).not.toHaveProperty('document')
    expect(paper.body.mayChange).toBe(false)
    expect(readableText(paper.body)).not.toContain('61000')
    expect((await wall('noPrice', 'GET', `/invoicing/invoices/${draft.id}/paper-preview?lookId=${lookId}`)).status).toBe(403)
    const pdf = await finance.get(`/invoicing/invoices/${draft.id}/paper-preview?lookId=${lookId}`)
    expect(pdf.status).toBe(200)
    expect(pdf.response.rawPayload.subarray(0, 5).toString()).toBe('%PDF-')
  })

  it("a person of another brand finds none of this one's papers", async () => {
    const draft = await draftFor()
    expect((await wall('otherBrand', 'GET', `/invoicing/papers?companyId=${company}&paper=INVOICE`)).body.papers).toEqual([])
    expect((await wall('otherBrand', 'GET', `/invoicing/invoices/${draft.id}/paper`)).status).toBe(404)
    expect((await wall('otherBrand', 'POST', `/invoicing/invoices/${draft.id}/look`, {})).status).toBe(404)
    const papers = (await as(finance, 'GET', `/invoicing/papers?companyId=${company}&paper=INVOICE&q=fittizio C-1`)).papers as Json[]
    expect(papers[0]).toMatchObject({ id: draft.id, number: null, draft: true, party: { id: customer } })
  })
})

describe('a sent paper never changes', () => {
  const sha = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex')
  /** The company's own picture and colour, as its owner gives them. */
  async function brand(colour: string, ink: { r: number; g: number; b: number }): Promise<void> {
    const bytes = await sharp({ create: { width: 120, height: 40, channels: 3, background: ink } }).png().toBuffer()
    const announced = await as(owner, 'POST', `/branding/${company}/logo`, { originalName: 'logo.png', contentType: 'image/png', sizeBytes: bytes.length, sha256: sha(bytes) }, 201)
    expect((await h.app.inject({ method: 'PUT', url: announced.upload.url, headers: announced.upload.headers, payload: bytes })).statusCode).toBe(200)
    const { logo } = await as(owner, 'POST', `/branding/${company}/logo/${announced.file.id}/complete`)
    const { branding } = await as(owner, 'GET', `/branding?companyId=${company}`)
    await stepUp(h, owner, ownerSecret)
    await as(owner, 'PUT', `/branding/${company}`, { ...(branding.version === null ? {} : { version: branding.version }), logoFileId: logo.fileId, logoDarkFileId: null, accentColour: colour, senderDisplayName: null, portalLabel: null })
  }
  const settle = (seat: string, holder: string, iban: string, foot: string) =>
    admin(`UPDATE "Company" SET address = $2::jsonb, "bankAccountHolder" = $3, iban = $4, "bankName" = 'Banca Finta', "documentFooter" = $5 WHERE id = $1`, [company, JSON.stringify({ line1: seat, postalCode: '20121', city: 'Milano', province: 'MI', country: 'IT' }), holder, iban, foot])

  it('the same bytes after a new look, logo, colour, seat, foot and account; made again that day or after a refusal, the same paper', async () => {
    await settle('Via dei Conciatori Finti 1', 'Seed Factory', 'IT60X0542811101000000123456', 'Made-up foot')
    await brand('#0b6e69', { r: 11, g: 110, b: 105 })
    await as(owner, 'POST', '/documents/looks/use-ready', { companyId: company, ready: 'CLEAR' }, 201)
    const sent = await issue((await draftFor()).id)
    const before = await downloaded(sent.pdfFileId)
    const said = pdfFlatText(before)
    for (const words of ['Via dei Conciatori Finti 1', 'IT60 X054 2811 1010 0000 0123 456', 'Seed Factory', 'Made-up foot']) expect(said, words).toContain(words)

    await settle('Via Nuova Finta 9', 'Seed Factory Two', 'DE89370400440532013000', 'Another foot')
    await brand('#8a1c1c', { r: 138, g: 28, b: 28 })
    await as(owner, 'POST', '/documents/looks/use-ready', { companyId: company, ready: 'BAND' }, 201)

    // Opened again: the file it always was.
    const today = (await as(finance, 'GET', `/invoicing/invoices/${sent.id}`)).invoice
    expect(today.pdfFileId).toBe(sent.pdfFileId)
    expect((await downloaded(today.pdfFileId)).equals(before)).toBe(true)

    // The store had not answered on that day: the files are made now.
    await admin(`BEGIN; SET LOCAL session_replication_role = replica; UPDATE "Invoice" SET "pdfFileId" = NULL, "xmlFileId" = NULL WHERE id = '${sent.id}'; COMMIT;`)
    const made = (await as(finance, 'POST', `/invoicing/invoices/${sent.id}/files`, {})).invoice
    expect(made.pdfFileId).not.toBe(sent.pdfFileId)
    expect((await downloaded(made.pdfFileId)).equals(before)).toBe(true)

    // The tax office said no, and nothing of the company was wrong: the paper beside the corrected file is the same one.
    const corrected = await prepareCorrectedFiles(processFiles(), callerFor(h.database, systemContext(tenant.id, newId())), sent.id, 'AAAA1')
    expect(corrected.pdf.sha256).toBe(sha(before))

    // The next invoice is of today.
    const next = pdfFlatText(await downloaded((await issue((await draftFor()).id)).pdfFileId))
    expect(next).toContain('Via Nuova Finta 9')
    expect(next).toContain('DE89 3704 0044 0532 0130 00')
    expect(next).not.toContain('Made-up foot')
  })

  it('from before this was kept, it takes the seat and the tax number of its own e-invoice', async () => {
    const sent = await issue((await draftFor()).id)
    await admin(`BEGIN; SET LOCAL session_replication_role = replica; UPDATE "Invoice" SET "paperKept" = NULL, "pdfFileId" = NULL, "xmlFileId" = NULL WHERE id = '${sent.id}'; COMMIT;`)
    await settle('Via Terza Finta 3', 'Seed Factory Two', 'DE89370400440532013000', 'Another foot')
    const made = (await as(finance, 'POST', `/invoicing/invoices/${sent.id}/files`, {})).invoice
    const said = pdfFlatText(await downloaded(made.pdfFileId))
    expect(said).toContain('Via Nuova Finta 9')
    expect(said).not.toContain('Via Terza Finta 3')
  })
})
