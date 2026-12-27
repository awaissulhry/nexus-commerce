import { describe, expect, it } from 'vitest'
import {
  DEFAULT_PARAMS, canTick, carrierWords, channelCards, clearFilters, countWords, emptyWords, filtersOn, keyHints, linesOf, missingQuery,
  missingRowView, modeTags, parseTrackingParams, pressChannel, rateLimitNotices, retryConfirm,
  OFF_NO_TRY, retryResult, rowTickable, sendConfirm, sendMissingResult, switchTab, tabColumnHeader, tabCount, triesView,
  uploadRowView, uploadsQuery, withTrackingParams, type MissingRow, type UploadRow,
  DETAIL_TABS, FIX_CARRIER_HELD, cardLastLine, detailIds, sendingToWords, uploadDetailView,
} from './trackingModel'
import { whenWords } from '../../../_lib/whenWords'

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
    const p = parseTrackingParams('?tab=pending&channel=etsy,EBAY,woo&from=2026-12-01&to=bad&q=%2013-1%20&page=2&pageSize=100&upload=u1')
    expect(p).toEqual({ tab: 'pending', channel: ['EBAY', 'ETSY'], from: '2026-12-01', to: '', q: '13-1', page: 2, pageSize: 100, upload: 'u1' })
    expect(parseTrackingParams('tab=nope&page=-1&pageSize=7').tab).toBe('failed')
  })

  it('writes its own keys and keeps the order popup\'s', () => {
    const state = { ...DEFAULT_PARAMS, tab: 'missing' as const, channel: ['EBAY'], q: 'x' }
    expect(withTrackingParams('order=o1&parcel=p1&tab=sent&page=3', state)).toBe('?order=o1&parcel=p1&tab=missing&channel=EBAY&q=x')
    expect(withTrackingParams('', DEFAULT_PARAMS)).toBe('')
    // Round trip.
    const full = { tab: 'pending' as const, channel: ['ETSY'], from: '2026-12-01', to: '2026-12-09', q: 'a', page: 2, pageSize: 200, upload: 'u' }
    expect(parseTrackingParams(withTrackingParams('', full))).toEqual(full)
  })

  it('a tab switch resets the page and the detail; Clear keeps the tab', () => {
    const s = { ...DEFAULT_PARAMS, tab: 'pending' as const, page: 3, upload: 'u', channel: ['EBAY'], q: 'x', from: '2026-12-01' }
    expect(switchTab(s, 'sent')).toMatchObject({ tab: 'sent', page: 1, upload: null, channel: ['EBAY'] })
    expect(clearFilters(s)).toMatchObject({ tab: 'pending', channel: [], q: '', from: '', page: 1 })
    expect(filtersOn(s)).toBe(3)
    expect(filtersOn(DEFAULT_PARAMS)).toBe(0)
  })
})

describe('API queries', () => {
  it('an upload tab reads its statuses and page', () => {
    const q = new URLSearchParams(uploadsQuery({ ...DEFAULT_PARAMS, channel: ['EBAY', 'ETSY'], q: '13-', page: 2 }))
    expect(Object.fromEntries(q)).toEqual({ channel: 'EBAY,ETSY', search: '13-', status: 'FAILED,DEAD_LETTER', page: '2', pageSize: '50' })
  })

  it('Missing reads one upload row (counts + mode) and its own list', () => {
    const s = { ...DEFAULT_PARAMS, tab: 'missing' as const, from: '2026-12-01' }
    const up = new URLSearchParams(uploadsQuery(s))
    expect(up.get('status')).toBeNull()
    expect(up.get('pageSize')).toBe('1')
    const m = new URLSearchParams(missingQuery(s))
    expect(m.get('from')).toBe(new Date(2026, 11, 1).toISOString())
    expect(m.get('page')).toBe('1')
  })

})

describe('tabs and channel presses', () => {
  const counts = { pending: 1, inFlight: 1, failed: 1, dead: 1, sent: 3, missing: 2 }
  it('counts per tab; none while unread', () => {
    expect(['failed', 'pending', 'sent', 'missing'].map((t) => tabCount(counts, t as never))).toEqual([2, 2, 3, 2])
    expect(tabCount(null, 'failed')).toBeNull()
  })

  it('a channel card press shows only its channel; pressed again, every channel', () => {
    const on = pressChannel({ ...DEFAULT_PARAMS, page: 3, channel: ['ETSY', 'EBAY'] }, 'EBAY')
    expect(on).toMatchObject({ channel: ['EBAY'], page: 1 })
    expect(pressChannel(on, 'EBAY').channel).toEqual([])
    expect(pressChannel(on, 'ETSY').channel).toEqual(['ETSY'])
  })
})

describe('row words', () => {
  it('a failed upload: the board O23 row', () => {
    const v = uploadRowView(upload(), 'failed', NOW)
    expect(v.orderNumber).toBe('13-11901-88730')
    expect(v.orderSub).toBe('eBay · Carla Esposito')
    expect(v.carrier).toBe('Sendcloud · BRT Express')
    expect(v.status).toEqual({ label: 'Failed', tone: 'danger', sub: '3 of 8 tries' })
    expect(v.a).toEqual({ text: 'eBay refused the carrier name: "BRT Express" is not on its list', sub: 'last try Today 10:00' })
    // Board O23 Status cell: 3 of 8 dots, the next try as a countdown (4 min), the last try in the tooltip.
    expect(v.tries).toEqual({
      used: 3, max: 8, gaveUp: false, tone: 'neutral', text: '3 of 8 tries', countdownTo: at(10, 10, 40), sub: null, tip: 'Last try Today 10:00',
    })
    expect(v.lines).toEqual([{ sku: 'GALE-JKT-BLK-M', title: 'GALE Touring Jacket', variant: 'Black · M', qty: 1, image: null }])
    expect([v.channel, v.market]).toEqual(['EBAY', 'IT'])
    expect(v).toMatchObject({ canRetry: true, canSend: false, hasDetails: true, etsy: false })
    expect(v.confirmLine).toBe('13-11901-88730 · eBay · Sendcloud · BRT Express · 00009921447233')
  })

  it('a stopped upload has no more tries', () => {
    const v = uploadRowView(upload({ status: 'DEAD_LETTER', attemptCount: 8, nextAttemptAt: null, lastAttemptedAt: at(7, 19, 10) }), 'failed', NOW)
    expect(v.status.label).toBe('Stopped')
    expect(v.a.sub).toBe('last try Mon 7 Dec 19:10')
    expect(v.tries).toMatchObject({ used: 8, gaveUp: true, tone: 'bad', text: '8 of 8 tries · gave up', countdownTo: null, sub: '8 of 8 tries, no more' })
  })

  it('a sent upload shows when the channel accepted it', () => {
    const v = uploadRowView(upload({ status: 'SUCCESS', sentAt: at(8, 16, 15), createdAt: at(8, 16, 12), channel: 'ETSY', marketplace: null }), 'sent', NOW)
    expect(v.status).toMatchObject({ label: 'Sent', tone: 'success' })
    expect(v.a).toEqual({ text: 'Tue 8 Dec 16:15', sub: 'queued Tue 8 Dec 16:12' })
    expect(v.etsy).toBe(true)
    expect(v.canRetry).toBe(false)
    expect(v.tries).toMatchObject({ tone: 'good', countdownTo: null, sub: null })
  })

  it('tries: a next try more than an hour off is a time in words; none yet = "No try yet"', () => {
    const t = triesView({ status: 'PENDING', attemptCount: 0, maxAttempts: 8, nextAttemptAt: at(10, 13, 0), lastAttemptedAt: null }, NOW)
    expect(t).toMatchObject({ used: 0, countdownTo: null, sub: 'next try Today 13:00', tip: 'No try yet' })
    // A next try already due is still a countdown (it says "now").
    expect(triesView({ status: 'FAILED', attemptCount: 2, maxAttempts: 8, nextAttemptAt: at(10, 10, 30), lastAttemptedAt: null }, NOW).countdownTo).toBe(at(10, 10, 30))
  })

  it('tries on a channel switched off here: no next try named, "nothing is sent" instead (audit V, honest UI)', () => {
    const off = triesView({ status: 'PENDING', attemptCount: 0, maxAttempts: 8, nextAttemptAt: at(10, 10, 30), lastAttemptedAt: null }, NOW, true)
    expect(off).toMatchObject({ countdownTo: null, sub: OFF_NO_TRY })
    expect(OFF_NO_TRY).toBe('Off · nothing sent here')
    const row = uploadRowView(upload({ channel: 'ETSY', status: 'PENDING' }), 'pending', NOW, { ETSY: 'off: nothing is sent (NEXUS_X)' })
    expect(row.tries?.sub).toBe(OFF_NO_TRY)
    expect(uploadRowView(upload({ channel: 'ETSY', status: 'PENDING' }), 'pending', NOW, { ETSY: 'live' }).tries?.sub).not.toBe(OFF_NO_TRY)
    // A stopped upload keeps its own words.
    expect(triesView({ status: 'DEAD_LETTER', attemptCount: 8, maxAttempts: 8, nextAttemptAt: null, lastAttemptedAt: null }, NOW, true).sub).toBe('8 of 8 tries, no more')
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
    expect(v.a).toEqual({ text: 'Mon 7 Dec 17:20', sub: 'no upload yet' })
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
      description: 'Nexus sends them within 2 minutes. Many go one after the other. The tries count again from 0.',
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
      description: 'They show in Waiting until the channel accepts them. Skipped 1: its tracking upload is already queued or sent.',
    })
  })
})

describe('notices, modes and the channel cards', () => {
  const mode = { AMAZON: 'live', EBAY: 'dry run (NEXUS_ENABLE_EBAY_SHIP_CONFIRM off)', SHOPIFY: 'live', ETSY: 'off: nothing is sent (NEXUS_ENABLE_ETSY_SHIP_CONFIRM)' }
  it('one tag per channel, in the board order', () => {
    expect(modeTags(mode).map((t) => [t.label, t.tone])).toEqual([
      ['Amazon · live', 'success'], ['eBay · dry run', 'warning'], ['Shopify · live', 'success'], ['Etsy · off', 'warning'],
    ])
    expect(modeTags(null)).toEqual([])
  })

  it('the four channel cards (board O23): mode, the bar of what is not zero, the press', () => {
    const byChannel = {
      AMAZON: { pending: 0, inFlight: 0, failed: 0, dead: 0, sent: 1, missing: 0 },
      EBAY: { pending: 0, inFlight: 0, failed: 1, dead: 1, sent: 1, missing: 1 },
      SHOPIFY: { pending: 0, inFlight: 0, failed: 0, dead: 0, sent: 0, missing: 0 },
      ETSY: { pending: 1, inFlight: 0, failed: 0, dead: 0, sent: 1, missing: 0 },
    }
    const cards = channelCards({ countsByChannel: byChannel, mode }, { channel: ['EBAY'], from: '2026-12-01' }, 'ready')
    expect(cards.map((c) => [c.name, c.mode.label, c.state, c.warn, c.off])).toEqual([
      ['Amazon', 'Live', 'bar', false, false], ['eBay', 'Dry run', 'bar', true, false], ['Shopify', 'Live', 'empty', false, false], ['Etsy', 'Off', 'bar', true, true],
    ])
    expect(cards[1].segments.map((g) => [g.label, g.value, g.tone])).toEqual([['Sent', 1, 'good'], ['Failed', 2, 'bad'], ['Missing', 1, 'warn']])
    expect(cards[1].pressed).toBe(true)
    expect(cards[1].pressLabel).toBe('eBay, dry run: 1 sent, 2 failed, 1 missing. Show every channel')
    expect(cards[0].pressLabel).toBe('Amazon, live: 1 sent. Show only Amazon')
    expect(cards[1].barLabel).toBe('eBay uploads since 1 Dec: 1 sent, 2 failed, 1 missing')
    expect(cards[2].emptyWords).toBe('Nothing queued since 1 Dec')
    expect(cards[3].segments.map((g) => g.label)).toEqual(['Sent', 'Waiting'])
    // The switch's words live in the info icon (the banners are gone).
    expect(cards[0].tip).toBeNull()
    expect(cards[1].tip).toBe('eBay: dry run on this server. Each upload is built and logged, nothing reaches eBay.')
    expect(cards[3].tip).toBe('Etsy: nothing is sent on this server. Sending ship confirmations to Etsy is switched off here. Each Etsy try fails with “Nothing was sent” and waits longer, until the switch is on or the tries run out.')
    // R-V4: never a switch's code name in words an operator reads.
    expect(cards.map((c) => c.tip ?? '').join(' ')).not.toMatch(/NEXUS_/)
  })

  it('channel cards: loading, and counts not read (a failed read or an older API) — never a bar from page rows', () => {
    expect(channelCards(null, DEFAULT_PARAMS, 'loading').map((c) => c.state)).toEqual(['loading', 'loading', 'loading', 'loading'])
    const unread = channelCards({ mode }, DEFAULT_PARAMS, 'ready')
    expect(unread.map((c) => c.state)).toEqual(['unread', 'unread', 'unread', 'unread'])
    expect(unread[0].pressLabel).toBe('Amazon, live: counts not read. Show only Amazon')
    expect(channelCards(null, DEFAULT_PARAMS, 'failed')[0]).toMatchObject({ state: 'unread', mode: { label: 'Not read' } })
    expect(channelCards({ mode, countsByChannel: {} }, DEFAULT_PARAMS, 'ready')[2].emptyWords).toBe('Nothing queued')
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
    expect(countWords('failed', 2)).toBe('2 uploads')
    expect(countWords('pending', 1)).toBe('1 upload')
    expect(countWords('missing', 2)).toBe('2 shipments')
    expect(emptyWords('failed')).toEqual({ title: 'No failed uploads', message: 'Every tracking number reached its channel.' })
    expect(emptyWords('missing').title).toBe('Nothing missing')
    // 27 December 2026: 58 parcels were never sent, and the empty first tab said that every number had arrived.
    const counts = { failed: 0, dead: 0, pending: 2, inFlight: 0, sent: 0, missing: 58 } as never
    expect(emptyWords('failed', counts).message).toBe('58 parcels were never sent: open Missing. 2 numbers still wait: open Waiting.')
    expect(emptyWords('pending', { ...(counts as object), failed: 1 } as never).message).toBe('58 parcels were never sent: open Missing. 1 number did not arrive: open Failed.')
    expect(emptyWords('sent', { ...(counts as object), pending: 0, missing: 0 } as never).message).toBe('Every tracking number reached its channel.')
    const words = (tab: never) => keyHints(tab).filter((h) => !h.disabled).map((h) => `${h.keyLabel} ${h.label}`).join(' · ')
    expect(`Keys: ${words('failed' as never)}`).toBe('Keys: / Search · j Next row · k Previous row · x Tick the row · Enter Open the details · r Retry · 1–4 Tabs · Esc Clear the ticks')
    expect(words('sent' as never)).toBe('/ Search · j Next row · k Previous row · Enter Open the details · 1–4 Tabs')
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
  it('the text line is the tab column; the tries follow as dots (row.tries)', () => {
    expect(cardLastLine(uploadRowView(upload(), 'failed', NOW))).toBe('eBay refused the carrier name: "BRT Express" is not on its list')
    expect(cardLastLine(uploadRowView(upload({ status: 'SUCCESS', sentAt: at(10, 9, 44), attemptCount: 1 }), 'sent', NOW))).toBe('Today 09:44')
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
    expect(d.sendingTo).toEqual({ label: 'Sending to eBay', value: 'Live', tone: 'success' })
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
    // Shopify is off on this server: its pending upload names no next try.
    expect(uploadDetailView(upload({ channel: 'SHOPIFY', marketplace: null, status: 'PENDING' }), mode, NOW).nextTry).toBe(OFF_NO_TRY)

    const etsy = uploadDetailView(upload({ channel: 'ETSY', marketplace: null, status: 'PENDING', attemptCount: 0, lastAttemptedAt: null, lastError: null }), mode, NOW)
    expect(etsy.etsy).toBe(true)
    expect(etsy.canRetry || etsy.canFix).toBe(false)
    expect(etsy.error).toBeNull()
    expect(etsy.lastTry).toBe('No try yet')
    expect(etsy.sendingTo).toEqual({ label: 'Sending to Etsy', value: 'Dry run', tone: 'warning' })
    expect(etsy.payloadNote).toBe('Nexus keeps what it sent and what Etsy answered for each try. You cannot see it here yet.')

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
    expect(sendingToWords(mode, 'SHOPIFY')).toEqual({ label: 'Sending to Shopify', value: 'Off', tone: 'warning' })
    expect(sendingToWords({}, 'EBAY')).toBeNull()
  })
})
