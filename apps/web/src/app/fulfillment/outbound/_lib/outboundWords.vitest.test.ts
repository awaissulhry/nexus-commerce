import { describe, expect, it } from 'vitest'
import { CHANNEL_LABEL, channelWords, fulfilmentTitle, fulfilmentWord, marketWord } from './outboundWords'
import * as queueModel from '../_queue/queueModel'

describe('outboundWords — channel and market', () => {
  it('channel + market: "Amazon IT"; no market → the channel alone; an unknown channel shows as itself', () => {
    expect(channelWords('AMAZON', 'IT')).toBe('Amazon IT')
    expect(channelWords('SHOPIFY')).toBe('Shopify')
    expect(channelWords('SHOPIFY', null)).toBe('Shopify')
    expect(channelWords('ETSY', '')).toBe('Etsy')
    expect(channelWords('OTTO', 'DE')).toBe('OTTO DE')
    expect(CHANNEL_LABEL.WOOCOMMERCE).toBe('WooCommerce')
  })

  it('eBay never shows a market (EBAY-GLOBAL, and any stored site)', () => {
    expect(channelWords('EBAY', 'EBAY-GLOBAL')).toBe('eBay')
    expect(channelWords('EBAY', 'IT')).toBe('eBay')
    expect(marketWord('EBAY', 'EBAY-GLOBAL')).toBeNull()
    expect(marketWord('EBAY', 'DE')).toBeNull()
  })

  it('marketWord: the market, trimmed; blank or a GLOBAL market → null', () => {
    expect(marketWord('AMAZON', ' IT ')).toBe('IT')
    expect(marketWord('AMAZON', null)).toBeNull()
    expect(marketWord('AMAZON', '  ')).toBeNull()
    expect(marketWord('SHOPIFY', 'SHOPIFY-GLOBAL')).toBeNull()
  })

  it('queueModel re-exports the same functions', () => {
    expect(queueModel.channelWords).toBe(channelWords)
    expect(queueModel.CHANNEL_LABEL).toBe(CHANNEL_LABEL)
  })
})

describe('outboundWords — fulfilment', () => {
  it('FBM · FBA · MCF as they are; OWN and Shopify → "Own warehouse"', () => {
    expect(fulfilmentWord('FBM')).toBe('FBM')
    expect(fulfilmentWord('FBA')).toBe('FBA')
    expect(fulfilmentWord('MCF')).toBe('MCF')
    expect(fulfilmentWord('OWN')).toBe('Own warehouse')
    expect(fulfilmentWord('Shopify')).toBe('Own warehouse')
    expect(fulfilmentWord('Own warehouse')).toBe('Own warehouse')
  })

  it('missing or unknown → null (no tag)', () => {
    expect(fulfilmentWord(null)).toBeNull()
    expect(fulfilmentWord(undefined)).toBeNull()
    expect(fulfilmentWord('')).toBeNull()
    expect(fulfilmentWord('DROPSHIP')).toBeNull()
  })

  it('every word has a title', () => {
    for (const f of ['FBM', 'FBA', 'MCF', 'Own warehouse'] as const) expect(fulfilmentTitle(f)).toMatch(/\S/)
  })
})
