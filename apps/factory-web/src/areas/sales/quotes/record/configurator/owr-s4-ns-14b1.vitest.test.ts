import { readFileSync } from 'node:fs'
import { createElement, type ComponentType } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { messagesFor } from '../../../../../lib/i18n/messages'
import { I18nProvider } from '../../../../../lib/i18n/provider'
import { textOf } from '../../../../../lib/record-thread/parts/testing'
import { designScreen } from './fixtures'
import { orderLeatherGap, orderLeatherPrice, saveHeld, type SaveState } from './model'
import type { CheckAnswer } from './api'

/**
 * owr-s4-ns-14b1 (no-stops 14-b1; lead 43: keep the save rule, say the true words). On a confirmed line the Options window changes
 * the leather (the line's MATERIAL option). Its price card now names the customer's AGREED (or OFFERED) price of the product in the
 * new leather (the check's `pricing.leatherPrice`, the price grain), and its "more / less" words say what the figure is: the options'
 * LIST surcharges. The save rule is unchanged: keep the accepted price, or amend the order.
 */

const View = designScreen.view as ComponentType<{ model: unknown }>
const draw = (id: string, locale: 'en' | 'it' = 'en') => {
  const item = designScreen.cases.find((entry) => entry.id === id)
  if (!item) throw new Error(`no case ${id}`)
  return textOf(renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell']) }, createElement(View, { model: item.model }))))
}

describe('owr-s4-ns-14b1 — the new leather’s agreed price, and the true words of the list surcharge', () => {
  it('reads the check’s leather price on an order (absent without the price grain → none)', () => {
    const base = { pricing: { repriced: false, held: null, manualKept: false, optionsMoveMoney: true } } as unknown as CheckAnswer
    expect(orderLeatherPrice(null)).toBeNull()
    expect(orderLeatherPrice(base)).toBeNull()
    expect(orderLeatherPrice({ ...base, pricing: { ...base.pricing, leatherPrice: null } })).toBeNull()
    expect(orderLeatherPrice({ ...base, pricing: { ...base.pricing, leatherPrice: { unitPrice: '405', source: 'AGREED' } } })).toEqual({ unitPrice: '405', source: 'AGREED' })
  })

  it('names the agreed price beside the list surcharges, keep or amend as before', () => {
    const text = draw('order-leather-agreed')
    expect(text).toMatch(/The customer’s agreed price for this leather: €\s?405(?:\.00)? a piece\./)
    expect(text).toMatch(/By the options’ list surcharges, these options add €\s?25(?:\.00)? a piece more than accepted\./)
    expect(text).toContain('Keep the accepted price')
    expect(draw('order-leather-agreed', 'it')).toContain('Prezzo concordato con il cliente per questa pelle:')
  })

  it('an offered price says it is offered; with no change of the surcharges no "more" line', () => {
    const text = draw('order-leather-offered')
    expect(text).toMatch(/The price offered to the customer for this leather: €\s?395(?:\.00)? a piece\./)
    expect(text).not.toContain('a piece more than accepted')
  })

  it('says the list surcharge in both languages (no "options add … more" without naming the list)', () => {
    for (const locale of ['en', 'it'] as const) {
      const words = JSON.parse(readFileSync(new URL(`../../../../../../messages/${locale}/sales-configurator.json`, import.meta.url), 'utf8')) as { price: { order: Record<string, string> } }
      const { more, less } = words.price.order
      expect(more, locale).toMatch(locale === 'en' ? /list surcharges/ : /sovrapprezzi di listino/)
      expect(less, locale).toMatch(locale === 'en' ? /list surcharges/ : /sovrapprezzi di listino/)
    }
  })
})

// gh-s4 (glitch hunt AP-1b; lead 43 12-07: YES): the new leather's agreed price differs from the accepted one while no list surcharge
// moves — the window says the gap and asks the same choice; kept, the line's price counts as set by hand (the API writes HAND).
describe('gh-s4 AP-1b — a new leather agreed at another price waits for keep or amend', () => {
  const base = { pricing: { repriced: false, held: null, manualKept: false, optionsMoveMoney: true } } as unknown as CheckAnswer
  it('reads the gap (none, 0 or absent → null)', () => {
    expect(orderLeatherGap(null)).toBeNull()
    expect(orderLeatherGap(base)).toBeNull()
    expect(orderLeatherGap({ ...base, pricing: { ...base.pricing, leatherGap: '0' } })).toBeNull()
    expect(orderLeatherGap({ ...base, pricing: { ...base.pricing, leatherGap: '-65' } })).toBe('-65')
  })

  it('holds Save until the accepted price is kept, with no list change at all', () => {
    const preview = { ok: true, blocks: [], warnings: [], outsideCertificate: false, certificateNotes: [], chosen: [], pricing: { ...base.pricing, change: null, leatherGap: '40' }, problem: null } as unknown as CheckAnswer
    const state: SaveState = { held: null, changed: true, checking: false, preview, saving: false, offline: false, keepPrice: false, kind: 'ORDER', price: true }
    expect(saveHeld(state, [], [])).toEqual({ key: 'save.held.keepPrice' })
    expect(saveHeld({ ...state, keepPrice: true }, [], [])).toBeNull()
    expect(saveHeld({ ...state, preview: { ...preview, pricing: { ...preview.pricing, leatherGap: null } } as CheckAnswer }, [], [])).toBeNull()
  })

  it('says the gap, the keep choice and what keeping does — in both languages', () => {
    const text = draw('order-leather-gap')
    expect(text).toMatch(/The customer’s agreed price for this leather: €\s?405(?:\.00)? a piece\./)
    expect(text).toMatch(/That is €\s?65(?:\.00)? a piece less than the accepted price\./)
    expect(text).toContain('Keep the accepted price')
    expect(text).toContain('Kept, the line’s price counts as set by hand: it is no longer the agreed price.')
    expect(text).not.toContain('list surcharges')
    const it = draw('order-leather-gap', 'it')
    expect(it).toContain('in meno rispetto al prezzo accettato')
    expect(it).toContain('conta come inserito a mano')
  })
})
