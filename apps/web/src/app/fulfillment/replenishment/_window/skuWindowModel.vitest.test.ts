import { describe, expect, it } from 'vitest'
import { parseWindowParam, withWindow } from '../../_area/window/windowParam'
import { SKU_WINDOW, parseSkuTab } from '../_lib/replParams'
import {
  accuracyTiles, askOf, biasPct, bracketTab, casesWords, chosenSupplier, coverRows, dismissedWords, draftHeldReason, draftOutcome, euros, eventLine, findRowBySku, forecastDays,
  foreignWords, heroOf, historyRows, legacyDrawerSku, listPosition, marketsWords, noEuroWhy, noForecastWords, onTheWayRows, outsideListWords, runwayDayWords, suggestedOf, whyBridge, parseQuantity, runwayBands, shareFraction, stepQuantity,
  supplyLevelOf, supplyPlaces, unitCentsFor, unitEuros, whyInputOf, whyRunningTotal, whySteps, windowRowFrom, windowStep, type WindowRow,
} from './skuWindowModel'

const UTC = { timeZone: 'UTC' }
const NOW = Date.parse('2026-12-14T10:42:00Z')

const ROW: WindowRow = {
  productId: 'p1', sku: 'GALE-JKT-BLK-M', name: 'GALE Touring Jacket · Black · M', urgency: 'CRITICAL', needsReorder: true, isManufactured: false,
  reorderPoint: 171, reorderQuantity: 168, velocity: 3.8, leadTimeDays: 35, totalAvailable: 12, fbaStock: 11, onOrder: 0, inboundWithinLeadTime: 0,
  safetyStockUnits: 38, eoqUnits: 48, moq: 48, daysOfStockLeft: 3, orderByInDays: -32, preferredSupplierId: 's1', landedCostPerUnitCents: 3450,
}

describe('the address: ?sku= and the old ?drawer=', () => {
  it('opens on ?sku= with its tab; anything else is Overview', () => {
    expect(parseWindowParam(SKU_WINDOW, '?sku=GALE-JKT-BLK-M&tab=forecast')).toMatchObject({ id: 'GALE-JKT-BLK-M', tab: 'forecast', legacy: null })
    expect(parseSkuTab('history')).toBe('history')
    expect(parseSkuTab('Supplier')).toBe('supplier')
    expect(parseSkuTab('nope')).toBe('overview')
    expect(parseSkuTab(null)).toBe('overview')
  })

  it('[ and ] move between the tabs, stop at the ends, never inside a text field', () => {
    const tabs = ['overview', 'forecast', 'channels', 'supplier', 'history'] as const
    expect(bracketTab(tabs, 'overview', ']', false)).toBe('forecast')
    expect(bracketTab(tabs, 'forecast', '[', false)).toBe('overview')
    expect(bracketTab(tabs, 'overview', '[', false)).toBeNull()
    expect(bracketTab(tabs, 'history', ']', false)).toBeNull()
    expect(bracketTab(tabs, 'overview', ']', true)).toBeNull()
    expect(bracketTab(tabs, 'overview', 'j', false)).toBeNull()
  })

  it('reads ?drawer=<productId> once as a lookup and rewrites it to ?sku=<SKU>, keeping the page keys', () => {
    const p = parseWindowParam(SKU_WINDOW, '?urgency=CRITICAL&drawer=p1')
    expect(p.id).toBeNull()
    expect(p.legacy).toEqual({ key: 'drawer', value: 'p1', resolve: 'lookup' })
    const sku = legacyDrawerSku({ product: { id: 'p1', sku: 'GALE-JKT-BLK-M', name: 'x', currentStock: 1 } })
    expect(sku).toBe('GALE-JKT-BLK-M')
    expect(withWindow(SKU_WINDOW, '?urgency=CRITICAL&drawer=p1', sku)).toBe('urgency=CRITICAL&sku=GALE-JKT-BLK-M')
  })

  it('an unknown product opens nothing and drops the old key', () => {
    expect(legacyDrawerSku(null)).toBeNull()
    expect(legacyDrawerSku({ error: 'Product not found' })).toBeNull()
    expect(withWindow(SKU_WINDOW, '?drawer=gone&q=gale', null)).toBe('q=gale')
  })

  it('finds a SKU outside the page list in the suggestions read, without case', () => {
    const found = findRowBySku([{ productId: 'p9', sku: 'OTHER' }, { ...ROW, sku: 'gale-jkt-blk-m' }], 'GALE-JKT-BLK-M')
    expect(found?.productId).toBe('p1')
    expect(findRowBySku([], 'X')).toBeNull()
    expect(windowRowFrom({ sku: 'no-id' })).toBeNull()
  })
})

describe('header words', () => {
  it('names the list first: "Suggestions · 2 of 47"', () => {
    expect(listPosition('Suggestions')(2, 47)).toBe('Suggestions · 2 of 47')
    expect(listPosition(null)(2, 47)).toBe('2 of 47')
  })

  it('uses the one supply ladder (L8): Out when nothing sellable, else Critical / Low / OK', () => {
    expect(supplyLevelOf({ ...ROW, totalAvailable: 0 })).toBe('OUT')
    expect(supplyLevelOf(ROW)).toBe('CRITICAL')
    expect(supplyLevelOf({ ...ROW, urgency: 'HIGH' })).toBe('LOW')
    expect(supplyLevelOf({ ...ROW, urgency: 'MEDIUM' })).toBe('LOW')
    expect(supplyLevelOf({ ...ROW, urgency: 'LOW', needsReorder: false })).toBe('OK')
  })

  it('X10: the M card names the own warehouses and keeps Amazon apart', () => {
    const at = (locationCode: string, locationType: string) => ({ locationId: locationCode, locationCode, locationName: locationCode, locationType, servesMarketplaces: [], quantity: 1, reserved: 0, available: 1 })
    expect(supplyPlaces([at('IT-MAIN', 'WAREHOUSE'), at('AMAZON-EU-FBA', 'AMAZON_FBA')])).toEqual({ own: [{ code: 'IT-MAIN' }], apart: [{ kind: 'fba', code: 'AMAZON-EU-FBA' }] })
  })

  it('says each channel once with its markets', () => {
    expect(marketsWords([
      { channel: 'AMAZON', marketplace: 'IT' }, { channel: 'AMAZON', marketplace: 'DE' }, { channel: 'EBAY', marketplace: 'IT' }, { channel: 'SHARED_POOL', marketplace: 'B' },
    ])).toBe('Amazon IT · DE · eBay IT')
  })
})

describe('runway bands', () => {
  it('keeps both labels while a 7-day band is wide enough, drops the second on a long runway (no overlap)', () => {
    expect(runwayBands(40, 520).map((b) => b.label)).toEqual(['Under 7 d', '7–14 d'])
    expect(runwayBands(85, 520).map((b) => b.label)).toEqual(['Under 7 d', ''])
    expect(runwayBands(30, 330).map((b) => b.label)).toEqual(['Under 7 d', '7–14 d'])
    // The PO lands on day 14 of 33: its words sit on the second band.
    expect(runwayBands(33, 520, 14).map((b) => b.label)).toEqual(['Under 7 d', ''])
    expect(runwayBands(40, 520, 35).map((b) => b.label)).toEqual(['Under 7 d', '7–14 d'])
    expect(runwayBands(45, 330).map((b) => b.label)).toEqual(['Under 7 d', ''])
    expect(runwayBands(85, 520).map((b) => [b.until, b.tone])).toEqual([[7, 'bad'], [14, 'warn']])
  })
})

describe('crumb and axis words', () => {
  it('a SKU the page\'s filter hides says so (the DS counter only counts rows in the list)', () => {
    expect(outsideListWords('Suggestions', true, false)).toBe('Suggestions · not in this list now')
    expect(outsideListWords('Suggestions', true, true)).toBeNull()
    expect(outsideListWords(null, false, false)).toBeNull()
  })

  it('the quarter tick says nothing when it sits under ~40 px from the PO-lands tick', () => {
    const w = runwayDayWords(144, 45, 520)
    expect([w(36), w(45), w(144)]).toEqual(['', 'Day 45', 'Day 144'])
    expect(runwayDayWords(85, 45, 520)(21)).toBe('Day 21')
  })
})

describe('hero', () => {
  it('Order 168 today · 32 days late, with when it runs out and when a PO lands', () => {
    const h = heroOf(ROW, { now: NOW, storedAt: '2026-12-14T04:30:00Z', ...UTC })
    expect(h.tone).toBe('danger')
    expect(h.title).toBe('Order 168 today · 32 days late')
    expect(h.desc).toBe('Out of stock in 3 days (14 Dec + 3). A PO drafted today lands about 18 Jan (35 d). Stored suggestion of 04:30.')
  })

  it('a made SKU says Make; nothing to order says so', () => {
    expect(heroOf({ ...ROW, isManufactured: true }, { now: NOW, ...UTC }).title).toMatch(/^Make 168/)
    expect(heroOf({ ...ROW, needsReorder: false }, { now: NOW, ...UTC })).toMatchObject({ tone: 'success', title: 'No order needed now' })
    const next = { words: 'DRG-INV-88120 4 d late', page: 'inbound' as const, href: '/x', waits: true, late: true }
    expect(heroOf({ ...ROW, needsReorder: false }, { now: NOW, supply: { level: 'OUT', next }, ...UTC }))
      .toEqual({ tone: 'warning', title: 'No new order needed', desc: 'With what is on the way, stock covers the lead time and the safety stock. Next: DRG-INV-88120 4 d late.' })
  })

  it('the event line', () => {
    expect(eventLine({ name: 'Winter sale DE', startDate: '2027-01-08', prepDeadline: '2026-12-16', daysUntilDeadline: 2, expectedLift: 1.15 }, { ...UTC, now: NOW }))
      .toBe('Winter sale DE from 8 Jan (×1.15) · last day to PO 16 Dec for this supplier.')
    expect(eventLine(null)).toBeNull()
  })
})

describe('why this quantity (Waterfall)', () => {
  it('draws the board: 133 + 38 = 171 − 12 − 0 − 0 = 159, + 9 case-pack round-up = 168', () => {
    const steps = whySteps(whyInputOf(ROW, { casePack: 12 }))
    expect(steps.map((s) => [s.id, s.amount])).toEqual([
      ['demand', 133], ['safety', 38], ['rop', 171], ['onhand', -12], ['onorder', 0], ['transit', 0], ['shortfall', 159], ['case', 9], ['suggested', 168],
    ])
    expect(steps[3].label).toBe('− On hand · own 1 + Amazon FBA 11')
    expect(steps[6].label).toBe('= Shortfall')
    expect(steps[7].label).toBe('+ Case pack round-up to 168 (12 a case)')
  })

  it('BLK-M: stock and POs cover the reorder point → suggested 0, no invented MOQ bridge, Draft PO held', () => {
    const blkM = { ...ROW, sku: 'GALE-JKT-BLK-M', needsReorder: false, reorderQuantity: 120, reorderPoint: 215, safetyStockUnits: 43,
      totalAvailable: 11, fbaStock: 11, onOrder: 240, inboundWithinLeadTime: 370, eoqUnits: 0, moq: 12 }
    expect(suggestedOf(blkM)).toBe(0)
    const steps = whySteps(whyInputOf(blkM, { casePack: 12 }))
    expect(steps.map((s) => [s.id, s.amount])).toEqual([
      ['demand', 172], ['safety', 43], ['rop', 215], ['onhand', -11], ['onorder', -240], ['transit', -130], ['shortfall', -166], ['covered', 166], ['suggested', 0],
    ])
    expect(steps[7].label).toBe('Covered · 166 above the reorder point, nothing to order')
    expect(steps.some((s) => /MOQ/.test(s.label))).toBe(false)
    expect(heroOf(blkM, { now: NOW, ...UTC }).title).toBe('No order needed now')
    expect(draftHeldReason(parseQuantity('0'), { nothingToOrder: true })).toBe('Nothing to order now: type a quantity to order anyway')
    expect(draftHeldReason(parseQuantity('24'), { nothingToOrder: true })).toBeNull()
    // The shortfall alone says nothing to order even when the flag says yes.
    expect(suggestedOf({ ...blkM, needsReorder: true })).toBe(0)
  })

  it('names the gap by its cause (EOQ top-up, MOQ raise, case round-up), else "Server rule: ±N"', () => {
    const tail = (shortfall: number, i: { eoq?: number; moq?: number; casePack?: number; suggested: number }) =>
      whyBridge(shortfall, i).map((s) => [s.label, s.amount])
    expect(tail(30, { eoq: 48, moq: 12, casePack: 12, suggested: 48 })).toEqual([['+ EOQ top-up to 48', 18]])
    expect(tail(30, { moq: 60, casePack: 12, suggested: 60 })).toEqual([['+ MOQ raise to 60', 30]])
    expect(tail(7, { suggested: 12 })).toEqual([['Server rule: +5', 5]])
    expect(tail(100, { casePack: 12, suggested: 96 })).toEqual([['Server rule: −4', -4]])
    expect(tail(-20, { suggested: 0 })).toEqual([['Covered · 20 above the reorder point, nothing to order', 20]])
  })

  it('the parts always sum to the suggestion, whatever the numbers', () => {
    const cases: Array<Partial<WindowRow>> = [
      {},
      { onOrder: 40, inboundWithinLeadTime: 60 },
      { reorderQuantity: 0, needsReorder: false, totalAvailable: 400 },
      { reorderQuantity: 500, moq: 500 },
      { safetyStockUnits: 0, reorderPoint: 10, totalAvailable: 3, fbaStock: 0, reorderQuantity: 12 },
    ]
    for (const c of cases) {
      const row = { ...ROW, ...c }
      const steps = whySteps(whyInputOf(row))
      expect(whyRunningTotal(steps)).toBe(suggestedOf(row))
      expect(steps[steps.length - 1].amount).toBe(suggestedOf(row))
      // Each total equals the running total at its place.
      let running = 0
      for (const s of steps) {
        if (s.kind === 'start') running = s.amount
        else if (s.kind === 'step') running += s.amount
        else expect(s.amount).toBe(running)
      }
    }
  })

  it('splits on order from in transit (the server counts POs inside inboundWithinLeadTime)', () => {
    const i = whyInputOf({ ...ROW, onOrder: 40, inboundWithinLeadTime: 60 })
    expect([i.onOrder, i.inTransit]).toEqual([40, 20])
  })
})

describe('footer quantity and money', () => {
  it('steps by the case pack and never below one case', () => {
    expect(stepQuantity(168, 12, 1)).toBe(180)
    expect(stepQuantity(168, 12, -1)).toBe(156)
    expect(stepQuantity(170, 12, -1)).toBe(168)
    expect(stepQuantity(170, 12, 1)).toBe(180)
    expect(stepQuantity(12, 12, -1)).toBe(12)
    expect(stepQuantity(5, null, -1)).toBe(4)
    expect(stepQuantity(1, null, -1)).toBe(1)
  })

  it('cases and units in words', () => {
    expect(casesWords(168, 12)).toBe('14 cases')
    expect(casesWords(170, 12)).toBe('14 cases + 2')
    expect(casesWords(12, 12)).toBe('1 case')
    expect(casesWords(1, null)).toBe('1 unit')
  })

  it('€ first, whole euros for a total, the supplier currency after it', () => {
    expect(euros(168 * 3450)).toBe('€5,796')
    expect(euros(null)).toBe('—')
    expect(unitEuros(3450)).toBe('€34.50')
    expect(foreignWords(23800, 'CNY')).toBe('(¥238.00)')
    expect(foreignWords(23800, 'EUR')).toBe('')
    expect(euros(99_999_900)).toBe('€999,999')
  })

  it('the quantity typed: a whole number above 0, else Draft PO is held with the reason', () => {
    expect(parseQuantity('168')).toBe(168)
    expect(parseQuantity('0')).toBeNull()
    expect(parseQuantity('1.5')).toBeNull()
    expect(parseQuantity('')).toBeNull()
    expect(draftHeldReason(null, {})).toBe('Type a whole number of units above 0')
    expect(draftHeldReason(168, { busy: true })).toBe('Working…')
    expect(draftHeldReason(168, {})).toBeNull()
  })

  describe('the footer after the drafts: an old draft never hides the need', () => {
    const po = { purchaseOrderId: 'po1', poNumber: 'PO-1', status: 'DRAFT', expectedAt: null, remainingUnits: 1 }
    const raise = { poId: 'po1', poNumber: 'PO-1', from: 1, to: 168 }
    const gap = { need: 168, held: 1, covered: false, ask: 168, raise, noSupplier: false, draft: { poId: 'po1', poNumber: 'PO-1' }, arrivalsCover: false }
    const small: WindowRow = { ...ROW, openPurchaseOrders: [po], orderGap: gap }
    const covered: WindowRow = { ...ROW, orderGap: { ...gap, held: 168, covered: true, ask: 0, raise: null } }
    const at = { supplierId: 's1', edited: false, qty: 168 }

    it('starts at what one press orders: the need, the rest after a part, nothing when covered', () => {
      expect(askOf(ROW)).toBe(168)
      expect(askOf(small)).toBe(168)
      expect(askOf({ ...ROW, orderGap: { ...gap, held: 100, raise: null, ask: 68 } })).toBe(68)
      expect(askOf(covered)).toBe(0)
      expect(askOf({ ...ROW, needsReorder: false })).toBe(0)
    })
    it('Raise PO-1 1 → 168, held at or under what the draft holds; another supplier gets its own draft', () => {
      expect(windowStep(small, at)).toEqual({ kind: 'raise', raise, label: 'Raise PO-1 1 → 168', heldReason: null })
      expect(windowStep(small, { ...at, edited: true, qty: 1 })).toMatchObject({ kind: 'raise', heldReason: 'PO-1 already has 1, and a raise never lowers a draft: open it to order less' })
      expect(windowStep(small, { ...at, supplierId: 's2' })).toEqual({ kind: 'order' })
    })
    it('covered → Open the draft, until a person types another quantity', () => {
      expect(windowStep(covered, { ...at, qty: null })).toEqual({ kind: 'open', poId: 'po1', poNumber: 'PO-1' })
      expect(windowStep(covered, { ...at, edited: true, qty: 200 })).toEqual({ kind: 'order' })
    })
    it('nobody to buy from → Set supplier, never a draft nobody gets; a made SKU keeps its work order', () => {
      expect(windowStep({ ...ROW, preferredSupplierId: null }, { ...at, supplierId: null })).toEqual({ kind: 'supplier' })
      expect(windowStep({ ...ROW, preferredSupplierId: null, isManufactured: true }, { ...at, supplierId: null })).toEqual({ kind: 'order' })
      expect(windowStep(ROW, at)).toEqual({ kind: 'order' })
    })
  })

  it('a "—" for money says why', () => {
    expect(noEuroWhy('USD')).toBe('No € cost: the supplier price is in USD and no rate is set')
    expect(noEuroWhy('EUR')).toBe('No € cost: the supplier has no price for this SKU')
    expect(noEuroWhy(null)).toBe('No € cost: the supplier has no price for this SKU')
  })

  it('supplier: the picked one, else the preferred; the preferred one costs the suggestion\'s landed price', () => {
    const list = [
      { supplierId: 's2', supplierName: 'Guangzhou', unitCostCentsEur: 3120, leadTimeDays: 45, moq: 200, casePack: 20, currencyCode: 'CNY', isCurrentlyPreferred: false },
      { supplierId: 's1', supplierName: 'Shenzhen', unitCostCentsEur: 3000, leadTimeDays: 35, moq: 48, casePack: 12, currencyCode: 'CNY', isCurrentlyPreferred: true },
    ]
    expect(chosenSupplier(list, null)?.supplierId).toBe('s1')
    expect(chosenSupplier(list, 's2')?.supplierId).toBe('s2')
    expect(unitCentsFor(list[1], ROW)).toBe(3450)
    expect(unitCentsFor(list[0], ROW)).toBe(3120)
  })
})

describe('Draft PO / Work order answers', () => {
  const opts = { qty: 168, totalCents: 579600, productId: 'p1' }

  it('made: "Draft PO-2662 made · 168 units · €5,796"', () => {
    const o = draftOutcome({ status: 200, body: { id: 'po1', poNumber: 'PO-2662' } }, opts)
    expect(o).toMatchObject({ kind: 'made', title: 'Draft PO-2662 made · 168 units · €5,796', poId: 'po1', poNumber: 'PO-2662' })
  })

  it('already on a draft (a double press without a key, or someone else first): nothing new', () => {
    const o = draftOutcome({ status: 200, body: { id: 'po0', poNumber: 'PO-2661', alreadyOnDraft: true, items: [{ productId: 'p1', quantityOrdered: 48 }] } }, opts)
    expect(o).toMatchObject({ kind: 'already', poNumber: 'PO-2661', desc: 'Already in draft PO-2661: 48 units on it. Nothing new was made.' })
  })

  it('a raise: from → to; a draft that changed meanwhile says the server sentence once', () => {
    const o = draftOutcome({ status: 200, body: { id: 'po1', poNumber: 'PO-1', raised: { from: 1, to: 22 } } }, { qty: 22 })
    expect(o).toMatchObject({ kind: 'made', title: 'PO-1 raised · 1 → 22 units', poId: 'po1', poNumber: 'PO-1' })
    const gone = 'PO-1 changed meanwhile: it is no longer an open draft with this product. Nothing was ordered.'
    expect(draftOutcome({ status: 409, body: { code: 'DRAFT_CHANGED', error: gone } }, { qty: 22 })).toEqual({ kind: 'conflict', title: 'Someone changed this first', desc: gone })
  })

  it('409: the server\'s sentence + nothing new', () => {
    const o = draftOutcome({ status: 409, body: { error: 'Marta drafted 48 at 10:40.' } }, opts)
    expect(o).toEqual({ kind: 'conflict', title: 'Someone changed this first', desc: 'Marta drafted 48 at 10:40. Nothing new was made.' })
  })

  it('refused: the server\'s reason and code, nothing saved; a supplier problem offers the Supplier tab', () => {
    const o = draftOutcome({ status: 400, body: { error: 'Shenzhen Ridewear Co. has no price for this SKU', code: 'NO_SUPPLIER_PRICE' } }, opts)
    expect(o).toMatchObject({ kind: 'failed', title: 'Draft PO not made', supplierTab: true })
    expect(o.desc).toBe('Shenzhen Ridewear Co. has no price for this SKU (400 NO_SUPPLIER_PRICE). Nothing was saved.')
    expect(draftOutcome({ status: 400, body: { error: 'quantity must be a whole number above 0', code: 'QUANTITY_REQUIRED' } }, opts)).toMatchObject({ kind: 'failed', supplierTab: false })
    expect(draftOutcome({ status: 500, body: null }, { ...opts, workOrder: true })).toMatchObject({ kind: 'failed', title: 'Work order not made', desc: 'Nexus answered 500. Nothing was saved.' })
  })

  it('no answer: not sure, press again (same key)', () => {
    expect(draftOutcome({ status: null, body: null }, opts).kind).toBe('unknown')
  })

  it('a work order', () => {
    expect(draftOutcome({ status: 200, body: { id: 'wo1', kind: 'WORK_ORDER' } }, { ...opts, workOrder: true })).toMatchObject({ kind: 'made', workOrder: true, title: 'Work order made · 168 units' })
  })
})

describe('Forecast tab', () => {
  const series = [
    ...Array.from({ length: 70 }, (_, i) => ({ day: new Date(Date.UTC(2026, 9, 5 + i)).toISOString(), actual: i % 5, forecast: null, upper80: null })),
    ...Array.from({ length: 90 }, (_, i) => ({ day: new Date(Date.UTC(2026, 11, 14 + i)).toISOString(), actual: null, forecast: 4, upper80: 5 })),
  ]

  it('draws 60 days sold and the 90 forecast days (R05), the band on top of the forecast', () => {
    const f = forecastDays(series, { ...UTC, now: NOW })
    expect([f.soldDays, f.aheadDays, f.readAhead, f.days.length]).toEqual([60, 90, 90, 150])
    expect(f.today).toBe('14 Dec')
    expect(f.days[60].parts).toEqual({ forecast: 4, band: 1 })
    expect(f.days[0].parts).toEqual({ sold: f.days[0].value })
  })

  it('no stored forecast (GALE-JKT-BLK-S: 150 days, every forecast null): sales only, and the tab says why', () => {
    const onlySales = series.map((p) => ({ ...p, forecast: null, upper80: null }))
    const f = forecastDays(onlySales, { ...UTC, now: NOW })
    expect([f.soldDays, f.aheadDays]).toEqual([60, 0])
    expect(noForecastWords(f.aheadDays, null, 3.7)).toEqual({
      title: 'No forecast stored for this SKU yet',
      desc: 'The forecast job has not stored days ahead for this SKU (no model in the read), so only the sales are drawn. The suggestion uses the speed of the last 30 days instead: 3.7 a day.',
    })
    expect(noForecastWords(90, 'HOLT_WINTERS', 3.8)).toBeNull()
  })

  it('accuracy tiles; bias from the read\'s own days', () => {
    expect(biasPct([{ forecastUnits: 106, actualUnits: 100 }])).toBe(6)
    const t = accuracyTiles({ mape: 18.2, mae: 0.71, bandCalibration: 82, windowDays: 30, series: [{ forecastUnits: 106, actualUnits: 100 }] })
    expect(t.map((x) => x.value)).toEqual(['18 %', '0.7 a day', '82 %', '+6 %'])
    expect(t[3].hint).toBe('forecast a bit high')
    expect(accuracyTiles(null).map((x) => x.value)).toEqual(['—', '—', '—', '—'])
  })
})

describe('Channels tab', () => {
  it('cover worst first; Amazon\'s number beside ours; own markets that share a warehouse say so', () => {
    const rows = coverRows([
      { channel: 'SHOPIFY', marketplace: 'IT', velocityPerDay: 0.2, available: 0, locationCode: 'IT-MAIN', source: 'OWN', daysOfCover: 0 },
      { channel: 'AMAZON', marketplace: 'IT', velocityPerDay: 1.9, available: 7, locationCode: null, source: 'FBA', daysOfCover: 3.6 },
      { channel: 'EBAY', marketplace: 'IT', velocityPerDay: 0.5, available: 1, locationCode: 'IT-MAIN', source: 'OWN', daysOfCover: 2 },
      { channel: 'AMAZON', marketplace: 'DE', velocityPerDay: 1.2, available: 4, locationCode: null, source: 'FBA', daysOfCover: 30 },
    ], { IT: 40 })
    expect(rows.map((r) => r.title)).toEqual(['Shopify IT', 'eBay IT', 'Amazon IT', 'Amazon DE'])
    expect(rows[2]).toMatchObject({ sub: 'FBA', cover: '3 d cover', tone: 'bad', note: 'Amazon says 40' })
    expect(rows[0]).toMatchObject({ sub: 'Own · IT-MAIN', note: 'shares IT-MAIN with eBay' })
    expect(rows[3].tone).toBe('ok')
  })
})

describe('History and Overview tables', () => {
  it('each stored suggestion and what happened to it, newest first', () => {
    const rows = historyRows([
      { id: 'a', generatedAt: '2026-11-02T04:30:00Z', urgency: 'HIGH', reorderQuantity: 96, status: 'ACTED', resultingPoId: 'po9', actedAt: '2026-11-03T08:00:00Z' },
      { id: 'b', generatedAt: '2026-12-14T04:30:00Z', urgency: 'CRITICAL', reorderQuantity: 168, status: 'ACTIVE' },
      { id: 'c', generatedAt: '2026-11-28T09:12:00Z', urgency: 'HIGH', reorderQuantity: 96, status: 'DISMISSED' },
      { id: 'd', generatedAt: '2026-10-15T04:30:00Z', urgency: 'MEDIUM', reorderQuantity: 48, status: 'EXPIRED' },
    ], { ...UTC, now: NOW })
    expect(rows.map((r) => [r.run, r.decision.word])).toEqual([
      ['14 Dec 04:30', 'Open'], ['28 Nov 09:12', 'Dismissed'], ['2 Nov 04:30', 'Ordered'], ['15 Oct 04:30', 'Expired'],
    ])
    expect(rows[0].detail).toBe("today's suggestion")
    expect(rows[2].poId).toBe('po9')
  })

  it('on the way: POs, inbound, transfers and Amazon receiving apart; drafts are not supply', () => {
    const rows = onTheWayRows({
      openPurchaseOrders: [{ purchaseOrderId: 'x', poNumber: 'PO-1', status: 'SUBMITTED', expectedAt: '2026-12-20T00:00:00Z', remainingUnits: 30 },
        { purchaseOrderId: 'y', poNumber: 'PO-2', status: 'DRAFT', expectedAt: null, remainingUnits: 99, countsAsSupply: false }],
      openShipments: [{ type: 'SUPPLIER', expectedAt: '2026-12-18T00:00:00Z', remainingUnits: 10 }, { type: 'TRANSFER', expectedAt: null, remainingUnits: 4 }],
      fbaInbound: 6,
    }, { ...UTC, now: NOW })
    expect(rows.map((r) => [r.id, r.units, r.lands])).toEqual([['pos', 30, '20 Dec'], ['inbound', 10, '18 Dec'], ['transfers', 4, '—'], ['amazon', 6, '—']])
  })

  it('a share in % → the API fraction', () => {
    expect(shareFraction('30')).toBe(0.3)
    expect(shareFraction('12,5')).toBe(0.125)
    expect(shareFraction('0')).toBeNull()
    expect(shareFraction('120')).toBeNull()
  })
})

describe('History: why a suggestion was dismissed', () => {
  it('🔴 the reason, who and when; without a reason it says so and never invents one', () => {
    expect(dismissedWords({ dismissedAt: '2026-12-14T10:00:00Z', dismissedReason: ' Too expensive now ', dismissedBy: 'Anna' }, UTC)).toBe('Too expensive now · Anna, 14 Dec')
    expect(dismissedWords({ dismissedAt: '2026-12-14T10:00:00Z', dismissedReason: null, dismissedBy: null }, UTC)).toBe('no reason was given · 14 Dec')
    expect(dismissedWords({ dismissedAt: null, dismissedReason: '', dismissedBy: null }, UTC)).toBe('no reason was given')
    const [row] = historyRows([{ id: 'a', generatedAt: '2026-12-14T03:30:00Z', urgency: 'HIGH', reorderQuantity: 20, status: 'DISMISSED', dismissedAt: '2026-12-14T10:00:00Z', dismissedReason: 'Season is over', dismissedBy: 'Anna' }] as never, UTC)
    expect(row.detail).toBe('Season is over · Anna, 14 Dec')
  })
})
