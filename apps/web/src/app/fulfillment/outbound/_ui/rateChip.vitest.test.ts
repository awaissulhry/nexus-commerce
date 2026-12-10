/** Outbound v2 RateChip (P1 §1b): "Carrier · service" over "€x · by rule / cheapest · read … ago". */
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { RateChip } from './RateChip'
import { rateSub, rateTitle, readAgoWords } from './rateChipWords'

const NOW = Date.parse('2026-12-10T12:00:00Z')
const ago = (ms: number) => new Date(NOW - ms).toISOString()
const eur = (value: number) => ({ value, currency: 'EUR' })

describe('rateChipWords', () => {
  it('title: carrier · service, or the carrier alone', () => {
    expect(rateTitle('DHL', 'Paket')).toBe('DHL · Paket')
    expect(rateTitle('GLS', null)).toBe('GLS')
  })
  it('read … ago', () => {
    expect(readAgoWords(undefined, NOW)).toBe('')
    expect(readAgoWords('not a date', NOW)).toBe('')
    expect(readAgoWords(ago(20_000), NOW)).toBe('read just now')
    expect(readAgoWords(ago(5 * 60_000), NOW)).toBe('read 5 min ago')
    expect(readAgoWords(ago(2 * 3_600_000), NOW)).toBe('read 2 h ago')
    expect(readAgoWords(ago(26 * 3_600_000), NOW)).toBe('read 1 day ago')
    expect(readAgoWords(ago(72 * 3_600_000), NOW)).toBe('read 3 days ago')
    expect(readAgoWords(NOW + 60_000, NOW)).toBe('read just now')
  })
  it('sub: price · why (· read …)', () => {
    expect(rateSub(eur(6.2), 'rule', undefined, NOW)).toBe('€6.20 · by rule')
    expect(rateSub(eur(6.2), 'cheapest', undefined, NOW)).toBe('€6.20 · cheapest')
    expect(rateSub(eur(6.2), 'cheapest', ago(5 * 60_000), NOW)).toBe('€6.20 · cheapest · read 5 min ago')
  })
})

describe('RateChip markup', () => {
  it('is a DS IdentityCell without an image', () => {
    const html = renderToStaticMarkup(h(RateChip, { carrier: 'DHL', service: 'Paket', amount: eur(6.2), why: 'rule', readAt: ago(5 * 60_000), now: NOW }))
    expect(html).toContain('nds-cell-identity')
    expect(html).not.toContain('nds-thumb')
    expect(html).toContain('DHL · Paket')
    expect(html).toContain('<div class="nds-cell-sub">€6.20 · by rule · read 5 min ago</div>')
  })
})
