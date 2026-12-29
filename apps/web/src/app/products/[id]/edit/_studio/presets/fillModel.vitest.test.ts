import { describe, expect, it } from 'vitest'
import { askBody, freshLines, keptWords, listPath, nothingWords, staysWords, type PresetLine, type PresetPlan } from './fillModel'

const line = (key: string, state: PresetLine['state'], more: Partial<PresetLine> = {}): PresetLine => ({ key, state, what: 'SKU of a size', sku: key.toUpperCase(), was: key, value: `${key}-DE`, note: null, ...more })
const plan = (lines: PresetLine[], more: Partial<PresetPlan> = {}): PresetPlan => ({ preset: { id: 'x', name: 'Each market' }, product: { id: 'p', name: 'Jacket', sku: 'J' }, place: { name: 'Amazon Germany', account: 'Test shop' }, listing: 'DRAFT', lines, left: [], token: 't', ...more })
const target = { productId: 'p', channel: 'AMAZON', market: 'DE', accountId: 'a', place: 'Amazon DE' }

describe('Fill from a preset', () => {
  it('🔴 only what is new is filled; what a person chose is named with its reason', () => {
    const p = plan([line('theme', 'NEW', { what: 'The kind of variants', sku: null }), line('m', 'SAME'), line('l', 'KEEPS', { note: 'It has its own SKU here. It stays' }), line('s', 'LEFT', { note: 'Another product has this SKU' })], { left: ['Prices: a preset never brings them.'] })
    expect(freshLines(p).map((l) => l.key)).toEqual(['theme'])
    expect(staysWords(p)).toEqual(['1 field has this value already', 'SKU of a size L: It has its own SKU here. It stays', 'SKU of a size S (s-DE): Another product has this SKU', 'Prices: a preset never brings them'])
  })
  it('a listing at the shop says so', () => { expect(nothingWords(plan([], { listing: 'LIVE' }))).toContain('at the shop already') })
  it('🔴 asks for one place of one account, and its list only for this market', () => {
    expect(askBody(target)).toEqual({ productId: 'p', channel: 'AMAZON', market: 'DE', accountId: 'a' })
    expect(listPath(target, ' giacca ')).toBe('/wizard-templates?channel=AMAZON&market=DE&limit=50&offset=0&search=giacca')
  })
  it('an Undo says what stays', () => { expect([keptWords(0), keptWords(1)?.said]).toEqual([null, '1 field was changed after the preset. It stays, the rest is as it was.']) })
})
