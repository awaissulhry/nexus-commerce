import { describe, expect, it } from 'vitest'
import {
  DEFAULT_PARAMS, canTick, carrierWords, chmkWords, marketWord, clearFilters, countWords, emptyWords, filtersOn, itemView, keyHints, missingQuery,
  missingRowView, modeTags, oldBeforeOf, oldPendingQuery, parseTrackingParams, pressTile, rateLimitNotices, retryConfirm,
  retryResult, rowTickable, sendConfirm, sendMissingResult, switchOffNotices, switchTab, tabColumnHeader, tabCount,
  tilePressed, uploadRowView, uploadsQuery, whenWords, withTrackingParams, type MissingRow, type UploadRow,
} from './trackingModel'

// Local times: the words are the operator's own clock.
const NOW = new Date(2026, 11, 10, 10, 36).getTime()
const at = (d: number, h: number, m: number) => new Date(2026, 11, d, h, m).toISOString()

const upload = (over: Partial<UploadRow> = {}): UploadRow => ({
  id: 'f1', shipmentId: 's1', orderId: 'o1', channelOrderId: '13-11901-88730', channel: 'EBAY', marketplace: 'IT',
  status: 'FAILED', attemptCount: 3, maxAttempts: 8, nextAttemptAt: at(10, 10, 40), lastAttemptedAt: at(10, 10, 0),
  lastError: 'eBay refused the carrier name: "BRT Express" is not on its list', lastErrorCode: 'CARRIER', trackingNumber: '00009921447233',
  trackingCarrier: 'BRT', carrierCode: 'SENDCLOUD', serviceName: 'BRT Express', shippedAt: at(10, 8, 58), createdAt: at(10, 8, 59),
  sentAt: null, customerName: 'Carla Esposito',
  items: [{ sku: 'GALE-JKT-BLK-M', quantity: 1, title: 'GALE Touring Jacket', variant: 'Black · M', thumbnailUrl: null }],
  fulfilment: 'Own warehouse', isBusinessOrder: false, isPrime: false,
  ...over,
})

const missing = (over: Partial<MissingRow> = {}): MissingRow => ({
  shipmentId: 'sh1', orderId: 'o9', channelOrderId: '#4446', channel: 'SHOPIFY', marketplace: null, shipmentStatus: 'DELIVERED',
  trackingNumber: '3SNXPL0091884', trackingCarrier: 'PostNL', carrierCode: 'MANUAL', serviceName: null, shippedAt: at(7, 17, 20),
  createdAt: at(7, 17, 0),
  ...over,
})

describe('the address', () => {
  it('reads the defaults from an empty query', () => {
    expect(parseTrackingParams('')).toEqual(DEFAULT_PARAMS)
  })

  it('reads every key and drops malformed values', () => {
    const p = parseTrackingParams('?tab=pending&channel=etsy,EBAY,woo&from=2026-12-01&to=bad&q=%2013-1%20&page=2&pageSize=100&old=1&upload=u1')
    expect(p).toEqual({ tab: 'pending', channel: ['EBAY', 'ETSY'], from: '2026-12-01', to: '', q: '13-1', page: 2, pageSize: 100, old: true, upload: 'u1' })
    expect(parseTrackingParams('tab=nope&page=-1&pageSize=7').tab).toBe('failed')
    // The tile belongs to Pending.
    expect(parseTrackingParams('tab=failed&old=1').old).toBe(false)
  })

  it('writes its own keys and keeps the order popup\'s', () => {
    const state = { ...DEFAULT_PARAMS, tab: 'missing' as const, channel: ['EBAY'], q: 'x' }
    expect(withTrackingParams('order=o1&parcel=p1&tab=sent&page=3', state)).toBe('?order=o1&parcel=p1&tab=missing&channel=EBAY&q=x')
    expect(withTrackingParams('', DEFAULT_PARAMS)).toBe('')
    // Round trip.
    const full = { tab: 'pending' as const, channel: ['ETSY'], from: '2026-12-01', to: '2026-12-09', q: 'a', page: 2, pageSize: 200, old: true, upload: 'u' }
    expect(parseTrackingParams(withTrackingParams('', full))).toEqual(full)
  })

  it('a tab switch resets the page, the tile and the detail; Clear keeps the tab', () => {
    const s = { ...DEFAULT_PARAMS, tab: 'pending' as const, page: 3, old: true, upload: 'u', channel: ['EBAY'], q: 'x', from: '2026-12-01' }
    expect(switchTab(s, 'sent')).toMatchObject({ tab: 'sent', page: 1, old: false, upload: null, channel: ['EBAY'] })
    expect(clearFilters(s)).toMatchObject({ tab: 'pending', channel: [], q: '', from: '', old: false, page: 1 })
    expect(filtersOn(s)).toBe(4)
    expect(filtersOn(DEFAULT_PARAMS)).toBe(0)
  })
})

describe('API queries', () => {
  it('an upload tab reads its statuses and page', () => {
    const q = new URLSearchParams(uploadsQuery({ ...DEFAULT_PARAMS, channel: ['EBAY', 'ETSY'], q: '13-', page: 2 }, null))
    expect(Object.fromEntries(q)).toEqual({ channel: 'EBAY,ETSY', search: '13-', status: 'FAILED,DEAD_LETTER', page: '2', pageSize: '50' })
  })

  it('Missing reads one upload row (counts + mode) and its own list', () => {
    const s = { ...DEFAULT_PARAMS, tab: 'missing' as const, from: '2026-12-01' }
    const up = new URLSearchParams(uploadsQuery(s, null))
    expect(up.get('status')).toBeNull()
    expect(up.get('pageSize')).toBe('1')
    const m = new URLSearchParams(missingQuery(s))
    expect(m.get('from')).toBe(new Date(2026, 11, 1).toISOString())
    expect(m.get('page')).toBe('1')
  })

  it('"Pending > 24 h" narrows the Pending read to queued before now − 24 h', () => {
    const before = oldBeforeOf(NOW)
    expect(before).toBe(new Date(2026, 11, 9, 10, 36).toISOString())
    const q = new URLSearchParams(uploadsQuery({ ...DEFAULT_PARAMS, tab: 'pending', old: true }, before))
    expect(q.get('status')).toBe('PENDING,IN_FLIGHT')
    expect(q.get('to')).toBe(before)
    expect(Object.fromEntries(new URLSearchParams(oldPendingQuery(DEFAULT_PARAMS, before)))).toEqual({ status: 'PENDING,IN_FLIGHT', to: before, pageSize: '1' })
  })
})

describe('tabs and tiles', () => {
  const counts = { pending: 1, inFlight: 1, failed: 1, dead: 1, sent: 3, missing: 2 }
  it('counts per tab; none while unread', () => {
    expect(['failed', 'pending', 'sent', 'missing'].map((t) => tabCount(counts, t as never))).toEqual([2, 2, 3, 2])
    expect(tabCount(null, 'failed')).toBeNull()
  })

  it('a tile press opens its tab; Pending > 24 h toggles its filter', () => {
    const on = pressTile('old', DEFAULT_PARAMS)
    expect(on).toMatchObject({ tab: 'pending', old: true })
    expect(tilePressed('old', on)).toBe(true)
    expect(tilePressed('failed', on)).toBe(false)
    expect(pressTile('old', on).old).toBe(false)
    expect(pressTile('failed', on)).toMatchObject({ tab: 'failed', old: false })
    expect(tilePressed('failed', DEFAULT_PARAMS)).toBe(true)
  })
})

describe('row words', () => {
  it('a failed upload: the board O23 row', () => {
    const v = uploadRowView(upload(), 'failed', NOW)
    expect(v.orderNumber).toBe('13-11901-88730')
    expect(v.orderSub).toBe('eBay IT · Carla Esposito')
    expect(v.carrier).toBe('Sendcloud · BRT Express')
    expect(v.status).toEqual({ label: 'Failed', tone: 'danger', sub: '3 of 8 tries' })
    expect(v.a).toEqual({ text: 'eBay refused the carrier name: "BRT Express" is not on its list', sub: 'next try Today 10:40 · last Today 10:00' })
    expect(v.item).toEqual({ title: 'GALE Touring Jacket', sku: 'GALE-JKT-BLK-M', rest: ' · Black · M · × 1', image: null })
    expect(v).toMatchObject({ canRetry: true, canSend: false, hasDetails: true, etsy: false })
    expect(v.confirmLine).toBe('13-11901-88730 · eBay IT · Sendcloud · BRT Express · 00009921447233')
  })

  it('a stopped upload has no more tries', () => {
    const v = uploadRowView(upload({ status: 'DEAD_LETTER', attemptCount: 8, nextAttemptAt: null, lastAttemptedAt: at(7, 19, 10) }), 'failed', NOW)
    expect(v.status.label).toBe('Stopped')
    expect(v.a.sub).toBe('no more tries · last Mon 7 Dec 19:10')
  })

  it('a sent upload shows when the channel accepted it', () => {
    const v = uploadRowView(upload({ status: 'SUCCESS', sentAt: at(8, 16, 15), createdAt: at(8, 16, 12), channel: 'ETSY', marketplace: null }), 'sent', NOW)
    expect(v.status).toMatchObject({ label: 'Sent', tone: 'success' })
    expect(v.a).toEqual({ text: 'Tue 8 Dec 16:15', sub: 'queued Tue 8 Dec 16:12' })
    expect(v.etsy).toBe(true)
    expect(v.canRetry).toBe(false)
  })

  it('two items: the first and "+1 more"', () => {
    expect(itemView([
      { sku: 'A', quantity: 2, title: null, variant: null, thumbnailUrl: 'x.jpg' },
      { sku: 'B', quantity: 1, title: 'B', variant: null, thumbnailUrl: null },
    ])).toEqual({ title: 'A', sku: 'A', rest: ' · × 2 · +1 more', image: 'x.jpg' })
    expect(itemView([])).toBeNull()
  })

  it('a missing shipment', () => {
    const v = missingRowView(missing(), NOW)
    expect(v.status).toEqual({ label: 'Not sent', tone: 'warning', sub: 'Delivered · no upload' })
    expect(v.a).toEqual({ text: 'Mon 7 Dec 17:20', sub: 'shipped, no upload row' })
    expect(v.carrier).toBe('Manual carrier · PostNL')
    expect(v.orderSub).toBe('Shopify')
    expect(v).toMatchObject({ canSend: true, canRetry: false, hasDetails: false, item: null })
  })

  it('a market is a country code; eBay\'s EBAY-GLOBAL is left out', () => {
    expect(uploadRowView(upload({ marketplace: 'EBAY-GLOBAL' }), 'failed', NOW).orderSub).toBe('eBay · Carla Esposito')
    expect(chmkWords('AMAZON', 'IT')).toBe('Amazon IT')
    expect(marketWord(null)).toBeNull()
  })

  it('carrier words use what Nexus knows', () => {
    expect(carrierWords({ carrierCode: 'AMAZON_BUY_SHIPPING', trackingCarrier: 'Poste', serviceName: 'Poste Italiane Crono' })).toBe('Amazon Buy Shipping · Poste Italiane Crono')
    expect(carrierWords({ carrierCode: null, trackingCarrier: null, serviceName: null })).toBe('No carrier')
  })

  it('dates: today, another day', () => {
    expect(whenWords(at(10, 9, 5), NOW)).toBe('Today 09:05')
    expect(whenWords(at(6, 15, 40), NOW)).toBe('Sun 6 Dec 15:40')
    expect(whenWords(null, NOW)).toBe('')
  })

  it('headers per tab', () => {
    expect(['failed', 'pending', 'sent', 'missing'].map((t) => tabColumnHeader(t as never))).toEqual(['Last error', 'Note', 'Sent at', 'Shipped'])
  })
})

describe('selection', () => {
  it('ticks on Failed (retryable rows) and Missing only', () => {
    expect([canTick('failed'), canTick('pending'), canTick('sent'), canTick('missing')]).toEqual([true, false, false, true])
    expect(rowTickable(uploadRowView(upload(), 'failed', NOW), 'failed')).toBe(true)
    expect(rowTickable(uploadRowView(upload({ status: 'PENDING' }), 'failed', NOW), 'failed')).toBe(false)
    expect(rowTickable(missingRowView(missing(), NOW), 'missing')).toBe(true)
    expect(rowTickable(uploadRowView(upload({ status: 'SUCCESS' }), 'sent', NOW), 'sent')).toBe(false)
  })
})

describe('confirms and results', () => {
  it('Retry asks once with the count', () => {
    const rows = [uploadRowView(upload(), 'failed', NOW), uploadRowView(upload({ id: 'f2', channel: 'ETSY', marketplace: null }), 'failed', NOW)]
    const c = retryConfirm(rows)
    expect(c.title).toBe('Retry 2 uploads?')
    expect(c.confirm).toBe('Retry 2')
    expect(c.asides[0]).toMatch(/^Etsy keeps the first tracking number/)
    expect(c.asides).toHaveLength(2)
    expect(retryConfirm(rows.slice(0, 1)).title).toBe('Retry 1 upload?')
  })

  it('Send asks once with the count', () => {
    const c = sendConfirm([missingRowView(missing(), NOW), missingRowView(missing({ shipmentId: 'sh2' }), NOW)])
    expect(c.title).toBe('Send tracking for 2 shipments?')
    expect(c.confirm).toBe('Send 2')
    expect(c.lines[0]).toBe('#4446 · Shopify · Manual carrier · PostNL · 3SNXPL0091884')
  })

  it('the retry answer in words, skips included', () => {
    expect(retryResult({ requeued: 2, skipped: [] })).toEqual({
      tone: 'success', title: '2 uploads queued again',
      description: 'The paced job sends them within 2 minutes, a few per channel account at a time. Tries count again from 0.',
    })
    expect(retryResult({ requeued: 1, skipped: [{ id: 'x', reason: 'NOT_RETRYABLE_PENDING' }] }).description).toMatch(/sends it .* Skipped 1: not failed or stopped\.$/)
    expect(retryResult({ requeued: 0, skipped: [{ id: 'x', reason: 'ALREADY_QUEUED' }, { id: 'y', reason: 'NOT_FOUND' }] })).toEqual({
      tone: 'warning', title: 'No upload was queued again',
      description: 'Skipped 2: another upload of the parcel is already queued (1); not found (1).',
    })
  })

  it('the send answer in words', () => {
    expect(sendMissingResult({ queued: 1, results: [{ shipmentId: 'a', queued: true }, { shipmentId: 'b', queued: false, reason: 'its tracking upload is already queued or sent' }] })).toEqual({
      tone: 'success', title: '1 tracking number queued for the channel',
      description: 'They show in Pending until the channel accepts them. Skipped 1: its tracking upload is already queued or sent.',
    })
  })
})

describe('notices and the mode strip', () => {
  const mode = { AMAZON: 'live', EBAY: 'dry run (NEXUS_ENABLE_EBAY_SHIP_CONFIRM off)', SHOPIFY: 'live', ETSY: 'off: nothing is sent (NEXUS_ENABLE_ETSY_SHIP_CONFIRM)' }
  it('one tag per channel, in the board order', () => {
    expect(modeTags(mode).map((t) => [t.label, t.tone])).toEqual([
      ['Amazon · live', 'success'], ['eBay · dry run', 'warning'], ['Shopify · live', 'success'], ['Etsy · off', 'warning'],
    ])
    expect(modeTags(null)).toEqual([])
  })

  it('a switched-off channel gets the O23b notice', () => {
    expect(switchOffNotices(mode)).toEqual([{
      tone: 'warning', title: 'Etsy: nothing is sent on this server',
      description: 'The Etsy ship confirmation switch is off (NEXUS_ENABLE_ETSY_SHIP_CONFIRM). Each Etsy try fails with “Nothing was sent” and waits longer, until the switch is on or the tries run out.',
    }])
  })

  it('rate-limited rows give one notice per channel with the earliest next try', () => {
    const rows = [
      upload({ status: 'PENDING', lastErrorCode: 'RATE_LIMITED_LOCAL', nextAttemptAt: at(10, 10, 52) }),
      upload({ id: 'b', status: 'PENDING', lastErrorCode: 'RATE_LIMITED_LOCAL', nextAttemptAt: at(10, 10, 40) }),
      upload({ id: 'c' }),
    ]
    expect(rateLimitNotices(rows, NOW)).toEqual([{
      tone: 'warning', title: 'Nexus kept to the eBay rate limit',
      description: "Nothing was sent and no try was counted. The next try is at 10:40; the job keeps to each account's limit.",
    }])
  })
})

describe('words of the list', () => {
  it('counts, empty states, keys', () => {
    expect(countWords('failed', 2, false)).toBe('2 uploads')
    expect(countWords('pending', 1, true)).toBe('1 upload · pending more than 24 h')
    expect(countWords('missing', 2, false)).toBe('2 shipments')
    expect(emptyWords('failed')).toEqual({ title: 'No failed uploads', message: 'Every tracking number reached its channel.' })
    expect(emptyWords('missing').title).toBe('Nothing missing')
    const words = (tab: never) => keyHints(tab).filter((h) => !h.disabled).map((h) => `${h.keyLabel} ${h.label}`).join(' · ')
    expect(`Keys: ${words('failed' as never)}`).toBe('Keys: / Search · j Next row · k Previous row · x Tick the row · Enter Open the details · r Retry · 1–4 Tabs · Esc Clear the ticks')
    expect(words('sent' as never)).toBe('/ Search · j Next row · k Previous row · Enter Open the details · 1–4 Tabs')
  })
})
