import { describe, expect, it } from 'vitest'

import { buildCartons, type CartonSkuInput } from '@nexus/shared/fba-cartons'
import { MIXED_BOX_DEFAULT, type FbaSendLine, type FbaSendSku } from '@nexus/shared/fba-send'

import {
  blockingWords, boxKgWords, boxMetrics, boxNosWords, cartonRows, cartonsNote, copySource, fillWords, footerWords, limitWords, mixedBoxes, mixedTitle,
  palletMetrics, palletTitle, palletViews, planRequest, readCartonPlan, readCasePacks, sideWords, templateCheck, templateForm, templateNote, templateWarning,
  templateWords, unitFacts, type CasePack, type CaseTemplate,
} from './sendCartonsModel'

/** FBA v3 FW-29 — the Cartons step with the numbers of board F51 (IT restock 12-15: 217 units, 5 SKUs, 15 boxes). */

const NOW = Date.parse('2026-12-15T09:42:00Z')
const BOX = { lengthCm: 55, widthCm: 40, heightCm: 40, emptyKg: 0.9, maxKg: 23 }

const tpl = (units: number, l: number, w: number, h: number, kg: number, over: Partial<CaseTemplate> = {}): CaseTemplate => ({
  caseSizeId: `c${units}`, unitsPerCase: units, lengthCm: l, widthCm: w, heightCm: h, weightKg: kg, source: 'TEMPLATE',
  savedAt: '2026-11-03T10:00:00Z', copiedFrom: null, weightVerifiedAt: null, complete: true, ...over,
})
const SKUS: Array<{ id: string; units: number; t: CaseTemplate; kg: number; unit: [number, number, number] }> = [
  { id: 'GALE-JKT-GRY-M', units: 96, t: tpl(24, 60, 40, 35, 14.8), kg: 0.6, unit: [30, 20, 10] },
  { id: 'GALE-JKT-BLK-L', units: 52, t: tpl(24, 60, 40, 35, 15.4), kg: 0.6, unit: [30, 20, 10] },
  { id: 'AIREON-VEST-YEL-L', units: 24, t: tpl(24, 50, 40, 30, 9.6), kg: 0.4, unit: [25, 20, 5] },
  { id: 'XAVIA-HLM-WHT-M', units: 36, t: tpl(6, 62, 42, 42, 9.9), kg: 1.65, unit: [30, 25, 22] },
  { id: 'XAVIA-HLM-WHT-L', units: 9, t: tpl(6, 62, 42, 42, 9.9, { copiedFrom: 'XAVIA-HLM-WHT-M' }), kg: 1.65, unit: [30, 25, 22] },
]
const sendSku = (x: (typeof SKUS)[number]): FbaSendSku => ({
  productId: x.id, sku: x.id, msku: x.id, name: x.id.replace(/-/g, ' '), caseSizes: [], unitWeightKg: x.kg,
  unit: { lengthCm: x.unit[0], widthCm: x.unit[1], heightCm: x.unit[2] }, onHand: 500, free: 500, freeSealed: [], freeLoose: 500,
  prepOwner: 'SELLER', labelOwner: 'SELLER', openPlanUnits: 0,
})
const skus = SKUS.map(sendSku)
const lines: Record<string, FbaSendLine> = Object.fromEntries(SKUS.map((x) => [x.id, { productId: x.id, cases: [], looseUnits: x.units }]))
const packs = new Map<string, CasePack>(SKUS.map((x) => [x.id, { productId: x.id, sku: x.id, template: x.t, caseSizes: [x.t.unitsPerCase] }]))
const input: CartonSkuInput[] = SKUS.map((x) => ({
  productId: x.id, sku: x.id, units: x.units, unitWeightKg: x.kg, unit: { lengthCm: x.unit[0], widthCm: x.unit[1], heightCm: x.unit[2] },
  template: { unitsPerCase: x.t.unitsPerCase, lengthCm: x.t.lengthCm!, widthCm: x.t.widthCm!, heightCm: x.t.heightCm!, weightKg: x.t.weightKg!, weightVerified: false },
}))
const PLAN = buildCartons(input, { mixedBox: BOX })

describe('the reads', () => {
  it('the plan body: the draft SKUs with units, in order, and the box; nothing to box = null', () => {
    expect(planRequest(skus, lines, BOX)).toEqual({ lines: SKUS.map((x) => ({ productId: x.id, units: x.units })), mixedBox: BOX })
    expect(planRequest(skus, {}, MIXED_BOX_DEFAULT)).toBeNull()
  })

  it('answers read as the API sends them; anything else is the server’s sentence', () => {
    expect(readCartonPlan(200, PLAN)).toEqual({ ok: true, plan: PLAN })
    expect(readCartonPlan(400, { ok: false, error: 'The mixed box must be at most 63.5 cm a side and 23 kg' })).toEqual({ ok: false, message: 'The mixed box must be at most 63.5 cm a side and 23 kg' })
    expect(readCartonPlan(200, {})).toEqual({ ok: false, message: 'The server answered 200' })
    const read = readCasePacks(200, { casePacks: [...packs.values()] })
    expect(read.ok && read.packs.get('GALE-JKT-GRY-M')?.template?.unitsPerCase).toBe(24)
    expect(readCasePacks(403, { error: 'No permission' })).toEqual({ ok: false, message: 'No permission' })
  })
})

describe('the SKU table (F51)', () => {
  it('template, whole cases, loose → mixed box, Heavy, box limits', () => {
    const rows = cartonRows({ skus, lines, packs, plan: PLAN, images: new Map(), now: NOW })
    expect(rows.map((r) => [r.sku, r.units, r.wholeCases, r.loose])).toEqual([
      ['GALE-JKT-GRY-M', 96, 4, '0'],
      ['GALE-JKT-BLK-L', 52, 2, '4 → mixed box'],
      ['AIREON-VEST-YEL-L', 24, 1, '0'],
      ['XAVIA-HLM-WHT-M', 36, 6, '0'],
      ['XAVIA-HLM-WHT-L', 9, 1, '3 → mixed box'],
    ])
    expect(rows[0]).toMatchObject({ template: '24 a case · 60 × 40 × 35 cm · 14.8 kg', note: { words: 'saved 3 Nov', warn: false }, heavy: false, limits: { words: '63.5 cm ✓ · 23 kg ✓', over: false } })
    expect(rows[1]!.heavy).toBe(true)
    expect(rows[4]!.note).toEqual({ words: 'Copied from XAVIA-HLM-WHT-M · check it', warn: true })
  })

  it('template words when it is missing, incomplete or only a case size', () => {
    expect(templateWords(null)).toBeNull()
    expect(templateNote(null, NOW)).toEqual({ words: 'No case template: every unit goes loose', warn: true })
    expect(templateNote(tpl(6, 1, 1, 1, 1, { complete: false }), NOW).warn).toBe(true)
    expect(templateNote(tpl(6, 1, 1, 1, 1, { source: 'CASE_SIZE' }), NOW)).toEqual({ words: 'From the case size · not saved as the template', warn: false })
    expect(limitWords(tpl(6, 70, 40, 40, 25))).toEqual({ words: '63.5 cm ✗ · 23 kg ✗', over: true })
  })
})

describe('the strip', () => {
  it('Boxes (parcel): 15 · 14 whole cases + 1 mixed · Heavy boxes 5 and 6', () => {
    const m = Object.fromEntries(boxMetrics(PLAN).map((x) => [x.id, x]))
    expect(m.boxes).toMatchObject({ value: '15', hint: '14 whole cases + 1 mixed' })
    expect(m.weight!.hint).toBe('from the templates')
    expect(m.heavy).toMatchObject({ label: 'Heavy (> 15 kg)', value: '2', hint: 'boxes 5 and 6 · label on top and sides', tone: 'warning' })
    expect(m.over).toMatchObject({ value: '0', hint: '63.5 cm · 23 kg', tone: 'success' })
    expect(boxMetrics(null).every((x) => x.value === '—')).toBe(true)
  })

  it('Pallets: the count, the boxes on them, weight with the pallets, the height limit', () => {
    const m = Object.fromEntries(palletMetrics(PLAN).map((x) => [x.id, x]))
    expect(Number(m.pallets!.value)).toBe(PLAN.pallets.count)
    expect(m.onPallets!.value).toBe('15')
    expect(m.height!.hint).toBe('limit 1.80 m')
    expect(palletTitle(palletViews(PLAN)[0]!)).toBe('Pallet 1 · 1200 × 800 EPAL')
  })

  it('box numbers in words', () => {
    expect(boxNosWords([6, 5])).toBe('boxes 5 and 6')
    expect(boxNosWords([3])).toBe('box 3')
    expect(boxNosWords([1, 4, 9])).toBe('boxes 1, 4 and 9')
    expect(boxNosWords([5, 6, 7, 8, 9])).toBe('boxes 5–9')
  })
})

describe('the mixed box builder', () => {
  it('box 15: its lines with kg and litres, and the three bars', () => {
    const [m] = mixedBoxes(PLAN, skus, packs, BOX)
    expect(mixedTitle(PLAN)).toBe('Mixed box builder · 7 loose units')
    expect(m!.no).toBe(15)
    expect(m!.lines.map((l) => [l.sku, l.units])).toEqual(expect.arrayContaining([['GALE-JKT-BLK-L', 4], ['XAVIA-HLM-WHT-L', 3]]))
    const helmet = m!.lines.find((l) => l.sku === 'XAVIA-HLM-WHT-L')!
    expect(helmet.kg).toBeCloseTo(4.95)
    expect(helmet.litres).toBeCloseTo(49.5)
    expect(fillWords(m!)).toBe(`${Math.round(m!.litres)} of 88 L filled (${m!.fillPercent} %)`)
    expect(boxKgWords(m!)).toBe(`${(Math.round(m!.kg * 10) / 10).toFixed(1)} of 23 kg (box 0.9 kg incl.)`)
    expect(sideWords(m!)).toBe('55 of 63.5 cm')
  })

  it('a unit without its own data takes its template’s share of a case', () => {
    expect(unitFacts({ unitWeightKg: null, unit: null }, tpl(6, 60, 40, 40, 12))).toEqual({ kg: 2, litres: 16 })
    expect(unitFacts(undefined, null)).toEqual({ kg: null, litres: null })
  })
})

describe('the step: rail, footer, Next', () => {
  it('"15 boxes · 177 kg" on the rail; the footer per view', () => {
    expect(cartonsNote(PLAN)).toBe(`15 boxes · ${Math.round(PLAN.totals.kg)} kg`)
    expect(footerWords(PLAN, 'boxes')).toMatch(/^15 boxes · \d+\.\d kg · whole cases first$/)
    expect(footerWords(PLAN, 'pallets')).toMatch(/^\d+ pallets? · \d+ kg$/)
    expect(cartonsNote(null)).toBeNull()
  })

  it('a box over 23 kg or 63.5 cm holds Next with its reason', () => {
    expect(blockingWords(PLAN)).toBeNull()
    const over = buildCartons([{ ...input[0]!, template: { ...input[0]!.template!, weightKg: 25 } }], { mixedBox: BOX })
    expect(blockingWords(over)).toBe('GALE-JKT-GRY-M: boxes 1–4 over 23 kg')
    const wide = buildCartons([{ ...input[0]!, template: { ...input[0]!.template!, lengthCm: 70 } }], { mixedBox: BOX })
    expect(blockingWords(wide)).toBe('GALE-JKT-GRY-M: boxes 1–4 over 63.5 cm a side')
  })
})

describe('the case template dialog', () => {
  it('a new SKU starts as a marked copy of its sibling', () => {
    const noL = new Map(packs)
    noL.set('XAVIA-HLM-WHT-L', { productId: 'XAVIA-HLM-WHT-L', sku: 'XAVIA-HLM-WHT-L', template: null, caseSizes: [] })
    const copy = copySource(skus[4]!, skus, noL)
    expect(copy?.sku).toBe('XAVIA-HLM-WHT-M')
    expect(templateForm(null, copy)).toEqual({
      unitsPerCase: '6', weightKg: '9.9', lengthCm: '62', widthCm: '42', heightCm: '42', copiedFromProductId: 'XAVIA-HLM-WHT-M', copiedFromSku: 'XAVIA-HLM-WHT-M',
    })
    expect(templateForm(SKUS[0]!.t, copy).copiedFromProductId).toBeNull()
    expect(copySource({ productId: 'X', sku: 'NOSTEM' }, skus, noL)).toBeNull()
  })

  it('checks every field; over a limit still saves, with the reason', () => {
    const f = templateForm(SKUS[3]!.t, null)
    expect(templateCheck(f).body).toEqual({ unitsPerCase: 6, weightKg: 9.9, lengthCm: 62, widthCm: 42, heightCm: 42, copiedFromProductId: null })
    expect(templateCheck({ ...f, unitsPerCase: '2.5', lengthCm: '' }).errors).toEqual({ unitsPerCase: 'Whole units, 1 or more', lengthCm: 'A number above 0' })
    expect(templateWarning(f)).toBeNull()
    expect(templateWarning({ ...f, weightKg: '16' })).toBe('Over 15 kg: each case gets the Heavy label on top and sides.')
    expect(templateWarning({ ...f, lengthCm: '64', weightKg: '24' })).toBe('Over Amazon’s 63.5 cm and 23 kg: these cases block the send until the case changes.')
  })
})
