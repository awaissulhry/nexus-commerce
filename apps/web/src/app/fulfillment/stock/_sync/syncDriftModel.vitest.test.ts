import { describe, expect, it } from 'vitest'
import {
  APPLY_HELD, bigDrift, filterEvents, filterPool, fixWords, ignoreSubtitle, isOpenEvent, poolWhere, poolWords, productChipWords, refusalWords, signed, sortEvents,
  type ChannelEvent, type PoolDriftRow,
} from './syncDriftModel'
import { parseSyncParams, serializeSyncParams } from './syncParams'

const ev = (id: string, channel: string, extra: Partial<ChannelEvent> = {}): ChannelEvent => ({
  id, channel, sku: `SKU-${id}`, productId: `p${id}`, locationId: null, channelReportedQty: 9, localQtyAtObservation: 15, drift: -6,
  status: 'PENDING', resolution: null, createdAt: `2026-12-15T0${id}:00:00Z`, product: { id: `p${id}`, sku: `SKU-${id}`, name: `Vest ${id}` }, ...extra,
})

describe('Drift — channel reports (ST-15, S19b)', () => {
  it('Apply stays held (O8); Amazon, eBay and unmapped rows say why the server refuses it too', () => {
    expect(APPLY_HELD).toMatch(/^Held: /)
    expect(refusalWords(ev('1', 'AMAZON'))).toBe('Only the FBA inventory sync writes FBA stock.')
    expect(refusalWords(ev('1', 'EBAY'))).toBe('An eBay number never changes Nexus stock.')
    expect(refusalWords(ev('1', 'SHOPIFY', { productId: null }))).toBe('Unmapped SKU: map the SKU first.')
    expect(refusalWords(ev('1', 'SHOPIFY'))).toBeNull()
  })

  it('open = Pending or Review needed; drift signed, "over 5" past five', () => {
    expect(isOpenEvent({ status: 'REVIEW_NEEDED' })).toBe(true)
    expect(isOpenEvent({ status: 'IGNORED' })).toBe(false)
    expect([signed(7), signed(-2), signed(0)]).toEqual(['+7', '-2', '0'])
    expect([bigDrift(6), bigDrift(-6), bigDrift(5)]).toEqual([true, true, false])
  })

  it('channel and search (SKU or product name) filter; newest first', () => {
    const list = [ev('1', 'SHOPIFY'), ev('2', 'EBAY'), ev('3', 'SHOPIFY', { product: null })]
    expect(filterEvents(list, { channels: ['SHOPIFY'], q: '' }).map((e) => e.id)).toEqual(['1', '3'])
    expect(filterEvents(list, { channels: [], q: 'vest 2' }).map((e) => e.id)).toEqual(['2'])
    expect(sortEvents(list).map((e) => e.id)).toEqual(['3', '2', '1'])
    expect(ignoreSubtitle(ev('2', 'EBAY'))).toBe('SKU-2 · eBay · reported 9, local 15')
  })

  it('the address keeps the status, the section and the healthy rows', () => {
    const s = parseSyncParams('tab=drift&dstatus=ignored&part=pool&healthy=1')
    expect(s).toMatchObject({ driftStatus: 'IGNORED', part: 'pool', healthy: true })
    expect(serializeSyncParams(s)).toBe('tab=drift&dstatus=IGNORED&part=pool&healthy=1')
    expect(parseSyncParams('tab=drift&dstatus=nope&part=x')).toMatchObject({ driftStatus: 'OPEN', part: 'channel', healthy: false })
  })

  it('?productId= (ST-19, the product page link) keeps one product\'s reports, survives the address, and names the chip', () => {
    const s = parseSyncParams('tab=drift&productId=%20p2%20')
    expect(s.productId).toBe('p2')
    expect(serializeSyncParams(s)).toBe('tab=drift&productId=p2')
    expect(parseSyncParams('tab=drift').productId).toBe('')
    const list = [ev('1', 'SHOPIFY'), ev('2', 'EBAY'), ev('3', 'SHOPIFY', { productId: null, product: null }), ev('4', 'SHOPIFY', { productId: 'p2', product: { id: 'p2', sku: 'SKU-2', name: 'Vest 2' } })]
    expect(filterEvents(list, { channels: [], q: '', productId: 'p2' }).map((e) => e.id)).toEqual(['2', '4'])
    expect(filterEvents(list, { channels: ['SHOPIFY'], q: '', productId: 'p2' }).map((e) => e.id)).toEqual(['4'])
    expect(filterEvents(list, { channels: [], q: '', productId: '' })).toHaveLength(4)
    expect(filterEvents(list, { channels: [], q: '', productId: 'nope' })).toEqual([])
    expect(productChipWords(list, 'p2')).toBe('Product: Vest 2 · SKU-2')
    expect(productChipWords(list, 'p9')).toBe('Product: p9')
  })
})

describe('Drift — pool drift (ST-15, S19b)', () => {
  const r = (extra: Partial<PoolDriftRow>): PoolDriftRow => ({
    productId: 'p', sku: 'GALE-S', name: 'GALE Touring Jacket', channel: 'SHOPIFY', marketplace: 'GLOBAL', fulfillmentMethod: 'FBM',
    pool: 'FBM_WAREHOUSE', isMcf: false, publishedQty: 5, availableToPublish: 3, drift: 2, ...extra,
  })
  it('where, what the pool is, and where to fix it', () => {
    expect(poolWhere(r({}))).toBe('Shopify')
    expect(poolWhere(r({ channel: 'EBAY', marketplace: 'EBAY_IT', isMcf: true }))).toBe('eBay IT · MCF')
    expect(poolWords(r({}))).toBe('FBM pool = own available')
    expect(poolWords(r({ pool: 'FBA' }))).toBe('FBA pool = FBA sellable − MCF holds')
    expect(fixWords(r({ channel: 'EBAY' }))).toBe('Fix on the eBay tab')
    expect(fixWords(r({}))).toBe('Fix in Matrix')
  })
  it('the product filter reads SKU and name', () => {
    expect(filterPool([r({}), r({ sku: 'XAVIA-L', name: 'XAVIA Carbon Helmet' })], 'carbon').map((x) => x.sku)).toEqual(['XAVIA-L'])
    expect(filterPool([r({})], '')).toHaveLength(1)
  })
})
