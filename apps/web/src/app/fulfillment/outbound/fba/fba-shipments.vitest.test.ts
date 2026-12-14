import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

import type { FbaPlanView, FbaSendSku } from '@nexus/shared/fba-send'

import { areaNavModel } from '../../_area/areaNav'
import { OUTBOUND_AREA } from '../_lib/outboundRoutes'
import {
  NEW_DRAFT, TEAMMATE, draftMarket, marketHeld, writeOutcome,
  NOTICES, R4, WRITES_OFF_WORDS, activityItems, withoutCodeNames, addedSkus, cancelAsk, cardAskOnce, cardAskStep, failedWords, fnskuHref, heldBanner, heldWords, linesOfPlan,
  linesWithAdded, overviewItems, planActions, planHead, planSections, productChoices, productSearchUrl, sectionFor, sendAsk, shipAsk, shipmentCards,
  skuRows, SKU_COLUMNS, statusPill, statusWord,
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

describe('the links: R-4, FNSKU labels', () => {
  it('R-4 goes to FBA stock and FBA restock (the cross links)', () => {
    expect(R4.title).toBe('Amazon FBA lives in three places')
    expect(R4.stock).toEqual({ label: 'FBA stock', href: '/fulfillment/stock/amazon-fba' })
    expect(R4.restock).toEqual({ label: 'FBA restock', href: '/fulfillment/replenishment' })
  })

  it('FNSKU labels opens the labels page with the plan', () => {
    expect(fnskuHref('pl1')).toBe('/fulfillment/outbound/fba/labels?plan=pl1')
    expect(fnskuHref()).toBe('/fulfillment/outbound/fba/labels')
  })

  it('the menu: Fulfillment › Outbound › Amazon ships › FBA', () => {
    const amazon = areaNavModel(OUTBOUND_AREA).groups.find((g) => g.id === 'amazon')
    expect(amazon?.items.some((i) => i.href === '/fulfillment/outbound/fba' && i.label === 'FBA')).toBe(true)
  })
})

describe('the plan window', () => {
  it('send switched off: the plan is "On hold" (R-V3) in plain words, never a switch\'s code name (R-V4)', () => {
    const p = plan({ status: 'HELD', message: 'Held: Amazon writes are off on this server (NEXUS_AMAZON_WRITES). The plan goes on when they are switched on.', shipments: [] })
    expect(statusWord('HELD')).toBe('On hold')
    expect(planHead(p)).toMatchObject({ status: 'On hold', tone: 'warning', dot: true })
    expect(heldBanner(p)).toEqual({ title: 'On hold: nothing is sent to Amazon now', text: WRITES_OFF_WORDS })
    expect(WRITES_OFF_WORDS).toBe('Amazon writes are off for this account. It goes on when they are back on.')
    expect(heldBanner(plan())).toBeNull()
  })

  it('held words: no "Held:" lead, no env-var name; other reasons kept', () => {
    expect(heldWords('Amazon writes for FBA shipments are off on this server (NEXUS_FBA_INBOUND_WRITES is not 1)')).toBe(WRITES_OFF_WORDS)
    expect(heldWords('Held: The Amazon account needs a new sign-in (Settings › Channels)')).toBe('The Amazon account needs a new sign-in (Settings › Channels)')
    expect(heldWords('Amazon asked Nexus to slow down (AMZ_RATE_LIMIT)')).toBe('Amazon asked Nexus to slow down')
    expect(heldWords('  ')).toBeNull()
    expect(heldWords(null)).toBeNull()
  })

  it('pill words follow the board: Your pick, Receiving, Closed short', () => {
    expect(statusWord('WAITING_FOR_CHOICE')).toBe('Your pick')
    expect(statusWord('AT_AMAZON')).toBe('Receiving')
    const short = plan({ status: 'CLOSED', receiving: { sent: 48, received: 46, missing: 2, extra: 0, final: true, closedShort: true, syncedAt: null, lines: [] } as unknown as FbaPlanView['receiving'] })
    expect(statusPill(short)).toBe('Closed short')
    expect(planHead(short)).toMatchObject({ status: 'Closed short', tone: 'warning' })
    expect(planHead(plan({ status: 'AT_AMAZON' }))).toMatchObject({ status: 'Receiving', tone: 'info' })
  })

  it('failed: Amazon\'s code once, and what did not happen (board F08)', () => {
    const failed = plan({
      status: 'FAILED', confirmedAt: null,
      message: 'Amazon refused FBA_INB_0182 (GALE-JKT-GRY-M cannot be placed). Try again or cancel the plan.',
      problems: [{ code: 'FBA_INB_0182', message: 'The shipment contains an item that cannot be placed.', severity: 'ERROR' }] as unknown as FbaPlanView['problems'],
    })
    const words = failedWords(failed)!
    expect(words.match(/FBA_INB_0182/g)).toHaveLength(1)
    expect(words).toContain('Nothing was confirmed; no money was spent.')
    expect(words.match(/Try again/g)).toHaveLength(1)
    expect(failedWords(plan())).toBeNull()
  })

  it('the head, and ONE scroll: Now, then "Lines · n SKUs, m units", Boxes (counting boxes), Activity (R-V9)', () => {
    expect(planHead(plan())).toMatchObject({ title: 'DE restock GALE 12-09', subtitle: 'Amazon DE · LEJ1 · from IT-MAIN', status: 'Ready to ship' })
    expect(planSections(plan())).toEqual([
      { id: 'skus', summary: 'Lines · 2 SKUs, 7 units' },
      { id: 'shipments', summary: 'Boxes · 1 box in 1 shipment' },
      { id: 'timeline', summary: 'Activity' },
    ])
    // Boxes counts BOXES (audit V: "Boxes 1" on a plan with 2 boxes).
    const two = plan({ shipments: [shipment(), shipment({ id: 's2', boxes: [...shipment().boxes, { ...shipment().boxes[0], boxId: 'b2' }, { ...shipment().boxes[0], boxId: 'b3' }] })] })
    expect(planSections(two)[1].summary).toBe('Boxes · 4 boxes in 2 shipments')
    // A draft has no shipments: no Boxes section.
    expect(planSections(draftPlan()).map((x) => x.id)).toEqual(['skus', 'timeline'])
  })

  it('an old ?tab= address lands on its section; one the plan lacks falls back to Now', () => {
    expect(sectionFor(plan(), 'shipments')).toBe('shipments')
    expect(sectionFor(plan(), 'timeline')).toBe('timeline')
    expect(sectionFor(draftPlan(), 'shipments')).toBe('overview')
    expect(sectionFor(draftPlan(), 'skus')).toBe('skus')
  })

  it('Overview: the plan card in three columns, only what the server sent', () => {
    const items = Object.fromEntries(overviewItems(plan(), UTC).map((i) => [i.label, i.value]))
    expect(items).toMatchObject({ To: 'Amazon DE · LEJ1', From: 'IT-MAIN', 'Ready to ship asked for': 'Thu 10 Dec', SKUs: '2', Units: '7', Boxes: '1', Shipment: 'FBA19X7K2M' })
    const draft = Object.fromEntries(overviewItems(draftPlan(), UTC).map((i) => [i.label, i.value]))
    expect(draft).toMatchObject({ 'Ready to ship asked for': '—', 'Confirmed with Amazon': '—', Shipment: 'Not sent yet', Boxes: '—' })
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
    expect(Object.fromEntries(card.items.map((i) => [i.label, i.value]))).toMatchObject({ 'Fulfillment center': 'LEJ1', Units: '7', Boxes: '1', Tracking: 'Typed when you mark it shipped', Shipped: '—' })
    const shipped = plan({ status: 'SHIPPED', shipments: [shipment({ shippedAt: '2026-12-11T09:36:00Z', shippedBy: 'you', tracking: { boxes: [{ boxId: 'b', trackingId: '1Z8E' }], sentAt: null } })] })
    const after = shipmentCards(shipped, UTC)[0]
    expect(after.canShip).toBe(false)
    expect(after.items.find((i) => i.label === 'Tracking')?.value).toBe('1Z8E')
    // Honest past: shipped without tracking, or cancelled at Amazon — never "Typed when you mark it shipped".
    const old = plan({ status: 'CLOSED', shipments: [shipment({ shippedAt: '2026-11-22T09:00:00Z' }), shipment({ id: 's3', amazonStatus: 'CANCELLED' })] })
    const [a, b] = shipmentCards(old, UTC).map((c) => c.items.find((i) => i.label === 'Tracking')?.value)
    expect(a).toBe('None was typed')
    expect(b).toBe('None: Amazon cancelled this shipment')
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

describe('the design-system rules', () => {
  it('no raw controls, no Tailwind, no old Drawer in the page\'s files', () => {
    for (const file of ['FbaHomeClient.tsx', 'FbaBoard.tsx', 'FbaPlanModal.tsx', 'FbaDraftEditor.tsx', 'NewDraftModal.tsx']) {
      const source = readFileSync(join(__dirname, file), 'utf8')
      expect(source).not.toMatch(/<(button|input|select|textarea|table)[\s>]/)
      // A Tailwind utility starts a class token (`flex-1`, `p-4`); the DS's own `nds-grid-confirm-list` does not.
      expect(source).not.toMatch(/className="(?:[^"]*\s)?(text|bg|flex|grid|p|m|px|py|gap)-[a-z0-9]/)
      expect(source).not.toMatch(/@\/components\/ui|DrawerOverlayCard|<Drawer\b/)
    }
  })
})

describe('a board card\'s action asked in the window (?do=) — audit V MUST: the page crashed', () => {
  it('asks ONCE per (plan, action), however often the window renders; again after `do` left the address', () => {
    let taken: string | null = null
    let acts = 0
    // 50 renders while the address still says do=ship (the router drops it later): one ask.
    for (let i = 0; i < 50; i++) {
      const once = cardAskOnce(taken, 'pl1', 'ship')
      taken = once.taken
      if (once.act) acts++
    }
    expect(acts).toBe(1)
    // Not read yet: waits, does not use up the ask.
    expect(cardAskOnce(null, null, 'ship')).toEqual({ act: false, taken: null })
    // `do` dropped → cleared; the card pressed again asks again.
    taken = cardAskOnce(taken, 'pl1', null).taken
    expect(taken).toBeNull()
    expect(cardAskOnce(taken, 'pl1', 'ship').act).toBe(true)
    // Another plan with the same action asks too.
    expect(cardAskOnce('pl1:ship', 'pl2', 'ship').act).toBe(true)
  })

  it('the step: ship asks for the shipment that can ship; delete asks on a draft; a held send says why and opens Lines', () => {
    expect(cardAskStep('ship', plan(), { heldReason: null, sendHeld: null })).toEqual({ ask: { kind: 'ship', shipmentId: 's1' }, section: null, why: null })
    expect(cardAskStep('delete', draftPlan(), { heldReason: null, sendHeld: null }).ask).toEqual({ kind: 'delete' })
    expect(cardAskStep('send', draftPlan(), { heldReason: null, sendHeld: null }).ask).toEqual({ kind: 'send' })
    // Audit V MUST: "Send to Amazon" opened the window and dropped the ask in silence.
    expect(cardAskStep('send', draftPlan(), { heldReason: null, sendHeld: 'No Amazon account sells in DE' }))
      .toEqual({ ask: null, section: 'skus', why: 'No Amazon account sells in DE' })
    // No permission: never asks, says why.
    expect(cardAskStep('ship', plan(), { heldReason: 'Needs Manage FBA inbound', sendHeld: null })).toEqual({ ask: null, section: null, why: 'Needs Manage FBA inbound' })
    // Moved on (already shipped): just opens.
    const shipped = plan({ status: 'SHIPPED', shipments: [shipment({ shippedAt: '2026-12-11T09:36:00Z' })] })
    expect(cardAskStep('ship', shipped, { heldReason: null, sendHeld: null }).ask).toBeNull()
  })

  it('the window guards the effect with cardAskOnce (the source, as apps/web has no DOM renderer)', () => {
    const src = readFileSync(join(__dirname, 'FbaPlanModal.tsx'), 'utf8')
    expect(src).toContain('cardAskOnce(askTaken.current')
    // The old loop: an effect on the fresh `acts` object that set a new ask object on every render.
    expect(src).not.toMatch(/\[cardAsk, plan, acts/)
  })
})

describe('Activity: real times, Closed and Amazon\'s cancels (audit V)', () => {
  it('Shipped and At Amazon carry their times; a cancelled shipment and Closed are listed', () => {
    const closed = plan({
      status: 'CLOSED',
      receiving: { sent: 48, received: 46, missing: 2, extra: 0, final: true, closedShort: true, syncedAt: '2026-11-29T10:00:00Z', lines: [] } as unknown as FbaPlanView['receiving'],
      shipments: [
        shipment({ shippedAt: '2026-11-22T09:00:00Z', receivingSince: '2026-11-25T08:00:00Z', amazonStatus: 'CLOSED' }),
        shipment({ id: 's9', destinationFc: 'BLQ1', units: 12, status: 'CANCELLED', amazonStatus: 'CANCELLED' }),
      ],
    })
    const items = activityItems(closed, UTC)
    const by = Object.fromEntries(items.map((i) => [i.key, i]))
    expect(by.SHIPPED.at).toBe('2026-11-22T09:00:00Z')
    expect(by.SHIPPED.detail).toMatch(/22 Nov/)
    expect(by['cancelled-s9']).toMatchObject({ label: 'Amazon cancelled BLQ1', state: 'cancelled' })
    expect(by.CLOSED).toMatchObject({ label: 'Closed short', at: '2026-11-29T10:00:00Z' })
  })
})

describe('R-V4: no env-var names', () => {
  it('takes the code names out of any sentence', () => {
    expect(withoutCodeNames('Automatic runs are off on this server (NEXUS_FBA_AUTO_RUNS).')).toBe('Automatic runs are off on this server.')
    expect(withoutCodeNames('NEXUS_AMAZON_WRITES')).toBeNull()
  })
})
