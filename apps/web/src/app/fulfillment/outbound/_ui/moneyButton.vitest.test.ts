/** Outbound v2 MoneyButton (P1 §1b): the price is part of the name; no price → held with a reason. */
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { MoneyButton } from './MoneyButton'
import { PRICE_NOT_KNOWN, moneyButtonHeld, moneyButtonLabel, nounFor } from './moneyButtonWords'

const eur = (value: number) => ({ value, currency: 'EUR' })
const noop = () => {}

describe('moneyButtonWords', () => {
  it('nounFor: 1 → singular, else plural; a string takes an s', () => {
    expect(nounFor(1, 'label')).toBe('label')
    expect(nounFor(3, 'label')).toBe('labels')
    expect(nounFor(0, 'label')).toBe('labels')
    expect(nounFor(1, { one: 'box', other: 'boxes' })).toBe('box')
    expect(nounFor(2, { one: 'box', other: 'boxes' })).toBe('boxes')
  })
  it('label: verb, count, noun, price', () => {
    expect(moneyButtonLabel({ verb: 'Buy', count: 3, noun: 'label', amount: eur(18.6) })).toBe('Buy 3 labels · €18.60')
    expect(moneyButtonLabel({ verb: 'Buy', count: 1, noun: 'label', amount: eur(6.2) })).toBe('Buy 1 label · €6.20')
    expect(moneyButtonLabel({ verb: 'Buy', noun: 'label', amount: eur(6.2) })).toBe('Buy label · €6.20')
    expect(moneyButtonLabel({ verb: 'Buy label', amount: eur(6.2) })).toBe('Buy label · €6.20')
    expect(moneyButtonLabel({ verb: 'Buy', count: 3, noun: 'label', amount: null })).toBe('Buy 3 labels')
    expect(moneyButtonLabel({ verb: 'Buy', count: 2, noun: 'label', amount: { value: 10, currency: 'GBP' } })).toBe('Buy 2 labels · £10.00')
  })
  it('held: the caller reason wins, else no price → price not known, else runs', () => {
    expect(moneyButtonHeld(eur(1))).toBeNull()
    expect(moneyButtonHeld(null)).toBe(PRICE_NOT_KNOWN)
    expect(moneyButtonHeld(null, 'No carrier connected')).toBe('No carrier connected')
    expect(moneyButtonHeld(eur(1), 'You need Manage outbound')).toBe('You need Manage outbound')
    expect(moneyButtonHeld(eur(1), '')).toBeNull()
  })
})

describe('MoneyButton markup', () => {
  it('runs as a primary button named with its price', () => {
    const html = renderToStaticMarkup(h(MoneyButton, { verb: 'Buy', count: 3, noun: 'label', amount: eur(18.6), onClick: noop }))
    expect(html).toBe('<button type="button" class="nds-btn primary">Buy 3 labels · €18.60</button>')
  })
  it('no price → held (focusable, says why), no price in the name', () => {
    const html = renderToStaticMarkup(h(MoneyButton, { verb: 'Buy', count: 3, noun: 'label', amount: null, onClick: noop }))
    expect(html).toContain('aria-disabled="true"')
    expect(html).toContain(`aria-description="${PRICE_NOT_KNOWN}"`)
    expect(html).toContain('>Buy 3 labels</button>')
    expect(html).not.toContain('disabled=""')
  })
  it('takes a variant and a held reason with a known price', () => {
    const html = renderToStaticMarkup(h(MoneyButton, { verb: 'Rebuy', count: 1, noun: 'label', amount: eur(6.2), variant: 'secondary', heldReason: 'Void the old label first', onClick: noop }))
    expect(html).toContain('class="nds-btn"')
    expect(html).toContain('aria-description="Void the old label first"')
    expect(html).toContain('Rebuy 1 label · €6.20')
  })
})
