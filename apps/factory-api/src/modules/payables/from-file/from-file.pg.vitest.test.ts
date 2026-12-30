import { fileURLToPath } from 'node:url'
import { deflateRawSync } from 'node:zlib'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
import { addDays } from '@nexus/factory-domain/money/currency/rates'
import { businessDate } from '@nexus/factory-domain/core/time'
import { supplierInvoiceXml, type SupplierXmlInput } from '@nexus/factory-domain/payables/testing'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedAccounting } from '../../../../../../packages/factory-db/seed/accounting'
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedIntegration } from '../../../../../../packages/factory-db/seed/integration'
import { seed as seedInventory } from '../../../../../../packages/factory-db/seed/inventory'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { FakeSdi } from '../../../adapters/sdi/fake'
import { buildApp } from '../../../core/app'
import { callerFor } from '../../../core/command'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { startHarness, type Harness } from '../../../platform/auth/sessions/testing/harness'
import { createGateway } from '../../../platform/gateway/gateway'
import { systemContext } from '../../../platform/outbox/system'
import { readableText } from '../../../testing/readable'
import { createPayablesSdi, usePayablesSdi } from '../sdi'
import { approveProposal, recordProposalPaid } from '../proposal/proposals'
import { addedFirstSupplier } from '../to-pay/who-says-yes'

/**
 * Suppliers' e-invoices from their files, through the app's routes on a throwaway PostgreSQL 17 database: what is in each file, what comes in, what
 * stays out and why; the same file twice, two people at once, a new supplier, a closed month; a person brought it, so another one says yes; and the
 * way back. Every name, number and amount is made up. Run with `node scripts/factory/run-pg-tests.mjs modules/payables/from-file`.
 */

type Json = Record<string, any>
const NS = 'from-file'
const id = (key: string): string => seedUuid(NS, key)
const A = { tenant: id('tenant'), company: id('company:A'), P1: id('party:P1'), P2: id('party:P2'), sdi: id('integration:account:sdi'), site: id('site:A1') }
const VAT = { company: '00000003038', P2: '00000002022', stranger: '00000004044', fresh: '00000006064', other: '00000007070', later: '00000008086', soft: '00000009092', fabrics: '00000010108', zips: '00000011114', threads: '00000012120', dyes: '00000013136', pair: '00000014142', laces: '00000015156', shared: '00000016162' } as const
/** A made-up VAT number with the right last digit. */
const vatOf = (n: number): string => {
  const ten = String(n).padStart(10, '0')
  const sum = [...ten].reduce((all, digit, at) => all + (at % 2 === 0 ? Number(digit) : Number(digit) * 2 - (Number(digit) > 4 ? 9 : 0)), 0)
  return `${ten}${(10 - (sum % 10)) % 10}`
}
const TODAY = businessDate(new Date())
/** The Monday of a day's week. */
const monday = (day: string): string => addDays(day, -((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7))

const grant = (permissions: Permission[], parties: Grant['parties'] = 'all'): Grant => ({ permissions, companies: 'all', sites: 'all', parties })
const office = (grants: Grant[]): SessionContext => ({ audience: 'office', tenantId: A.tenant, actorId: newId(), grants })
const BRINGS: Permission[] = ['payables.view', 'payables.manage', 'payables.approve', 'payables.pay', 'payables.proposals.manage', 'payables.proposals.approve', 'money.cost']
const SESSIONS: Record<string, SessionContext> = {
  /** Brings the files in, and may add suppliers. */
  owner: office([grant([...BRINGS, 'parties.view', 'parties.manage'])]),
  second: office([grant([...BRINGS, 'parties.view', 'parties.manage'])]),
  /** The same, over this company only. */
  oneCompany: office([{ ...grant([...BRINGS, 'parties.view', 'parties.manage']), companies: [A.company] }]),
  /** Brings files, adds nobody. */
  clerk: office([grant(BRINGS)]),
  /** Looks after one supplier. */
  limited: office([grant([...BRINGS, 'parties.manage'], [A.P1])]),
  /** Sees no costs. */
  blind: office([grant(['payables.view', 'payables.manage'])]),
  reader: office([grant(['payables.view', 'money.cost'])]),
}

let h: Harness
let app: FastifyInstance
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await h.db.admin.query(sql, values)).rows as T[]
async function call(session: string, method: 'GET' | 'POST' | 'PUT', url: string, payload?: unknown, status = 200, key: string = newId()): Promise<Json> {
  const answer = await app.inject({ method, url, headers: { 'x-test-session': session, 'idempotency-key': key }, ...(payload === undefined ? {} : { payload: payload as object }) })
  expect(answer.statusCode, `${method} ${url} ${answer.body}`).toBe(status)
  return answer.json() as Json
}

interface Sent {
  readonly name: string
  readonly content: string
}
const file = (name: string, content: string | Buffer): Sent => ({ name, content: Buffer.from(content).toString('base64') })
const xmlOf = (number: string, over: Partial<SupplierXmlInput> = {}): string =>
  supplierInvoiceXml({ supplierVat: VAT.P2, buyerVat: VAT.company, number, date: addDays(TODAY, -3), lines: [{ description: 'Fodera di prova', quantity: '10', unitPrice: '4.00' }], ...over }).xml
const invoice = (number: string, over: Partial<SupplierXmlInput> = {}): Sent => file(`IT${over.supplierVat ?? VAT.P2}_${number.replace(/\W/g, '')}.xml`, xmlOf(number, over))
const look = (session: string, files: readonly Sent[]) => call(session, 'POST', '/payables/invoice-files/look', { companyId: A.company, files })
const take = (session: string, files: readonly Sent[], more: Json = {}, key?: string) => call(session, 'POST', '/payables/invoice-files', { companyId: A.company, files, ...more }, 200, key)
const said = (answer: Json) => answer.rows.map((row: Json) => [row.name, row.state, row.why])
const rowsOf = (number: string) => admin(`SELECT id, source::text AS source, status::text AS status, "createdById" AS by, "receivedOn"::text AS received, "xmlFileId" AS xml, "docType" AS doc, "sdiIdentifier" AS sdi, "partyId" AS party, "grossTotal" AS gross FROM "SupplierInvoice" WHERE number = $1 ORDER BY "createdAt"`, [number])

/** A ZIP by hand: each entry packed, the way a computer writes one. */
function zip(entries: readonly { readonly name: string; readonly body: Buffer }[]): Buffer {
  const parts: Buffer[] = []
  const directory: Buffer[] = []
  let at = 0
  for (const entry of entries) {
    const packed = deflateRawSync(entry.body)
    const name = Buffer.from(entry.name)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(8, 8)
    local.writeUInt32LE(packed.length, 18)
    local.writeUInt32LE(entry.body.length, 22)
    local.writeUInt16LE(name.length, 26)
    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(8, 10)
    central.writeUInt32LE(packed.length, 20)
    central.writeUInt32LE(entry.body.length, 24)
    central.writeUInt16LE(name.length, 28)
    central.writeUInt32LE(at, 42)
    parts.push(local, name, packed)
    directory.push(central, name)
    at += 30 + name.length + packed.length
  }
  const middle = Buffer.concat(directory)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(entries.length, 8)
  end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(middle.length, 12)
  end.writeUInt32LE(at, 16)
  return Buffer.concat([...parts, middle, end])
}
/** A made-up signed envelope around a file (nobody checks the signature here). */
function signed(content: Buffer): Buffer {
  const part = (tag: number, ...inside: Buffer[]): Buffer => {
    const body = Buffer.concat(inside)
    const size = body.length < 0x80 ? Buffer.from([body.length]) : Buffer.from([0x83, body.length >> 16, (body.length >> 8) & 0xff, body.length & 0xff])
    return Buffer.concat([Buffer.from([tag]), size, body])
  }
  const oid = (last: number) => part(0x06, Buffer.from([0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x07, last]))
  return part(0x30, oid(2), part(0xa0, part(0x30, part(0x02, Buffer.from([1])), part(0x31), part(0x30, oid(1), part(0xa0, part(0x04, content))), part(0x31))))
}

beforeAll(async () => {
  h = await startHarness('from_file')
  await seedCore({ db: h.database, namespace: NS })
  await seedInventory({ db: h.database, namespace: NS })
  await seedAccounting({ db: h.database, namespace: NS })
  await seedIntegration({ db: h.database, namespace: NS })
  await admin(`UPDATE "IntegrationAccount" SET "rateLimitPerMinute" = 6000, "rateLimitBurst" = 1000, "callTimeoutMs" = 2000, "circuitFailureThreshold" = 1000 WHERE provider IN ('R2', 'SDI')`)
  await admin(`UPDATE "Company" SET "vatNumber" = $2, "fiscalCode" = $3 WHERE id = $1`, [A.company, `IT${VAT.company}`, VAT.company])
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database: h.database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null), logger: false },
  )
}, 300_000)

afterAll(async () => {
  usePayablesSdi(undefined)
  await app?.close()
  await h?.close()
}, 60_000)

describe('looking at files', () => {
  it('says what each one is, and writes nothing', async () => {
    const before = await admin('SELECT count(*)::int AS n FROM "SupplierInvoice"')
    const answer = await look('owner', [
      invoice('LOOK/1'),
      file('scansione.pdf', '%PDF-1.7 made up'),
      file('foto.xml', 'not an invoice'),
      file(`IT${VAT.P2}_00001_MT_001.xml`, '<?xml version="1.0"?><FileMetadati><Prova/></FileMetadati>'),
      invoice('LOOK/2', { buyerVat: VAT.stranger, buyerName: 'Altra Fabbrica Fittizia S.r.l.' }),
      invoice('LOOK/3', { supplierVat: VAT.company, buyerVat: VAT.stranger, buyerName: 'Cliente Fittizio S.r.l.' }),
      invoice('LOOK/4', { supplierVat: VAT.fresh, supplierName: 'Bottoni Fittizi S.r.l.' }),
      invoice('LOOK/5', { date: addDays(TODAY, 4) }),
    ])
    expect(said(answer)).toEqual([
      [`IT${VAT.P2}_LOOK1.xml`, 'READY', null],
      ['scansione.pdf', 'NO', 'PDF'],
      ['foto.xml', 'NO', 'NOT_AN_INVOICE'],
      [`IT${VAT.P2}_00001_MT_001.xml`, 'NOTICE', 'NOTICE'],
      [`IT${VAT.P2}_LOOK2.xml`, 'NO', 'OTHER_ADDRESSEE'],
      [`IT${VAT.company}_LOOK3.xml`, 'NO', 'OURS'],
      [`IT${VAT.fresh}_LOOK4.xml`, 'NEW', null],
      [`IT${VAT.P2}_LOOK5.xml`, 'NO', 'FUTURE'],
    ])
    expect(answer.rows[0]).toMatchObject({ sender: { name: 'Conceria Fittizia S.r.l.', taxNumber: `IT${VAT.P2}` }, invoices: [{ id: null, number: 'LOOK/1', kind: 'INVOICE', amount: 4_880, currency: 'EUR' }] })
    expect(answer.rows[4]).toMatchObject({ who: 'Altra Fabbrica Fittizia S.r.l.', invoices: [] })
    expect(await admin('SELECT count(*)::int AS n FROM "SupplierInvoice"')).toEqual(before)
  })

  it('opens a signed file and a ZIP of a whole month; what is no invoice in it is said by its name', async () => {
    const letters = Buffer.from(xmlOf('LET/1').replace('UTF-8', 'windows-1252').replace('Fodera di prova', 'Qualità di prova'), 'latin1')
    const month = zip([
      { name: 'dicembre/', body: Buffer.alloc(0) },
      { name: 'dicembre/uno.xml', body: Buffer.from(xmlOf('ZIP/1')) },
      { name: 'dicembre/due.xml.p7m', body: signed(Buffer.from(xmlOf('ZIP/2'))) },
      { name: 'dicembre/due di nuovo.xml', body: Buffer.from(xmlOf('ZIP/2')) },
      { name: '__MACOSX/dicembre/._uno.xml', body: Buffer.from('x') },
      { name: 'dicembre/tre.pdf', body: Buffer.from('%PDF-1.4') },
      { name: 'dicembre/lettere.xml', body: letters },
    ])
    const answer = await look('owner', [file('dicembre.zip', month), file('rotto.zip', month.subarray(0, 200))])
    expect(said(answer)).toEqual([['uno.xml', 'READY', null], ['due.xml.p7m', 'READY', null], ['due di nuovo.xml', 'HERE', null], ['tre.pdf', 'NO', 'PDF'], ['lettere.xml', 'READY', null], ['rotto.zip', 'NO', 'BROKEN']])
    expect(answer.rows[0].zip).toBe('dicembre.zip')
  })

  it('no amount travels without the right to see costs; who looks after one supplier is told nothing of the others; who only reads brings nothing', async () => {
    expect(readableText(await look('blind', [invoice('BLIND/1')]))).not.toMatch(/4880|"amount"/)
    // The same answer for a supplier that is there and for one that nobody knows.
    const answer = await look('limited', [invoice('WALL/1'), invoice('WALL/2', { supplierVat: VAT.other })])
    expect(said(answer).map((row: unknown[]) => row.slice(1))).toEqual([['NO', 'NOT_YOURS'], ['NO', 'NOT_YOURS']])
    expect(answer.rows.map((row: Json) => [row.known, row.invoices])).toEqual([[null, []], [null, []]])
    await call('reader', 'POST', '/payables/invoice-files/look', { companyId: A.company, files: [invoice('READ/1')] }, 403)
    const nobody = await look('clerk', [invoice('CLERK/1', { supplierVat: VAT.other })])
    expect(said(nobody)[0].slice(1)).toEqual(['NO', 'NEW_NOT_YOU'])
  })
})

describe('taking them in', () => {
  it('comes in as the supplier wrote it, with its XML, by who brought it: another person says yes to it, and nobody changes what it says', async () => {
    const answer = await take('owner', [invoice('TAKE/1')])
    expect(answer.rows).toEqual([expect.objectContaining({ state: 'IN', invoices: [expect.objectContaining({ id: expect.any(String), number: 'TAKE/1' })] })])
    const [row] = await rowsOf('TAKE/1')
    expect(row).toMatchObject({ source: 'MANUAL', status: 'RECEIVED', by: (SESSIONS.owner as { actorId: string }).actorId, received: TODAY, doc: 'TD01', sdi: null, party: A.P2, gross: 4_880 })
    const seen = (await call('owner', 'GET', `/payables/invoices/${row!.id}`)).invoice
    expect(seen).toMatchObject({ fromFile: true, matchStatus: 'PENDING', files: { xml: { originalName: expect.stringContaining('TAKE1.xml') } }, actions: { void: null } })
    expect(seen.actions.edit).toContain('own file')
    expect((await call('owner', 'GET', `/payables/invoices/${row!.id}/xml`)).read.documents[0].number).toBe('TAKE/1')
    const patch = await app.inject({ method: 'PATCH', url: `/payables/invoices/${row!.id}`, headers: { 'x-test-session': 'owner', 'idempotency-key': newId() }, payload: { version: seen.version, number: 'OTHER' } })
    expect(patch.statusCode).toBe(409)
    // It is a service: then it may be paid, but not by the yes of who brought it.
    const free = (await call('owner', 'POST', `/payables/invoices/${row!.id}/without-order`, { version: seen.version })).invoice
    expect((await call('owner', 'POST', `/payables/invoices/${row!.id}/approve`, { version: free.version }, 409)).error.issues[0].path).toContain('OWN_INVOICE')
    expect((await call('second', 'POST', `/payables/invoices/${row!.id}/approve`, { version: free.version })).invoice.status).toBe('APPROVED')
  })

  it('the same file again, in whatever dress, changes nothing', async () => {
    const xml = xmlOf('TWICE/1')
    const first = await take('owner', [file('a.xml', xml), file('b.xml.p7m', signed(Buffer.from(xml)))])
    expect(said(first).map((row: unknown[]) => row[1])).toEqual(['IN', 'HERE'])
    const again = await take('second', [file('c.xml', xml)])
    expect(again.rows[0]).toMatchObject({ state: 'HERE', invoices: [{ id: first.rows[0].invoices[0].id }] })
    expect(await rowsOf('TWICE/1')).toHaveLength(1)
  })

  it('two people with the same file at the same moment: it is here once, and nobody reads an error', async () => {
    const both = await Promise.all([take('owner', [invoice('RACE/1')]), take('second', [invoice('RACE/1')])])
    expect(both.map((answer) => answer.rows[0].state).sort()).toEqual(['HERE', 'IN'])
    expect(await rowsOf('RACE/1')).toHaveLength(1)
  })

  it('a sender nobody typed in yet becomes a supplier with the same press, once; the signed file is kept too', async () => {
    const files = [file('n1.xml.p7m', signed(Buffer.from(xmlOf('NEW/1', { supplierVat: VAT.fresh, supplierName: 'Bottoni Fittizi S.r.l.' })))), invoice('NEW/2', { supplierVat: VAT.fresh, supplierName: 'Bottoni Fittizi S.r.l.' })]
    expect((await take('owner', files)).rows.map((row: Json) => row.state)).toEqual(['IN', 'IN'])
    const parties = await admin(`SELECT p.id, p.roles::text AS roles, p.status::text AS status FROM "Party" p JOIN "PartyTaxIdentity" t ON t."partyId" = p.id WHERE t."vatNumber" = $1`, [`IT${VAT.fresh}`])
    expect(parties).toEqual([{ id: expect.any(String), roles: '{SUPPLIER}', status: 'ACTIVE' }])
    const [row] = await rowsOf('NEW/1')
    expect(row!.party).toBe(parties[0]!.id)
    expect((await admin(`SELECT "contentType" AS type FROM "StoredFile" WHERE "recordId" = $1 ORDER BY "contentType"`, [row!.id])).map((one) => one.type)).toEqual(['application/pkcs7-mime', 'application/xml'])
  })

  it('two people with the file of the same new sender at the same moment: one supplier, one invoice, and nobody reads an error', async () => {
    const files = [invoice('TWO/1', { supplierVat: VAT.pair, supplierName: 'Etichette Inventate S.r.l.' })]
    for (const { rows } of await Promise.all([take('owner', files), take('second', files)])) expect(['IN', 'HERE']).toContain(rows[0].state)
    expect(await admin(`SELECT "partyId" FROM "PartyTaxIdentity" WHERE "vatNumber" = $1`, [`IT${VAT.pair}`])).toHaveLength(1)
    expect(await rowsOf('TWO/1')).toHaveLength(1)
    // Once is luck: some more.
    for (let turn = 1; turn <= 6; turn++) {
      const again = [invoice(`TWO/1${turn}`, { supplierVat: vatOf(9100 + turn), supplierName: `Etichette di prova ${turn} S.r.l.` })]
      const both = await Promise.all([take('owner', again), take('second', again), take('owner', again)])
      expect(both.map(({ rows }) => [rows[0].state, rows[0].why]).sort()).toEqual([['HERE', null], ['HERE', null], ['IN', null]])
      expect(await rowsOf(`TWO/1${turn}`)).toHaveLength(1)
    }
  })

  it('left out by the person, it stays out; one that cannot come in holds up nobody', async () => {
    const files = [invoice('SOME/1'), invoice('SOME/2'), file('x.pdf', '%PDF-1.4')]
    const seen = await look('owner', files)
    const answer = await take('owner', files, { without: [seen.rows[1].key] })
    expect(said(answer).map((row: unknown[]) => row[1])).toEqual(['IN', 'NO'])
    expect([(await rowsOf('SOME/1')).length, (await rowsOf('SOME/2')).length]).toEqual([1, 0])
  })

  it('finds its order as one from the tax office does', async () => {
    const [order] = await admin<{ number: string }>(`SELECT number FROM "PurchaseOrder" WHERE "partyId" = $1 AND status <> 'DRAFT' AND "companyId" = $2 ORDER BY number LIMIT 1`, [A.P2, A.company])
    const answer = await take('owner', [invoice('ORDER/1', { orders: [{ number: order!.number }] })])
    const lines = await admin(`SELECT "purchaseOrderLineId" AS line, kind::text AS kind FROM "SupplierInvoiceLine" WHERE "invoiceId" = $1`, [answer.rows[0].invoices[0].id])
    expect(lines).toHaveLength(1)
    expect(lines[0]!.kind).toBe('GOODS')
  })

  it('a day in a month that is closed for good is said, and today works; one closed softly asks why, and takes it with the reason', async () => {
    const [hard] = await admin<{ day: string }>(`SELECT "periodStart"::text AS day FROM "PeriodLock" WHERE "companyId" = $1 AND level = 'HARD' AND status = 'LOCKED' LIMIT 1`, [A.company])
    const old = invoice('LOCK/1', { date: hard!.day })
    expect(said(await take('owner', [old], { receivedOn: hard!.day }))[0].slice(1)).toEqual(['NO', 'PERIOD_LOCKED'])
    expect((await take('owner', [old])).rows[0].state).toBe('IN')
    expect((await rowsOf('LOCK/1'))[0]!.received).toBe(TODAY)
    // The month before the one that is closed for good.
    const [soft] = await admin<{ day: string }>(
      `INSERT INTO "PeriodLock" (id, "tenantId", "companyId", "periodStart", "periodEnd", level, "lockedAt", "lockedById") SELECT $2, "tenantId", "companyId", ("periodStart" - interval '1 month')::date, "periodStart" - 1, 'SOFT', now(), "lockedById" FROM "PeriodLock" WHERE "companyId" = $1 LIMIT 1 RETURNING "periodStart"::text AS day`,
      [A.company, newId()],
    )
    const second = invoice('LOCK/2', { date: soft!.day })
    expect(said(await take('owner', [second], { receivedOn: soft!.day }))[0].slice(1)).toEqual(['NO', 'SOFT_LOCKED'])
    expect((await take('owner', [second], { receivedOn: soft!.day, periodLockOverride: { reason: 'It came late (made-up)' } })).rows[0].state).toBe('IN')
  })
})

const version = async (id: string) => (await call('owner', 'GET', `/payables/invoices/${id}`)).invoice.version as number
/** As the buying window makes one: a name. */
const nameOnly = async (code: string, name: string): Promise<string> => {
  const id = newId()
  await admin(`INSERT INTO "Party" (id, "tenantId", "companyId", code, kind, "legalName", roles, currency) VALUES ($1, $2, $3, $4, 'ORGANISATION', $5, '{SUPPLIER}', 'EUR')`, [id, A.tenant, A.company, code, name])
  return id
}
const orderTo = async (party: string, number: string) => admin(`INSERT INTO "PurchaseOrder" (id, "tenantId", "companyId", "siteId", number, "partyId", "orderDate") VALUES ($1, $2, $3, $4, $5, $6, current_date)`, [newId(), A.tenant, A.company, A.site, number, party])
const numbersOf = (party: string) => admin(`SELECT "vatNumber" AS vat, country FROM "PartyTaxIdentity" WHERE "partyId" = $1`, [party])
const named = (name: string) => admin(`SELECT id FROM "Party" WHERE upper("legalName") LIKE upper($1)`, [`${name}%`])

describe('a supplier made in passing, with a name and no tax number', () => {
  const FROM = { supplierVat: VAT.fabrics, supplierName: 'TESSUTI INVENTATI S.R.L.' }
  it('is asked for by the order that the file names; yes: the numbers are theirs, the bill is theirs, and nobody stands here twice', async () => {
    const ours = await nameOnly('T-FABRICS', 'Tessuti Inventati')
    await orderTo(ours, 'T-OURS-1')
    const files = [invoice('OURS/1', FROM), invoice('OURS/2', { ...FROM, orders: [{ number: 't-ours-1' }] })]
    const seen = await look('owner', files)
    const maybe = { id: ours, code: 'T-FABRICS', name: 'Tessuti Inventati', by: 'ORDER', order: 'T-OURS-1', sure: true, may: true }
    expect(seen.rows.map((row: Json) => [row.state, row.maybe])).toEqual([['NEW', maybe], ['NEW', maybe]])
    // Who may not add a supplier is not told of them.
    expect((await look('clerk', files)).rows.map((row: Json) => [row.why, row.maybe])).toEqual([['NEW_NOT_YOU', null], ['NEW_NOT_YOU', null]])

    // Nobody was asked (somebody made them meanwhile): nothing comes in, and no second one is made.
    expect(said(await take('owner', files)).map((row: unknown[]) => row.slice(1))).toEqual([['NO', 'MAYBE_OURS'], ['NO', 'MAYBE_OURS']])
    expect([await named('Tessuti Inventati'), await numbersOf(ours)]).toEqual([[{ id: ours }], []])

    // Yes, said on one file, for all of them; two people at the same moment.
    const answer = { ours: [{ key: seen.rows[0].key, partyId: ours }] }
    const both = await Promise.all([take('owner', files, answer), take('second', files, answer)])
    for (const { rows } of both) for (const row of rows as Json[]) expect(['IN', 'HERE']).toContain(row.state)
    expect(await numbersOf(ours)).toEqual([{ vat: `IT${VAT.fabrics}`, country: 'IT' }])
    expect(await named('Tessuti Inventati')).toEqual([{ id: ours }])
    for (const number of ['OURS/1', 'OURS/2']) expect((await rowsOf(number)).map((row) => row.party)).toEqual([ours])
    expect(await admin(`SELECT city FROM "PartyAddress" WHERE "partyId" = $1`, [ours])).toEqual([{ city: 'Santa Croce sull Arno' }])
    // From now on the file finds them by itself.
    expect((await look('owner', [invoice('OURS/3', FROM)])).rows[0]).toMatchObject({ state: 'READY', maybe: null })
    // What the yes wrote is answered once, to whoever wrote it.
    expect(both.flatMap(({ rows }) => rows as Json[]).filter((row) => row.given)).toHaveLength(1)
  })

  it('a carrier names the order it brought: asked with both names, and no answer stands there; no: it is a new one, and the other keeps its own first bill', async () => {
    const ours = await nameOnly('T-TANNERY', 'Pelli Fantastiche')
    await orderTo(ours, 'T-OURS-2')
    const files = [invoice('CARRY/1', { supplierVat: vatOf(9300), supplierName: 'TRASPORTI INVENTATI S.R.L.', orders: [{ number: 'T-OURS-2' }] })]
    const [row] = (await look('owner', files)).rows
    expect(row.maybe).toMatchObject({ id: ours, by: 'ORDER', order: 'T-OURS-2', sure: false })
    expect((await take('owner', files)).rows[0]).toMatchObject({ state: 'NO', why: 'MAYBE_OURS' })
    expect((await take('owner', files, { ours: [{ key: row.key, partyId: null }] })).rows[0].state).toBe('IN')
    expect(await numbersOf(ours)).toEqual([])
    const own = (await look('owner', [invoice('TAN/1', { supplierVat: vatOf(9301), supplierName: 'PELLI FANTASTICHE S.R.L.', orders: [{ number: 'T-OURS-2' }] })])).rows[0]
    expect(own.maybe).toMatchObject({ id: ours, by: 'ORDER', sure: true })
  })

  it('the way back takes only what a yes of this person wrote, and gives back what stood there: where their invoices go stays', async () => {
    const ours = await nameOnly('T-POST', 'Cordoncini Inventati')
    const line = newId()
    await admin(`INSERT INTO "PartyTaxIdentity" (id, "tenantId", "partyId", country, "taxMode", pec, "sdiRecipientCode", "validFrom") VALUES ($1, $2, $3, 'IT', 'IT_B2C', 'demo@pec.example', 'ABCDEF1', $4)`, [line, A.tenant, ours, TODAY])
    const stands = () => admin(`SELECT "vatNumber" AS vat, "taxMode"::text AS mode, pec, "sdiRecipientCode" AS code FROM "PartyTaxIdentity" WHERE "partyId" = $1`, [ours])
    const before = await stands()
    const files = [invoice('POST/1', { supplierVat: vatOf(9400), supplierName: 'CORDONCINI INVENTATI S.R.L.' })]
    const [row] = (await look('owner', files)).rows
    const [taken] = (await take('owner', files, { ours: [{ key: row.key, partyId: ours }] })).rows
    expect(await stands()).toEqual([{ vat: `IT${vatOf(9400)}`, mode: 'IT_B2B', pec: 'demo@pec.example', code: 'ABCDEF1' }])
    const [bill] = await rowsOf('POST/1')
    const back = (session: string, given: Json, invoiceIds: string[] = []) => call(session, 'POST', '/payables/invoice-files/back', { companyId: A.company, invoiceIds, given: [given], reason: 'Made up' })
    // The numbers of somebody else, which no yes wrote: they stay.
    const [other] = await admin(`SELECT t.id AS "taxIdentityId", t."partyId", t.version FROM "PartyTaxIdentity" t WHERE t."partyId" = $1`, [A.P2])
    expect((await back('owner', other!)).numbersStay).toHaveLength(1)
    expect(await numbersOf(A.P2)).toEqual([{ vat: `IT${VAT.P2}`, country: 'IT' }])
    // What another person's yes wrote is not taken back by this one.
    await call('owner', 'POST', `/payables/invoices/${bill!.id}/void`, { version: await version(bill!.id), reason: 'Made up: refused' })
    expect((await back('second', taken.given)).numbersStay).toEqual(['Cordoncini Inventati'])
    expect((await back('owner', taken.given)).numbersStay).toEqual([])
    expect(await stands()).toEqual(before)
  })

  it('a supplier of every company is changed only by a role over every company: a role over this one reads the question, and its yes writes nothing', async () => {
    const ours = await nameOnly('T-SHARED', 'Bottoni Condivisi')
    await admin(`UPDATE "Party" SET "companyId" = NULL WHERE id = $1`, [ours])
    const files = [invoice('SHARED/1', { supplierVat: VAT.shared, supplierName: 'Bottoni Condivisi S.r.l.' })]
    const [row] = (await look('oneCompany', files)).rows
    expect(row).toMatchObject({ state: 'NEW', maybe: { id: ours, may: false } })
    const yes = { ours: [{ key: row.key, partyId: ours }] }
    expect((await take('oneCompany', files, yes)).rows[0]).toMatchObject({ state: 'NO', why: 'OURS_NOT_YOU' })
    // Nobody said no: it stays out for who may say yes, says who that is, and holds none of the others.
    const other = invoice('SHARED/2')
    expect((await take('oneCompany', [...files, other])).rows.map((one: Json) => [one.state, one.why, one.who])).toEqual([['NO', 'OURS_NOT_YOU', 'Bottoni Condivisi'], ['IN', null, null]])
    expect([await numbersOf(ours), await rowsOf('SHARED/1')]).toEqual([[], []])
    expect(await named('Bottoni Condivisi')).toHaveLength(1)
    // Who may change them everywhere says yes; and only they take the number off again.
    expect((await look('owner', files)).rows[0].maybe).toMatchObject({ id: ours, may: true })
    const [taken] = (await take('owner', files, yes)).rows
    expect(taken.state).toBe('IN')
    const back = (session: string, status: number) => call(session, 'POST', '/payables/invoice-files/back', { invoiceIds: [taken.invoices[0].id], given: [taken.given], reason: 'Made up' }, status)
    expect((await back('oneCompany', 409)).error.issues[0].path).toBe('refusal/OURS_NOT_YOU')
    // Nothing was done half-way: the invoice stands as it stood.
    expect((await rowsOf('SHARED/1'))[0]!.status).toBe('RECEIVED')
    expect(await numbersOf(ours)).toEqual([{ vat: `IT${VAT.shared}`, country: 'IT' }])
    expect(await back('owner', 200)).toMatchObject({ numbersStay: [] })
  })

  it('one press takes the yes back: the invoices, the number and the address; then it is asked again', async () => {
    const ours = await nameOnly('T-LACES', 'Lacci Inventati')
    const from = { supplierVat: VAT.laces, supplierName: 'LACCI INVENTATI s.a.s.' }
    const files = [invoice('LACE/1', from), invoice('LACE/2', from)]
    const yes = async () => {
      const [row] = (await look('owner', files)).rows
      expect(row).toMatchObject({ state: 'NEW', maybe: { id: ours, by: 'NAME' } })
      return (await take('owner', files, { ours: [{ key: row.key, partyId: ours }] })).rows as Json[]
    }
    const undo = (rows: readonly Json[], session = 'owner', status = 200) =>
      call(session, 'POST', '/payables/invoice-files/back', { invoiceIds: rows.flatMap((row) => row.invoices.map((one: Json) => one.id)), given: rows.flatMap((row) => (row.given ? [row.given] : [])), reason: 'Made up: somebody else' }, status)
    const rows = await yes()
    // Who may not change a supplier takes no number off one.
    await undo(rows.slice(0, 1), 'clerk', 403)
    expect((await rowsOf('LACE/1'))[0]!.status).toBe('RECEIVED')
    expect(await undo(rows)).toEqual({ back: 2, stay: [], numbersStay: [] })
    expect(await admin(`SELECT "vatNumber" AS vat, "fiscalCode" AS code FROM "PartyTaxIdentity" WHERE "partyId" = $1`, [ours])).toEqual([{ vat: null, code: null }])
    expect(await admin(`SELECT status::text AS status, "isDefaultBillTo" AS bill FROM "PartyAddress" WHERE "partyId" = $1`, [ours])).toEqual([{ status: 'ARCHIVED', bill: false }])

    // Asked again on the same day, and yes again: the number is theirs once more.
    const again = await yes()
    expect(await numbersOf(ours)).toEqual([{ vat: `IT${VAT.laces}`, country: 'IT' }])
    // Another invoice came meanwhile: the number stays with them, and the page can say so.
    await take('owner', [invoice('LACE/3', from)])
    expect(await undo(again)).toEqual({ back: 2, stay: [], numbersStay: ['Lacci Inventati'] })
    expect(await numbersOf(ours)).toEqual([{ vat: `IT${VAT.laces}`, country: 'IT' }])
  })

  it('is asked for when we wrote the name short; and the number alone goes back too, when no invoice stands with it', async () => {
    const ours = await nameOnly('T-SHORT', 'Pellami Brevi')
    const files = [invoice('SHORT/1', { supplierVat: vatOf(9200), supplierName: 'PELLAMI BREVI DI BREVI MARIO & C. S.N.C.' })]
    const [row] = (await look('owner', files)).rows
    expect(row.maybe).toMatchObject({ id: ours, by: 'LIKE', sure: false })
    const [taken] = (await take('owner', files, { ours: [{ key: row.key, partyId: ours }] })).rows
    const [bill] = await rowsOf('SHORT/1')
    await call('owner', 'POST', `/payables/invoices/${bill!.id}/void`, { version: await version(bill!.id), reason: 'Made up: refused' })
    const back = (session: string, body: Json, status = 200) => call(session, 'POST', '/payables/invoice-files/back', { invoiceIds: [], given: [taken.given], reason: 'Made up', ...body }, status)
    await back('owner', {}, 403)
    await back('clerk', { companyId: A.company }, 403)
    expect(await numbersOf(ours)).toEqual([{ vat: `IT${vatOf(9200)}`, country: 'IT' }])
    expect(await back('owner', { companyId: A.company })).toEqual({ back: 0, stay: [], numbersStay: [] })
    expect(await numbersOf(ours)).toEqual([{ vat: null, country: 'IT' }])
  })

  it('is asked for by the same name; no: that is somebody else, and both stand here', async () => {
    const ours = await nameOnly('T-ZIPS', 'Cerniere Inventate')
    const files = [invoice('ZIP/1', { supplierVat: VAT.zips, supplierName: 'CERNIERE INVENTATE S.r.l.' })]
    const [row] = (await look('owner', files)).rows
    expect(row).toMatchObject({ state: 'NEW', maybe: { id: ours, by: 'NAME', order: null } })
    expect((await take('owner', files, { ours: [{ key: row.key, partyId: null }] })).rows[0].state).toBe('IN')
    expect(await numbersOf(ours)).toEqual([])
    expect((await rowsOf('ZIP/1'))[0]!.party).not.toBe(ours)
    expect(await named('Cerniere Inventate')).toHaveLength(2)
  })

  it('one that has a tax number is never asked for, and an answer that names them changes nothing of theirs', async () => {
    const other = (await admin(`SELECT p.id FROM "Party" p JOIN "PartyTaxIdentity" t ON t."partyId" = p.id WHERE t."vatNumber" = $1`, [`IT${VAT.zips}`]))[0]!.id as string
    const files = [invoice('THREAD/1', { supplierVat: VAT.threads, supplierName: 'Filati Inventati S.r.l.' })]
    const [row] = (await look('owner', files)).rows
    expect(row).toMatchObject({ state: 'NEW', maybe: null })
    expect((await take('owner', files, { ours: [{ key: row.key, partyId: other }] })).rows[0]).toMatchObject({ state: 'NO', why: 'MAYBE_OURS' })
    expect(await numbersOf(other)).toEqual([{ vat: `IT${VAT.zips}`, country: 'IT' }])
  })
})

describe('the way back, and the tax office later', () => {
  it('one press takes back what one press brought in; then the same file may come again', async () => {
    const files = [invoice('BACK/1'), invoice('BACK/2')]
    const ids = (await take('owner', files)).rows.flatMap((row: Json) => row.invoices.map((one: Json) => one.id))
    expect(await call('owner', 'POST', '/payables/invoice-files/back', { invoiceIds: ids, reason: 'Undone' })).toEqual({ back: 2, stay: [], numbersStay: [] })
    expect((await rowsOf('BACK/1')).map((row) => row.status)).toEqual(['VOIDED'])
    expect((await take('owner', files)).rows.map((row: Json) => row.state)).toEqual(['IN', 'IN'])
  })

  it('what somebody went on with stays, and is named', async () => {
    const [one] = (await take('owner', [invoice('STAY/1')])).rows[0].invoices
    const seen = (await call('owner', 'GET', `/payables/invoices/${one.id}`)).invoice
    const free = (await call('owner', 'POST', `/payables/invoices/${one.id}/without-order`, { version: seen.version })).invoice
    await call('second', 'POST', `/payables/invoices/${one.id}/approve`, { version: free.version })
    expect(await call('owner', 'POST', '/payables/invoice-files/back', { invoiceIds: [one.id], reason: 'Undone' })).toEqual({ back: 0, stay: ['STAY/1'], numbersStay: [] })
  })

  describe('and the tax office’s own copy', () => {
    const fake = new FakeSdi()
    beforeAll(() => usePayablesSdi(createPayablesSdi({ gateway: createGateway({ environment: 'test', redis: h.redis, prefix: h.redisPrefix, secrets: h.secrets, sleep: async () => {}, log: { info() {}, warn() {}, error() {} } }), fake })))
    const deliver = (xml: string, name: string) => fake.deliver({ tenantId: A.tenant, accountId: A.sdi, xml, fileName: `IT00000002022_${name}.xml` })
    const pickup = () => call('owner', 'POST', '/payables/sdi/pickup', { companyId: A.company })
    const inbox = async (name: string, session = 'owner') => ((await call(session, 'GET', `/payables/sdi/inbox?companyId=${A.company}&limit=50`)).items as Json[]).find((item) => item.fileName === `IT00000002022_${name}.xml`)
    const notes = (id: string) => admin(`SELECT "actorId" AS by, after FROM "AuditLog" WHERE "recordId" = $1 AND action = 'payables.sdiSame'`, [id])

    it('says the same: nothing is made twice, nobody has to look, and the history says it once', async () => {
      const xml = xmlOf('LATER/1')
      const [row] = (await take('owner', [file('later.xml', xml)])).rows
      deliver(xml, 'LATER')
      for (let round = 0; round < 3; round += 1) expect(await pickup()).toMatchObject({ recorded: [], waiting: [] })
      expect(await rowsOf('LATER/1')).toHaveLength(1)
      expect(await notes(row.invoices[0].id)).toHaveLength(1)
      expect(await inbox('LATER')).toBeUndefined()
    })

    it('says another sum: it waits for a person with both sums, it stands on the invoice to pay, and once the wrong one is cancelled the real one comes in', async () => {
      // Somebody changed the text of the file: a hundred times as much.
      const [changed] = (await take('owner', [file('changed.xml', xmlOf('ZZ/1', { lines: [{ description: 'Fodera di prova', quantity: '10', unitPrice: '400.00' }] }))])).rows
      const id = changed.invoices[0].id
      expect(changed.invoices[0].amount).toBe(488_000)
      const real = xmlOf('ZZ/1')
      deliver(real, 'ZZ')
      const got = await pickup()
      expect(got.recorded).toEqual([])
      expect(got.waiting).toHaveLength(1)
      expect(await inbox('ZZ')).toMatchObject({ problem: 'DUPLICATE_NUMBER', beside: { why: 'OTHER_SUM', invoiceId: id, number: 'ZZ/1', hereAmount: 488_000, nowAmount: 4_880 } })
      expect(await notes(id)).toEqual([])
      const row = async (session = 'owner') => ((await call(session, 'GET', `/payables/to-pay?companyId=${A.company}`)).rows as Json[]).find((entry) => entry.id === id)
      expect((await row())!.taxOffice).toEqual({ why: 'OTHER_SUM', amount: 4_880, currency: 'EUR' })
      // The sums are for who may see what things cost: neither in the words nor beside them.
      const blind = [await inbox('ZZ', 'blind'), await row('blind')]
      expect(blind.map((entry) => entry === undefined)).toEqual([false, false])
      expect(readableText(blind)).not.toMatch(/4880|488000|48\.80|"amount"|Amount/)
      // The real file dropped on the page is no quiet "here already" either.
      expect(said(await take('owner', [file('real.xml', real)]))).toEqual([['real.xml', 'NO', 'OTHER_SUM']])
      await call('owner', 'POST', '/payables/invoice-files/back', { invoiceIds: [id], reason: 'Made up: the file was changed' })
      expect((await pickup()).recorded).toHaveLength(1)
      expect((await rowsOf('ZZ/1')).filter((entry) => entry.status !== 'VOIDED')).toMatchObject([{ source: 'SDI', gross: 4_880 }])
      expect(await inbox('ZZ')).toMatchObject({ status: 'RECORDED', beside: null })
    })

    it('while it says another sum nobody says yes and nobody pays: one by one, many at once, by hand, in a list; both ways out stay open', async () => {
      const real = { lines: [{ description: 'Trasporto di prova', quantity: '1', unitPrice: '4.00' }] }
      const wrong = { lines: [{ description: 'Trasporto di prova', quantity: '1', unitPrice: '400.00' }] }
      const bring = async (number: string) => {
        const [row] = (await take('owner', [file(`${number.replace(/\W/g, '')}.xml`, xmlOf(number, wrong))])).rows
        await admin(`UPDATE "SupplierInvoiceLine" SET kind = 'SERVICE' WHERE "invoiceId" = $1`, [row.invoices[0].id])
        await admin(`UPDATE "SupplierInvoice" SET "matchStatus" = 'NO_PO' WHERE id = $1`, [row.invoices[0].id])
        return row.invoices[0].id as string
      }
      const why = (answer: Json) => (answer.error.issues as Json[]).map((issue) => issue.path)
      const STOP = 'refusal/TAX_OFFICE_OTHER'
      // One has its yes already when the tax office's copy comes; the other waits for it.
      const [yes, waits] = [await bring('STOP/1'), await bring('STOP/2')]
      await call('second', 'POST', `/payables/invoices/${yes}/approve`, { version: await version(yes) })
      const list = (await call('owner', 'POST', '/payables/proposals', { companyId: A.company, weekStart: monday(TODAY), currency: 'EUR', lines: [{ invoiceId: yes }] }, 201)).proposal
      for (const number of ['STOP/1', 'STOP/2']) deliver(xmlOf(number, real), number.replace('/', ''))
      await pickup()

      expect(why(await call('second', 'POST', `/payables/invoices/${waits}/approve`, { version: await version(waits) }, 409))).toEqual([STOP])
      expect((await call('second', 'POST', '/payables/invoices/approve', { items: [{ id: waits, version: await version(waits) }] })).results[0]).toMatchObject({ approved: false, refusals: [{ code: 'TAX_OFFICE_OTHER' }] })
      expect((await call('second', 'GET', `/payables/invoices/${waits}`)).invoice.approval).toMatchObject({ ready: false, problems: [{ code: 'TAX_OFFICE_OTHER' }] })
      expect(why(await call('owner', 'POST', `/payables/invoices/${yes}/pay`, { version: await version(yes), paidOn: TODAY }, 409))).toEqual([STOP])
      expect((await call('owner', 'POST', '/payables/invoices/pay', { items: [{ id: yes, version: await version(yes) }], paidOn: TODAY })).results[0].refusals.map((entry: Json) => entry.code)).toEqual(['TAX_OFFICE_OTHER'])
      // The list that holds it gets no yes, no other list takes it, and it is not offered.
      // (Called without the route: the fresh code it asks for is not what is looked at here.)
      const issues = async (act: Promise<unknown>) => ((await act.then(() => null, (error: unknown) => error)) as { issues?: Json[] } | null)?.issues?.map((issue) => issue.path) ?? []
      const second = callerFor(h.database, { ...SESSIONS.second!, requestId: newId() } as never)
      expect(await issues(approveProposal(second, list.id, { version: list.version }, () => undefined, newId()))).toContain(STOP)
      // One that had its yes before the tax office's copy came is not said paid either.
      const setList = async (sql: string, values: unknown[] = []) => {
        await admin('ALTER TABLE "PaymentProposal" DISABLE TRIGGER USER')
        await admin(`UPDATE "PaymentProposal" SET ${sql} WHERE id = $1`, [list.id, ...values])
        await admin('ALTER TABLE "PaymentProposal" ENABLE TRIGGER USER')
      }
      await setList(`status = 'APPROVED', "approvedAt" = now(), "approvedById" = $2`, [newId()])
      expect(await issues(recordProposalPaid(second, list.id, { version: list.version, paidOn: TODAY, paymentRef: 'Made-up transfers' }, newId()))).toEqual([STOP])
      await setList(`status = 'DRAFT', "approvedAt" = NULL, "approvedById" = NULL`)
      expect(JSON.stringify(await call('owner', 'PUT', `/payables/proposals/${list.id}/lines`, { version: list.version, lines: [{ invoiceId: yes }] }, 400))).toContain('TAX_OFFICE_OTHER')
      const offered = await call('owner', 'GET', `/payables/proposals/candidates?companyId=${A.company}&currency=EUR&weekStart=${monday(TODAY)}`)
      expect([offered.items, offered.waiting].map((rows: Json[]) => rows.some((entry) => entry.invoiceId === yes))).toEqual([false, true])

      // A yes can be taken back, and the one from the file cancelled: then the real one comes in.
      await call('second', 'POST', `/payables/invoices/${yes}/withdraw-approval`, { version: await version(yes), reason: 'Made up: the tax office says another sum' })
      await call('owner', 'POST', '/payables/invoice-files/back', { invoiceIds: [yes], reason: 'Made up: a changed file' })
      expect((await pickup()).recorded).toHaveLength(1)
      // Or a person says, with a reason, that the tax office's one is not to be looked at: then it goes on.
      const item = (await inbox('STOP2'))!
      await call('owner', 'POST', `/payables/sdi/inbox/${item.id}/dismiss`, { version: item.version, reason: 'Made up: the supplier sent a wrong one' })
      expect((await call('second', 'POST', `/payables/invoices/${waits}/approve`, { version: await version(waits) })).invoice.status).toBe('APPROVED')
    })

    it('contradicts a CREDIT NOTE that has its yes: it takes nothing off until that is settled, and the invoice can be paid whole', async () => {
      const lines = (price: string) => ({ lines: [{ description: 'Trasporto di prova', quantity: '1', unitPrice: price }] })
      const service = async (id: string) => {
        await admin(`UPDATE "SupplierInvoiceLine" SET kind = 'SERVICE' WHERE "invoiceId" = $1`, [id])
        await admin(`UPDATE "SupplierInvoice" SET "matchStatus" = 'NO_PO' WHERE id = $1`, [id])
      }
      const wrong = xmlOf('CN/1', { documentType: 'TD04', ...lines('50.00'), relatedInvoices: [{ number: 'CNI/1', date: addDays(TODAY, -3) }] })
      const [bill, credit] = [(await take('owner', [file('cni.xml', xmlOf('CNI/1', lines('100.00')))])).rows[0].invoices[0].id as string, (await take('owner', [file('cn.xml', wrong)])).rows[0].invoices[0].id as string]
      for (const id of [bill, credit]) {
        await service(id)
        await call('second', 'POST', `/payables/invoices/${id}/approve`, { version: await version(id) })
      }
      const row = async () => ((await call('owner', 'GET', '/payables/to-pay')).rows as Json[]).find((entry) => entry.id === bill)!
      expect((await row()).creditNotes).toMatchObject([{ number: 'CN/1', hasYes: true }])

      deliver(xmlOf('CN/1', { documentType: 'TD04', ...lines('5.00'), relatedInvoices: [{ number: 'CNI/1', date: addDays(TODAY, -3) }] }), 'CN1')
      await pickup()
      expect((await row()).creditNotes).toMatchObject([{ number: 'CN/1', hasYes: false }])
      const refused = await call('owner', 'POST', `/payables/invoices/${bill}/pay`, { version: await version(bill), paidOn: TODAY }, 409)
      expect(refused.error.issues[0].path).toBe('refusal/CREDIT_NOTE_WAITS')
      expect((await call('owner', 'POST', `/payables/invoices/${bill}/pay`, { version: await version(bill), paidOn: TODAY, whole: true })).invoice.status).toBe('PAID')
      expect((await call('owner', 'GET', `/payables/invoices/${credit}`)).invoice.status).toBe('APPROVED')
    })

    it('says another bank account: that too is told, and which one counts', async () => {
      const real = xmlOf('IB/1', { dueDate: addDays(TODAY, 30) })
      const paid = /<IBAN>(.+?)<\/IBAN>/.exec(real)?.[1] ?? ''
      expect(paid).not.toBe('')
      // The registry's own example of a German account.
      const [row] = (await take('owner', [file('iban.xml', real.replaceAll(paid, 'DE89 3704 0044 0532 0130 00'.replaceAll(' ', '')))])).rows
      expect(row.state).toBe('IN')
      deliver(real, 'IBAN')
      await pickup()
      expect(await inbox('IBAN')).toMatchObject({ beside: { why: 'OTHER_ACCOUNT', invoiceId: row.invoices[0].id } })
    })

    it('a sender who may be a supplier of ours without a tax number is asked for in the same way when it hands the invoice over', async () => {
      const ours = await nameOnly('T-DYES', 'Tinture Inventate')
      deliver(xmlOf('DYE/1', { supplierVat: VAT.dyes, supplierName: 'Tinture Inventate S.p.A.' }), 'DYE1')
      await pickup()
      const row = ((await call('owner', 'GET', `/payables/new-suppliers?companyId=${A.company}`)).rows as Json[]).find((entry) => entry.maybe?.id === ours)!
      expect(row.maybe).toEqual({ id: ours, code: 'T-DYES', name: 'Tinture Inventate', by: 'NAME', order: null, sure: false, may: true })
      const unasked = await call('owner', 'POST', `/payables/new-suppliers/${row.itemId}/add`, { version: row.version }, 409)
      expect(unasked.error.issues[0].path).toBe('refusal/MAYBE_OURS')
      const answer = await call('owner', 'POST', `/payables/new-suppliers/${row.itemId}/add`, { version: row.version, ours })
      expect(answer).toMatchObject({ supplier: { id: ours, created: false }, invoices: [{ number: 'DYE/1' }], waits: null })
      expect(await numbersOf(ours)).toEqual([{ vat: `IT${VAT.dyes}`, country: 'IT' }])
      // Whoever said "it is them" is as who added them: their first bill has another person's yes (to-pay/yes says how).
      const added = await callerFor(h.database, systemContext(A.tenant, newId())).withClient((db) => addedFirstSupplier(db, { partyId: ours }))
      expect(added).toBe((SESSIONS.owner as { actorId?: string }).actorId)
    })

    it('waited because nobody knew its sender: once the file brought it with its supplier, nothing waits any more', async () => {
      const xml = xmlOf('NEW/9', { supplierVat: VAT.later, supplierName: 'Nastri Inventati S.r.l.' })
      deliver(xml, 'NEW9')
      await pickup()
      expect(await inbox('NEW9')).toMatchObject({ status: 'OPEN', problem: 'SUPPLIER_UNKNOWN' })
      const [row] = (await take('owner', [file('new9.xml', xml)])).rows
      expect(row.state).toBe('IN')
      await pickup()
      expect(await inbox('NEW9')).toMatchObject({ status: 'DISMISSED', dismissed: { by: null } })
      expect(await notes(row.invoices[0].id)).toHaveLength(1)
    })
  })

  it('the same number with another sum stays out: against one that is here, one somebody typed, and another file of the same press', async () => {
    const more = { lines: [{ description: 'Fodera di prova', quantity: '10', unitPrice: '5.00' }] }
    await take('owner', [file('a.xml', xmlOf('SUM/1'))])
    expect(said(await look('owner', [file('b.xml', xmlOf('SUM/1', more))]))).toEqual([['b.xml', 'NO', 'OTHER_SUM']])
    expect(said(await take('owner', [file('c.xml', xmlOf('SUM/2')), file('d.xml', xmlOf('SUM/2', more))]))).toEqual([['c.xml', 'IN', null], ['d.xml', 'NO', 'OTHER_SUM']])
    // Two people at the same moment, one of them with the changed file: one comes in, the other is told.
    const both = await Promise.all([take('owner', [file('e.xml', xmlOf('SUM/3'))]), take('second', [file('f.xml', xmlOf('SUM/3', more))])])
    expect(both.map((answer) => [answer.rows[0].state, answer.rows[0].why]).sort()).toEqual([['IN', null], ['NO', 'OTHER_SUM']])
  })

  it('a month that is closed adds no supplier: who leaves the window then leaves nobody behind', async () => {
    // The month a test above closed softly.
    const [soft] = await admin<{ day: string }>(`SELECT "periodStart"::text AS day FROM "PeriodLock" WHERE "companyId" = $1 AND level = 'SOFT' AND status = 'LOCKED' LIMIT 1`, [A.company])
    const day = { receivedOn: soft!.day }
    const xml = xmlOf('SOFT/9', { supplierVat: VAT.soft, supplierName: 'Bottoni Inventati S.r.l.', date: soft!.day })
    const suppliers = async () => (await admin(`SELECT count(*)::int AS n FROM "Party" WHERE "legalName" = 'Bottoni Inventati S.r.l.'`))[0]!.n
    expect(said(await take('owner', [file('s.xml', xml)], day))).toEqual([['s.xml', 'NO', 'SOFT_LOCKED']])
    expect(await suppliers()).toBe(0)
    expect(said(await take('owner', [file('s.xml', xml)], { ...day, periodLockOverride: { reason: 'Made up: it came late' } }))).toEqual([['s.xml', 'IN', null]])
    expect(await suppliers()).toBe(1)
  })
})
