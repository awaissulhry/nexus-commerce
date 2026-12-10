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
  it('Amazon: FBM / OWN → FBM; FBA and MCF keep their words; other channels we ship → "Own warehouse"', () => {
    expect(fulfilmentWord('AMAZON', 'FBM')).toBe('FBM')
    expect(fulfilmentWord('AMAZON', 'OWN')).toBe('FBM')
    expect(fulfilmentWord('AMAZON', 'FBA')).toBe('FBA')
    expect(fulfilmentWord('SHOPIFY', 'MCF')).toBe('MCF')
    expect(fulfilmentWord('SHOPIFY', 'OWN')).toBe('Own warehouse')
    expect(fulfilmentWord('SHOPIFY', 'Shopify')).toBe('Own warehouse')
    expect(fulfilmentWord('ETSY', 'Own warehouse')).toBe('Own warehouse')
  })

  it('FBM is Amazon\'s word only: another channel\'s own-shipped order is "Own warehouse"', () => {
    expect(fulfilmentWord('EBAY', 'FBM')).toBe('Own warehouse')
    expect(fulfilmentWord('SHOPIFY', 'FBM')).toBe('Own warehouse')
  })

  it('missing or unknown → null (no tag)', () => {
    expect(fulfilmentWord('AMAZON', null)).toBeNull()
    expect(fulfilmentWord('AMAZON', undefined)).toBeNull()
    expect(fulfilmentWord('AMAZON', '')).toBeNull()
    expect(fulfilmentWord('AMAZON', 'DROPSHIP')).toBeNull()
  })

  it('every word has a title', () => {
    for (const f of ['FBM', 'FBA', 'MCF', 'Own warehouse'] as const) expect(fulfilmentTitle(f)).toMatch(/\S/)
  })
})
