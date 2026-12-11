import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

import type { FbaPlanView, FbaSendSku } from '@nexus/shared/fba-send'

import { OUTBOUND_NAV } from '../_shell/outbound-nav'
import {
  NEW_DRAFT, TEAMMATE, draftMarket, marketHeld, writeOutcome,
  EMPTY, KEY_HINTS, NOTICES, R4, addedSkus, automationLink, cancelAsk, cardPlace, countWords, cursorWalk, dayText,
  defaultView, fnskuHref, heldBanner, linesOfPlan, linesWithAdded, overviewItems, pageCountOf, parseFbaParams, planActions, planHead,
  planTabs, productChoices, productSearchUrl, sendAsk, shipAsk, shipmentCards, shipmentRow, skuRows, SKU_COLUMNS, statusWord, tabLabel, viewOf,
  withFbaParams,
} from './fbaShipments'

/**
 * Outbound › FBA shipments (plan U9, boards O25FbaShipments / O25FbaShipmentsPhone) — the pure model: the address, the
 * rows and cards, the plan's window in words, what may be pressed, the confirms, New draft's picks.
 */

/** What the plan read carries as the actors today: an e-mail and a user id — never shown. */
const EMAIL = 'sara.m@example-shop.it'
const USER_ID = '7f3c2a10-4b8e-4d2a-9c61-0e5b7a9d1f42'

type Shipment = FbaPlanView['shipments'][number]
const shipment = (over: Partial<Shipment> = {}): Shipment => ({
  id: 's1', amazonShipmentId: 'sh1', shipmentConfirmationId: 'FBA19X7K2M', destinationFc: 'LEJ1', status: 'WORKING', units: 7,
  boxes: [{ boxId: 'FBA19X7K2MU000001', kind: 'mixed', lengthCm: 60, widthCm: 40, heightCm: 40, weightKg: 9, items: [{ msku: 'GALE-JKT-BLK-L', quantity: 3 }, { msku: 'XAVIA-HLM-WHT-L', quantity: 4 }] }],
  transport: null, tracking: null, shippedAt: null, shippedBy: null,
  ...over,
})

const plan = (over: Partial<FbaPlanView> = {}): FbaPlanView => ({
  id: 'pl1', name: 'DE restock GALE 12-09', status: 'READY_TO_SHIP', step: 'TRACKING', source: 'matrix', amazonPlanId: 'wf1',
  market: 'DE', marketplaceId: 'A1PA6795UKMFR9', from: { locationId: 'loc-1', code: 'IT-MAIN', name: 'Main' }, readyToShipOn: '2026-12-10',
  mixedBox: null, skus: 2, units: 7, shippedUnits: 0,
  lines: [
    { productId: 'p1', sku: 'GALE-JKT-BLK-L', msku: 'GALE-JKT-BLK-L', quantity: 3, cases: [], looseUnits: 3, prepOwner: 'SELLER', labelOwner: 'SELLER', shippedQuantity: 0, held: true },
    { productId: 'p2', sku: 'XAVIA-HLM-WHT-L', msku: null, quantity: 4, cases: [], looseUnits: 4, prepOwner: null, labelOwner: 'AMAZON', shippedQuantity: 0, held: true },
  ],
  steps: [], options: null, choice: null, shipments: [shipment()],
  problems: [], message: null, nextCheckAt: null, createdAt: '2026-12-07T13:10:00Z', createdBy: EMAIL, confirmedAt: '2026-12-08T10:02:00Z',
  confirmedBy: USER_ID, cancelledAt: null,
  can: { edit: false, send: false, discard: false, choose: false, newOptions: false, retry: false, cancel: true },
  ...over,
})

const draftPlan = () => plan({
  id: 'd1', name: '', status: 'DRAFT', step: 'CREATE', amazonPlanId: null, shipments: [], confirmedAt: null, confirmedBy: null, readyToShipOn: null,
  can: { edit: true, send: true, discard: true, choose: false, newOptions: false, retry: false, cancel: false },
})

const UTC = { timeZone: 'UTC', now: Date.parse('2026-12-11T12:00:00Z') }

describe('the address', () => {
  it('reads ?view, ?plan, ?tab and ?page; anything unknown falls back', () => {
    expect(parseFbaParams('view=done&plan=pl1&tab=skus&page=3')).toEqual({ view: 'done', plan: 'pl1', tab: 'skus', page: 3 })
    expect(parseFbaParams('view=DRAFTS&tab=nope&page=-2')).toEqual({ view: null, plan: null, tab: 'overview', page: 1 })
    expect(viewOf('active')).toBe('active')
    expect(viewOf(null)).toBeNull()
  })

  it('another tab closes the plan and goes back to page 1; opening a plan keeps the tab; closing it drops its tab', () => {
    expect(withFbaParams('view=drafts&plan=a&tab=skus&page=2', { view: 'active' })).toBe('?view=active')
    expect(withFbaParams('view=drafts&page=2', { plan: 'b', tab: 'overview' })).toBe('?view=drafts&page=2&plan=b')
    expect(withFbaParams('view=drafts&plan=b&tab=timeline', { plan: null })).toBe('?view=drafts')
    expect(withFbaParams('plan=x', { tab: 'shipments' })).toBe('?plan=x&tab=shipments')
    expect(withFbaParams('view=done&page=2', { page: 1 })).toBe('?view=done')
    expect(withFbaParams('order=o1', { view: 'done' })).toBe('?order=o1&view=done')
  })

  it('with no tab named: Drafts while there is one, else In progress, else Drafts', () => {
    expect(defaultView(null)).toBe('drafts')
    expect(defaultView({ drafts: 1, active: 4, done: 9 })).toBe('drafts')
    expect(defaultView({ drafts: 0, active: 4, done: 9 })).toBe('active')
    expect(defaultView({ drafts: 0, active: 0, done: 9 })).toBe('drafts')
  })

  it('pages: 50 a page, the cursor walk reads from the last page it knows', () => {
    expect(pageCountOf(null)).toBe(1)
    expect(pageCountOf(50)).toBe(1)
    expect(pageCountOf(51)).toBe(2)
    expect(cursorWalk([null], 1)).toEqual({ readPage: 1, cursor: null })
    expect(cursorWalk([null, 'c2'], 2)).toEqual({ readPage: 2, cursor: 'c2' })
    expect(cursorWalk([null, 'c2'], 4)).toEqual({ readPage: 2, cursor: 'c2' })
    expect(cursorWalk([null], 3)).toEqual({ readPage: 1, cursor: null })
  })
})

describe('the list (board O25)', () => {
  it('the tabs say Drafts · In progress · Done; the empty words per tab', () => {
    expect(['drafts', 'active', 'done'].map((v) => tabLabel(v as 'drafts'))).toEqual(['Drafts', 'In progress', 'Done'])
    expect(EMPTY.drafts.title).toBe('No drafts')
    expect(EMPTY.active.title).toBe('Nothing in progress')
    expect(EMPTY.done.title).toBe('Nothing done yet')
    expect(countWords(1)).toBe('1 shipment')
    expect(countWords(3)).toBe('3 shipments')
  })

  it('one row in words: name, FBA15…, To + FC, From, SKUs, units, boxes, status with a dot, when it last moved', () => {
    const row = shipmentRow(plan(), UTC)
    expect(row).toMatchObject({
      id: 'pl1', name: 'DE restock GALE 12-09', conf: 'FBA19X7K2M', to: 'Amazon DE', fc: 'LEJ1', from: 'IT-MAIN', skus: 2, units: 7, boxes: '1',
      status: 'Ready to ship', tone: 'warning', dot: true, sizeText: '2 SKUs · 7 units · 1 box', labels: true, why: null, updatedAt: '2026-12-08T10:02:00Z',
    })
    expect(cardPlace(row)).toBe('Amazon DE · LEJ1 · from IT-MAIN')
  })

  it('a draft: "Not sent yet", no FC, no boxes; a nameless one shows its id; no FNSKU labels button', () => {
    const row = shipmentRow(draftPlan(), UTC)
    expect(row).toMatchObject({ name: 'Plan #d1', conf: 'Not sent yet', fc: '—', boxes: '—', status: 'Draft', labels: false, sizeText: '2 SKUs · 7 units' })
    expect(cardPlace(row)).toBe('Amazon DE · from IT-MAIN')
  })

  it('every status is a pill with a dot, as the board draws it (lead R4): Shipped is a success pill with a dot', () => {
    expect(shipmentRow(plan({ status: 'SHIPPED' }), UTC)).toMatchObject({ status: 'Shipped', tone: 'success', dot: true })
    expect(shipmentRow(draftPlan(), UTC)).toMatchObject({ status: 'Draft', tone: 'neutral', dot: true })
    expect(shipmentRow(plan({ status: 'CANCELLED' }), UTC)).toMatchObject({ tone: 'neutral', dot: true })
  })

  it('send switched off: the plan is "Held" with its sentence (never "On hold")', () => {
    const p = plan({ status: 'HELD', message: 'Amazon writes are off (NEXUS_ENABLE_FBA_INBOUND_SEND).', shipments: [] })
    expect(statusWord('HELD')).toBe('Held')
    expect(shipmentRow(p)).toMatchObject({ status: 'Held', tone: 'warning', dot: true, why: 'Amazon writes are off (NEXUS_ENABLE_FBA_INBOUND_SEND).' })
    expect(heldBanner(p)).toEqual({ title: 'Held: nothing is sent to Amazon now', text: 'Amazon writes are off (NEXUS_ENABLE_FBA_INBOUND_SEND).' })
    expect(heldBanner(plan())).toBeNull()
  })
})

describe('the links: R-4, FBA automation, FNSKU labels', () => {
  it('R-4 goes to FBA stock and FBA restock (the cross links)', () => {
    expect(R4.title).toBe('Amazon FBA lives in three places')
    expect(R4.stock).toEqual({ label: 'FBA stock', href: '/fulfillment/stock/fba-pan-eu' })
    expect(R4.restock).toEqual({ label: 'FBA restock', href: '/fulfillment/replenishment' })
  })

  it('FBA automation opens its page (live since U12 PR 1); FNSKU labels opens the labels page with the plan', () => {
    const a = automationLink()
    expect(a).toEqual({ href: '/fulfillment/outbound/fba/automation', held: null })
    expect(fnskuHref('pl1')).toBe('/fulfillment/outbound/fba/labels?plan=pl1')
    expect(fnskuHref()).toBe('/fulfillment/outbound/fba/labels')
  })

  it('the menu: Fulfillment › Outbound › Amazon ships › FBA shipments', () => {
    const amazon = OUTBOUND_NAV.find((g) => g.id === 'amazon')
    expect(amazon?.items.some((i) => i.href === '/fulfillment/outbound/fba' && i.label === 'FBA shipments')).toBe(true)
  })
})

describe('the plan window', () => {
  it('the head and the tabs with their counts (SKUs = lines, Shipments = Amazon\'s)', () => {
    expect(planHead(plan())).toMatchObject({ title: 'DE restock GALE 12-09', subtitle: 'Amazon DE · LEJ1 · from IT-MAIN', status: 'Ready to ship' })
    expect(planTabs(plan())).toEqual([
      { id: 'overview', label: 'Overview', count: undefined },
      { id: 'skus', label: 'SKUs', count: 2 },
      { id: 'shipments', label: 'Shipments', count: 1 },
      { id: 'timeline', label: 'Timeline', count: undefined },
    ])
    expect(planTabs(draftPlan())[2].count).toBe(0)
    expect(planTabs(null).every((t) => t.count === undefined)).toBe(true)
  })

  it('Overview: the plan card in three columns, only what the server sent', () => {
    const items = Object.fromEntries(overviewItems(plan(), UTC).map((i) => [i.label, i.value]))
    expect(items).toMatchObject({ To: 'Amazon DE · LEJ1', From: 'IT-MAIN', 'Ready to ship': 'Thu 10 Dec', SKUs: '2', Units: '7', Boxes: '1', Shipment: 'FBA19X7K2M' })
    const draft = Object.fromEntries(overviewItems(draftPlan(), UTC).map((i) => [i.label, i.value]))
    expect(draft).toMatchObject({ 'Ready to ship': '—', 'Confirmed with Amazon': '—', Shipment: 'Not sent yet', Boxes: '—' })
    expect(dayText('2026-12-10')).toBe('Thu 10 Dec')
    expect(dayText('nope')).toBe('nope')
  })

  it('SKUs (board O25): Product (the title with the SKU under it), Amazon SKU, packing, owners, units', () => {
    expect(SKU_COLUMNS).toEqual(['Product', 'Amazon SKU', 'Cases', 'Prep by', 'Labels by', 'Units'])
    // Titles read from Nexus: the product's title first, the SKU under it.
    expect(skuRows(plan(), { p1: 'GALE Touring Jacket · Black · L' })).toEqual([
      { id: 'p1', product: { title: 'GALE Touring Jacket · Black · L', sku: 'GALE-JKT-BLK-L' }, cells: ['GALE-JKT-BLK-L', '3 loose', 'Seller', 'Seller', '3'] },
      // No title known (not read yet, or the read failed): the SKU stands alone, never twice.
      { id: 'p2', product: { title: null, sku: 'XAVIA-HLM-WHT-L' }, cells: ['—', '4 loose', '—', 'Amazon', '4'] },
    ])
  })

  it('Shipments: one card per shipment; tracking typed at Mark shipped', () => {
    const [card] = shipmentCards(plan(), UTC)
    expect(card).toMatchObject({ id: 's1', title: 'FBA19X7K2M', amazon: 'Amazon: working', canShip: true, canLabels: true })
    expect(Object.fromEntries(card.items.map((i) => [i.label, i.value]))).toMatchObject({ 'Fulfilment centre': 'LEJ1', Units: '7', Boxes: '1', Tracking: 'Typed when you mark it shipped', Shipped: '—' })
    const shipped = plan({ status: 'SHIPPED', shipments: [shipment({ shippedAt: '2026-12-11T09:36:00Z', shippedBy: 'you', tracking: { boxes: [{ boxId: 'b', trackingId: '1Z8E' }], sentAt: null } })] })
    const after = shipmentCards(shipped, UTC)[0]
    expect(after.canShip).toBe(false)
    expect(after.items.find((i) => i.label === 'Tracking')?.value).toBe('1Z8E')
  })

  it('what may be pressed: a draft deletes and sends; ready to ship cancels, ships, prints; shipped only prints', () => {
    expect(planActions(draftPlan())).toMatchObject({ draft: true, cancel: false, ship: null, boxLabels: null, fnsku: false })
    const ready = planActions(plan())
    expect(ready).toMatchObject({ draft: false, cancel: true, fnsku: true, retry: false })
    expect(ready.ship?.id).toBe('s1')
    expect(ready.boxLabels?.id).toBe('s1')
    const shipped = planActions(plan({ status: 'SHIPPED', can: { ...plan().can, cancel: false }, shipments: [shipment({ shippedAt: '2026-12-11T09:36:00Z' })] }))
    expect(shipped).toMatchObject({ cancel: false, ship: null, fnsku: false })
    expect(shipped.boxLabels?.id).toBe('s1')
    expect(planActions(plan({ status: 'FAILED', can: { ...plan().can, retry: true } })).retry).toBe(true)
  })
})

describe('never an e-mail or an id as a name (lead ruling)', () => {
  it('Created, Confirmed and Shipped show the time and "A teammate" — never the e-mail or the user id', () => {
    const shipped = plan({ status: 'SHIPPED', shipments: [shipment({ shippedAt: '2026-12-11T09:36:00Z', shippedBy: EMAIL })] })
    const words = JSON.stringify([overviewItems(shipped, UTC), shipmentCards(shipped, UTC)])
    expect(words).not.toContain(EMAIL)
    expect(words).not.toContain(USER_ID)
    expect(words).not.toContain('example-shop')
    const items = Object.fromEntries(overviewItems(shipped, UTC).map((i) => [i.label, i.value]))
    expect(items.Created).toMatch(new RegExp(` · ${TEAMMATE}$`))
    expect(items['Confirmed with Amazon']).toMatch(new RegExp(` · ${TEAMMATE}$`))
    expect(shipmentCards(shipped, UTC)[0].items.find((i) => i.label === 'Shipped')?.value).toMatch(new RegExp(` · ${TEAMMATE}$`))
  })

  it('no actor: the time only', () => {
    const items = Object.fromEntries(overviewItems(plan({ createdBy: null }), UTC).map((i) => [i.label, i.value]))
    expect(items.Created).not.toContain(TEAMMATE)
  })
})

describe('a write\'s answer', () => {
  it('no answer, a gateway error, a proxy\'s bare 500 or "still running" is unknown — never "not sent"', () => {
    expect(writeOutcome(null, null)).toBe('unknown')
    for (const status of [502, 503, 504]) expect(writeOutcome(status, { error: 'x' })).toBe('unknown')
    expect(writeOutcome(500, null)).toBe('unknown')
    expect(writeOutcome(409, { error: 'The same request is still running. Wait.' })).toBe('unknown')
    expect(NOTICES.unknown('Send to Amazon')).toEqual({ tone: 'warning', title: 'Outcome unknown', description: 'No clear answer from Nexus. Press Send to Amazon again: it cannot run twice.' })
  })

  it('the server\'s own no is refused; 2xx is ok', () => {
    expect(writeOutcome(500, { ok: false, error: 'boom' })).toBe('refused')
    expect(writeOutcome(409, { ok: false, code: 'WRONG_STATE', error: 'Only a draft' })).toBe('refused')
    expect(writeOutcome(422, { error: 'This Idempotency-Key was already used for a different request.' })).toBe('refused')
    expect(writeOutcome(200, { id: 'p' })).toBe('ok')
    expect(writeOutcome(202, { planId: 'p' })).toBe('ok')
  })
})

describe('the confirms ask once, with the facts', () => {
  it('Mark shipped: the units leaving, one tracking number per box, the SKUs', () => {
    expect(shipAsk(plan(), shipment())).toEqual({
      title: 'Mark FBA19X7K2M shipped?',
      subtitle: '7 units leave IT-MAIN. Amazon needs one tracking number per box.',
      lines: ['GALE-JKT-BLK-L · 3 units', 'XAVIA-HLM-WHT-L · 4 units'],
      aside: 'On hand at IT-MAIN goes down by these units; available does not move (they were held for this plan). The tracking goes to Amazon.',
    })
  })

  it('Cancel plan: names the shipments; after the confirm Amazon may charge', () => {
    const words = cancelAsk(plan())
    expect(words.title).toBe('Cancel the plan DE restock GALE 12-09?')
    expect(words.subtitle).toBe('Amazon cancels the shipment FBA19X7K2M. The stock holds are released.')
    expect(words.aside).toMatch(/Amazon may charge/)
    expect(cancelAsk(plan({ shipments: [], confirmedAt: null })).aside).toBe('Free until you confirm with Amazon')
  })

  it('Send to Amazon: the SKUs, units, From and To', () => {
    expect(sendAsk(7, 2, 'IT-MAIN', 'DE').subtitle).toBe('2 SKUs · 7 units from IT-MAIN to Amazon DE')
  })

  it('the notices after a press', () => {
    expect(NOTICES.created(2).title).toBe('Draft started with 2 SKUs')
    expect(NOTICES.deleted().title).toBe('Draft deleted')
    expect(NOTICES.cancelled(plan()).description).toBe('DE restock GALE 12-09 moved to Done. Its stock holds were released.')
    expect(NOTICES.shipped(shipment()).title).toBe('FBA19X7K2M marked shipped')
    expect(NOTICES.unknown('Mark shipped').title).toBe('Outcome unknown')
  })
})

describe('New draft: the catalogue search and the picks', () => {
  it('To: never a market no Amazon account sells in', () => {
    const de = { code: 'DE', marketplaceId: 'A1PA6795UKMFR9', name: 'Germany', accountId: 'acc' }
    expect(draftMarket({ market: 'IT', markets: [de] }, '')).toBe('DE')
    expect(draftMarket({ market: 'IT', markets: [de] }, 'DE')).toBe('DE')
    expect(draftMarket({ market: 'DE', markets: [de] }, 'FR')).toBe('DE')
    expect(draftMarket({ market: 'IT', markets: [] }, '')).toBe('')
    expect(marketHeld({ market: 'IT', markets: [de] }, 'DE')).toBeNull()
    expect(marketHeld({ market: 'IT', markets: [] }, '')).toBe('No Amazon account sells in IT')
  })

  it('Add waits for the stock of From to be read', () => {
    expect(NEW_DRAFT.reading('IT-MAIN')).toBe('Reading the stock of IT-MAIN…')
    expect(NEW_DRAFT.reading(null)).toBe('Reading the warehouse…')
  })

  it('searches by SKU or name, trimmed, 20 at a time', () => {
    expect(productSearchUrl(' gale m ')).toBe('/api/products?search=gale%20m&limit=20')
  })

  it('the answer as picker rows; malformed rows and repeats dropped', () => {
    expect(productChoices({ products: [
      { id: 'p1', sku: 'GALE-M', name: 'Gale jacket M', imageUrl: 'https://x/1.jpg' },
      { id: 'p1', sku: 'GALE-M' },
      { id: 'p2', sku: '', name: '' },
      { sku: 'NO-ID' },
    ] })).toEqual([
      { value: 'p1', label: 'GALE-M', detail: 'Gale jacket M', image: 'https://x/1.jpg' },
      { value: 'p2', label: 'p2', detail: undefined, image: null },
    ])
    expect(productChoices(null)).toEqual([])
  })

  it('a SKU picked by itself is added; a parent adds only variations with free units; the draft\'s own SKUs stay out', () => {
    const sku = (productId: string, free: number) => ({ productId, free } as FbaSendSku)
    const found = [sku('picked', 0), sku('child-free', 4), sku('child-none', 0), sku('have', 9)]
    expect(addedSkus(found, ['picked', 'parent'], new Set(['have'])).map((x) => x.productId)).toEqual(['picked', 'child-free'])
  })

  it('the draft keeps its lines and gets the new SKUs at 0 units (its numbers to come)', () => {
    const current = linesOfPlan(plan())
    expect(current[0]).toEqual({ productId: 'p1', cases: [], looseUnits: 3 })
    expect(linesWithAdded(current, [{ productId: 'p1' }, { productId: 'p9' }])).toEqual([
      ...current,
      { productId: 'p9', cases: [], looseUnits: 0 },
    ])
  })
})

describe('keys and the design-system rules', () => {
  it('ONE key hint: j / k / Enter / 1–3 / Esc', () => {
    expect(KEY_HINTS.map((k) => k.keyLabel)).toEqual(['j', 'k', 'Enter', '1–3', 'Esc'])
  })

  it('no raw controls, no Tailwind, no old Drawer in the page\'s files', () => {
    for (const file of ['FbaShipmentsClient.tsx', 'FbaPlanModal.tsx', 'FbaDraftEditor.tsx', 'NewDraftModal.tsx']) {
      const source = readFileSync(join(__dirname, file), 'utf8')
      expect(source).not.toMatch(/<(button|input|select|textarea|table)[\s>]/)
      // A Tailwind utility starts a class token (`flex-1`, `p-4`); the DS's own `nds-grid-confirm-list` does not.
      expect(source).not.toMatch(/className="(?:[^"]*\s)?(text|bg|flex|grid|p|m|px|py|gap)-[a-z0-9]/)
      expect(source).not.toMatch(/@\/components\/ui|DrawerOverlayCard|<Drawer\b/)
    }
  })
})
