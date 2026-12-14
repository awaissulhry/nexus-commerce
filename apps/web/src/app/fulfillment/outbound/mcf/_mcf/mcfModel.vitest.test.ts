/**
 * Outbound › MCF orders — the pure model (boards O27McfOrders, O27McfOrdersPhone): tabs and the address, a row in the
 * board's words, the one cancel ask, and the notices after Sync, Cancel and Refresh (an unknown outcome said so).
 */
import { describe, expect, it } from 'vitest'
import { sharePercents } from '@/design-system/charts/stage-bar'
import {
  MCF_TABS, READ_LIMIT, cancelNotice, cancelOutcome, cancelWords, canCancel, countWords, emptyWords, keyHints, listQuery, mcfRowView, parseMcfTab,
  refreshedNotice, statusWords, syncNotice, withMcfTab, type McfAnswerRow,
  groupOf, newestRead, parseStatusGroup, rowsOfGroup, statusSegments, statusSummary, stepLine, tabCount, tabHolds, withStatusGroup,
  MCF_SORT_OPTIONS, channelOptions, filterMcfRows, mcfFiltersOn, parseMcfFilters, withMcfFilters, type McfRowView,
} from './mcfModel'
import { whenWords } from '../../../_lib/whenWords'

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
    expect(whenWords(at(11, 9, 5), { now: NOW })).toBe('Today 09:05')
    expect(whenWords(at(4, 11, 40), { now: NOW })).toBe('Fri 4 Dec 11:40')
    expect(whenWords(null, { now: NOW })).toBe('—')
    expect(whenWords('nonsense', { now: NOW })).toBe('—')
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
    const ok = cancelNotice([{ id: '1', ref: 'MCF-4463', kind: 'ok', status: 'CANCELLED' }], [{ id: '1', chmk: 'Shopify' }])
    expect(ok).toEqual({ tone: 'success', title: 'Cancelled at Amazon: MCF-4463', description: 'The Shopify order stays open: ship it from IT-MAIN or refund it there.' })

    const mixed = cancelNotice([
      { id: '1', ref: 'MCF-4463', kind: 'ok', status: 'CANCELLED' },
      { id: '2', ref: 'MCF-4460', kind: 'refused', reason: 'Amazon: the order is already being prepared.' },
    ], [{ id: '1', chmk: 'Shopify' }, { id: '2', chmk: 'eBay' }])
    expect(mixed.tone).toBe('danger')
    expect(mixed.title).toBe('Cancelled at Amazon: MCF-4463 · Amazon refused: MCF-4460')
    expect(mixed.description).toContain('Amazon: the order is already being prepared. A refused order is already being prepared')

    const done = cancelNotice([{ id: '3', ref: 'MCF-1', kind: 'ok', status: 'COMPLETE' }], [])
    expect(done).toMatchObject({ tone: 'warning', title: 'Not cancelled, Amazon already finished: MCF-1 (complete)' })

    const unknown = cancelNotice([{ id: '4', ref: 'MCF-2', kind: 'unknown', reason: 'Failed to fetch' }], [])
    expect(unknown.tone).toBe('danger')
    expect(unknown.title).toBe('Outcome unknown: MCF-2')
    expect(unknown.description).toContain('it cannot cancel twice')
  })
})

describe('one order\'s cancel answer → its outcome and its key', () => {
  const r = { id: 'mc1', ref: 'MCF-4460' }
  const of = (status: number, body: Record<string, string> | null, conflict: 'running' | 'reused' | null = null) => cancelOutcome(r, { status, body, conflict })

  it('200: cancelled (or already finished); the key goes', () => {
    expect(of(200, { status: 'CANCELLED' })).toEqual({ outcome: { ...r, kind: 'ok', status: 'CANCELLED' }, keepKey: false })
    expect(of(200, { status: 'COMPLETE' }).outcome).toMatchObject({ kind: 'ok', status: 'COMPLETE' })
  })

  it('no answer, a 504 and "still running" are unknown and keep the key', () => {
    expect(cancelOutcome(r, { status: 0, body: null, conflict: null, thrown: 'Failed to fetch' })).toEqual({ outcome: { ...r, kind: 'unknown', reason: 'Failed to fetch' }, keepKey: true })
    expect(of(504, null)).toEqual({ outcome: { ...r, kind: 'unknown', reason: 'Nexus answered 504.' }, keepKey: true })
    const running = of(409, { error: 'The same request is still running.' }, 'running')
    expect(running.keepKey).toBe(true)
    expect(running.outcome.kind).toBe('unknown')
  })

  it('a key mismatch is "Not sent", never "Amazon refused"', () => {
    const mismatch = of(422, { error: 'This Idempotency-Key was already used for a different request.' }, 'reused')
    expect(mismatch.outcome.kind).toBe('notSent')
    expect(mismatch.keepKey).toBe(false)
  })

  it('400 AMAZON_REFUSED is Amazon\'s no; 400 HANDBACK_FAILED cancelled but not handed back; other 400 not sent', () => {
    expect(of(400, { error: 'HTTP 400 — already processing', code: 'AMAZON_REFUSED' }).outcome).toEqual({ ...r, kind: 'refused', reason: 'HTTP 400 — already processing' })
    expect(of(400, { error: 'lock timeout', code: 'HANDBACK_FAILED' }).outcome).toEqual({ ...r, kind: 'handback', reason: 'lock timeout' })
    expect(of(400, { error: 'MCF: SP-API not configured' }).outcome).toEqual({ ...r, kind: 'notSent', reason: 'MCF: SP-API not configured' })
  })

  it('403 and 404 are not sent, in words', () => {
    expect(of(403, { error: 'Forbidden' }).outcome).toEqual({ ...r, kind: 'notSent', reason: 'You need the Adjust inventory permission to cancel MCF orders.' })
    expect(of(404, { error: 'shipment not found' }).outcome).toEqual({ ...r, kind: 'notSent', reason: 'Nexus has no such MCF order any more.' })
  })

  it('the notice: "Amazon refused" and its sentence only for a real refusal; hand-back and not sent say so', () => {
    const n = cancelNotice([
      { ...r, kind: 'handback', reason: 'lock timeout' },
      { id: 'mc2', ref: 'MCF-4463', kind: 'notSent', reason: 'MCF: SP-API not configured' },
    ], [])
    expect(n.title).toBe('Cancelled at Amazon, not handed back: MCF-4460 · Not sent: MCF-4463')
    expect(n.description).toBe('Nexus could not hand it back: lock timeout Check the order in the ship queue. Nothing was sent to Amazon for it: MCF: SP-API not configured')
    expect(n.title).not.toContain('Amazon refused')
    expect(n.description).not.toContain('fulfilment centre')
    expect(n.tone).toBe('danger')
  })

  it('the channel words name only the orders Amazon cancelled', () => {
    const n = cancelNotice([
      { ...r, kind: 'ok', status: 'CANCELLED' },
      { id: 'mc3', ref: 'MCF-70415', kind: 'ok', status: 'COMPLETE' },
    ], [{ id: 'mc1', chmk: 'Shopify' }, { id: 'mc3', chmk: 'eBay' }])
    expect(n.description).toBe('The Shopify order stays open: ship it from IT-MAIN or refund it there.')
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

describe('visual pass (boards O27 / O27Phone)', () => {
  const counts = { byStatus: { PLANNING: 1, PROCESSING: 1, COMPLETE: 1, COMPLETE_PARTIALLED: 2, CANCELLED: 1, UNFULFILLABLE: 1 }, active: 2, done: 5, problem: 1, total: 7 }

  it('tab counts from the API\'s counts; none before them', () => {
    expect(MCF_TABS.map((t) => tabCount(t.id, counts))).toEqual([7, 2, 1, 1])
    expect(tabCount('all', null)).toBeNull()
  })

  it('the status bar: five steps and the red Stopped end; Partly complete counts as Complete', () => {
    expect(statusSegments(counts).map((x) => `${x.label} ${x.value} ${x.tone}`)).toEqual([
      'New 0 seq-2', 'Received 0 seq-3', 'Planning 1 seq-4', 'Processing 1 seq-5', 'Complete 3 good', 'Stopped 2 bad',
    ])
    expect(statusSummary(counts)).toBe('7 MCF orders · 2 active')
    // Equal counts read equal shares through the DS bar's one rule (audit V: Planning 1 "34 %" beside Processing 1 "33 %").
    expect(sharePercents(statusSegments(counts).map((x) => x.value))).toEqual([0, 0, 14, 14, 43, 29])
    const three = { byStatus: { PLANNING: 1, PROCESSING: 1, COMPLETE: 1 }, active: 2, done: 1, problem: 0, total: 3 }
    expect(sharePercents(statusSegments(three).map((x) => x.value))).toEqual([0, 0, 33, 33, 33, 0])
    expect(groupOf('INVALID')).toBe('stopped')
    expect(groupOf('COMPLETE_PARTIALLED')).toBe('COMPLETE')
    expect(groupOf('WEIRD')).toBeNull()
  })

  it('a status filters in the address; a tab that cannot hold it gives way to All; a tab change lets it go', () => {
    expect(parseStatusGroup('status=PLANNING')).toBe('PLANNING')
    expect(parseStatusGroup('status=nope')).toBeNull()
    expect(withStatusGroup('', 'PLANNING', 'active')).toBe('?status=PLANNING')
    expect(withStatusGroup('', 'COMPLETE', 'active')).toBe('?status=COMPLETE&tab=all')
    expect(withStatusGroup('status=COMPLETE&tab=all', null, 'all')).toBe('?tab=all')
    expect(tabHolds('cancelled', 'stopped')).toBe(true)
    expect(tabHolds('complete', 'PLANNING')).toBe(false)
    expect(withMcfTab('status=PLANNING', 'complete')).toBe('?tab=complete')
    expect(withMcfTab('status=PLANNING', 'all')).toBe('?status=PLANNING&tab=all')
    const rows = [mcfRowView(row(), NOW), mcfRowView(row({ id: 'b', status: 'CANCELLED' }), NOW)]
    expect(rowsOfGroup(rows, 'stopped').map((r) => r.id)).toEqual(['b'])
    expect(rowsOfGroup(rows, null)).toHaveLength(2)
  })

  it('the row step line: done, current with its read time, to come; a stopped order ends red; never read says so', () => {
    expect(stepLine('PROCESSING', 'Today 10:30').map((x) => x.state)).toEqual(['done', 'done', 'done', 'current', 'todo'])
    expect(stepLine('PROCESSING', 'Today 10:30')[3]).toMatchObject({ since: 'read Today 10:30' })
    expect(stepLine('NEW', '')[0]).toMatchObject({ state: 'current', since: 'not read yet' })
    expect(stepLine('COMPLETE_PARTIALLED', 'x')[4]).toMatchObject({ label: 'Partly complete', state: 'current' })
    const stopped = stepLine('UNFULFILLABLE', 'x')
    expect(stopped.map((x) => x.state)).toEqual(['skipped', 'skipped', 'skipped', 'skipped', 'current'])
    expect(stopped[4]).toMatchObject({ label: 'Unfulfillable', late: 'Unfulfillable' })
    expect(mcfRowView(row(), NOW).steps).toHaveLength(5)
  })

  it('the newest Amazon read among the rows', () => {
    expect(newestRead([{ lastSyncedAt: null }, { lastSyncedAt: '2026-12-11T09:00:00Z' }, { lastSyncedAt: '2026-12-11T10:00:00Z' }])).toBe('2026-12-11T10:00:00Z')
    expect(newestRead([{ lastSyncedAt: null }])).toBeNull()
  })
})

describe('the toolbar filters (R-V10)', () => {
  const view = (id: string, channel: string, at: string, sku = 'SKU-1'): McfRowView => ({
    id, orderId: id, orderNumber: `#${id}`, channel, market: null, chmk: channel, buyer: `Buyer ${id}`, prime: false, business: false,
    lines: [{ sku, qty: 1 }], status: { label: 'Planning', tone: 'info', code: 'PLANNING', sub: '' }, steps: [], tracked: false,
    created: '', createdAt: at, ref: `MCF-${id}`, trackingText: 'No tracking yet', canCancel: true, confirmLine: '',
  }) as McfRowView
  const rows = [view('1', 'SHOPIFY', '2026-12-10T10:00:00Z'), view('2', 'EBAY', '2026-12-12T10:00:00Z', 'GALE-JKT'), view('3', 'SHOPIFY', '2026-12-11T10:00:00Z')]

  it('reads and writes the address, keeping other keys; Newest is the default and left out', () => {
    expect(parseMcfFilters('tab=all&q=gale&channel=SHOPIFY,EBAY&sort=oldest')).toEqual({ q: 'gale', channel: ['SHOPIFY', 'EBAY'], sort: 'oldest' })
    expect(parseMcfFilters('')).toEqual({ q: '', channel: [], sort: 'newest' })
    expect(withMcfFilters('tab=all', { q: ' gale ', channel: ['EBAY'], sort: 'newest' })).toBe('?tab=all&q=gale&channel=EBAY')
    expect(withMcfFilters('q=x&sort=oldest', { q: '', channel: [], sort: 'newest' })).toBe('')
  })

  it('filters by channel and search, sorts by created, counts what is on', () => {
    expect(filterMcfRows(rows, { q: '', channel: [], sort: 'newest' }).map((r) => r.id)).toEqual(['2', '3', '1'])
    expect(filterMcfRows(rows, { q: '', channel: ['SHOPIFY'], sort: 'oldest' }).map((r) => r.id)).toEqual(['1', '3'])
    expect(filterMcfRows(rows, { q: 'gale', channel: [], sort: 'newest' }).map((r) => r.id)).toEqual(['2'])
    expect(mcfFiltersOn({ q: 'x', channel: ['EBAY'], sort: 'oldest' })).toBe(2)
    expect(channelOptions(rows)).toEqual([{ value: 'EBAY', label: 'eBay', count: 1 }, { value: 'SHOPIFY', label: 'Shopify', count: 2 }])
    expect(MCF_SORT_OPTIONS[0].short).toBe('Newest ↓')
  })
})
