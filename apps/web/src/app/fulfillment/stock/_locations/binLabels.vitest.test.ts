import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { LabelPreview } from '@/design-system/components/LabelPreview'
import { BIN_LABEL_SIZES, barsWarning, binLabel, binLabelSize, binPlace, codeLetters, labelPages, type BinToLabel } from './binLabelsModel'

const bin = (over: Partial<BinToLabel> = {}): BinToLabel => ({ id: 'b1', code: 'A-03-2', zone: 'A', name: 'Jackets', warehouse: 'IT-MAIN', ...over })
const [roll, , sheet] = BIN_LABEL_SIZES as readonly [typeof BIN_LABEL_SIZES[number], unknown, typeof BIN_LABEL_SIZES[number]]

describe('the labels of bins', () => {
  it('🔴 a label has the code in big letters, the place, and bars that a scanner reads as the code', () => {
    const html = renderToStaticMarkup(createElement(LabelPreview, { layout: binLabel(bin(), roll) }))
    expect(html).toContain('>A-03-2</div>')
    expect(html).toContain('IT-MAIN · Zone A · Jackets')
    expect(html).toContain('role="img" aria-label="A-03-2"')
    expect(html).toContain('<svg')
    expect(binPlace(bin({ zone: null, name: 'A-03-2' }))).toBe('IT-MAIN')
  })

  it('a long code gets smaller letters, so it stays in one line; a short one stands big', () => {
    expect([codeLetters('A-03-2', 58), codeLetters('NORDHAUS-HALLE-07', 58), codeLetters('NORDHAUS-HALLE-07-REGAL-12', 58), codeLetters('X'.repeat(40), 58)]).toEqual(['xl', 'lg', 'md', 'sm'])
  })

  it('🔴 says when a scanner may not read it: a letter that has no bars, or bars that are too thin on this label', () => {
    expect(barsWarning([bin()], roll)).toBeNull()
    expect(barsWarning([bin({ code: 'Größe-1' }), bin()], roll)).toMatch(/^Größe-1: a sign in the code cannot stand in a barcode/)
    const long = bin({ code: 'NORDHAUS-HALLE-07-REGAL-12' })
    expect(barsWarning([long], roll)).toMatch(/bars are thin/)
    expect(barsWarning([bin({ code: 'NORDHAUS-07-B' })], binLabelSize('100x50'))).toBeNull()
  })

  it('🔴 one label for each page on a roll, 24 on a sheet; copies of a bin lie together', () => {
    const bins = [bin(), bin({ id: 'b2', code: 'A-04' })]
    expect(labelPages(bins, 2, roll).map((page) => page.map((l) => l.key))).toEqual([['b1:0'], ['b1:1'], ['b2:0'], ['b2:1']])
    expect(labelPages(bins, 13, sheet).map((page) => page.length)).toEqual([24, 2])
    expect(sheet.widthMm * sheet.sheet!.columns).toBeLessThanOrEqual(210)
    expect(sheet.heightMm * sheet.sheet!.rows).toBeLessThanOrEqual(297)
    expect(binLabelSize('gone')).toBe(roll)
  })

  it('🔴 both buttons open the same window; "Print bin label" was held back in the product window', () => {
    const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
    expect(read('../_window/ProductWindow.tsx')).toContain("onSelect: () => setDialog({ kind: 'labels' })")
    expect(read('./LocationsScreen.tsx')).toContain('Print labels…')
    expect(read('./binLabels.module.css')).toContain('body[data-print-labels]')
  })
})
