import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { PAPERS } from '@nexus/factory-domain/documents/look/papers'
import { seed as seedAuth } from '../seed/auth'
import { seed as seedCore, type CoreSeed } from '../seed/_core'
import { seed as seedLinks } from '../seed/links'
import { seed as seedMoney } from '../seed/money'
import { openFactoryDatabase, type FactoryClient, type FactoryDatabase, type FactoryScope } from './client'
import { RUNTIME_LOGIN } from './roles'
import { seedUuid } from './seeding'
import { migratedDatabase, type MigratedDatabase } from './testing/database'

/**
 * How a company's papers look (config.prisma DocumentLook, money.prisma Invoice.documentLookId; …_document_looks_guards) on a
 * database built from the migrations and seeded, through the real login and its scopes:
 *   - a version is written as a draft or used at once; its papers are among the nine, each once, none exactly while it is a draft;
 *     its customer exactly when it is not for everybody; its key names its company, its people and its number, each once;
 *   - once it is used its design, papers, people and number never change; it is stopped and the stop taken back; it is a draft
 *     again only while no invoice names it; only a draft is removed;
 *   - an invoice names a look in use of its own company, for everybody or for its buyer; an issued one never changes it;
 *   - the floor and a customer's session read no look, another tenant none of this one's.
 * The refusals are check_violation (23514) in words, the unique key's 23505, or the grants' permission denied. All made up.
 */

const NS = 'looks-a'
const DENIED = /permission denied/
const DESIGN = { v: 1, style: 'CLEAR' }

let db: MigratedDatabase
let factory: FactoryDatabase
let a: CoreSeed
let b: CoreSeed

const key = (name: string): string => seedUuid(NS, name)
const companyA = key('company:A')
const companyB = key('company:B')
const P1 = key('party:P1')
const P3 = key('party:P3')
const office = (core: CoreSeed = a): FactoryScope => ({ audience: 'office', tenantId: core.tenantId, actorId: core.actorId })
const floor = (): FactoryScope => ({ audience: 'floor', tenantId: a.tenantId, actorId: randomUUID(), siteId: a.sites[0]!.id })
const partner = (): FactoryScope => ({ audience: 'partner', tenantId: a.tenantId, actorId: randomUUID(), partyId: P1 })
const as = <T>(scope: FactoryScope, work: (client: FactoryClient) => Promise<T>): Promise<T> => factory.withScope(scope, work)
const run = (scope: FactoryScope, text: string, ...values: unknown[]) => as(scope, (client) => client.$executeRawUnsafe(text, ...values))
const sql = (scope: FactoryScope, text: string, ...values: unknown[]) => as(scope, (client) => client.$queryRawUnsafe<Record<string, unknown>[]>(text, ...values))
const admin = async (text: string, values: unknown[] = []) => (await db.admin.query(text, values)).rows as Record<string, unknown>[]
const insert = (table: string, row: Record<string, unknown>) => {
  const columns = Object.keys(row).map((column) => `"${column}"`).join(', ')
  return run(office(), `INSERT INTO "${table}" (${columns}) SELECT ${columns} FROM jsonb_populate_record(NULL::"${table}", $1::jsonb)`, JSON.stringify(row))
}

let next = 100
const NOW = () => new Date(Date.now() - 60_000).toISOString()
const used = (papers: readonly string[] = ['INVOICE']) => ({ papers, usedAt: NOW(), usedById: a.actorId })

/** A version of company A's look: a draft for everybody unless `extra` says otherwise; its id. */
async function look(extra: Record<string, unknown> = {}): Promise<string> {
  const id = randomUUID()
  const revision = (extra.revision as number | undefined) ?? (next += 1)
  const scope = (extra.scope as string | undefined) ?? 'EVERYBODY'
  const people = scope === 'EVERYBODY' ? 'everybody' : scope === 'CUSTOMER' ? String(extra.partyId) : `paper-${id}`
  await insert('DocumentLook', { id, companyId: companyA, scope, revision, design: DESIGN, key: `look:${companyA}:${people}:${revision}`, ...extra })
  return id
}
const set = (id: string, assignment: string, ...values: unknown[]) => run(office(), `UPDATE "DocumentLook" SET ${assignment} WHERE id = $1::uuid`, id, ...values)

/** A draft invoice of company A to P1; its id. */
async function invoice(extra: Record<string, unknown> = {}): Promise<string> {
  const id = randomUUID()
  await insert('Invoice', { id, companyId: companyA, buyerPartyId: P1, docType: 'TD01', billTo: { kind: 'IT_BUSINESS', vatNumber: '00000001016', name: 'Seed Customer One S.r.l.' }, netTotal: 10000, vatTotal: 2200, grossTotal: 12200, vatSummary: [{ rate: '22.00', nature: null, taxable: 10000, vat: 2200, rounding: 0 }], ...extra })
  return id
}
const dress = (invoiceId: string, lookId: string | null) => run(office(), `UPDATE "Invoice" SET "documentLookId" = $2::uuid WHERE id = $1::uuid`, invoiceId, lookId)

beforeAll(async () => {
  db = await migratedDatabase('looks')
  factory = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 4 } })
  a = await seedCore({ db: factory, namespace: NS })
  b = await seedCore({ db: factory, namespace: 'looks-b' })
  await seedAuth({ db: factory, namespace: NS })
  await seedLinks({ db: factory, namespace: NS })
  await seedMoney({ db: factory, namespace: NS })
}, 120_000)

afterAll(async () => {
  await factory?.close()
  await db?.close()
}, 60_000)

describe('a version of a look', () => {
  it('is an object of the first kind, for people and papers there are, under the key of its people and number', async () => {
    await expect(look({ design: [] })).rejects.toThrow(/is an object of the first kind/)
    await expect(look({ design: { v: 2 } })).rejects.toThrow(/is an object of the first kind/)
    await expect(look({ papers: ['INVOICE'] })).rejects.toThrow(/names its papers, when it was put into use and by whom, all three or none/)
    await expect(look(used([]))).rejects.toThrow(/all three or none/)
    await expect(look(used(['LETTER']))).rejects.toThrow(/names papers there are, each once/)
    await expect(look(used(['INVOICE', 'INVOICE']))).rejects.toThrow(/names papers there are, each once/)
    await expect(look({ partyId: P1 })).rejects.toThrow(/names its customer exactly when it is not for everybody/)
    await expect(look({ scope: 'CUSTOMER', partyId: null })).rejects.toThrow(/names its customer exactly when it is not for everybody/)
    await expect(look({ key: `look:${companyA}:everybody:1` })).rejects.toThrow(/the key of version .* is look:<company>:<whose papers>:<number>/)
    const draft = await look({ revision: 90 })
    await expect(look({ revision: 90 })).rejects.toThrow(/duplicate key|unique constraint/i)
    // The database's nine papers are the code's.
    expect(await set(draft, `papers = $2::text[], "usedAt" = now(), "usedById" = $3::uuid`, [...PAPERS], a.actorId)).toBe(1)
  })

  it('never changes once it is used; it is stopped and used on; unnamed by an invoice it is a draft again', async () => {
    const id = await look(used())
    await expect(set(id, `design = '{"v": 1, "style": "BAND"}'::jsonb`)).rejects.toThrow(/its design and whose papers it dresses never change/)
    await expect(set(id, `papers = '{QUOTE}'`)).rejects.toThrow(/never change/)
    await expect(set(id, `"companyId" = $2::uuid`, companyB)).rejects.toThrow(/the company and creation of version .* never change/)
    await expect(set(id, `"stoppedAt" = now()`)).rejects.toThrow(/is stopped after it was put into use, by somebody/)
    expect(await set(id, `"stoppedAt" = now(), "stoppedById" = $2::uuid`, a.actorId)).toBe(1)
    expect(await set(id, `"stoppedAt" = NULL, "stoppedById" = NULL`)).toBe(1)
    await expect(run(office(), `DELETE FROM "DocumentLook" WHERE id = $1::uuid`, id)).rejects.toThrow(/was in use: it is kept, never removed/)
    expect(await set(id, `"usedAt" = NULL, "usedById" = NULL, papers = '{}'`)).toBe(1)
    expect(await set(id, `design = '{"v": 1, "style": "BAND"}'::jsonb`)).toBe(1)
    expect(await run(office(), `DELETE FROM "DocumentLook" WHERE id = $1::uuid`, id)).toBe(1)
    await expect(admin(`TRUNCATE "DocumentLook" CASCADE`)).rejects.toThrow(/TRUNCATE on .* is refused/)
  })

  it('is read by the office of its tenant alone', async () => {
    const id = await look()
    expect(await sql(office(), `SELECT id FROM "DocumentLook" WHERE id = $1::uuid`, id)).toHaveLength(1)
    expect(await sql(office(b), `SELECT id FROM "DocumentLook" WHERE id = $1::uuid`, id)).toHaveLength(0)
    await expect(sql(floor(), `SELECT id FROM "DocumentLook"`)).rejects.toThrow(DENIED)
    await expect(sql(partner(), `SELECT id FROM "DocumentLook"`)).rejects.toThrow(DENIED)
    // Nor which look an invoice wears, nor the words written on its paper.
    await expect(sql(partner(), `SELECT "documentLookId" FROM "Invoice"`)).rejects.toThrow(DENIED)
    await expect(sql(partner(), `SELECT "paperWords" FROM "Invoice"`)).rejects.toThrow(DENIED)
    await expect(sql(partner(), `SELECT "paperKept" FROM "Invoice"`)).rejects.toThrow(DENIED)
  })
})

describe('the look of an invoice', () => {
  it('is in use, of its company, for everybody or for its buyer; an invoice made with it holds it', async () => {
    const id = await invoice()
    await expect(dress(id, await look())).rejects.toThrow(/is a draft: only a look in use dresses an invoice/)
    await expect(dress(id, await look({ ...used(), scope: 'CUSTOMER', partyId: P3 }))).rejects.toThrow(/for everybody or for its buyer/)
    const own = await look({ ...used(), scope: 'PAPER', partyId: P1 })
    expect(await dress(id, own)).toBe(1)
    await expect(set(own, `"usedAt" = NULL, "usedById" = NULL, papers = '{}'`)).rejects.toThrow(/an invoice was made with version .*: it is stopped, never a draft again/)
    expect(await dress(id, null)).toBe(1)
    expect(await dress(id, await look({ ...used(), scope: 'CUSTOMER', partyId: P1 }))).toBe(1)
    await expect(run(office(), `UPDATE "Invoice" SET "paperWords" = '[]'::jsonb WHERE id = $1::uuid`, id)).rejects.toThrow(/the paper words of invoice .* are an object/)
    expect(await run(office(), `UPDATE "Invoice" SET "paperWords" = '{"own:rider": {"SKU-1|52|Suit": "Rossi"}}'::jsonb WHERE id = $1::uuid`, id)).toBe(1)
  })

  it('what its paper said is kept from the issue on, never on a draft', async () => {
    const id = await invoice()
    await expect(run(office(), `UPDATE "Invoice" SET "paperKept" = '{"v": 1}'::jsonb WHERE id = $1::uuid`, id)).rejects.toThrow(/what the paper of invoice .* said is kept as an object, from its issue on/)
  })

  it('never changes on an issued invoice', async () => {
    const [issued] = await admin(`SELECT id FROM "Invoice" WHERE "tenantId" = $1 AND "companyId" = $2 AND "issueDate" IS NOT NULL LIMIT 1`, [a.tenantId, companyA])
    expect(issued).toBeDefined()
    await expect(dress(String(issued!.id), await look(used()))).rejects.toThrow(/its number, series, year, date, party and links never change/)
    for (const column of ['paperWords', 'paperKept']) await expect(run(office(), `UPDATE "Invoice" SET "${column}" = '{}'::jsonb WHERE id = $1::uuid`, issued!.id), column).rejects.toThrow(/its number, series, year, date, party and links never change/)
  })
})

describe('a picture of the papers', () => {
  /** A picture put into a look (or a logo of the company), as the store holds it; its id. */
  async function picture(recordType: 'DocumentLook' | 'CompanyBranding', recordId: string): Promise<string> {
    const id = randomUUID()
    const store = randomUUID()
    await admin(`INSERT INTO "IntegrationAccount" (id, "tenantId", provider, code, label, mode, "rateLimitPerMinute", "rateLimitBurst") VALUES ($1, $2, 'R2', $3, 'Pictures', 'FAKE', 6000, 1000)`, [store, a.tenantId, `pictures-${store.slice(-8)}`])
    await insert('StoredFile', { id, companyId: companyA, recordType, recordId, kind: 'PHOTO', originalName: 'stamp.png', contentType: 'image/png', sizeBytes: 10, sha256: 'a'.repeat(64), storeAccountId: store, storageKey: `t/${a.tenantId}/${id}`, status: 'AVAILABLE', availableAt: NOW(), visibility: ['OFFICE'] })
    return id
  }
  const remove = (id: string) => run(office(), `UPDATE "StoredFile" SET status = 'DELETED', "deletedAt" = now() WHERE id = $1::uuid`, id)

  it('is not removed while a look that was used shows it; one only a draft shows is', async () => {
    const [kept, loose] = [await picture('DocumentLook', randomUUID()), await picture('DocumentLook', randomUUID())]
    const shows = (fileId: string) => ({ design: { ...DESIGN, top: [{ id: 'p', cells: [{ at: 0, span: 4, thing: { id: 'pt', kind: 'picture', fileId, height: 20 } }] }] } })
    await look({ ...used(), ...shows(kept) })
    await look(shows(loose))
    await expect(remove(kept)).rejects.toThrow(/stands in a look papers were made with: it is kept/)
    expect(await remove(loose)).toBe(1)
  })
})
