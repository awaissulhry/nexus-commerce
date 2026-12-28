/** FBA v3 FW-2 — the Supply story model (boards X02–X04): words, groups, chips, the live list, the states, CSV. */
import { describe, expect, it } from 'vitest'
import {
  AHEAD_HEADING, EMPTY_STORY_LIST, MONEY_HIDDEN, aheadGroup, aheadWhen, chipCount, dayGroups, eventDetail, eventLink, eventTone,
  filterByChip, hereHrefOf, olderButtonWords, readFailedWords, shownWords, storyCsv, storyGroups, storyListReducer, storyState,
  storyUrl, warningBanner, whoWords, withFresh, type SupplyStoryAhead, type SupplyStoryAnswer, type SupplyStoryEvent,
  storyChart,
} from './supplyStoryModel'

const TZ = { timeZone: 'UTC', now: Date.parse('2026-12-14T16:30:00Z') }

const ev = (id: string, at: string, o: Partial<SupplyStoryEvent> = {}): SupplyStoryEvent => ({
  id, at, kind: 'stock.adjustment', page: 'stock', who: null, sentence: `event ${id}`, numbers: {}, href: null, ...o,
})

const EVENTS: SupplyStoryEvent[] = [
  ev('alerts:1', '2026-12-14T16:05:00Z', { kind: 'alert.SUPPLY', page: 'alerts', who: 'system', sentence: 'Alert sent: Out · Both' }),
  ev('buying:2', '2026-12-14T11:10:00Z', { kind: 'po.transitioned', page: 'replenishment', sentence: 'PO-2662: approved → sent', href: '/fulfillment/purchase-orders/po1' }),
  ev('buying:1', '2026-12-14T10:44:00Z', { kind: 'po.created', page: 'replenishment', who: 'Marta', sentence: 'Draft PO-2662 made · 168 units', numbers: { units: 168 }, amountCents: 579_600, href: '/fulfillment/purchase-orders/po1' }),
  ev('stockouts:1:open', '2026-12-14T09:02:00Z', { kind: 'stockout.opened', sentence: 'Out of stock at IT-MAIN', href: '/fulfillment/stock?product=p1' }),
  ev('fba:run:1', '2026-12-14T02:00:00Z', { kind: 'fba.automation', page: 'outbound', who: 'rule', sentence: 'FBA run IT: capped · 0 of 95', numbers: { need: 95, ours: 0 }, href: '/fulfillment/outbound/fba?sku=GALE-JKT-BLK-M' }),
  ev('stock:9', '2026-12-12T08:15:00Z'),
  ev('stock:8', '2026-12-12T07:15:00Z'),
  ev('stock:7', '2026-12-09T17:20:00Z'),
  ev('fba:1:r', '2026-12-04T10:12:00Z', { page: 'outbound', kind: 'fba.plan.confirmed' }),
  ev('fba:1:s', '2026-11-28T15:30:00Z', { page: 'outbound', kind: 'fba.plan.confirmed' }),
  ev('fba:1:b', '2026-11-27T11:05:00Z', { page: 'outbound', kind: 'fba.plan.created' }),
  ev('fba:1:a', '2026-11-26T02:00:00Z', { page: 'outbound', kind: 'fba.plan.created' }),
  ev('inbound:receipt:1', '2026-11-20T14:22:00Z', { page: 'inbound', kind: 'inbound.received', sentence: 'PO-2590 received: 120 · QC passed' }),
]

const AHEAD: SupplyStoryAhead[] = [
  { at: '2026-12-18T00:00:00Z', kind: 'forecast.stockout', page: 'forecast', sentence: 'Out of stock from about 2026-12-18 (forecast): 11 sellable now', numbers: { sellable: 11, forecastUnits: 12 }, etaSource: null, href: null },
  { at: '2026-12-18T09:00:00Z', kind: 'inbound.eta', page: 'inbound', sentence: 'IB-2662-A lands: 60 units', numbers: { units: 60 }, etaSource: 'INBOUND_DATE', href: '/fulfillment/inbound?shipment=s1' },
  { at: '2027-01-18T00:00:00Z', kind: 'po.eta', page: 'replenishment', sentence: 'PO-2662 lands: 108 units (PO date)', numbers: { units: 108 }, etaSource: 'PO_DATE', href: '/fulfillment/purchase-orders/po1' },
  { at: null, kind: 'fba.plans', page: 'outbound', sentence: '40 units in FBA plans on their way to Amazon', numbers: { units: 40 }, etaSource: null, href: '/fulfillment/outbound/fba?sku=GALE-JKT-BLK-M' },
]

const answer = (o: Partial<SupplyStoryAnswer> = {}): SupplyStoryAnswer => ({
  productId: 'p1', sku: 'GALE-JKT-BLK-M', rangeDays: 90, events: EVENTS, nextCursor: null, total: EVENTS.length,
  countsByPage: { replenishment: 2, inbound: 1, stock: 4, outbound: 5, alerts: 1 }, ahead: AHEAD, forecast: 'on', warnings: [],
  generatedAt: '2026-12-14T16:30:00Z', ...o,
})

describe('the reads', () => {
  it('story url carries the range and the cursor', () => {
    expect(storyUrl('p 1', 90)).toBe('/api/fulfillment/supply/p%201/story?range=90')
    expect(storyUrl('p1', 30, 'abc')).toBe('/api/fulfillment/supply/p1/story?range=30&cursor=abc')
  })
})

describe('an event in words', () => {
  it('tones: a stockout is a problem, a capped FBA run needs a look, a sent PO is done, a draft is under way', () => {
    expect(eventTone(EVENTS[3])).toBe('danger')
    expect(eventTone(EVENTS[4])).toBe('warning')
    expect(eventTone(EVENTS[1])).toBe('success')
    expect(eventTone(EVENTS[2])).toBe('info')
    expect(eventTone(ev('x', 'x', { kind: 'stock.adjustment', numbers: { balanceAfter: 0 } }))).toBe('danger')
    expect(eventTone(ev('x', 'x', { kind: 'po.transitioned', sentence: 'PO-1: sent → cancelled' }))).toBe('neutral')
  })

  it('who: a rule, Nexus, Amazon, a name; an id is "A person"', () => {
    expect(whoWords('rule')).toBe('Rule')
    expect(whoWords('system')).toBe('Nexus')
    expect(whoWords('system:amazon-inventory-cron')).toBe('Nexus')
    expect(whoWords('products-next-inventory-editor')).toBe('Nexus')
    expect(whoWords('Anna-Maria Rossi')).toBe('Anna-Maria Rossi')
    expect(whoWords('AMAZON')).toBe('Amazon')
    expect(whoWords('Marta')).toBe('Marta')
    expect(whoWords('clx1a2b3c4d5e6f7g8h9i0j')).toBe('A person')
    expect(whoWords('someone@example.test')).toBe('A person')
    expect(whoWords('user:clx1a2b3c4d5e6f7g8h9i0j')).toBe('A person')
    expect(whoWords(null)).toBeNull()
  })

  it('money with the cost right; "€ hidden" without it (units stay in the sentence)', () => {
    expect(eventDetail(EVENTS[2])).toBe('Marta · €5,796')
    const { amountCents: _gone, ...stripped } = EVENTS[2]
    expect(eventDetail(stripped)).toBe(`Marta · ${MONEY_HIDDEN}`)
    expect(eventDetail(EVENTS[1])).toBeNull()
  })

  it('one link to the record, named for it; none back to the window it is drawn in', () => {
    expect(eventLink(EVENTS[1])).toEqual({ label: 'Open PO-2662', href: '/fulfillment/purchase-orders/po1' })
    expect(eventLink(EVENTS[4])?.label).toBe('Open in Outbound')
    const here = hereHrefOf('stock', { productId: 'p1', sku: 'GALE-JKT-BLK-M' })
    expect(eventLink(EVENTS[3], here)).toBeNull()
    expect(eventLink(EVENTS[3])?.label).toBe('Open in Stock')
  })
})

describe('the groups (X02)', () => {
  const groups = dayGroups(EVENTS, TZ)

  it('today first with its words, then each day; times are the clock', () => {
    expect(groups[0]).toMatchObject({ heading: 'Today · Mon 14 Dec', today: true })
    expect(groups[0].steps.map((s) => s.when)).toEqual(['16:05', '11:10', '10:44', '09:02', '02:00'])
    expect(groups[1]).toMatchObject({ heading: 'Sat 12 Dec', today: false })
    expect(groups[1].steps).toHaveLength(2)
    expect(groups.map((g) => g.heading)).toEqual([
      'Today · Mon 14 Dec', 'Sat 12 Dec', 'Wed 9 Dec', 'Fri 4 Dec', 'Sat 28 Nov · Fri 27 Nov · Thu 26 Nov', 'Fri 20 Nov',
    ])
  })

  it('days in a row with one event each share one heading, and their times say the day', () => {
    const merged = groups[4]
    expect(merged.steps.map((s) => s.when)).toEqual(['28 Nov 15:30', '27 Nov 11:05', '26 Nov 02:00'])
    expect(groups[5].steps[0].when).toBe('14:22')
  })

  it('every step carries its page tag', () => {
    expect(groups[0].steps.map((s) => s.page)).toEqual(['Alerts', 'Replenishment', 'Replenishment', 'Stock', 'Outbound › FBA'])
  })

  it('a new event is marked', () => {
    const g = dayGroups(EVENTS, { ...TZ, newIds: new Set(['alerts:1']) })
    expect(g[0].steps[0].isNew).toBe(true)
    expect(g[0].steps[1].isNew).toBe(false)
  })

  it('ahead: hollow (no time), furthest first, the date in its own words', () => {
    const a = aheadGroup(AHEAD, TZ)!
    expect(a.heading).toBe(AHEAD_HEADING)
    expect(a.steps.every((s) => s.at === null)).toBe(true)
    expect(a.steps.map((s) => s.when)).toEqual(['no date yet', '18 Jan', 'Fri 18 Dec', '~18 Dec'])
    expect(a.steps.map((s) => s.tone)).toEqual(['info', 'info', 'info', 'warning'])
    expect(a.steps[1].link).toEqual({ label: 'Open PO-2662', href: '/fulfillment/purchase-orders/po1' })
    expect(a.steps[2].detail).toBe('Inbound ETA')
    expect(aheadWhen({ at: '2026-12-21T00:00:00Z', kind: 'inbound.eta', etaSource: 'SUPPLIER_CONFIRMED' }, TZ)).toBe('Mon 21 Dec')
  })

  it('a chip shows its page only, ahead included (the forecast only under All)', () => {
    const g = storyGroups(EVENTS, AHEAD, 'outbound', TZ)
    expect(g[0].steps.map((s) => s.page)).toEqual(['Outbound › FBA'])
    expect(g.slice(1).flatMap((x) => x.steps).every((s) => s.page === 'Outbound › FBA')).toBe(true)
    expect(storyGroups(EVENTS, AHEAD, 'alerts', TZ)[0].heading).toBe('Today · Mon 14 Dec')
  })
})

describe('the chips', () => {
  it('counts from the answer', () => {
    expect(chipCount(answer(), 'all')).toBe(13)
    expect(chipCount(answer(), 'outbound')).toBe(5)
    expect(filterByChip(EVENTS, 'outbound').every((e) => e.page === 'outbound')).toBe(true)
    expect(filterByChip(EVENTS, 'all')).toHaveLength(EVENTS.length)
    expect(chipCount(null, 'all')).toBeNull()
  })
})

describe('the live list (the list does not jump)', () => {
  const first = storyListReducer(EMPTY_STORY_LIST, { type: 'first', key: 'p1|90', answer: { events: EVENTS, nextCursor: 'c1' } })

  it('a first page is the list', () => {
    expect(first.shown).toHaveLength(13)
    expect(first.cursor).toBe('c1')
    expect(first.incoming).toEqual([])
  })

  it('the same page read again changes nothing', () => {
    expect(storyListReducer(first, { type: 'first', key: 'p1|90', answer: { events: EVENTS, nextCursor: 'c1' } })).toBe(first)
  })

  it('a new event waits until "show", then joins at the top marked New', () => {
    const fresh = ev('inbound:9', '2026-12-14T16:24:00Z', { page: 'inbound' })
    const waiting = storyListReducer(first, { type: 'first', key: 'p1|90', answer: { events: [fresh, ...EVENTS], nextCursor: 'c1' } })
    expect(waiting.shown).toBe(first.shown)
    expect(waiting.incoming.map((e) => e.id)).toEqual(['inbound:9'])
    const shown = storyListReducer(waiting, { type: 'show' })
    expect(shown.shown[0].id).toBe('inbound:9')
    expect([...shown.newIds]).toEqual(['inbound:9'])
    expect(shown.incoming).toEqual([])
  })

  it('an older page joins the end; another SKU or range starts again', () => {
    const older = storyListReducer(first, { type: 'older', key: 'p1|90', answer: { events: [ev('old', '2026-10-01T00:00:00Z'), EVENTS[12]], nextCursor: null } })
    expect(older.shown).toHaveLength(14)
    expect(older.cursor).toBeNull()
    expect(storyListReducer(first, { type: 'older', key: 'p1|30', answer: { events: [], nextCursor: null } })).toBe(first)
    const other = storyListReducer(first, { type: 'first', key: 'p1|30', answer: { events: [EVENTS[0]], nextCursor: null } })
    expect(other.shown).toHaveLength(1)
  })

  it('withFresh ignores an event older than the newest shown (a late write is not "new")', () => {
    const late = ev('late', '2026-12-13T00:00:00Z')
    expect(withFresh(EVENTS, [], [late]).incoming).toEqual([])
  })
})

describe('the states (X03)', () => {
  const base = { answer: answer(), error: null, shown: 13, ahead: 4, chip: 'all' as const, chipShown: 13, chipAhead: 4 }
  it('loading, failed, empty, filtered, ready', () => {
    expect(storyState({ ...base, answer: null })).toBe('loading')
    expect(storyState({ ...base, answer: null, error: 'HTTP 503' })).toBe('failed')
    expect(storyState({ ...base, answer: answer({ events: [], ahead: [], total: 0 }), shown: 0, ahead: 0 })).toBe('empty')
    expect(storyState({ ...base, chip: 'alerts', chipShown: 0, chipAhead: 0 })).toBe('filtered')
    expect(storyState(base)).toBe('ready')
  })

  it('read failed: the code and the time, "Nothing was changed."', () => {
    expect(readFailedWords('HTTP 503', Date.parse('2026-12-14T16:20:00Z'), TZ)).toBe('Nexus answered 503 at 16:20. Nothing was changed.')
    expect(readFailedWords('Failed to fetch', null, TZ)).toBe('Nexus did not answer. Nothing was changed.')
  })

  it('partly read: one banner naming the failed sources', () => {
    const b = warningBanner([{ source: 'stockouts', message: 'x' }], 23, Date.parse('2026-12-14T16:20:00Z'), TZ)
    expect(b).toEqual({ title: 'Stockout events could not be read', words: 'The other 23 events are shown. Stockout failed at 16:20.' })
    expect(warningBanner([{ source: 'buying', message: 'x' }, { source: 'alerts', message: 'y' }], 1, null, TZ)?.title).toBe('Buying and Alerts events could not be read')
    expect(warningBanner([{ source: 'ahead', message: 'x' }], 5, null, TZ)?.title).toBe('"Ahead" could not be read')
    expect(warningBanner([], 5, null, TZ)).toBeNull()
  })

  it('paging words', () => {
    expect(olderButtonWords('all', 37)).toBe('Show 37 older events')
    expect(olderButtonWords('all', 120)).toBe('Show 50 older events')
    expect(olderButtonWords('inbound', 37)).toBe('Show older events')
    expect(shownWords(24, 61, 90)).toBe('24 of 61 shown · range 90 days')
  })
})

describe('Export CSV', () => {
  it('a header and one escaped row an event', () => {
    const csv = storyCsv([EVENTS[2], ev('q', '2026-12-01T00:00:00Z', { sentence: 'Say "hi", then go' })]).split('\n')
    expect(csv[0]).toBe('time,page,event,who,units,amount_eur,link')
    expect(csv[1]).toBe('2026-12-14T10:44:00Z,Replenishment,Draft PO-2662 made · 168 units,Marta,168,5796.00,/fulfillment/purchase-orders/po1')
    expect(csv[2]).toContain('"Say ""hi"", then go"')
  })
})

describe('the chart', () => {
  const days = (n: number, of: (i: number) => { own: number | null; amazon: number | null }) => Array.from({ length: n }, (_, i) => ({ day: new Date(Date.UTC(2026, 11, 28 - (n - 1 - i))).toISOString().slice(0, 10), ...of(i) }))
  it('🔴 a day that is not known is never drawn or said as 0', () => {
    const view = storyChart({ productId: 'p', rangeDays: 30, sure: true, days: days(30, (i) => (i < 10 ? { own: null, amazon: null } : { own: 0, amazon: null })) })
    expect(view.bars[0]).toMatchObject({ value: 0, label: 'Sun 29 Nov: not known', parts: { own: 0, amazon: 0, out: 0 } })
    // Never at Amazon: the words do not speak of it, and 0 in our warehouses is out of stock.
    expect(view.bars[29]).toMatchObject({ label: 'Today: out of stock', parts: { out: 1 } })
    expect([view.amazon, view.note]).toEqual([false, 'A day without a mark is not known: Nexus did not count this SKU yet.'])
  })
  it('one side not known: the other is said, and 0 there is not "out of stock"', () => {
    const view = storyChart({ productId: 'p', rangeDays: 30, sure: true, days: days(30, (i) => ({ own: 0, amazon: i < 29 ? null : 7 })) })
    expect(view.bars[0]).toMatchObject({ label: 'Sun 29 Nov: 0 pieces in our warehouses, Amazon not known', parts: { out: 0 } })
    expect(view.bars[29]!.label).toBe('Today: 0 pieces in our warehouses, 7 at Amazon')
  })
  it('a year is drawn by week, the last bar is today', () => {
    const view = storyChart({ productId: 'p', rangeDays: 365, sure: false, days: days(365, (i) => ({ own: i, amazon: null })) })
    expect(view.bars).toHaveLength(53)
    expect([view.bars[52]!.label, view.bars[51]!.label]).toEqual(['Today: 364 pieces in our warehouses', 'End of Mon 21 Dec: 357 pieces in our warehouses'])
    expect(view.note).toContain('best guess')
  })
  it('no day is known: no chart, one true sentence', () => {
    expect(storyChart({ productId: 'p', rangeDays: 30, sure: true, days: days(30, () => ({ own: null, amazon: null })) }).note).toBe('No day of this time is known: Nexus has no stock movement of this SKU yet.')
  })
})
