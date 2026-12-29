/**
 * Products › Families on a real PostgreSQL: several persons press "Do it" at the same moment.
 *
 * 🔴 WHAT THIS GUARDS. PostgreSQL takes back a move when another write touched what it read, and that is mostly a product of
 * another family: people read "This family changed during the operation" although nobody had touched theirs (2026-12-25). Now the
 * move runs again by itself. What two persons really do to the SAME size is still done once, and the second one is told so.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { concurrentDatabase, concurrentDatabaseUrl } from '../../test-support/concurrent-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof concurrentDatabase>>
vi.mock('../../db.js', () => ({ default: new Proxy({}, { get: (_t, p) => (database.client as any)[p] }) }))
vi.mock('../../lib/queue.js', () => ({ addJobSafely: vi.fn(), outboundSyncQueue: null, readCacheQueue: null, searchIndexQueue: null, redis: null }))
const { doFamilyMoves } = await import('./family-moves.service.js')

const inside = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const db = () => database.client as any
const actor = { id: null, name: null }
const press = (productId: string, to: string, size: string) => inside(() => doFamilyMoves({ moves: [{ productId, kind: 'IN', to, seenParentId: null, size }], actor }))
const parentOf = async (id: string) => (await inside(() => db().product.findUniqueOrThrow({ where: { id } }))).parentId

describe.skipIf(!concurrentDatabaseUrl())('several persons press "Do it" at the same moment', () => {
  beforeAll(async () => {
    database = await concurrentDatabase({ maxConnections: 10 })
    await inside(async () => {
      for (let n = 0; n < 5; n++) {
        await db().product.create({ data: { id: `fam-${n}`, sku: `FAM-${n}`, name: `Family ${n}`, basePrice: 10, isParent: true, variationAxes: ['Taglia'] } })
        await db().product.create({ data: { id: `loose-${n}`, sku: `LOOSE-${n}`, name: `Loose ${n} S`, basePrice: 10 } })
      }
      await db().product.create({ data: { id: 'wanted', sku: 'WANTED', name: 'Wanted S', basePrice: 10 } })
    })
  }, 180_000)
  afterAll(async () => { await database?.close() }, 60_000)

  it('each one his own family: all of them are done, nobody has to press again', async () => {
    const answers = await Promise.allSettled(Array.from({ length: 5 }, (_, n) => press(`loose-${n}`, `fam-${n}`, 'S')))
    expect(answers.map((a) => (a.status === 'fulfilled' ? a.value.done : String(a.reason)))).toEqual([1, 1, 1, 1, 1])
    expect(await Promise.all(Array.from({ length: 5 }, (_, n) => parentOf(`loose-${n}`)))).toEqual(['fam-0', 'fam-1', 'fam-2', 'fam-3', 'fam-4'])
  })
  it('two persons, one size, two families: one gets it, the other one reads that it was moved', async () => {
    const answers = await Promise.allSettled([press('wanted', 'fam-0', 'M'), press('wanted', 'fam-1', 'M')])
    const won = answers.findIndex((a) => a.status === 'fulfilled'), lost = answers.find((a) => a.status === 'rejected') as PromiseRejectedResult
    expect(answers.filter((a) => a.status === 'fulfilled')).toHaveLength(1)
    expect(String(lost.reason.message)).toContain('was moved by somebody else meanwhile')
    expect(await parentOf('wanted')).toBe(`fam-${won}`)
    expect(await inside(() => db().catalogOrganizeChange.count({ where: { productId: 'wanted' } }))).toBe(1)
  })
})
