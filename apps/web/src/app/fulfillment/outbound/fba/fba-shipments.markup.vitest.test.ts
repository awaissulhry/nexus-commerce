/**
 * Outbound › FBA shipments — the markup (board O25): R-4 and the notice above the tabs, and the plan window's tab
 * bodies (Overview · SKUs · Shipments · Timeline) and their held buttons. Server markup only (Node, no clicks): the real
 * clicks are `smoke/outbound/fba.spec.ts`.
 */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

import type { FbaPlanView } from '@nexus/shared/fba-send'

vi.mock('next/navigation', () => ({ usePathname: () => '/fulfillment/outbound/fba', useSearchParams: () => new URLSearchParams('') }))
vi.mock('@/lib/workspaces/navigation', () => ({ useRouter: () => ({ push: () => {}, replace: () => {} }) }))
vi.mock('@/lib/workspaces/Link', () => ({
  default: ({ href, children, ...rest }: { href: string; children?: unknown }) => createElement('a', { href, ...rest }, children as never),
}))

const { FbaAbove } = await import('./FbaShipmentsClient')
const { PlanOverview, PlanShipments, PlanSkus, PlanTimeline } = await import('./FbaPlanModal')

/** The actors as the plan read carries them today: an e-mail and a user id. Neither may reach the screen. */
const EMAIL = 'sara.m@example-shop.it'
const USER_ID = '7f3c2a10-4b8e-4d2a-9c61-0e5b7a9d1f42'

const plan = (over: Partial<FbaPlanView> = {}): FbaPlanView => ({
  id: 'pl1', name: 'DE restock GALE 12-09', status: 'READY_TO_SHIP', step: 'TRACKING', source: 'matrix', amazonPlanId: 'wf1',
  market: 'DE', marketplaceId: 'A1PA6795UKMFR9', from: { locationId: 'loc-1', code: 'IT-MAIN', name: 'Main' }, readyToShipOn: '2026-12-10',
  mixedBox: null, skus: 1, units: 3, shippedUnits: 0,
  lines: [{ productId: 'p1', sku: 'GALE-JKT-BLK-L', msku: 'GALE-JKT-BLK-L', quantity: 3, cases: [], looseUnits: 3, prepOwner: 'SELLER', labelOwner: 'SELLER', shippedQuantity: 0, held: true }],
  steps: [], options: null, choice: null,
  shipments: [{
    id: 's1', amazonShipmentId: 'sh1', shipmentConfirmationId: 'FBA19X7K2M', destinationFc: 'LEJ1', status: 'WORKING', units: 3,
    boxes: [{ boxId: 'b1', kind: 'mixed', lengthCm: null, widthCm: null, heightCm: null, weightKg: null, items: [{ msku: 'GALE-JKT-BLK-L', quantity: 3 }] }],
    transport: null, tracking: null, shippedAt: '2026-12-11T09:36:00Z', shippedBy: EMAIL,
  }],
  problems: [], message: null, nextCheckAt: null, createdAt: '2026-12-07T13:10:00Z', createdBy: EMAIL, confirmedAt: '2026-12-08T10:02:00Z',
  confirmedBy: USER_ID, cancelledAt: null,
  can: { edit: false, send: false, discard: false, choose: false, newOptions: false, retry: false, cancel: true },
  ...over,
})

const html = (el: ReturnType<typeof createElement>) => renderToStaticMarkup(el)
const noop = () => {}

describe('above the tabs', () => {
  it('R-4: "Amazon FBA lives in three places" with FBA stock and FBA restock as links', () => {
    const out = html(createElement(FbaAbove, { notice: null, onDismiss: noop }))
    expect(out).toContain('Amazon FBA lives in three places')
    expect(out).toContain('href="/fulfillment/stock/fba-pan-eu"')
    expect(out).toContain('href="/fulfillment/replenishment"')
    expect(out).not.toContain('Draft deleted')
  })

  it('the last press\'s notice sits above R-4', () => {
    const out = html(createElement(FbaAbove, { notice: { tone: 'success', title: 'Draft deleted', description: 'Nothing was at Amazon.' }, onDismiss: noop }))
    expect(out.indexOf('Draft deleted')).toBeLessThan(out.indexOf('Amazon FBA lives in three places'))
  })
})

describe('the plan window', () => {
  it('Overview: the plan card, Also in Nexus, the ready-to-ship sentence', () => {
    const out = html(createElement(PlanOverview, { plan: plan(), error: null, heldReason: null, onRetry: noop, retrying: false, choice: null }))
    for (const word of ['Plan', 'Ready to ship', 'Confirmed with Amazon', 'FBA19X7K2M', 'Also in Nexus', 'FBA stock at Amazon (Stock)', 'What to send next (Replenishment)', 'Final at Amazon']) {
      expect(out).toContain(word)
    }
  })

  it('Overview of a Held plan: the banner says nothing is sent to Amazon now', () => {
    const out = html(createElement(PlanOverview, { plan: plan({ status: 'HELD', message: 'Amazon writes are off.' }), error: null, heldReason: null, onRetry: noop, retrying: false, choice: null }))
    expect(out).toContain('Held: nothing is sent to Amazon now')
    expect(out).toContain('Amazon writes are off.')
  })

  it('Overview of a failed plan: Try again, held with its reason without the permission (never plain disabled)', () => {
    const failed = plan({ status: 'FAILED', message: 'Amazon refused the boxes.', can: { ...plan().can, retry: true } })
    const out = html(createElement(PlanOverview, { plan: failed, error: null, heldReason: 'You need the Manage FBA inbound permission to change FBA shipments.', onRetry: noop, retrying: false, choice: null }))
    expect(out).toContain('Amazon refused the boxes.')
    expect(out).toMatch(/aria-disabled="true"[^>]*aria-description="You need the Manage FBA inbound permission/)
    expect(out).not.toMatch(/<button[^>]* disabled=""/)
  })

  it('never an e-mail or a user id on screen: "A teammate" in their place', () => {
    const out = [
      html(createElement(PlanOverview, { plan: plan(), error: null, heldReason: null, onRetry: noop, retrying: false, choice: null })),
      html(createElement(PlanShipments, { plan: plan(), heldReason: null, onShip: noop, onLabels: noop, labelsBusy: null, labelsNote: null })),
      html(createElement(PlanTimeline, { plan: plan() })),
    ].join('')
    expect(out).not.toContain(EMAIL)
    expect(out).not.toContain('example-shop')
    expect(out).not.toContain(USER_ID)
    expect(out).toContain('A teammate')
  })

  it('an unknown outcome reads as one, never "This did not work"', () => {
    const out = html(createElement(PlanOverview, {
      plan: plan(), error: { tone: 'warning', title: 'Outcome unknown', description: 'No clear answer from Nexus. Press Cancel plan again: it cannot run twice.' },
      heldReason: null, onRetry: noop, retrying: false, choice: null,
    }))
    expect(out).toContain('Outcome unknown')
    expect(out).not.toContain('This did not work')
  })

  it('SKUs: the lines with Amazon SKU, packing and owners', () => {
    const out = html(createElement(PlanSkus, { plan: plan() }))
    for (const word of ['Amazon SKU', 'Prep by', 'Labels by', 'GALE-JKT-BLK-L', '3 loose', 'Seller']) expect(out).toContain(word)
  })

  it('Shipments: a card per shipment with Amazon\'s status; a draft says it is not sent yet', () => {
    const out = html(createElement(PlanShipments, { plan: plan(), heldReason: null, onShip: noop, onLabels: noop, labelsBusy: null, labelsNote: null }))
    expect(out).toContain('FBA19X7K2M')
    expect(out).toContain('Amazon: working')
    expect(out).toContain('Typed when you mark it shipped')
    const draft = html(createElement(PlanShipments, { plan: plan({ status: 'DRAFT', shipments: [] }), heldReason: null, onShip: noop, onLabels: noop, labelsBusy: null, labelsNote: null }))
    expect(draft).toContain('Not sent to Amazon yet')
  })

  it('Timeline: the eight steps in order', () => {
    const out = html(createElement(PlanTimeline, { plan: plan() }))
    const steps = ['Created', 'Packed', 'Boxes sent', 'Options ready', 'Confirmed', 'Labels', 'Shipped', 'At Amazon']
    const at = steps.map((s) => out.indexOf(s))
    expect(at.every((i) => i >= 0)).toBe(true)
    expect([...at].sort((a, b) => a - b)).toEqual(at)
  })
})
