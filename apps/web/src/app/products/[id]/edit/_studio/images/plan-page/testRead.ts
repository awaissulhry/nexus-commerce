import type { MediaPlan } from '@nexus/shared/media-plan'

import type { LibraryAsset, MediaDestinationRow, MediaRead } from './model'
import type { LiveRow, PlaceRead, PlaceRow } from './places'

/** A made-up family for the tests of this folder: two colours, three sizes; Amazon IT + DE, eBay IT with a second listing, a shop. */
export const ids = (...list: string[]) => list.map(assetId => ({ assetId }))
export const testPhoto = (id: string, extra: Partial<LibraryAsset> = {}): LibraryAsset => ({ id, productId: 'root', url: `https://cdn.test/${id}.jpg`, alt: null, mediaType: 'IMAGE', width: 1600, height: 1600, mimeType: 'image/jpeg', fileSize: 1000, languageTag: 'zxx', versionGroupId: null, label: id, ...extra })
export const AMAZON = 'LISTING:AMAZON:GLOBAL:amz:', AMAZON_DE = 'LISTING:AMAZON:DE:amz:', EBAY = 'LISTING:EBAY:IT:acc:', OUTLET = 'LISTING:EBAY:IT:acc:outlet', SHOP = 'LISTING:SHOPIFY:GLOBAL:shop:'
export const SKUS = ['bk-m', 'bk-l', 'bk-xl', 'yl-m', 'yl-l', 'yl-xl']
const dest = (key: string, extra: Partial<MediaDestinationRow>): MediaDestinationRow => ({ key, channel: 'EBAY', marketplace: 'IT', markets: ['IT'], accountId: 'acc', accountLabel: 'Test shop', accountActive: true, alias: null, languages: ['it'], listed: 6, productIds: SKUS, targetable: true, refusal: null, api: 'TRADING', listingMark: null, ...extra })

export function testRead(layers: Record<string, MediaPlan['sets']>, library: LibraryAsset[] = []): MediaRead {
  const chart = (language: string) => testPhoto(`chart-${language}`, { languageTag: language, versionGroupId: 'chart', label: 'Size chart' })
  return {
    productId: 'root', rootId: 'root', sku: 'STORM', name: 'Storm jacket', mainLanguage: 'it',
    family: { productId: 'root', defaultAxis: 'color', valueOrder: { color: ['color:black', 'color:yellow'], size: ['size:m', 'size:l', 'size:xl'] },
      valueLabels: { 'color:black': 'Nero', 'color:yellow': 'Giallo', 'size:m': 'M', 'size:l': 'L', 'size:xl': 'XL' },
      variants: SKUS.map(id => ({ productId: id, sku: id.toUpperCase(), values: { color: id.startsWith('bk') ? 'color:black' : 'color:yellow', size: `size:${id.split('-')[1]}` }, included: true })),
      axes: [{ code: 'color', label: 'Colore', dictionary: true, values: [] }, { code: 'size', label: 'Taglia', dictionary: true, values: [] }], unmapped: [] },
    library: [...['b1', 'b2', 'b3', 'y1', 'y2', 'care', 'fit', 'spare'].map(id => testPhoto(id)), chart('it'), chart('de'), ...library],
    layers: Object.entries(layers).map(([key, sets]) => { const [layer, channel = '', marketplace = '', accountId = '', aliasKey = ''] = key.split(':'); return { key, layer: layer as 'SHARED', channel, marketplace, accountId, aliasKey, plan: { version: 1, sets }, revision: 1 } }),
    destinations: [dest(AMAZON, { channel: 'AMAZON', marketplace: 'GLOBAL', markets: ['IT', 'DE'], accountId: 'amz', languages: ['mul', 'it'], api: undefined }), dest(EBAY, { listingMark: 0 }),
      dest(OUTLET, { alias: { id: 'outlet', label: 'Outlet', position: 1 }, listingMark: 1 }), dest(SHOP, { channel: 'SHOPIFY', marketplace: 'GLOBAL', markets: ['GLOBAL'], accountId: 'shop', accountLabel: 'Online shop', languages: ['en'], api: undefined })],
  }
}
export const SHARED_SETS: MediaPlan['sets'] = { common: ids('chart-it', 'care'), values: { 'color:black': ids('b1', 'b2', 'b3'), 'color:yellow': ids('y1', 'y2') } }
export const languages = (_channel: string, market: string) => ({ IT: ['it'], DE: ['de'] })[market] ?? []

export function testPlace(extra: { key: string; market?: string | null; rows: PlaceRow[]; live: LiveRow[]; readAt?: string | null }): PlaceRead {
  return { key: extra.key, market: extra.market ?? null, channel: 'AMAZON', name: 'Place', account: 'Test shop', mark: null, photo: null, photos: { tone: 'live', words: 'Live', changed: 0 }, ownPhotos: false, canSend: true, why: null, readAt: null,
    dot: { state: 'ready', summary: '', headline: '', details: [], items: [], more: 0 }, language: 'it', revisions: [], checks: [], rows: extra.rows, failed: [],
    live: { state: 'OK', readAt: extra.readAt === undefined ? '2026-12-24T08:52:00Z' : extra.readAt, error: null, digest: 'd', different: 0, rows: extra.live } }
}
