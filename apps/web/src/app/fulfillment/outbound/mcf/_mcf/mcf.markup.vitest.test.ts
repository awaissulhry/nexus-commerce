/**
 * Outbound › MCF orders — the markup (boards O27McfOrders, O27McfOrdersPhone): the grid's cells (the order link into the
 * order popup with its MCF tag, the status and its read time, the Amazon ref with tracking, Sync and Cancel… held with a
 * reason) and the phone cards. Server markup only (Node, no clicks): the real clicks are `smoke/outbound/mcf.spec.ts`.
 */
import { createElement, type ComponentType } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

vi.mock('next/navigation', () => ({ usePathname: () => '/fulfillment/outbound/mcf', useSearchParams: () => new URLSearchParams('') }))
vi.mock('@/lib/workspaces/navigation', () => ({ useRouter: () => ({ push: () => {}, replace: () => {} }) }))
vi.mock('@/lib/workspaces/Link', () => ({
  default: ({ href, children, ...rest }: { href: string; children?: unknown }) => createElement('a', { href, ...rest }, children as never),
}))

const { mcfColumns } = await import('./McfClient')
const { McfCards } = await import('./McfCards')
const { mcfRowView } = await import('./mcfModel')
type Verbs = import('./McfCards').McfVerbs

const NOW = new Date(2026, 11, 11, 10, 36).getTime()
const processing = mcfRowView({
  id: 'mc1', orderId: 'o1', channelOrderId: '#4460', channel: 'SHOPIFY', amazonFulfillmentOrderId: 'MCF-4460', status: 'PROCESSING',
  trackingNumber: null, carrier: null, requestedAt: new Date(2026, 11, 8, 18, 7).toISOString(), lastSyncedAt: new Date(2026, 11, 11, 10, 30).toISOString(),
  lastError: null, order: { marketplace: null, customerName: 'Hanna Klein' },
  items: [{ sku: 'GALE-JKT-BLK-L', quantity: 1, title: 'GALE Touring Jacket', variant: 'Black · L', thumbnailUrl: null }],
}, NOW)
const complete = { ...processing, id: 'mc3', orderId: 'o3', orderNumber: '13-11900-70415', canCancel: false, trackingText: 'DHL · JJD000390012345678', tracked: true }

const verbs = (over: Partial<Verbs> = {}): Verbs => ({
  sync: () => {}, cancel: () => {}, orderLink: (r) => `/fulfillment/outbound/mcf?order=${r.orderId}`, heldReason: null, syncing: new Set(), ...over,
})

function cell(colId: string, data: typeof processing, v: Verbs = verbs()): string {
  const col = mcfColumns({ current: v }).find((c) => c.colId === colId)!
  const Renderer = col.cellRenderer as ComponentType<Record<string, unknown>>
  return renderToStaticMarkup(createElement(Renderer, { data, ...(col.cellRendererParams as object) }))
}

describe('the grid (O27McfOrders)', () => {
  it('the columns, in the board\'s order', () => {
    expect(mcfColumns({ current: verbs() }).map((c) => c.headerName)).toEqual(['Order', 'Channel', 'Status', 'Items', 'Created', 'Amazon ref', 'Action'])
  })

  it('the order number opens the order popup; the MCF tag and the buyer', () => {
    const out = cell('order', processing)
    expect(out).toContain('href="/fulfillment/outbound/mcf?order=o1"')
    expect(out).toContain('#4460')
    expect(out).toContain('>MCF<')
    expect(out).toContain('Hanna Klein')
  })

  it('the status as a step line (board O27): its word, "Step 4 of 5", the read time; the ref with its tracking dot', () => {
    const st = cell('status', processing)
    expect(st).toContain('data-layout="compact"')
    expect(st).toContain('Processing')
    expect(st).toContain('Step 4 of 5')
    expect(st).toContain('read Today 10:30')
    expect(st.match(/nds-milestones-dot"/g)).toHaveLength(5)
    const ref = cell('ref', processing)
    expect(ref).toContain('MCF-4460')
    // No tracking yet: an empty ring, the words for a screen reader only.
    expect(ref).toMatch(/<span class="nds-vh">No tracking yet<\/span>/)
    expect(ref).not.toContain('data-on')
    expect(cell('ref', complete)).toContain('data-on')
  })

  it('Sync (named for the order) and Cancel… while Amazon may cancel; a finished order has Sync only', () => {
    const open = cell('action', processing)
    expect(open).toContain('aria-label="Sync #4460 from Amazon"')
    expect(open).toContain('Cancel…')
    const done = cell('action', complete)
    expect(done).toContain('aria-label="Sync 13-11900-70415 from Amazon"')
    expect(done).not.toContain('Cancel…')
  })

  it('without the permission both are held with the reason, never plain disabled', () => {
    const held = 'You need the Adjust inventory permission to sync or cancel MCF orders.'
    const out = cell('action', processing, verbs({ heldReason: held }))
    expect(out).toContain('aria-disabled="true"')
    expect(out).toContain(held)
    expect(out).not.toMatch(/\sdisabled=""/)
  })

  it('a row being read says so', () => {
    expect(cell('action', processing, verbs({ syncing: new Set(['mc1']) }))).toContain('Reading from Amazon…')
  })
})

describe('the phone cards (O27McfOrdersPhone)', () => {
  it('a card per order: link, status, channel · buyer · MCF, the ref and date, tracking, Sync and Cancel', () => {
    const out = renderToStaticMarkup(createElement(McfCards, { rows: [processing, complete], count: '2 MCF orders', state: null, verbs: verbs() }))
    expect(out).toContain('href="/fulfillment/outbound/mcf?order=o1"')
    expect(out).toContain('Shopify · Hanna Klein')
    expect(out).toContain('MCF-4460</span> · Tue 8 Dec 18:07')
    expect(out).toContain('DHL · JJD000390012345678')
    // Each card's buttons are named for their order.
    expect(out).toContain('aria-label="Sync #4460 from Amazon"')
    expect(out).toContain('aria-label="Sync 13-11900-70415 from Amazon"')
    expect(out).toContain('aria-label="Cancel #4460 at Amazon…"')
    expect(out).not.toContain('aria-label="Cancel 13-11900-70415 at Amazon…"')
    expect(out.match(/>Cancel</g)).toHaveLength(1) // board O27Phone: "Cancel" on a card
  })
})
