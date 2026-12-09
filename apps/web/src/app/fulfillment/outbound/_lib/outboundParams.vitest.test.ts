/**
 * Outbound addresses (plan U2): the Ship queue's state round-trips through its address, and the old root-page query
 * addresses redirect to where their screens live now.
 */
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_SHIP_QUEUE_PARAMS, clearFilters, hasFilters, legacyRootRedirect, parseShipQueueParams, parseTab, parseUrgency,
  serializeShipQueueParams, type ShipQueueParams,
} from './outboundParams'

describe('ship queue address — parse and serialize', () => {
  it('a plain visit is the defaults, and the defaults write no query', () => {
    expect(parseShipQueueParams('')).toEqual(DEFAULT_SHIP_QUEUE_PARAMS)
    expect(serializeShipQueueParams(DEFAULT_SHIP_QUEUE_PARAMS)).toBe('')
  })

  it('round-trips every field', () => {
    const state: ShipQueueParams = {
      tab: 'waiting', urgency: ['overdue', 'today'], channel: ['AMAZON', 'EBAY'], q: 'ord-1', sort: 'value-desc', page: 3, pageSize: 100, drawer: 'o1',
    }
    const query = serializeShipQueueParams(state)
    expect(query).toBe('?tab=waiting&urgency=overdue%2Ctoday&channel=AMAZON%2CEBAY&q=ord-1&sort=value-desc&page=3&pageSize=100&drawer=o1')
    expect(parseShipQueueParams(query)).toEqual(state)
  })

  it('reads a Next searchParams object and URLSearchParams alike', () => {
    expect(parseShipQueueParams({ tab: 'held', urgency: ['today', 'later'], q: undefined }).tab).toBe('held')
    expect(parseShipQueueParams({ urgency: ['today', 'later'] }).urgency).toEqual(['today'])
    expect(parseShipQueueParams(new URLSearchParams('tab=snoozed')).tab).toBe('snoozed')
  })

  it('accepts the old spellings: capitals, THIS_WEEK, ALL, lower-case channels', () => {
    const p = parseShipQueueParams('?urgency=THIS_WEEK,OVERDUE,ALL,nonsense&channel=ebay,amazon,ebay')
    expect(p.urgency).toEqual(['overdue', 'this-week'])
    expect(p.channel).toEqual(['AMAZON', 'EBAY'])
    expect(parseShipQueueParams('?urgency=OVERDUE').urgency).toEqual(['overdue'])
  })

  it('bad values fall back to the defaults', () => {
    const p = parseShipQueueParams('?tab=bogus&sort=price&page=-2&pageSize=33&q=%20%20')
    expect(p).toMatchObject({ tab: 'ready', sort: 'ship-by-asc', page: 1, pageSize: 50, q: '' })
  })

  it('maps the API tab aliases', () => {
    expect(['hold', 'onHold', 'on-hold', 'held'].map(parseTab)).toEqual(['held', 'held', 'held', 'held'])
    expect(['waitingStock', 'waiting-stock', 'waiting'].map(parseTab)).toEqual(['waiting', 'waiting', 'waiting'])
    expect([null, '', 'pending', 'ready'].map(parseTab)).toEqual(['ready', 'ready', 'ready', 'ready'])
    expect(parseUrgency('thisWeek')).toBe('this-week')
    expect(parseUrgency('ALL')).toBeNull()
  })

  it('filters: what counts, and clearing keeps tab, sort, page size and the open order', () => {
    const state = parseShipQueueParams('?tab=held&urgency=today&channel=EBAY&q=x&sort=age-desc&page=4&pageSize=200&drawer=o9')
    expect(hasFilters(state)).toBe(true)
    expect(hasFilters(parseShipQueueParams('?tab=held&sort=age-desc&page=2'))).toBe(false)
    expect(clearFilters(state)).toEqual({ ...state, urgency: [], channel: [], q: '', page: 1 })
  })
})

describe('legacy root-page addresses', () => {
  it('?tab=shipments goes to the Shipments page, keeping its search, bin and open order', () => {
    expect(legacyRootRedirect('?tab=shipments')).toBe('/fulfillment/outbound/shipments')
    expect(legacyRootRedirect('?tab=shipments&search=1Z999&channel=EBAY&urgency=OVERDUE')).toBe('/fulfillment/outbound/shipments?search=1Z999')
    expect(legacyRootRedirect({ tab: 'shipments', deleted: 'true', drawer: 'o1' })).toBe('/fulfillment/outbound/shipments?deleted=true&drawer=o1')
    expect(legacyRootRedirect('?tab=SHIPMENTS')).toBe('/fulfillment/outbound/shipments')
  })

  it('?tab=pending goes to the Ship queue default tab, keeping its filters and open order', () => {
    expect(legacyRootRedirect('?tab=pending')).toBe('/fulfillment/outbound')
    expect(legacyRootRedirect('?tab=pending&urgency=OVERDUE&drawer=o2')).toBe('/fulfillment/outbound?urgency=OVERDUE&drawer=o2')
  })

  it('the Ship queue addresses of today stay where they are (no redirect loop)', () => {
    for (const q of ['', '?drawer=o1', '?urgency=OVERDUE', '?tab=ready', '?tab=waiting&q=x', '?tab=held', '?tab=snoozed', '?tab=junk']) {
      expect(legacyRootRedirect(q)).toBeNull()
    }
    // A redirect's own target never redirects again.
    expect(legacyRootRedirect(legacyRootRedirect('?tab=pending&q=x')!.split('?')[1] ?? '')).toBeNull()
  })
})
