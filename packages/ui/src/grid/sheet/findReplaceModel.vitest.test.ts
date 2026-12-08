import { describe, expect, it } from 'vitest'
import {
  DEFAULT_FIND_REPLACE_QUERY, findReplaceChanges, includeOverLabel, lineNote, matchCountLabel, overLimitSentence, planFindReplace,
  replaceButtonLabel, replaceIn, reviewButtonLabel, reviewHeldReason, reviewLine, reviewSummary, reviewTitleWords, type FindReplaceCell,
} from './findReplaceModel'

const q = (find: string, replace: string, extra: Partial<typeof DEFAULT_FIND_REPLACE_QUERY> = {}) => ({ ...DEFAULT_FIND_REPLACE_QUERY, find, replace, ...extra })
const cell = (rowId: string, value: string, extra: Partial<FindReplaceCell> = {}): FindReplaceCell =>
  ({ rowId, colId: 'name', where: rowId.toUpperCase(), what: 'Title · IT', value, editable: true, ...extra })

describe('replaceIn', () => {
  it('replaces every match and marks the words on both sides', () => {
    const r = replaceIn('Giacca moto, giacca nera', q('Giacca', 'Giubbotto', { matchCase: false }))
    expect(r?.after).toBe('Giubbotto moto, Giubbotto nera')
    expect(r?.beforeParts).toEqual([
      { text: 'Giacca', marked: true }, { text: ' moto, ', marked: false }, { text: 'giacca', marked: true }, { text: ' nera', marked: false },
    ])
    expect(r?.afterParts.filter((p) => p.marked).map((p) => p.text)).toEqual(['Giubbotto', 'Giubbotto'])
  })
  it('Match case and Whole word are on by default (the board)', () => {
    expect(replaceIn('giacca moto', q('Giacca', 'X'))).toBeNull()
    expect(replaceIn('Giaccata moto', q('Giacca', 'X'))).toBeNull()
    expect(replaceIn('Giaccata moto', q('Giacca', 'X', { wholeWord: false }))?.after).toBe('Xta moto')
  })
  it('a whole word is bounded by non-letters in any script', () => {
    expect(replaceIn('Café-racer', q('Café', 'Bar'))?.after).toBe('Bar-racer')
    expect(replaceIn('Cafés', q('Café', 'Bar'))).toBeNull()
  })
  it('treats the text as text, not a pattern', () => {
    expect(replaceIn('Size (XL) only', q('(XL)', '(XXL)', { wholeWord: false }))?.after).toBe('Size (XXL) only')
  })
  it('an empty replace takes the words out; nothing to find finds nothing', () => {
    expect(replaceIn('Giacca moto nera', q(' nera', '', { wholeWord: false }))?.after).toBe('Giacca moto')
    expect(replaceIn('Giacca', q('', 'X'))).toBeNull()
  })
})

describe('planFindReplace', () => {
  const cells = [
    cell('a', 'Giacca moto touring Aero'),
    cell('b', 'Pantalone moto'),
    cell('c', 'Giacca moto adventure Atlas 4 stagioni, membrana impermeabile, uomo, nera opaca', { cap: { max: 80, from: 'eBay' } }),
    cell('d', 'Giacca da lavoro', { editable: false }),
  ]
  const plan = planFindReplace(cells, q('Giacca', 'Giubbotto'))
  it('lists each changing cell once; a cell that cannot be written is held, never changed', () => {
    expect(plan.lines.map((l) => l.rowId)).toEqual(['a', 'c'])
    expect(plan.held).toBe(1)
  })
  it('flags a new title over its channel limit and keeps it out unless included', () => {
    expect(plan.lines[1]).toMatchObject({ length: 82, over: { max: 80, from: 'eBay' } })
    expect(findReplaceChanges(plan.lines, false)).toEqual([{ rowId: 'a', colId: 'name', before: 'Giacca moto touring Aero', after: 'Giubbotto moto touring Aero' }])
    expect(findReplaceChanges(plan.lines, true)).toHaveLength(2)
  })
  it('says it in the board\'s words', () => {
    expect(overLimitSentence(plan.lines)).toBe('1 new title is over eBay’s 80 characters, so it is kept out unless you include it.')
    expect(includeOverLabel(plan.lines)).toBe('Include it — eBay cuts the title at 80 characters')
    expect(lineNote(plan.lines[0], false)).toBe('27 characters')
    expect(lineNote(plan.lines[1], false)).toBe('82 characters. Over eBay’s 80 characters — kept out unless you include it')
    expect(lineNote(plan.lines[1], true)).toBe('82 characters. Over eBay’s 80 characters — included; eBay cuts it at 80')
    expect(reviewLine(plan)).toBe('2 titles match · 1 held — they cannot be changed here')
  })
  it('many over one limit', () => {
    const over = planFindReplace(['x', 'y', 'z'].map((id) => cell(id, `Giacca ${'w'.repeat(76)}`, { cap: { max: 80, from: 'eBay' } })), q('Giacca', 'Giubbotto')).lines
    expect(overLimitSentence(over)).toBe('3 new titles are over eBay’s 80 characters, so they are kept out unless you include them.')
    expect(includeOverLabel(over)).toBe('Include them — eBay cuts each title at 80 characters')
  })
  it('no over-limit line, no warning', () => {
    expect(overLimitSentence(planFindReplace([cell('a', 'Giacca')], q('Giacca', 'X')).lines)).toBeNull()
  })
})

describe('words', () => {
  it('counts', () => {
    expect(matchCountLabel(41)).toBe('41 titles match')
    expect(matchCountLabel(1)).toBe('1 title matches')
    expect(matchCountLabel(0)).toBe('No title matches')
    expect(reviewButtonLabel(41)).toBe('Review 41 changes')
    expect(replaceButtonLabel(38)).toBe('Replace in 38 titles')
  })
  it('the panel button says why it waits', () => {
    expect(reviewHeldReason(q('', 'X'), 0)).toBe('Type what to find')
    expect(reviewHeldReason(q('Giacca', 'X'), 0)).toBe('Nothing to change: no title matches')
    expect(reviewHeldReason(q('Giacca', 'X'), 3)).toBeNull()
  })
  it('the review title and summary', () => {
    expect(reviewTitleWords(q('Giacca', 'Giubbotto'))).toBe('Replace “Giacca” with “Giubbotto”')
    expect(reviewTitleWords(q('nera', ''))).toBe('Take “nera” out')
    expect(reviewSummary('Title · IT', '44 ticked products', 'master')).toBe('Title · IT on 44 ticked products. Listings that follow the shared title get the new one in about 30 seconds.')
    expect(reviewSummary('Title · IT', 'this page', 'channel')).toBe('Title · IT on this page.')
  })
})
