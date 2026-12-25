/** Undo of "Copy to other markets": what somebody else wrote after the copy stays. The sheet and its save are stand-ins; every name is invented. */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const there = vi.hoisted(() => ({ values: {} as Record<string, string>, saved: [] as Array<{ field: string; value: unknown }>, draftsGone: 0 }))
vi.mock('../../db.js', () => ({ default: { auditLog: { create: async () => ({}) } } }))
vi.mock('./places.js', () => ({ readSpots: async () => [{ key: 'AMAZON:DE', name: 'Amazon DE', channel: 'AMAZON', market: 'DE', accountId: 'a', languages: ['de'] }] }))
vi.mock('./units.js', () => ({ readUnits: async () => [{ kind: 'one', id: 'p', name: 'Jacket', sizes: [], listings: [] }] }))
vi.mock('../pim/draft-listing.service.js', () => ({ ensureDraftListingsInTransaction: async () => [] }))
vi.mock('../pim/studio-sheet.service.js', () => ({ getStudioSheet: async () => ({
  columns: Object.keys(there.values).map((key) => ({ key, label: key, group: 'Product Details' })),
  rows: [{ id: 'p', parentId: null, values: Object.fromEntries(Object.entries(there.values).map(([key, value]) => [key, { value, pinned: true, writeField: `attr_${key}`, writeTarget: 'channelListing' }])) }],
}) }))
vi.mock('./save-edits.js', () => ({ saveEdits: async ({ changes }: { changes: Array<{ field: string; value: string }> }) => { for (const c of changes) { there.saved.push({ field: c.field, value: c.value }); there.values[c.field.slice(5)] = c.value } return {} } }))
vi.mock('./readiness-once.js', () => ({ rebuildOnce: async (_id: string, _at: unknown, work: () => Promise<unknown>) => work() }))
vi.mock('./draft-rows.js', () => ({ deleteTouchedDrafts: async () => there.draftsGone }))
vi.mock('./texts-read.js', () => ({ forgetTexts: () => undefined }))
import { copyDo, copyUndo } from './copy-markets.js'

const who = { id: 'person-1', name: 'Test person' } as never
const write = (fact: string, was: string, value: string) => ({ spot: 'AMAZON:DE', fact, productIds: ['p'], value, was })
beforeEach(() => { there.values = { material: 'Leder', closure: 'Knopf' }; there.saved.length = 0; there.draftsGone = 0 })

describe('Undo of a copy', () => {
  it('puts every value back when nobody touched them', async () => {
    const { undo, saved } = await copyDo('p', [write('material', 'Leder', 'Textil'), write('closure', 'Knopf', 'Zipper')], who)
    expect([saved, there.values]).toEqual([2, { material: 'Textil', closure: 'Zipper' }])
    await copyUndo(undo, who)
    expect(there.values).toEqual({ material: 'Leder', closure: 'Knopf' })
  })
  it('🔴 a value that somebody wrote after the copy stays; the others go back, and it is said', async () => {
    const { undo } = await copyDo('p', [write('material', 'Leder', 'Textil'), write('closure', 'Knopf', 'Zipper')], who)
    there.values.material = 'Rindsleder'
    await expect(copyUndo(undo, who)).rejects.toThrow('1 value was changed after the copy. It stays, the rest is as it was.')
    expect(there.values).toEqual({ material: 'Rindsleder', closure: 'Knopf' })
  })
})
