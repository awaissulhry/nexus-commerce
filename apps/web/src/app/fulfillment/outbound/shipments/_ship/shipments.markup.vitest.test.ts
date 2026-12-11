/**
 * Outbound › Shipments — server markup of the sheet's cells (Node, no DOM): the order link and its tags, the carrier
 * line, and the Label to buy action in each of its states (rate read, reading, refused, buying, unsure, manual carrier,
 * no permission). A held button says why (aria-disabled + its reason), never a silent disabled.
 */
import { createElement, type RefObject } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/workspaces/Link', () => ({
  default: ({ href, children, ...rest }: { href: string; children?: unknown }) => createElement('a', { href, ...rest }, children as never),
}))
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children?: unknown }) => createElement('a', { href, ...rest }, children as never),
}))

const { SHIP_CELLS, shipColumns } = await import('./shipmentColumns')
type Ctx = import('./shipmentColumns').ShipGridContext
type Row = import('./shipmentsModel').ShipRow

const text = (markup: string) => markup.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()

const ROW: Row = {
  id: 's1',
  orderId: 'o1',
  status: 'PACKED',
  carrierCode: 'SENDCLOUD',
  createdAt: new Date(2026, 11, 9, 9, 2).toISOString(),
  warehouse: { code: 'IT-MAIN', name: 'Riccione' },
  items: [{ sku: 'XAVIA-GLV-RED-S', quantity: 1, title: 'Racing gloves' }],
  order: { id: 'o1', channel: 'AMAZON', marketplace: 'IT', channelOrderId: '402-1234567-1234567', customerName: 'Marco Rossi', isPrime: true, fulfilment: 'FBM' },
}
const RATE = { id: 's1', priceEur: 6.2, carrier: 'GLS', serviceName: 'GLS Business Parcel 0-2 kg', source: 'SENDCLOUD' }

function ctx(over: Partial<Ctx> = {}): { ref: RefObject<Ctx> } {
  const c: Ctx = {
    tab: 'label_to_buy', now: new Date(2026, 11, 9, 12, 0), rates: { s1: { state: 'read', rate: RATE } }, blocked: {},
    tracked: new Set(), heldReason: null, orderLink: (id) => `/fulfillment/outbound/shipments?order=${id}`, buy: () => {}, track: () => {},
    ...over,
  }
  return { ref: { current: c } }
}

function cell(name: keyof typeof SHIP_CELLS, over: Partial<Ctx> = {}, data: Row = ROW): string {
  return renderToStaticMarkup(createElement(SHIP_CELLS[name] as never, { data, context: ctx(over) } as never))
}

describe('Order cell', () => {
  it('the order number opens the order popup; tags without the channel; channel · buyer under it', () => {
    const out = cell('OrderCell')
    expect(out).toContain('href="/fulfillment/outbound/shipments?order=o1"')
    expect(text(out)).toBe('402-1234567-1234567 FBM Prime Amazon IT · Marco Rossi')
  })
})

describe('Carrier cell', () => {
  it('the rate read names the carrier and service on Label to buy', () => {
    expect(text(cell('CarrierCell'))).toBe('Sendcloud GLS Business Parcel 0-2 kg')
  })
})

describe('Label to buy action', () => {
  it('Buy label · €price when the rate is read', () => {
    const out = cell('ActionCell')
    expect(text(out)).toBe('Buy label · €6.20')
    expect(out).not.toContain('aria-disabled')
  })

  it('held with its reason while reading, refused, buying, unsure, or without permission', () => {
    const reason = (over: Partial<Ctx>) => {
      const out = cell('ActionCell', over)
      expect(out).toContain('aria-disabled="true"')
      return /aria-description="([^"]*)"/.exec(out)?.[1] ?? ''
    }
    expect(reason({ rates: { s1: { state: 'reading' } } })).toBe('Reading the rate…')
    expect(text(cell('ActionCell', { rates: { s1: { state: 'reading' } } }))).toBe('Buy label')
    expect(reason({ rates: { s1: { state: 'none', reason: 'No weight on the parcel' } } })).toBe('No weight on the parcel')
    expect(reason({ blocked: { s1: 'Buying…' } })).toBe('Buying…')
    expect(reason({ blocked: { s1: 'Reload to check first: the last buy did not answer' } })).toBe('Reload to check first: the last buy did not answer')
    expect(reason({ blocked: { s1: 'A label was bought but not recorded on this parcel: open the order and check it first' } })).toContain('not recorded')
    expect(reason({ heldReason: 'You need Manage outbound to buy labels' })).toBe('You need Manage outbound to buy labels')
  })

  it('a manual carrier: Enter tracking, then Tracking saved', () => {
    const manual = { ...ROW, carrierCode: 'MANUAL' }
    expect(text(cell('ActionCell', {}, manual))).toBe('Enter tracking')
    expect(text(cell('ActionCell', { tracked: new Set(['s1']) }, manual))).toBe('Tracking saved')
  })

  it('no action on the other tabs (this PR): the column is hidden and the cell draws nothing', () => {
    expect(cell('ActionCell', { tab: 'label_printed' })).toBe('')
    expect(shipColumns('label_printed').find((c) => c.colId === 'action')?.hide).toBe(true)
    expect(shipColumns('label_to_buy').find((c) => c.colId === 'action')).toMatchObject({ hide: false, pinned: 'right' })
  })
})
