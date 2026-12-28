/** Undo of "Copy to other markets": what somebody else wrote after the copy stays. The sheet and its save are stand-ins; every name is invented. */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Line = { id: string; entityId: string; metadata: Record<string, unknown> }
const there = vi.hoisted(() => ({ values: {} as Record<string, string>, saved: [] as Array<{ field: string; value: unknown }>, log: [] as Line[], lose: [] as Array<'first' | 'last'> }))
vi.mock('../../db.js', () => { const db = { $transaction: async (work: (tx: unknown) => unknown) => work(db), channelListing: { findMany: async () => [] }, auditLog: {
  create: async ({ data }: { data: Omit<Line, 'id'> }) => { const line = { ...data, id: `line-${there.log.length + 1}` }; there.log.push(line); return line },
  findMany: async ({ where }: { where: { id: { in: string[] } } }) => there.log.filter((l) => where.id.in.includes(l.id)),
  findFirst: async ({ where }: { where: { metadata: { equals: string } } }) => there.log.find((l) => l.metadata.of === where.metadata.equals) ?? null,
} }; return { default: db } })
vi.mock('./places.js', () => ({ readSpots: async () => [{ key: 'AMAZON:DE', name: 'Amazon DE', channel: 'AMAZON', market: 'DE', accountId: 'a', languages: ['de'] }] }))
vi.mock('./units.js', () => ({ readUnits: async () => [{ kind: 'loose', id: 'p', name: 'Jacket', sizes: [], listings: [] }] }))
vi.mock('../pim/draft-listing.service.js', () => ({ ensureDraftListingsInTransaction: async () => [{ id: 'l', productId: 'p', version: 1, created: false }] }))
vi.mock('../pim/studio-sheet.service.js', () => ({ getStudioSheet: async () => ({
  columns: Object.keys(there.values).map((key) => ({ key, label: key, group: 'Product Details' })),
  rows: [{ id: 'p', parentId: null, values: Object.fromEntries(Object.entries(there.values).map(([key, value]) => [key, { value, pinned: true, writeField: `attr_${key}`, writeTarget: 'channelListing' }])) }],
}) }))
vi.mock('./save-edits.js', () => ({ saveEdits: async ({ changes }: { changes: Array<{ field: string; value: string }> }, by: { can?: (right: string) => boolean }) => { if (changes.some((c) => c.field === 'basePrice') && by.can && !by.can('products.price.edit')) return { errors: [{ error: 'You may not change prices.' }] }; for (const c of changes) { there.saved.push({ field: c.field, value: c.value }); there.values[c.field.slice(5)] = c.value } return {} } }))
// The marks around the save run in transactions of their own (`readiness-once.ts`): each of them can lose a race.
const lost = () => Object.assign(new Error('write conflict'), { code: 'P2034' })
vi.mock('./readiness-once.js', () => ({ rebuildOnce: async (_id: string, _at: unknown, work: () => Promise<unknown>) => { const which = there.lose.shift(); if (which === 'first') throw lost(); const done = await work(); if (which === 'last') throw lost(); return done } }))
vi.mock('./texts-read.js', () => ({ forgetTexts: () => undefined }))
import { copyDo, copyUndo } from './copy-markets.js'

const who = { id: 'person-1', name: 'Test person' } as never
const write = (fact: string, was: string, value: string) => ({ spot: 'AMAZON:DE', fact, productIds: ['p'], value, was })
beforeEach(() => { there.values = { material: 'Leder', closure: 'Knopf' }; there.saved.length = 0; there.log.length = 0; there.lose.length = 0 })

describe('Undo of a copy', () => {
  it('puts every value back when nobody touched them', async () => {
    const { undo, saved } = await copyDo('p', [write('material', 'Leder', 'Textil'), write('closure', 'Knopf', 'Zipper')], who)
    expect([saved, there.values]).toEqual([2, { material: 'Textil', closure: 'Zipper' }])
    expect(await copyUndo(undo, who)).toEqual({ back: 2, kept: 0 })
    expect(there.values).toEqual({ material: 'Leder', closure: 'Knopf' })
  })
  it('🔴 an Undo runs once: the second press is told so and changes nothing (28 December 2026)', async () => {
    const { undo } = await copyDo('p', [write('material', 'Leder', 'Textil')], who)
    await copyUndo(undo, who)
    there.values.material = 'Textil'
    await expect(copyUndo(undo, who)).rejects.toThrow('It is taken back already.')
    expect(there.values.material).toBe('Textil')
  })
  it('🔴 a mark that loses its race after the save costs nobody the Undo; one that loses before it is tried again (28 December 2026)', async () => {
    there.lose = ['last']
    const one = await copyDo('p', [write('material', 'Leder', 'Textil')], who)
    expect([one.saved, one.problems, one.undo.length, there.values.material]).toEqual([1, [], 1, 'Textil'])
    there.lose = ['last']
    expect([await copyUndo(one.undo, who), there.values.material]).toEqual([{ back: 1, kept: 0 }, 'Leder'])
    there.lose = ['first', 'first']
    expect(await copyDo('p', [write('material', 'Leder', 'Textil')], who)).toMatchObject({ saved: 1, problems: [] })
    there.lose = Array(9).fill('first')
    expect(await copyDo('p', [write('closure', 'Knopf', 'Zipper')], who)).toMatchObject({ saved: 0, undo: [], problems: [{ words: 'Somebody else saves this product at the same moment. Try again.' }] })
    expect(there.values.closure).toBe('Knopf')
  })
  it('🔴 a line of the log that is no copy is never put back', async () => {
    there.log.push({ id: 'other', entityId: 'p', metadata: { reason: 'something-else', undo: { places: [] } } })
    await expect(copyUndo(['other'], who)).rejects.toThrow('This cannot be taken back.')
    await expect(copyUndo([], who)).rejects.toThrow('This cannot be taken back.')
  })
  it('🔴 a value that somebody wrote after the copy stays; the others go back, and it is said', async () => {
    const { undo } = await copyDo('p', [write('material', 'Leder', 'Textil'), write('closure', 'Knopf', 'Zipper')], who)
    there.values.material = 'Rindsleder'
    expect(await copyUndo(undo, who)).toEqual({ back: 1, kept: 1 })
    expect(there.values).toEqual({ material: 'Rindsleder', closure: 'Knopf' })
  })
  it('🔴 what an Undo brings is a change like any other: a price in it asks the right to change prices (25 December 2026)', async () => {
    const undo = { root: 'p', places: [{ channel: 'AMAZON', market: 'DE', accountId: 'a', drafts: [], before: [{ id: 'p', field: 'basePrice', value: 1, address: null }] }] } as never
    await expect(copyUndo(undo, { id: 'person-1', name: 'Test person', can: () => false } as never)).rejects.toThrow('You may not change prices.')
    expect(there.saved).toEqual([])
  })
  it('🔴 every save of these tabs whose fields come from the page says what the person may do', () => {
    const silent = readdirSync(__dirname).filter((f) => f.endsWith('.ts') && !f.includes('.test.') && f !== 'save-edits.ts').flatMap((f) => readFileSync(join(__dirname, f), 'utf8').split('saveEdits({').slice(1)
      .map((call) => call.slice(0, call.indexOf('logger }'))).filter((call) => !/\bcan: actor\.can\b/.test(call)).map((call) => `${f}: ${/field: '(\w+)'/.exec(call)?.[1] ?? 'any field'}`))
    // These two write one field that they name themselves.
    expect(silent.sort()).toEqual(['papers.ts: hsCode', 'texts-runs.ts: attr_features'])
  })
})
