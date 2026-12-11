/**
 * Outbound › MCF orders — the pure model (boards O27McfOrders, O27McfOrdersPhone): tabs and the address, a row in the
 * board's words, the one cancel ask, and the notices after Sync, Cancel and Refresh (an unknown outcome said so).
 */
import { describe, expect, it } from 'vitest'
import {
  MCF_TABS, READ_LIMIT, cancelNotice, cancelWords, canCancel, countWords, emptyWords, keyHints, listQuery, mcfRowView, parseMcfTab,
  refreshedNotice, statusWords, syncNotice, whenWords, withMcfTab, type McfAnswerRow,
} from './mcfModel'

const NOW = new Date(2026, 11, 11, 10, 36).getTime()
const at = (d: number, h: number, m: number) => new Date(2026, 11, d, h, m).toISOString()

const row = (over: Partial<McfAnswerRow> = {}): McfAnswerRow => ({
  id: 'mc1', orderId: 'o1', channelOrderId: '#4460', channel: 'SHOPIFY', amazonFulfillmentOrderId: 'MCF-4460', status: 'PROCESSING',
  trackingNumber: null, carrier: null, requestedAt: at(8, 18, 7), lastSyncedAt: at(11, 10, 30), lastError: null,
  order: { marketplace: null, customerName: 'Hanna Klein', isPrime: false, isBusinessOrder: false },
  items: [{ sku: 'GALE-JKT-BLK-L', quantity: 1, title: 'GALE Touring Jacket', variant: 'Black · L', thumbnailUrl: null }],
  ...over,
})

describe('tabs and the address', () => {
  it('All · Active · Complete · Cancelled, keys 1–4, Active by default', () => {
    expect(MCF_TABS.map((t) => `${t.key}:${t.label}`)).toEqual(['1:All', '2:Active', '3:Complete', '4:Cancelled'])
    expect(parseMcfTab('')).toBe('active')
    expect(parseMcfTab('tab=complete')).toBe('complete')
    expect(parseMcfTab('tab=nonsense')).toBe('active')
  })

  it('keeps the other keys (the order popup) and leaves the default tab out', () => {
    expect(withMcfTab('order=o1', 'all')).toBe('?order=o1&tab=all')
    expect(withMcfTab('tab=all&order=o1', 'active')).toBe('?order=o1')
    expect(withMcfTab('', 'active')).toBe('')
  })

  it("asks the API for the tab's status, at most 500 rows", () => {
    expect(listQuery('active')).toBe(`status=active&limit=${READ_LIMIT}`)
    expect(listQuery('complete')).toBe('status=COMPLETE&limit=500')
    expect(listQuery('cancelled')).toBe('status=CANCELLED&limit=500')
    expect(listQuery('all')).toBe('status=all&limit=500')
  })
})

describe('a row', () => {
  it("in the board's words: order, channel, status read time, lines, ref, no tracking yet", () => {
    const v = mcfRowView(row(), NOW)
    expect(v).toMatchObject({
      orderNumber: '#4460', chmk: 'Shopify', buyer: 'Hanna Klein', created: 'Tue 8 Dec 18:07', ref: 'MCF-4460',
      trackingText: 'No tracking yet', canCancel: true,
      status: { label: 'Processing', tone: 'info', code: 'PROCESSING', sub: 'Read Today 10:30' },
    })
    expect(v.lines).toEqual([{ sku: 'GALE-JKT-BLK-L', qty: 1, title: 'GALE Touring Jacket', variant: 'Black · L', image: null }])
    expect(v.confirmLine).toBe('MCF-4460 · #4460 · GALE-JKT-BLK-L × 1 · Processing')
  })

  it('eBay with tracking; a finished order cannot be cancelled; an error replaces the read time', () => {
    const v = mcfRowView(row({ channel: 'EBAY', order: { marketplace: 'IT', customerName: 'Paolo Greco' }, status: 'COMPLETE', carrier: 'DHL', trackingNumber: 'JJD000390012345678', lastError: 'Amazon: invalid address' }), NOW)
    // The ui-kit's channel words: eBay shows "eBay" alone (OrderTags, outboundWords channelWords).
    expect(v.chmk).toBe('eBay')
    expect(v.trackingText).toBe('DHL · JJD000390012345678')
    expect(v.canCancel).toBe(false)
    expect(v.status.sub).toBe('Amazon: invalid address')
  })

  it('never read, no buyer, no lines, more lines', () => {
    expect(mcfRowView(row({ lastSyncedAt: null }), NOW).status.sub).toBe('Not read from Amazon yet')
    expect(mcfRowView(row({ order: { marketplace: null, customerName: ' ' } }), NOW).buyer).toBe('No buyer name')
    expect(mcfRowView(row({ items: [] }), NOW).confirmLine).toContain('no lines')
    const two = row({ items: [...row().items!, { sku: 'X', quantity: 2, title: null, variant: null, thumbnailUrl: null }] })
    expect(mcfRowView(two, NOW).confirmLine).toContain('GALE-JKT-BLK-L × 1 +1 more')
  })

  it('every Amazon status has words; an unknown one shows as itself', () => {
    expect(['NEW', 'RECEIVED', 'PLANNING', 'PROCESSING', 'COMPLETE', 'COMPLETE_PARTIALLED', 'CANCELLED', 'UNFULFILLABLE', 'INVALID'].map((s) => statusWords(s).label))
      .toEqual(['New', 'Received', 'Planning', 'Processing', 'Complete', 'Partly complete', 'Cancelled', 'Unfulfillable', 'Invalid'])
    expect(statusWords('WEIRD')).toEqual({ label: 'WEIRD', tone: 'neutral' })
    expect(['PLANNING', 'NEW', 'PROCESSING'].every(canCancel)).toBe(true)
    expect(['COMPLETE', 'COMPLETE_PARTIALLED', 'CANCELLED', 'UNFULFILLABLE', 'INVALID'].some(canCancel)).toBe(false)
  })

  it('counts, the full read, the empty words', () => {
    expect(countWords(1)).toBe('1 MCF order')
    expect(countWords(3)).toBe('3 MCF orders')
    expect(countWords(500)).toBe('The newest 500 MCF orders')
    expect(emptyWords('active').title).toBe('No MCF orders here')
    expect(emptyWords('cancelled').message).toBe('No MCF order is cancelled yet.')
  })

  it("the board's key line; Sync's key left out without the permission", () => {
    expect(keyHints(true).map((h) => `${h.keyLabel} ${h.label}`).join(' · ')).toBe('j Next row · k Previous row · x Tick the row · s Sync · 1–4 Tabs · Esc Clear the ticks')
    expect(keyHints(false).find((h) => h.keyLabel === 's')?.disabled).toBe(true)
  })

  it('whenWords: today, another day, nothing', () => {
    expect(whenWords(at(11, 9, 5), NOW)).toBe('Today 09:05')
    expect(whenWords(at(4, 11, 40), NOW)).toBe('Fri 4 Dec 11:40')
    expect(whenWords(null, NOW)).toBe('')
    expect(whenWords('nonsense', NOW)).toBe('')
  })
})

describe('cancel at Amazon', () => {
  it('asks once with the count, a line per order and where the order goes', () => {
    const a = mcfRowView(row(), NOW)
    const b = mcfRowView(row({ id: 'mc2', channelOrderId: '#4463', amazonFulfillmentOrderId: 'MCF-4463', status: 'PLANNING' }), NOW)
    const w = cancelWords([a, b])
    expect(w.title).toBe('Cancel 2 MCF orders at Amazon?')
    expect(w.subtitle).toBe('Amazon cancels only orders it has not started to prepare.')
    expect(w.lines).toHaveLength(2)
    expect(w.asides[0]).toBe('The Shopify orders stay open: ship them from IT-MAIN or refund them there. An order Amazon already prepares cannot be cancelled.')
    expect(w.confirm).toBe('Cancel at Amazon')
    expect(cancelWords([a]).title).toBe('Cancel 1 MCF order at Amazon?')
  })

  it('says per Amazon ref what happened: cancelled, already finished, refused, unknown', () => {
    const ok = cancelNotice([{ id: '1', ref: 'MCF-4463', kind: 'ok', status: 'CANCELLED' }], 'Shopify')
    expect(ok).toEqual({ tone: 'success', title: 'Cancelled at Amazon: MCF-4463', description: 'The Shopify order stays open: ship it from IT-MAIN or refund it there.' })

    const mixed = cancelNotice([
      { id: '1', ref: 'MCF-4463', kind: 'ok', status: 'CANCELLED' },
      { id: '2', ref: 'MCF-4460', kind: 'refused', reason: 'Amazon: the order is already being prepared.' },
    ], 'Shopify')
    expect(mixed.tone).toBe('danger')
    expect(mixed.title).toBe('Cancelled at Amazon: MCF-4463 · Amazon refused: MCF-4460')
    expect(mixed.description).toContain('Amazon: the order is already being prepared. A refused order is already being prepared')

    const done = cancelNotice([{ id: '3', ref: 'MCF-1', kind: 'ok', status: 'COMPLETE' }], '')
    expect(done).toMatchObject({ tone: 'warning', title: 'Not cancelled, Amazon already finished: MCF-1 (complete)' })

    const unknown = cancelNotice([{ id: '4', ref: 'MCF-2', kind: 'unknown', reason: 'Failed to fetch' }], '')
    expect(unknown.tone).toBe('danger')
    expect(unknown.title).toBe('Outcome unknown: MCF-2')
    expect(unknown.description).toContain('it cannot cancel twice')
  })
})

describe('sync and refresh', () => {
  it('still / now, per Amazon ref; a failed read said so; the 15-minute read always named', () => {
    expect(syncNotice([{ id: '1', ref: 'MCF-4460', kind: 'ok', status: 'PROCESSING', changed: false }])).toEqual({
      tone: 'success', title: 'Read from Amazon: MCF-4460 still processing', description: 'No change. Nexus also reads Amazon every 15 minutes.',
    })
    expect(syncNotice([{ id: '1', ref: 'MCF-4460', kind: 'ok', status: 'COMPLETE', changed: true }]).title).toBe('Read from Amazon: MCF-4460 now complete')
    const partial = syncNotice([
      { id: '1', ref: 'MCF-4460', kind: 'ok', status: 'PROCESSING', changed: false },
      { id: '2', ref: 'MCF-4463', kind: 'refused', reason: 'MCF: SP-API not configured' },
    ])
    expect(partial.tone).toBe('warning')
    expect(partial.title).toBe('Read from Amazon: MCF-4460 still processing · Not read: MCF-4463')
    expect(syncNotice([{ id: '2', ref: 'MCF-4463', kind: 'unknown', reason: 'No answer.' }]).tone).toBe('danger')
  })

  it('Refresh says when, and the 15-minute read', () => {
    expect(refreshedNotice(NOW)).toEqual({ tone: 'neutral', title: 'List read again', description: 'As of Today 10:36. Nexus also reads Amazon every 15 minutes.' })
  })
})
