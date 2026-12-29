/** The pick list of a cell in the old file pages: Enter and Tab take only what somebody chose. */
import { describe, expect, it } from 'vitest'
import { litLine, takesLine } from './enum-lit'

const shown = ['NEW', 'LIKE_NEW', 'USED']
const press = (query: string, current: string, many = false, list = shown) => { const lit = litLine({ query, many, shown: list, current }); return takesLine({ lit, many, shown: list, current }) ? list[lit] ?? 'the typed word' : null }

describe('a list that somebody only opened', () => {
  it('Enter changes nothing: an empty cell stays empty, a chosen one keeps its value', () => {
    expect([press('', ''), press('', 'USED'), press('', 'a value the channel does not list'), press('', '', false, ['', 'yes', 'no'])]).toEqual([null, null, null, null])
    expect(litLine({ query: '', many: false, shown, current: 'USED' })).toBe(2)
  })
  it('a list for many values takes nothing in and nothing out', () => {
    expect([press('', 'NEW,USED', true), press('', '', true)]).toEqual([null, null])
  })
})
describe('a list with a choice', () => {
  it('typed words take the first match, or the word itself', () => {
    expect([press('ne', ''), press('mine', '', false, [])]).toEqual(['NEW', 'the typed word'])
    expect(press('ne', 'NEW')).toBeNull()
  })
  it('a line that the arrows lit is taken; in a list for many it goes in or out', () => {
    expect([takesLine({ lit: 1, many: false, shown, current: 'NEW' }), takesLine({ lit: 0, many: true, shown, current: 'NEW' })]).toEqual([true, true])
  })
})
