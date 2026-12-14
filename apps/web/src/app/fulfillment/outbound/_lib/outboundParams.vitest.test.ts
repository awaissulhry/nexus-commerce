/**
 * Outbound addresses (plan U2): the Ship queue's state round-trips through its address, and the old root-page query
 * addresses redirect to where their screens live now.
 */
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_SHIP_QUEUE_PARAMS, clearFilters, hasFilters, parseShipQueueParams, rememberedViewUnderAddress, parseTab, parseUrgency,
  serializeShipQueueParams, type ShipQueueParams,
} from './outboundParams'
import { legacyRootRedirect } from './legacyRootRedirect'

describe('ship queue address — parse and serialize', () => {
  it('a plain visit is the defaults, and the defaults write no query', () => {
    expect(parseShipQueueParams('')).toEqual(DEFAULT_SHIP_QUEUE_PARAMS)
    expect(serializeShipQueueParams(DEFAULT_SHIP_QUEUE_PARAMS)).toBe('')
  })

  it('round-trips every field', () => {
    const state: ShipQueueParams = {
      tab: 'waiting', urgency: ['overdue', 'today'], channel: ['AMAZON', 'EBAY'], market: ['DE', 'IT'], q: 'ord-1', sort: 'value-desc', page: 3, pageSize: 100,
    }
    const query = serializeShipQueueParams(state)
    expect(query).toBe('?tab=waiting&urgency=overdue%2Ctoday&channel=AMAZON%2CEBAY&market=DE%2CIT&q=ord-1&sort=value-desc&page=3&pageSize=100')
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
    expect(clearFilters(state)).toEqual({ ...state, urgency: [], channel: [], market: [], q: '', page: 1 })
  })

  it('market: upper-cased, de-duplicated, sorted; it counts as a filter and Clear drops it', () => {
    const state = parseShipQueueParams('?market=it,de,IT,%20fr%20')
    expect(state.market).toEqual(['DE', 'FR', 'IT'])
    expect(serializeShipQueueParams(state)).toBe('?market=DE%2CFR%2CIT')
    expect(parseShipQueueParams(serializeShipQueueParams(state))).toEqual(state)
    expect(hasFilters(state)).toBe(true)
    expect(clearFilters(state).market).toEqual([])
    expect(parseShipQueueParams('?market=').market).toEqual([])
  })

  it('a ?market= in the address beats the remembered market', () => {
    expect(rememberedViewUnderAddress({ tab: 'held' as const, market: ['DE'] }, '?market=it')).toEqual({ tab: 'held', market: ['IT'] })
    expect(rememberedViewUnderAddress({ market: ['DE'] }, '')).toEqual({ market: ['DE'] })
  })
})

describe('legacy root-page addresses', () => {
  it('?tab=shipments goes to the Shipments page, keeping its search, bin and open order', () => {
    expect(legacyRootRedirect('?tab=shipments')).toBe('/fulfillment/outbound/shipments')
    expect(legacyRootRedirect('?tab=shipments&search=1Z999&channel=EBAY&urgency=OVERDUE')).toBe('/fulfillment/outbound/shipments?search=1Z999')
    expect(legacyRootRedirect({ tab: 'shipments', deleted: 'true', drawer: 'o1' })).toBe('/fulfillment/outbound/shipments?deleted=true&order=o1')
    expect(legacyRootRedirect('?tab=SHIPMENTS')).toBe('/fulfillment/outbound/shipments')
  })

  it('?tab=pending goes to the Ship queue Ready tab (not the remembered one), keeping its filters and open order', () => {
    expect(legacyRootRedirect('?tab=pending')).toBe('/fulfillment/outbound?tab=ready')
    expect(legacyRootRedirect('?tab=pending&urgency=OVERDUE&drawer=o2')).toBe('/fulfillment/outbound?tab=ready&urgency=OVERDUE&order=o2')
  })

  it('the Ship queue addresses of today stay where they are (no redirect loop)', () => {
    for (const q of ['', '?id=s1', '?order=o1', '?urgency=OVERDUE', '?tab=ready', '?tab=waiting&q=x', '?tab=held', '?tab=snoozed', '?tab=junk']) {
      expect(legacyRootRedirect(q)).toBeNull()
    }
    // The old order key on the root: ?drawer= becomes ?order= on the server (the grid could drop it in the client).
    expect(legacyRootRedirect('?drawer=o1')).toBe('/fulfillment/outbound?order=o1')
    expect(legacyRootRedirect('?tab=waiting&drawer=o1')).toBe('/fulfillment/outbound?tab=waiting&order=o1')
    expect(legacyRootRedirect('?drawer=o1&order=o2')).toBe('/fulfillment/outbound?order=o2')
    expect(legacyRootRedirect('?tab=shipments&id=s1')).toBe('/fulfillment/outbound/shipments?id=s1')
    expect(legacyRootRedirect(legacyRootRedirect('?drawer=o1')!.split('?')[1])).toBeNull()
    // A redirect's own target never redirects again.
    expect(legacyRootRedirect(legacyRootRedirect('?tab=pending&q=x')!.split('?')[1] ?? '')).toBeNull()
  })
})

describe('remembered view under the address (the address tab wins, then the remembered one)', () => {
  const remembered = { tab: 'snoozed' as const, urgency: ['today' as const], channel: ['EBAY'], q: 'helmet', sort: 'value-desc' as const, pageSize: 100 }

  it('a ?tab= in the address beats the remembered tab; the rest of the memory stays', () => {
    expect(rememberedViewUnderAddress(remembered, '?tab=held')).toEqual({ ...remembered, tab: 'held' })
    expect(rememberedViewUnderAddress(remembered, '?tab=ready')).toEqual({ ...remembered, tab: 'ready' })
    expect(rememberedViewUnderAddress(remembered, { tab: 'on-hold', drawer: 'o1' })).toEqual({ ...remembered, tab: 'held' })
  })

  it('a plain visit reopens the remembered tab', () => {
    expect(rememberedViewUnderAddress(remembered, '')).toEqual(remembered)
    expect(rememberedViewUnderAddress(remembered, '?drawer=o1&page=2')).toEqual(remembered)
  })

  it('every view key the address names wins, in its parsed form', () => {
    expect(rememberedViewUnderAddress(remembered, '?urgency=OVERDUE&channel=amazon&q=%20gloves%20&sort=age-desc&pageSize=200'))
      .toEqual({ tab: 'snoozed', urgency: ['overdue'], channel: ['AMAZON'], q: 'gloves', sort: 'age-desc', pageSize: 200 })
  })

  it('an older memory without a key still gets the address value; nothing else is invented', () => {
    expect(rememberedViewUnderAddress({ pageSize: 100 }, '?q=x')).toEqual({ pageSize: 100, q: 'x' })
    expect(rememberedViewUnderAddress({ pageSize: 100 }, '')).toEqual({ pageSize: 100 })
  })
})
