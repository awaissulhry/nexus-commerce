/**
 * AM-21 — the eBay weekly digest never adds two currencies. Pure; fake ids and amounts only.
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { ceilingNoticeBody, ceilingNoticeTitle, weeklyDigestMoney, type CurrencySums } from './ebay-ads-digest-money.js'

const eur = (fees: number, sales: number, extra: Partial<CurrencySums> = {}): CurrencySums => ({ currency: 'EUR', adFeesCents: fees, salesCents: sales, clicks: 10, impressions: 100, soldQty: 1, ...extra })
const gbp = (fees: number, sales: number, extra: Partial<CurrencySums> = {}): CurrencySums => ({ currency: 'GBP', adFeesCents: fees, salesCents: sales, clicks: 5, impressions: 50, soldQty: 2, ...extra })
const names: Record<string, string> = { 'EXT-1': 'Italy general', 'EXT-2': 'UK priority' }
const markets: Record<string, string> = { 'EXT-1': 'EBAY_IT', 'EXT-2': 'EBAY_GB' }
const base = { nameOf: (id: string) => names[id], marketOf: (id: string) => markets[id] }

describe('weeklyDigestMoney', () => {
  it('THE FINDING: a week with UK ads keeps one total per currency; the single totals carry no money', () => {
    const m = weeklyDigestMoney({
      ...base,
      current: [eur(900, 9999), gbp(555, 4444)],
      prior: [eur(222, 3333)],
      campaigns: [
        { entityId: 'EXT-1', currency: 'EUR', adFeesCents: 900, salesCents: 9999, soldQty: 1 },
        { entityId: 'EXT-2', currency: 'GBP', adFeesCents: 555, salesCents: 4444, soldQty: 2 },
      ],
    })
    expect(m.currency).toBeNull()
    // Was 1455 / 14443 printed with "€".
    expect(m.totals).toEqual({ adFeesCents: null, salesCents: null, clicks: 15, impressions: 150, soldQty: 3, acosPct: null })
    expect(m.prior).toEqual({ adFeesCents: null, salesCents: null, soldQty: 1 })
    expect(m.byCurrency).toEqual([
      { currency: 'EUR', adFeesCents: 900, salesCents: 9999, soldQty: 1, acosPct: 9, prior: { adFeesCents: 222, salesCents: 3333, soldQty: 1 } },
      { currency: 'GBP', adFeesCents: 555, salesCents: 4444, soldQty: 2, acosPct: 12.5, prior: { adFeesCents: 0, salesCents: 0, soldQty: 0 } },
    ])
    expect(m.byMarketplace.map((x) => [x.marketplace, x.currency, x.adFeesCents])).toEqual([['EBAY_IT', 'EUR', 900], ['EBAY_GB', 'GBP', 555]])
    expect(m.movers.map((x) => [x.campaign, x.currency, x.feesCents])).toEqual([['Italy general', 'EUR', 900], ['UK priority', 'GBP', 555]])
    expect(m.moneyLine).toBe('€9.00 fees · €99.99 sales; £5.55 fees · £44.44 sales')
  })

  it('a one-currency week keeps its totals exactly as before, in its own currency', () => {
    const m = weeklyDigestMoney({ ...base, current: [eur(900, 9999)], prior: [eur(222, 3333)], campaigns: [] })
    expect(m.currency).toBe('EUR')
    expect(m.totals).toMatchObject({ adFeesCents: 900, salesCents: 9999, acosPct: 9 })
    expect(m.prior).toEqual({ adFeesCents: 222, salesCents: 3333, soldQty: 1 })
    const uk = weeklyDigestMoney({ ...base, current: [gbp(555, 4444)], prior: [], campaigns: [] })
    expect([uk.currency, uk.moneyLine]).toEqual(['GBP', '£5.55 fees · £44.44 sales'])
  })

  it('an empty week: EUR zeros, as the digest always showed', () => {
    const m = weeklyDigestMoney({ ...base, current: [], prior: [], campaigns: [] })
    expect([m.currency, m.totals.adFeesCents, m.moneyLine]).toEqual(['EUR', 0, '€0.00 fees · €0.00 sales'])
  })

  it('a deleted campaign keeps its fees under "unknown", per currency', () => {
    const m = weeklyDigestMoney({
      ...base, current: [eur(10, 0), gbp(20, 0)], prior: [],
      campaigns: [
        { entityId: 'GONE-1', currency: 'EUR', adFeesCents: 10, salesCents: 0, soldQty: 0 },
        { entityId: 'GONE-2', currency: 'GBP', adFeesCents: 20, salesCents: 0, soldQty: 0 },
      ],
    })
    expect(m.byMarketplace.map((x) => [x.marketplace, x.currency, x.adFeesCents])).toEqual([['unknown', 'GBP', 20], ['unknown', 'EUR', 10]])
  })
})

describe('ceilingNoticeBody — the monthly spend-ceiling notice', () => {
  it('prints each market in its own currency (it printed "€" for every market, eBay GB included)', () => {
    expect(ceilingNoticeBody({ mtdCents: 4120, capCents: 5000, currency: 'GBP' })).toBe('£41.20 of £50.00')
    expect(ceilingNoticeBody({ mtdCents: 4120, capCents: 5000, currency: 'EUR' })).toBe('€41.20 of €50.00')
    expect(ceilingNoticeBody({ mtdCents: 4120, newCents: 0, capCents: 5000, currency: 'EUR' })).toBe('€41.20 of €50.00')
    expect(ceilingNoticeBody({ mtdCents: 4120, newCents: 1200, capCents: 5000, currency: 'GBP' })).toBe('£41.20 of £50.00. Nexus now counts all fees of Priority: £12.00 of it were not in the sum before')
    expect([ceilingNoticeTitle({ marketplace: 'EBAY_GB', pct: 85.5 }), ceilingNoticeTitle({ marketplace: 'EBAY_GB', pct: 101, halted: true })]).toEqual(['eBay United Kingdom has used 85.5% of its month limit', 'eBay United Kingdom stopped: it reached its month limit'])
    // A person has stopped all of eBay too: then no other market goes on, and the 1st alone starts nothing.
    const held = { mtdCents: 5100, capCents: 5000, currency: 'GBP', halted: true }; expect(ceilingNoticeBody(held)).toMatch(/^£51\.00 of £50\.00\. The ads go on, and a market under its limit goes on too\. It starts again by itself on 1 \w+, or when you raise the limit$/)
    expect(ceilingNoticeBody({ ...held, allStopped: true })).toMatch(/^£51\.00 of £50\.00\. The ads go on\. eBay is stopped by a person too: after you start it again, this market still waits until 1 \w+, or until you raise the limit$/)
    // The anomaly guard hands each ceiling's own currency to the notice, never a fixed "€".
    const src = readFileSync(fileURLToPath(new URL('./ebay-ads-automation.service.ts', import.meta.url)), 'utf8')
    expect(src).toContain("body: ceilingNoticeBody({ ...c, allStopped }), href: '/marketing/ads/ebay/automation'")
    expect(src).not.toMatch(/€\$\{\(c\.(mtdCents|capCents)/)
  })
})
