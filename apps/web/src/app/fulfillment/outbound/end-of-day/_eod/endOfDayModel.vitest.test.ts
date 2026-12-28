import { describe, expect, it } from 'vitest'
import type { Pickup } from '../../carriers/_carriers/pickupsMetricsModel'
import type { ShipRow } from '../../shipments/_ship/shipmentsModel'
import { VOID_UNSURE } from '../../shipments/_ship/printedModel'
import {
  PICKED_UP_NOTE, axisGap, axisMarkers, byCarrier, carrierCards, closeView, closedTitle, daySubtitle, handoverHeld, handoverNote, isSameDay, isTodayPickup,
  lanes, laneNow, needsPickup, nextPickup, outsideWords, ownCourierCount, moreOfSame, pageCarriers, phoneMoreWords, pickedUpBody, pickupCarriers, printedView, shipAsides, shipAsks, shipHeld, shipPlan, shippedTitle, todayBar, todayPickups,
} from './endOfDayModel'
import { readPrinted } from './endOfDayApi'
import { handoverHtml } from './handover'

// Wednesday 9 December 2026, 15:00 in the screen's time.
const NOW = new Date(2026, 11, 9, 15, 0)
const at = (d: number, h: number) => new Date(2026, 11, d, h, 0).toISOString()

const row = (id: string, carrierCode: string, labelPrintedAt: string, extra: Partial<ShipRow> = {}): ShipRow => ({
  id, orderId: `o-${id}`, status: 'LABEL_PRINTED', carrierCode, createdAt: labelPrintedAt, labelPrintedAt, items: [], ...extra,
})

const pickup = (id: string, extra: Partial<Pickup>): Pickup => ({
  id, warehouseId: 'w1', isRecurring: false, daysOfWeek: null, scheduledFor: null, windowStart: '16:00', windowEnd: '18:00', notes: null,
  externalRef: null, status: 'ACTIVE', lastDispatchAt: null, lastDispatchErr: null, createdAt: at(8, 9), ...extra,
})
const WAREHOUSES = [{ id: 'w1', code: 'IT-MAIN', name: 'Main' }]

describe('end of day — the header', () => {
  it('the sub-line names the day, and the warehouse when the business has one', () => {
    expect(daySubtitle(NOW, [{ code: 'IT-MAIN' }])).toBe('Wednesday 9 December · IT-MAIN')
    expect(daySubtitle(NOW, [{ code: 'IT-MAIN' }, { code: 'DE-1' }])).toBe('Wednesday 9 December')
    expect(daySubtitle(NOW, null)).toBe('Wednesday 9 December')
  })
})

describe('end of day — step 1, ship what is printed', () => {
  const rows = [
    row('p1', 'AMAZON_BUY_SHIPPING', at(9, 10)),
    row('p2', 'SENDCLOUD', at(9, 11)),
    row('p3', 'SENDCLOUD', at(8, 17)),
    row('p4', 'MANUAL', at(8, 15)),
  ]
  it('All printed and Printed today; the chips count only when the read holds every printed parcel', () => {
    const all = printedView(rows, 4, 'all', NOW)
    expect(all.shown.map((r) => r.id)).toEqual(['p1', 'p2', 'p3', 'p4'])
    expect([all.all, all.today, all.complete]).toEqual([4, 2, true])
    expect(printedView(rows, 4, 'today', NOW).shown.map((r) => r.id)).toEqual(['p1', 'p2'])
    const cut = printedView(rows, 250, 'all', NOW)
    expect([cut.all, cut.today, cut.complete]).toEqual([250, null, false])
    expect(isSameDay(null, NOW)).toBe(false)
    expect(isSameDay('not a date', NOW)).toBe(false)
  })
  it('per carrier, in the board order and words', () => {
    expect(byCarrier([...rows, row('p5', 'DHL', at(9, 9))]).map((c) => [c.name, c.text])).toEqual([
      ['Sendcloud', '2 parcels'], ['Amazon Buy Shipping', '1 parcel'], ['Manual (own courier)', '1 parcel'], ['DHL', '1 parcel'],
    ])
  })
  it('one press sends ≤ 200; a void with no known outcome and a press that did not answer are left out', () => {
    const many = Array.from({ length: 203 }, (_, i) => row(`m${i}`, 'SENDCLOUD', at(9, 9)))
    const plan = shipPlan([...many, row('v', 'SENDCLOUD', at(9, 9), { voidUnconfirmed: true })], new Set(['m0']))
    expect(plan.rows).toHaveLength(200)
    expect(plan.rows.some((r) => r.id === 'm0' || r.id === 'v')).toBe(false)
    expect([plan.left, plan.waitingVoid]).toEqual([2, 1])
    expect(shipAsides(plan)).toEqual([
      'Only parcels with a printed label move. Up to 200 at a time.',
      '2 parcels more stay for the next press.',
      '1 parcel with a void that did not answer stay: check it in Shipments first.',
    ])
    expect(shipAsides(shipPlan(rows))).toEqual(['Only parcels with a printed label move. Up to 200 at a time.'])
  })
  it('🔴 parcels of orders that a person must look at first are named in the question, and the others stand apart', () => {
    const plan = shipPlan([rows[0]!, row('w', 'SENDCLOUD', at(9, 9), { askFirst: 'The buyer pressed Cancel on eBay', order: { id: 'o-w', channel: 'EBAY', channelOrderId: '12-1' } })])
    expect(plan.rows.map((r) => r.id)).toEqual(['p1', 'w'])
    expect(shipAsks(plan.rows)).toEqual({ rows: [{ id: 'w', ref: '12-1', why: 'The buyer pressed Cancel on eBay' }], rest: [rows[0]] })
    expect(shipAsks(rows).rows).toEqual([])
  })
  it('🔴 a parcel of the own courier with its typed number is ready too: it stands in the list, has its card, and goes with the press', () => {
    const own = row('own', 'MANUAL', at(9, 9), { status: 'PACKED', labelPrintedAt: null, trackingNumber: 'TEST-1' })
    const list = [rows[1]!, own]
    expect(ownCourierCount(list)).toBe(1)
    expect(printedView(list, 2, 'all', NOW)).toMatchObject({ shown: list, all: 2, today: 1, complete: true })
    expect(shipPlan(list).rows.map((r) => r.id)).toEqual(['p2', 'own'])
    expect(shipAsides(shipPlan(list))).toEqual(['Only parcels with a printed label, or with the typed number of your own courier, move. Up to 200 at a time.'])
    expect(carrierCards(lanes(byCarrier(list), [])).map((c) => [c.name, c.nText])).toEqual([['Sendcloud', '1 parcel'], ['Manual (own courier)', '1 parcel']])
    // Step 1 counts it. Step 2 does not wait for a pickup that Nexus cannot book, and its Book button is held (the form asks Sendcloud).
    const [cloud, mine] = lanes(byCarrier(list), [])
    expect([needsPickup(cloud!), needsPickup(mine!)]).toEqual([true, false])
    expect(mine!.words).toBe('Your own courier: ask it to come, or take the parcels there')
    expect(closeView(NOW, 2, [{ name: 'Sendcloud', booked: true }], [], 0, 1)).toMatchObject({ held: 'Mark every printed parcel shipped first.', steps: [{ state: 'current', detail: '2 parcels not shipped · 1 by your own courier' }, { state: 'done', detail: '1 of 1 booked' }, {}] })
    expect(closeView(NOW, 1, [], [], 0, 1).steps[1]!.detail).toBe('Your own courier: nothing to book here')
    expect(closeView(NOW, 2, [], [], 0, 0).steps[0]!.detail).toBe('2 parcels printed, not shipped')
  })
  it('🔴 after "Mark 2 shipped" the lane and the card of that carrier stay in their place, until it has new parcels', () => {
    const two = [row('a', 'MANUAL', at(9, 9)), row('b', 'MANUAL', at(9, 9)), rows[1]!]
    const places = (list: ShipRow[], gone?: Map<string, number>) => { const l = lanes(pageCarriers(list, gone), []); return { lanes: l.map((x) => `${x.name}: ${x.nText}`), cards: carrierCards(l, gone).map((c) => `${c.name}: ${c.nText}${c.shipped ? ' (done)' : ''}, ${c.icons} icons`) } }
    expect(places(two)).toEqual({ lanes: ['Sendcloud: 1 parcel waiting', 'Manual (own courier): 2 parcels waiting'], cards: ['Sendcloud: 1 parcel, 1 icons', 'Manual (own courier): 2 parcels, 2 icons'] })
    expect(places([two[2]!], new Map([['MANUAL', 2]]))).toEqual({ lanes: ['Sendcloud: 1 parcel waiting', 'Manual (own courier): No parcel waiting'], cards: ['Sendcloud: 1 parcel, 1 icons', 'Manual (own courier): 2 shipped (done), 2 icons'] })
    expect(places([], new Map([['SENDCLOUD', 1], ['MANUAL', 2]])).cards).toEqual(['Sendcloud: 1 shipped (done), 1 icons', 'Manual (own courier): 2 shipped (done), 2 icons'])
    expect(places(two, new Map([['MANUAL', 5]])).cards[1]).toBe('Manual (own courier): 2 parcels, 2 icons')
  })
  it('🔴 the page reads the three lists that Today counts: the new labels, the old ones, and the own courier\'s', async () => {
    const asked: string[] = []
    const answers: Record<string, unknown> = {
      label_printed: { items: [rows[1]], total: 1, counts: { tabs: { labelToBuy: 9, labelPrinted: 1 } } },
      exceptions: { items: [rows[2]], total: 1 },
      label_to_buy: { items: [row('own', 'MANUAL', at(9, 9), { status: 'PACKED' })], total: 1 },
    }
    const before = globalThis.fetch
    globalThis.fetch = (async (url: string) => { const q = new URL(url, 'http://x').searchParams; asked.push(q.toString()); return new Response(JSON.stringify(answers[q.get('tab')!])) }) as never
    try {
      const { data } = await readPrinted()
      expect(data!.items.map((r) => r.id)).toEqual(['p2', 'p3', 'own'])
      expect([data!.total, data!.counts!.tabs!.labelPrinted]).toEqual([3, 3])
      expect(asked).toEqual(['tab=label_printed&pageSize=200', 'tab=exceptions&reason=NO_PICKUP_48H&pageSize=200', 'tab=label_to_buy&carrierCode=MANUAL&ownCourier=ready&pageSize=200'])
      // One list that is not read: none is shown as the whole heap.
      globalThis.fetch = (async (url: string) => (url.includes('ownCourier') ? new Response('{}', { status: 500 }) : new Response(JSON.stringify(answers.exceptions)))) as never
      expect(await readPrinted()).toEqual({ data: null, error: 'Nexus answered 500.' })
    } finally { globalThis.fetch = before }
  })
  it('Mark all shipped is held with its reason', () => {
    const free = { permission: null, running: false, read: true }
    expect(shipHeld(shipPlan(rows), free)).toBeNull()
    expect(shipHeld(shipPlan(rows), { ...free, permission: 'No.' })).toBe('No.')
    expect(shipHeld(shipPlan(rows), { ...free, read: false })).toBe('Reading the printed parcels…')
    expect(shipHeld(shipPlan(rows), { ...free, running: true })).toBe('Marking…')
    expect(shipHeld(shipPlan([]), free)).toBe('Nothing printed waits to ship.')
    expect(shipHeld(shipPlan([row('v', 'SENDCLOUD', at(9, 9), { voidUnconfirmed: true })]), free)).toBe(VOID_UNSURE)
  })
  it('the done words, and the phone list shows three with "Show n more"', () => {
    expect(shippedTitle(1)).toBe('1 parcel marked shipped')
    expect(shippedTitle(8)).toBe('8 parcels marked shipped')
    expect(phoneMoreWords(8)).toBe('Show 5 more in Shipments')
    expect(phoneMoreWords(3)).toBeNull()
  })
})

describe('end of day — step 2, pickups today', () => {
  it('reads every carrier Nexus holds, in the board order', () => {
    expect(pickupCarriers([{ code: 'MANUAL' }, { code: 'DHL' }, { code: 'SENDCLOUD' }, { code: 'AMAZON_BUY_SHIPPING' }]))
      .toEqual(['SENDCLOUD', 'AMAZON_BUY_SHIPPING', 'MANUAL', 'DHL'])
  })
  it('today = a one-time pickup for today, or a recurring one whose days hold today (Wed = 4); open ones only', () => {
    expect(isTodayPickup(pickup('a', { scheduledFor: '2026-12-09T00:00:00.000Z' }), NOW)).toBe(true)
    expect(isTodayPickup(pickup('b', { scheduledFor: '2026-12-10T00:00:00.000Z' }), NOW)).toBe(false)
    expect(isTodayPickup(pickup('c', { isRecurring: true, daysOfWeek: 31 }), NOW)).toBe(true)
    expect(isTodayPickup(pickup('d', { isRecurring: true, daysOfWeek: 1 | 2 | 8 }), NOW)).toBe(false)
    expect(isTodayPickup(pickup('e', { scheduledFor: '2026-12-09T00:00:00.000Z', status: 'CANCELLED' }), NOW)).toBe(false)
    expect(isTodayPickup(pickup('f', { scheduledFor: '2026-12-09T00:00:00.000Z', status: 'CANCELLATION_REQUESTED' }), NOW)).toBe(true)
    // 6 January 2027, a Wednesday: no weekly pickup is booked. One that was booked all the same, and one for this day only, still come.
    const holiday = new Date(2027, 0, 6, 15, 0), weekly = { isRecurring: true, daysOfWeek: 31 }
    expect([pickup('g', weekly), pickup('h', { ...weekly, lastDispatchAt: new Date(2027, 0, 6, 5, 0).toISOString() }), pickup('i', { scheduledFor: '2027-01-06T00:00:00.000Z' })].map((p) => isTodayPickup(p, holiday))).toEqual([false, true, true])
  })
  it('Sendcloud rows in the carrier window words; other carriers are recorded in Nexus only; only one-time ones cancel here', () => {
    const sc = todayPickups('SENDCLOUD', [
      pickup('r', { isRecurring: true, daysOfWeek: 31, windowStart: '15:00', windowEnd: '17:00' }),
      pickup('o', { scheduledFor: '2026-12-09T00:00:00.000Z', externalRef: 'SC-1' }),
      pickup('x', { scheduledFor: '2026-12-10T00:00:00.000Z' }),
      pickup('f', { scheduledFor: '2026-12-09T00:00:00.000Z', lastDispatchErr: 'BRT refused the window.' }),
    ], WAREHOUSES, NOW)
    expect(sc.map((p) => [p.title, p.status.label, p.canCancel])).toEqual([
      ['Sendcloud · Mon–Fri 15:00–17:00', 'Active', false],
      ['Sendcloud · today 16:00–18:00', 'Booked', true],
      ['Sendcloud · today 16:00–18:00', 'Not booked', true],
    ])
    expect(sc[0].detail).toBe('Recurring · IT-MAIN · the daily job books it early on each chosen day, not on a national holiday')
    expect(sc[2].error).toBe('BRT refused the window.')
    expect(sc[2].detail).toBe('One-time · IT-MAIN')

    const amz = todayPickups('AMAZON_BUY_SHIPPING', [pickup('a', { scheduledFor: '2026-12-09T00:00:00.000Z', windowStart: '17:00', windowEnd: '18:00' })], WAREHOUSES, NOW)
    expect(amz.map((p) => [p.title, p.detail, p.status, p.canCancel])).toEqual([
      ['Amazon Buy Shipping · today 17:00–18:00', 'One-time · IT-MAIN · recorded in Nexus only', { label: 'Recorded', tone: 'neutral' }, true],
    ])
    expect(todayPickups('MANUAL', [pickup('m', { scheduledFor: '2026-12-09T00:00:00.000Z', windowStart: null, windowEnd: null })], WAREHOUSES, NOW)[0].title)
      .toBe('Manual (own courier) · today (the carrier\'s window)')
    expect(todayPickups('MANUAL', [pickup('n', { warehouseId: null, scheduledFor: '2026-12-09T00:00:00.000Z' })], WAREHOUSES, NOW)[0].detail)
      .toBe('One-time · No warehouse · recorded in Nexus only')
    expect(todayPickups('SENDCLOUD', [pickup('n', { warehouseId: null, scheduledFor: '2026-12-09T00:00:00.000Z' })], WAREHOUSES, NOW)[0].detail)
      .toBe('One-time · Sendcloud default')
  })
})

describe('end of day — step 3, handover list', () => {
  const parcel = (id: string, carrierCode: string, more: Partial<ShipRow> = {}) => row(id, carrierCode, at(9, 10), {
    trackingNumber: `TRK-${id}`, serviceName: 'BRT Express', warehouse: { code: 'IT-MAIN', name: 'Main' },
    order: { id: `o-${id}`, channel: 'EBAY', channelOrderId: `12-0000${id}`, customerName: 'Carla Esposito' }, ...more,
  })
  const text = (html: string) => html.replace(/<style>.*<\/style>/, '').replace(/<[^>]+>/g, ' ').replace(/&#(\d+);/g, (_m, n) => String.fromCharCode(Number(n))).replace(/\s+/g, ' ').trim()

  it('🔴 one paper for each carrier: its parcels only, counted, with a place to sign', () => {
    const html = handoverHtml([parcel('2', 'SENDCLOUD'), parcel('1', 'SENDCLOUD'), parcel('3', 'MANUAL', { serviceName: null, trackingCarrier: 'GLS' })], NOW)
    const papers = html.split('<section>').slice(1).map(text)
    expect(papers).toEqual([
      'Handover list · Sendcloud 2 parcels · Wednesday 9 December 2026, 15:00 · from IT-MAIN · Main No. Tracking number Order Service 1 TRK-1 12-00001 BRT Express 2 TRK-2 12-00002 BRT Express Handed over by, name and signature Taken by the driver: name, signature and time',
      'Handover list · Manual (own courier) 1 parcel · Wednesday 9 December 2026, 15:00 · from IT-MAIN · Main No. Tracking number Order Service 1 TRK-3 12-00003 GLS Handed over by, name and signature Taken by the driver: name, signature and time',
    ])
  })
  it('several services behind one carrier: how many of each, the heap of one driver together', () => {
    const words = text(handoverHtml([parcel('1', 'SENDCLOUD'), parcel('2', 'SENDCLOUD', { serviceName: 'GLS Business' }), parcel('3', 'SENDCLOUD')], NOW))
    expect(words).toContain('from IT-MAIN · Main 2 × BRT Express · 1 × GLS Business No.')
    expect(words).toMatch(/TRK-1 .* TRK-3 .* TRK-2 /)
  })
  it('🔴 the paper leaves the house: no buyer on it, and a name that holds code stays text', () => {
    const html = handoverHtml([parcel('1', 'SENDCLOUD', { trackingNumber: null, serviceName: '<img src=x onerror=alert(1)>' })], NOW, handoverNote(false))
    expect(html).not.toContain('Carla')
    expect(html).not.toContain('<img')
    expect(text(html)).toContain('No tracking number')
    expect(text(html)).toContain('Not every parcel is on this list')
    expect(handoverNote(true)).toBeNull()
  })
  it('the button waits only when there is nothing to print', () => {
    const plan = (rows: ShipRow[]) => shipPlan(rows)
    expect(handoverHeld(plan([]), false)).toBe('Reading the printed parcels…')
    expect(handoverHeld(plan([parcel('1', 'SENDCLOUD')]), true)).toBeNull()
    expect(handoverHeld(plan([]), true)).toBe('No parcel for this carrier')
    expect(handoverHeld(plan([parcel('1', 'SENDCLOUD', { voidUnconfirmed: true })]), true)).not.toBeNull()
  })
  it('🔴 the notice comes only when more parcels of the carrier stay: not for a moment, while the list still holds the ones that left', () => {
    const p = (id: string, carrierCode: string) => ({ id, carrierCode })
    expect(moreOfSame([p('1', 'MANUAL')], [p('1', 'MANUAL'), p('2', 'SENDCLOUD')])).toBe(false)
    expect(moreOfSame([p('1', 'MANUAL')], [p('2', 'SENDCLOUD')])).toBe(false)
    expect(moreOfSame([p('1', 'MANUAL')], [p('1', 'MANUAL'), p('3', 'MANUAL')])).toBe(true)
  })
  it('the step says which lists were printed; it never holds the day', () => {
    expect(closeView(NOW, 0, [], ['Sendcloud']).steps[2]).toEqual({ id: 'handover', label: 'Handover list printed', detail: 'Sendcloud', state: 'done' })
    expect(closeView(NOW, 0, []).held).toBeNull()
    // Nothing waits and nothing left today: no driver, no list. Not read, or one left: the list still counts.
    expect(closeView(NOW, 0, [], [], 0).steps[2]).toMatchObject({ detail: 'No parcel goes today', state: 'done' })
    expect([closeView(NOW, 0, [], [], 4), closeView(NOW, 0, [], [], null), closeView(NOW, 2, [], [], 0)].map((v) => v.steps[2].state)).toEqual(['todo', 'todo', 'todo'])
  })
})

describe('end of day — visual pass (board O34): close the day, today bar, lanes, carrier cards', () => {
  it('Close the day: step 1 then step 2 is the current one; Day closed is held with the reason until both hold', () => {
    const open = closeView(NOW, 3, [{ name: 'Sendcloud', booked: true }, { name: 'Amazon Buy Shipping', booked: true }, { name: 'Manual (own courier)', booked: false }])
    expect(open.title).toBe('Close the day · Wed 9 Dec')
    expect(open.steps.map((c) => [c.label, c.detail, c.state])).toEqual([
      ['Every printed parcel shipped', '3 parcels printed, not shipped', 'current'],
      ['A pickup for every carrier with parcels', '2 of 3 booked · Manual (own courier): none', 'todo'],
      ['Handover list printed', 'For the driver to sign · does not hold the day', 'todo'],
    ])
    expect(open.held).toBe('Mark every printed parcel shipped first.')
    const pick = closeView(NOW, 0, [{ name: 'Manual (own courier)', booked: false }])
    expect(pick.steps.map((c) => c.state)).toEqual(['done', 'current', 'todo'])
    expect(pick.held).toBe('Book a pickup for Manual (own courier) first.')
    const done = closeView(NOW, 0, [])
    expect(done.steps[1].detail).toBe('No carrier has parcels')
    expect(done.held).toBeNull()
    // Not read: never earned.
    expect(closeView(NOW, null, []).held).toBe('The printed parcels were not read.')
    expect(closeView(NOW, 0, null).held).toBe('The pickups were not read.')
    expect(closedTitle(23)).toBe('Day closed · 23 shipped today')
  })
  it('today bar: four parts in the board words, to go = in progress + not started, late from before apart', () => {
    const t = todayBar({ day: '2026-12-09', done: { shipped: 2 }, due: { total: 8, shipped: 2, labelled: 2, inProgress: 0, noParcel: 4, overdueOpen: 2 } })
    expect(t.segments.map((g) => [g.label, g.value])).toEqual([['Shipped', 2], ['Labelled', 2], ['In progress', 0], ['Not started', 4]])
    expect([t.shipped, t.labelled, t.toGo, t.due, t.lateBefore, t.otherDays]).toEqual([2, 2, 4, 8, 2, 0])
    // A day with nothing due, and one late order sent: "0 shipped" alone said that nobody had worked.
    expect(todayBar({ day: '2026-12-27', done: { shipped: 1 }, due: { total: 0, shipped: 0, labelled: 0, inProgress: 0, noParcel: 0, overdueOpen: 3 } }).otherDays).toBe(1)
  })
  it('lanes: carriers with parcels first, then ones with only a pickup; the window as a part after a gap of track', () => {
    const sc = todayPickups('SENDCLOUD', [pickup('r', { isRecurring: true, daysOfWeek: 31, windowStart: '15:00', windowEnd: '17:00' })], WAREHOUSES, NOW)
    const amz = todayPickups('AMAZON_BUY_SHIPPING', [pickup('a', { scheduledFor: '2026-12-09T00:00:00.000Z', windowStart: '17:00', windowEnd: '18:00' })], WAREHOUSES, NOW)
    const l = lanes([{ code: 'SENDCLOUD', name: 'Sendcloud', count: 1 }, { code: 'MANUAL', name: 'Manual (own courier)', count: 2 }], [...sc, ...amz])
    expect(l.map((x) => [x.name, x.nText, !!x.pickup])).toEqual([
      ['Sendcloud', '1 parcel waiting', true],
      ['Manual (own courier)', '2 parcels waiting', false],
      ['Amazon Buy Shipping', 'No parcel waiting', true],
    ])
    // 08:00 → 15:00 is 420 minutes of track, then the two-hour window.
    expect(l[0].parts).toEqual([{ id: 'gap-r', label: '', value: 420, gap: true }, { id: 'r', label: 'pickup 15:00–17:00', value: 120, tone: 'seq-1' }])
    expect(l[0].words).toBe('15:00–17:00 · Recurring Mon–Fri · the daily job books it early on each chosen day, not on a national holiday')
    expect(l[1].parts).toEqual([])
    // The own courier: Nexus books nothing for it (Book asks Sendcloud). A carrier it can book for says so.
    expect(l[1].words).toBe('Your own courier: ask it to come, or take the parcels there')
    expect(lanes([{ code: 'DHL', name: 'DHL', count: 1 }], [])[0]!.words).toBe('No pickup booked: book one or take the parcels to the carrier')
    expect(l[2].words).toBe('17:00–18:00 · One-time · recorded in Nexus only')
    expect(laneNow(NOW)).toBe(420)
    // v-eod MUST: before 08:00 and after 20:00 there is no Now mark (it was pinned to 08:00), and the head says so.
    expect(laneNow(new Date(2026, 11, 9, 4, 4))).toBeNull()
    expect(laneNow(new Date(2026, 11, 9, 20, 1))).toBeNull()
    expect(laneNow(new Date(2026, 11, 9, 8, 0))).toBe(0)
    expect(outsideWords(new Date(2026, 11, 9, 4, 4))).toBe('before 08:00')
    expect(outsideWords(new Date(2026, 11, 9, 21, 0))).toBe('after 20:00')
    expect(outsideWords(NOW)).toBeNull()
    // The next window still ahead (15:00 has started at 15:00): Amazon at 17:00.
    expect(nextPickup([...sc, ...amz], NOW)).toEqual({ name: 'Amazon Buy Shipping', at: new Date(2026, 11, 9, 17, 0) })
    expect(nextPickup(sc, new Date(2026, 11, 9, 18, 0))).toBeNull()
    // Carrier cards: only carriers with parcels; no pickup = a warning tag.
    expect(carrierCards(l).map((c) => [c.name, c.pickup, c.nText, c.booked, c.icons, c.plus])).toEqual([
      ['Sendcloud', 'Pickup 15:00–17:00', '1 parcel', true, 1, null],
      ['Manual (own courier)', 'Nexus books no pickup', '2 parcels', true, 2, null],
    ])
    expect(carrierCards(lanes([{ code: 'MANUAL', name: 'Manual (own courier)', count: 14 }], []))[0]).toMatchObject({ icons: 10, plus: '+4' })
  })
})

describe('end of day — the lanes\' time axis (v-eod MUSTs)', () => {
  const words = (m: Array<{ at: number; label: string }>) => m.map((x) => x.label)
  it('outside 08:00–20:00: the four hours, no Now', () => {
    expect(words(axisMarkers(null, 'Now 04:04', axisGap(false)))).toEqual(['08:00', '11:00', '17:00', '20:00'])
  })
  it('an hour too near now gives way to "Now"; on a phone the gap is wider (no "Now 10:3011:00")', () => {
    // 10:30 = 150 min from 08:00: 30 min from 11:00.
    expect(words(axisMarkers(150, 'Now 10:30', axisGap(false)))).toEqual(['08:00', 'Now 10:30', '17:00', '20:00'])
    // 09:45 = 105 min: 75 min from 11:00 keeps it on a wide screen, not on a phone (and 08:00 goes too).
    expect(words(axisMarkers(105, 'Now 09:45', axisGap(false)))).toEqual(['08:00', 'Now 09:45', '11:00', '17:00', '20:00'])
    expect(words(axisMarkers(105, 'Now 09:45', axisGap(true)))).toEqual(['Now 09:45', '17:00', '20:00'])
  })
})

describe('end of day — R-V12: Amazon Buy Shipping "Mark picked up"', () => {
  it('Buy Shipping\'s pickups are always read, even with no carrier row', () => {
    expect(pickupCarriers([{ code: 'SENDCLOUD' }])).toEqual(['SENDCLOUD', 'AMAZON_BUY_SHIPPING'])
    expect(pickupCarriers(null)).toEqual(['AMAZON_BUY_SHIPPING'])
  })
  it('the record is a one-time pickup for today from this minute, Nexus only', () => {
    expect(pickedUpBody(new Date(2026, 11, 9, 13, 48), 'w1')).toEqual({
      isRecurring: false, scheduledFor: '2026-12-09T00:00:00.000Z', windowStart: '13:48', windowEnd: null, warehouseId: 'w1', notes: PICKED_UP_NOTE,
    })
  })
  it('a mark reads "Picked up 13:48", draws no window, books the lane (Day closed counts it) and can be cancelled', () => {
    const mark = todayPickups('AMAZON_BUY_SHIPPING', [pickup('m', { scheduledFor: '2026-12-09T00:00:00.000Z', windowStart: '13:48', windowEnd: null, notes: PICKED_UP_NOTE })], WAREHOUSES, NOW)
    expect(mark.map((p) => [p.words, p.status, p.canCancel, p.pickedUp])).toEqual([
      ['Picked up 13:48 · recorded in Nexus only', { label: 'Picked up', tone: 'success' }, true, true],
    ])
    const l = lanes([{ code: 'AMAZON_BUY_SHIPPING', name: 'Amazon Buy Shipping', count: 3 }], mark)
    expect(l[0].parts).toEqual([])
    expect(l[0].words).toBe('Picked up 13:48 · recorded in Nexus only')
    expect(carrierCards(l)[0]).toMatchObject({ pickup: 'Picked up 13:48', booked: true })
    expect(nextPickup(mark, new Date(2026, 11, 9, 9, 0))).toBeNull()
    const close = closeView(NOW, 0, l.filter((x) => x.parcels > 0).map((x) => ({ name: x.name, booked: !!x.pickup })))
    expect(close.held).toBeNull()
  })
})
