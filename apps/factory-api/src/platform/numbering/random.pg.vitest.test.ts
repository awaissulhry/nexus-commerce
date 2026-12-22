import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openFactoryDatabase, RUNTIME_LOGIN, type FactoryClient, type FactoryDatabase } from '@nexus/factory-db'
import { migratedDatabase, type MigratedDatabase } from '@nexus/factory-db/testing'
import { newId } from '@nexus/factory-domain/core/ids'
import { fixedClock } from '@nexus/factory-domain/core/time'
import type { Grant } from '@nexus/factory-domain/core/permissions'
import { DOCUMENT_KINDS, isRunningKind, type DocumentKind } from '@nexus/factory-domain/numbering/kinds'
import { callerFor, COMMAND_SETTINGS, runCommand } from '../../core/command'
import { actorOf, type RequestContext } from '../../core/context'
import { allocateNumber, assertNumberUniqueInTenant, type IssuedNumber } from './allocate'
import { closeSeries, createSeries, listSeries, seriesAllocations } from './series'

/**
 * THE WALL (the Owner, 2026-12-16): no customer can count the factory's work for the others from two numbers. Every series an
 * admin opens without choosing a pattern prints random digits, except the fiscal ones (the law) and the registers and exports
 * no customer sees; the ledger still counts without a gap. On a throwaway PostgreSQL database, as the API runs.
 */

let db: MigratedDatabase
let database: FactoryDatabase
const tenant = newId()
const companyOne = newId()
const companyTwo = newId()
const supplier = newId()
const site = newId()
const user = newId()

const admin = async <T = Record<string, unknown>>(sql: string, values: unknown[] = []): Promise<T[]> => (await db.admin.query(sql, values)).rows as T[]

beforeAll(async () => {
  db = await migratedDatabase('numbering_random')
  database = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 12 } })
  await admin('INSERT INTO "Tenant" (id, slug, name) VALUES ($1, $2, $2)', [tenant, 'num-random'])
  for (const [id, code] of [
    [companyOne, 'R1'],
    [companyTwo, 'R2'],
  ] as const) {
    await admin('INSERT INTO "Company" (id, "tenantId", code, "legalName") VALUES ($1, $2, $3, $3)', [id, tenant, code])
  }
}, 180_000)

afterAll(async () => {
  await database?.close()
  await db?.close()
})

const manager: Grant = { permissions: ['numbering.manage', 'numbering.view'], companies: 'all', sites: 'all', parties: 'all' }
const office = (): RequestContext => ({ audience: 'office', tenantId: tenant, actorId: user, grants: [manager], requestId: newId() })
const as = () => callerFor(database, office())
const actor = actorOf(office())

const open = (kind: DocumentKind, more: { pattern?: string; companyId?: string; code?: string; year?: number } = {}) =>
  createSeries(as(), { companyId: more.companyId ?? companyOne, kind, code: more.code ?? 'MAIN', reset: 'YEARLY', year: more.year ?? 2026, pattern: more.pattern })

async function issue(kind: DocumentKind, more: { companyId?: string; code?: string; now?: string; unique?: boolean } = {}): Promise<IssuedNumber> {
  const recordId = newId()
  const { result } = await runCommand(
    as(),
    { name: 'invoices.issue', input: { recordId } },
    async (tools) => {
      const number = await allocateNumber(tools, { companyId: more.companyId ?? companyOne, kind, code: more.code ?? 'MAIN' }, { type: 'Document', id: recordId })
      if (more.unique) await assertNumberUniqueInTenant(tools, number)
      tools.audit({ recordType: 'Document', recordId, companyId: more.companyId ?? companyOne, after: { number: number.formatted } })
      return { ...number }
    },
    { ...COMMAND_SETTINGS, clock: fixedClock(more.now ?? '2026-10-28T09:00:00.000Z') },
  )
  return result
}

const digitsOf = (number: string) => Number.parseInt(/(\d+)$/.exec(number)![1]!, 10)

describe('a customer cannot count the work for the others from two numbers', () => {
  it('every kind of document: random digits by default, 1, 2, 3 only for the fiscal kinds, the registers and the exports; the ledger has no gap', async () => {
    for (const kind of DOCUMENT_KINDS) {
      const series = await open(kind)
      const issued: IssuedNumber[] = []
      for (let turn = 0; turn < 6; turn++) issued.push(await issue(kind))
      expect(issued.map((number) => number.value), kind).toEqual([1, 2, 3, 4, 5, 6])
      const printed = issued.map((number) => digitsOf(number.formatted))
      if (isRunningKind(kind)) {
        expect(printed, kind).toEqual([1, 2, 3, 4, 5, 6])
      } else {
        // Six numbers of five random digits: in a row of steps of 1, or none above 100, happens once in 10^18 runs.
        expect(new Set(printed).size, kind).toBe(6)
        expect(printed.some((number) => number > 100), kind).toBe(true)
        expect(printed.slice(1).every((number, index) => number - printed[index]! === 1), kind).toBe(false)
        expect(issued.every((number) => /^[A-Z-]+-2026-\d{5}$/.test(number.formatted)), kind).toBe(true)
      }
      // What a screen shows before the document is saved: the shape only, the same before and after six documents.
      const listed = (await as().withClient((client) => listSeries(client as FactoryClient, actor, { companyId: companyOne, kind }))).find((row) => row.id === series.id)!
      if (isRunningKind(kind)) expect(listed.nextNumber, kind).toMatch(/00007$/)
      else expect([series.nextNumber, listed.nextNumber], kind).toEqual([listed.nextNumber, expect.stringMatching(/-2026-•{5}$/)])
    }
  }, 120_000)

  it('gives 40 commands at once 40 different numbers', async () => {
    await open('QUOTE', { code: 'B' })
    const issued = await Promise.all(Array.from({ length: 40 }, () => issue('QUOTE', { code: 'B' })))
    expect(new Set(issued.map((number) => number.formatted)).size).toBe(40)
    expect(issued.map((number) => number.value).sort((a, b) => a - b)).toEqual(Array.from({ length: 40 }, (_, index) => index + 1))
  }, 60_000)

  it('draws again on a number taken already, and takes one more digit when half are used', async () => {
    await open('RETURN', { code: 'ONE', pattern: 'ONE-{R}' })
    const issued: string[] = []
    for (let turn = 0; turn < 12; turn++) issued.push((await issue('RETURN', { code: 'ONE' })).formatted)
    expect(new Set(issued).size).toBe(12)
    expect(issued.slice(0, 5).every((number) => /^ONE-\d$/.test(number))).toBe(true)
    expect(issued.slice(5).every((number) => /^ONE-\d\d$/.test(number))).toBe(true)
  }, 60_000)

  it('two companies with the same prefix never print the same number', async () => {
    for (const companyId of [companyOne, companyTwo]) await open('INSPECTION', { code: 'SAME', pattern: 'SAME-{R}', companyId })
    const issued: string[] = []
    for (let turn = 0; turn < 5; turn++) {
      for (const companyId of [companyOne, companyTwo]) issued.push((await issue('INSPECTION', { code: 'SAME', companyId, unique: true })).formatted)
    }
    expect([...issued].sort()).toEqual(Array.from({ length: 10 }, (_, digit) => `SAME-${digit}`))
  }, 60_000)

  it('passes over a number that a migrated document carries (typed: it has no row in the ledger)', async () => {
    await admin('INSERT INTO "Site" (id, "tenantId", "companyId", code, name, kind) VALUES ($1, $2, $3, $4, $4, \'PLANT\')', [site, tenant, companyOne, 'R-SITE'])
    await admin('INSERT INTO "Party" (id, "tenantId", code, kind, "legalName", roles) VALUES ($1, $2, $3, \'ORGANISATION\', $3, \'{SUPPLIER}\')', [supplier, tenant, 'R-SUP'])
    for (const digit of [0, 1, 2, 3, 4, 5, 6, 7, 8]) {
      await admin(`INSERT INTO "PurchaseOrder" (id, "tenantId", "companyId", "siteId", number, "partyId", "orderDate", "createdById") VALUES ($1, $2, $3, $4, $5, $6, current_date, $7)`, [newId(), tenant, companyOne, site, `OLD-${digit}`, supplier, user])
    }
    await open('PURCHASE_ORDER', { code: 'OLD', pattern: 'OLD-{R}' })
    expect((await issue('PURCHASE_ORDER', { code: 'OLD' })).formatted).toBe('OLD-9')
  }, 60_000)

  it('a new year keeps the random digits; the ledger shows the numbers as printed, the first and the last', async () => {
    const series = await open('COMPLAINT', { code: 'YEAR' })
    const first = await issue('COMPLAINT', { code: 'YEAR' })
    const last = await issue('COMPLAINT', { code: 'YEAR' })
    const next = await issue('COMPLAINT', { code: 'YEAR', now: '2027-01-04T09:00:00.000Z' })
    expect(next).toMatchObject({ value: 1, scopeKey: '2027' })
    expect(next.formatted).toMatch(/-2027-\d{5}$/)
    const read = await as().withClient((client) => seriesAllocations(client as FactoryClient, actor, series.id, 50))
    expect(read.summary).toMatchObject({ count: 2, first: 1, last: 2, firstFormatted: first.formatted, lastFormatted: last.formatted, skipped: [] })
  }, 60_000)

  it('an admin may still choose 1, 2, 3, and never random digits for an invoice', async () => {
    await open('SAMPLE_ROUND', { code: 'RUN', pattern: 'S-{N:3}' })
    expect([(await issue('SAMPLE_ROUND', { code: 'RUN' })).formatted, (await issue('SAMPLE_ROUND', { code: 'RUN' })).formatted]).toEqual(['S-001', 'S-002'])
    // Refused with its reason in the details (the message says only that the pattern is not valid).
    await expect(open('INVOICE', { code: 'R', pattern: 'FT-{YYYY}-{R:5}' })).rejects.toMatchObject({
      message: 'The pattern is not valid.',
      issues: [expect.objectContaining({ path: 'body/pattern', message: expect.stringMatching(/counts 1, 2, 3 without a gap/) })],
    })
    const closing = await open('SAMPLE_ROUND', { code: 'CL' })
    expect((await closeSeries(as(), closing.id, { version: closing.version })).status).toBe('CLOSED')
  }, 60_000)
})
