import { describe, expect, it } from 'vitest'
import { createElement } from 'react'
import type { Locale } from '../../../../../lib/i18n/locales'
import { leftKeys, render, textOf } from '../../../../../lib/record-thread/parts/testing'
import { missingRowsOf } from '../before-print/model'
import { BeforePrintView } from '../before-print/BeforePrintPart'
import { designScreen } from './fixtures'
import { PrintStartReady, type PrintStartViewModel } from './view/PrintStartView'

/** What the print window says before the press, as drawn, on made-up orders. */
const modelOf = (id: string): PrintStartViewModel => designScreen.cases.find((item) => item.id === id)!.model
const body = (id: string, locale: Locale = 'en', over: Partial<PrintStartViewModel> = {}): string => {
  const model = { ...modelOf(id), ...over }
  return render(createElement(PrintStartReady, { preview: model.preview!, model }), locale)
}

describe('the print window names what is missing', () => {
  it('the material by name: how much, what lies here, when it comes, for which lines; one tick; nobody counted is not "0 left"', () => {
    const text = textOf(body('warn'))
    expect(text).toContain('Seed cowhide · Black (lines 1, 2): needs 9 m², 5.5 m² is here, 3.5 m² is missing. It comes on')
    expect(text).toContain('Seed zip (line 1): needs 12 pcs. Nobody counted it here yet. Not all of it is ordered.')
    expect(text).toContain('Start anyway')
    expect(body('warn')).not.toContain('<textarea')
    expect(textOf(body('warn', 'it'))).toContain('Inizia lo stesso')
  })
  it('the names not read (yet): the material is asked all the same', () => {
    const text = textOf(body('warn', 'en', { materials: null }))
    expect(text).toContain('Material is missing')
    expect(text).toContain('Start anyway')
  })
  it('in red: which pieces do not start, and what stops the print, with the product, who solves it and the very page', () => {
    const html = body('left-out')
    const text = textOf(html)
    expect(text).toContain('These pieces do NOT start now')
    expect(text).toContain('Line 1 · Race suit: 2 pieces have no size yet.')
    expect(text).toContain('DEMO-SUIT-01: No valid certificate covers it.')
    expect(html).toContain('href="/w/DEMO/products/styles/st-1?tab=compliance"')
    // A print that is stopped asks no yes: it would change nothing.
    expect(text).not.toContain('Go on')
  })
  it('the products have no list of materials: said, never "nothing is missing"', () => {
    expect(textOf(body('ready', 'en', { materials: { orderId: 'so-1', planned: false, missing: [] } }))).toContain('No list of materials')
    expect(textOf(body('ready'))).not.toContain('No list of materials')
  })
  it('the pages and the card wait folded; no key is left as a word, in both languages', () => {
    expect(body('ready')).toMatch(/<details class="fw-pwin-look"><summary>Look at the pages and the card<\/summary>/)
    for (const locale of ['en', 'it'] as const) for (const item of designScreen.cases) if (item.model.preview) expect(leftKeys(body(item.id, locale), ['start', 'held', 'uom', 'bp']), `${locale} ${item.id}`).toEqual([])
  })
})

describe('the card "Before it can print" says the same', () => {
  it('the materials by name, the product of a missing certificate, and its page', () => {
    const { preview, materials } = modelOf('left-out')
    const problems = [...preview!.problems, ...modelOf('warn').preview!.problems]
    const html = render(createElement(BeforePrintView, { rows: missingRowsOf({ state: 'READY', problems }, []), prefix: '/w/DEMO', materials: materials ?? modelOf('warn').materials ?? null }))
    expect(textOf(html)).toContain('Seed cowhide · Black (lines 1, 2)')
    expect(textOf(html)).toContain('DEMO-SUIT-01: No valid certificate covers it.')
    expect(html).toContain('/w/DEMO/products/styles/st-1?tab=compliance')
  })
})
