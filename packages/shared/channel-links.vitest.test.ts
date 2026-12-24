import { describe, expect, it } from 'vitest'
import { amazonFeedback, amazonMessages, orderOnChannel, sellerCentral } from './channel-links.js'

describe('where an order lives on its channel', () => {
  it('🔴 Amazon has its own site for UK, Belgium, Turkey and the US, not "amazon.uk" or "amazon.be"', () => {
    expect(['IT', 'uk', 'GB', 'BE', 'TR', 'US', 'IE'].map(sellerCentral)).toEqual(['it', 'co.uk', 'co.uk', 'com.be', 'com.tr', 'com', 'ie'].map((site) => `https://sellercentral.amazon.${site}`))
    expect(sellerCentral('XX')).toBe('https://sellercentral-europe.amazon.com')
    expect(sellerCentral(null)).toBe('https://sellercentral-europe.amazon.com')
  })
  it('the order, its messages and its feedback', () => {
    expect(orderOnChannel({ channel: 'AMAZON', marketplace: 'BE', number: '111-1' })).toEqual({ words: 'Open on Amazon', url: 'https://sellercentral.amazon.com.be/orders-v3/order/111-1' })
    expect(amazonMessages('UK', '111-1')).toBe('https://sellercentral.amazon.co.uk/messaging/inbox?orderId=111-1')
    expect(amazonFeedback('US', '1/1')).toBe('https://sellercentral.amazon.com/feedback-manager/index.html?orderId=1%2F1')
    expect(orderOnChannel({ channel: 'SHOPIFY', marketplace: null, number: '#1' })?.url).toBe('https://admin.shopify.com/orders/%231')
    expect(orderOnChannel({ channel: 'MANUAL', marketplace: 'IT', number: 'x' })).toBeNull()
  })
})
