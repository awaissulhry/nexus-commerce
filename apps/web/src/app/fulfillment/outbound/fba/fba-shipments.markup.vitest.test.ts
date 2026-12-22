/**
 * Outbound › FBA shipments — the markup (board O25): the plan window's tab
 * bodies (Overview · SKUs · Shipments · Timeline) and their held buttons. Server markup only (Node, no clicks): the real
 * clicks are `smoke/outbound/fba.spec.ts`.
 */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

import type { FbaPlanView } from '@nexus/shared/fba-send'
import { startForm, summarize } from '@/app/products/[id]/edit/_studio/matrix/fba/sendToFba'
import { planActions } from './fbaShipments'

vi.mock('next/navigation', () => ({ usePathname: () => '/fulfillment/outbound/fba', useSearchParams: () => new URLSearchParams('') }))
vi.mock('@/lib/workspaces/navigation', () => ({ useRouter: () => ({ push: () => {}, replace: () => {} }) }))
vi.mock('@/lib/workspaces/Link', () => ({
  default: ({ href, children, ...rest }: { href: string; children?: unknown }) => createElement('a', { href, ...rest }, children as never),
}))

// The window's frame, drawn in place (a real one is a portal, which server markup leaves out).
vi.mock('@/design-system/patterns', async (original) => ({
  ...(await original<object>()),
  DetailModal: ({ children, footer }: { children?: unknown; footer?: unknown }) => createElement('section', null, children as never, createElement('footer', null, footer as never)),
}))

const { FbaPlanModal, PlanOverview, PlanShipments, PlanTimeline } = await import('./FbaPlanModal')
const { SendQuantities } = await import('./send/SendQuantities')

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

const windowOf = (p: FbaPlanView, isOwner: boolean | null, heldReason: string | null = null) => html(createElement(FbaPlanModal, {
  open: true, plan: p, loading: false, error: null, onRetryRead: noop, readAt: null, tab: 'overview', nav: {}, onClose: noop, heldReason, isOwner,
  onApplied: noop, onChanged: noop, onGone: noop, onNotice: noop, returnFocusTo: () => null,
} as never))
const buttons = (out: string) => (out.match(/<button[^]*?<\/button>/g) ?? [])

describe('a draft: one list, one press', () => {
  const draft = plan({ status: 'DRAFT', step: null, shipments: [], confirmedAt: null, confirmedBy: null, units: 36, skus: 4, can: { ...plan().can, edit: true, send: true, discard: true } })
  const sku = (productId: string, free: number) => ({
    productId, sku: productId, msku: productId, name: `Jacket ${productId}`, caseSizes: [], unitWeightKg: 1.9, unit: { lengthCm: 50, widthCm: 40, heightCm: 10 }, onHand: free, free, freeSealed: [], freeLoose: free,
    prepOwner: null, labelOwner: null, openPlanUnits: 0,
  })
  const line = (productId: string, looseUnits: number) => ({ productId, cases: [], looseUnits })
  const sendDraft = {
    market: 'IT', markets: [{ code: 'IT', marketplaceId: 'm', name: 'Amazon IT', accountId: 'a' }], from: { locationId: 'l', code: 'IT-MAIN', name: 'Main' },
    locations: [{ locationId: 'l', code: 'IT-MAIN', name: 'Main', town: 'Riccione' }], address: { missing: [], summary: '' }, readyToShipOn: '2026-12-23', today: '2026-12-22',
    mixedBox: { lengthCm: 60, widthCm: 40, heightCm: 40, emptyKg: 1, maxKg: 22.5 }, skus: [sku('BLK-M', 10), sku('BLK-L', 31)], lines: [line('BLK-M', 4), line('BLK-L', 25)],
  } as never

  it('the window has one primary button, "Get Amazon’s price", and no Next, no tabs, no second list', () => {
    const out = windowOf(draft, true)
    const primary = buttons(out).filter((b) => /nds-btn[^"]*primary/.test(b))
    expect(primary).toHaveLength(1)
    expect(primary[0]).toContain('Get Amazon’s price')
    expect(out).not.toMatch(/Next:|role="tablist"|Send to Amazon/)
  })

  it('around the list: From, To, Ready, Add SKUs, who preps, the box, the total (the grid draws its rows in a browser only)', () => {
    const form = startForm(sendDraft)
    const parts = {
      draft: sendDraft, form, summary: summarize(sendDraft, form), reading: false, disabled: false, onForm: noop, need: { facts: null, error: null, again: noop },
      onFrom: noop, onMarket: noop, onAdd: noop, onRemove: noop,
    }
    const out = html(createElement(SendQuantities, { plan: draft, parts, now: 0 } as never))
    for (const words of ['From', 'To', 'Ready', 'Add SKUs', 'We prep and label', 'Loose units go in', '2 SKUs · 29 units']) expect(out).toContain(words)
    // Why is closed until it is pressed: a short page.
    expect(out).not.toMatch(/aria-expanded="true"/)
  })
})

describe('the plan window', () => {
  it('Overview: the plan card, Also in Nexus, the ready-to-ship sentence', () => {
    const out = html(createElement(PlanOverview, { plan: plan(), error: null, heldReason: null, onRetry: noop, retrying: false, choice: null }))
    for (const word of ['Plan', 'Ready to ship', 'Confirmed with Amazon', 'FBA19X7K2M', 'Also in Nexus', 'FBA stock at Amazon (Stock)', 'What to send next (Replenishment)', 'Final at Amazon']) {
      expect(out).toContain(word)
    }
  })

  it('Overview of a plan on hold: the banner says nothing is sent to Amazon now, in plain words', () => {
    const out = html(createElement(PlanOverview, { plan: plan({ status: 'HELD', message: 'Amazon writes are off.' }), error: null, heldReason: null, onRetry: noop, retrying: false, choice: null }))
    expect(out).toContain('On hold: nothing is sent to Amazon now')
    expect(out).toContain('Amazon writes are off for this account.')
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

  it('Shipments: a card per shipment with Amazon\'s status; a draft says it is not sent yet', () => {
    const out = html(createElement(PlanShipments, { plan: plan(), heldReason: null, onShip: noop, onLabels: noop, labelsBusy: null, labelsNote: null }))
    expect(out).toContain('FBA19X7K2M')
    expect(out).toContain('Amazon: working')
    expect(out).toContain('None was typed') // shipped without tracking: an honest past, not "typed later"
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

describe('Amazon’s price: one card, one press', () => {
  const ups = (amount: number) => ({ transportationOptionId: `ups-${amount}`, shipmentId: 'sh1', carrierName: 'UPS', carrierCode: 'UPSN', shippingMode: 'GROUND_SMALL_PARCEL', shippingSolution: 'AMAZON_PARTNERED_CARRIER', quote: { cost: { amount, currency: 'EUR' }, expiresAt: null, voidableUntil: '2099-12-23T09:00:00Z' }, preconditions: [] })
  const own = { ...ups(0), transportationOptionId: 'own', carrierName: null, carrierCode: null, shippingSolution: 'USE_YOUR_OWN_CARRIER', quote: null }
  const opt = (id: string, transport: object[], fee: number) => ({
    placementOptionId: id, status: 'OFFERED', expiresAt: null, discounts: [], fees: fee ? [{ type: 'FEE', target: 'Placement Services', description: null, value: { amount: fee, currency: 'EUR' } }] : [],
    shipments: [{ shipmentId: 'sh1', destinationFc: 'MXP5', destinationTown: null, transport, deliveryWindows: [] }],
  })
  const waiting = (placements: object[], over: Partial<FbaPlanView> = {}) => plan({
    status: 'WAITING_FOR_CHOICE', step: 'CONFIRM', shipments: [], confirmedAt: null, confirmedBy: null, message: null, steps: [], costs: null, packing: null,
    options: { readAt: '2026-12-22T09:00:00Z', expiresAt: '2099-12-22T21:00:00Z', placements } as never, can: { ...plan().can, choose: true, askAgain: true, newOptions: false, cancel: true }, ...over,
  } as never)
  const primary = (out: string) => buttons(out).filter((b) => /nds-btn[^"]*primary/.test(b))

  it('the free option is on the card and on the one primary button; the words say what it costs', () => {
    const out = windowOf(waiting([opt('cheap', [ups(10)], 4), opt('free', [ups(23.4), own], 0)]), false)
    expect(primary(out)).toHaveLength(1)
    expect(primary(out)[0]).toContain('Book · €23.40')
    expect(primary(out)[0]).not.toContain('aria-disabled="true"')
    for (const words of ['UPS parcel · 1 shipment to MXP5', 'No Amazon fee', 'Costs €23.40.', 'Change']) expect(out).toContain(words)
    // The other options are closed until "Change".
    expect(out).not.toMatch(/Option A|Pick option|Next:/)
  })

  it('only options with a fee: the Owner books, anybody else is held with the reason', () => {
    const p = waiting([opt('a', [ups(23.4)], 4)])
    expect(primary(windowOf(p, true))[0]).toContain('Book · €27.40 (fee €4.00)')
    expect(primary(windowOf(p, true))[0]).not.toContain('aria-disabled="true"')
    expect(primary(windowOf(p, false))[0]).toMatch(/aria-disabled="true"/)
    expect(windowOf(p, false)).toContain('Only the Owner accepts an Amazon fee')
  })

  it('a booking that came back: nothing was booked, and the button has the new price', () => {
    const out = windowOf(waiting([opt('a', [ups(25.1)], 0)], { message: 'Nothing was booked: Amazon\'s price is now €25.10' }), true)
    expect(out).toContain('Nothing was booked')
    expect(primary(out)[0]).toContain('Book · €25.10')
  })

  it('no carrier of Amazon: no price button, the own carrier in its place', () => {
    const out = windowOf(waiting([opt('a', [own], 0)]), true)
    expect(out).toContain('Amazon offers no carrier for this send')
    expect(primary(out)).toHaveLength(1)
    expect(primary(out)[0]).toContain('Use my own carrier')
  })
})

describe('a send that stands at a packing fee (Owner, 2026-12-17)', () => {
  const stop = (offered: object | null) => plan({
    status: 'FAILED', step: 'PACK', confirmedAt: null, shipments: [], message: 'the same words', packingFee: { offered } as never,
    steps: [{ step: 'PACK', call: null, operationId: null, shipmentId: null, startedAt: '2026-12-17T09:00:00Z', finishedAt: '2026-12-17T09:00:00Z', result: 'FAILED', problems: [], note: null }],
  })
  const offered = { packingOptionId: 'po-1', feeCents: 1250, currency: 'EUR' }

  it('the Owner: a warning and one button with the price; no "Amazon refused", no "Try again"', () => {
    const out = windowOf(stop(offered), true)
    expect(out).toContain('Amazon wants €12.50 to pack this send')
    expect(out).toContain('Only the Owner accepts it. Nothing is booked.')
    const accept = buttons(out).filter((b) => b.includes('Accept €12.50 and go on'))
    expect(accept).toHaveLength(1)
    expect(accept[0]).not.toContain('aria-disabled="true"')
    expect(out).not.toMatch(/Amazon refused|Try again/)
  })

  it('not the Owner: the button is held, with the reason', () => {
    const [accept] = buttons(windowOf(stop(offered), false)).filter((b) => b.includes('Accept €12.50 and go on'))
    expect(accept).toMatch(/aria-disabled="true"/)
    expect(accept).toContain('Only the Owner accepts an Amazon fee')
  })

  it('no clear price: no button to accept; the cancel stays in the menu, as for every stop', () => {
    const out = windowOf(stop(null), true)
    expect(out).toContain('Amazon names no clear price for packing this send')
    expect(buttons(out).some((b) => /Accept/.test(b))).toBe(false)
    expect(planActions(stop(null))).toMatchObject({ cancel: true, retry: false })
  })
})
