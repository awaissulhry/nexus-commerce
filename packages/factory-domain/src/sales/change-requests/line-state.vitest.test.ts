import { describe, expect, it } from 'vitest'
import { LINE_STATE_WORDS, LINE_STATES, lineStateOf, type LineAskOn } from './line-state'

const line = { id: 'l1', quantity: 4, closedShortQuantity: null }
const ask = (over: Partial<LineAskOn>): LineAskOn => ({ id: 'a1', kind: 'CHANGE', status: 'OPEN', lineIds: ['l1'], ...over })

describe('s2-lines-tabs: what the Status column says of a confirmed line', () => {
  it('confirmed with no ask; an ask on another line, a design ask or a production ask says nothing of it', () => {
    expect(lineStateOf(line, [])).toEqual({ state: 'CONFIRMED', askId: null })
    expect(lineStateOf(line, [ask({ lineIds: ['l2'] }), ask({ kind: 'DESIGN' }), ask({ kind: 'RUSH' }), ask({ lineIds: [] })]).state).toBe('CONFIRMED')
  })
  it('a waiting change or cancel: asked, or the customer\'s turn after a counter-offer; a cancel with no line is of every line', () => {
    expect(lineStateOf(line, [ask({})])).toEqual({ state: 'CHANGE_ASKED', askId: 'a1' })
    expect(lineStateOf(line, [ask({ status: 'COUNTERED' })])).toEqual({ state: 'COUNTER_OFFER', askId: 'a1' })
    expect(lineStateOf(line, [ask({ kind: 'CANCEL', lineIds: [] })]).state).toBe('CHANGE_ASKED')
  })
  it('refused until a newer ask on the line: one that waits, one accepted; a withdrawn one changes nothing', () => {
    const refused = ask({ id: 'old', status: 'REFUSED' })
    expect(lineStateOf(line, [refused])).toEqual({ state: 'REFUSED', askId: 'old' })
    expect(lineStateOf(line, [ask({ status: 'WITHDRAWN' }), refused])).toEqual({ state: 'REFUSED', askId: 'old' })
    expect(lineStateOf(line, [ask({}), refused]).state).toBe('CHANGE_ASKED')
    expect(lineStateOf(line, [ask({ status: 'ACCEPTED' }), refused]).state).toBe('CONFIRMED')
  })
  it('taken out when none of its pieces will be made, before any ask; closed short with pieces shipped stays confirmed', () => {
    expect(lineStateOf({ ...line, closedShortQuantity: 4 }, [ask({})])).toEqual({ state: 'TAKEN_OUT', askId: null })
    expect(lineStateOf({ ...line, closedShortQuantity: 1 }, []).state).toBe('CONFIRMED')
  })
  it('every state has its words in both languages for both doors', () => {
    for (const door of ['customer', 'office'] as const) for (const state of LINE_STATES) expect(Object.values(LINE_STATE_WORDS[door][state]).every((words) => words.length > 0)).toBe(true)
  })
})
