import { describe, expect, it } from 'vitest'
import type { SheetColumn } from '@/app/products/[id]/edit/_studio/sheet/channel/types'
import {
  LISTING_STATUS_COLUMN, LISTING_STATUS_READ_ONLY, SHOPIFY_FIELD_HELD, boardChannelColumns, channelColumnsToRead, channelDefaultKeys, channelOfferedKeys,
  channelSubtitleWords, listingStatusValue, pinNoteWords, publishFamilies, waitingNoteWords,
} from './catalogueChannelColumns'

const col = (key: string, extra: Partial<SheetColumn> = {}) => ({ key, label: key, editable: true, writable: true, ...extra }) as unknown as SheetColumn

describe('a channel view\'s columns (plan §4)', () => {
  it('the Default view: Title, Price, (Amazon: Sale ×3), Qty, (Amazon: FBA), Listing status, Readiness', () => {
    expect(channelDefaultKeys('EBAY', 'progress:scope')).toEqual(['name', 'price', 'stock_qty', LISTING_STATUS_COLUMN, 'progress:scope'])
    expect(channelDefaultKeys('AMAZON', 'progress:scope')).toEqual(['name', 'purchasable_offer__our_price',
      'purchasable_offer__discounted_price__value_with_tax', 'purchasable_offer__discounted_price__start_at', 'purchasable_offer__discounted_price__end_at',
      'stock_qty', 'stock_fba', LISTING_STATUS_COLUMN, 'progress:scope'])
    // Customise offers the hidden ones too; never a client column as a read column.
    expect(channelOfferedKeys('EBAY')).toEqual(['name', 'price', 'stock_qty', 'stock_mode', 'stock_buffer', 'listing_item_id'])
  })

  it('reads only what is shown: the Default columns, then a hidden column once it is on screen (and it stays read)', () => {
    expect(channelColumnsToRead('EBAY', [], [])).toEqual(['name', 'price', 'stock_qty'])
    const once = channelColumnsToRead('EBAY', [], ['name', 'stock_buffer', LISTING_STATUS_COLUMN])
    expect(once).toEqual(['name', 'price', 'stock_qty', 'stock_buffer'])
    expect(channelColumnsToRead('EBAY', once, ['name'])).toEqual(once)
  })

  it('board order and names, the channel\'s title cap, and a Shopify field held with its reason', () => {
    const read = [col('stock_qty', { label: 'Qty' }), col('name', { label: 'Title', maxLength: 200 }), col('price', { label: 'Price' }), col('conditionId')]
    expect(boardChannelColumns(read, 'EBAY').map((c) => [c.key, c.label, c.maxLength ?? null])).toEqual([['name', 'Title', 80], ['price', 'Price', null], ['stock_qty', 'Qty', null]])
    const amazon = boardChannelColumns([col('name', { maxLength: 200 }), col('purchasable_offer__our_price', { label: 'Your price' })], 'AMAZON')
    expect(amazon.map((c) => [c.label, c.maxLength ?? null])).toEqual([['Title', 75], ['Price', null]])
    expect(amazon[1].formerNames).toContain('Your price')
    const shopify = boardChannelColumns([col('name', { shopifyField: { id: 'title' } } as never)], 'SHOPIFY')[0]
    expect(shopify).toMatchObject({ editable: false, writable: false, writeBlockedReason: SHOPIFY_FIELD_HELD, maxLength: 255 })
  })

  it('Listing status: the studio\'s selling state, always locked; no listing here reads Not listed', () => {
    expect(listingStatusValue(null, 'EBAY', 'Not listed on eBay · IT.')).toEqual({ state: 'not_listed', reason: 'Not listed on eBay · IT.', lockedReason: LISTING_STATUS_READ_ONLY })
    expect(listingStatusValue({ listingStatus: 'ACTIVE', isPublished: true, externalListingId: '123' }, 'EBAY', '')).toMatchObject({ state: 'active', lockedReason: LISTING_STATUS_READ_ONLY })
    expect(listingStatusValue({ listingStatus: 'DRAFT', isPublished: false, externalListingId: null }, 'EBAY', '').state).toBe('draft')
  })

  it('the words: the subtitle (never a zero on a failed read), the title note, Amazon\'s waiting note', () => {
    expect(channelSubtitleWords({ loading: false, failed: false, scopeLabel: 'Amazon · IT', totals: { families: 340, listedHere: 298 } })).toBe('Amazon · IT · 298 listed of 340')
    expect(channelSubtitleWords({ loading: false, failed: true, scopeLabel: 'Amazon · IT', totals: null })).toBe('Amazon · IT · the counts could not be read')
    expect(channelSubtitleWords({ loading: true, failed: false, scopeLabel: 'Amazon · IT', totals: null })).toBe('Loading…')
    expect(pinNoteWords('eBay · IT')).toBe("Saved as this listing's own title. It goes to eBay · IT with Publish.")
    expect(waitingNoteWords(3, 'Amazon · IT')).toBe('Saved · waits for Publish: 3 rows on this page. Publish… sends them to Amazon · IT.')
    expect(waitingNoteWords(0, 'Amazon · IT')).toBeNull()
  })

  it('Publish… takes the ticked rows\' families, once each, in page order (a ticked variation means its family)', () => {
    const rows = [{ id: 'v1', parentId: 'f1' }, { id: 'f1', parentId: null }, { id: 'v2', parentId: 'f1' }, { id: 'solo' }, { id: 'v9', parentId: 'f2' }]
    expect(publishFamilies(rows)).toEqual({ productIds: ['f1', 'solo', 'f2'], familyCount: 3 })
    expect(publishFamilies([])).toEqual({ productIds: [], familyCount: 0 })
  })
})
