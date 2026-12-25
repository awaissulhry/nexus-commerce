import { describe, expect, it } from 'vitest'
import { code128Bars } from '../../labels/code128'
import { LABEL_DPIS } from '../../labels/zpl'
import { barsInPdf, barsOnPrinter, careSpots, graphicWidth } from './geometry'
import { activationProblems, renderLabel, type LabelTemplateFacts, type LabelValues, type RenderedLabel } from './render'
import { CARE_CATEGORIES, CARE_SYMBOLS, DEFAULT_LAYOUT, LAYOUT_PRESET_KEYS, LAYOUT_PRESETS, styleWarnings, type LabelStyle, type LayoutPreset } from './rules'
import { blockPositions, garmentLabelZpl, onPrinter, qrModules } from './zpl'

/**
 * What stands on a sewn-in label stands on it whole, at every width a label may have, with every number of care symbols, on every printer and in the
 * PDF: what has no room takes a second row, or the label does not fit and is not printed, with words. All data is made up.
 */
const STYLE: LabelStyle = { id: '00000000-0000-4000-8000-000000000001', code: 'TEST-JKT-01', name: 'Test jacket', productType: 'JACKET', ppeCategory: 'CATEGORY_II', ppeStandard: 'EN 17092-3:2020', ppeClass: 'AA', brandPartyId: null, companyId: null }
/** One symbol of each kind of care: a label carries at most these. */
const SIGNS = CARE_CATEGORIES.map((category) => Object.keys(CARE_SYMBOLS).find((symbol) => CARE_SYMBOLS[symbol]!.category === category)!)
const template = (widthMm: number, preset: LayoutPreset, signs: number, more: Partial<LabelTemplateFacts> = {}): LabelTemplateFacts => ({
  id: '00000000-0000-4000-8000-000000000002', code: 'TEST-LBL', revision: 1, status: 'ACTIVE', name: 'Test label', styleId: null, companyId: null, makerPartyId: null, storedProblems: [],
  languages: ['it'], makerName: 'Test maker', makerAddress: 'Test street 1, 00000 Test town', importerName: null, importerAddress: null,
  composition: [{ part: 'Esterno', fibres: [{ fibre: 'poliammide', percent: '100' }] }], animalOriginPhrase: false, care: SIGNS.slice(0, signs).map((symbol) => ({ symbol })),
  layout: { ...DEFAULT_LAYOUT, preset }, widthMm: String(widthMm), heightMm: '300', kind: 'PPE_GARMENT', gpsrContact: null, qrTarget: 'NONE', originClaimKey: null, ...more,
} as unknown as LabelTemplateFacts)
const values = (number: string): LabelValues => ({
  style: STYLE, colourway: { id: STYLE.id, code: 'BLK', name: 'Black' }, size: { code: '52', label: '52 (L)', scaleId: STYLE.id, scaleCode: 'EU', bodyMeasures: { chest: { min: '100', max: '104', unit: 'cm' } } },
  certificate: null, identification: { kind: 'SERIAL', value: number, recordType: 'GarmentSerial', recordId: null, reference: null }, manufactured: { date: '2026-10-29', recordType: 'WorkOrder', recordId: null, reference: null },
  date: '2026-10-29', sample: false, marketLanguages: [],
} as unknown as LabelValues)
const NUMBERS = ['BA-00012', 'BT-2026-00012', 'SN-7K-00001A-4', 'SN-7K-00000001-4']
const WIDTHS = Array.from({ length: 41 }, (_, at) => 20 + at)

/** The right and lower edge of everything the printer draws, in dots, and the bars with their white room. Text is measured by its lines elsewhere. */
function drawn(zpl: string, dpi: number) {
  const width = Number(/\^PW(\d+)/.exec(zpl)![1])
  const height = Number(/\^LL(\d+)/.exec(zpl)![1])
  const boxes = [...zpl.matchAll(/\^FO(\d+),(\d+)\^GB(\d+),(\d+),/g)].map((at) => ({ right: Number(at[1]) + Number(at[3]), bottom: Number(at[2]) + Number(at[4]) }))
  const bars = [...zpl.matchAll(/\^FO(\d+),(\d+)\^BY(\d+),3,(\d+)\^BCN.*\^FD(.*)\^FS/g)].map((at) => ({ left: Number(at[1]), dot: Number(at[3]), right: Number(at[1]) + Number(at[3]) * code128Bars(at[5]!).modules, mm: (Number(at[3]) * 25.4) / dpi }))
  return { width, height, boxes, bars }
}
const care = (label: RenderedLabel) => label.blocks.find((block) => block.field === 'care')

describe('a garment label holds what stands on it', () => {
  it('every width from 20 to 60 mm, every number of care symbols, both layouts, every printer: nothing over the side, no bars that a scanner does not read', () => {
    let [printed, refused] = [0, 0]
    for (const preset of LAYOUT_PRESET_KEYS) for (const widthMm of WIDTHS) for (const signs of [0, 1, 2, 3, 4, 5, 6, 7]) for (const number of NUMBERS) {
      const label = renderLabel(template(widthMm, preset, signs), values(number))
      const at = `${preset} ${widthMm} mm, ${signs} symbols, ${number}`
      const { margin } = LAYOUT_PRESETS[preset]
      // Nothing but the room can stop these labels.
      expect(label.problems.map((problem) => problem.path).filter((path) => path !== 'widthMm'), at).toEqual([])
      if (!label.fit!.fits) {
        // Refused, in words that say what to do.
        expect(label.printable, at).toBe(false)
        expect(label.problems.every((problem) => problem.path !== 'widthMm' || /Make the label wider|at least wide enough/.test(problem.message)), at).toBe(true)
        refused += 1
        continue
      }
      // The PDF: the same places, the bars between the narrowest and the widest, with their white room.
      const pdf = barsInPdf(number, widthMm * 100, margin)!
      expect(pdf.bar, at).toBeGreaterThanOrEqual(12.5)
      expect(pdf.x, at).toBeGreaterThanOrEqual(10 * pdf.bar - 0.01)
      expect(pdf.x + pdf.bar * (code128Bars(number).modules + 10), at).toBeLessThanOrEqual(widthMm * 100 + 0.01)
      for (const block of label.blocks) expect(graphicWidth(block, LAYOUT_PRESETS[preset], widthMm * 100 - 2 * margin), `${at} ${block.field}`).toBeLessThanOrEqual(widthMm * 100 - 2 * margin)
      for (const dpi of LABEL_DPIS) {
        const there = onPrinter(label, dpi)
        if (!there.printable) {
          expect(barsOnPrinter(number, widthMm * 100, margin, dpi), at).toBeNull()
          expect(there.problems.at(-1), at).toMatchObject({ path: 'widthMm', message: expect.stringContaining(`${dpi} dpi printer`) })
          refused += 1
          continue
        }
        const { width, height, boxes, bars } = drawn(garmentLabelZpl(there, dpi), dpi)
        for (const box of boxes) expect([box.right <= width, box.bottom <= height], `${at} ${dpi} dpi`).toEqual([true, true])
        expect(bars, at).toHaveLength(1)
        expect([bars[0]!.right + 10 * bars[0]!.dot <= width, bars[0]!.left >= 10 * bars[0]!.dot, bars[0]!.mm > 0.124], `${at} ${dpi} dpi`).toEqual([true, true, true])
        printed += 1
      }
    }
    expect([printed > 6000, refused > 900]).toEqual([true, true])
  })

  it('care symbols that have no room in one row take a second one, and its height is counted', () => {
    for (const [preset, widthMm, signs, rows] of [['STANDARD', 50, 5, 1], ['STANDARD', 34, 5, 1], ['STANDARD', 33, 5, 2], ['STANDARD', 24, 5, 2], ['STANDARD', 24, 7, 3], ['COMPACT', 28, 5, 1], ['COMPACT', 26, 5, 2], ['COMPACT', 24, 7, 2]] as const) {
      const { care: side, margin, line } = LAYOUT_PRESETS[preset]
      const label = renderLabel(template(widthMm, preset, signs), values('BA-00012'))
      const block = care(label)!
      expect(block.height - block.lines.length * line, `${preset} ${widthMm} ${signs}`).toBe(rows * side + (rows - 1) * 80)
      const spots = careSpots(signs, widthMm * 100 - 2 * margin, LAYOUT_PRESETS[preset])
      expect([new Set(spots.map((spot) => spot.y)).size, new Set(spots.map((spot) => `${spot.x}/${spot.y}`)).size]).toEqual([rows, signs])
      // What follows stands below all the rows.
      const at = label.blocks.indexOf(block)
      const next = blockPositions(label)[at + 1]
      if (next) expect(next.y - blockPositions(label)[at]!.y).toBeGreaterThanOrEqual(rows * side + (rows - 1) * 80)
    }
  })

  it('a label too narrow for what cannot be smaller is not activated, and one that is active already is not printed', () => {
    const third = { layout: { ...DEFAULT_LAYOUT, preset: 'STANDARD' as const, notifiedBodyNumber: '0000' } }
    const words = (widthMm: number) => activationProblems(template(widthMm, 'STANDARD', 5, third), { ...STYLE, ppeCategory: 'CATEGORY_III' }, '2026-10-29').filter((problem) => problem.path === 'widthMm').map((problem) => problem.message)
    expect(words(21).join(' ')).toMatch(/The CE mark with its number.*Make the label wider, or choose the compact layout\./)
    expect(words(40)).toEqual([])
    const narrow = renderLabel(template(26, 'STANDARD', 5), values('SN-7K-00001A-4'))
    expect(narrow).toMatchObject({ printable: false, fit: { fits: false } })
  })

  it('a label is not active for garments that get a number for which it has no room: their own serial numbers, or the company’s long batch numbers', () => {
    const problems = (widthMm: number, style: Partial<LabelStyle>) => activationProblems(template(widthMm, 'STANDARD', 5), { ...STYLE, ...style }, '2026-10-29').map((problem) => problem.path)
    for (const [widthMm, style, stops] of [[28, {}, false], [28, { tracking: 'BATCH' }, false], [28, { tracking: 'SERIAL' }, true], [29, { tracking: 'SERIAL' }, false], [26, { numberLike: 'BT-2026-00012' }, true], [28, { numberLike: 'BT-2026-00012' }, false]] as const) {
      expect(problems(widthMm, style), `${widthMm} ${JSON.stringify(style)}`).toEqual(stops ? ['widthMm'] : [])
      // What activation lets through prints with such a number.
      const number = style && 'tracking' in style && style.tracking === 'SERIAL' ? 'SN-7K-00001A-4' : 'numberLike' in style ? style.numberLike : 'BT-000012'
      expect(renderLabel(template(widthMm, 'STANDARD', 5), values(number)).printable, `${widthMm} ${number}`).toBe(!stops)
    }
    // A label for many products knows no style: the company's number is handed over.
    expect([activationProblems(template(26, 'STANDARD', 5), null, '2026-10-29'), activationProblems(template(26, 'STANDARD', 5), null, '2026-10-29', 'BT-2026-00012').map((problem) => problem.path)]).toEqual([[], ['widthMm']])
  })

  it('a label for many products says that it is too narrow for a product with serial numbers', () => {
    const said = (widthMm: number, style: Partial<LabelStyle>, more: Partial<LabelTemplateFacts> = {}) => styleWarnings(template(widthMm, 'STANDARD', 5, more), { ...STYLE, ...style }).map((warning) => warning.path)
    expect([said(28, { tracking: 'SERIAL' }), said(29, { tracking: 'SERIAL' }), said(28, { tracking: 'BATCH' }), said(28, { tracking: 'SERIAL', ppeCategory: 'NOT_PPE' }), said(28, { tracking: 'SERIAL' }, { kind: 'FIBRE_CARE' }), said(28, { tracking: 'SERIAL' }, { styleId: STYLE.id })]).toEqual([['widthMm'], [], [], ['widthMm'], ['widthMm'], []])
    // A label that is no protective one carries the number too.
    expect(renderLabel(template(28, 'STANDARD', 5), { ...values('SN-7K-00001A-4'), style: { ...STYLE, ppeCategory: 'NOT_PPE', ppeStandard: null, ppeClass: null } }).printable).toBe(false)
  })

  it('a QR whose squares are too small for a phone is not printed on that printer', () => {
    const long = `https://doc.example.com/doc/${'A'.repeat(90)}`
    const label = renderLabel(template(50, 'COMPACT', 5, { qrTarget: 'BATCH_DOC' } as Partial<LabelTemplateFacts>), { ...values('BA-00012'), qr: { kind: 'BATCH', address: long, printed: 'A', recordType: 'WorkOrder', recordId: 'x', reference: 'WO-1' } } as LabelValues)
    expect(qrModules(long)).toBeGreaterThan(40)
    expect(label.printable).toBe(true)
    expect([onPrinter(label, 203).printable, onPrinter(label, 600).printable, onPrinter(label, null).printable]).toEqual([false, true, true])
    expect(onPrinter(label, 203).problems.at(-1)!.message).toMatch(/QR code is too long for a 203 dpi printer/)
  })
})
