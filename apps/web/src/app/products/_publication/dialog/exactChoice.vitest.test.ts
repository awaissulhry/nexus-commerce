import { describe, expect, it } from 'vitest'
import type { PublicationDestinationOption } from './model'
import { exactChoice } from './exactChoice'

const option = (key: string, channel: string, marketplace: string, accountId = 'one') => ({ key, scope: { channel, marketplace, accountId } }) as unknown as PublicationDestinationOption
const options = [option('ebay-it', 'EBAY', 'IT'), option('ebay-de', 'EBAY', 'DE'), option('ebay-de-2', 'EBAY', 'DE', 'two'), option('amazon-de', 'AMAZON', 'DE')]

describe('the places a person pressed', () => {
  it('🔴 only these: the market where it is on sale already is not sent again', () => {
    expect(exactChoice(options, ['ebay-de'])).toEqual({ channel: 'EBAY', accountId: 'one', keys: ['ebay-de'] })
    expect(exactChoice(options, ['ebay-de', 'ebay-it'])?.keys).toEqual(['ebay-de', 'ebay-it'])
  })
  it('one account at a time, and nothing before the places are known', () => {
    expect(exactChoice(options, ['ebay-de', 'ebay-de-2', 'amazon-de'])?.keys).toEqual(['ebay-de'])
    expect([exactChoice([], ['ebay-de']), exactChoice(options, ['gone'])]).toEqual([null, null])
  })
})
