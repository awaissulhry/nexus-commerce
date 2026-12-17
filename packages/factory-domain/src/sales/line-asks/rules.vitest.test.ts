import { describe, expect, it } from 'vitest'
import { NO_CUTOFFS } from '../change-requests/rules'
import { gridLineAfter } from '../portal-ordering/grid'
import { askAsGridLine, askConfirmLine, askLineWords, askMissing, askMoveProblem, askPieces, askRowWords, askStatusAfter, gridLineAsAsk, LINE_ASK_ROW_CODES, LINE_ASK_STATUSES, newLineVerdict, refuseAskProblems, type LineAskCells } from './rules'

const STYLE = '0190a000-0000-7000-8000-000000000001'
const OTHER_STYLE = '0190a000-0000-7000-8000-000000000002'
const RED = '0190a000-0000-7000-8000-0000000000c1'
const ask = (over: Partial<LineAskCells> = {}): LineAskCells => ({ kind: 'CATALOGUE', styleId: STYLE, colourwayId: RED, description: null, garmentType: null, colourText: null, size: '52', quantity: 3, note: 'Logo on the hump', ...over })

describe('the states of a new-line ask', () => {
  it('moves from ASKED to one end state only, and an end state never moves again', () => {
    expect(askStatusAfter('ASKED', 'CONFIRM')).toBe('CONFIRMED')
    expect(askStatusAfter('ASKED', 'REFUSE')).toBe('REFUSED')
    expect(askStatusAfter('ASKED', 'WITHDRAW')).toBe('WITHDRAWN')
    for (const status of LINE_ASK_STATUSES.filter((entry) => entry !== 'ASKED')) {
      for (const move of ['CHANGE', 'CONFIRM', 'REFUSE', 'WITHDRAW'] as const) {
        expect(askMoveProblem(status, move), `${status} ${move}`).not.toBeNull()
        expect(askStatusAfter(status, move)).toBe(status)
      }
    }
  })

  it('is asked again only after a refusal or a withdrawal, as another ask', () => {
    expect(askMoveProblem('REFUSED', 'ASK_AGAIN')).toBeNull()
    expect(askMoveProblem('WITHDRAWN', 'ASK_AGAIN')).toBeNull()
    expect(askMoveProblem('ASKED', 'ASK_AGAIN')?.en).toContain('still waits')
    expect(askMoveProblem('CONFIRMED', 'ASK_AGAIN')?.en).toContain('already on the order')
    expect(askStatusAfter('REFUSED', 'ASK_AGAIN')).toBe('REFUSED')
  })

  it('a refusal says why', () => {
    expect(refuseAskProblems('  ')).toHaveLength(1)
    expect(refuseAskProblems(null)).toHaveLength(1)
    expect(refuseAskProblems('x'.repeat(2001))).toHaveLength(1)
    expect(refuseAskProblems('No leather of this colour before March.')).toEqual([])
  })
})

describe('may the customer ask for a new line now', () => {
  const today = '2026-12-17'
  it('takes one while the order may change, whatever else waits on it', () => {
    for (const status of ['CONFIRMED', 'IN_PRODUCTION', 'READY'] as const) expect(newLineVerdict({ status, promiseDate: null }, NO_CUTOFFS, today)).toEqual({ possible: true, words: null })
  })
  it('says why not once it shipped, and past the company\'s own cut-off', () => {
    expect(newLineVerdict({ status: 'SHIPPED', promiseDate: null }, NO_CUTOFFS, today).words?.en).toContain('already shipped')
    expect(newLineVerdict({ status: 'IN_PRODUCTION', promiseDate: null }, { ...NO_CUTOFFS, changeStatus: 'IN_PRODUCTION' }, today)).toMatchObject({ possible: false })
  })
})

describe('an ask is one row of the grid: one product in one size', () => {
  it('reads back as it was stored, by the grid\'s own rule', () => {
    for (const row of [ask(), ask({ kind: 'DESCRIBED', styleId: null, colourwayId: null, description: 'Suit tag', size: null, quantity: 40 }), ask({ kind: 'MADE_TO_MEASURE', size: null, quantity: null, styleId: STYLE, colourwayId: null })]) expect(gridLineAsAsk(askAsGridLine(row))).toEqual(row)
  })
  it('a typed cell changes that cell only; its kind follows the row', () => {
    const offered = () => ['52', '54']
    const more = gridLineAfter(askAsGridLine(ask()), { pieces: 5 }, offered)
    expect(more.ok && gridLineAsAsk(more.line)).toEqual(ask({ quantity: 5 }))
    const own = gridLineAfter(askAsGridLine(ask()), { size: 'XXL long' }, offered)
    expect(own.ok && gridLineAsAsk(own.line)).toEqual(ask({ kind: 'DESCRIBED', size: 'XXL long' }))
  })
  it('a made-to-measure row is one person, one piece', () => {
    expect(askPieces({ kind: 'MADE_TO_MEASURE', quantity: null })).toBe(1)
    expect(askPieces({ kind: 'DESCRIBED', quantity: null })).toBeNull()
  })
})

describe('what the order line of an ask still needs', () => {
  it('is the ask as it is, with what the office typed over it', () => {
    expect(askConfirmLine(ask())).toEqual({ styleId: STYLE, colourwayId: RED, size: '52', pieces: 3, madeToMeasure: false })
    expect(askMissing(askConfirmLine(ask()))).toEqual([])
    expect(askConfirmLine(ask(), { pieces: 2, size: '54' })).toEqual({ styleId: STYLE, colourwayId: RED, size: '54', pieces: 2, madeToMeasure: false })
  })
  it('another product never keeps the asked product\'s colour', () => {
    expect(askConfirmLine(ask(), { styleId: OTHER_STYLE })).toMatchObject({ styleId: OTHER_STYLE, colourwayId: null })
  })
  it('names every gap of a row in the customer\'s own words', () => {
    expect(askMissing(askConfirmLine(ask({ kind: 'DESCRIBED', styleId: null, colourwayId: null, description: 'Suit tag', size: null, quantity: null })))).toEqual(['PRODUCT', 'COLOUR', 'SIZE', 'PIECES'])
  })
  it('a made-to-measure row is one person, and never waits for a size', () => {
    const line = askConfirmLine(ask({ kind: 'MADE_TO_MEASURE', size: null, quantity: null }))
    expect(line).toMatchObject({ size: null, pieces: 1, madeToMeasure: true })
    expect(askMissing(line)).toEqual([])
  })
  it('carries the customer\'s own words of a row that is none of the catalogue, at most 1000 characters', () => {
    expect(askLineWords(ask())).toBeNull()
    expect(askLineWords(ask({ kind: 'DESCRIBED', description: 'Suit tag', colourText: 'red' }))).toBe('Suit tag · red')
    expect(askLineWords(ask({ kind: 'DESCRIBED', description: null, colourText: null }))).toBeNull()
    expect(askLineWords(ask({ kind: 'DESCRIBED', description: 'x'.repeat(2000) }))).toHaveLength(1000)
  })
})

it('every reason a row is not asked has its words, English and Italian', () => {
  for (const code of LINE_ASK_ROW_CODES) {
    const words = askRowWords(code, '52')
    expect(words.it.length, code).toBeGreaterThan(5)
    expect(words.en.length, code).toBeGreaterThan(5)
  }
})
