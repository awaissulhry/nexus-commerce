import { describe, expect, it } from 'vitest'
import {
  addAlert, alertWords, cellKey, deltaLines, deltaSentence, fbaKeys, filterTower, healWords, isNeedsYou, pct, problemWords, problemsByChannel,
  pushTickWords, pushable, readCount, retryFailedWords, failedListings, retryScopeWords, rowStatus, statusChipWords, statusCounts, suppressWords, towerChannels, tickedPush, towerItems, whereWords, worstOf,
  type PushAlert, type TowerCell, type TowerRow,
} from './syncPushModel'
import { NEEDS_YOU, parseSyncParams, serializeSyncParams } from './syncParams'
import type { Row } from './syncModel'

const cell = (channel: string, status: TowerCell['status'], marketplace: string | null = null, id = `${channel}-${marketplace}`): TowerCell =>
  ({ channelListingId: id, channel, marketplace, status, lastSyncedAt: null, quantity: 3, offerActive: true })
const row = (sku: string, channels: TowerCell[], extra: Partial<TowerRow> = {}): TowerRow =>
  ({ sku, productId: `p-${sku}`, negativeAvailable: false, channels, worstStatus: worstOf(channels.map((c) => c.status)), ...extra })

const ROWS: TowerRow[] = [
  row('A', [cell('AMAZON', 'IN_SYNC', 'IT'), cell('SHOPIFY', 'FAILED')]),
  row('B', [cell('EBAY', 'DEAD', 'IT'), cell('SHOPIFY', 'IN_SYNC')]),
  row('C', [cell('AMAZON', 'CLAMPED', 'IT')]),
  row('D', [cell('ETSY', 'PENDING')]),
]

describe('Push health — filters and counts (ST-15, S19)', () => {
  it('says no "0 failed" before the list is read', () => {
    expect(readCount(0, false)).toBe('…')
    expect(readCount(0, true)).toBe('0')
    expect(readCount(17, true)).toBe('17')
    expect([retryFailedWords(0), retryFailedWords(58)]).toEqual(['Retry failed…', 'Retry 58 failed…'])
  })

  it('worst wins and an empty row is Unknown', () => {
    expect(worstOf(['IN_SYNC', 'PENDING', 'FAILED'])).toBe('FAILED')
    expect(worstOf([])).toBe('UNKNOWN')
  })

  it('a Channel filter judges a row by that channel only, and the counts follow it', () => {
    expect(rowStatus(ROWS[0]!, ['AMAZON'])).toBe('IN_SYNC')
    expect(rowStatus(ROWS[0]!, [])).toBe('FAILED')
    expect(statusCounts(ROWS, [])).toMatchObject({ DEAD: 1, FAILED: 1, CLAMPED: 1, PENDING: 1, IN_SYNC: 0 })
    expect(statusCounts(ROWS, ['SHOPIFY'])).toMatchObject({ FAILED: 1, IN_SYNC: 1, DEAD: 0 })
  })

  it('Status takes several statuses; empty = every status', () => {
    expect(filterTower(ROWS, { channels: [], statuses: [...NEEDS_YOU] }).map((r) => r.sku)).toEqual(['A', 'B', 'C'])
    expect(filterTower(ROWS, { channels: ['AMAZON'], statuses: ['IN_SYNC'] }).map((r) => r.sku)).toEqual(['A'])
    expect(filterTower(ROWS, { channels: [], statuses: [] })).toHaveLength(4)
    expect(isNeedsYou(['CLAMPED', 'DEAD', 'FAILED'])).toBe(true)
    expect(statusChipWords(['DEAD', 'FAILED'])).toBe('Dead, Failed')
    expect(statusChipWords([])).toBe('All')
    expect(pct(3, 212)).toBe('1 %')
    expect(pct(0, 0)).toBe('0 %')
  })

  it('the address keeps the statuses: absent = Needs you, all = every status', () => {
    expect(parseSyncParams('tab=push').pushStatus).toEqual(NEEDS_YOU)
    expect(parseSyncParams('tab=push&status=all').pushStatus).toEqual([])
    expect(parseSyncParams('tab=push&status=pending,nope').pushStatus).toEqual(['PENDING'])
    expect(serializeSyncParams(parseSyncParams('tab=push&status=all'))).toBe('tab=push&status=all')
    expect(serializeSyncParams(parseSyncParams('tab=push&status=FAILED,DEAD,CLAMPED'))).toBe('tab=push')
    expect(parseSyncParams('tab=push&pageSize=500').pageSize).toBe(50)
  })

  it('channel columns in the board order; a Channel filter keeps only its columns', () => {
    expect(towerChannels(ROWS, [])).toEqual(['AMAZON', 'EBAY', 'SHOPIFY', 'ETSY'])
    expect(towerChannels(ROWS, ['SHOPIFY'])).toEqual(['SHOPIFY'])
  })

  it('FBA cells are known from the sync rows (mode FBA), by product, channel and market', () => {
    const keys = fbaKeys([{ productId: 'p-C', channel: 'AMAZON', marketplace: 'IT', mode: 'FBA' }, { productId: 'p-A', channel: 'AMAZON', marketplace: 'IT', mode: 'FOLLOW' }] as Row[])
    expect(keys.has(cellKey('p-C', 'AMAZON', 'IT'))).toBe(true)
    expect(keys.has(cellKey('p-A', 'AMAZON', 'IT'))).toBe(false)
    expect(whereWords('AMAZON', 'IT')).toBe('Amazon IT')
    expect(whereWords('SHOPIFY', 'GLOBAL')).toBe('Shopify')
  })

  const fam = [
    row('P', [], { isParent: true, productId: 'P', name: 'GALE', imageUrl: 'gale.jpg' }),
    row('P-S', [cell('SHOPIFY', 'FAILED', null, 's1')], { parentId: 'P', parentSku: 'P', parentName: 'GALE', parentImageUrl: 'gale.jpg', name: 'GALE', variant: 'Black · S' }),
    row('P-M', [cell('SHOPIFY', 'IN_SYNC', null, 'm1'), cell('EBAY', 'DEAD', 'IT', 'm2'), cell('AMAZON', 'FAILED', 'DE', 'm3')], { parentId: 'P', parentSku: 'P', parentName: 'GALE', name: 'GALE', imageUrl: 'm.jpg' }),
    row('X', [cell('EBAY', 'IN_SYNC', null, 'x1')]),
  ]
  it('variants sit under their product, which shows the worst status per channel', () => {
    const items = towerItems(fam, [])
    expect(items.map((i) => [i.key, i.name, i.kids.length])).toEqual([['f:P', 'GALE', 3], ['p:p-X', 'X', 0]])
    expect(items[0]!.rollup).toEqual([{ channel: 'SHOPIFY', status: 'FAILED' }, { channel: 'EBAY', status: 'DEAD' }, { channel: 'AMAZON', status: 'FAILED' }])
    expect(items[0]!.kids.map((k) => [k.sku, k.name, k.imageUrl])).toEqual([['P', 'The product’s own listings', 'gale.jpg'], ['P-S', 'Black · S', 'gale.jpg'], ['P-M', 'GALE', 'm.jpg']])
  })
  it('a filter that leaves one variant draws it as its own row, with its family named', () => {
    expect(towerItems([fam[1]!], [])).toMatchObject([{ key: 'p:p-P-S', name: 'GALE · Black · S', of: 'P', kids: [] }])
  })

  it('a push takes the product only, a variant only, or both: each listing once, never FBA, only the channels shown', () => {
    const items = towerItems(fam, [])
    const fba = new Set([cellKey('p-P-M', 'AMAZON', 'DE')])
    const ids = (keys: string[], channels: string[] = []) => tickedPush(towerItems(fam, channels), new Set(keys), channels, fba)
    expect(ids(['f:P'])).toEqual({ rows: 1, listingIds: ['s1', 'm1', 'm2'] })
    expect(ids(['k:p-P-M'])).toEqual({ rows: 1, listingIds: ['m1', 'm2'] })
    expect(ids(['f:P', 'k:p-P-M'])).toEqual({ rows: 1, listingIds: ['s1', 'm1', 'm2'] })
    expect(ids(['f:P', 'p:p-X'], ['EBAY'])).toEqual({ rows: 2, listingIds: ['m2', 'x1'] })
    // Nothing a push may name: no tick box.
    expect(pushable(items[0]!.kids[0]!, [], fba)).toEqual([])
    expect(pushable(items[0]!.kids[2]!, ['AMAZON'], fba)).toEqual([])
    expect(pushTickWords({ rows: 1, listingIds: ['a'] })).toBe('1 row ticked · 1 listing')
  })

  it('🔴 a main product\'s own listings are never pushed: it has no stock number, its sizes have', () => {
    const items = towerItems([
      row('Q', [cell('EBAY', 'IN_SYNC', 'IT', 'main')], { isParent: true, productId: 'Q', name: 'Q' }),
      row('Q-S', [cell('EBAY', 'IN_SYNC', 'IT', 'size')], { productId: 'Q-S', parentId: 'Q', parentSku: 'Q' }),
    ], [])
    expect(tickedPush(items, new Set([items[0]!.key]), [], new Set()).listingIds).toEqual(['size'])
    const own = items[0]!.kids.find((k) => k.row?.isParent)!
    expect(tickedPush(items, new Set([own.key]), [], new Set())).toEqual({ rows: 1, listingIds: [] })
  })

  it('problems per channel in words', () => {
    const p = problemsByChannel(ROWS, ['AMAZON', 'EBAY', 'SHOPIFY', 'ETSY'])
    expect(p.map(problemWords)).toEqual(['1 clamped', '1 dead', '1 failed', '0'])
  })
})

describe('Push health — the old words (ST-15)', () => {
  it('Retry failed takes the failed listings the filters leave, on every page, never an FBA one', () => {
    const cell = (channelListingId: string, channel: string, status: 'DEAD' | 'FAILED' | 'IN_SYNC', marketplace = 'IT') => ({ channelListingId, channel, marketplace, status, lastSyncedAt: null, quantity: 1, offerActive: true })
    const rows = [
      { sku: 'A', productId: 'pa', negativeAvailable: false, worstStatus: 'DEAD', channels: [cell('l1', 'EBAY', 'DEAD'), cell('l2', 'SHOPIFY', 'FAILED'), cell('l3', 'AMAZON', 'DEAD')] },
      { sku: 'B', productId: 'pb', negativeAvailable: false, worstStatus: 'IN_SYNC', channels: [cell('l4', 'EBAY', 'IN_SYNC')] },
    ] as never
    const fba = new Set([cellKey('pa', 'AMAZON', 'IT')])
    expect(failedListings(rows, [], fba)).toEqual(['l1', 'l2'])
    expect(failedListings(rows, ['EBAY'], fba)).toEqual(['l1'])
    expect(retryScopeWords(2, [])).toBe('2 listings on this screen · All channels')
    expect(retryScopeWords(1, ['EBAY'])).toBe('1 listing on this screen · eBay')
  })

  it('Suppress / Activate keep the control tower confirms', () => {
    expect(suppressWords('Shopify', false).description).toBe('This suppresses outbound pushes for Shopify. No quantity updates will be sent until re-activated.')
    expect(suppressWords('Shopify', true).description).toBe('This re-enables outbound pushes for Shopify. The next sync run will push the current quantity.')
  })

  it('the preview: available − buffer = target, and the clamp sentence', () => {
    const d = { sku: 'S', channel: 'SHOPIFY', marketplace: null, currentPublishedQty: 5, fbaManaged: false as const, targetQty: 3, wouldClamp: true, warehouseAvailable: 3, stockBuffer: 0 }
    expect(deltaLines(d, 'Shopify').map((l) => [l.label, l.value])).toEqual([['Available (own warehouses)', 3], ['− Buffer', 0], ['= Target', 3], ['Live on Shopify now', 5]])
    expect(deltaSentence(d, 'Shopify')).toEqual({ title: 'The push would lower Shopify from 5 to 3 (clamp)', body: 'Shopify shows 2 more than stock can back. Push now sends 3.', tone: 'warning' })
    expect(deltaSentence({ ...d, wouldClamp: false, targetQty: 5 }, 'Shopify')).toBeNull()
    expect(deltaSentence({ sku: 'S', channel: 'AMAZON', marketplace: 'IT', currentPublishedQty: 6, fbaManaged: true }, 'Amazon IT')?.title).toBe('Amazon-managed (FBA)')
  })

  it('live alerts: the six types in words, newest first, at most five', () => {
    expect(alertWords('sync.oversell.clamped', { sku: 'GALE-M', channel: 'EBAY', requested: 1, clampedTo: 0 })?.title).toBe('Oversell clamped · GALE-M on eBay')
    expect(alertWords('other', {})).toBeNull()
    let list: PushAlert[] = []
    for (let n = 0; n < 7; n++) list = addAlert(list, { id: String(n), type: 't', tone: 'info', title: '', body: '', at: n })
    expect(list.map((a) => a.id)).toEqual(['6', '5', '4', '3', '2'])
  })
})

describe('push heal', () => {
  it('says what the last run sent again and left, from the line the run wrote', () => {
    expect(healWords('mode=on candidates=5 healed=2 skipped: newer_row=1 error=2 durationMs=912')).toBe('2 sent again · 3 left as they are')
    expect(healWords('mode=on candidates=0 healed=0 durationMs=9')).toBe('0 sent again')
    expect(healWords('mode=count candidates=4 wouldHeal=4 listings=a,b durationMs=9')).toBe('4 would be sent again (it only counts now)')
    expect(healWords(null)).toBe('')
  })
})
