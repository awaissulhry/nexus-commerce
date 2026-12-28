/** The word of a sale in the list (25 December 2026): a sale whose sending stopped in the middle says so, before a low price or a short stock. */
import { describe, expect, it } from 'vitest'
import { stateOf } from './sales-read.js'

const sale = { when: 'RUNNING', kind: 'SALE', createdAt: new Date('2026-12-20T10:00:00Z') } as const
const part = (state: string, column = 'SHOPIFY:GLOBAL') => ({ state, column, words: null }) as never
const short = { here: 1, needed: 9 } as never

describe('a running sale', () => {
  it('🔴 with prices that no channel has yet says that nothing is sent, also with a price under the lowest and too little stock', () => {
    expect(stateOf(sale, [part('PLANNED'), part('PLANNED')], short, true)).toEqual({ code: 'NOT_SENT', words: 'Not sent yet. Nexus tries again by itself' })
  })
  it('🔴 that is sent in part says how many wait', () => {
    expect(stateOf(sale, [part('ON'), part('PLANNED', 'AMAZON:IT')], null, true)).toEqual({ code: 'NOT_SENT', words: 'Live on 1. 1 price is not sent yet, Nexus tries again by itself' })
  })
  it('that is sent keeps its words; one that waits for its day too', () => {
    expect(stateOf(sale, [part('ON')], null, true)).toMatchObject({ code: 'UNDER_FLOOR' })
    expect(stateOf(sale, [part('ON')], null, false)).toMatchObject({ code: 'LIVE', words: 'Live on 1' })
    expect(stateOf({ ...sale, when: 'PLANNED' }, [part('PLANNED')], null, false)).toMatchObject({ code: 'PLANNED' })
  })
})
