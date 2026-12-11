/**
 * Outbound › FBA automation › Review draft (U12 PR 3; boards F05FbaDraftReview, F05FbaDraftReviewPhone) — the pure
 * model: the page's state, who made the draft (never an e-mail or an id), the draft tabs, the tiles, the box plan, the
 * confirms, the At Amazon numbers from the shared maths, and the keys.
 */
import { describe, expect, it } from 'vitest'

import type { FbaPlanView, FbaSendSummary } from '@nexus/shared/fba-send'
import { FBA_SEND_DEFAULTS, fbaSendQty } from '@nexus/shared/fba-send-qty'

import type { FbaSkuAnswer, FbaSkuRow } from '../fbaAutoModel'
import {
  AFTER_SEND, GONE, NOTICE_DISCARDED, REVIEW_HELD, afterDiscard, typingIn, atAmazonRows, boxLines, discardAsk, draftForKey, draftReviewHref, draftTabs, linesTitle, madeLine, movedState,
  reviewLinks, reviewState, reviewTiles, sendAsk,
} from './draftReviewModel'

const EMAIL = 'sara.m@example-shop.it'
const UTC = { timeZone: 'UTC', now: Date.parse('2026-12-11T12:00:00Z') }

const plan = (over: Partial<FbaPlanView> = {}): FbaPlanView => ({
  id: 'd1', name: '', status: 'DRAFT', step: 'CREATE', source: 'matrix', amazonPlanId: null,
  market: 'DE', marketplaceId: 'A1PA6795UKMFR9', from: { locationId: 'loc-1', code: 'IT-MAIN', name: 'Main' }, readyToShipOn: null,
  mixedBox: null, skus: 2, units: 7, shippedUnits: 0,
  lines: [
    { productId: 'p1', sku: 'GALE-JKT-BLK-L', msku: null, quantity: 3, cases: [], looseUnits: 3, prepOwner: null, labelOwner: null, shippedQuantity: 0, held: false },
    { productId: 'p2', sku: 'XAVIA-HLM-WHT-L', msku: null, quantity: 4, cases: [], looseUnits: 4, prepOwner: null, labelOwner: null, shippedQuantity: 0, held: false },
  ],
  steps: [], options: null, choice: null, shipments: [],
  problems: [], message: null, nextCheckAt: null, createdAt: '2026-12-11T09:12:00Z', createdBy: EMAIL, confirmedAt: null,
  confirmedBy: null, cancelledAt: null,
  can: { edit: true, send: true, discard: true, choose: false, newOptions: false, retry: false, cancel: false },
  ...over,
})

describe('the page\'s state', () => {
  it('reading → draft; a 404 or a discard → gone; a plan sent or cancelled → moved, with where it is now', () => {
    expect(reviewState(undefined, false)).toBe('reading')
    expect(reviewState(null, false)).toBe('gone')
    expect(reviewState(plan(), false)).toBe('draft')
    expect(reviewState(plan(), true)).toBe('gone')
    expect(reviewState(plan({ status: 'QUEUED' }), false)).toBe('moved')
    const moved = movedState(plan({ status: 'QUEUED', name: 'DE restock' }))
    expect(moved.title).toBe('DE restock is not a draft any more')
    expect(moved.text).toMatch(/^It is .+ now\. FBA shipments shows its steps\.$/)
    expect(moved.href).toBe('/fulfillment/outbound/fba?view=active&plan=d1')
    expect(movedState(plan({ status: 'CANCELLED' })).href).toBe('/fulfillment/outbound/fba?view=done&plan=d1')
    expect(GONE.text).toContain('No stock was held')
  })

  it('who made it: a person or Claude, never the e-mail or a user id', () => {
    expect(madeLine(plan(), UTC)).toMatch(/^Made by a person · /)
    expect(madeLine(plan({ source: 'claude' }), UTC)).toMatch(/^Made by Claude, for a person to send · /)
    expect(madeLine(plan(), UTC)).not.toContain(EMAIL)
  })
})

describe('the drafts as link tabs', () => {
  it('"IT-MAIN → Amazon DE" with its units, each a link to its review; this draft first when the list misses it', () => {
    const other = plan({ id: 'd2', market: 'FR', units: 12 })
    expect(draftTabs([other], plan())).toEqual([
      { id: 'd1', label: 'IT-MAIN → Amazon DE', count: 7, href: '/fulfillment/outbound/fba/automation/drafts/d1' },
      { id: 'd2', label: 'IT-MAIN → Amazon FR', count: 12, href: '/fulfillment/outbound/fba/automation/drafts/d2' },
    ])
    expect(draftTabs([plan(), other], plan()).map((t) => t.id)).toEqual(['d1', 'd2'])
    expect(draftTabs([other], plan({ status: 'QUEUED' })).map((t) => t.id)).toEqual(['d2'])
    expect(draftReviewHref('a/b')).toBe('/fulfillment/outbound/fba/automation/drafts/a%2Fb')
  })

  it('keys 1–9 pick a tab that exists', () => {
    expect(draftForKey('1', 2)).toBe(0)
    expect(draftForKey('2', 2)).toBe(1)
    expect(draftForKey('3', 2)).toBeNull()
    expect(draftForKey('0', 2)).toBeNull()
    expect(draftForKey('j', 2)).toBeNull()
  })
})

const summary = {
  skus: 2, units: 19, boxes: 3, weightKg: 31.42,
  plan: {
    boxes: [
      { kind: 'case', packingGroupId: null, quantity: 2, lengthCm: 50, widthCm: 40, heightCm: 30, weightKg: 9.6, items: [{ productId: 'p1', msku: 'GALE-JKT-BLK-L', quantity: 6 }] },
      { kind: 'mixed', packingGroupId: null, quantity: 1, lengthCm: 60, widthCm: 40, heightCm: 40, weightKg: 12.22, items: [{ productId: 'p1', msku: 'GALE-JKT-BLK-L', quantity: 3 }, { productId: 'p2', msku: 'XAVIA-HLM-WHT-L', quantity: 4 }] },
    ],
  },
} as unknown as FbaSendSummary

describe('tiles, lines and boxes', () => {
  it('Cost price (the board\'s Value): Σ units × cost price, no currency; null → "—", never 0; missing lines said', () => {
    const tile = (cost: Parameters<typeof reviewTiles>[1]) => reviewTiles(summary, cost)[3]
    expect(tile({ totalCostPrice: 1234.5, costMissingLines: 0 })).toMatchObject({ label: 'Cost price', value: '1,234.50', hint: 'units × cost price' })
    expect(tile({ totalCostPrice: 80, costMissingLines: 1 })).toMatchObject({ value: '80.00', hint: '1 line without a cost' })
    expect(tile({ totalCostPrice: null, costMissingLines: 3 })).toMatchObject({ value: '—', hint: '3 lines without a cost' })
    expect(tile({})).toMatchObject({ value: '—', hint: undefined })
    expect(tile({ totalCostPrice: 1234.5 }).value).not.toMatch(/[€$£]/)
  })

  it('Units · Boxes · Weight from the shared summary; "—" while it is read', () => {
    expect(reviewTiles(summary).map((m) => [m.label, m.value, m.hint])).toEqual([
      ['Units', '19', '2 SKUs'], ['Boxes', '3', 'sealed cases + mixed'], ['Weight', '31.4 kg', 'boxes ≤ 23 kg'], ['Cost price', '—', undefined],
    ])
    expect(reviewTiles(null).map((m) => m.value)).toEqual(['—', '—', '—', '—'])
    expect(linesTitle(summary)).toBe('Lines · 2 SKUs · 19 units')
    expect(linesTitle(null)).toBe('Lines')
  })

  it('the box plan: one line per kind of box, its size, its content and one box\'s weight', () => {
    expect(boxLines(summary.plan)).toEqual([
      { id: '0', title: '2 × sealed case', detail: '50 × 40 × 30 cm · 6 × GALE-JKT-BLK-L', weight: '9.6 kg each' },
      { id: '1', title: '1 × mixed box', detail: '60 × 40 × 40 cm · 3 × GALE-JKT-BLK-L, 4 × XAVIA-HLM-WHT-L', weight: '12.2 kg' },
    ])
    expect(boxLines(null)).toEqual([])
  })

  it('after Send to Amazon: three steps, the placement is a person\'s in FBA shipments', () => {
    expect(AFTER_SEND.map((s) => s.label)).toEqual(['1 · Checked here', '2 · Amazon returns placement options', '3 · A person confirms the placement'])
    expect(REVIEW_HELD.placement).toMatch(/^Coming later: /)
    expect(REVIEW_HELD.comparePacking).toMatch(/^Coming later: /)
  })
})

describe('the confirms', () => {
  it('Send: the units, boxes and weight from From to the market; writes off → Held', () => {
    const ask = sendAsk('DE restock', { units: 19, from: 'IT-MAIN', market: 'DE' }, summary)
    expect(ask.title).toBe('Send DE restock to Amazon?')
    expect(ask.subtitle).toBe('19 units in 3 boxes, 31.4 kg, from IT-MAIN to Amazon DE.')
    expect(ask.lines.join(' ')).toContain('waits as Held')
    expect(sendAsk('X', { units: 1, from: null, market: 'IT' }, null).subtitle).toBe('1 unit from the warehouse to Amazon IT.')
  })

  it('Discard: the draft and the edits go, no stock was held', () => {
    expect(discardAsk('DE restock')).toEqual({ title: 'Discard DE restock?', subtitle: 'The draft and your edits go away. No stock was held.' })
  })
})

describe('At Amazon: the draft\'s SKUs in today\'s FBA numbers', () => {
  const settings = { ...FBA_SEND_DEFAULTS }
  const row = (productId: string, sku: string, fbaAvailable: number): FbaSkuRow => {
    const result = fbaSendQty({
      fbaAvailable, amazonInTransit: 0, amazonInTransitStale: false, markedShipped: 0, inOpenPlans: 0, inDrafts: 0, speed: 2,
      ownChannelsPerDay: 0, fromAvailable: 500, inOpenDraftsFromHere: 0, freeSealed: [], soldFbaAndFbm: false, settings,
    })
    return { ...result, productId, sku, name: null, amazonSays: { qty: 40, market: 'DE', daysOfSupply: null, asOf: '2026-12-10' }, sendQty: result.ours?.units ?? null }
  }
  const answer = (rows: FbaSkuRow[]) => ({ rows, settings } as Pick<FbaSkuAnswer, 'rows' | 'settings'>)

  it('FBA cover with its band, Amazon says and Ours per line; a SKU the read does not have says so', () => {
    const rows = atAmazonRows(answer([row('p1', 'GALE-JKT-BLK-L', 6)]), plan())
    expect(rows[0]).toMatchObject({ sku: 'GALE-JKT-BLK-L', cover: '3 d', band: 'Critical', coverTone: 'danger', amazonSays: '40' })
    expect(rows[0].ours).not.toBe('—')
    expect(rows[1]).toMatchObject({ sku: 'XAVIA-HLM-WHT-L', cover: '—', band: 'No FBA numbers', ours: '—' })
    expect(atAmazonRows(null, plan())).toEqual([])
  })
})

describe('links', () => {
  it('back to the Drafts tab; FBA shipments opens this draft; FNSKU labels with its SKUs', () => {
    expect(reviewLinks('d1')).toEqual({
      home: '/fulfillment/outbound/fba/automation?tab=drafts',
      fbaShipments: '/fulfillment/outbound/fba?view=drafts&plan=d1',
      fnsku: '/fulfillment/outbound/fba/labels?plan=d1',
    })
  })
})

describe('the review fixes', () => {
  it('typingIn: a field, an editable, or inside a listbox / menu / combobox; a button or the page is not', () => {
    const el = (tagName: string, inside: string | null = null, isContentEditable = false) =>
      ({ tagName, isContentEditable, closest: (sel: string) => (inside && sel.includes(`[role="${inside}"]`) ? {} : null) })
    for (const tag of ['INPUT', 'TEXTAREA', 'SELECT', 'input']) expect(typingIn(el(tag))).toBe(true)
    expect(typingIn(el('DIV', null, true))).toBe(true)
    for (const role of ['listbox', 'menu', 'combobox']) expect(typingIn(el('LI', role))).toBe(true)
    expect(typingIn(el('BUTTON'))).toBe(false)
    expect(typingIn(el('DIV', 'dialog'))).toBe(false)
    expect(typingIn(null)).toBe(false)
    expect(typingIn({} as EventTarget)).toBe(false)
  })
  it('Discard goes to the next open draft, else home; the notice says discarded', () => {
    const tabs = [{ id: 'a', href: '/x/a' }, { id: 'b', href: '/x/b' }]
    expect(afterDiscard(tabs, 'a', '/home')).toBe('/x/b')
    expect(afterDiscard(tabs, 'b', '/home')).toBe('/x/a')
    expect(afterDiscard([{ id: 'a', href: '/x/a' }], 'a', '/home')).toBe('/home')
    expect(NOTICE_DISCARDED.title).toBe('Draft discarded')
    expect(GONE.text).toBe('It was discarded. No stock was held for a draft.')
  })
  it('sent here: never the draft again while the plan is read again; a 404 is still gone', () => {
    expect(reviewState(undefined, false, true)).toBe('sent')
    expect(reviewState(null, false, true)).toBe('gone')
  })
})
