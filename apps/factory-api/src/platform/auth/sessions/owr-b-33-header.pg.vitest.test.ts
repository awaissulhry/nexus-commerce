import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { COMPANY_HEADER } from './authenticator'
import { addTenant, addUser, Browser, enrolTotp, START, startHarness, type Answer, type Harness, type TestTenant } from './testing/harness'

/**
 * owr-b-33 P (a security FACT, BASE 2026-12-01): a person whose grants reach ONLY company A sends `x-factory-company` = company B
 * of the same tenant. authenticator.ts companyOf only checks that B is an ACTIVE company of the tenant, and no office route uses
 * the manifest's `company` scope (core/manifest.ts checkAccess: the only door check of the header's company), so nothing at the
 * door asks whether a grant reaches B. Each route's own check must hold. This file asks office reads of three areas — the sales
 * orders list, a customer's page (Customer 360), money (the invoices list, the sales headline) — with header B, and the same
 * with header A as the control: every read refuses, or answers with NO row of company B.
 * owr-b-42 (plan row 15; the Owner's end list 14, his yes 2026-12-02): the authenticator now refuses the header itself (403) when
 * no live role of the person reaches its company — any role, two-factor not yet proved too — so header B is a 403 on EVERY read,
 * the shell's own read included; no header and header A answer as before.
 * The real app and the real cookie authenticator (testing/harness.ts); made-up companies, customers and people.
 */

type Json = Record<string, any>

let h: Harness
let tenant: TestTenant
let person: Browser
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await h.db.admin.query(sql, values)).rows as T[]

const ids = {
  partyA: newId(),
  partyB: newId(),
  partyShared: newId(),
  orderA: newId(),
  orderB: newId(),
  orderSharedA: newId(),
  orderSharedB: newId(),
  invoiceA: newId(),
  invoiceB: newId(),
  holdB: newId(),
}
const HOLD_WORDS_B = 'Fermo di prova della sola societa B'
const A = () => tenant.companies[0]!
const B = () => tenant.companies[1]!

/** What would show a row of company B in an answer: its id, its records' ids and numbers, the words of its hold. */
const marksOfB = (): string[] => [B().id, ids.partyB, ids.orderB, ids.orderSharedB, ids.invoiceB, ids.holdB, 'CUST-B', 'SO-B-0001', 'SO-B-0002', HOLD_WORDS_B]
const textOf = (answer: Answer): string => (typeof answer.body === 'string' ? answer.body : JSON.stringify(answer.body ?? null))
const rowsOfB = (answer: Answer): string[] => marksOfB().filter((mark) => textOf(answer).includes(mark))
const REFUSALS = [400, 403, 404]

const as = (company: { readonly code: string }, url: string): Promise<Answer> => person.get(url, { headers: { [COMPANY_HEADER]: company.code } })

function logged(header: string, url: string, answer: Answer): void {
  const found = rowsOfB(answer)
  const words = REFUSALS.includes(answer.status) ? ` "${String((answer.body as Json | undefined)?.message ?? (answer.body as Json | undefined)?.error?.message ?? '')}"` : ''
  console.log(`[owr-b-33] header ${header} GET ${url} -> ${answer.status}${words}; rows of company B: ${found.length > 0 ? found.join(', ') : 'none'}`)
}

async function addParty(id: string, companyId: string | null, code: string): Promise<void> {
  await admin(`INSERT INTO "Party" (id, "tenantId", "companyId", code, kind, "legalName", roles, status, country) VALUES ($1, $2, $3, $4, 'ORGANISATION', $5, '{CUSTOMER}', 'ACTIVE', 'IT')`, [
    id,
    tenant.id,
    companyId,
    code,
    `Rossi Moto Club ${code} S.r.l.`,
  ])
}

async function addOrder(id: string, companyId: string, partyId: string, number: string): Promise<void> {
  await admin(
    `INSERT INTO "SalesOrder" (id, "tenantId", "companyId", "partyId", number, "orderDate", "taxMode", "billTo", "shipTo", status, "promiseDate") VALUES ($1, $2, $3, $4, $5, '2026-10-01', 'IT_B2B', '{}', '{}', 'CONFIRMED', '2026-12-20')`,
    [id, tenant.id, companyId, partyId, number],
  )
}

async function addInvoice(id: string, companyId: string, buyerPartyId: string): Promise<void> {
  await admin(`INSERT INTO "Invoice" (id, "tenantId", "companyId", "buyerPartyId", "docType", "billTo") VALUES ($1, $2, $3, $4, 'TD01', '{}')`, [id, tenant.id, companyId, buyerPartyId])
}

beforeAll(async () => {
  h = await startHarness('owr_b33_header')
  h.clock.set(START)
  tenant = await addTenant(h, 'b33hdr', 2)

  // A customer of A, a customer of B, and a customer of every company (no company) with an order in each and a hold in B only.
  await addParty(ids.partyA, A().id, 'CUST-A')
  await addParty(ids.partyB, B().id, 'CUST-B')
  await addParty(ids.partyShared, null, 'CUST-ALL')
  await addOrder(ids.orderA, A().id, ids.partyA, 'SO-A-0001')
  await addOrder(ids.orderB, B().id, ids.partyB, 'SO-B-0001')
  await addOrder(ids.orderSharedA, A().id, ids.partyShared, 'SO-A-0002')
  await addOrder(ids.orderSharedB, B().id, ids.partyShared, 'SO-B-0002')
  await addInvoice(ids.invoiceA, A().id, ids.partyA)
  await addInvoice(ids.invoiceB, B().id, ids.partyB)
  await admin(`INSERT INTO "PartyHold" (id, "tenantId", "partyId", "companyId", reason, words, "placedAt") VALUES ($1, $2, $3, $4, 'OTHER', $5, now())`, [
    ids.holdB,
    tenant.id,
    ids.partyShared,
    B().id,
    HOLD_WORDS_B,
  ])

  // The person: the owner's role (every permission, every grain) over company A ONLY; two-factor proved on the session.
  const user = await addUser(h, tenant, { email: 'ada.only-a@b33hdr.example.com' })
  await h.database.withScope({ audience: 'office', tenantId: tenant.id, actorId: user.id }, async (client) => {
    const role = await client.role.findUniqueOrThrow({ where: { tenantId_key: { tenantId: tenant.id, key: 'owner' } }, select: { id: true } })
    await client.roleAssignment.create({ data: { id: newId(), userId: user.id, roleId: role.id, allCompanies: false, companyIds: [A().id], validFrom: new Date(START) } })
  })
  person = new Browser(h.app)
  const signedIn = await person.signIn(tenant.slug, user.email, user.password)
  if (signedIn.status !== 200) throw new Error(`sign-in: ${signedIn.status} ${JSON.stringify(signedIn.body)}`)
  await enrolTotp(h, person)
}, 180_000)

afterAll(async () => {
  await h?.close()
}, 60_000)

/** One read of an area: its address, and what the control (header A) must show to prove the read answers at all. */
interface Read {
  readonly area: string
  readonly url: () => string
  /** A mark of company A the control's answer carries; null: the control refuses too (a record of B, checked on the record). */
  readonly controlSees: (() => string) | null
}

const READS: readonly Read[] = [
  { area: 'sales orders list', url: () => '/sales/orders', controlSees: () => ids.orderA },
  { area: 'customer page (Customer 360) of a customer of every company', url: () => `/sales/customer-360/${ids.partyShared}`, controlSees: () => A().id },
  { area: 'customer page (Customer 360) of a customer of company B', url: () => `/sales/customer-360/${ids.partyB}`, controlSees: null },
  { area: 'money: invoices list', url: () => '/invoicing/invoices', controlSees: () => ids.invoiceA },
  { area: 'money: sales headline', url: () => '/sales/reports/headline', controlSees: () => A().id },
]

describe('owr-b-33: the header names company B, the grants reach only company A', () => {
  it('the person is who the probe says: grants over company A only, the reads permitted there', async () => {
    const me = await as(A(), '/auth/office/me')
    expect(me.status).toBe(200)
    expect(me.body.companies.map((company: { code: string }) => company.code)).toEqual([A().code])
    expect(me.body.permissions).toEqual(expect.arrayContaining(['orders.view', 'parties.view', 'invoices.view', 'sales.reports.view', 'money.price']))
  })

  it("owr-b-42: the shell's own read (/auth/office/me) with header B is a 403 — not even company B's name", async () => {
    const me = await as(B(), '/auth/office/me')
    console.log(`[owr-b-42] header ${B().code} GET /auth/office/me -> ${me.status}`)
    expect(me.status).toBe(403)
    expect(textOf(me)).not.toContain(B().code)
    expect(rowsOfB(me)).toEqual([])
  })

  it('owr-b-42: no header → the shell\'s own read answers as before (the session\'s starting company: none in a tenant of two)', async () => {
    const me = await person.get('/auth/office/me')
    expect(me.status).toBe(200)
    expect(me.body.company).toBeNull()
    expect(me.body.companies.map((company: { code: string }) => company.code)).toEqual([A().code])
  })

  for (const read of READS) {
    it(`${read.area}: header B is refused at the door (owr-b-42: 403), with no row of company B`, async () => {
      const answer = await as(B(), read.url())
      logged(B().code, read.url(), answer)
      expect(answer.status).toBe(403)
      expect(rowsOfB(answer)).toEqual([])
    })

    it(`${read.area}: header A (the control) answers with no row of company B${read.controlSees ? ', and with its company A row' : ''}`, async () => {
      const answer = await as(A(), read.url())
      logged(A().code, read.url(), answer)
      expect(rowsOfB(answer)).toEqual([])
      if (read.controlSees) {
        expect(answer.status).toBe(200)
        expect(textOf(answer)).toContain(read.controlSees())
      } else {
        expect(REFUSALS).toContain(answer.status)
      }
    })
  }
})

describe('owr-b-42: two-factor not yet proved — the roles still name the companies the shell may open', () => {
  let waiting: Browser

  beforeAll(async () => {
    // A person who must prove two-factor (their own flag) and has not: the session holds NO grant until then, but the owner's role
    // over company A still names company A, so its shell opens (to set two-factor up); company B's does not.
    const user = await addUser(h, tenant, { email: 'bea.waiting@b33hdr.example.com', requireMfa: true })
    await h.database.withScope({ audience: 'office', tenantId: tenant.id, actorId: user.id }, async (client) => {
      const role = await client.role.findUniqueOrThrow({ where: { tenantId_key: { tenantId: tenant.id, key: 'owner' } }, select: { id: true } })
      await client.roleAssignment.create({ data: { id: newId(), userId: user.id, roleId: role.id, allCompanies: false, companyIds: [A().id], validFrom: new Date(START) } })
    })
    waiting = new Browser(h.app)
    const signedIn = await waiting.signIn(tenant.slug, user.email, user.password)
    if (signedIn.status !== 200) throw new Error(`sign-in: ${signedIn.status} ${JSON.stringify(signedIn.body)}`)
  }, 60_000)

  it('header A: the shell\'s own read answers (200), with no permission yet', async () => {
    const me = await waiting.get('/auth/office/me', { headers: { [COMPANY_HEADER]: A().code } })
    expect(me.status).toBe(200)
    expect(me.body.company).toMatchObject({ code: A().code })
    expect(me.body.permissions).toEqual([])
  })

  it('header B: 403', async () => {
    const me = await waiting.get('/auth/office/me', { headers: { [COMPANY_HEADER]: B().code } })
    expect(me.status).toBe(403)
  })
})
