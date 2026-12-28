/** Outbound v2 RateChip (P1 §1b, lead ruling 2026-12-10): 'queue' (O02/O02b) and 'money' (O18) forms. */
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { RateChip } from './RateChip'
import { rateSub, rateTitle, type RateWordsInput } from './rateChipWords'

const eur = (value: number) => ({ value, currency: 'EUR' })
const poste: RateWordsInput = { amount: eur(5.92), service: 'Poste Italiane Crono', carrier: 'Amazon Buy Shipping', warehouse: 'IT-MAIN', why: { kind: 'cheapest' } }
const byRule: RateWordsInput = { amount: eur(6.2), service: 'Paket', carrier: 'DHL', why: { kind: 'rule', name: 'Small parcels IT' } }

describe('rateChipWords', () => {
  it('queue (O02b): "€x · service" over "carrier · warehouse"', () => {
    expect(rateTitle(poste, 'queue')).toBe('€5.92 · Poste Italiane Crono')
    expect(rateSub(poste, 'queue')).toBe('Amazon Buy Shipping · IT-MAIN')
  })
  it('queue: no service → the price; no warehouse → the carrier', () => {
    expect(rateTitle({ ...poste, service: null }, 'queue')).toBe('€5.92')
    expect(rateSub({ ...poste, warehouse: undefined }, 'queue')).toBe('Amazon Buy Shipping')
  })
  it('money (O18): "€x" over rule “name” or "rate"', () => {
    expect(rateTitle(byRule, 'money')).toBe('€6.20')
    expect(rateSub(byRule, 'money')).toBe('rule “Small parcels IT”')
    expect(rateSub(poste, 'money')).toBe('rate')
  })
})

describe('RateChip markup', () => {
  it('is a DS IdentityCell without an image', () => {
    const html = renderToStaticMarkup(h(RateChip, { ...poste, form: 'queue' }))
    expect(html).toContain('nds-cell-identity')
    expect(html).not.toContain('nds-thumb')
    expect(html).toContain('€5.92 · Poste Italiane Crono')
    expect(html).toMatch(/<div class="nds-cell-sub"><span class="nds-cell-value-text"[^>]*>Amazon Buy Shipping · IT-MAIN<\/span><\/div>/)
  })
  it('money form', () => {
    const html = renderToStaticMarkup(h(RateChip, { ...byRule, form: 'money' }))
    expect(html).toMatch(/<div class="nds-cell-sub"><span class="nds-cell-value-text"[^>]*>rule “Small parcels IT”<\/span><\/div>/)
  })
})
