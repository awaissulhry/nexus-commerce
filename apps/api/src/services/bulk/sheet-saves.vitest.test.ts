/**
 * HIST-2 (Bulk Operations) — History › Edits: every save of the product sheet, one line per operation, and History's
 * run search on the server.
 *
 * Proven on a real PostgreSQL in-process (PGlite):
 *   - 🔴 the requests of ONE operation (the DS batcher's `${op}:${round}:${index}`, the bulk page's `${op}:p<n>`) are ONE
 *     line (lead ruling); a save with no operationId is its own line;
 *   - only sheet saves are listed: never an import (it has an expiry), an upload preview, a publication (it has a kind);
 *   - the line: who (by name), where (from the cells' audit rows: "Shared product", "Amazon · IT"), products, cells,
 *     saved · refused and the first reason;
 *   - pages by cursor, newest first, never cutting a line in two;
 *   - the detail groups cells by product family, before → after from the audit rows; a refused cell says why;
 *     🔴 a cost cell is withheld from a reader without the cost right;
 *   - GET /history: `q` finds a run by its name or by a SKU in its items; `createdBy` and several types filter.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ db: null as any }))
vi.mock('@nexus/database', async () => {
  const { formulaDatabase } = await import('../../test-support/formula-database.js')
  state.db = await formulaDatabase()
  return { default: state.db.client, prisma: state.db.client }
})
vi.mock('../../lib/queue.js', () => ({ outboundSyncQueue: null, bulkJobQueue: null, redis: null, searchIndexQueue: null, readCacheQueue: null, addJobSafely: vi.fn() }))

import prisma from '../../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'
import { bulkHistory, bulkHistoryActors, saveLineKey, saveWhereWords, sheetSaveActors, sheetSaveDetail, sheetSaves } from './bulk-history.service.js'

const scoped = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)
afterAll(async () => { await state.db?.close() }, 60_000)

const everything = () => true
const noCosts = (permission: string) => !/cost|financials/i.test(permission)
const at = (minutesAgo: number) => new Date(Date.now() - minutesAgo * 60_000)
let person = ''
const ids: Record<string, string> = {}

async function save(data: { operationId?: string | null; minutesAgo: number; status?: string; changes: unknown[]; errors?: unknown[]; userId?: string | null; kind?: string; expiresAt?: Date; source?: string }) {
  const row = await prisma.bulkOperation.create({ data: {
    userId: data.userId === undefined ? person : data.userId, operationId: data.operationId ?? null, productCount: 1, changeCount: data.changes.length,
    changes: data.changes as never, status: data.status ?? 'SUCCESS', ...(data.errors ? { errors: data.errors as never } : {}),
    createdAt: at(data.minutesAgo), ...(data.kind ? { kind: data.kind } : {}), ...(data.source ? { source: data.source } : {}), ...(data.expiresAt ? { expiresAt: data.expiresAt } : {}),
  } })
  return row.id
}
async function receipt(opId: string, productId: string, field: string, before: unknown, after: unknown, minutesAgo: number, where: { layer: string; channel?: string; marketplace?: string }) {
  await prisma.auditLog.create({ data: {
    entityType: 'Product', entityId: productId, action: 'update', userId: person, createdAt: at(minutesAgo),
    ...(before === undefined ? {} : { before: { field, value: before } as never }), after: { field, value: after } as never,
    metadata: { bulkOperationId: opId, layer: where.layer, channel: where.channel ?? null, marketplace: where.marketplace ?? null } as never,
  } })
}

beforeAll(() => scoped(async () => {
  person = (await prisma.userProfile.create({ data: { email: 'hist2-person@example.test', displayName: 'Hist Two', status: 'active' } })).id
  const parent = await prisma.product.create({ data: { sku: 'TEST-H2-JKT', name: 'Winter touring jacket', basePrice: 189 } })
  ids.child = (await prisma.product.create({ data: { sku: 'TEST-H2-JKT-BLK-S', name: 'Winter touring jacket — S', basePrice: 189, parentId: parent.id } })).id
  ids.parent = parent.id
  ids.gloves = (await prisma.product.create({ data: { sku: 'TEST-H2-GLV', name: 'Racing gloves', basePrice: 49.9 } })).id

  // Operation A (two parts of one bulk-page price change, 10 min ago): 2 cells saved, then 1 cell refused.
  ids.a1 = await save({ operationId: 'opA:p1', minutesAgo: 10, source: 'bulk-operations', changes: [{ id: ids.child, field: 'basePrice', value: 179, target: 'master' }, { id: ids.child, field: 'costPrice', value: 64.5, target: 'master' }] })
  ids.a2 = await save({ operationId: 'opA:p2', minutesAgo: 10, status: 'PARTIAL', changes: [], errors: [{ id: ids.gloves, field: 'basePrice', error: 'Below the minimum price.' }] })
  await receipt(ids.a1, ids.child, 'basePrice', 189, 179, 10, { layer: 'master' })
  await receipt(ids.a1, ids.child, 'costPrice', 61, 64.5, 10, { layer: 'master' })
  // Operation B (the DS batcher's rounds, 5 min ago): a channel title on Amazon IT, no "before" recorded.
  ids.b1 = await save({ operationId: 'opB:0:0', minutesAgo: 5, source: 'studio', changes: [{ id: ids.gloves, field: 'amazon_title', value: 'Guanti racing', target: 'channel' }] })
  ids.b2 = await save({ operationId: 'opB:1:0', minutesAgo: 5, changes: [{ id: ids.child, field: 'amazon_title', value: 'Giacca', target: 'channel' }] })
  await receipt(ids.b1, ids.gloves, 'amazon_title', undefined, 'Guanti racing', 5, { layer: 'channel', channel: 'AMAZON', marketplace: 'IT' })
  await receipt(ids.b2, ids.child, 'amazon_title', undefined, 'Giacca', 5, { layer: 'channel', channel: 'AMAZON', marketplace: 'IT' })
  // A save with no operationId (an older row), 20 min ago, by nobody known.
  ids.c = await save({ minutesAgo: 20, userId: null, changes: [{ id: ids.gloves, field: 'brand', value: 'XR Moto', target: 'master' }] })
  // Not sheet saves: an import job (it has an expiry), a publication (it has a kind), an upload preview.
  await save({ minutesAgo: 1, status: 'PARTIAL', changes: [], expiresAt: at(-60) })
  await save({ minutesAgo: 1, kind: 'studio-publication', changes: [] })
  await save({ minutesAgo: 1, status: 'PENDING_APPLY', changes: [] })

  // Runs for the server search.
  const job = (name: string, createdBy: string | null, actionType = 'PRICING_UPDATE') => prisma.bulkActionJob.create({ data: {
    jobName: name, actionType: actionType as never, targetProductIds: [], targetVariationIds: [], actionPayload: {}, status: 'COMPLETED', totalItems: 1, createdBy,
  } })
  const winter = await job('Winter jackets −10 €', person)
  await prisma.bulkActionItem.create({ data: { jobId: winter.id, productId: ids.child, status: 'SUCCEEDED' } })
  await job('Gloves stock after count', 'schedule:sch_1', 'INVENTORY_UPDATE')
  await job('Brand on boots', person, 'ATTRIBUTE_UPDATE')
}), 120_000)

describe('the line key', () => {
  it('🔴 every request of one operation shares the id before the first ":"', () => {
    expect(saveLineKey({ id: 'x', operationId: 'op1:0:3' })).toBe('op:op1')
    expect(saveLineKey({ id: 'y', operationId: 'op1:p2' })).toBe('op:op1')
    expect(saveLineKey({ id: 'z', operationId: 'op1' })).toBe('op:op1')
    expect(saveLineKey({ id: 'w', operationId: null })).toBe('save:w')
    expect(saveWhereWords({ layer: 'master' })).toBe('Shared product')
    expect(saveWhereWords({ layer: 'channel', channel: 'EBAY', marketplace: 'DE' })).toBe('eBay · DE')
    expect(saveWhereWords({ layer: 'channel', channel: 'SHOPIFY', marketplace: 'GLOBAL' })).toBe('Shopify')
  })
})

describe('GET /sheet-saves — one line per operation', () => {
  it('🔴 two parts of one operation are one line; only sheet saves; newest first; who, where, counts', () => scoped(async () => {
    const { lines, nextCursor } = await sheetSaves({ limit: 50 })
    expect(nextCursor).toBeNull()
    expect(lines.map((l) => l.key)).toEqual(['op:opB', 'op:opA', `save:${ids.c}`])
    const [b, a, c] = lines
    expect(a).toMatchObject({ requests: 2, products: 2, cells: 3, saved: 2, refused: 1, firstRefusal: 'Below the minimum price.', who: 'Hist Two', where: 'Shared product', fields: ['basePrice', 'costPrice'] })
    expect(b).toMatchObject({ requests: 2, products: 2, cells: 2, saved: 2, refused: 0, where: 'Amazon · IT', fields: ['amazon_title'] })
    expect(c).toMatchObject({ requests: 1, who: null, userId: null, cells: 1, source: null })
    // HIST-2b — which page made each save (null: not said, shown "—").
    expect([a.source, b.source]).toEqual(['bulk-operations', 'studio'])
  }))

  it('Who (person) and When (since) filter on the server', () => scoped(async () => {
    expect((await sheetSaves({ userIds: [person] })).lines.map((l) => l.key)).toEqual(['op:opB', 'op:opA'])
    expect((await sheetSaves({ since: at(7) })).lines.map((l) => l.key)).toEqual(['op:opB'])
    expect(await sheetSaveActors()).toEqual([{ id: person, name: 'Hist Two' }])
  }))

  it('pages by cursor without cutting a line in two', () => scoped(async () => {
    const first = await sheetSaves({ limit: 1 })
    expect(first.lines.map((l) => l.key)).toEqual(['op:opB'])
    expect(first.lines[0].requests).toBe(2)
    const second = await sheetSaves({ limit: 1, cursor: first.nextCursor! })
    expect(second.lines.map((l) => [l.key, l.requests])).toEqual([['op:opA', 2]])
    const third = await sheetSaves({ limit: 1, cursor: second.nextCursor! })
    expect(third.lines.map((l) => l.key)).toEqual([`save:${ids.c}`])
    expect(third.nextCursor).toBeNull()
  }))
})

describe('GET /sheet-saves/:key — before → after, grouped by product', () => {
  it('groups a variant under its family, reads before → after from the audit rows, and lists a refused cell with its reason', () => scoped(async () => {
    const d = (await sheetSaveDetail('op:opA', everything))!
    expect(d.line.requests).toBe(2)
    const family = d.groups.find((g) => g.productId === ids.parent)!
    expect(family).toMatchObject({ name: 'Winter touring jacket', sku: 'TEST-H2-JKT' })
    expect(family.cells).toEqual(expect.arrayContaining([
      expect.objectContaining({ sku: 'TEST-H2-JKT-BLK-S', field: 'basePrice', from: 189, to: 179, beforeKnown: true, withheld: false, where: 'Shared product' }),
      expect.objectContaining({ field: 'costPrice', from: 61, to: 64.5, withheld: false }),
    ]))
    expect(d.groups.find((g) => g.productId === ids.gloves)!.cells).toEqual([
      expect.objectContaining({ field: 'basePrice', refused: 'Below the minimum price.' }),
    ])
  }))

  it('🔴 a cost cell is withheld from a reader without the cost right (neither before nor after)', () => scoped(async () => {
    const d = (await sheetSaveDetail('op:opA', noCosts))!
    const cost = d.groups.flatMap((g) => g.cells).find((c) => c.field === 'costPrice')!
    expect(cost).toMatchObject({ from: null, to: null, withheld: true })
    expect(d.groups.flatMap((g) => g.cells).find((c) => c.field === 'basePrice' && !c.refused)).toMatchObject({ from: 189, to: 179, withheld: false })
  }))

  it('a channel cell has no recorded before (said once); a save that is not there answers null', () => scoped(async () => {
    const d = (await sheetSaveDetail('op:opB', everything))!
    expect(d.channelBeforeMissing).toBe(true)
    expect(d.groups.flatMap((g) => g.cells).every((c) => c.from === null && c.beforeKnown === false && c.where === 'Amazon · IT')).toBe(true)
    expect(await sheetSaveDetail('op:nope', everything)).toBeNull()
    expect(await sheetSaveDetail('nonsense', everything)).toBeNull()
  }))
})

describe('GET /history — the server search', () => {
  it('🔴 q finds a run by its name or by a SKU in its items; createdBy and several types filter', () => scoped(async () => {
    const names = async (f: Parameters<typeof bulkHistory>[0]) => (await bulkHistory(f)).map((j) => j.jobName).sort()
    expect(await names({ q: 'gloves' })).toEqual(['Gloves stock after count'])
    expect(await names({ q: 'TEST-H2-JKT-BLK' })).toEqual(['Winter jackets −10 €'])
    expect(await names({ createdBy: [person] })).toEqual(['Brand on boots', 'Winter jackets −10 €'])
    expect(await names({ actionTypes: ['INVENTORY_UPDATE', 'ATTRIBUTE_UPDATE'] })).toEqual(['Brand on boots', 'Gloves stock after count'])
    expect(await bulkHistoryActors()).toEqual([{ id: person, name: 'Hist Two' }, { id: 'schedule:sch_1', name: 'Schedule' }])
  }))
})
