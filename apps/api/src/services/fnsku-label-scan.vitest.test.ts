/**
 * The scan test (FNSKU labels plan §3 proof): every label preset × 203 / 300 dpi × layout is rendered to a PDF, the PDF
 * rasterised at the printer's dpi (`pdftoppm`, poppler), and the picture read by ZXing's barcode reader
 * (`@zxing/library`, Apache-2.0, already a web dependency): the text must come back as the FNSKU. The ZPL's ^GB bars are
 * drawn into a row of dots and read the same way. A combination the label refuses (too narrow, with the reason) is
 * skipped as refused, never drawn squeezed. Needs `pdftoppm` on the PATH; without it the PDF half is skipped and says so.
 */
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BarcodeFormat, BinaryBitmap, BitArray, Code128Reader, DecodeHintType, HybridBinarizer, MultiFormatReader, RGBLuminanceSource } from '@zxing/library'
import { PNG } from 'pngjs'
import { describe, expect, it } from 'vitest'

import { barcodeProblem, renderFnskuLabelPdf } from './fnsku-label-pdf.service.js'
import { renderFnskuLabelsZpl } from './fnsku-label-zpl.service.js'
import { PRESETS, item, template, zplBars } from './fnsku-label.test-fixtures.js'

const hasPdftoppm = (() => { try { execFileSync('pdftoppm', ['-v'], { stdio: 'ignore' }); return true } catch { return false } })()
const FNSKU = 'X001ABCDEF'

function readPicture(png: Buffer): string | null {
  const img = PNG.sync.read(png)
  const lum = new Uint8ClampedArray(img.width * img.height)
  for (let i = 0; i < lum.length; i++) lum[i] = Math.round((img.data[i * 4] + img.data[i * 4 + 1] + img.data[i * 4 + 2]) / 3)
  const reader = new MultiFormatReader()
  reader.setHints(new Map<DecodeHintType, unknown>([[DecodeHintType.POSSIBLE_FORMATS, [BarcodeFormat.CODE_128]], [DecodeHintType.TRY_HARDER, true]]))
  try {
    return reader.decode(new BinaryBitmap(new HybridBinarizer(new RGBLuminanceSource(lum, img.width, img.height)))).getText()
  } catch {
    return null
  }
}

const combos = PRESETS.flatMap(([w, h]) => ([203, 300] as const).flatMap((dpi) => (['two-column', 'stacked'] as const).map((layout) => ({ w, h, dpi, layout }))))

describe('a machine reads the printed bars back', () => {
  it.skipIf(!hasPdftoppm)('the label PDF, rasterised at the printer dpi, scans as the FNSKU (every preset × dpi × layout that fits)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'zz-fnsku-scan-'))
    const results: string[] = []
    try {
      for (const { w, h, dpi, layout } of combos) {
        const t = template(w, h, dpi, layout)
        const name = `${w}×${h} ${dpi} ${layout}`
        if (barcodeProblem([item(FNSKU)], t as any)) { results.push(`${name}: refused`); continue }
        const pdf = await renderFnskuLabelPdf([item(FNSKU)], t as any, 'label')
        writeFileSync(join(dir, 'l.pdf'), pdf)
        execFileSync('pdftoppm', ['-r', String(dpi), '-png', '-gray', '-singlefile', join(dir, 'l.pdf'), join(dir, 'l')])
        const text = readPicture(readFileSync(join(dir, 'l.png')))
        results.push(`${name}: ${text}`)
        expect(text, name).toBe(FNSKU)
      }
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
    // eslint-disable-next-line no-console
    console.log(`[fnsku scan] PDF\n${results.join('\n')}`)
    // The small stacked labels always print a barcode that scans.
    for (const s of ['50×25 203 stacked', '62×29 203 stacked', '70×30 203 stacked']) expect(results).toContain(`${s}: ${FNSKU}`)
  }, 60_000)

  it('the ZPL bars, drawn as a row of printer dots, scan as the FNSKU', () => {
    const results: string[] = []
    for (const { w, h, dpi, layout } of combos) {
      const t = template(w, h, dpi, layout)
      const name = `${w}×${h} ${dpi} ${layout}`
      let zpl: string
      try { zpl = renderFnskuLabelsZpl([item(FNSKU)], t as any) } catch { results.push(`${name}: refused`); continue }
      const width = Number(zpl.match(/\^PW(\d+)/)![1])
      const row = new BitArray(width)
      for (const [x, bw] of zplBars(zpl)) for (let i = x; i < x + bw; i++) row.set(i)
      const text = new Code128Reader().decodeRow(0, row, new Map()).getText()
      results.push(`${name}: ${text}`)
      expect(text, name).toBe(FNSKU)
    }
    // eslint-disable-next-line no-console
    console.log(`[fnsku scan] ZPL\n${results.join('\n')}`)
  })
})
