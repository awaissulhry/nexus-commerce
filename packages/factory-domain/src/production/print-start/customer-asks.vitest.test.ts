import { describe, expect, it } from 'vitest'
import { tickPasses } from '../../core/overrides'
import { ORDER_REQUEST_KINDS } from '../../sales/change-requests/rules'
import { CHECK_CLASS, printProblems } from './checks'
import { askStopsPrint, askWords, type OpenAsk } from './customer-asks'

const ask = (over: Partial<OpenAsk>): OpenAsk => ({ kind: 'CHANGE', sizes: 0, lines: 0, countered: false, ...over })

describe('a wish of the customer that nobody settled, when the work would start', () => {
  it('stops the print when it changes what is made, or whether it is made', () => {
    expect(ORDER_REQUEST_KINDS.filter((kind) => askStopsPrint(ask({ kind, lines: 1 })))).toEqual(['CHANGE', 'CANCEL', 'DESIGN', 'HOLD', 'SAMPLE_ROUND'])
    // The delivery alone: what is made stays the same.
    expect(askStopsPrint(ask({ kind: 'CHANGE' }))).toBe(false)
    // A cancel without lines is the whole order.
    expect(askStopsPrint(ask({ kind: 'CANCEL' }))).toBe(true)
  })

  it('says what is asked and what to do, in both languages', () => {
    expect(askWords(ask({ sizes: 2, lines: 1 }))).toEqual({ en: 'The customer asks to change 2 sizes. Answer it first.', it: 'Il cliente chiede di cambiare 2 taglie. Prima rispondi.' })
    expect(askWords(ask({ sizes: 1, lines: 1 })).en).toBe('The customer asks to change 1 size. Answer it first.')
    expect(askWords(ask({ kind: 'CANCEL' })).en).toBe('The customer asks to cancel the order. Answer it first.')
    expect(askWords(ask({ kind: 'CANCEL', lines: 1, countered: true })).en).toBe('The customer asks to cancel 1 line. We made another offer, and it is not settled yet.')
    const said = ORDER_REQUEST_KINDS.filter((kind) => askStopsPrint(ask({ kind, lines: 3 }))).map((kind) => askWords(ask({ kind, lines: 3 })))
    expect(new Set(said.map((words) => words.en)).size).toBe(said.length)
    for (const words of said) expect(words.it).not.toBe(words.en)
  })

  it('goes on only with words, never with a tick', () => {
    const answer = printProblems([], [{ code: 'CUSTOMER_ASKS', workOrderNumber: null, words: 'Made-up', override: 'CUSTOMER_ASKS' }])
    expect(CHECK_CLASS.CUSTOMER_ASKS).toBe('WARN')
    expect(answer).toMatchObject({ refused: false, overrideCodes: ['CUSTOMER_ASKS'] })
    expect(tickPasses('CUSTOMER_ASKS')).toBe(false)
  })
})
