import { createElement as h } from 'react'
import { renderToStaticMarkup as render } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { EquationStrip } from './EquationStrip'
import { EQUATION_STRIP_LABELS as W } from './EquationStripLabels'
import { equationParts, equationSentence, equationValueText, isEquationTone, type EquationTerm } from './equationStripModel'

// Board S03: "On hand 13 − reserved 3 − buffer 1 = 9 to sell".
const atp: EquationTerm[] = [
  { label: 'On hand', value: 13 },
  { label: 'reserved', value: 3, op: '−' },
  { label: 'buffer', value: 1, op: '−' },
]

describe('EquationStrip model', () => {
  it('parts: no operator on the first term, + by default after it', () => {
    expect(equationParts([{ label: 'own', value: 12, op: '−' }, { label: 'shared', value: 4 }]).map((p) => p.op)).toEqual([null, '+'])
    expect(equationParts(atp).map((p) => `${p.op ?? ''}${p.label}${p.value}`)).toEqual(['On hand13', '−reserved3', '−buffer1'])
  })

  it('values: numbers as written, strings as given, not known is a dash', () => {
    expect(equationValueText(0)).toBe('0')
    expect(equationValueText('€42.50')).toBe('€42.50')
    expect(equationValueText(null)).toBe('—')
    expect(equationValueText(Number.NaN)).toBe('—')
  })

  it('one sentence for a screen reader, operators in words', () => {
    expect(equationSentence(atp, { value: 9, label: 'to sell' }, W)).toBe('On hand 13 minus reserved 3 minus buffer 1 equals 9 to sell')
    expect(equationSentence([{ label: 'a day', value: 3.8 }, { label: 'days', value: 35, op: '×' }, { label: 'per case', value: null, op: '÷' }], { value: null, label: '' }, W)).toBe(
      'a day 3.8 times days 35 divided by per case not known equals not known',
    )
    expect(equationSentence(atp, { value: 9, label: 'da vendere' }, { ...W, minus: 'meno', equals: 'uguale a' })).toBe('On hand 13 meno reserved 3 meno buffer 1 uguale a 9 da vendere')
  })

  it('an unknown tone reads neutral', () => {
    expect(isEquationTone('warning')).toBe(true)
    expect(isEquationTone('red')).toBe(false)
    expect(equationParts([{ label: 'x', value: 1, tone: 'red' as never }])[0]!.tone).toBe('neutral')
  })
})

describe('EquationStrip render', () => {
  it('draws the line hidden, the sentence for a reader, the note read as it stands', () => {
    const html = render(h(EquationStrip, { terms: atp, result: { value: 9, label: 'to sell' }, note: 'drift Shopify −1', noteTone: 'warning' }))
    expect(html).toContain('<span class="nds-eqstrip-sr">On hand 13 minus reserved 3 minus buffer 1 equals 9 to sell</span>')
    expect(html.match(/class="nds-eqstrip-term[^"]*" data-tone="[a-z]+" aria-hidden="true"/g)?.length).toBe(4)
    expect(html).toContain('is-result')
    expect(html).toContain('<span class="nds-eqstrip-note" data-tone="warning">')
    expect(html).toContain('drift Shopify −1')
  })

  it('no note, no dot', () => {
    const html = render(h(EquationStrip, { terms: atp, result: { value: 9, label: 'to sell' } }))
    expect(html).not.toContain('nds-eqstrip-note')
  })
})
