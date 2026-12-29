/**
 * Outbound › Ship queue on a phone — server markup of the card list (board O02ShipQueuePhone): the card's parts in the
 * board's order, the row's own buttons (the grid's Action cell: `rowActionsOf`, `rowHeld`), held reasons, the tick box
 * named by the order number, the bulk bar and the list states.
 */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

vi.mock('next/link', () => ({
  default: ({ href, children, scroll: _s, ...rest }: { href: string; children?: unknown; scroll?: boolean }) => createElement('a', { href, ...rest }, children as never),
}))
vi.mock('@/lib/workspaces/Link', () => ({
  default: ({ href, children, scroll: _s, ...rest }: { href: string; children?: unknown; scroll?: boolean }) => createElement('a', { href, ...rest }, children as never),
}))

const { QueueCards, WAKE_NOW } = await import('./QueueCards')
const { rowActionsOf, rowHeld, stockDetailOf } = await import('./queueColumns')
type Props = import('./QueueCards').QueueCardsProps
type Verbs = import('./queueColumns').RowVerbs
type Row = import('./queueModel').QueueOrder

const row = (over: Partial<Row> = {}): Row => ({
  id: 'o1', channel: 'AMAZON', marketplace: 'IT', channelOrderId: '402-1', status: 'PENDING', customerName: 'Ada', customerEmail: 'ada@example.com',
  shippingAddress: null, shipToCountry: 'IT', purchaseDate: null, shipByDate: null, isPrime: true, isBusinessOrder: false, fulfilment: 'FBM',
  totalPrice: 59.9, currencyCode: 'EUR', createdAt: '2026-12-09T08:00:00.000Z', itemCount: 2, totalQuantity: 3,
  items: [
    { id: 'i1', sku: 'GALE-M', quantity: 2, productId: 'p1', price: 20, title: 'GALE jacket', variant: 'Black / M', thumbnailUrl: null },
    { id: 'i2', sku: 'GALE-L', quantity: 1, productId: 'p2', price: 19.9, title: 'GALE jacket', variant: 'Black / L', thumbnailUrl: null },
  ],
  urgency: 'OVERDUE', stockState: 'READY', shortUnits: 0, shortLines: [], snoozedUntil: null, snoozedBy: null, ...over,
})
const SHORT: Partial<Row> = { stockState: 'SHORT', shortUnits: 2, shortLines: [{ sku: 'GALE-M', need: 2, have: 0, reason: 'SHORT' }] as Row['shortLines'] }

const verbs = (over: Partial<Verbs> = {}): Verbs => ({
  create: () => {}, release: () => {}, wake: () => {}, partShip: () => {}, orderHref: (id) => `/fulfillment/outbound?order=${id}`, busy: new Set(), heldReason: null,
  tab: 'ready', carrierConnected: true, rates: null, ...over,
})

const draw = (over: Partial<Props> = {}) => renderToStaticMarkup(createElement(QueueCards, {
  rows: [row()], verbs: verbs(), count: '1 order · Ship by, soonest first', search: null, tools: null, state: null, selected: [], onSelect: () => {}, actions: null, ...over,
}))
const text = (markup: string) => markup.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()

describe('ship queue phone card', () => {
  it('draws the board parts in order: when + stock mark, order link, channel tags, the line, the fields, the button', () => {
    const html = draw()
    const t = text(html)
    expect(t).toMatch(/No ship-by date 402-1 .*Amazon IT .*FBM .*Prime .*GALE jacket .*Customer Ada · IT Value €59\.90 Create shipment/)
    expect(html).toContain('aria-label="Stock covers every line"')
    expect(html).toContain('href="/fulfillment/outbound?order=o1"')
    expect(html).toMatch(/<\/dl><div class="nds-cardlist-foot"><button[^>]*>Create shipment<\/button><\/div>/)
    expect(t).toContain('1 order · Ship by, soonest first')
  })

  it('🔴 an order that a person must look at first says why on its card', () => {
    expect(text(draw({ rows: [row({ askFirst: 'The buyer wants size 43, not 42' })] }))).toMatch(/402-1 The buyer wants size 43, not 42 Amazon IT/)
  })

  it('a short order: "Create anyway…" (asks first) and Ship what we have; Snoozed adds Wake now; On hold: Release alone', () => {
    const short = text(draw({ rows: [row(SHORT)], verbs: verbs({ tab: 'waiting' }) }))
    expect(short).toContain('0 of 2 · GALE-M')
    expect(short).toContain('Create anyway…')
    expect(short).toContain('Ship what we have')
    const snoozed = text(draw({ rows: [row({ snoozedUntil: '2026-12-12T09:00:00.000Z' })], verbs: verbs({ tab: 'snoozed' }) }))
    expect(snoozed).toContain('Snoozed until')
    expect(snoozed).toContain(WAKE_NOW)
    const held = text(draw({ rows: [row({ hold: { shipmentId: 's1', heldAt: null, reason: 'Address check' } })], verbs: verbs({ tab: 'held' }) }))
    // Why it waits is read on the row itself: the mark alone says "Manual" for everything a person typed.
    expect(held).toContain('Held: Address check')
    expect(held).toContain('Address Address check')
    expect(held).toContain('Release')
    expect(held).not.toContain('Create shipment')
  })

  it('🔴 On hold without a parcel: the reason, until when, and Release alone; the kind stands on the mark', () => {
    const held = text(draw({ rows: [row({ hold: null, wait: { kind: 'UNTIL_RELEASED', reason: 'Wait for stock' } })], verbs: verbs({ tab: 'held' }) }))
    expect(held).toContain('Held: Wait for stock')
    expect(held).toMatch(/Release$/)
    expect(held).not.toContain('Create shipment')
    const timed = draw({ rows: [row({ hold: null, snoozedUntil: '2126-12-12T09:00:00.000Z', wait: { kind: 'HOLD', reason: 'Check the buyer' } })], verbs: verbs({ tab: 'held' }) })
    expect(text(timed)).toMatch(/Held until .*: Check the buyer/)
    expect(timed).toContain('aria-label="On hold: Check the buyer"')
  })

  it('held reasons as the grid: no permission holds every button; a running call holds its card; a label bought holds Create', () => {
    const noPerm = draw({ verbs: verbs({ heldReason: "You need 'Manage outbound' to change the ship queue." }) })
    expect(noPerm).toContain('aria-disabled="true"')
    expect(noPerm).toContain('Manage outbound')
    expect(draw({ verbs: verbs({ busy: new Set(['o1']) }) })).toContain('Working…')
    expect(draw({ verbs: verbs({ createHeld: 'A label is being bought…' }) })).toContain('A label is being bought…')
  })

  it('Select: each tick box is named by the order number; the bulk bar shows while cards are ticked', () => {
    const html = draw({ selected: ['o1'], actions: createElement('button', { type: 'button' }, 'Create shipment ×1') })
    expect(html).toContain('aria-label="Select 402-1"')
    expect(html).toContain('1 selected')
    expect(html).toContain('Create shipment ×1')
  })

  it('reads with skeleton cards; a list state replaces the cards', () => {
    expect(draw({ rows: null })).toContain('Reading…')
    const empty = text(draw({ rows: [], state: createElement('p', null, 'Nothing to ship — all caught up') }))
    expect(empty).toContain('Nothing to ship — all caught up')
    expect(empty).not.toContain('Create shipment')
  })
})

describe('the row helpers shared by the grid and the cards', () => {
  it('rowActionsOf: On hold → Release; short (not On hold) → Ship what we have; snoozed → Wake', () => {
    expect(rowActionsOf(row({ hold: { shipmentId: 's1', heldAt: null, reason: null } }), 'held')).toEqual({ create: false, partShip: false, wake: false, release: true })
    expect(rowActionsOf(row(SHORT), 'waiting')).toEqual({ create: true, partShip: true, wake: false, release: false })
    expect(rowActionsOf(row({ ...SHORT, snoozedUntil: '2026-12-12T09:00:00.000Z' }), 'snoozed')).toEqual({ create: true, partShip: true, wake: true, release: false })
    expect(rowActionsOf(row(), 'ready')).toEqual({ create: true, partShip: false, wake: false, release: false })
  })
  it('rowHeld and stockDetailOf', () => {
    expect(rowHeld(verbs(), 'o1')).toBeUndefined()
    expect(rowHeld(verbs({ busy: new Set(['o1']) }), 'o1')).toBe('Working…')
    expect(rowHeld(verbs({ heldReason: 'Checking your access…', busy: new Set(['o1']) }), 'o1')).toBe('Checking your access…')
    expect(stockDetailOf(row({ hold: { shipmentId: 's1', heldAt: null, reason: null } }))).toBe('Held: no reason given')
    expect(stockDetailOf(row(SHORT))).toContain('GALE-M: need 2, have 0')
  })
})
