import { describe, expect, it } from 'vitest'
import type { CellInput, RowWrite } from '../../lines-grid/model'
import type { Door, ReasonOption } from '../model'
import { returnsWordsFor } from '../words'
import { NO_WISH, itemOptions, noteMissing, sizeOptions, wishOptions, writtenRows, type CellHost } from './cells'
import { BLANK_DRAFT, NEW_LIMITS, blankRow, createBodyOf, type DeliveredItem, type DraftRow, type ReturnDraft } from './model'
import { layoutKept } from './use-new-return-window'

/** s4 (N29, W5) — the rows of "New return or claim" on the lines grid: what the lists offer and what a typed or pasted row does to the draft. */

const item = (key: string, over: Partial<DeliveredItem> = {}): DeliveredItem => ({ key, invoiceLineId: key, salesOrderLineId: null, size: '50', description: 'Touring jacket', order: { id: 'o13', label: { en: 'Your order 13', it: 'Il vostro ordine 13' } }, canReturn: 3, deliveredOn: '2026-12-01', warning: null, ...over })
const J50 = item('j50')
const J52 = item('j52', { size: '52', canReturn: 1 })
const ASKED = item('j54', { size: '54', canReturn: 0 })
const RAIN = item('rain', { description: 'Rain jacket', size: 'L', order: { id: 'o14', label: { en: 'Your order 14', it: 'Il vostro ordine 14' } } })
const REASONS: ReasonOption[] = [
  { code: 'DEFECT', words: { en: 'Defect', it: 'Difetto' }, needsNote: false },
  { code: 'OTHER', words: { en: 'Other', it: 'Altro' }, needsNote: true },
]
const host = (over: Partial<CellHost> = {}): CellHost => ({ door: 'portal' as Door, t: returnsWordsFor('en', 'outside'), locale: 'en', items: [J50, J52, ASKED, RAIN], reasons: REASONS, ...over })
const words = (text: string): CellInput => ({ kind: 'words', text })
const pick = (value: string): CellInput => ({ kind: 'pick', value, label: value })
const number = (value: number | null, text?: string): CellInput => ({ kind: 'number', value, ...(text === undefined ? {} : { text }) })
const write = (key: string, cells: RowWrite['cells']): RowWrite => ({ key, cells })
const soldRow = (key: string, of: DeliveredItem, over: Partial<DraftRow> = {}): DraftRow => ({ ...blankRow(key), item: { kind: 'SOLD', item: of }, pieces: 1, ...over })
const draftOf = (...rows: DraftRow[]): ReturnDraft => ({ ...BLANK_DRAFT, rows })
const refusedAt = (draft: ReturnDraft, cells: RowWrite['cells'], over: Partial<CellHost> = {}, key = 'r1') => {
  const out = writtenRows(draft, [write(key, cells)], host(over))
  expect(out.draft).toBe(draft)
  const [result] = out.results
  return result && !result.ok ? `${result.cell}: ${result.words}` : 'saved'
}

describe('s4 N29 — what the lists offer', () => {
  it('Item: every delivered one with its order and what may come back; one that cannot be picked says why', () => {
    const rows = [soldRow('r1', J50, { pieces: 3 }), soldRow('r2', RAIN), soldRow('r3', J52)]
    const options = itemOptions(rows, 'r2', host())
    expect(options.map(({ label, sub }) => [label, sub])).toEqual([
      ['Touring jacket · 50', 'Your order 13 · Row 1 has them all: one piece comes over'],
      ['Touring jacket · 52', 'Your order 13 · In row 3 already'],
      ['Touring jacket · 54', 'Your order 13 · All of it is asked already'],
      ['Rain jacket · L', 'Your order 14 · 3 pieces can come back'],
    ])
    expect(itemOptions([soldRow('r1', J50)], null, host())[0]?.sub).toBe('Your order 13 · 2 pieces can come back · In row 1 already')
    expect(new Set(options.map((option) => option.group))).toEqual(new Set(['Delivered to you']))
    expect(itemOptions([], null, host({ items: [item('late', { warning: 'x' })] }))[0]?.note).toBe('Delivered long ago: you can still ask.')
  })

  it('Size: the sizes of the same item of the same order; a free row and an empty one have none', () => {
    expect(sizeOptions(soldRow('r1', J50), [J50, J52, ASKED, RAIN]).map((option) => option.label)).toEqual(['50', '52', '54'])
    expect(sizeOptions(soldRow('r1', RAIN), [J50, RAIN]).map((option) => option.label)).toEqual(['L'])
    expect(sizeOptions({ ...blankRow('r1'), item: { kind: 'FREE', words: 'Zip' } }, [J50])).toEqual([])
    expect(sizeOptions(null, [J50])).toEqual([])
  })

  it('You want: the five wishes, and "Let us decide"', () => {
    expect(wishOptions(host()).map((option) => option.label)).toEqual(['Replace', 'Repair', 'Credit', 'Remake', 'Only tell us', 'Let us decide'])
  })
})

describe('s4 N29 — a written row', () => {
  it('2 filled rows of 6 send 2: one delivered item, one free row in its own words', () => {
    const out = writtenRows(BLANK_DRAFT, [write('a', { item: pick('j50'), reason: pick('DEFECT'), wish: pick('REPLACE'), pieces: number(2), amount: number(520) }), write('b', { item: words('Zip pull missing'), reason: pick('OTHER'), note: words('The jacket from the fair') })], host())
    expect(out.results).toEqual([
      { key: 'a', ok: true },
      { key: 'b', ok: true },
    ])
    expect(createBodyOf('portal', out.draft, null)).toEqual({
      lines: [
        { kind: 'SOLD', invoiceLineId: 'j50', quantity: 2, reasonCode: 'DEFECT', reasonNote: null, wish: 'REPLACE' },
        { kind: 'FREE', description: 'Zip pull missing', quantity: 1, reasonCode: 'OTHER', reasonNote: 'The jacket from the fair', wish: null },
      ],
      customerRef: null,
      note: null,
    })
    expect(out.draft.rows[0]?.amount).toBe(52_000)
  })

  it('a pasted item and its size are one delivered piece, or the person’s own words; two of one name are not guessed', () => {
    const paste = (items: readonly DeliveredItem[], name: string, size: string) => writtenRows(BLANK_DRAFT, [write('a', { item: words(name), size: words(size) })], host({ items }))
    expect(paste([J50, J52], 'touring  JACKET', '52').draft.rows[0]?.item).toEqual({ kind: 'SOLD', item: J52 })
    expect(paste([J50, J52], 'Gloves', 'M').draft.rows[0]?.item).toEqual({ kind: 'FREE', words: 'Gloves, M' })
    const twice = paste([J50, item('other', { order: null })], 'Touring jacket', '50')
    expect(twice.results[0]).toEqual({ key: 'a', ok: false, cell: 'item', words: '2 delivered items have this name and size: pick one in the list.' })
    expect(twice.draft.rows).toEqual([])
  })

  it('another size of the item is another delivered piece; a size that was not delivered is refused', () => {
    const draft = draftOf(soldRow('r1', J50, { pieces: 3, reason: 'DEFECT' }))
    const row = writtenRows(draft, [write('r1', { size: pick('j52') })], host()).draft.rows[0]
    expect(row?.item).toEqual({ kind: 'SOLD', item: J52 })
    // Only 1 piece of 52 can come back.
    expect([row?.pieces, row?.reason]).toEqual([1, 'DEFECT'])
    expect(refusedAt(draft, { size: words('60') })).toBe('size: This size was not delivered: pick one in the list.')
    expect(refusedAt(BLANK_DRAFT, { size: words('60') })).toMatch(/^item: Choose the item/)
  })

  it('says why a cell is refused, in its cell, and leaves the row as it was', () => {
    const draft = draftOf(soldRow('r1', J50), soldRow('r2', J52))
    expect(refusedAt(draft, { pieces: number(4) })).toBe('pieces: At most 3 pieces of this item can come back.')
    expect(refusedAt(draft, { pieces: number(1.5) })).toBe('pieces: Type a whole number, 1 or more.')
    expect(refusedAt(draft, { pieces: number(Number.NaN, 'two') })).toBe('pieces: Type a whole number, 1 or more.')
    expect(refusedAt(draft, { item: pick('j52') })).toBe('item: Row 2 has all pieces of this item already.')
    expect(refusedAt(draft, { item: pick('j54') })).toBe('item: All pieces of this item are asked already.')
    expect(refusedAt(draft, { item: pick('gone') })).toBe('item: This item is not in the list any more: pick it again.')
    expect(refusedAt(draft, { reason: words('broken') })).toBe('reason: Pick one in the list.')
    expect(refusedAt(draft, { wish: words('money') })).toBe('wish: Pick one in the list.')
    expect(refusedAt(draft, { note: words('x'.repeat(NEW_LIMITS.note + 1)) })).toBe(`note: At most ${NEW_LIMITS.note} characters.`)
    expect(refusedAt(draft, { amount: number(Number.NaN, 'forty') })).toBe('amount: Type a number, or a sum like =40+15.')
    expect(refusedAt(draft, { amount: number(Number.NaN, '=1.200+50') })).toBe('amount: Not clear. Write 1200 or 1.20.')
    expect(refusedAt(draft, { amount: number(99_999_999) })).toMatch(/^amount: An amount is at most/)
    // One bad cell holds its row; the next row goes.
    const both = writtenRows(draft, [write('r1', { reason: pick('DEFECT'), pieces: number(9) }), write('r2', { reason: pick('DEFECT') })], host())
    expect(both.results.map((result) => result.ok)).toEqual([false, true])
    expect(both.draft.rows.map((row) => row.reason)).toEqual([null, 'DEFECT'])
  })

  it('an amount may be a sum; an emptied cell empties it; a row with nothing left in it goes', () => {
    const draft = draftOf(soldRow('r1', J50, { amount: 100, note: 'x', wish: 'REPAIR' }))
    expect(writtenRows(draft, [write('r1', { amount: number(Number.NaN, '=40+15') })], host()).draft.rows[0]?.amount).toBe(5_500)
    const cleared = writtenRows(draft, [write('r1', { amount: number(null), note: { kind: 'clear' }, wish: pick(NO_WISH) })], host()).draft.rows[0]
    expect([cleared?.amount, cleared?.note, cleared?.wish]).toEqual([null, '', null])
    expect(writtenRows(draftOf(soldRow('r1', J50)), [write('r1', { item: { kind: 'clear' }, pieces: number(null) })], host()).draft.rows).toEqual([])
  })

  it('a full draft takes no more rows and says so; its own rows still change', () => {
    const full = draftOf(...Array.from({ length: NEW_LIMITS.rows }, (_, index) => ({ ...blankRow(`f${index}`), item: { kind: 'FREE' as const, words: 'Zip' } })))
    expect(refusedAt(full, { item: words('One more') }, {}, 'new')).toBe(`item: One return holds at most ${NEW_LIMITS.rows} rows: send these first.`)
    expect(writtenRows(full, [write('f0', { pieces: number(2) })], host()).results).toEqual([{ key: 'f0', ok: true }])
  })

  it('a reason that needs a note asks for it until there is one', () => {
    expect(noteMissing(soldRow('r1', J50, { reason: 'OTHER' }), REASONS)).toBe(true)
    expect(noteMissing(soldRow('r1', J50, { reason: 'OTHER', note: 'Zip' }), REASONS)).toBe(false)
    expect(noteMissing(soldRow('r1', J50, { reason: 'DEFECT' }), REASONS)).toBe(false)
  })

  it('speaks both languages at both doors, with no key left', () => {
    const draft = draftOf(soldRow('r1', J50), soldRow('r2', J52))
    const bad: RowWrite['cells'][] = [{ pieces: number(4) }, { item: pick('j52') }, { item: pick('j54') }, { item: pick('gone') }, { size: words('60') }, { reason: words('x') }, { amount: number(Number.NaN, 'x') }, { amount: number(99_999_999) }]
    for (const locale of ['en', 'it'] as const)
      for (const door of ['portal', 'office'] as const) {
        const at = host({ door, locale, t: returnsWordsFor(locale, door === 'portal' ? 'outside' : 'office') })
        for (const cells of bad) expect(refusedAt(draft, cells, at)).not.toMatch(/(new|refused)\.\w/)
        expect(JSON.stringify([itemOptions(draft.rows, null, at), wishOptions(at)])).not.toMatch(/"(new|wish)\.\w/)
      }
  })
})

describe('s4 N29 — the columns a person set', () => {
  it('reads back what was kept; a broken value is the columns as they start', () => {
    const start = { hidden: null, order: [], labels: {} }
    const kept = { hidden: ['note'], order: ['item', 'pieces'], labels: { note: 'What is wrong' } }
    expect(layoutKept(JSON.stringify(kept))).toEqual(kept)
    for (const broken of [null, '', '{', '[]', '{"order":"x"}', '{"hidden":[1],"order":[],"labels":{}}', '{"hidden":null,"order":[],"labels":null}']) expect(layoutKept(broken)).toEqual(start)
  })
})
