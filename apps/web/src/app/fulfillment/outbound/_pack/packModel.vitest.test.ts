/**
 * Outbound › Pack station — the pure logic (boards O15PackStation, O16SplitMeasureCustoms): scans, the Scan log, line
 * states, the weight check, why each button waits, the Label and Customs cards, Split and the problem shelf.
 */
import { describe, expect, it } from 'vitest'
import {
  MANAGE, countScan, customsCard, customsHold, holdReasonText, holdToast, leftWords, logLine,
  labelCard, moveHeld, packBody, packOnlyHeld, parcelRef, phoneHeld, printHeld, printLine, printWord, problemHeld, scanNotice,
  linesChanged, changedLinesNotice, measure, measureError, notPickedNotice, splitPlan, splitToast, startForm, statusBlock, stepMove, weightGauge, NO_PRODUCT_WEIGHT, whoWords,
  addExtra, lastScanWords, lineCellWords, lineCells, linesWords, ringView, scanFlash, soundOn, SOUND_KEY,
  type CustomsPreflight, type HoldInput, type PackItem, type PackShipment,
  savedBoxesHeld, withBox,
} from './packModel'
import type { RateRead } from './packHomeModel'

const PNT: PackItem = { id: 'l1', sku: 'AIREON-PNT-GRY-32', quantity: 1, productId: 'p1', title: 'AIREON Rain Trousers', variant: 'Grey · 32' }
const VEST: PackItem = { id: 'l2', sku: 'AIREON-VEST-YEL-L', quantity: 2, productId: 'p2', title: 'AIREON Hi-Vis Vest', variant: 'Yellow · L' }
const ITEMS = [PNT, VEST]
const REF = '305-7712004-6620138'
const AT = new Date(2026, 11, 8, 14, 2)

const RATE: RateRead = { state: 'ok', rate: { id: 's', priceEur: 5.92, carrier: 'Poste Italiane', serviceName: 'Poste Italiane Crono', serviceCode: 'crono', source: 'AMAZON_BUY_SHIPPING', matched: 'SERVICE' } }

const base: HoldInput = { status: 'PICKED', items: ITEMS, counts: { l1: 1, l2: 2 }, weight: '1200', busy: false, canManage: true }
const CUSTOMS: CustomsPreflight = {
  destinationCountry: 'CH', isInternational: true, currency: 'EUR', totalValue: 263.9, ready: false,
  lines: [
    { sku: 'GALE-JKT-BLK-L', productId: 'pj', quantity: 1, totalValue: 189, hsCode: '6201.40', originCountry: 'PK' },
    { sku: 'MOSS-BAG-GRN-12', productId: 'pb', quantity: 1, totalValue: 74.9, hsCode: null, originCountry: 'CN' },
  ],
  issues: [{ sku: 'MOSS-BAG-GRN-12', severity: 'error', code: 'HS_CODE_MISSING', message: 'MOSS-BAG-GRN-12 has no HS code — carrier will reject international shipment' }],
}

describe('header', () => {
  it('names the order no. and who; no order read → the shipment', () => {
    expect(parcelRef('ov2_ship_4', { channelOrderId: REF })).toBe(REF)
    expect(parcelRef('ov2_ship_4abcdef', null)).toBe('Shipment ov2_ship')
    expect(whoWords({ channel: 'AMAZON', marketplace: 'DE', customerName: 'Lukas Berger' })).toBe('Amazon DE · Lukas Berger')
    expect(whoWords(null)).toBe('')
  })
})

describe('scan', () => {
  it('counts one unit of the SKU (case and spaces ignored), and says so in the board words', () => {
    const r = countScan(ITEMS, { l2: 1 }, '  aireon-vest-yel-l ')
    expect(r.counts).toEqual({ l2: 2 })
    expect(scanNotice(r.outcome, REF)).toEqual({ tone: 'success', title: 'Counted AIREON-VEST-YEL-L', detail: '2 of 2 · AIREON Hi-Vis Vest · Yellow · L' })
    expect(logLine(r.outcome, AT)).toBe('14:02 AIREON-VEST-YEL-L 2/2')
  })

  it('a code not on the parcel counts nothing', () => {
    const r = countScan(ITEMS, {}, 'MOSS-BOOT-BRN-43')
    expect(r.counts).toEqual({})
    expect(scanNotice(r.outcome, REF)).toEqual({ tone: 'danger', title: 'Not in this parcel', detail: `MOSS-BOOT-BRN-43 is not on ${REF}. Put it back; nothing was counted.` })
    expect(logLine(r.outcome, AT)).toBe('14:02 MOSS-BOOT-BRN-43 — not in this parcel')
  })

  it('one too many counts nothing', () => {
    const r = countScan(ITEMS, { l1: 1 }, 'AIREON-PNT-GRY-32')
    expect(r.counts).toEqual({ l1: 1 })
    expect(scanNotice(r.outcome, REF)).toEqual({ tone: 'warning', title: 'One too many', detail: 'AIREON-PNT-GRY-32: only 1 ordered, all counted. Not counted again.' })
    expect(logLine(r.outcome, AT)).toBe('14:02 AIREON-PNT-GRY-32 — one too many')
  })

  it('an empty scan says nothing', () => {
    const r = countScan(ITEMS, {}, '  ')
    expect(scanNotice(r.outcome, REF)).toBeNull()
    expect(logLine(r.outcome, AT)).toBeNull()
  })

  it('line states and what is left', () => {
    expect(leftWords(ITEMS, { l1: 1, l2: 1 })).toEqual({ text: '1 unit to scan', tone: 'warning' })
    expect(leftWords(ITEMS, {})).toEqual({ text: '3 units to scan', tone: 'warning' })
    expect(leftWords(ITEMS, { l1: 1, l2: 2 })).toEqual({ text: 'Every unit is scanned', tone: 'success' })
  })
})

describe('box', () => {
  const ship: PackShipment = { id: 's', orderId: 'o', status: 'PICKED', weightGrams: null, lengthCm: '30', widthCm: null, heightCm: '8.5', items: ITEMS, suggestedWeightGrams: 1200 }

  it('opens with the stored weight, else the products\' weights; sizes from the stored decimals', () => {
    expect(startForm(ship)).toEqual({ weight: '1200', length: '30', width: '', height: '8.5' })
    // Not packed yet: the products' weight beats a weight stored at creation (audit V: it opened "Too light").
    expect(startForm({ ...ship, weightGrams: 300 }).weight).toBe('1200')
    expect(startForm({ ...ship, weightGrams: 300, suggestedWeightGrams: null }).weight).toBe('300')
    // Packed before: what that pack stored.
    expect(startForm({ ...ship, status: 'PACKED', weightGrams: 1350 }).weight).toBe('1350')
    expect(startForm({ ...ship, suggestedWeightGrams: null }).weight).toBe('')
  })

  it('the weight gauge: the products\' weight ± 25 % in kg, the typed weight the needle; none → no band', () => {
    expect(weightGauge(1200, '1250')).toEqual({ nominal: 1.2, tolerance: 0.3, value: 1.25 })
    expect(weightGauge(1200, '')).toEqual({ nominal: 1.2, tolerance: 0.3, value: null })
    expect(weightGauge(null, '1200')).toBeNull()
    expect(weightGauge(0, '1200')).toBeNull()
    expect(NO_PRODUCT_WEIGHT).toBe('No product weight stored: type the scale weight. No expected band is drawn.')
  })

  it('the pack body: grams whole, sizes as typed, every SKU verified, never who packed', () => {
    expect(packBody({ weight: '1200,4', length: '30', width: '', height: '8' }, ITEMS)).toEqual({
      weightGrams: 1200, lengthCm: 30, widthCm: undefined, heightCm: 8, verifiedSkus: ['AIREON-PNT-GRY-32', 'AIREON-VEST-YEL-L'],
    })
  })

  it('the scan log goes with it, the oldest first; none = the body as before', () => {
    const form = { weight: '1200', length: '', width: '', height: '' }
    expect(packBody(form, ITEMS, 3, ['14:03 B 1/1', '14:02 A 1/1'])).toMatchObject({ version: 3, scans: ['14:02 A 1/1', '14:03 B 1/1'] })
    expect(packBody(form, ITEMS, 3)).not.toHaveProperty('scans')
  })

  it('🔴 a saved box fills the three sides and leaves the weight; it goes to the server like typed numbers', () => {
    const form = withBox({ weight: '1200', length: '', width: '7', height: '' }, { lengthCm: 55, widthCm: 40.5, heightCm: 12 })
    expect(form).toEqual({ weight: '1200', length: '55', width: '40.5', height: '12' })
    expect(packBody(form, ITEMS)).toMatchObject({ weightGrams: 1200, lengthCm: 55, widthCm: 40.5, heightCm: 12 })
  })
  it('Saved boxes waits only when there is nothing to pick, and says what to do', () => {
    const box = { id: 'b1', name: 'Our box M', lengthCm: 55, widthCm: 40, heightCm: 40, emptyKg: 0.4, maxKg: 15 }
    expect([savedBoxesHeld(null), savedBoxesHeld({ ok: false }), savedBoxesHeld({ ok: true, sizes: [] }), savedBoxesHeld({ ok: true, sizes: [box] })]).toEqual([
      'Reading the box sizes…', 'The box sizes could not be read. Type the size of this box.', 'No box size is saved yet. Save yours in Outbound › FBA, in a send: Box sizes.', null,
    ])
  })
})

describe('why the buttons wait', () => {
  const print = { ...base, rate: RATE, customs: null, customsError: null, unrecorded: null }

  it('both free once every unit is scanned and a weight is typed', () => {
    expect(packOnlyHeld(base)).toBeNull()
    expect(printHeld(print)).toBeNull()
  })

  it('a size with a comma is that size, and one that is no number holds the pack', () => {
    expect(measure('30,5')).toBe(30.5)
    expect(measure('1.234,5')).toBe(1234.5)
    // One gram or 1200? Asked again, never packed as 1 g.
    expect(measure('1.200')).toBeUndefined()
    expect(measureError('1.200')).toBe('1.200 can be 1200 or 1,2. Type 1200 or 1,2.')
    expect(measureError('0')).toMatch(/above 0/)
    expect(measureError('')).toBeUndefined()
    expect(packOnlyHeld({ ...base, sizes: ['30,5', '20', ''] })).toBeNull()
    expect(packOnlyHeld({ ...base, sizes: ['30x20', '', ''] })).toBe('Look at the size of the box: it is not clear')
    expect(packOnlyHeld({ ...base, weight: '1.200' })).toBe('Look at the weight: it is not clear')
  })

  it('units, then the weight (board words)', () => {
    expect(packOnlyHeld({ ...base, counts: { l1: 1 } })).toBe('2 units to scan first')
    expect(printHeld({ ...print, counts: { l1: 1, l2: 1 } })).toBe('1 unit to scan first')
    expect(packOnlyHeld({ ...base, weight: '' })).toBe('Type the weight first')
  })

  it('permission, work in progress, status', () => {
    expect(packOnlyHeld({ ...base, canManage: false })).toBe(MANAGE)
    expect(packOnlyHeld({ ...base, busy: true })).toBe('Working…')
    expect(packOnlyHeld({ ...base, status: 'LABEL_PRINTED' })).toBe('This parcel is label printed: it can no longer be packed. Void the label first to pack it again.')
    expect(packOnlyHeld({ ...base, status: 'ON_HOLD', heldReason: 'Damaged item.' })).toBe('This parcel is on hold: Damaged item. Release it on the Problem shelf before packing.')
  })

  it('the label alone: customs, price, an unsettled earlier buy; Mark packed only still works', () => {
    expect(printHeld({ ...print, customs: CUSTOMS })).toBe('Customs: MOSS-BAG-GRN-12 has no HS code. Add it to the product, or Mark packed only.')
    expect(packOnlyHeld({ ...base })).toBeNull()
    expect(printHeld({ ...print, customs: { ...CUSTOMS, ready: true } })).toBeNull()
    expect(printHeld({ ...print, customsError: 'Nexus answered 500.' })).toBe('The customs check could not be read: Nexus answered 500.')
    expect(printHeld({ ...print, rate: { state: 'reading' } })).toBe('Reading the price…')
    expect(printHeld({ ...print, rate: { state: 'none', why: 'No carrier offers a rate for this parcel.' } })).toBe('No price: No carrier offers a rate for this parcel')
    expect(printHeld({ ...print, unrecorded: 'bought, not recorded' })).toBe('bought, not recorded')
  })

  it('a non-international parcel is never held by customs', () => {
    expect(customsHold({ ...CUSTOMS, isInternational: false })).toBeNull()
  })

  it('status words', () => {
    expect(statusBlock('PICKED')).toBeNull()
    expect(statusBlock('PACKED')).toBeNull()
    expect(statusBlock('ON_HOLD')).toBe('This parcel is on hold. Release it on the Problem shelf before packing.')
    expect(statusBlock('SHIPPED')).toBe('This parcel is shipped: it can no longer be packed.')
  })
})

describe('Label card', () => {
  it('the rule\'s service, price and when the rate was read', () => {
    expect(labelCard(RATE, AT, AT)).toEqual({ desc: 'Chosen by the shipping rule · rate read today 14:02', price: '€5.92', service: 'Poste Italiane Crono', via: 'Amazon Buy Shipping' })
    expect(printWord(RATE)).toBe('Pack + print label · €5.92')
    expect(printLine(RATE)).toBe('One click packs, buys this label for €5.92 and opens the PDF; then the next parcel opens.')
  })

  it('a rate no rule chose says so; no price never shows one', () => {
    const cheapest: RateRead = { state: 'ok', rate: { ...(RATE as Extract<RateRead, { state: 'ok' }>).rate, matched: 'CHEAPEST', source: 'SENDCLOUD', carrier: 'BRT' } }
    expect(labelCard(cheapest, AT, AT).desc).toBe('No rule chose a service: the cheapest rate · rate read today 14:02')
    expect(labelCard(cheapest, AT, AT).via).toBe('Sendcloud · BRT')
    const none: RateRead = { state: 'none', why: 'No carrier offers a rate for this parcel.' }
    expect(labelCard(none, AT, AT)).toEqual({ desc: 'Rate read today 14:02', price: '', service: 'No price', via: 'No carrier offers a rate for this parcel.' })
    expect(printWord(none)).toBe('Pack + print label')
    expect(printLine(none)).toBeNull()
    expect(labelCard(undefined, null).desc).toBe('Reading the rate…')
  })
})

describe('Customs card', () => {
  it('destination, total, HS + origin per line, the product to fix', () => {
    const c = customsCard(CUSTOMS)
    expect(c.desc).toBe('Destination CH · Total €263.90')
    expect(c.tag).toEqual({ tone: 'warning', text: 'Action needed' })
    expect(c.lines).toEqual([
      { sku: 'GALE-JKT-BLK-L', hs: '6201.40', origin: 'Origin PK', value: '×1 · €189.00' },
      { sku: 'MOSS-BAG-GRN-12', hs: null, origin: 'Origin CN', value: '×1 · €74.90' },
    ])
    expect(c.fixProductId).toBe('pb')
    expect(customsCard({ ...CUSTOMS, ready: true }).tag).toEqual({ tone: 'success', text: 'Ready' })
  })
})

describe('split', () => {
  it('moves the chosen units; nothing or everything waits with the board reason', () => {
    expect(splitPlan(ITEMS, {})).toMatchObject({ units: 0, word: 'Move 0 units to a new parcel', heldReason: 'Choose what moves to the new parcel' })
    expect(splitPlan(ITEMS, { l2: 1 })).toEqual({ items: [{ shipmentItemId: 'l2', quantity: 1 }], units: 1, word: 'Move 1 unit to a new parcel', heldReason: null })
    expect(splitPlan(ITEMS, { l1: 1, l2: 2 }).heldReason).toBe('At least one unit must stay in this parcel')
    expect(splitToast(REF, 1)).toBe(`New parcel created for ${REF} with 1 unit. It starts in Pick lists.`)
  })

  it('steps stay within 0 … quantity, each end held with a reason', () => {
    expect(stepMove({}, VEST, -1)).toEqual({ l2: 0 })
    expect(stepMove({ l2: 2 }, VEST, 1)).toEqual({ l2: 2 })
    expect(stepMove({ l2: 1 }, VEST, 1)).toEqual({ l2: 2 })
    expect(moveHeld(0, 2)).toEqual({ less: 'Nothing of this line moves yet', more: null })
    expect(moveHeld(2, 2)).toEqual({ less: null, more: 'All 2 move already' })
  })
})

describe('problem shelf', () => {
  it('the stored reason and the toast', () => {
    expect(holdReasonText('Damaged item', '  box torn ')).toBe('Damaged item: box torn')
    expect(holdReasonText('Other', '')).toBe('Other')
    expect(holdToast(REF, 'Damaged item')).toBe(`${REF} on hold: Damaged item. It is on the problem shelf (Ship queue › On hold).`)
  })

  it('held when it cannot be held', () => {
    expect(problemHeld('PICKED', true, false)).toBeNull()
    expect(problemHeld('ON_HOLD', true, false)).toBe('This parcel is on the problem shelf already')
    expect(problemHeld('LABEL_PRINTED', true, false)).toBe('This parcel is label printed: void the label first to hold it')
    expect(problemHeld('PICKED', false, false)).toBe('You need the Manage outbound permission to hold a parcel.')
  })
})

describe('phone held words (O17 has no Mark packed only)', () => {
  it('never offers Mark packed only on the phone: it says it is on a computer', () => {
    expect(phoneHeld('Customs: MOSS-BAG-GRN-12 has no HS code. Add it to the product, or Mark packed only.')).toBe('Customs: MOSS-BAG-GRN-12 has no HS code. Add it to the product. To pack it without a label, use Mark packed only on a computer.')
    expect(phoneHeld('Customs: the customs check is not ready. Mark packed only still works.')).toBe('Customs: the customs check is not ready. To pack it without a label, use Mark packed only on a computer.')
    expect(phoneHeld('Type the weight first')).toBe('Type the weight first')
    expect(phoneHeld(null)).toBeNull()
  })
})

describe('notPickedNotice (station for a parcel still on the pick list)', () => {
  it('says "Not picked yet" with a Pick lists link for DRAFT and READY_TO_PICK; nothing for the rest', () => {
    for (const status of ['DRAFT', 'READY_TO_PICK']) {
      expect(notPickedNotice(status)).toEqual({
        title: 'Not picked yet',
        words: 'This parcel is still on the pick list. You can pack it now; it leaves the pick list when it is packed.',
        link: 'Pick lists',
      })
    }
    for (const status of ['PICKED', 'PACKED', 'ON_HOLD', 'SHIPPED', 'LABEL_PRINTED', '']) expect(notPickedNotice(status)).toBeNull()
  })
})

describe('the scan visuals (P1 §3.4)', () => {
  it('the ring counts units scanned of all, never past a line\'s quantity', () => {
    expect(ringView(ITEMS, {})).toEqual({ done: 0, total: 3, text: '0 of 3 units scanned' })
    expect(ringView(ITEMS, { l1: 1, l2: 1 })).toEqual({ done: 2, total: 3, text: '2 of 3 units scanned' })
    expect(ringView(ITEMS, { l1: 5, l2: 2 }).done).toBe(3)
  })

  it('a line\'s cells: one per unit, filled when scanned, a red one per unit too many', () => {
    expect(lineCells(2, 1)).toEqual([{ state: 'done' }, { state: 'todo' }])
    expect(lineCells(1, 1, 1)).toEqual([{ state: 'done' }, { state: 'wrong' }])
    expect(lineCellWords(2, 1)).toBe('1 of 2 scanned')
    expect(lineCellWords(1, 1, 1)).toBe('1 of 1 scanned · 1 too many')
  })

  it('one too many adds a red cell on that SKU\'s line; anything else changes nothing', () => {
    const many = countScan(ITEMS, { l1: 1 }, 'aireon-pnt-gry-32')
    expect(addExtra(ITEMS, {}, many.outcome)).toEqual({ l1: 1 })
    expect(addExtra(ITEMS, { l1: 1 }, many.outcome)).toEqual({ l1: 2 })
    const counted = countScan(ITEMS, {}, 'AIREON-VEST-YEL-L')
    const extras = { l1: 1 }
    expect(addExtra(ITEMS, extras, counted.outcome)).toBe(extras)
  })

  it('the flash: green on a count, red on a wrong code or one too many, none on empty', () => {
    expect(scanFlash(countScan(ITEMS, {}, 'AIREON-VEST-YEL-L').outcome)).toBe('good')
    expect(scanFlash(countScan(ITEMS, {}, 'MOSS-BOOT-BRN-43').outcome)).toBe('bad')
    expect(scanFlash(countScan(ITEMS, { l1: 1 }, 'AIREON-PNT-GRY-32').outcome)).toBe('bad')
    expect(scanFlash({ kind: 'empty' })).toBeNull()
  })

  it('words: the last scan, the lines toolbar; the sound is on unless switched off on this device', () => {
    expect(lastScanWords(1, 2)).toBe('1 of 2 of this item')
    expect(linesWords(ITEMS)).toBe('2 lines · 3 units')
    expect(soundOn(null)).toBe(true)
    expect(soundOn('on')).toBe(true)
    expect(soundOn('off')).toBe(false)
    expect(SOUND_KEY).toBe('nexus.pack.scanSound')
  })
})

describe('the parcel changed in the office while the box is open (06-10)', () => {
  const other: PackItem = { ...PNT, sku: 'AIREON-PNT-GRY-34', productId: 'p9' }
  it('another product on the same line, another number of pieces, a line less: the ticks are no longer right', () => {
    expect(linesChanged(ITEMS, [other, VEST])).toBe(true)
    expect(linesChanged(ITEMS, [PNT, { ...VEST, quantity: 1 }])).toBe(true)
    expect(linesChanged(ITEMS, [PNT])).toBe(true)
  })
  it('the same goods in another order, or with a new photo: nothing changed', () => {
    expect(linesChanged(ITEMS, [{ ...VEST, thumbnailUrl: 'x' }, PNT])).toBe(false)
  })
  it('says loudly what it was and what it is', () => {
    expect(changedLinesNotice([PNT], [other])).toEqual({
      tone: 'danger', title: 'Stop: the goods of this parcel changed',
      detail: 'It was 1 × AIREON-PNT-GRY-32. Now it is 1 × AIREON-PNT-GRY-34. Take the old goods out of the box and scan again: the ticks are gone.',
    })
  })
  it('the pack step says which parcel the packer saw', () => {
    expect(packBody({ weight: '1200', length: '', width: '', height: '' }, ITEMS, 4)).toMatchObject({ version: 4, weightGrams: 1200 })
    expect(packBody({ weight: '1200', length: '', width: '', height: '' }, ITEMS)).not.toHaveProperty('version')
  })
})
