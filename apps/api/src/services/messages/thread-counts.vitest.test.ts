/**
 * The numbers of the chats (GET /api/messages/counts, the menu, Today): the drafts are read once, not once for each chat. With 110,000
 * chats the read of the drafts per chat never ended, and the menu, which waits for it, had no numbers at all.
 *
 * Real SQL (PGlite with the production schema).
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { Prisma } from '@prisma/client'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
const sent: Prisma.Sql[] = []
vi.mock('../../db.js', async () => {
  const { Prisma } = await import('@prisma/client')
  return { default: new Proxy({}, { get: (_t, property) => (property === '$queryRaw'
    ? (strings: TemplateStringsArray, ...values: unknown[]) => { const sql = Prisma.sql(strings, ...values); sent.push(sql); return database.client.$queryRaw(sql) }
    : Reflect.get(database.client as object, property)) }) }
})
const { listThreads, threadCounts } = await import('./thread-read.js')
const inside = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    const db = database.client
    const thread = async (key: string, state: string, messages: Array<{ status: string; deletedAt?: Date }>) => {
      const { id } = await db.buyerThread.create({ data: { channel: 'EBAY', threadKey: key, buyerName: key, state, lastInAt: new Date() } as never })
      for (const m of messages) await db.buyerMessage.create({ data: { threadId: id, channel: 'EBAY', route: 'EBAY', language: 'it', body: 'x', via: 'person', direction: 'OUT', ...m } as never })
    }
    for (let i = 0; i < 40; i++) await thread(`t${i}`, 'TO_ANSWER', [{ status: 'SENT' }])
    await thread('two drafts', 'TO_ANSWER', [{ status: 'DRAFT' }, { status: 'DRAFT' }])
    await thread('draft of a done chat', 'DONE', [{ status: 'DRAFT' }])
    await thread('draft in the bin', 'WAITING', [{ status: 'DRAFT', deletedAt: new Date() }])
    // A draft that belongs to no chat must not make the others unknown (IN over a list with a NULL).
    await db.buyerMessage.create({ data: { channel: 'EBAY', route: 'EBAY', language: 'it', body: 'x', via: 'person', direction: 'OUT', status: 'DRAFT' } as never })
  })
}, 180_000)
afterAll(async () => { await database?.close() })

describe('the numbers of the chats', () => {
  it('counts each place once, a chat with two drafts once, and no draft of the bin', async () => {
    expect(await inside(() => threadCounts())).toMatchObject({ answer: 41, waiting: 1, drafts: 2, done: 1, all: 43, notices: 0, deleted: 0 })
    expect((await inside(() => listThreads({ view: 'drafts', sort: 'newest' }))).rows).toHaveLength(2)
  })

  it('reads the drafts once, for any number of chats', async () => {
    interface Node { 'Relation Name'?: string; 'Actual Loops': number; Plans?: Node[] }
    sent.length = 0
    await inside(() => threadCounts())
    const sql = sent.find((s) => s.sql.includes('"hasDraft"'))!
    const [row] = await inside(() => database.client.$queryRawUnsafe<Array<{ 'QUERY PLAN': Array<{ Plan: Node }> }>>(`EXPLAIN (ANALYZE, FORMAT JSON) ${sql.text}`, ...sql.values))
    const nodes = (n: Node): Node[] => [n, ...(n.Plans ?? []).flatMap(nodes)]
    const reads = nodes(row!['QUERY PLAN'][0]!.Plan).filter((n) => n['Relation Name'] === 'BuyerMessage')
    expect(reads.length).toBeGreaterThan(0)
    expect(Math.max(...reads.map((n) => n['Actual Loops']))).toBe(1)
  })
})
