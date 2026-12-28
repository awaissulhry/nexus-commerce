/** ISR v2 ST-3 — the Overview's bulk actions: targets, payloads per row, qty ≤ free, reasons, result grouping, retry set. */
import { describe, expect, it } from 'vitest'
import {
  ADJUST_REASONS, WRITE_OFF_REASONS, allFree, countReason, countWay, keptReason, pieceWay, reasonGroups, reasonMisfit, adjustBody, adjustLines, adjustOutcome, adjustSummary, adjustWords, chosenShelves, reorderHeld, typeHeld, costOf, expandTicked, fixableIds, mergeResults, moveBody,
  moveCheck, moveLines, moveOutcome, outcomeUnknown, parseAmount, pausedRows, parseWriteOff, reasonLabel, reorderLines, reserveBody, reserveLines,
  reserveOutcome, resultCounts, resultLine, resultTitle, retryIds, signedUnits, plural, targetOf, tickedWords, transferOutcome,
  transferSource, undoBody, undoOutcome, undoable, type BulkTarget,
} from './bulkModel'
import type { OverviewRow } from './overviewModel'

const row = (over: Partial<OverviewRow>): OverviewRow => ({
  id: 'p1:main', kind: 'single', productId: 'p1', parentId: null, sku: 'MOSS-BAG-GRN-12', title: 'MOSS Tank Bag', thumbnailUrl: null,
  tags: ['FBM'], sizes: 0, locationId: 'main', locationCode: 'IT-MAIN', locationCodes: ['IT-MAIN'], onHand: 6, reserved: 3,
  available: 3, shared: null, inTransit: 0, reorderAt: 4, levelId: 'lvl-1', levelReorderAt: 4, fba: 0, value: 189, abc: 'C',
  lastMove: null, countable: true, notCountable: null, ...over,
})

const family = row({ id: 'gale:-', kind: 'parent', productId: 'gale', sku: 'GALE-JKT-BLK', locationId: null, locationCode: null, levelId: null, countable: false })
const size = (sz: string, onHand: number, reserved: number, extra: Partial<OverviewRow> = {}) => row({
  id: `gale-${sz}:main`, kind: 'child', productId: `gale-${sz}`, parentId: 'gale', sku: `GALE-JKT-BLK-${sz}`, onHand, reserved,
  available: onHand - reserved, levelId: `lvl-${sz}`, ...extra,
})
const SIZES = [size('S', 4, 1), size('M', 1, 1), size('L', 9, 3), size('XL', 2, 0), size('XXL', 0, 0)]
const BAG = row({})
const VEST = row({ id: 'vest:main', productId: 'vest', sku: 'MOSS-VEST-GRN-M', onHand: 7, reserved: 1, available: 6, tags: ['FBM', 'Shared pool'] })
const sizesOf = (id: string) => (id === 'gale' ? SIZES : undefined)

const targets = (): BulkTarget[] => expandTicked([family, BAG, VEST], sizesOf).targets
const T = (sku: string) => targets().find((t) => t.sku === sku)!

describe('what the ticks stand for (S02, §6.2 #6)', () => {
  it('a ticked family counts as its sizes, all listed; a product as itself', () => {
    const e = expandTicked([family, BAG, VEST], sizesOf)
    expect(e.targets.map((t) => t.sku)).toEqual(['GALE-JKT-BLK-S', 'GALE-JKT-BLK-M', 'GALE-JKT-BLK-L', 'GALE-JKT-BLK-XL', 'GALE-JKT-BLK-XXL', 'MOSS-BAG-GRN-12', 'MOSS-VEST-GRN-M'])
    expect(tickedWords(e)).toBe('7 rows · 5 sizes of 1 product + 2 products')
    expect(e.productIds).toEqual(['gale', 'p1', 'vest'])
  })

  it('a size ticked beside its family counts once; a family not read yet waits', () => {
    expect(expandTicked([family, SIZES[0]], sizesOf).targets).toHaveLength(5)
    const e = expandTicked([family], () => undefined)
    expect(e.unread).toEqual(['gale'])
    expect(e.targets).toHaveLength(0)
  })

  // look/TABLE-RULES.md, rule 6: the child's tick is real.
  it('a size ticked alone changes only that size; its family is not in the action', () => {
    const e = expandTicked([SIZES[2]], sizesOf)
    expect(e.targets.map((x) => x.sku)).toEqual(['GALE-JKT-BLK-L'])
    expect(tickedWords(e)).toBe('1 row · 1 product')
    expect(e.families).toBe(0)
    expect(adjustBody(adjustLines(e.targets, 'delta', -1, false), 'DAMAGE', '').changes).toHaveLength(1)
  })

  it('a family and a size of another family: each stands for itself', () => {
    const other = size('S', 5, 0, { id: 'air-S:main', productId: 'air-S', parentId: 'air', sku: 'AIR-S' })
    expect(expandTicked([family, other], sizesOf).targets.map((x) => x.sku)).toEqual([...SIZES.map((x) => x.sku), 'AIR-S'])
  })

  it('with a filter on, a family stands only for the sizes the filter shows', () => {
    const shown = SIZES.filter((x) => x.onHand <= 1)
    const only = (id: string) => (id === 'gale' ? shown : undefined)
    expect(expandTicked([family], only).targets.map((x) => x.sku)).toEqual(['GALE-JKT-BLK-M', 'GALE-JKT-BLK-XXL'])
    expect(expandTicked([family, shown[0]], only).targets).toHaveLength(2)
  })

  it('free = on hand − reserved; a row with no own shelf is never a target (FBA, Shopify, no level)', () => {
    expect(targetOf(SIZES[2])).toMatchObject({ free: 6, locationId: 'main', levelId: 'lvl-L' })
    const e = expandTicked([row({ id: 'x:-', locationId: null, locationCode: null, sku: 'NO-SHELF' })], sizesOf)
    expect(e.targets).toEqual([])
    expect(e.noShelf).toEqual(['NO-SHELF'])
  })
})

describe('Adjust (S02): the same 10 reasons, one change per row, checked writes', () => {
  it('🔴 nothing typed: nothing is sent, the button says what to type, and the window says how many sizes and pieces will change', () => {
    // The window opened with −1 filled in: one press took a piece from each ticked size.
    expect([typeHeld('', null, 'delta'), typeHeld(' ', null, 'set'), typeHeld('-1', -1, 'delta')]).toEqual(['Type how many pieces', 'Type how many pieces', null])
    expect(typeHeld('1.5', null, 'delta')).toMatch(/whole number/)
    const lines = (amount: number | null, mode: 'set' | 'delta' = 'delta') => adjustLines(targets(), mode, amount, true)
    expect(adjustBody(lines(null), 'DAMAGE', '').changes).toEqual([])
    expect(adjustWords(lines(null), null)).toBe('Nothing typed yet · 7 sizes ticked')
    expect(adjustWords(lines(-1), -1)).toBe('5 sizes change · 5 pieces go out · 2 skipped')
    expect(adjustWords(lines(2), 2)).toBe('7 sizes change · 14 pieces come in')
    expect(adjustWords(lines(5, 'set'), 5)).toBe('7 sizes change · 13 pieces come in, 7 go out')
    expect(adjustWords(lines(4, 'set').slice(0, 2), 4)).toBe('1 size changes · 3 pieces come in · 1 skipped')
  })

  it('offers the 10 reasons of one row, the Italian fiscal ones named', () => {
    expect(ADJUST_REASONS.map((r) => r.id).sort()).toEqual(['DAMAGE', 'DESTRUCTION', 'DETERIORATION', 'FOUND', 'INITIAL_LOAD', 'INTERNAL_USE', 'OTHER', 'RECOUNT', 'SCRAP', 'THEFT'])
    expect(ADJUST_REASONS.filter((r) => r.fiscal).map((r) => r.id).sort()).toEqual(['DESTRUCTION', 'DETERIORATION', 'INTERNAL_USE'])
    expect(reasonLabel(ADJUST_REASONS.find((r) => r.id === 'DAMAGE')!)).toBe('Damage · write-off')
  })

  it('🔴 no reason is chosen at the start; only the ones that fit the way of the pieces are there, all ten for a count', () => {
    // "Damage · write-off" stood there, also for a person who typed +5: found pieces were written down as damage.
    const ids = (way: ReturnType<typeof pieceWay>) => reasonGroups(way).map((g) => g.reasons.map((r) => r.id))
    expect([pieceWay('delta', 5), pieceWay('delta', -1), pieceWay('delta', 0), pieceWay('delta', null), pieceWay('set', 5), pieceWay('set', null)]).toEqual(['in', 'out', null, null, 'count', 'count'])
    expect(ids('in')[0]).toEqual(['FOUND', 'INITIAL_LOAD', 'RECOUNT', 'OTHER'])
    expect(ids('out')[0].slice(0, 2)).toEqual(['DAMAGE', 'DETERIORATION'])
    expect(ids('count')[0][0]).toBe('RECOUNT')
    for (const way of ['count', null] as const) expect([way, ids(way).flat().sort()]).toEqual([way, ADJUST_REASONS.map((r) => r.id).sort()])
    // "Theft" could be chosen for two pieces that come in (27 December 2026).
    expect([ids('in').flat(), ids('out').flat().filter((id) => ['FOUND', 'INITIAL_LOAD'].includes(id))]).toEqual([['FOUND', 'INITIAL_LOAD', 'RECOUNT', 'OTHER'], []])
  })

  it('🔴 a reason that was chosen for the other way goes when the number turns; one that a person chose for this way stays', () => {
    expect(keptReason('DAMAGE', 'out', 'in')).toBe('')
    expect(keptReason('DAMAGE', null, 'in')).toBe('')
    expect(keptReason('FOUND', 'in', 'out')).toBe('')
    expect(keptReason('RECOUNT', 'in', 'out')).toBe('RECOUNT')
    expect(keptReason('DAMAGE', 'in', 'in')).toBe('DAMAGE')
    // The number is on its way ("-"): nothing is known yet.
    expect(keptReason('DAMAGE', 'out', null)).toBe('DAMAGE')
  })

  it('🔴 "Set the count" on many rows: a reason for pieces that go out does not book rows that go up, and the other way round', () => {
    // 5 pieces on every row: one row went from 2 up to 5 and was written down as "Damage".
    const rows = (reason: string, before: number[], count = 5) => reasonMisfit(adjustLines(before.map((onHand, i) => ({ ...targets()[0]!, id: `r${i}`, onHand, reserved: 0, free: onHand })), 'set', count, true), reason)
    expect(rows('DAMAGE', [9, 2])).toBe('1 row goes up: “Damage” does not fit.')
    expect(rows('FOUND', [9, 8, 2])).toBe('2 rows go down: “Found” does not fit.')
    expect([rows('DAMAGE', [9, 5]), rows('FOUND', [2]), rows('RECOUNT', [9, 2]), rows('OTHER', [9, 2]), rows('', [9, 2])]).toEqual([null, null, null, null, null])
  })

  it('🔴 the count of ONE row: a higher number takes no write-off, a lower one finds nothing; what no longer fits is Recount', () => {
    const offered = (seen: number, typed: number | null) => reasonGroups(countWay(seen, typed)).flatMap((g) => g.reasons.map((r) => r.id))
    expect([countWay(9, 12), countWay(9, 7), countWay(9, 9), countWay(9, null)]).toEqual(['in', 'out', 'count', 'count'])
    // 9 → 12 took "Damage" and "Theft" (27 December 2026).
    expect(offered(9, 12)).toEqual(['FOUND', 'INITIAL_LOAD', 'RECOUNT', 'OTHER'])
    expect(offered(9, 7).filter((id) => ['FOUND', 'INITIAL_LOAD'].includes(id))).toEqual([])
    // Nothing typed yet: all ten, Recount first.
    expect([offered(9, 9)[0], [...offered(9, 9)].sort()]).toEqual(['RECOUNT', ADJUST_REASONS.map((r) => r.id).sort()])
    expect([countReason('DAMAGE', 'out'), countReason('DAMAGE', 'in'), countReason('FOUND', 'out'), countReason('OTHER', 'in')]).toEqual(['DAMAGE', 'RECOUNT', 'RECOUNT', 'OTHER'])
    // What is shown is always in the list that is offered, and it is what is sent.
    for (const typed of [null, 0, 1, 9, 12]) for (const r of ADJUST_REASONS) expect(offered(9, typed)).toContain(countReason(r.id, countWay(9, typed)))
    // "Found" was chosen first, then 12 is typed: the 1 on the way is lower than 9 and must not lose it.
    expect(['1', '12'].map((x) => countReason('FOUND', countWay(9, Number(x))))).toEqual(['RECOUNT', 'FOUND'])
  })

  it('no reason that is known is never written as a write-off', () => {
    expect(adjustBody(adjustLines(targets(), 'delta', 5, true), '', '').reason).toBe('MANUAL_ADJUSTMENT')
  })

  it('reads the number: Set = 0 or more; Add or remove takes a sign (a true minus too)', () => {
    expect(parseAmount('-1', 'delta')).toBe(-1)
    expect(parseAmount('−2', 'delta')).toBe(-2)
    expect(parseAmount('+3', 'delta')).toBe(3)
    expect(parseAmount('-1', 'set')).toBeNull()
    expect(parseAmount('1.5', 'delta')).toBeNull()
    expect(parseAmount('7', 'set')).toBe(7)
  })

  it('−1 per row: below 0 is never sent; under reserved is skipped when asked (the board: 5 change, 2 skipped, −5 units)', () => {
    const lines = adjustLines(targets(), 'delta', -1, true)
    expect(lines.map((l) => [l.target.sku, l.check, l.send])).toEqual([
      ['GALE-JKT-BLK-S', 'ok', true], ['GALE-JKT-BLK-M', 'underReserved', false], ['GALE-JKT-BLK-L', 'ok', true],
      ['GALE-JKT-BLK-XL', 'ok', true], ['GALE-JKT-BLK-XXL', 'belowZero', false], ['MOSS-BAG-GRN-12', 'ok', true], ['MOSS-VEST-GRN-M', 'ok', true],
    ])
    expect(adjustSummary(lines)).toEqual({ change: 5, skipped: 2, units: -5, underReserved: 1 })
    expect(signedUnits(-5)).toBe('−5 units')
    expect(signedUnits(-1)).toBe('−1 unit')
    expect([plural(1, 'unit'), plural(1, 'row'), plural(2, 'row'), plural(1200, 'unit')]).toEqual(['1 unit', '1 row', '2 rows', '1,200 units'])
    expect(adjustLines(targets(), 'delta', -1, false).find((l) => l.target.sku === 'GALE-JKT-BLK-M')!.send).toBe(true)
  })

  it('one batch per press: each row "after, if it is still now", the pick in the note', () => {
    const body = adjustBody(adjustLines(targets(), 'delta', -1, true), 'DETERIORATION', ' Water damage, shelf A-03 ')
    expect(body.reason).toBe('WRITE_OFF')
    expect(body.notes).toBe('[DETERIORATION] Water damage, shelf A-03')
    expect(body.changes).toHaveLength(5)
    expect(body.changes[0]).toEqual({ productId: 'gale-S', locationId: 'main', value: 3, expected: 4 })
    expect(adjustBody(adjustLines(targets(), 'set', 5, true), 'OTHER', '').notes).toBeNull()
    expect(adjustBody(adjustLines(targets(), 'set', 5, true), 'RECOUNT', '').reason).toBe('INVENTORY_COUNT')
  })

  it('"Set the count" sets every row to the number; a row already there is not sent', () => {
    const lines = adjustLines(targets(), 'set', 4, true)
    expect(lines.find((l) => l.target.sku === 'GALE-JKT-BLK-S')!.check).toBe('noChange')
    expect(lines.filter((l) => l.send).every((l) => l.after === 4)).toBe(true)
  })
})

describe('the result (S02c): saved, not saved in the server\'s words with a fix, skipped, unknown', () => {
  const lines = adjustLines(targets(), 'delta', -1, true)
  const answer = {
    ok: false,
    results: [
      { productId: 'gale-S', locationId: 'main', ok: true, quantity: 3 },
      { productId: 'gale-L', locationId: 'main', ok: false, code: 'STALE_ON_HAND', error: 'On hand changed from 9 to 8…', current: 8, reserved: 3 },
      { productId: 'gale-XL', locationId: 'main', ok: true, quantity: 1 },
      { productId: 'p1', locationId: 'main', ok: true, quantity: 5 },
      { productId: 'vest', locationId: 'main', ok: false, code: 'FAILED', error: 'Database busy' },
    ],
  }
  const rows = adjustOutcome(lines, 'delta', 200, answer)

  it('groups every row and words the title as the board', () => {
    const c = resultCounts(rows)
    expect(c).toEqual({ saved: 3, notSaved: 2, skipped: 2, unknown: 0, sent: 5, total: 7 })
    expect(resultTitle('Adjust', c)).toBe('Adjust: 3 of 5 saved')
    expect(resultLine(c)).toBe('3 saved · 2 not saved · 2 skipped of 7 rows')
    expect(rows.find((r) => r.sku === 'GALE-JKT-BLK-S')!.detail).toBe('4 → 3')
    expect(rows.find((r) => r.sku === 'GALE-JKT-BLK-M')!.detail).toMatch(/Under reserved/)
    expect(rows.find((r) => r.sku === 'GALE-JKT-BLK-XXL')!.detail).toBe('Would go below 0')
  })

  it('409 STALE_ON_HAND says the number now and offers "Use 8 → 7"; it is a fix, not a retry', () => {
    const stale = rows.find((r) => r.sku === 'GALE-JKT-BLK-L')!
    expect(stale.detail).toBe('On hand changed: it is 8 now, you saw 9. Not changed.')
    expect(stale.fix).toEqual({ kind: 'adjust', label: 'Use 8 → 7', value: 7, expected: 8 })
    expect(fixableIds(rows)).toEqual(['gale-L:main'])
    expect(retryIds(rows)).toEqual(['vest:main'])
  })

  it('no answer: every sent row is "not sure" and Retry may send them again (the same key)', () => {
    for (const [status, body] of [[0, null], [502, null], [500, null], [409, { error: 'The same request is still running. Wait.' }]] as const) {
      expect(outcomeUnknown(status, body)).toBe(true)
    }
    expect(outcomeUnknown(409, { error: 'On hand changed', code: 'STALE_ON_HAND' })).toBe(false)
    const lost = adjustOutcome(lines, 'delta', 0, null)
    expect(resultCounts(lost)).toMatchObject({ unknown: 5, skipped: 2 })
    expect(retryIds(lost)).toHaveLength(5)
  })

  it('a refused request keeps the server\'s words on every sent row', () => {
    const refused = adjustOutcome(lines, 'delta', 403, { error: 'You need the Adjust stock permission.', code: 'FORBIDDEN' })
    expect(refused.filter((r) => r.state === 'notSaved').every((r) => r.detail === 'You need the Adjust stock permission.')).toBe(true)
    expect(retryIds(refused)).toEqual([])
  })

  it('Undo sends the saved rows back "if still what you left", and says which were not put back', () => {
    expect(undoable(rows)).toHaveLength(3)
    const body = undoBody(rows)
    expect(body.changes).toEqual([
      { productId: 'gale-S', locationId: 'main', value: 4, expected: 3 },
      { productId: 'gale-XL', locationId: 'main', value: 2, expected: 1 },
      { productId: 'p1', locationId: 'main', value: 6, expected: 5 },
    ])
    const back = undoOutcome(rows, 200, { results: [
      { productId: 'gale-S', locationId: 'main', ok: true, quantity: 4 },
      { productId: 'gale-XL', locationId: 'main', ok: false, code: 'STALE_ON_HAND', current: 0 },
      { productId: 'p1', locationId: 'main', ok: true, quantity: 6 },
    ] })
    expect(resultTitle('Undo', resultCounts(back), 'put back')).toBe('Undo: 2 of 3 put back')
    expect(back.find((r) => r.sku === 'GALE-JKT-BLK-XL')!.detail).toBe('You left 1; it is 0 now. Not changed.')
    expect(back.every((r) => !r.fix)).toBe(true)
  })

  it('a later send replaces only its own rows', () => {
    const merged = mergeResults(rows, [{ ...rows.find((r) => r.sku === 'MOSS-VEST-GRN-M')!, state: 'saved', detail: '7 → 6' }])
    expect(resultCounts(merged).saved).toBe(4)
  })
})

describe('Pause selling can be taken back', () => {
  it('each shelf it set down goes back to its number, only while it still shows the number Pause left', () => {
    const rows = pausedRows([
      { productId: 'p1', locationId: 'main', sku: 'GALE-JKT-BLK-M', location: 'IT-MAIN', before: 9, after: 2 },
      { productId: 'p2', locationId: 'main', sku: 'GALE-JKT-BLK-L', location: 'IT-MAIN', before: 4, after: 0 },
    ])
    expect(undoable(rows)).toHaveLength(2)
    expect(undoBody(rows)).toEqual({ reason: 'INVENTORY_COUNT', notes: '[UNDO]', changes: [
      { productId: 'p1', locationId: 'main', value: 9, expected: 2 }, { productId: 'p2', locationId: 'main', value: 4, expected: 0 },
    ] })
    // An older API names no shelves: then there is nothing to press.
    expect(pausedRows(undefined)).toEqual([])
  })
})

describe('Move (S02b): a quantity per row, never above free, own warehouses only', () => {
  const three = expandTicked([SIZES[0], SIZES[2], SIZES[3], SIZES[1]], sizesOf).targets

  it('offers free units only; a row with 0 free or already there is not offered', () => {
    const lines = moveLines(three, 'ric', 'IT-RICCIONE')
    expect(lines.map((l) => [l.target.sku, l.offered, l.target.free])).toEqual([
      ['GALE-JKT-BLK-S', true, 3], ['GALE-JKT-BLK-L', true, 6], ['GALE-JKT-BLK-XL', true, 2], ['GALE-JKT-BLK-M', false, 0],
    ])
    expect(lines[3].why).toBe('Nothing free: every unit is reserved')
    expect(moveLines(three, 'main', 'IT-MAIN').every((l) => !l.offered)).toBe(true)
  })

  it('🔴 nothing is filled in: no piece moves before somebody typed, and one press fills in all that is free', () => {
    const lines = moveLines(three, 'ric', 'IT-RICCIONE')
    expect(moveCheck(lines, {}, 'ric')).toMatchObject({ rows: 0, units: 0, sendable: false })
    expect(moveBody(lines, {}, 'ric').items).toEqual([])
    const all = allFree(lines)
    expect(all).toEqual(Object.fromEntries(lines.filter((l) => l.offered).map((l) => [l.target.id, l.target.free])))
    expect(moveCheck(lines, all, 'ric').over).toEqual([])
  })

  it('more than is free is held, never sent (the board: "Only 6 free: 3 are reserved")', () => {
    const lines = moveLines(three, 'ric', 'IT-RICCIONE')
    const qty = { 'gale-S:main': 2, 'gale-L:main': 7, 'gale-XL:main': 2 }
    const check = moveCheck(lines, qty, 'ric')
    expect(check.over).toEqual(['gale-L:main'])
    expect(check.sendable).toBe(false)
    expect(moveBody(lines, qty, 'ric').items.map((i) => i.productId)).toEqual(['gale-S', 'gale-XL'])
  })

  it('one bulk-transfer per press, a quantity per row', () => {
    const lines = moveLines(three, 'ric', 'IT-RICCIONE')
    const qty = { 'gale-S:main': 2, 'gale-L:main': 4, 'gale-XL:main': 2 }
    expect(moveCheck(lines, qty, 'ric')).toMatchObject({ rows: 3, units: 8, sendable: true })
    expect(moveBody(lines, qty, 'ric')).toEqual({ toLocationId: 'ric', items: [
      { productId: 'gale-S', fromLocationId: 'main', quantity: 2 },
      { productId: 'gale-L', fromLocationId: 'main', quantity: 4 },
      { productId: 'gale-XL', fromLocationId: 'main', quantity: 2 },
    ] })
  })

  it('409 INSUFFICIENT_AVAILABLE keeps the number free now and offers "Move 5 instead"', () => {
    const lines = moveLines(three, 'ric', 'IT-RICCIONE')
    const qty = { 'gale-S:main': 2, 'gale-L:main': 6, 'gale-XL:main': 2 }
    const rows = moveOutcome(lines, qty, 'IT-RICCIONE', 200, {
      saved: [{ productId: 'gale-S', fromLocationId: 'main', quantity: 2 }, { productId: 'gale-XL', fromLocationId: 'main', quantity: 2 }],
      notSaved: [{ productId: 'gale-L', fromLocationId: 'main', quantity: 6, code: 'INSUFFICIENT_AVAILABLE', error: 'Only 5 free', free: 5 }],
      skipped: [],
    })
    expect(rows.find((r) => r.sku === 'GALE-JKT-BLK-S')!.detail).toBe('4 → 2 · IT-RICCIONE +2')
    const l = rows.find((r) => r.sku === 'GALE-JKT-BLK-L')!
    expect(l.detail).toBe('Only 5 are free now at IT-MAIN. Reserved units never move. Nothing moved for this row.')
    expect(l.fix).toEqual({ kind: 'move', label: 'Move 5 instead', quantity: 5 })
    expect(rows.find((r) => r.sku === 'GALE-JKT-BLK-M')!.state).toBe('skipped')
  })

  it('an FBA destination refused by the server: every row not moved, in its words', () => {
    const lines = moveLines(three, 'fba', 'AMAZON-IT')
    const rows = moveOutcome(lines, { 'gale-S:main': 1 }, 'AMAZON-IT', 400, { error: 'Amazon FBA is not a destination: send stock to Amazon from Outbound › FBA.', code: 'FBA_READ_ONLY' })
    expect(rows.find((r) => r.state === 'notSaved')).toMatchObject({ code: 'FBA_READ_ONLY', detail: expect.stringMatching(/Outbound › FBA/) })
  })

  it('a transfer has one source; it is one order (all rows or none)', () => {
    const mixed = expandTicked([SIZES[0], row({ id: 'p1:ric', locationId: 'ric', locationCode: 'IT-RICCIONE' })], sizesOf).targets
    const lines = moveLines(mixed, 'other', 'IT-OTHER')
    const qty = { 'gale-S:main': 1, 'p1:ric': 1 }
    expect(transferSource(lines, qty)).toEqual({ why: expect.stringMatching(/2 warehouses/) })
    const one = moveLines(three, 'ric', 'IT-RICCIONE')
    const q1 = { 'gale-S:main': 1 }
    expect(transferSource(one, q1)).toEqual({ locationId: 'main', code: 'IT-MAIN' })
    const out = transferOutcome(one, q1, 201, { ok: true, transfer: { number: 'TR-0042' } })
    expect(out.number).toBe('TR-0042')
    expect(resultCounts(out.rows)).toMatchObject({ saved: 1 })
  })
})

describe('Reserve and Set reorder point (kept from live)', () => {
  it('reserves the same units per row; a row with fewer free is skipped, never part-reserved', () => {
    const lines = reserveLines(targets(), 3)
    expect(lines.filter((l) => l.send).map((l) => l.target.sku)).toEqual(['GALE-JKT-BLK-S', 'GALE-JKT-BLK-L', 'MOSS-BAG-GRN-12', 'MOSS-VEST-GRN-M'])
    expect(lines.find((l) => l.target.sku === 'GALE-JKT-BLK-M')!.why).toBe('Nothing free: 0 available')
    expect(lines.find((l) => l.target.sku === 'GALE-JKT-BLK-XL')!.why).toBe('Only 2 free')
  })

  it('one body per row: until → ttl, an order number only when typed, a past end refused', () => {
    const t = T('GALE-JKT-BLK-L')
    expect(reserveBody(t, 2, 'PENDING_ORDER', ' 402-1 ', 10_000, 4_000)).toEqual({ productId: 'gale-L', locationId: 'main', quantity: 2, reason: 'PENDING_ORDER', orderId: '402-1', ttlMs: 6_000 })
    expect(reserveBody(t, 1, 'MANUAL_HOLD', '', null, 4_000)).toEqual({ productId: 'gale-L', locationId: 'main', quantity: 1, reason: 'MANUAL_HOLD' })
    expect(reserveBody(t, 1, 'MANUAL_HOLD', '', 3_000, 4_000)).toBeNull()
    // The note was drawn and could not be typed until 28 December 2026.
    expect(reserveBody(t, 1, 'PROMOTION', '', null, 4_000, '  For the fair ')).toEqual({ productId: 'gale-L', locationId: 'main', quantity: 1, reason: 'PROMOTION', note: 'For the fair' })
  })

  it('the shared pool refusal keeps its words', () => {
    const r = reserveOutcome(T('MOSS-VEST-GRN-M'), 1, 409, { error: 'This product sells from Riccione Moto srl’s shared stock: a hold here protects nothing.', code: 'POOLED' })
    expect(r).toMatchObject({ state: 'notSaved', code: 'POOLED', detail: expect.stringMatching(/shared stock/) })
  })

  it('reorder point: a row already at the number is not sent; empty = the product\'s number', () => {
    // An empty field took the own number away from every ticked row: that is said with a tick now.
    expect([reorderHeld('', false), reorderHeld('', true), reorderHeld('5', false), reorderHeld('x', false)]).toEqual(['Type a number, or tick “Use the product’s own number”.', null, null, 'A whole number of 0 or more.'])
    const lines = reorderLines(targets(), 4)
    expect(lines.filter((l) => !l.send)).toHaveLength(7)
    const set5 = reorderLines(targets(), 5)
    expect(set5.every((l) => l.send)).toBe(true)
    expect(reorderLines(targets(), null).every((l) => l.send)).toBe(true)
  })
})

describe('no FBA write control', () => {
  it('no body any bulk action builds names an Amazon location; targets are own shelves', () => {
    const all = targets()
    expect(all.every((t) => t.locationCode === 'IT-MAIN')).toBe(true)
    expect(JSON.stringify(adjustBody(adjustLines(all, 'delta', -1, false), 'DAMAGE', ''))).not.toMatch(/FBA|AMAZON/)
  })
})

describe('Adjust as a write-off (D3 A)', () => {
  const at = (id: string, productId: string, onHand: number, reserved = 0): BulkTarget => ({ ...T('MOSS-BAG-GRN-12'), id, productId, sku: productId.toUpperCase(), locationId: id.split(':')[1], locationCode: id.split(':')[1].toUpperCase(), onHand, reserved, free: onHand - reserved })
  const main = at('a:main', 'a', 9, 3); const ric = at('a:ric', 'a', 4); const one = at('b:main', 'b', 2)

  it('reads units to take off: a whole number of 1 or more, nothing else', () => {
    expect(parseWriteOff(' 2 ')).toBe(-2)
    for (const bad of ['', '0', '-2', '+2', '1.5', 'all']) expect(parseWriteOff(bad)).toBeNull()
  })
  it('a product in two warehouses waits for the pick; in one it needs none', () => {
    expect(chosenShelves([main, ric, one], {})).toMatchObject({ chosen: [one], unpicked: ['A'] })
    const c = chosenShelves([main, ric, one], { a: 'a:ric' })
    expect(c.chosen).toEqual([ric, one])
    expect(c.unpicked).toEqual([])
    expect(c.groups.map((g) => g.length)).toEqual([2, 1])
  })
  it('books WRITE_OFF with the person’s reason, keeps reserved units and knows the value at cost', () => {
    expect(WRITE_OFF_REASONS.every((r) => r.code === 'WRITE_OFF')).toBe(true)
    const lines = adjustLines([main], 'delta', parseWriteOff('2'), true)
    expect(adjustBody(lines, 'SCRAP', 'torn')).toEqual({ reason: 'WRITE_OFF', notes: '[SCRAP] torn', changes: [{ productId: 'a', locationId: 'main', value: 7, expected: 9 }] })
    expect(costOf(lines, () => ({ bins: '', unitCostCents: 1050 }))).toBe(2100)
    expect(costOf(lines, () => ({ bins: '', unitCostCents: null }))).toBeNull()
    expect(adjustLines([main], 'delta', parseWriteOff('7'), true)[0]).toMatchObject({ check: 'underReserved', send: false })
    expect(adjustLines([main], 'delta', parseWriteOff('10'), false)[0]).toMatchObject({ check: 'belowZero', send: false })
  })
})
