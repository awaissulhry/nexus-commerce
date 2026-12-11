/**
 * FNSKU label barcodes (plan §3 proof, api part): the PDF bars on the printer's dot grid at 203 and 300 dpi; the ZPL
 * bars and quiet zones inside ^PW for every preset × dpi × layout (or a refusal that says why); and the PDF, the ZPL and
 * the screen (the shared encoder the DS Code128 draws) carry the same module sequence.
 */
import PDFDocument from 'pdfkit'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CODE128_QUIET_MODULES, code128Bars, code128ModuleString, encodeCode128, layoutFor } from '@nexus/shared/barcode'

import { barcodeProblem, renderFnskuLabelPdf } from './fnsku-label-pdf.service.js'
import { PRESETS, item, template, zplBars } from './fnsku-label.test-fixtures.js'
import { ZplFitError, renderFnskuLabelsZpl } from './fnsku-label-zpl.service.js'

const BARS = code128Bars(encodeCode128('X001ABCDEF')!).length
const FNSKUS = ['X001ABCDEF', 'X00ABC1234', 'B07XYZ1234']

const origRect = PDFDocument.prototype.rect
const origFill = PDFDocument.prototype.fill

/** Records every black rectangle the PDF fills (the bars), in pt. */
function recordBars() {
  const bars: Array<{ x: number; y: number; w: number; h: number }> = []
  let last: { x: number; y: number; w: number; h: number } | null = null
  vi.spyOn(PDFDocument.prototype, 'rect').mockImplementation(function (this: any, x: number, y: number, w: number, h: number) {
    last = { x, y, w, h }
    return origRect.call(this, x, y, w, h)
  } as any)
  vi.spyOn(PDFDocument.prototype, 'fill').mockImplementation(function (this: any, ...args: any[]) {
    if (args[0] === '#000000' && last) bars.push(last)
    last = null
    return (origFill as any).apply(this, args)
  } as any)
  return bars
}

/** Bars [x, w] in whole units of `unit` back to a module string (1 bar, 0 space), given n dots per module. */
function modulesOf(bars: ReadonlyArray<[number, number]>, n: number): string {
  let out = ''
  let cursor = bars[0][0]
  for (const [x, w] of bars) {
    out += '0'.repeat(Math.round((x - cursor) / n)) + '1'.repeat(Math.round(w / n))
    cursor = x + w
  }
  return out
}

afterEach(() => vi.restoreAllMocks())

describe('the PDF on the dot grid', () => {
  it.each([203, 300] as const)('every bar edge and width is a whole number of dots at %i dpi, for every preset and layout that fits', async (dpi) => {
    for (const [w, h] of PRESETS) {
      for (const layout of ['two-column', 'stacked'] as const) {
        const t = template(w, h, dpi, layout)
        if (barcodeProblem([item('X001ABCDEF')], t as any)) continue
        const bars = recordBars()
        await renderFnskuLabelPdf([item('X001ABCDEF')], t as any, 'label')
        vi.restoreAllMocks()
        const dot = 72 / dpi
        expect(bars.length, `${w}×${h} ${layout}`).toBe(BARS)
        for (const b of bars) {
          expect(Math.abs(b.x / dot - Math.round(b.x / dot)), `${w}×${h} ${layout} x`).toBeLessThan(1e-6)
          expect(Math.abs(b.w / dot - Math.round(b.w / dot)), `${w}×${h} ${layout} w`).toBeLessThan(1e-6)
        }
        // centred inside the label with both quiet zones
        const asDots = bars.map((b): [number, number] => [Math.round(b.x / dot), Math.round(b.w / dot)])
        const narrow = Math.min(...asDots.map(([, x]) => x))
        expect(asDots[0][0] - CODE128_QUIET_MODULES * narrow).toBeGreaterThanOrEqual(0)
        const [lx, lw] = asDots[asDots.length - 1]
        expect(lx + lw + CODE128_QUIET_MODULES * narrow).toBeLessThanOrEqual(Math.round((w * dpi) / 25.4))
      }
    }
  })

  it('an FNSKU Code 128 cannot carry, or bars that cannot fit, are refused with the reason (never a "?" barcode)', () => {
    expect(barcodeProblem([item('X00€ABC123')], template(101.6, 76.2, 203, 'two-column') as any)).toMatch(/“€”/)
    // The old 50 × 25 two-column right column is too narrow even at 1 dot per module.
    expect(barcodeProblem([item('X001ABCDEF')], template(50, 25, 203, 'two-column') as any)).toMatch(/Use Stacked or a bigger label/)
    expect(barcodeProblem([item('X001ABCDEF')], template(50, 25, 203, 'stacked') as any)).toBeNull()
  })
})

describe('the ZPL', () => {
  it('bars as ^GB boxes on whole dots; bars and quiet zones inside ^PW for every preset × dpi × layout, else a refusal', () => {
    let drawn = 0
    for (const [w, h] of PRESETS) for (const dpi of [203, 300] as const) for (const layout of ['two-column', 'stacked'] as const) {
      const t = template(w, h, dpi, layout)
      let zpl: string
      try {
        zpl = renderFnskuLabelsZpl([item('X001ABCDEF')], t as any)
      } catch (e) {
        expect(e, `${w}×${h} ${dpi} ${layout}`).toBeInstanceOf(ZplFitError)
        expect((e as Error).message).toMatch(/Use Stacked or a bigger label/)
        expect(barcodeProblem([item('X001ABCDEF')], t as any)).not.toBeNull()
        continue
      }
      drawn++
      expect(zpl).not.toContain('^BC')
      const pw = Number(zpl.match(/\^PW(\d+)/)![1])
      expect(pw).toBe(Math.round((w * dpi) / 25.4))
      expect(Number(zpl.match(/\^LL(\d+)/)![1])).toBe(Math.round((h * dpi) / 25.4))
      const bars = zplBars(zpl)
      expect(bars).toHaveLength(BARS)
      const n = Math.min(...bars.map(([, bw]) => bw))
      expect(bars[0][0] - 10 * n).toBeGreaterThanOrEqual(0)
      const [lx, lw] = bars[bars.length - 1]
      expect(lx + lw + 10 * n).toBeLessThanOrEqual(pw)
    }
    // the stacked small labels and the large ones draw; only the too-narrow two-column small labels refuse
    expect(drawn).toBeGreaterThanOrEqual(20)
    expect(() => renderFnskuLabelsZpl([item('X001ABCDEF')], template(50, 25, 203, 'stacked') as any)).not.toThrow()
  })

  it('the dpi comes from the template (an old template without one prints at 203)', () => {
    const t300 = template(101.6, 76.2, 300, 'two-column')
    expect(renderFnskuLabelsZpl([item('X001ABCDEF')], t300 as any)).toContain('^PW1200')
    const { dpi: _drop, ...old } = t300
    expect(renderFnskuLabelsZpl([item('X001ABCDEF')], old as any)).toContain('^PW812')
  })
})

describe('the same modules on the PDF, the ZPL and the screen', () => {
  it.each(FNSKUS)('%s', async (fnsku) => {
    const screen = code128ModuleString(encodeCode128(fnsku)!)
    for (const dpi of [203, 300] as const) {
      const t = template(62, 29, dpi, layoutFor(62))
      const zpl = renderFnskuLabelsZpl([item(fnsku)], t as any)
      const zBars = zplBars(zpl)
      const n = Math.min(...zBars.map(([, w]) => w))
      expect(modulesOf(zBars, n)).toBe(screen)

      const bars = recordBars()
      await renderFnskuLabelPdf([item(fnsku)], t as any, 'label')
      vi.restoreAllMocks()
      const dot = 72 / dpi
      const pBars = bars.map((b): [number, number] => [Math.round(b.x / dot), Math.round(b.w / dot)])
      expect(modulesOf(pBars, Math.min(...pBars.map(([, w]) => w)))).toBe(screen)
      // and the PDF draws its bars at the same dots as the ZPL
      expect(pBars).toEqual(zBars)
    }
  })
})

describe('ZPL long titles as the PDF prints them', () => {
  it('"First + last words" mode prints first N … last M words', () => {
    const t = template(101.6, 76.2, 203, 'two-column', { titleTruncationMode: 'smart', titleFirstWords: 2, titleLastWords: 1 })
    const zpl = renderFnskuLabelsZpl([{ ...item('X001ABCDEF'), listingTitle: 'One two three four five six' }], t)
    expect(zpl).toMatch(/\^FDOne two.*six\^FS/)
    expect(zpl).not.toContain('three four')
  })
})
