import { describe, expect, it } from 'vitest'
import { alsoSells, blockHeld, blockWord, examplesSaid, fitsWord, placeWhy, stopsFirst, stopsOf, termsOf, wordState } from './words'
import type { WordPlace, WordRow, WordTerm } from './wordsTypes'

const d = (over = {}) => ({ impressions: 100, clicks: 30, orders: 0, spendCents: 2000, ...over })
const word = (over: Partial<WordRow> = {}): WordRow => ({ id: 'word:IT|cheap', word: 'cheap', words: 1, market: 'IT', currency: 'EUR', terms: 5, sold: 0, examples: ['cheap tent', 'cheap tent for two'], d: d(), places: { adGroups: 3, campaigns: 2, open: 2, blocked: 0 }, products: 1, product: { id: 'p', name: 'Tent' }, state: 'WASTING', stateWhy: '', wastesFor: null, verb: { action: 'NEGATE_PHRASE', where: 'adGroup', held: null, places: 2 }, test: { met: true, by: null, sentence: '', windowDays: 60, clicksNeeded: 20, xCpaBar: null }, coveredBy: null, stockOutDays: 0, ...over })
const place = (over: Partial<WordPlace> = {}): WordPlace => ({ level: 'AD_GROUP', portfolio: null, campaign: { id: 'c1', name: 'C' }, adGroup: { id: 'g1', name: 'G' }, product: null, productCount: 1, campaignId: 'c1', adGroupId: 'g1', terms: 2, d: d(), state: 'OPEN', held: null, blockedBy: null, ...over })

describe('a word', () => {
  it('that wastes for one product and sells for another says so, and stands in both lists', () => {
    const both = word({ d: d({ orders: 3 }) })
    expect(alsoSells(both)).toBe(true)
    expect(wordState(both).word).toBe('It also sells')
    expect([fitsWord({ v: both }, 'wasting'), fitsWord({ v: both }, 'sold'), fitsWord({ v: word() }, 'sold')]).toEqual([true, true, false])
  })
  it('that cannot be blocked, or costs too little, has its own word', () => {
    expect(wordState(word({ state: 'HELD', verb: { action: 'NEGATE_PHRASE', where: 'adGroup', places: 0, held: { label: 'Our keyword', reason: 'Our keyword "cheap red tent" holds "cheap": a negative phrase here would block it.' } } }))).toMatchObject({ word: 'Cannot be blocked', why: expect.stringContaining('“cheap red tent”') })
    expect(wordState(word({ state: 'NOT_WASTING' })).word).toBe('Not enough yet')
    expect(wordState(word({ state: 'NOT_WASTING', d: d({ orders: 1 }) })).word).toBe('Sells')
  })
  it('its button is shut with the reason', () => {
    expect(blockHeld({ v: word(), block: null }, null)).toBeNull()
    expect(blockHeld({ v: word({ state: 'PROTECTED' }), block: null }, null)).toContain('protected word')
    expect(blockHeld({ v: word({ verb: { action: 'NEGATE_PHRASE', where: 'adGroup', held: null, places: 0 } }), block: null }, null)).toContain('no ad group')
    expect(blockHeld({ v: word(), block: 'x' }, null)).toContain('only read')
  })
  it('a block carries the filter the word was read with, so it lands only there', () => {
    expect(blockWord(word(), 'campaign', { productIds: 'p1' } as never)).toEqual({ rowId: 'word:IT|cheap', action: 'NEGATE_PHRASE', where: 'campaign', scope: { productIds: 'p1' } })
    expect(blockWord(word(), 'adGroup', {})).not.toHaveProperty('scope')
  })
  it('two searches by name, or how many there are', () => {
    expect(examplesSaid(word())).toBe('cheap tent · cheap tent for two · 3 more')
    expect(examplesSaid(word({ examples: ['a very long search that a buyer typed', 'another long one'] }))).toBe('a very long search that a buyer typed · 4 more')
    expect(examplesSaid(word({ examples: undefined }))).toBe('5 searches')
  })
  it('a search of several ad groups is one line; a block stops only where it wastes', () => {
    const term = (over: Partial<WordTerm>): WordTerm => ({ rowId: 'r', text: 'cheap tent', portfolio: null, campaign: { id: 'c', name: 'C' }, adGroup: { id: 'g1', name: 'G' }, product: null, productCount: 1, d: d(), sold: false, state: 'RUNNING', ...over })
    expect(termsOf([term({}), term({ rowId: 's', adGroup: { id: 'g2', name: 'G2' } }), term({ rowId: 't', text: 'cheap bag', d: d({ spendCents: 9000 }) })])).toEqual([expect.objectContaining({ text: 'cheap bag', places: 1 }), expect.objectContaining({ text: 'cheap tent', places: 2, spend: 4000, clicks: 60 })])
    expect(stopsOf([place(), place({ state: 'NOT_WASTING', campaignId: 'c2' })])).toEqual({ places: 1, campaigns: 1, terms: 2, spend: 2000, orders: 0 })
    expect(placeWhy(place({ state: 'NOT_WASTING', d: d({ orders: 1 }) }))).toBe('It sold once here')
    expect(stopsFirst([{ state: 'HELD', id: 1 }, { state: 'OPEN', id: 2 }, { state: 'NOT_WASTING', id: 3 }, { state: 'OPEN', id: 4 }] as never[]).map((p) => (p as { id: number }).id)).toEqual([2, 4, 1, 3])
  })
})
