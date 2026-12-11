import { describe, expect, it } from 'vitest'
import {
  DEFAULT_PARAMS, canTick, carrierWords, clearFilters, countWords, emptyWords, filtersOn, keyHints, linesOf, missingQuery,
  missingRowView, modeTags, oldBeforeOf, oldPendingQuery, parseTrackingParams, pressTile, rateLimitNotices, retryConfirm,
  retryResult, rowTickable, sendConfirm, sendMissingResult, switchOffNotices, switchTab, tabColumnHeader, tabCount,
  tilePressed, uploadRowView, uploadsQuery, withTrackingParams, type MissingRow, type UploadRow,
  DETAIL_TABS, FIX_CARRIER_HELD, cardLastLine, detailIds, sendingToWords, tileTitle, tileValue, tilesFor, uploadDetailView,
} from './trackingModel'
import { whenWords } from '../../_lib/whenWords'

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
    expect(p).toEqual({ tab: 'pending', channel: ['EBAY', 'ETSY'], from: '2026-12-01', to: '', q: '13-1', page: 2, pageSize: 100, old: true, today: false, upload: 'u1' })
    expect(parseTrackingParams('tab=nope&page=-1&pageSize=7').tab).toBe('failed')
    // The tile belongs to Pending.
    expect(parseTrackingParams('tab=failed&old=1').old).toBe(false)
  })

  it('writes its own keys and keeps the order popup\'s', () => {
    const state = { ...DEFAULT_PARAMS, tab: 'missing' as const, channel: ['EBAY'], q: 'x' }
    expect(withTrackingParams('order=o1&parcel=p1&tab=sent&page=3', state)).toBe('?order=o1&parcel=p1&tab=missing&channel=EBAY&q=x')
    expect(withTrackingParams('', DEFAULT_PARAMS)).toBe('')
    // Round trip.
    const full = { tab: 'pending' as const, channel: ['ETSY'], from: '2026-12-01', to: '2026-12-09', q: 'a', page: 2, pageSize: 200, old: true, today: false, upload: 'u' }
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
    expect(Object.fromEntries(new URLSearchParams(oldPendingQuery(DEFAULT_PARAMS, before)))).toEqual({ status: 'PENDING,IN_FLIGHT', to: before, page: '1', pageSize: '1' })
    // The same filters as the list the press opens: the count and the list agree.
    const filtered = { ...DEFAULT_PARAMS, tab: 'failed' as const, channel: ['EBAY'], q: 'abc', from: '2026-12-01', page: 3 }
    const countQ = new URLSearchParams(oldPendingQuery(filtered, before))
    const listQ = new URLSearchParams(uploadsQuery(pressTile('old', filtered), before))
    for (const key of ['status', 'channel', 'search', 'from', 'to']) expect(countQ.get(key), key).toBe(listQ.get(key))
    expect(countQ.get('pageSize')).toBe('1')
    // A user "to" earlier than the cut-off wins in both.
    const early = { ...filtered, to: '2020-01-01' }
    expect(new URLSearchParams(oldPendingQuery(early, before)).get('to')).toBe(new URLSearchParams(uploadsQuery(pressTile('old', early), before)).get('to'))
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

  it('Sent today toggles its filter on Sent; the query asks for sentFrom=today; the address keeps it on Sent only', () => {
    const on = pressTile('today', DEFAULT_PARAMS)
    expect(on).toMatchObject({ tab: 'sent', today: true, old: false })
    expect(tilePressed('today', on)).toBe(true)
    expect(tilePressed('today', { ...DEFAULT_PARAMS, tab: 'sent' })).toBe(false)
    expect(new URLSearchParams(uploadsQuery(on, null)).get('sentFrom')).toBe('today')
    expect(new URLSearchParams(uploadsQuery({ ...on, today: false }, null)).get('sentFrom')).toBeNull()
    expect(withTrackingParams('', on)).toBe('?tab=sent&today=1')
    expect(parseTrackingParams('?tab=sent&today=1').today).toBe(true)
    expect(parseTrackingParams('?tab=failed&today=1').today).toBe(false)
    expect(pressTile('today', on).today).toBe(false)
    expect(switchTab(on, 'failed').today).toBe(false)
    expect(filtersOn(on)).toBe(1)
    expect(clearFilters(on).today).toBe(false)
    expect(countWords('sent', 3, false, true)).toBe('3 uploads · accepted today')
  })
})

describe('row words', () => {
  it('a failed upload: the board O23 row', () => {
    const v = uploadRowView(upload(), 'failed', NOW)
    expect(v.orderNumber).toBe('13-11901-88730')
    expect(v.orderSub).toBe('eBay · Carla Esposito')
    expect(v.carrier).toBe('Sendcloud · BRT Express')
    expect(v.status).toEqual({ label: 'Failed', tone: 'danger', sub: '3 of 8 tries' })
    expect(v.a).toEqual({ text: 'eBay refused the carrier name: "BRT Express" is not on its list', sub: 'next try Today 10:40 · last Today 10:00' })
    expect(v.lines).toEqual([{ sku: 'GALE-JKT-BLK-M', title: 'GALE Touring Jacket', variant: 'Black · M', qty: 1, image: null }])
    expect([v.channel, v.market]).toEqual(['EBAY', 'IT'])
    expect(v).toMatchObject({ canRetry: true, canSend: false, hasDetails: true, etsy: false })
    expect(v.confirmLine).toBe('13-11901-88730 · eBay · Sendcloud · BRT Express · 00009921447233')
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

  it('the parcel lines take the shared OrderLine shape', () => {
    expect(linesOf([
      { sku: 'A', quantity: 2, title: null, variant: null, thumbnailUrl: 'x.jpg' },
      { sku: 'B', quantity: 1, title: 'B', variant: null, thumbnailUrl: null },
    ])).toEqual([
      { sku: 'A', title: null, variant: null, qty: 2, image: 'x.jpg' },
      { sku: 'B', title: 'B', variant: null, qty: 1, image: null },
    ])
    expect(linesOf([])).toEqual([])
    expect(linesOf(undefined)).toEqual([])
  })

  it('a missing shipment', () => {
    const v = missingRowView(missing(), NOW)
    expect(v.status).toEqual({ label: 'Not sent', tone: 'warning', sub: 'Delivered · no upload' })
    expect(v.a).toEqual({ text: 'Mon 7 Dec 17:20', sub: 'shipped, no upload row' })
    expect(v.carrier).toBe('Manual carrier · PostNL')
    expect(v.orderSub).toBe('Shopify')
    expect(v).toMatchObject({ canSend: true, canRetry: false, hasDetails: false, lines: [] })
  })

  it('eBay shows no market (outboundWords): EBAY-GLOBAL carries no site', () => {
    expect(uploadRowView(upload({ marketplace: 'EBAY-GLOBAL' }), 'failed', NOW).orderSub).toBe('eBay · Carla Esposito')
    // No stored field holds an eBay site (lead ruling 2026-12-10): even a stored 'IT' is not shown.
    expect(uploadRowView(upload({ marketplace: 'IT' }), 'failed', NOW).orderSub).toBe('eBay · Carla Esposito')
    expect(uploadRowView(upload({ channel: 'AMAZON', marketplace: 'IT' }), 'failed', NOW).chmk).toBe('Amazon IT')
  })

  it('carrier words use what Nexus knows', () => {
    expect(carrierWords({ carrierCode: 'AMAZON_BUY_SHIPPING', trackingCarrier: 'Poste', serviceName: 'Poste Italiane Crono' })).toBe('Amazon Buy Shipping · Poste Italiane Crono')
    expect(carrierWords({ carrierCode: null, trackingCarrier: null, serviceName: null })).toBe('No carrier')
  })

  it('dates: today, another day', () => {
    expect(whenWords(at(10, 9, 5), { now: NOW })).toBe('Today 09:05')
    expect(whenWords(at(6, 15, 40), { now: NOW })).toBe('Sun 6 Dec 15:40')
    expect(whenWords(null, { now: NOW })).toBe('—')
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

  it('on a phone the notice is short: no switch name to break mid-word, the list stays near the top', () => {
    const [phone] = switchOffNotices(mode, true)
    expect(phone).toEqual({
      tone: 'warning', title: 'Etsy: nothing is sent on this server',
      description: 'The Etsy ship confirmation switch is off. Etsy tries wait until it is on or the tries run out.',
    })
    expect(phone.description).not.toContain('NEXUS_')
  })

  it('rate-limited rows give one notice per channel with the earliest next try', () => {
    const rows = [
      upload({ status: 'PENDING', lastErrorCode: 'RATE_LIMITED_LOCAL', nextAttemptAt: at(10, 10, 52) }),
      upload({ id: 'b', status: 'PENDING', lastErrorCode: 'RATE_LIMITED_LOCAL', nextAttemptAt: at(10, 10, 40) }),
      upload({ id: 'c' }),
    ]
    expect(rateLimitNotices(rows, NOW)).toEqual([{
      tone: 'warning', title: 'Nexus kept to the eBay rate limit',
      description: "Nothing was sent and no try was counted. The next try is at today 10:40; the job keeps to each account's limit.",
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

describe('the tiles: Sent today (ov2/api-tracking-reads)', () => {
  const counts = { pending: 1, inFlight: 0, failed: 1, dead: 1, sent: 3, missing: 2 }

  it('desktop draws three tiles, the phone the first two (as drawn)', () => {
    expect(tilesFor(false).map((t) => t.label)).toEqual(['Failed', 'Pending > 24 h', 'Sent today'])
    expect(tilesFor(true).map((t) => t.label)).toEqual(['Failed', 'Pending > 24 h'])
    // Sent today has no dot.
    expect(tilesFor(false)[2].accent).toBeUndefined()
  })

  it('Sent today reads counts.sentToday; no number when the API does not serve it', () => {
    expect(tileValue('today', { ...counts, sentToday: 4 }, null)).toBe(4)
    expect(tileValue('today', { ...counts, sentToday: 0 }, null)).toBe(0)
    expect(tileValue('today', counts, null)).toBeNull()
    expect(tileValue('today', null, null)).toBeNull()
    expect(tileValue('failed', counts, 7)).toBe(2)
    expect(tileValue('old', counts, 7)).toBe(7)
  })

  it('a press opens the Sent tab and never claims a "today" filter it cannot apply', () => {
    const s = pressTile('today', { ...DEFAULT_PARAMS, tab: 'pending', old: true, page: 3 })
    expect(s).toMatchObject({ tab: 'sent', old: false, page: 1 })
    expect(tilePressed('today', s)).toBe(true)
    expect(tileTitle('today', false)).toBe('Show the uploads the channels accepted today')
    expect(tileTitle('today', true)).toBe('Show every sent upload')
  })
})

describe('missing rows carry the buyer, the line and the tags (ov2/api-tracking-reads)', () => {
  it('shows them like an upload row', () => {
    const v = missingRowView(missing({
      customerName: 'Sven Jansen', fulfilment: 'Own warehouse', isPrime: false, isBusinessOrder: true,
      items: [{ sku: 'AIREON-PNT-GRY-32', quantity: 1, title: 'AIREON Rain Trousers', variant: 'Grey · 32', thumbnailUrl: null }],
    }), NOW)
    expect(v.orderSub).toBe('Shopify · Sven Jansen')
    expect(v.fulfilment).toBe('Own warehouse')
    expect(v.business).toBe(true)
    expect(v.lines).toEqual([{ sku: 'AIREON-PNT-GRY-32', title: 'AIREON Rain Trousers', variant: 'Grey · 32', qty: 1, image: null }])
    expect([v.channel, v.market]).toEqual(['SHOPIFY', null])
  })

  it('an older answer without them: no buyer, no line, no tags (never a guess)', () => {
    const v = missingRowView(missing(), NOW)
    expect(v.orderSub).toBe('Shopify')
    expect(v.lines).toEqual([])
    expect([v.fulfilment, v.prime, v.business]).toEqual([null, false, false])
  })
})

describe('phone card words (board O23TrackingFailedPhone)', () => {
  it('the last line is the tab column, then the tries', () => {
    expect(cardLastLine(uploadRowView(upload(), 'failed', NOW))).toBe('eBay refused the carrier name: "BRT Express" is not on its list · 3 / 8')
    expect(cardLastLine(uploadRowView(upload({ status: 'SUCCESS', sentAt: at(10, 9, 44), attemptCount: 1 }), 'sent', NOW))).toBe('Today 09:44 · 1 / 8')
    // A missing shipment has no tries.
    expect(cardLastLine(missingRowView(missing(), NOW))).toBe('Mon 7 Dec 17:20')
  })

  it('the card keeps every line for OrderLine', () => {
    const two = upload({ items: [
      { sku: 'XAVIA-GLV-RED-S', quantity: 1, title: 'XAVIA Summer Gloves', variant: 'Red · S', thumbnailUrl: null },
      { sku: 'AIREON-VEST-YEL-L', quantity: 1, title: 'AIREON Hi-Vis Vest', variant: 'Yellow · L', thumbnailUrl: null },
    ] })
    expect(uploadRowView(two, 'sent', NOW).lines.map((l) => l.sku)).toEqual(['XAVIA-GLV-RED-S', 'AIREON-VEST-YEL-L'])
    expect(uploadRowView(upload(), 'failed', NOW).chmk).toBe('eBay')
  })
})

describe('the upload detail (board O24bTrackingDetail)', () => {
  const mode = { AMAZON: 'live', EBAY: 'live', SHOPIFY: 'off: nothing is sent (NEXUS_ENABLE_SHOPIFY_FULFILLMENT)', ETSY: 'dry run (no key)' }

  it('a failed eBay upload: title, sub, tags, the error with its code, the held carrier fix, Retry', () => {
    const d = uploadDetailView(upload(), mode, NOW)
    expect(d.title).toBe('Tracking upload · 13-11901-88730')
    expect(d.subtitle).toBe('eBay · Sendcloud BRT Express')
    expect(d.status).toEqual({ label: 'Failed', tone: 'danger' })
    expect(d.fulfilment).toBe('Own warehouse')
    // FBM is Amazon's word; an order of another channel we ship is "Own warehouse" (outboundWords).
    expect(uploadDetailView(upload({ channel: 'AMAZON', marketplace: 'DE', fulfilment: 'FBM' }), mode, NOW).fulfilment).toBe('FBM')
    expect(uploadDetailView(upload({ channel: 'SHOPIFY', marketplace: null, fulfilment: 'Shopify' }), mode, NOW).fulfilment).toBe('Own warehouse')
    expect(d.error).toEqual({ title: 'Last error from eBay', text: 'eBay refused the carrier name: "BRT Express" is not on its list (code CARRIER)' })
    expect(d.stopped).toBeNull()
    expect(d.canRetry && d.canFix).toBe(true)
    expect(FIX_CARRIER_HELD).toBe('Coming later: a shipped parcel keeps its carrier. Settings › Carriers maps carrier names per channel.')
  })

  it('the Upload and Parcel cards', () => {
    const d = uploadDetailView(upload(), mode, NOW)
    expect(d.attempts).toBe('3 of 8')
    expect(d.sendingTo).toEqual({ label: 'Sending to eBay', value: 'live', tone: 'success' })
    expect([d.lastTry, d.nextTry, d.accepted, d.queued]).toEqual(['Today 10:00', 'Today 10:40', '—', 'Today 08:59'])
    expect(d.orderHint).toBe('eBay · Carla Esposito')
    expect(d.carrier).toBe('Sendcloud · BRT Express')
    expect(d.tracking).toBe('00009921447233')
    expect(d.shipped).toBe('Today 08:58')
    expect(d.backoff).toBe('Each failed try waits longer: 5 minutes, then twice as long each time, at most 12 hours. After 8 tries the upload stops until a person retries it.')
  })

  it('stopped, Etsy, pending, sent', () => {
    const dead = uploadDetailView(upload({ status: 'DEAD_LETTER', attemptCount: 8, nextAttemptAt: null, lastErrorCode: null }), mode, NOW)
    expect(dead.stopped?.title).toBe('Stopped after 8 tries')
    expect(dead.error?.text).toBe('eBay refused the carrier name: "BRT Express" is not on its list')
    expect(dead.status.label).toBe('Stopped')
    expect(dead.nextTry).toBe('—')

    const etsy = uploadDetailView(upload({ channel: 'ETSY', marketplace: null, status: 'PENDING', attemptCount: 0, lastAttemptedAt: null, lastError: null }), mode, NOW)
    expect(etsy.etsy).toBe(true)
    expect(etsy.canRetry || etsy.canFix).toBe(false)
    expect(etsy.error).toBeNull()
    expect(etsy.lastTry).toBe('No try yet')
    expect(etsy.sendingTo).toEqual({ label: 'Sending to Etsy', value: 'dry run', tone: 'warning' })
    expect(etsy.payloadNote).toBe('Nexus stores what it sent and what Etsy answered for each try, but no read serves it to this screen yet.')

    // A pending row's rate-limit note is not an error from the channel.
    const pending = uploadDetailView(upload({ status: 'PENDING', lastError: 'rate limited', lastErrorCode: 'RATE_LIMITED_LOCAL' }), mode, NOW)
    expect(pending.error).toBeNull()

    const sent = uploadDetailView(upload({ status: 'SUCCESS', sentAt: at(10, 9, 44), customerName: null }), null, NOW)
    expect(sent.accepted).toBe('Today 09:44')
    expect(sent.sendingTo).toBeNull()
    expect(sent.orderHint).toBe('eBay')
  })

  it('the Items tab: every line of the parcel', () => {
    const d = uploadDetailView(upload({ items: [
      { sku: 'XAVIA-GLV-RED-S', quantity: 1, title: 'XAVIA Summer Gloves', variant: 'Red · S', thumbnailUrl: 'https://x/a.jpg' },
      { sku: 'AIREON-VEST-YEL-L', quantity: 2, title: null, variant: null, thumbnailUrl: null },
    ] }), mode, NOW)
    expect(d.lines).toEqual([
      { heading: 'XAVIA Summer Gloves · Red · S', sku: 'XAVIA-GLV-RED-S', qty: '× 1', image: 'https://x/a.jpg' },
      { heading: 'AIREON-VEST-YEL-L', sku: 'AIREON-VEST-YEL-L', qty: '× 2', image: null },
    ])
    expect(d.chmk).toBe('eBay')
  })

  it('tabs: Overview · Items · Request and answer (Coming later)', () => {
    expect(DETAIL_TABS.map((t) => [t.label, t.later])).toEqual([['Overview', false], ['Items', false], ['Request and answer', true]])
  })

  it('J / K walk the tab\'s rows on screen in the list\'s order; a missing shipment has no detail', () => {
    const rows = [
      uploadRowView(upload({ id: 'f1' }), 'failed', NOW),
      uploadRowView(upload({ id: 'f2', status: 'DEAD_LETTER' }), 'failed', NOW),
    ]
    expect(detailIds(rows)).toEqual(['f1', 'f2'])
    expect(detailIds([missingRowView(missing(), NOW)])).toEqual([])
  })

  it('"Sending to" reads the channel\'s own mode', () => {
    expect(sendingToWords(mode, 'SHOPIFY')).toEqual({ label: 'Sending to Shopify', value: 'off', tone: 'warning' })
    expect(sendingToWords({}, 'EBAY')).toBeNull()
  })
})
