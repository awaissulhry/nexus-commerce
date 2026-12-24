import { describe, expect, it } from 'vitest'
import { EMPTY_CONTEXT_FILTERS } from './productsServerContract'
import { readFilterLink, unknownWords, writeFilterLink } from './filterLink'

describe('a link that opens the page with filters', () => {
  it('reads every term, also a market with its own ":"', () => {
    expect(readFilterLink('bar-code:none|part,market:AMAZON:IT|EBAY:DE,differs:yes')).toEqual({ barCode: ['none', 'part'], markets: ['AMAZON:IT', 'EBAY:DE'], channelDiffers: ['yes'] })
  })
  it('leaves the terms of others alone, and an empty or unknown one says nothing', () => {
    expect(readFilterLink('variation-mapping:derived,colour:red,differs:,bar-code')).toEqual({})
    expect(readFilterLink(null)).toEqual({})
  })
  it('keeps a word it does not know: the server finds nothing for it and says so', () => {
    expect(readFilterLink('bar-code:gold')).toEqual({ barCode: ['gold'] })
  })
  it('the address follows a filter that came with it; one that is taken off leaves it; no other is written in', () => {
    const link = 'variation-mapping:derived,bar-code:none,market:AMAZON:IT'
    expect(writeFilterLink(link, { ...EMPTY_CONTEXT_FILTERS, barCode: ['none'], markets: ['AMAZON:IT'], stock: ['in'] })).toBe(link)
    expect(writeFilterLink(link, { ...EMPTY_CONTEXT_FILTERS, barCode: ['part', 'none'] })).toBe('variation-mapping:derived,bar-code:part|none')
    expect(writeFilterLink('bar-code:none', EMPTY_CONTEXT_FILTERS)).toBe('')
    expect(writeFilterLink('', { ...EMPTY_CONTEXT_FILTERS, barCode: ['none'] })).toBe('')
  })
  it('a word that finds nothing is not told as a filter that was left out', () => {
    expect(unknownWords(['bar-code:gold', 'market:IT', 'tag:Ghost', 'filter:actions'])).toEqual({
      nothing: [{ filter: 'bar code', word: 'gold' }, { filter: 'market', word: 'IT' }], ignored: ['tag:Ghost', 'filter:actions'],
    })
  })
})
