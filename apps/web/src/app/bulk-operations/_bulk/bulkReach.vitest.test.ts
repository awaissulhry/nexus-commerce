import { describe, expect, it, vi } from 'vitest'
import { validateImpact } from '@/design-system/grid/actions/registry'
import { bulkAnswer, type BulkSaveUnitWire } from '@/design-system/grid/sheet/sheetOperation'
import type { SheetColumn, StudioRow } from '@/app/products/[id]/edit/_studio/sheet/master/types'
import { REACH_UNREAD, livePushCapWords } from '../_sheet/catalogueBulkPost'
import { CONFIRM_ABOVE, ReachRefused, confirmImpact, countChange, needsConfirm, overCapWords, reachUnits, reachWords } from './bulkReach'

const cell = (value: unknown) => ({ value, source: 'own', inheritedFrom: null, inherited: false, tier: 'own' })
const row = (id: string, parentId: string | null = null): StudioRow => ({ id, sku: id, parentId, isParent: parentId === null && id.startsWith('p'), version: 7, values: { basePrice: cell(10) } }) as unknown as StudioRow
const COLUMNS = [{ key: 'basePrice', writeField: 'basePrice' }] as unknown as SheetColumn[]

describe('reachUnits — the change as the save sends it', () => {
  it('one unit per product: its write field, the value, the stamp of the cell read, the market and language, the version', () => {
    const units = reachUnits([{ rowId: 'a', colId: 'basePrice', before: 10, after: 11 }], [row('a')], COLUMNS, 'IT', 'it')
    expect(units).toEqual([{
      key: 'reach:a', marketplaceContexts: [{ marketplace: 'IT', locale: 'it' }], expectedVersion: 7,
      changes: [{ id: 'a', field: 'basePrice', value: 11, column: 'basePrice', expected: expect.objectContaining({ value: 10 }) }],
    }])
  })
})

const answer = (sends: Record<string, number>, extra: Record<string, unknown> = {}) => bulkAnswer(200, { rehearsal: true, livePushCap: 2000, overCap: false, sends, ...extra })

describe('countChange — once per Apply, whole families of at most 25 products per request', () => {
  const rows = [row('p1'), ...Array.from({ length: 20 }, (_, i) => row(`p1-${i}`, 'p1')), row('p2'), ...Array.from({ length: 10 }, (_, i) => row(`p2-${i}`, 'p2'))]
  const units = rows.filter((r) => r.parentId).map((r): BulkSaveUnitWire => ({ key: r.id, changes: [{ id: r.id }] }))

  it('counts each part and adds the counts', async () => {
    const reach = vi.fn(async (_id: string, part: BulkSaveUnitWire[]) => answer({ queued: part.length, held: 1, refused: 0, listings: part.length, markets: 2 }))
    const r = await countChange(units, rows, reach, 'op')
    expect(reach.mock.calls.map((c) => [c[0], c[1].length])).toEqual([['op:p1', 20], ['op:p2', 10]])
    expect(r).toEqual({ sends: { queued: 30, held: 2, refused: 0, listings: 30, markets: null }, cap: 2000, overCap: false })
  })
  it('over the cap when a part says so or the parts add up over it', async () => {
    expect((await countChange(units.slice(0, 2), rows, async () => answer({ queued: 1, listings: 1 }, { overCap: true }), 'op')).overCap).toBe(true)
    expect((await countChange(units, rows, async () => answer({ queued: 1500, listings: 1500 }), 'op')).overCap).toBe(true)
  })
  it('a refused part says the API\'s words; no answer says the count could not be read', async () => {
    await expect(countChange(units, rows, async () => bulkAnswer(422, { code: 'CASCADE_PART_TOO_BIG', error: 'Too many products in one part.' }), 'op')).rejects.toThrow('Too many products in one part.')
    await expect(countChange(units, rows, async () => { throw new Error('offline') }, 'op')).rejects.toBeInstanceOf(ReachRefused)
    await expect(countChange(units, rows, async () => { throw new Error('offline') }, 'op')).rejects.toThrow(REACH_UNREAD)
  })
})

describe('the words and the confirm (board Win-confirm)', () => {
  const sends = { queued: 1180, held: 12, refused: 3, listings: 1180, markets: 9 }
  it('the reach line', () => {
    expect(reachWords(sends)).toBe('Reaches 1,180 live listings on 9 markets · 12 held · 3 refused')
    expect(reachWords({ ...sends, markets: null })).toBe('Reaches 1,180 live listings · 12 held · 3 refused')
  })
  it('asks first above 200 live listings, not at 200', () => {
    expect(needsConfirm({ ...sends, listings: CONFIRM_ABOVE })).toBe(false)
    expect(needsConfirm({ ...sends, listings: CONFIRM_ABOVE + 1 })).toBe(true)
  })
  it('says the board\'s words, and the DS accepts the question', () => {
    const impact = confirmImpact('basePrice', 240, { sends, cap: 2000, overCap: false }, '2026-12-09T00:00:00Z')
    expect(impact.title).toBe('Change the base price of 240 products?')
    expect(impact.confirmLabel).toBe('Change 240 prices')
    expect(impact.consequences).toEqual(['1,180 live listings on 9 markets follow it and get the new price in about 30 seconds.'])
    expect(impact.findings!.map((f) => f.label)).toEqual(['12 held (paused or draft) · 3 refused (min/max, other currency)', 'Up to 2,000 live listings per change. Split bigger changes.'])
    expect(impact.sideEffects).toEqual(['Stock updates are sent first.'])
    expect(impact.reversal).toEqual({ verb: 'Undo (⌘Z)', fidelity: 'exact' })
    expect(validateImpact(impact)).toEqual([])
  })
  it('over the cap: the save\'s own sentence', () => {
    expect(overCapWords({ cap: 2000 })).toBe(livePushCapWords(2000))
  })
})
