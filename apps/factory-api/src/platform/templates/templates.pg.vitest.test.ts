import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { DocumentTemplateKind } from '@nexus/factory-db'
import { newId } from '@nexus/factory-domain/core/ids'
import { composeDocument } from '@nexus/factory-domain/documents/compose'
import { sampleDocument } from '@nexus/factory-domain/documents/sample'
import { DOCUMENT_TEMPLATE_KINDS } from '@nexus/factory-domain/templates/documents'
import { callerFor, type CommandCaller } from '../../core/command'
import { addTenant, addUser, Browser, enrolTotp, startHarness, type Harness, type TestTenant } from '../auth/sessions/testing/harness'
import { companyLegalOf } from '../documents/documents'
import { systemContext } from '../outbox/system'
import { mailWordsOf } from './active'

/**
 * Templates (B-W2b-422; PLT-131, PLT-232, COL-016) on the local stack: a throwaway PostgreSQL 17 database from the
 * migrations (the runtime login: row-level security and the …_config_templates_w2b_guards triggers are real), the real
 * office sign-in, real HTTP with cookies and CSRF. Two tenants; every company, person, address and word is made up. Run with
 * `node scripts/factory/run-pg-tests.mjs platform/templates`.
 */

type Json = Record<string, any>

let h: Harness
let tenant: TestTenant
let tenantB: TestTenant
let owner: Browser
let sales: Browser
let finance: Browser
let readOnly: Browser
let ownerB: Browser
let companyA: string
let companyA2: string
const party = newId()
const contactEn = newId()
const contactNone = newId()
const contactDe = newId()

const admin = async (sql: string, values: unknown[] = []): Promise<Json[]> => (await h.db.admin.query(sql, values)).rows as Json[]
const system = (tenantId = tenant.id): CommandCaller => callerFor(h.database, systemContext(tenantId, newId()))
const del = (browser: Browser, url: string) => browser.send('DELETE' as never, url)
const events = async (type: string): Promise<Json[]> => admin(`SELECT payload FROM "OutboxEvent" WHERE "tenantId" = $1 AND type = $2 ORDER BY "occurredAt", id`, [tenant.id, type])

async function signedIn(target: TestTenant, email: string, role: string): Promise<Browser> {
  const user = await addUser(h, target, { email, role })
  const browser = new Browser(h.app)
  const answer = await browser.signIn(target.slug, user.email, user.password)
  if (answer.status !== 200) throw new Error(`sign-in ${email}: ${answer.status} ${JSON.stringify(answer.body)}`)
  // Office roles that ask two-factor give their permissions once it is set up.
  await enrolTotp(h, browser)
  return browser
}

beforeAll(async () => {
  h = await startHarness('templates')
  tenant = await addTenant(h, 'tpl-a', 2)
  tenantB = await addTenant(h, 'tpl-b')
  companyA = tenant.companies[0]!.id
  companyA2 = tenant.companies[1]!.id
  // Company C1's legal data (made up): the documents print it.
  await admin(
    `UPDATE "Company" SET "vatNumber" = 'IT00000000000', "fiscalCode" = '00000000000', "reaOffice" = 'FI', "reaNumber" = '123456', "shareCapital" = 10000, "tradeName" = 'Esempio Moto', pec = 'tpl-a@pec.example.com',
       address = '{"line1":"Via Esempio 1","postalCode":"50100","city":"Firenze","province":"FI","country":"IT"}'::jsonb, "documentFooter" = 'Company footer (made up)'
     WHERE id = $1`,
    [companyA],
  )
  await admin(`INSERT INTO "Party" (id, "tenantId", "companyId", code, kind, "legalName", roles, language) VALUES ($1, $2, $3, 'CLI-T1', 'ORGANISATION', 'Cliente Esempio S.r.l.', '{CUSTOMER}', 'it')`, [party, tenant.id, companyA])
  for (const [id, name, language] of [[contactEn, 'Ann Example', 'en'], [contactNone, 'Bruno Esempio', null], [contactDe, 'Greta Beispiel', 'de']] as const) {
    await admin(`INSERT INTO "PartyContact" (id, "tenantId", "partyId", name, email, language, "updatedAt") VALUES ($1, $2, $3, $4, $5, $6, now())`, [id, tenant.id, party, name, `${name.split(' ')[0]!.toLowerCase()}@cliente-esempio.example.com`, language])
  }
  owner = await signedIn(tenant, 'owner@tpl-a.example.com', 'owner')
  sales = await signedIn(tenant, 'sales@tpl-a.example.com', 'sales')
  finance = await signedIn(tenant, 'finance@tpl-a.example.com', 'finance')
  readOnly = await signedIn(tenant, 'reader@tpl-a.example.com', 'read_only')
  ownerB = await signedIn(tenantB, 'owner@tpl-b.example.com', 'owner')
}, 180_000)

afterAll(async () => {
  await h?.close()
}, 60_000)

// A company's document templates are written no longer (how a paper looks and what it adds is a look's: platform/documents/looks);
// the ones in use print on, on every paper no look dresses.
describe('the document templates written before there were looks', () => {
  const day = '2026-11-14'
  /** Born a draft, then published: the database takes it in no other way. */
  const inUse = async (kind: string, language: string, words: { header?: string; terms?: string; footer?: string; fieldsShown: string[] }) => {
    const id = newId()
    await admin(`INSERT INTO "DocumentTemplate" (id, "tenantId", "companyId", kind, language, revision, key, header, terms, footer, "fieldsShown") VALUES ($1, $2, $3, $4::"DocumentTemplateKind", $5, 1, $6, $7, $8, $9, $10)`, [
      id,
      tenant.id,
      companyA,
      kind,
      language,
      `doc:${kind}:${companyA}:${language}:1`,
      words.header ?? null,
      words.terms ?? null,
      words.footer ?? null,
      words.fieldsShown,
    ])
    await admin(`UPDATE "DocumentTemplate" SET status = 'ACTIVE', "publishedAt" = now(), "publishedById" = $2 WHERE id = $1`, [id, newId()])
  }

  it("the kinds are the database's; there is no route to write one any more", async () => {
    expect([...DOCUMENT_TEMPLATE_KINDS].sort()).toEqual(Object.values(DocumentTemplateKind).sort())
    expect((await owner.get(`/templates/documents?companyId=${companyA}`)).status).toBe(404)
    expect((await owner.post('/templates/documents', { companyId: companyA, kind: 'QUOTE', language: 'it' })).status).toBe(404)
  })

  it('one in use prints its words and columns; another language, company or tenant prints the code layout', async () => {
    await inUse('QUOTE', 'it', { header: 'Offerta {{quote.number}} per {{party.name}}:', terms: 'Condizioni (inventate).\nSeconda riga.', footer: 'Grazie da {{company.name}}.', fieldsShown: ['unitPrice', 'discount'] })
    const company = await companyLegalOf(system(), companyA)
    const composed = composeDocument(sampleDocument('QUOTE', 'it', company, day))
    expect(composed).toMatchObject({ layout: 'QUOTE/2+t1', intro: 'Offerta SAMPLE per Example Customer S.r.l.:', terms: 'Condizioni (inventate).\nSeconda riga.', footer: { text: 'Grazie da Esempio Moto.' } })
    expect(composed.table.columns.map((column) => column.key)).toEqual(['description', 'quantity', 'unitPrice', 'discount', 'amount'])
    expect(composeDocument(sampleDocument('QUOTE', 'en', company, day)).layout).toBe('QUOTE/2')
    expect(composeDocument(sampleDocument('QUOTE', 'it', await companyLegalOf(system(), companyA2), day)).layout).toBe('QUOTE/2')
  })

  it('the proforma and the commercial invoice keep every line the law or customs needs under their words', async () => {
    await inUse('PROFORMA', 'it', { header: 'Proforma {{proforma.number}} per {{party.name}}.', terms: 'Resa {{document.deliveryTerms}} (parole inventate).', footer: 'Grazie da {{company.name}}.', fieldsShown: ['code'] })
    await inUse('COMMERCIAL_INVOICE', 'en', { header: 'Commercial invoice {{commercialInvoice.number}} of {{commercialInvoice.date}}: goods for {{commercialInvoice.destination}}.', terms: 'Made-up terms of sale.', fieldsShown: ['code', 'uom'] })
    const company = await companyLegalOf(system(), companyA)
    // A copy carries no template: the code's layout, to compare with.
    const plain = (type: 'PROFORMA' | 'COMMERCIAL_INVOICE', language: 'it' | 'en') => composeDocument(sampleDocument(type, language, { ...company }, day))

    const printed = composeDocument(sampleDocument('PROFORMA', 'it', company, day))
    expect(printed).toMatchObject({ layout: 'PROFORMA/1+t1', intro: 'Proforma SAMPLE per Example Customer S.r.l..', terms: 'Resa EXW (parole inventate).', footer: { text: 'Grazie da Esempio Moto.' } })
    expect(printed.table.columns.map((column) => column.key)).toEqual(['code', 'description', 'quantity', 'unitPrice', 'vat', 'amount'])
    const proformaPlain = plain('PROFORMA', 'it')
    expect(proformaPlain).toMatchObject({ layout: 'PROFORMA/1', footer: { text: 'Company footer (made up)' } })
    // "Not a tax document" and the purpose's notice, the facts, the legal lines and the totals stay as the code prints them.
    expect(printed.notices).toEqual(proformaPlain.notices)
    expect(printed.notices).toHaveLength(2)
    expect(printed.facts).toEqual(proformaPlain.facts)
    expect(printed.issuer.lines).toEqual(proformaPlain.issuer.lines)
    expect(printed.footer.legal).toBe(proformaPlain.footer.legal)
    expect(printed.totals).toEqual(proformaPlain.totals)

    const customs = composeDocument(sampleDocument('COMMERCIAL_INVOICE', 'en', company, day))
    expect(customs).toMatchObject({ layout: 'COMMERCIAL_INVOICE/1+t1', intro: 'Commercial invoice SAMPLE of 14 Nov 2026: goods for Switzerland.', terms: 'Made-up terms of sale.', footer: { text: 'Company footer (made up)' } })
    const customsPlain = plain('COMMERCIAL_INVOICE', 'en')
    // The exporter's EORI, the reason and the destination; the customs values and the non-taxable export notices.
    expect(customs.facts).toEqual(customsPlain.facts)
    expect(customs.notices).toEqual(customsPlain.notices)
    expect(customs.notices).toHaveLength(2)
    expect(customs.issuer.lines).toEqual(customsPlain.issuer.lines)
    expect(customs.footer.legal).toBe(customsPlain.footer.legal)
    expect(customs.table.columns.map((column) => column.key)).toEqual(customsPlain.table.columns.map((column) => column.key))
  })
})

describe('e-mail templates (PLT-232)', () => {
  it("lists the events with the code's words, writes a company's draft from them, refuses an unknown placeholder, previews it", async () => {
    const offered = await owner.get('/templates/mail/events')
    expect(offered.status).toBe(200)
    // B-TH-279: the request mails and the new-message notice joined the two of B-W2b-422.
    expect(offered.body.events.map((entry: Json) => entry.event)).toEqual(['service.status_changed', 'shipping.tracking_link', 'request.received', 'request.need_info', 'request.declined', 'thread.message_posted'])
    const made = await owner.post('/templates/mail', { companyId: companyA, event: 'service.status_changed', language: 'it' })
    expect(made.status, JSON.stringify(made.body)).toBe(201)
    expect(made.body.template).toMatchObject({ companyId: companyA, revision: 1, status: 'DRAFT', subject: 'Pratica di assistenza {{case.number}}: {{case.status}}' })
    const bad = await owner.put(`/templates/mail/${made.body.template.id}`, { version: made.body.template.version, body: 'Gentile {{contact.name}}, il suo ordine {{order.number}}.' })
    expect(bad.status).toBe(400)
    const saved = await owner.put(`/templates/mail/${made.body.template.id}`, { version: made.body.template.version, subject: '{{company.name}} · pratica {{case.number}}', body: 'Gentile {{contact.name}},\nla pratica {{case.number}} è {{case.status}}.\n\n{{message}}\n\n{{company.legalName}}' })
    expect(saved.status, JSON.stringify(saved.body)).toBe(200)
    const preview = await owner.post(`/templates/mail/${made.body.template.id}/preview`, {})
    expect(preview.status).toBe(200)
    expect(preview.body).toEqual({ subject: 'Esempio Moto · pratica SVC-2026-0042', body: 'Gentile Anna Esempio,\nla pratica SVC-2026-0042 è in lavorazione.\n\nIl tecnico vi chiamerà domani in mattinata.\n\nTest company C1', missing: [] })
    const published = await owner.post(`/templates/mail/${made.body.template.id}/publish`, { version: saved.body.template.version })
    expect(published.status).toBe(200)
  })

  it("the mail reads the company's own version, else every company's, else the code's words", async () => {
    const all = await owner.post('/templates/mail', { companyId: null, event: 'service.status_changed', language: 'it', subject: 'Gruppo · pratica {{case.number}}' })
    expect(all.status, JSON.stringify(all.body)).toBe(201)
    expect((await owner.post(`/templates/mail/${all.body.template.id}/publish`, { version: all.body.template.version })).status).toBe(200)
    const values = { 'case.number': 'SVC-9', 'case.status': 'risolta', 'case.sentence': '', 'contact.name': 'Ann', message: '', 'company.name': 'Esempio Moto', 'company.legalName': 'Test company C1', 'company.tradeName': 'Esempio Moto' }
    const read = (companyId: string, language: string) => system().withClient((db) => mailWordsOf(db, systemContext(tenant.id, newId()), { companyId, event: 'service.status_changed', language, values }))
    expect(await read(companyA, 'it')).toEqual({ subject: 'Esempio Moto · pratica SVC-9', body: 'Gentile Ann,\nla pratica SVC-9 è risolta.\n\nTest company C1' })
    expect((await read(companyA2, 'it'))?.subject).toBe('Gruppo · pratica SVC-9')
    expect(await read(companyA, 'en')).toBeNull()
    // A floor or partner context reads no template (the code's words go).
    expect(await system().withClient((db) => mailWordsOf(db, { audience: 'floor' }, { companyId: companyA, event: 'service.status_changed', language: 'it', values }))).toBeNull()
    // Every company's templates need the permission over every company: the list says who may.
    const list = await owner.get(`/templates/mail?companyId=${companyA2}`)
    expect(list.body.mayManage).toEqual({ company: true, all: true })
    expect(list.body.slots.find((slot: Json) => slot.event === 'service.status_changed' && slot.language === 'it')).toMatchObject({ inUse: 'ALL', company: { active: null }, all: { active: { revision: 1 } } })
    expect((await finance.post('/templates/mail', { companyId: null, event: 'service.status_changed', language: 'en' })).status).toBe(403)
  })
})

describe('saved replies (COL-016)', () => {
  let own: Json
  let shared: Json

  it('a person keeps their own, the administrator keeps shared ones; nobody else sees another person’s own', async () => {
    const made = await finance.post('/templates/replies', { name: 'Promemoria (mio)', language: 'it', body: 'Gentile {{contact.name}}, le scrivo per {{party.name}}. {{me.name}}', recordType: 'Party', companyId: null, shared: false })
    expect(made.status, JSON.stringify(made.body)).toBe(201)
    own = made.body.reply
    expect(own).toMatchObject({ shared: false, owner: { name: 'finance' }, mayChange: true })
    // REFUSED: a shared reply without email.replies.share; a placeholder the record type does not fill.
    expect((await finance.post('/templates/replies', { name: 'Shared', language: 'it', body: 'x', recordType: null, companyId: null, shared: true })).status).toBe(403)
    expect((await owner.post('/templates/replies', { name: 'Delay', language: 'en', body: '{{order.number}}', recordType: 'Party', companyId: null, shared: true })).status).toBe(400)
    const team = await owner.post('/templates/replies', { name: 'Delay notice', language: 'en', body: 'Dear {{contact.name}},\nwe are late for {{party.name}}.\n{{company.name}}, {{today}}', recordType: null, companyId: companyA, shared: true })
    expect(team.status, JSON.stringify(team.body)).toBe(201)
    shared = team.body.reply
    const salesList = await sales.get('/templates/replies')
    expect(salesList.body).toMatchObject({ replies: [{ name: 'Delay notice', shared: true, owner: null, mayChange: false }], mayShare: false })
    const financeList = await finance.get('/templates/replies?language=en')
    expect(financeList.body.replies).toEqual([expect.objectContaining({ name: 'Delay notice', shared: true, mayChange: false })])
    expect((await sales.put(`/templates/replies/${own.id}`, { version: own.version, name: 'Taken' })).status).toBe(404)
    expect((await finance.put(`/templates/replies/${shared.id}`, { version: shared.version, name: 'Mine now' })).status).toBe(403)
  })

  it("fills a reply with a record's values for the message box (nothing is sent)", async () => {
    const filled = await finance.post(`/templates/replies/${own.id}/fill`, { recordType: 'Party', recordId: party, contactId: contactEn })
    expect(filled.status, JSON.stringify(filled.body)).toBe(200)
    // th-backend-g step 1 (#1591): + the audience the numbers were written for (a mail: CUSTOMER) and the record numbers used (none here).
    expect(filled.body).toEqual({ body: 'Gentile Ann Example, le scrivo per Cliente Esempio S.r.l.. finance', language: 'it', missing: [], audience: 'CUSTOMER', numbers: [] })
    const noContact = await sales.post(`/templates/replies/${shared.id}/fill`, { recordType: 'Party', recordId: party })
    expect(noContact.body.missing).toEqual(['contact.name'])
    expect(noContact.body.body.startsWith('Dear ,\nwe are late for Cliente Esempio S.r.l..\nEsempio Moto, ')).toBe(true)
    expect((await ownerB.post(`/templates/replies/${shared.id}/fill`, { recordType: 'Party', recordId: party })).status).toBe(404)
    const outbound = await admin(`SELECT count(*)::int AS n FROM "EmailOutbound" WHERE "tenantId" = $1`, [tenant.id])
    expect(outbound[0]!.n).toBe(0)
    const changed = await owner.put(`/templates/replies/${shared.id}`, { version: shared.version, name: 'Delay notice (v2)' })
    expect(changed.status).toBe(200)
    expect((await del(sales, `/templates/replies/${shared.id}?version=${changed.body.reply.version}`)).status).toBe(403)
    expect((await del(owner, `/templates/replies/${shared.id}?version=${changed.body.reply.version}`)).status).toBe(200)
    expect((await events('saved_reply.changed')).map((row) => row.payload.change)).toEqual(['CREATED', 'CREATED', 'EDITED', 'DELETED'])
  })
})

describe("the partner contact's language (PLT-131)", () => {
  it("is the contact's, else the party's; English for a language documents are not written in", async () => {
    // B-TH-098 (#1584): + the language of a message (five languages; the documents' language stays above).
    expect((await sales.get(`/templates/language?partyId=${party}&contactId=${contactEn}`)).body).toEqual({ partyId: party, contactId: contactEn, language: 'en', source: 'CONTACT', notOffered: null, message: { language: 'en', source: 'CONTACT', notOffered: null, read: true } })
    expect((await sales.get(`/templates/language?partyId=${party}&contactId=${contactNone}`)).body).toMatchObject({ language: 'it', source: 'PARTY' })
    expect((await sales.get(`/templates/language?partyId=${party}&contactId=${contactDe}`)).body).toMatchObject({ language: 'en', source: 'CONTACT', notOffered: 'de' })
    expect((await sales.get(`/templates/language?partyId=${party}&contactId=${newId()}`)).status).toBe(400)
    expect((await ownerB.get(`/templates/language?partyId=${party}`)).status).toBe(404)
  })

  it('lists the contacts with their own language and what goes out, a page at a time', async () => {
    const page = await sales.get('/templates/languages/contacts?limit=2')
    expect(page.status).toBe(200)
    expect(page.body.contacts.map((contact: Json) => [contact.name, contact.own, contact.language, contact.source])).toEqual([
      ['Ann Example', 'en', 'en', 'CONTACT'],
      ['Bruno Esempio', null, 'it', 'PARTY'],
    ])
    const next = await sales.get(`/templates/languages/contacts?limit=2&cursor=${page.body.nextCursor}`)
    expect(next.body).toMatchObject({ contacts: [{ name: 'Greta Beispiel', language: 'en', notOffered: 'de', party: { code: 'CLI-T1' } }], nextCursor: null })
    expect((await ownerB.get('/templates/languages/contacts')).body.contacts).toEqual([])
  })

  it('N33: the bar asks the language they read, what goes out and where it comes from, as the list says them', async () => {
    const ask = async (f: string) => (await sales.get(`/templates/languages/contacts?limit=50&f=${encodeURIComponent(f)}`)).body.contacts as Json[]
    const all = await ask('')
    const names = (rows: Json[]) => rows.map((row) => row.name)
    for (const out of ['it', 'en']) expect(names(await ask(`out:${out}`)), out).toEqual(names(all.filter((row) => row.language === out)))
    for (const from of ['CONTACT', 'PARTY']) expect(names(await ask(`from:${from}`)), from).toEqual(names(all.filter((row) => row.source === from)))
    expect(names(await ask('reads:de'))).toEqual(['Greta Beispiel'])
    expect(names(await ask(`organisation:${party};email:no`))).toEqual(names(all.filter((row) => row.party.id === party && row.email === null)))
    const choices = (await sales.get('/list-filters/admin.languages.partners/reads')).body.choices.map((choice: Json) => choice.value)
    expect(choices).toEqual(expect.arrayContaining(['de', 'en', 'it']))
  })
})
