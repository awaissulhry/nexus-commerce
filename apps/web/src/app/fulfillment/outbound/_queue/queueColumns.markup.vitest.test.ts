/**
 * Outbound › Ship queue — server markup of the grid's cells (board O02ShipQueue), drawn from the column defs as the grid
 * draws them: the Order link and tags, the Items line, the Stock Holds link, the Carrier · rate cell and the Action words.
 */
import { createElement, type ComponentType } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

vi.mock('next/link', () => ({
  default: ({ href, children, scroll: _s, ...rest }: { href: string; children?: unknown; scroll?: boolean }) => createElement('a', { href, ...rest }, children as never),
}))
vi.mock('@/lib/workspaces/Link', () => ({
  default: ({ href, children, scroll: _s, ...rest }: { href: string; children?: unknown; scroll?: boolean }) => createElement('a', { href, ...rest }, children as never),
}))

const { shipQueueColumns } = await import('./queueColumns')
type Verbs = import('./queueColumns').RowVerbs
type Row = import('./queueModel').QueueOrder
type BulkRate = import('./queueModel').BulkRate
type PriceRead = import('./queueModel').PriceRead

const row = (over: Partial<Row> = {}): Row => ({
  id: 'o1', channel: 'AMAZON', marketplace: 'IT', channelOrderId: '402-1', status: 'PENDING', customerName: 'Ada', customerEmail: 'ada@example.com',
  shippingAddress: null, shipToCountry: 'IT', purchaseDate: null, shipByDate: null, isPrime: true, isBusinessOrder: true, fulfilment: 'FBM',
  totalPrice: 59.9, currencyCode: 'EUR', createdAt: '2026-12-09T08:00:00.000Z', itemCount: 2, totalQuantity: 3,
  items: [
    { id: 'i1', sku: 'GALE-M', quantity: 2, productId: 'p1', price: 20, title: 'GALE jacket', variant: 'Black / M', thumbnailUrl: null },
    { id: 'i2', sku: 'GALE-L', quantity: 1, productId: 'p2', price: 19.9, title: 'GALE jacket', variant: 'Black / L', thumbnailUrl: null },
  ],
  urgency: 'TODAY', stockState: 'READY', shortUnits: 0, shortLines: [], snoozedUntil: null, snoozedBy: null, ...over,
})

const verbs = (over: Partial<Verbs> = {}): { current: Verbs } => ({
  current: {
    create: () => {}, release: () => {}, wake: () => {}, partShip: () => {}, orderHref: (id) => `/fulfillment/outbound?order=${id}`, busy: new Set(), heldReason: null,
    tab: 'ready', carrierConnected: true, rates: null, ...over,
  },
})

function cell(colId: string, data: Row, v = verbs()): string {
  const col = shipQueueColumns(v).find((c) => c.colId === colId)!
  // As AG Grid draws it: the row's params only (AG copies a colDef's plain objects, so nothing may ride there).
  const params = { data }
  return renderToStaticMarkup(createElement(col.cellRenderer as ComponentType<typeof params>, params))
}
const text = (markup: string) => markup.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()

describe('ship queue cells', () => {
  it('🔴 an order that a person must look at first says why in its row, under the ship-by time, where nothing else stands', () => {
    const why = 'The buyer wants size 43, not 42'
    const out = cell('shipBy', row({ askFirst: why }))
    expect(text(out)).toBe(`No ship-by date ${why}`)
    expect(out).toContain(`aria-label="Look first: ${why}"`)
    expect(text(cell('shipBy', row()))).toBe('No ship-by date')
    // Its cancel is open already: the Stock line says so, and one line is enough.
    expect(text(cell('shipBy', row({ askFirst: why, wait: { kind: 'CANCEL', reason: 'x' } })))).toBe('No ship-by date')
  })
  it('no colDef carries page state: AG Grid deep-copies cellRendererParams, which would freeze the ref', () => {
    for (const col of shipQueueColumns(verbs())) expect(col.cellRendererParams, col.colId).toBeUndefined()
  })

  it('a cell reads the LIVE ref: a change after the columns are built shows on the next draw', () => {
    const v = verbs()
    const cols = shipQueueColumns(v)
    const held = row({ hold: { shipmentId: 's1', heldAt: null, reason: null } })
    const draw = (colId: string, data: Row) => {
      const col = cols.find((c) => c.colId === colId)!
      return renderToStaticMarkup(createElement(col.cellRenderer as ComponentType<{ data: Row }>, { data }))
    }
    expect(text(draw('rate', held))).toBe('Reading…')
    v.current = { ...v.current, rates: new Map<string, BulkRate>([['s1', { id: 's1', priceEur: 6.2, carrier: 'GLS', serviceName: 'GLS Business', serviceCode: '101', source: 'SENDCLOUD' }]]) }
    expect(text(draw('rate', held))).toBe('€6.20 · GLS Business Sendcloud')
    v.current = { ...v.current, carrierConnected: false }
    expect(text(draw('rate', { ...held, channel: 'EBAY' }))).toContain('Needs a carrier')
  })

  it('columns in board order', () => {
    expect(shipQueueColumns(verbs()).map((c) => c.headerName)).toEqual(['Order', 'Customer', 'Ship to', 'Items', 'Stock', 'Value', 'Ship by', 'Carrier · rate', 'Action'])
  })

  it('Order: the order number links to the popup; tags Amazon IT · FBM · Prime · Business', () => {
    const out = cell('order', row())
    expect(out).toContain('<a href="/fulfillment/outbound?order=o1" class="nds-cell-title-link" title="Open the order">402-1</a>')
    expect(text(out)).toBe('402-1 Amazon IT FBM Prime Business')
  })

  it('Items: the first title "+1 more", "SKU × qty · variant", "n lines · m units" as its title', () => {
    const out = cell('items', row())
    expect(out).toContain('title="2 lines · 3 units"')
    expect(text(out)).toContain('GALE jacket')
    expect(text(out)).toContain('+1 more')
    expect(text(out)).toContain('GALE-M × 2 · Black / M')
  })

  it('Stock: a Holds link to Stock › Holds in a new tab on Waiting for stock when a line is short', () => {
    const short = row({ stockState: 'SHORT', shortUnits: 2, shortLines: [{ sku: 'GALE-M', productId: 'p1', need: 2, have: 0, reason: 'SHORT' }] })
    const waiting = cell('stock', short, verbs({ tab: 'waiting' }))
    expect(waiting).toContain('href="/fulfillment/stock/reserved"')
    expect(waiting).toContain('target="_blank"')
    expect(waiting).toContain('title="Opens Stock › Holds: which orders hold these units"')
    expect(text(waiting)).toContain('0 of 2 · GALE-M')
    expect(waiting).toContain('role="meter"')
    expect(waiting).toContain('aria-valuetext="0 of 2"')
    expect(cell('stock', short, verbs({ tab: 'ready' }))).not.toContain('reservations')
  })

  it('Stock (visual pass): a check named "Stock covers every line"; a line with no product says Not linked; past two lines "+n"', () => {
    expect(cell('stock', row())).toContain('aria-label="Stock covers every line"')
    const unlinked = row({ stockState: 'SHORT', shortUnits: 0, shortLines: [{ sku: 'MOSS-KEY-OLV', productId: null, need: 1, have: 0, reason: 'UNLINKED' }] })
    expect(text(cell('stock', unlinked))).toBe('Not linked MOSS-KEY-OLV')
    const three = row({ stockState: 'SHORT', shortUnits: 4, shortLines: ['A', 'B', 'C'].map((sku) => ({ sku, productId: 'p', need: 2, have: 1, reason: 'SHORT' as const })) })
    expect(text(cell('stock', three))).toBe('1 of 2 · A 1 of 2 · B +1')
  })

  it('Stock on hold: the hold kind as a Pill, the full reason in its tooltip and name', () => {
    const out = cell('stock', row({ hold: { shipmentId: 's1', heldAt: null, reason: 'Auto-held by rule "Orders over €500"' } }), verbs({ tab: 'held' }))
    expect(text(out)).toContain('Rule')
    expect(out).toContain('aria-label="On hold: Auto-held by rule &quot;Orders over €500&quot;"')
  })

  it('Ship by (visual pass): the DueCell bar for an overdue order; plain words for later', () => {
    const late = cell('shipBy', row({ urgency: 'OVERDUE', shipByDate: new Date(Date.now() - 5 * 3_600_000).toISOString() }))
    expect(late).toContain('data-variant="bar"')
    expect(text(late)).toMatch(/^Late [45] h$/)
    expect(text(cell('shipBy', row({ urgency: 'UNKNOWN', shipByDate: null })))).toBe('No ship-by date')
  })

  it('Carrier · rate without a shipment: "Price" asks for this order only; held while a product has no weight', () => {
    const asked: string[] = []
    const v = verbs({ askPrice: (id) => asked.push(id) })
    const out = cell('rate', row(), v)
    expect(text(out)).toBe('Price')
    expect(out).toContain('aria-label="Price of a label for 402-1"')
    expect(asked, 'drawing asks nothing').toEqual([])
    const held = cell('rate', row({ noWeightSku: 'GALE-M' }))
    expect(held).toContain('aria-disabled="true"')
    expect(held).toContain('aria-description="GALE-M has no weight in Nexus.')
  })

  it('Carrier · rate without a shipment: the answer, with what it counts; a refusal in its own words', () => {
    const price = { priceEur: 4.9, currencyCode: 'EUR', carrier: 'poste', serviceName: 'Poste Standard', source: 'SENDCLOUD', weightGrams: 1400, warehouseCode: 'IT-N', rule: null }
    const at = (read: PriceRead) => cell('rate', row(), verbs({ prices: new Map([['o1', read]]) }))
    expect(text(at({ state: 'reading' }))).toBe('Reading…')
    expect(text(at({ state: 'read', price }))).toBe('€4.90 Poste Standard')
    expect(at({ state: 'read', price })).toContain('Poste Standard · Sendcloud · IT-N. The cheapest one. For 1.4 kg: the weight of the products. The box is not counted')
    expect(at({ state: 'read', price: { ...price, rule: 'GLS for Italy' } })).toContain('By the rule “GLS for Italy”')
    const none = at({ state: 'none', why: 'No carrier gave a price.' })
    expect(none).toContain('aria-label="No rate: No carrier gave a price."')
    expect(text(none)).toBe('No rate Ask again')
  })

  it('🔴 Stock of an order that is held without a parcel: the kind, and the reason under it; a cancel at the channel says its reason too', () => {
    const out = cell('stock', row({ hold: null, wait: { kind: 'UNTIL_RELEASED', reason: 'Wait for the address' } }), verbs({ tab: 'held' }))
    expect(out).toContain('aria-label="On hold: Wait for the address"')
    expect(text(out)).toMatch(/^Address .*Wait for the address$/)
    expect(text(cell('stock', row({ hold: null, snoozedUntil: '2126-12-12T09:00:00.000Z', wait: { kind: 'HOLD', reason: 'Check the buyer' } }), verbs({ tab: 'held' })))).toMatch(/Check the buyer · until \S/)
    expect(text(cell('action', row({ hold: null, wait: { kind: 'UNTIL_RELEASED', reason: 'x' } }), verbs({ tab: 'held' })))).toBe('Release')
    expect(text(cell('stock', row({ wait: { kind: 'CANCEL', reason: 'A cancel is asked' } }), verbs({ tab: 'snoozed' })))).toBe('Stands still: A cancel is asked')
  })

  it('Carrier · rate on hold: reading, the chip, no rate, needs a carrier', () => {
    const held = row({ hold: { shipmentId: 's1', heldAt: null, reason: 'Address check' } })
    expect(text(cell('rate', held))).toBe('Reading…')
    const rates = new Map<string, BulkRate>([['s1', { id: 's1', priceEur: 5.92, carrier: 'Poste Italiane', serviceName: 'Crono', serviceCode: 'c', source: 'AMAZON_BUY_SHIPPING' }]])
    expect(text(cell('rate', held, verbs({ tab: 'held', rates })))).toBe('€5.92 · Poste Italiane Crono Amazon Buy Shipping')
    const bad = new Map<string, BulkRate>([['s1', { id: 's1', error: 'Weight missing.' }]])
    expect(cell('rate', held, verbs({ tab: 'held', rates: bad }))).toContain('aria-label="No rate: Weight missing."')
    const ebay = row({ channel: 'EBAY', hold: { shipmentId: 's2', heldAt: null, reason: null } })
    expect(text(cell('rate', ebay, verbs({ tab: 'held', carrierConnected: false })))).toBe('Needs a carrier Sendcloud is not connected')
  })

  it('Action: Create shipment; a short order says "Create anyway…" and what is short; held rows Release', () => {
    expect(text(cell('action', row()))).toBe('Create shipment')
    const short = row({ stockState: 'SHORT', shortUnits: 2, shortLines: [{ sku: 'GALE-M', productId: 'p1', need: 2, have: 0, reason: 'SHORT' }] })
    const out = cell('action', short)
    expect(text(out)).toBe('Create anyway… Ship what we have')
    expect(out).toContain('aria-label="Create a shipment for the whole order although 2 units are short; asks first"')
    expect(text(cell('action', row({ hold: { shipmentId: 's1', heldAt: null, reason: null } })))).toBe('Release')
  })

  it('Action (board O03): a short order on every tab but On hold adds a live "Ship what we have" for its own id; held without the right', () => {
    const short = row({ id: 'o9', stockState: 'SHORT', shortUnits: 2, shortLines: [{ sku: 'GALE-M', productId: 'p1', need: 2, have: 0, reason: 'SHORT' }] })
    const asked: string[] = []
    const v = verbs({ tab: 'waiting', partShip: (id) => asked.push(id) })
    const out = cell('action', short, v)
    expect(text(out)).toBe('Create anyway… Ship what we have')
    expect(out).not.toContain('Coming later')
    expect(text(cell('action', { ...short, snoozedUntil: '2026-12-12T09:00:00.000Z' }, verbs({ tab: 'snoozed' })))).toBe('Create anyway… Ship what we have Wake')
    expect(text(cell('action', { ...short, hold: { shipmentId: 's1', heldAt: null, reason: null } }, verbs({ tab: 'held' })))).toBe('Release')
    expect(text(cell('action', row(), verbs({ tab: 'waiting' })))).toBe('Create shipment')
    const held = cell('action', short, verbs({ tab: 'waiting', heldReason: "You need 'Manage outbound' to change the ship queue." }))
    expect(held.match(/aria-disabled="true"/g)?.length).toBe(2)
    expect(held).toContain("You need &#x27;Manage outbound&#x27; to change the ship queue.")
    v.current.partShip('o9')
    expect(asked).toEqual(['o9'])
  })
})
