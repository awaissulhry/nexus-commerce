import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { describe, expect, it } from 'vitest'
import { compareSnapshots, packIdsOf } from '../seed-proto/counts'
import { deleteListOf, protoContext, protoFileNames, runProto, type PutRecord } from '../seed-proto/_proto'
import type { FactoryDatabase } from './client'
import { seedFileKeyProblem } from './seed-files'
import { seedUuid } from './seeding'

/**
 * owr-b-48 — the data pack's runner core (seed-proto/_proto.ts) and its check (seed-proto/counts.ts), without a database. The run on a
 * real database, twice, with the counts check: seed-proto.pg.vitest.test.ts.
 */

const NOW = new Date('2026-12-02T18:00:00.000Z')
const noDb = {} as FactoryDatabase

describe('owr-b-48: the pack runner core', () => {
  it('runs `<NN>-<name>.ts` files in name order — never _proto.ts, the counts check or the files', () => {
    // owr-s1-pack: the lanes add their files (10-people, 60-chat, …): the rule, not one list — each name `<NN>-<name>.ts`, in name order.
    const names = protoFileNames()
    expect(names.length).toBeGreaterThan(0)
    expect(names.every((name) => /^\d{2}-[a-z0-9-]+\.ts$/.test(name))).toBe(true)
    expect(names).toEqual([...names].sort())
    for (const never of ['_proto.ts', 'counts.ts', 'files']) expect(names).not.toContain(never)
  })

  it('ids: the pack\'s own from the namespace `proto`, the Owner\'s from `seed`; the base rows are the seed\'s tenant, company A and site A1', () => {
    const ctx = protoContext(noDb, NOW, [], () => 'x.ts')
    expect(ctx.key('order:0100')).toBe(seedUuid('proto', 'order:0100'))
    expect(ctx.base('company:A')).toBe(seedUuid('seed', 'company:A'))
    expect([ctx.tenantId, ctx.companyA, ctx.siteA1]).toEqual([seedUuid('seed', 'tenant'), seedUuid('seed', 'company:A'), seedUuid('seed', 'site:A1')])
    expect(ctx.key('x')).not.toBe(ctx.base('x'))
  })

  it('ago: a moment before the run\'s own (a negative span is after it)', () => {
    const ctx = protoContext(noDb, NOW, [], () => 'x.ts')
    expect(ctx.ago({ days: 1, hours: 2, minutes: 3 }).toISOString()).toBe('2026-12-01T15:57:00.000Z')
    expect(ctx.ago({ days: -30 }).toISOString()).toBe('2027-01-01T18:00:00.000Z')
  })

  it('put: FINDS the row by the pack\'s id; creates it only when missing — never an upsert; each row on the delete list ONCE', async () => {
    const records: PutRecord[] = []
    let file = '10-people.ts'
    const ctx = protoContext(noDb, NOW, records, () => file)
    const rows = new Set<string>()
    const asked: string[] = []
    const client = {
      user: { findUnique: async ({ where }: { where: { id: string } }) => (asked.push(where.id), rows.has(where.id) ? { id: where.id } : null) },
      salesOrder: { findUnique: async ({ where }: { where: { id: string } }) => (rows.has(where.id) ? { id: where.id } : null) },
    } as never
    const created: string[] = []
    const create = async (id: string) => void (created.push(id), rows.add(id))
    expect(await ctx.put(client, 'User', 'person:dina', create)).toEqual({ id: seedUuid('proto', 'person:dina'), created: true })
    expect(await ctx.put(client, 'User', 'person:dina', create)).toEqual({ id: seedUuid('proto', 'person:dina'), created: false })
    file = '30-orders.ts'
    await ctx.put(client, 'SalesOrder', 'order:0100', create)
    expect(created).toEqual([seedUuid('proto', 'person:dina'), seedUuid('proto', 'order:0100')])
    expect(asked).toEqual([seedUuid('proto', 'person:dina'), seedUuid('proto', 'person:dina')])
    expect(records).toEqual([
      { table: 'User', key: 'person:dina', id: seedUuid('proto', 'person:dina'), file: '10-people.ts' },
      { table: 'SalesOrder', key: 'order:0100', id: seedUuid('proto', 'order:0100'), file: '30-orders.ts' },
    ])
  })

  it('put: a name that is not a model of the client is refused, nothing written', async () => {
    const ctx = protoContext(noDb, NOW, [], () => 'x.ts')
    let wrote = false
    await expect(ctx.put({} as never, 'Nope', 'x', async () => void (wrote = true))).rejects.toThrow(/Nope is not a model of the client/)
    expect(wrote).toBe(false)
  })

  it('the delete list: the last written first', () => {
    const list = deleteListOf([
      { table: 'User', key: 'person:dina', id: 'u-1', file: '10-people.ts' },
      { table: 'SalesOrder', key: 'order:0100', id: 'o-1', file: '30-orders.ts' },
    ])
    expect(list.indexOf('| 1 | SalesOrder | order:0100 | o-1 | 30-orders.ts |')).toBeGreaterThan(0)
    expect(list.indexOf('| 2 | User | person:dina | u-1 | 10-people.ts |')).toBeGreaterThan(list.indexOf('| 1 | SalesOrder'))
  })

  it('refuses to run where the base seed is not (its tenant): nothing is written', async () => {
    const db = { withScope: async (_scope: unknown, work: (client: unknown) => Promise<unknown>) => work({ tenant: { findUnique: async () => null } }) } as unknown as FactoryDatabase
    let ran = false
    await expect(runProto(db, { now: NOW, files: [{ name: '00-x.ts', run: async () => void (ran = true) }] })).rejects.toThrow(/base seed's tenant is not in this database/)
    expect(ran).toBe(false)
  })
})

describe('owr-b-48: ctx.putFile — one file row of the pack, its facts from the lane\'s manifest', () => {
  const dir = mkdtempSync(join(tmpdir(), 'seed-proto-'))
  mkdirSync(join(dir, 'files'))
  const bytes = { key: 'page:0100:1', path: 's2/page-0100-1.pdf', originalName: 'Race suits 2027 - page 1.pdf', contentType: 'application/pdf', sizeBytes: 4321, sha256: 'a'.repeat(64) }
  writeFileSync(join(dir, 'files', 'manifest-s2.json'), JSON.stringify([bytes]))
  const at = new Date('2026-12-01T09:00:00.000Z')
  const capture = (existing: string[] = []) => {
    const writes: { data: Record<string, unknown> }[] = []
    const client = {
      storedFile: {
        findUnique: async ({ where }: { where: { id: string } }) => (existing.includes(where.id) ? { id: where.id } : null),
        create: async (args: { data: Record<string, unknown> }) => (writes.push(args), { id: args.data.id }),
      },
    }
    return { client: client as never, writes }
  }

  it('the row: the pack\'s id, the manifest\'s name / type / size / SHA-256, a key by the platform\'s rule, AVAILABLE, not priced — created once', async () => {
    const records: PutRecord[] = []
    const ctx = protoContext(noDb, NOW, records, () => '30-orders.ts', pathToFileURL(`${dir}/`))
    const { client, writes } = capture()
    const made = await ctx.putFile(client, { lane: 's2', key: 'page:0100:1', companyId: ctx.companyA, recordType: 'SalesOrder', recordId: ctx.key('order:0100'), kind: 'DOCUMENT', visibility: ['OFFICE', 'PARTNER'], partyId: ctx.base('party:P1'), at })
    expect(made).toEqual({ id: seedUuid('proto', 'page:0100:1') })
    const row = writes[0]!.data
    expect(row).toMatchObject({ id: seedUuid('proto', 'page:0100:1'), originalName: bytes.originalName, contentType: 'application/pdf', sizeBytes: 4321, sha256: bytes.sha256, status: 'AVAILABLE', priced: false, storeAccountId: seedUuid('seed', 'files:account:r2'), partyId: seedUuid('seed', 'party:P1') })
    expect(seedFileKeyProblem(ctx.tenantId, row as never)).toBeNull()
    expect(records).toEqual([{ table: 'StoredFile', key: 'page:0100:1', id: seedUuid('proto', 'page:0100:1'), file: '30-orders.ts' }])
  })

  it('a file row that is there already is not written again (a second run)', async () => {
    const ctx = protoContext(noDb, NOW, [], () => 'x.ts', pathToFileURL(`${dir}/`))
    const { client, writes } = capture([seedUuid('proto', 'page:0100:1')])
    expect(await ctx.putFile(client, { lane: 's2', key: 'page:0100:1', companyId: ctx.companyA, recordType: 'SalesOrder', recordId: ctx.key('order:0100'), kind: 'DOCUMENT', at })).toEqual({ id: seedUuid('proto', 'page:0100:1') })
    expect(writes).toEqual([])
  })

  it('the walls: PARTNER without a party, FLOOR without a site, a key the manifest lacks — refused, nothing written', async () => {
    const ctx = protoContext(noDb, NOW, [], () => 'x.ts', pathToFileURL(`${dir}/`))
    const { client, writes } = capture()
    const base = { lane: 's2', key: 'page:0100:1', companyId: ctx.companyA, recordType: 'SalesOrder', recordId: ctx.key('order:0100'), kind: 'DOCUMENT' as const }
    await expect(ctx.putFile(client, { ...base, visibility: ['PARTNER'] })).rejects.toThrow(/needs its partyId/)
    await expect(ctx.putFile(client, { ...base, visibility: ['FLOOR'] })).rejects.toThrow(/needs its floorSiteId/)
    await expect(ctx.putFile(client, { ...base, key: 'page:0100:9' })).rejects.toThrow(/has no row page:0100:9/)
    expect(writes).toEqual([])
  })
})

describe('owr-b-48: the counts check (compare)', () => {
  const before = { Project: { count: 1, rows: { a: 'h-a' } }, NumberSeries: { count: 1, rows: { s: 'h-s' } }, Session: { count: 1, rows: { x: 'h-x' } }, Nid: { count: 2, all: 'h-all' } }

  it('only growth → ok, and the growth is listed', () => {
    const after = { ...before, Project: { count: 2, rows: { a: 'h-a', b: 'h-b' } } }
    expect(compareSnapshots(before, after, false)).toEqual({ growth: [['Project', 1]], problems: [], volatile: [] })
  })

  it('a row that was there changed or went → a problem; the running app\'s own tables are only reported', () => {
    const after = { ...before, Project: { count: 1, rows: { a: 'h-CHANGED' } }, NumberSeries: { count: 0, rows: {} }, Session: { count: 1, rows: { x: 'h-y' } } }
    const report = compareSnapshots(before, after, false)
    expect(report.problems).toEqual(expect.arrayContaining([expect.stringMatching(/^Project: 1 row\(s\) that were there CHANGED/), expect.stringMatching(/^NumberSeries: 1 row\(s\) that were there are GONE/)]))
    expect(report.volatile).toEqual([expect.stringMatching(/^Session: 1 row\(s\) that were there CHANGED/)])
  })

  it('the second run: any growth is a problem (the pack is idempotent)', () => {
    const after = { ...before, Project: { count: 2, rows: { a: 'h-a', b: 'h-b' } } }
    expect(compareSnapshots(before, after, true).problems).toEqual([expect.stringMatching(/^Project: \+1 row\(s\) on the second run/)])
  })

  it('a table without id: a changed row at the same count is a problem', () => {
    expect(compareSnapshots(before, { ...before, Nid: { count: 2, all: 'h-other' } }, false).problems).toEqual(['Nid: rows changed (a table without id)'])
  })
})

describe('owr-b-53: a ROUND 2 over round 1 — the pack\'s own rows may move (compare --pack-list)', () => {
  const team = seedUuid('proto', 'team:tilde')
  const order = seedUuid('proto', 'order:0108')
  const owners = seedUuid('seed', 'company:A')
  const list = deleteListOf([
    { table: 'Team', key: 'team:tilde', id: team, file: '10-people.ts' },
    { table: 'SalesOrder', key: 'order:0108', id: order, file: '30-orders.ts' },
  ])
  const before = { Team: { count: 2, rows: { [team]: 'h-team', [owners]: 'h-owner' } }, SalesOrder: { count: 1, rows: { [order]: 'h-order' } } }

  it('the delete list gives the pack\'s ids; an id that is not seedUuid(\'proto\', its key) is refused', () => {
    expect([...packIdsOf(list)].sort()).toEqual([team, order].sort())
    expect(() => packIdsOf(list.replace(team, owners))).toThrow(/the pack's id of team:tilde is/)
    expect(() => packIdsOf('# no rows')).toThrow(/names no row/)
  })

  it('a pack row that changed → "pack rows moved" (no problem); an Owner row that changed → still a problem', () => {
    const moved = { ...before, Team: { count: 2, rows: { [team]: 'h-team-2', [owners]: 'h-owner' } }, SalesOrder: { count: 1, rows: { [order]: 'h-order-2' } } }
    expect(compareSnapshots(before, moved, false, { pack: packIdsOf(list), keeper: new Set() })).toEqual({ growth: [], problems: [], volatile: [], packMoved: [['Team', 1], ['SalesOrder', 1]], keeperMoved: [] })
    const ownerToo = { ...moved, Team: { count: 2, rows: { [team]: 'h-team-2', [owners]: 'h-owner-CHANGED' } } }
    expect(compareSnapshots(before, ownerToo, false, { pack: packIdsOf(list), keeper: new Set() }).problems).toEqual([expect.stringMatching(/^Team: 1 row\(s\) that were there CHANGED/)])
  })

  it('a pack row may never GO, and the second run stays strict for the pack\'s rows too', () => {
    const gone = { ...before, SalesOrder: { count: 0, rows: {} } }
    expect(compareSnapshots(before, gone, false, { pack: packIdsOf(list), keeper: new Set() }).problems).toEqual([expect.stringMatching(/^SalesOrder: 1 row\(s\) that were there are GONE/)])
    const moved = { ...before, SalesOrder: { count: 1, rows: { [order]: 'h-order-2' } } }
    expect(compareSnapshots(before, moved, true, { pack: packIdsOf(list), keeper: new Set() })).toMatchObject({ problems: [expect.stringMatching(/^SalesOrder: 1 row\(s\) that were there CHANGED/)], packMoved: [], keeperMoved: [] })
  })

  it('without a pack list nothing changes: a pack row that moved is a problem, and the report has no packMoved', () => {
    const moved = { ...before, SalesOrder: { count: 1, rows: { [order]: 'h-order-2' } } }
    const report = compareSnapshots(before, moved, false)
    expect(report.problems).toEqual([expect.stringMatching(/^SalesOrder: 1 row\(s\) that were there CHANGED/)])
    expect(report).not.toHaveProperty('packMoved')
    expect(report).not.toHaveProperty('keeperMoved')
  })

  it('the keeper\'s row of a pack order that moved → "keeper moved"; the row of an Owner order that moved → still a problem; --second-run strict', () => {
    const packRow = '0190f5c2-0000-7000-8000-0000000000a1'
    const ownerRow = '0190f5c2-0000-7000-8000-0000000000a2'
    const was = { BrandOrderProduction: { count: 2, rows: { [packRow]: 'h-cutting', [ownerRow]: 'h-owner' } } }
    const own = { pack: packIdsOf(list), keeper: new Set([packRow]) }
    const moved = { BrandOrderProduction: { count: 2, rows: { [packRow]: 'h-sewing', [ownerRow]: 'h-owner' } } }
    expect(compareSnapshots(was, moved, false, own)).toEqual({ growth: [], problems: [], volatile: [], packMoved: [], keeperMoved: [['BrandOrderProduction', 1]] })
    const ownerMoved = { BrandOrderProduction: { count: 2, rows: { [packRow]: 'h-sewing', [ownerRow]: 'h-owner-sewing' } } }
    expect(compareSnapshots(was, ownerMoved, false, own).problems).toEqual([expect.stringMatching(/^BrandOrderProduction: 1 row\(s\) that were there CHANGED/)])
    expect(compareSnapshots(was, moved, true, own).problems).toEqual([expect.stringMatching(/^BrandOrderProduction: 1 row\(s\) that were there CHANGED/)])
  })
})
