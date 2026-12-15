import { describe, expect, it } from 'vitest'

import { fbaItemLabelPlan, fbaLabelRows, fbaLabelTotals, type FbaLabelFacts, type FbaLabelsView } from '@nexus/shared/fba-labels'
import type { FbaPlanView } from '@nexus/shared/fba-send'

import { sendNowTitle, sendPill, sendRail, sendStep } from './sendFrameModel'
import {
  atLabelsStep, boxPreview, boxRange, isBuildAnswer, itemPreview, labelBoxes, labelRunRows, labelsNote, labelsSlot, partialWords, pickedRun, printAllWords, printHeld, printedAt,
  printedBanner, readLabelsView,
} from './sendLabelsModel'

/** FBA v3 FW-33 — the send window's Labels step, with the numbers of board F55 and the server's own row builder. */

const NOW = Date.parse('2026-12-15T09:58:00Z') // 10:58 Rome
const box = (id: string, weightKg: number, msku = 'GALE-JKT-BLK-L') => ({ boxId: id, kind: null, lengthCm: 60, widthCm: 40, heightCm: 40, weightKg, items: [{ msku, quantity: 24 }] })
const ids = (shipment: string, n: number) => Array.from({ length: n }, (_, i) => `${shipment}U${String(i + 1).padStart(6, '0')}`)
const shipment = (id: string, fc: string, n: number, heavy: number[] = []) => ({
  id: `fs-${id}`, amazonShipmentId: `sh-${id}`, shipmentConfirmationId: id, destinationFc: fc, status: 'WORKING', units: 100,
  boxes: ids(id, n).map((b, i) => box(b, heavy.includes(i + 1) ? 16.9 : 11)), transport: null, tracking: null, shippedAt: null as string | null, shippedBy: null,
})
const plan = (over: Record<string, unknown> = {}) => ({
  id: 'p1', name: 'IT restock 12-15', status: 'READY_TO_SHIP', step: null, steps: [], units: 217, skus: 5, lines: [], problems: [], choice: null, options: null,
  can: { edit: false, send: false, discard: false, choose: false, newOptions: false, retry: false, cancel: true },
  shipments: [shipment('FBA15K2XQ7RM', 'MXP5', 8, [5, 6]), shipment('FBA15K2XQ8TN', 'FCO1', 7)], ...over,
}) as unknown as FbaPlanView

const item = (sku: string, units: number, fnsku: string | null, labelOwner = 'SELLER') => ({ productId: sku, sku, msku: sku, units, labelOwner, fnsku })
function view(over: Partial<FbaLabelFacts> = {}, printed: FbaLabelsView['printed'] = null): FbaLabelsView {
  const p = plan()
  const facts: FbaLabelFacts = {
    atAmazon: true, writesOn: true, contentMode: 'API', contentSent: true,
    items: [item('GALE-JKT-BLK-L', 112, 'X001'), item('XAVIA-HLM-WHT-L', 9, null), item('GALE-JKT-GRY-M', 96, null, 'NONE')],
    shipments: p.shipments.map((s) => ({ shipmentId: s.shipmentConfirmationId, boxIds: s.boxes.map((b) => b.boxId), shippingMode: 'GROUND_SMALL_PARCEL' })),
    heavyBoxes: [5, 6].map((n) => ({ ref: ids('FBA15K2XQ7RM', 8)[n - 1], boxNumber: n, weightKg: 16.9 })), ...over,
  }
  const rows = fbaLabelRows(facts)
  return { planId: 'p1', planStatus: 'READY_TO_SHIP', rows, items: fbaItemLabelPlan(facts.items), heavyBoxes: [...facts.heavyBoxes], totals: fbaLabelTotals(rows), writesOn: facts.writesOn, printed, words: 'Nothing to print yet.' }
}
const kept = { proofId: 'f1', url: 'https://x/y.pdf', at: '2026-12-15T09:58:00Z', by: 'anna@example.test', labels: 140 }

describe('which step a plan ready to ship is on', () => {
  it('not printed = Labels; printed = Ship & track; the window may hold either', () => {
    expect(atLabelsStep(plan(), null, null)).toBe(true)
    expect(atLabelsStep(plan(), view(), null)).toBe(true)
    expect(atLabelsStep(plan(), view({}, kept), null)).toBe(false)
    expect(atLabelsStep(plan(), view({}, kept), 'labels')).toBe(true)
    expect(atLabelsStep(plan(), view(), 'ship')).toBe(false)
  })
  it('a print of some rows or one box is not the full run: the step stays as it was', () => {
    const some = { ...kept, partial: true, labels: 15, byName: 'Anna' }
    expect(atLabelsStep(plan(), { printed: some, printedFull: null }, null)).toBe(true)
    expect(atLabelsStep(plan(), { printed: some, printedFull: kept }, null)).toBe(false)
    expect(partialWords({ printed: some, printedFull: null }, NOW)).toBe('Printed 10:58 by Anna · 15 labels. The rest is not printed yet.')
    expect(partialWords({ printed: some, printedFull: kept }, NOW)).toBeNull()
  })
  it('never back to Labels once something shipped, Amazon is ahead, or in another status', () => {
    const half = plan()
    half.shipments[0].shippedAt = '2026-12-15T08:00:00Z'
    expect(atLabelsStep(half, view(), 'labels')).toBe(false)
    expect(atLabelsStep(plan({ amazonAhead: { shipmentId: 'fs-FBA15K2XQ7RM' } }), view(), null)).toBe(false)
    expect(atLabelsStep(plan({ status: 'LABELS' }), view(), 'labels')).toBe(false)
  })
  it('the frame says it: rail, title, pill', () => {
    const p = plan()
    expect(sendStep(p, 0, false, false, true)).toEqual({ index: 5, who: 'you' })
    expect(sendStep(p)).toEqual({ index: 6, who: 'you' })
    const at = sendRail(p, { now: NOW, labels: { at: true, note: null } })
    expect(at[5]).toMatchObject({ label: 'Labels', state: 'current', yourTurn: true })
    const past = sendRail(p, { now: NOW, labels: { at: false, note: '140 labels' } })
    expect(past[5]).toMatchObject({ state: 'done', note: '140 labels' })
    expect(past[6].state).toBe('current')
    expect(sendNowTitle(p, 0, null, null, 'print')).toBe('Now · print everything once')
    expect(sendNowTitle(p, 0, null, null, 'printed')).toBe('Now · printed')
    expect(sendPill(p, { now: NOW, labels: 'print' })).toEqual({ words: 'Labels', tone: 'warning' })
    expect(sendPill(p, { now: NOW, labels: 'printed' })).toEqual({ words: 'Labels', tone: 'info' })
  })
})

describe('the run (F55)', () => {
  it('five rows without a pallet: counts, what for, paper, state', () => {
    const rows = labelRunRows(view(), plan(), null, NOW)
    expect(rows.map((r) => [r.title, r.count, r.state?.words ?? '—'])).toEqual([
      ['FNSKU item labels', '121', 'Ready'], ['Box labels', '15', 'Ready'], ['Box content', '—', 'Sent'], ['Heavy labels', '4', 'Ready'],
      ['Pallet labels + bill of lading', '0', '—'],
    ])
    expect(rows[0].forWords).toContain('incl. 9 for XAVIA-HLM-WHT-L (new: made by Amazon)')
    expect(rows[1].forWords).toBe('FBA15K2XQ7RM U000001–08 · FBA15K2XQ8TN U000001–07')
    expect(rows[2].forWords).toBe('Sent by API · Amazon has it for this plan ✓')
    expect(rows[3].forWords).toBe('Boxes 5 and 6 · top and side')
    expect(rows[4]).toMatchObject({ forWords: 'No pallets in this plan', printer: '—', prints: false })
    expect(printAllWords(view(), false)).toBe('Print all · 140 labels')
    expect(printAllWords(view(), true)).toBe('Print all · 140')
  })
  it('unticked rows stay out of the run', () => {
    const v = view()
    expect(pickedRun(v, new Set())).toEqual({ kinds: null, labels: 140 })
    expect(pickedRun(v, new Set(['ITEM', 'HEAVY']))).toEqual({ kinds: ['BOX'], labels: 15 })
    expect(printAllWords(v, false, new Set(['ITEM', 'HEAVY']))).toBe('Print 15 labels')
    expect(printHeld(v, new Set(['ITEM', 'BOX', 'HEAVY']))).toBe('Tick a row to print first')
  })
  it('printed: every row that prints says when; content stays Sent', () => {
    expect(labelRunRows(view(), plan(), kept, NOW).map((r) => r.state?.words ?? '—')).toEqual(['Printed 10:58', 'Printed 10:58', 'Sent', 'Printed 10:58', '—'])
  })
  it('writes off: the new SKU\'s labels are held with the reason, the rest prints', () => {
    const v = view({ writesOn: false })
    const row = labelRunRows(v, plan(), null, NOW)[0]
    expect(row.count).toBe('112')
    expect(row.why).toMatch(/Amazon writes are off/)
    expect(v.totals.labels).toBe(131)
  })
  it('a pallet plan shows two rows, coming later', () => {
    const v = view({ shipments: [{ shipmentId: 'FBA1', boxIds: ['FBA1U000001'], shippingMode: 'FREIGHT_LTL' }] })
    expect(labelRunRows(v, plan(), null, NOW).slice(-2).map((r) => [r.title, r.state?.words])).toEqual([['Pallet labels', 'Coming later'], ['Bill of lading', 'Coming later']])
  })
  it('Print all waits while reading and when nothing prints', () => {
    expect(printHeld(null)).toBe('Reading the labels…')
    expect(printHeld(view())).toBeNull()
    expect(printHeld(view({ items: [], shipments: [], heavyBoxes: [] }))).toBe('Nothing to print yet.')
  })
  it('box ranges: one box, a gap, ids that are not Amazon\'s pattern', () => {
    expect(boxRange('F1', ['F1U000003'])).toBe('F1 U000003')
    expect(boxRange('F1', ['F1U000001', 'F1U000003'])).toBe('F1 · 2 boxes')
    expect(boxRange('F1', ['a', 'b'])).toBe('F1 · 2 boxes')
    // Over 99 boxes the range keeps every digit that differs.
    expect(boxRange('F1', ids('F1', 120))).toBe('F1 U000001–120')
  })
})

describe('printed', () => {
  it('the banner: when, how many, what to stick where — never a login', () => {
    const b = printedBanner(view({}, kept), kept, NOW)
    expect(b.title).toBe('Printed 10:58 · 140 labels')
    expect(b.text).toBe('Stick one box label on each box; Heavy on top and side of boxes 5 and 6. Box content went by API.')
    expect(JSON.stringify(b)).not.toContain('anna@')
    expect(printedBanner(view({}, kept), { ...kept, byName: 'Anna' }, NOW).title).toBe('Printed 10:58 by Anna · 140 labels')
    expect(printedAt('2026-12-14T09:58:00Z', NOW)).toBe('Printed 14 Dec 10:58')
  })
  it('the boxes to reprint count 1…n over the plan and name the heavy ones', () => {
    const boxes = labelBoxes(plan(), view())
    expect(boxes).toHaveLength(15)
    expect(boxes[4].words).toBe('Box 5 · MXP5 · FBA15K2XQ7RMU000005 · 16.9 kg · Heavy')
    expect(boxes[8]).toMatchObject({ n: 9, boxId: 'FBA15K2XQ8TNU000001', heavy: false })
  })
})

describe('previews and answers', () => {
  it('draws a known FNSKU and a heavy box; a new SKU alone draws no item label', () => {
    expect(itemPreview(view(), { 'GALE-JKT-BLK-L': 'GALE jacket' })!.blocks[0]).toMatchObject({ kind: 'barcode', value: 'X001' })
    expect(itemPreview(view({ items: [item('N', 9, null)] }), {})).toBeNull()
    expect(boxPreview(view(), plan())!.name).toBe('Box label FBA15K2XQ7RMU000005')
  })
  it('names the maker-barcode SKUs first', () => {
    expect(labelsNote(view())).toMatch(/^GALE-JKT-GRY-M carries its maker barcode/)
    expect(labelsNote({ items: [] })).toMatch(/^Box labels come from Amazon/)
  })
  it('reads the server\'s view, says its sentence when it refuses, and keys each print apart', () => {
    expect(readLabelsView(200, view()).planId).toBe('p1')
    expect(() => readLabelsView(404, { ok: false, code: 'NOT_FOUND', error: 'No FBA plan p9' })).toThrow('No FBA plan p9')
    expect(isBuildAnswer(view())).toBe(false)
    expect(isBuildAnswer({ ...view(), built: { pages: {}, totalPages: 4, duplicate: false } })).toBe(true)
    expect(new Set([labelsSlot('p1', null), labelsSlot('p1', 'b1'), labelsSlot('p1', null, ['BOX']), labelsSlot('p1', null, ['ITEM'])]).size).toBe(4)
    expect(labelsSlot('p1', null, ['ITEM', 'BOX'])).toBe(labelsSlot('p1', null, ['BOX', 'ITEM']))
  })
})
