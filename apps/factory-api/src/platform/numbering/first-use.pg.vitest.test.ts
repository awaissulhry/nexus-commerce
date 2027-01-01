import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openFactoryDatabase, RUNTIME_LOGIN, type FactoryDatabase } from '@nexus/factory-db'
import { migratedDatabase, type MigratedDatabase } from '@nexus/factory-db/testing'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant } from '@nexus/factory-domain/core/permissions'
import { fixedClock } from '@nexus/factory-domain/core/time'
import { DOCUMENT_KINDS, FLOOR_DOCUMENT_KINDS, type DocumentKind } from '@nexus/factory-domain/numbering/kinds'
import { makesItself } from '@nexus/factory-domain/numbering/start'
import { callerFor, COMMAND_SETTINGS, runCommand } from '../../core/command'
import type { RequestContext } from '../../core/context'
import { useServerClock } from '../../core/time'
import { systemContext } from '../outbox/system'
import { allocateNumber, type IssuedNumber } from './allocate'
import { canNumber, firstNumberShown } from './first-use'
import { createSeries } from './series'
import { makeMissingSeries } from './start'

/**
 * The first use of a paper makes its number series (./first-use), on a throwaway PostgreSQL 17 database built from the migrations, through the runtime
 * login, as the API runs. A new factory: two companies of one tenant that have no series at all, each with a plant and a tablet. Every name is made up.
 */

let db: MigratedDatabase
let database: FactoryDatabase
const tenant = newId()
const user = newId()
const north = { company: newId(), site: newId(), tablet: newId() }
const south = { company: newId(), site: newId(), tablet: newId() }
type Place = typeof north

const admin = async <T = Record<string, unknown>>(sql: string, values: unknown[] = []): Promise<T[]> => (await db.admin.query(sql, values)).rows as T[]
const TODAY = '2026-12-29T09:00:00.000Z'
const at = (instant: string) => ({ ...COMMAND_SETTINGS, clock: fixedClock(instant) })
const manager: Grant = { permissions: ['numbering.manage', 'numbering.view'], companies: 'all', sites: 'all', parties: 'all' }
const office = (): RequestContext => ({ audience: 'office', tenantId: tenant, actorId: user, grants: [manager], requestId: newId() })
const floor = (place: Place): RequestContext =>
  ({ audience: 'floor', tenantId: tenant, actorId: newId(), siteId: place.site, deviceId: place.tablet, grants: [{ permissions: ['floor.work'], companies: 'all', sites: 'all', parties: 'all' }], requestId: newId() }) as RequestContext

/** The shape of a command that makes a document: its number, then its audit row. */
async function take(context: RequestContext, kind: DocumentKind, companyId: string, more: { date?: string; now?: string; code?: string; fail?: boolean; hold?: () => Promise<void> } = {}): Promise<IssuedNumber> {
  const { result } = await runCommand(
    callerFor(database, context),
    { name: 'test.first', idempotencyKey: newId(), input: { at: newId() } },
    async (tools) => {
      await more.hold?.()
      const issued = await allocateNumber(tools, { companyId, kind, ...(more.code ? { code: more.code } : {}) }, { type: 'Test', id: newId(), ...(more.date ? { date: more.date } : {}) })
      tools.audit({ recordType: 'Test', recordId: newId(), companyId, after: { number: issued.formatted } })
      if (more.fail) throw new Error('something after the number failed')
      return { ...issued }
    },
    at(more.now ?? TODAY),
  )
  return result
}

const seriesOf = (companyId: string, kind: DocumentKind) =>
  admin<{ code: string; scopeKey: string; pattern: string; nextValue: number; status: string; createdById: string | null }>(
    'SELECT code, "scopeKey", pattern, "nextValue", status::text AS status, "createdById"::text AS "createdById" FROM "NumberSeries" WHERE "companyId" = $1 AND kind = $2::"NumberKind" ORDER BY "scopeKey"',
    [companyId, kind],
  )
const madeAudits = (companyId: string, kind: DocumentKind) =>
  admin(`SELECT 1 FROM "AuditLog" WHERE "tenantId" = $1 AND action = 'numbering.createSeries' AND "companyId" = $2 AND after->>'kind' = $3`, [tenant, companyId, kind])

/** Lets the callers through only together. */
function together(count: number): () => Promise<void> {
  let arrived = 0
  let release!: () => void
  const gate = new Promise<void>((resolve) => (release = resolve))
  return () => {
    if (++arrived === count) release()
    return gate
  }
}

beforeAll(async () => {
  db = await migratedDatabase('numbering_first')
  database = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 12 } })
  await admin('INSERT INTO "Tenant" (id, slug, name) VALUES ($1, $2, $2)', [tenant, 'first-use'])
  for (const [place, code] of [
    [north, 'NORTH'],
    [south, 'SOUTH'],
  ] as const) {
    await admin('INSERT INTO "Company" (id, "tenantId", code, "legalName") VALUES ($1, $2, $3, $3)', [place.company, tenant, code])
    await admin('INSERT INTO "Site" (id, "tenantId", "companyId", code, name, kind) VALUES ($1, $2, $3, $4, $4, (enum_range(null::"SiteKind"))[1])', [place.site, tenant, place.company, `${code}-1`])
  }
}, 180_000)

afterAll(async () => {
  await database?.close()
  await db?.close()
})

describe('the first paper of a kind makes its number series', () => {
  it('a return in the office: MAIN, the usual shape, from 1, with its row in the history; the second takes the same series', async () => {
    expect(await seriesOf(north.company, 'RETURN')).toEqual([])
    const first = await take(office(), 'RETURN', north.company)
    expect(first).toMatchObject({ code: 'MAIN', scopeKey: '2026', value: 1 })
    expect((await take(office(), 'RETURN', north.company)).seriesId).toBe(first.seriesId)
    expect(await seriesOf(north.company, 'RETURN')).toEqual([{ code: 'MAIN', scopeKey: '2026', pattern: 'RMA-{YYYY}-{R:5}', nextValue: 3, status: 'ACTIVE', createdById: user }])
    expect(await madeAudits(north.company, 'RETURN')).toHaveLength(1)
    // The other company of the factory has its own.
    expect((await take(office(), 'RETURN', south.company)).seriesId).not.toBe(first.seriesId)
  })

  it('a supplier announces a delivery (the server writes it for them, as the system)', async () => {
    expect((await take(systemContext(tenant, newId()), 'ASN', north.company)).formatted).toMatch(/^ASN-2026-\d{5}$/)
  })

  it('the report of an accident from a tablet of a factory that pressed nothing yet; each company counts for itself', async () => {
    expect((await take(floor(north), 'INCIDENT', north.company)).formatted).toBe('INC-2026-00001')
    expect((await take(floor(north), 'INCIDENT', north.company)).formatted).toBe('INC-2026-00002')
    expect((await take(floor(south), 'INCIDENT', south.company)).formatted).toBe('INC-2026-00001')
    // The new year goes on in the same way.
    expect((await take(floor(north), 'INCIDENT', north.company, { now: '2027-01-04T09:00:00.000Z' })).formatted).toBe('INC-2027-00001')
  })

  it('every kind a tablet numbers can be its first one there', async () => {
    for (const kind of FLOOR_DOCUMENT_KINDS) expect((await take(floor(south), kind, south.company)).code, kind).toBe('MAIN')
  })

  it('two first papers at the same moment make one series and two numbers', async () => {
    const hold = together(6)
    const taken = await Promise.all(Array.from({ length: 6 }, (_, index) => take(index % 2 ? office() : systemContext(tenant, newId()), 'COMPLAINT', north.company, { hold })))
    expect(new Set(taken.map((issued) => issued.seriesId)).size).toBe(1)
    expect(taken.map((issued) => issued.value).sort()).toEqual([1, 2, 3, 4, 5, 6])
    expect(await seriesOf(north.company, 'COMPLAINT')).toMatchObject([{ nextValue: 7 }])
    expect(await madeAudits(north.company, 'COMPLAINT')).toHaveLength(1)
  })

  it('two tablets at the same moment, and the office’s button beside a first paper', async () => {
    const hold = together(2)
    const tablets = await Promise.all([take(floor(north), 'NCR', north.company, { hold }), take(floor(north), 'NCR', north.company, { hold })])
    expect(tablets.map((issued) => issued.value).sort()).toEqual([1, 2])
    const beside = together(2)
    // The button is pressed on the day of the paper: one clock for both, in every year this test runs.
    useServerClock(fixedClock(TODAY))
    const [paper] = await Promise.all([
      take(office(), 'QUOTE', south.company, { hold: beside }),
      beside().then(() => makeMissingSeries(callerFor(database, office()), { companyId: south.company })),
    ]).finally(() => useServerClock(undefined))
    expect(paper!.value).toBe(1)
    expect(await seriesOf(south.company, 'QUOTE')).toMatchObject([{ nextValue: 2 }])
  })

  it('a command that fails after its number leaves no series behind', async () => {
    await expect(take(office(), 'PROJECT', north.company, { fail: true })).rejects.toThrow(/failed/)
    expect(await seriesOf(north.company, 'PROJECT')).toEqual([])
  })

  it('a first paper dated next year leaves today its own year', async () => {
    expect(await take(office(), 'SUBCONTRACT', north.company, { date: '2027-01-08' })).toMatchObject({ scopeKey: '2027', value: 1 })
    expect(await take(office(), 'SUBCONTRACT', north.company, { date: '2026-12-29' })).toMatchObject({ scopeKey: '2026', value: 1 })
  })
})

describe('a paper of the year before the series began', () => {
  it('goods that came on 30 December are typed on 4 January, in a factory that began this year', async () => {
    const now = '2027-01-04T09:00:00.000Z'
    expect(await take(office(), 'GOODS_RECEIPT', north.company, { now })).toMatchObject({ scopeKey: '2027', value: 1 })
    expect(await take(office(), 'GOODS_RECEIPT', north.company, { now, date: '2026-12-30' })).toMatchObject({ scopeKey: '2026', value: 1 })
    expect(await take(office(), 'GOODS_RECEIPT', north.company, { now, date: '2026-12-31' })).toMatchObject({ scopeKey: '2026', value: 2 })
    expect(await take(office(), 'GOODS_RECEIPT', north.company, { now })).toMatchObject({ scopeKey: '2027', value: 2 })
    // A slip of the keyboard makes no year.
    await expect(take(office(), 'GOODS_RECEIPT', north.company, { now, date: '2016-12-30' })).rejects.toThrow(/for 2016/)
    await expect(take(office(), 'GOODS_RECEIPT', north.company, { now, date: '2025-12-30' })).rejects.toThrow(/for 2025/)
    // A tablet's papers are of today: an earlier year is the office's.
    await take(office(), 'NCR', south.company, { now })
    await expect(take(floor(south), 'NCR', south.company, { now, date: '2026-12-30' })).resolves.toMatchObject({ scopeKey: '2026' })
    await take(office(), 'INCOMING_INSPECTION', north.company, { now })
    await expect(take(floor(north), 'INCOMING_INSPECTION', north.company, { now, date: '2026-12-30' })).rejects.toThrow(/for 2026/)
  })

  it('a year that a person closed stays closed; a paper of the law gets no earlier year by itself', async () => {
    await take(office(), 'MAINTENANCE_JOB', north.company)
    await take(office(), 'MAINTENANCE_JOB', north.company, { date: '2027-01-02' })
    await admin(`UPDATE "NumberSeries" SET status = 'CLOSED' WHERE "companyId" = $1 AND kind = 'MAINTENANCE_JOB' AND "scopeKey" = '2026'`, [north.company])
    await expect(take(office(), 'MAINTENANCE_JOB', north.company)).rejects.toThrow(/is closed/)
    await createSeries(callerFor(database, office()), { companyId: south.company, kind: 'DDT', year: 2027 })
    await expect(take(office(), 'DDT', south.company, { date: '2026-12-30' })).rejects.toThrow(/for 2026/)
  })
})

describe('what it never makes', () => {
  it('a paper of the law and the PPE register: a person says the first number', async () => {
    const kept = DOCUMENT_KINDS.filter((kind) => !makesItself(kind))
    expect([...kept].sort()).toEqual(['CREDIT_NOTE', 'DDT', 'DEPOSIT_INVOICE', 'INVOICE', 'PPE_REGISTER', 'SELF_INVOICE'])
    for (const kind of kept) {
      await expect(take(office(), kind, north.company), kind).rejects.toThrow(/has no active .* series; an admin sets it up under numbering/)
      expect(await seriesOf(north.company, kind), kind).toEqual([])
    }
  })

  it('a series that a person closed stays closed, in the office and at a tablet; another code is never guessed', async () => {
    for (const kind of ['REPAIR', 'HOLD'] as const) {
      await take(office(), kind, north.company)
      await admin(`UPDATE "NumberSeries" SET status = 'CLOSED' WHERE "companyId" = $1 AND kind = $2::"NumberKind"`, [north.company, kind])
      await expect(take(office(), kind, north.company)).rejects.toThrow(/no active/)
      expect(await seriesOf(north.company, kind)).toHaveLength(1)
    }
    await expect(take(floor(north), 'HOLD', north.company)).rejects.toThrow(/no active/)
    await expect(take(office(), 'TRANSFER', north.company, { code: 'B' })).rejects.toThrow(/has no .* series B/)
    expect(await seriesOf(north.company, 'TRANSFER')).toEqual([])
  })

  it('the database lets a tablet add only the usual first series: not another code, another start, nor one beside a closed one', async () => {
    const add = (place: Place, kind: string, code: string, start = 1) =>
      database.withScope({ audience: 'floor', tenantId: tenant, actorId: newId(), siteId: place.site }, (client) =>
        client.$executeRawUnsafe(
          `INSERT INTO "NumberSeries" (id, "companyId", kind, code, "scopeKey", reset, pattern, fiscal, "startValue", "nextValue") VALUES ($1::uuid, $2::uuid, $3::"NumberKind", $4, '2026', 'YEARLY', 'X-{YYYY}-{N:5}', false, $5, $5)`,
          newId(), north.company, kind, code, start,
        ),
      )
    await expect(add(north, 'RELEASE', 'B')).rejects.toThrow(/first series of a kind made at a tablet is MAIN/)
    await expect(add(north, 'RELEASE', 'MAIN', 40)).rejects.toThrow(/first series of a kind made at a tablet is MAIN/)
    await expect(add(south, 'RELEASE', 'MAIN')).rejects.toThrow(/its own site's company only/)
    await expect(add(north, 'HOLD', 'NEW')).rejects.toThrow(/only to a series the office set up/)
    expect(await seriesOf(north.company, 'RELEASE')).toEqual([])
  })
})

describe('a page that asks before the press', () => {
  it('a paper can be numbered while there is no series at all, and its first number is shown; not once somebody closed it', async () => {
    await database.withScope({ audience: 'office', tenantId: tenant, actorId: user }, async (client) => {
      expect(await canNumber(client, north.company, 'SERVICE_CASE')).toBe(true)
      expect(await firstNumberShown(client, north.company, 'SERVICE_CASE', '2026-12-29')).toMatch(/^[A-Z]+-2026-•{5}$/)
      expect(await firstNumberShown(client, north.company, 'ACCOUNTING_EXPORT', '2026-12-29')).toBe('EXP-2026-00001')
      expect(await firstNumberShown(client, north.company, 'LOT', '2026-12-29')).toMatch(/^[A-Z]+-•{6}$/)
      expect(await canNumber(client, north.company, 'RETURN')).toBe(true)
      expect(await firstNumberShown(client, north.company, 'RETURN', '2026-12-29')).toBeNull()
      expect(await canNumber(client, north.company, 'REPAIR')).toBe(false)
      expect(await canNumber(client, north.company, 'INVOICE')).toBe(false)
      expect(await firstNumberShown(client, north.company, 'INVOICE', '2026-12-29')).toBeNull()
    })
  })
})
