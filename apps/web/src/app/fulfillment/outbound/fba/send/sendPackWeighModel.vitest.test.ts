import { describe, expect, it } from 'vitest'

import type { FbaPlannedBox } from '@nexus/shared/fba-packing'

import {
  allClosed, boxRows, boxTitle, closeCheck, closeForm, closeHeld, currentBox, differencesBanner, nextBoxNumber, packStrip, packingSince,
  readPacking, reviewMetrics, reviewRows, scanProgress, sendHeld, stationShown, wrongScan, type PackedBox, type PackingView,
} from './sendPackWeighModel'

const planned = (n: number, sku: string, qty: number, kg: number): FbaPlannedBox => ({
  boxNumber: n, packingGroupId: 'pg1', kind: 'case', lengthCm: 62, widthCm: 42, heightCm: 42, weightKg: kg,
  items: [{ productId: `p-${sku}`, msku: sku, quantity: qty }],
})

function box(n: number, over: Partial<PackedBox> = {}): PackedBox {
  const p = planned(n, 'XAVIA-HLM-WHT-M', 6, 9.9)
  return {
    id: `b${n}`, boxNumber: n, packingGroupId: 'pg1',
    contents: [{ productId: 'p-XAVIA-HLM-WHT-M', sku: 'XAVIA-HLM-WHT-M', msku: 'XAVIA-HLM-WHT-M', fnsku: 'X002K9QW71', units: 6 }], units: 6,
    lengthCm: 62, widthCm: 42, heightCm: 42, weightKg: 9.8, weightSource: 'SCALE', weightVerified: true, heavy: false, photos: 3,
    state: 'WEIGHED', stateWords: 'Weighed', packedBy: 'marco@shop.example', packedAt: '2026-12-15T09:10:00Z', version: 4, planned: p,
    createdAt: `2026-12-15T08:${String(50 + n).padStart(2, '0')}:00Z`, updatedAt: '2026-12-15T09:10:00Z', ...over,
  }
}

function view(over: Partial<PackingView> = {}): PackingView {
  return {
    planId: 'plan1', planStatus: 'BOXES', amazonPlanId: 'wf1', contentMode: 'API', contentWords: 'Box content by API',
    boxes: [box(1), box(2, { state: 'OPEN', stateWords: 'Packing now', packedAt: null, units: 5, weightKg: null, photos: 1, version: 2,
      contents: [{ productId: 'p-XAVIA-HLM-WHT-M', sku: 'XAVIA-HLM-WHT-M', msku: 'XAVIA-HLM-WHT-M', fnsku: null, units: 5 }] })],
    plannedBoxes: 4, unopenedBoxes: [],
    totals: { boxes: 2, closed: 1, units: 11, plannedUnits: 24, weightKg: 9.8, plannedWeightKg: 39.6 },
    differences: [], mustFix: [{ code: 'OPEN', boxNumber: 2, words: 'Box 2 is still open: close it first' }], exceptions: [],
    canSend: false, writesOn: false, words: 'Nothing goes to Amazon until all 4 are closed', ...over,
  }
}

describe('reading the boxes', () => {
  it('takes the server view, boxes in number order', () => {
    const v = view()
    const read = readPacking(200, { ...v, boxes: [...v.boxes].reverse() })
    expect(read.ok && read.view.boxes.map((b) => b.boxNumber)).toEqual([1, 2])
  })
  it('a refusal reads the server sentence', () => {
    expect(readPacking(404, { ok: false, error: 'No FBA plan x' })).toEqual({ ok: false, message: 'No FBA plan x' })
    expect(readPacking(500, null)).toEqual({ ok: false, message: 'The boxes could not be read (HTTP 500)' })
  })
})

describe('the box being packed', () => {
  it('is the chosen one, else the first open box', () => {
    expect(currentBox(view(), null)?.boxNumber).toBe(2)
    expect(currentBox(view(), 1)?.boxNumber).toBe(1)
    expect(currentBox(view(), 9)?.boxNumber).toBe(2)
    expect(currentBox(view({ boxes: [box(1)] }), null)).toBeNull()
  })
  it('names the box: Box 2 of 4 · SKU · case of 6', () => {
    expect(boxTitle(box(2), 4)).toBe('Box 2 of 4 · XAVIA-HLM-WHT-M · case of 6')
    expect(boxTitle(box(5, { planned: null }), 4)).toBe('Box 5 · XAVIA-HLM-WHT-M')
  })
  it('counts what is scanned against the plan box', () => {
    expect(scanProgress(box(2, { units: 5 }))).toMatchObject({ done: 5, of: 6, short: 1, words: '5 of 6 XAVIA-HLM-WHT-M scanned' })
    expect(scanProgress(box(2, { planned: null, units: 3 })).words).toBe('3 units scanned')
  })
  it('opens the first number with no real box (a draft counts its cartons)', () => {
    expect(nextBoxNumber(view())).toBe(3)
    expect(nextBoxNumber(view({ plannedBoxes: 0, boxes: [box(1)] }), 0)).toBe(2)
    expect(nextBoxNumber(view({ plannedBoxes: 0, boxes: [box(2)] }), 3)).toBe(1)
  })
})

describe('closing a box', () => {
  it('starts from the box, sends only what changed, a typed weight as TYPED', () => {
    const b = box(2, { state: 'OPEN', packedAt: null, weightKg: null, lengthCm: null, widthCm: null, heightCm: null })
    const f = closeForm(b)
    expect(f).toEqual({ lengthCm: '62', widthCm: '42', heightCm: '42', weightKg: '' })
    const c = closeCheck(b, { ...f, weightKg: '8,21' }, { close: true })
    expect(c.body).toEqual({ version: 4, lengthCm: 62, widthCm: 42, heightCm: 42, weight: { kg: 8.21, source: 'TYPED' }, close: true })
  })
  it('never sends a scale weight back as typed', () => {
    const b = box(2, { state: 'OPEN', packedAt: null })
    expect(closeCheck(b, closeForm(b), { close: true }).body).toEqual({ version: 4, close: true })
  })
  it('says what is wrong, and the limits first', () => {
    const b = box(2, { state: 'OPEN', packedAt: null })
    expect(closeCheck(b, { ...closeForm(b), lengthCm: '' }).errors.lengthCm).toBe('Type the size')
    const over = closeCheck(b, { ...closeForm(b), lengthCm: '64' })
    expect(over.limit).toMatch(/over 63.5 cm a side/)
    expect(closeHeld(b, over, scanProgress(b))).toBe(over.limit)
  })
  it('a short box waits with its way out', () => {
    const b = box(2, { state: 'OPEN', packedAt: null, units: 5 })
    expect(closeHeld(b, closeCheck(b, closeForm(b), { close: true }), scanProgress(b))).toBe('5 of 6 XAVIA-HLM-WHT-M scanned: scan 1 more, or Close with 5 (1 short)')
    const empty = box(2, { state: 'OPEN', packedAt: null, units: 0, contents: [] })
    expect(closeHeld(empty, closeCheck(empty, closeForm(empty)), scanProgress(empty))).toMatch(/empty/)
    expect(closeHeld(null, null, null)).toMatch(/No box is open/)
  })
})

describe('the strip and the list', () => {
  it('strip: boxes packed and units scanned', () => {
    expect(packStrip(view())).toMatchObject({ packed: 1, of: 4, words: '1 of 4 boxes packed', units: '11 of 24 units scanned' })
  })
  it('one row per box of the send, the open one marked, the rest To pack', () => {
    const rows = boxRows(view(), { current: 2 })
    expect(rows.map((r) => r.state.words)).toEqual(['Weighed', 'Packing now', 'To pack', 'To pack'])
    expect(rows[1]).toMatchObject({ current: true, weighed: '—', planKg: '9.9', contents: 'XAVIA-HLM-WHT-M × 5', size: '62 × 42 × 42' })
  })
  it('a box nobody opened shows the plan: contents, kg, size; a number the plan does not have shows —', () => {
    const todo = { boxNumber: 3, packingGroupId: 'pg1', units: 7, planKg: 8.3, weighedKg: null, weightVerified: false, lengthCm: 55, widthCm: 40, heightCm: 40, state: null,
      contents: [{ productId: 'a', sku: 'GALE-JKT-BLK-L', msku: null, units: 4 }, { productId: 'b', sku: null, msku: 'XAVIA-HLM-WHT-L', units: 3 }] }
    const rows = boxRows(view({ unopenedBoxes: [todo] }), { current: 2 })
    expect(rows[2]).toMatchObject({ contents: 'Mixed · GALE-JKT-BLK-L × 4 + XAVIA-HLM-WHT-L × 3', planKg: '8.3', weighed: '—', size: '55 × 40 × 40', state: { words: 'To pack' } })
    expect(rows[3]).toMatchObject({ contents: '—', planKg: '—', size: '—' })
    const { unopenedBoxes: _gone, ...older } = view()
    const read = readPacking(200, older)
    expect(read.ok && read.view.unopenedBoxes).toEqual([])
  })
  it('a weight off the plan shows its difference', () => {
    const v = view({ boxes: [box(1, { weightKg: 11.4 })], differences: [{ boxNumber: 1, kind: 'WEIGHT', words: 'Box 1 weighed 11.4 kg (plan 9.9 kg, +1.5 kg)', boxId: 'b1', accepted: null, open: true }] })
    expect(boxRows(v, { current: null })[0].state).toEqual({ words: '+1.5 kg', tone: 'warning' })
    expect(differencesBanner(v)).toEqual({ title: '1 difference from the plan', text: 'Box 1 weighed 11.4 kg (plan 9.9 kg, +1.5 kg). Amazon gets the weighed boxes, not the plan.' })
  })
})

describe('every box closed', () => {
  const closed = view({
    plannedBoxes: 2, boxes: [box(1), box(2, { units: 5, weightKg: 9.1 })],
    totals: { boxes: 2, closed: 2, units: 11, plannedUnits: 12, weightKg: 18.9, plannedWeightKg: 19.8 },
    differences: [{ boxNumber: 2, kind: 'UNITS', words: 'Box 2: 5 of 6 XAVIA-HLM-WHT-M', boxId: 'b2', accepted: null, open: true }],
    mustFix: [{ code: 'OVERSIZE', boxNumber: 1, words: 'Box 1: size 64 × 42 × 42 cm is over 63.5 cm a side: repack it into a smaller box' }],
  })
  it('is the review', () => {
    expect(allClosed(closed)).toBe(true)
    expect(allClosed(view())).toBe(false)
    expect(allClosed(closed, 3)).toBe(false)
  })
  it('metrics: boxes, units short, weighed vs plan, photos, must fix', () => {
    expect(reviewMetrics(closed).map((m) => [m.label, m.value, m.hint])).toEqual([
      ['Boxes packed', '2 of 2', ''],
      ['Units', '11 of 12', '1 short · box 2'],
      ['Weighed total', '18.9 kg', 'plan 19.8 · −0.9'],
      ['Photos', '6', '3 a box'],
      ['Must fix', '1', 'Box 1: size 64 × 42 × 42 cm is over 63.5 cm a side: repack it into a smaller box'],
    ])
  })
  it('rows: a difference waits for a person, a must-fix blocks, box order', () => {
    expect(reviewRows(closed)).toEqual([
      { id: 'm0', box: 'Box 1', real: 'size 64 × 42 × 42 cm is over 63.5 cm a side: repack it into a smaller box', what: 'Fix it before Send', state: { words: 'Must fix', tone: 'danger' }, who: '', accept: null },
      { id: 'd0', box: 'Box 2', real: '5 of 6 XAVIA-HLM-WHT-M', what: 'Amazon gets the units in the box, not the plan', state: { words: 'To accept', tone: 'warning' }, who: '', accept: closed.differences[0] },
    ])
  })
  it('an accepted difference names who and when, never an unknown login; one Amazon has waits for nobody', () => {
    const state = (over: object) => reviewRows({ ...closed, mustFix: [], differences: [{ ...closed.differences[0], ...over }] })[0]
    const at = '2026-12-15T09:42:00.000Z'
    expect(state({ open: false, accepted: { at, byName: 'Marco Bianchi' } })).toMatchObject({ state: { words: 'Accepted', tone: 'success' }, who: 'Marco Bianchi · 15 Dec 10:42', accept: null })
    expect(state({ open: false, accepted: { at, byName: null } })).toMatchObject({ who: '15 Dec 10:42' })
    expect(state({ open: false })).toMatchObject({ state: { words: 'Sent', tone: 'neutral' }, who: '', accept: null })
  })
  it('Send waits with the server’s first must-fix', () => {
    expect(sendHeld(closed)).toMatch(/^Box 1: size/)
    expect(sendHeld({ ...closed, canSend: true })).toBeNull()
    expect(sendHeld(null)).toBe('Reading the boxes…')
  })
})

describe('answers and the frame', () => {
  it('a wrong scan: the title, the sentence and the box to go to', () => {
    expect(wrongScan({ ok: false, code: 'WRONG_BOX', error: 'Not in box 9: GALE-JKT-GRY-M belongs in boxes 1–4', sku: 'GALE-JKT-GRY-M' })).toEqual({
      title: 'Not in box 9', text: 'GALE-JKT-GRY-M belongs in boxes 1–4. Put it aside: nothing was added.', goTo: 1,
    })
    expect(wrongScan({ code: 'WRONG_BOX', error: 'Not in this plan: ABC' })?.goTo).toBeNull()
    expect(wrongScan({ code: 'REFUSED', error: 'x' })).toBeNull()
  })
  it('the rail note: since the first box, never a login', () => {
    expect(packingSince(view(), DAY)).toBe('since 09:51')
    expect(packingSince(view({ boxes: [box(1, { packedByName: 'Marco' })] }), DAY)).toBe('since 09:51 · Marco')
    expect(packingSince(view({ boxes: [box(1, { packedByName: null })] }), DAY)).toBe('since 09:51')
    expect(packingSince(view({ boxes: [] }), DAY)).toBeNull()
    expect(packingSince(view(), DAY + 86_400_000)).toMatch(/^since \d+ \w{3} 09:51$/)
  })
  const DAY = Date.parse(view().boxes[0].createdAt) + 60_000
  const sent = (result: 'SUCCESS' | 'FAILED') => [{ step: 'BOXES' as const, result }]
  it('the station is Now for a draft on step 3, or a plan at BOXES with boxes not sent', () => {
    expect(stationShown('DRAFT', null, true)).toBe(true)
    expect(stationShown('DRAFT', view(), false)).toBe(false)
    expect(stationShown('BOXES', view(), false)).toBe(true)
    expect(stationShown('BOXES', view({ boxes: [box(1, { state: 'SENT' })] }), false)).toBe(false)
    expect(stationShown('PLACING', view(), false)).toBe(false)
    // FW-30: the person opened it before the pick.
    for (const status of ['PLACING', 'QUOTING', 'WAITING_FOR_CHOICE']) expect(stationShown(status, null, false, true)).toBe(true)
    expect(stationShown('READY_TO_SHIP', view(), false, true)).toBe(false)
  })
  it('boxes not read yet: Pack & weigh, until the runner sent them (a BOXES step)', () => {
    expect(stationShown('BOXES', null, false)).toBe(true)
    expect(stationShown('BOXES', null, false, false, sent('SUCCESS'))).toBe(false)
    expect(stationShown('BOXES', null, false, false, sent('FAILED'))).toBe(true)
    expect(stationShown('PLACING', null, false)).toBe(false)
  })
})
