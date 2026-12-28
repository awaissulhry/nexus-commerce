import { describe, expect, it } from 'vitest'
import type { PublicationDestinationOption } from './model'
import { exactChoice } from './exactChoice'
import { manyRequest, newRowWords } from './many'
import { otherListed } from './pickers'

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
  it('🔴 the page of one market starts with that market; the others where it is listed are one press away', () => {
    const named = [option('ebay-it', 'EBAY', 'IT'), option('ebay-de', 'EBAY', 'DE'), option('ebay-fr', 'EBAY', 'FR'), option('amazon-de', 'AMAZON', 'DE')].map((o) => ({ ...o, marketName: o.scope.marketplace, accountLabel: 'Shop' })), on = exactChoice(named, ['ebay-it'])!
    expect(otherListed(named, on, new Set(['ebay-it', 'ebay-de', 'amazon-de']))).toEqual({ keys: ['ebay-it', 'ebay-de'], text: '+ 1 other market: DE' })
    // Nothing else is listed, or nobody knows yet: no button.
    expect([otherListed(named, on, new Set(['ebay-it'])), otherListed(named, on, null)]).toEqual([null, null])
  })
  it('🔴 "Publish" for a product that is not there yet makes it, for sale at once, and says so', () => {
    expect(manyRequest(['p1'], [{ channel: 'EBAY', marketplace: 'DE', accountId: 'one' } as never], false, 'content', 'active').options).toEqual({ replaceDiffers: true, startAs: 'active' })
    expect([newRowWords([{ sku: 'A', startsAs: 'active' }]), newRowWords([{ sku: 'A', startsAs: 'inactive' }, { sku: 'B', startsAs: 'inactive' }]), newRowWords([])]).toEqual(['New, starts for sale at once', 'New, starts switched off (2 listings)', null])
  })
})
