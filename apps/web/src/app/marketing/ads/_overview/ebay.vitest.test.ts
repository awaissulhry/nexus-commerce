import { describe, expect, it } from 'vitest'
import { cpcHere, type CpcPlace, type EbayDashboard } from './ebay'

const place = (marketplace: string, currency: string, dailyBudgetCents: number | undefined, ydayFeesCents: number | undefined, limitedCount = 0): CpcPlace => ({ marketplace, currency, campaigns: 2, dailyBudgetCents, ydayFeesCents, limitedCount })
const d = (...places: CpcPlace[]): EbayDashboard => ({ pacing: { cpc: { places } } })
const all = d(place('EBAY_IT', 'EUR', 3_000, 900, 1), place('EBAY_DE', 'EUR', 2_000, 100), place('EBAY_GB', 'GBP', 1_200, 200))

describe('the keyword campaigns of eBay on the Overview', () => {
  it('counts only the chosen markets; eBay writes GB where the bar says UK', () => {
    expect(cpcHere(all, (_c, m) => m === 'DE')).toEqual({ campaigns: 2, limitedCount: 0, money: [{ currency: 'EUR', dailyBudgetCents: 2_000, ydayFeesCents: 100 }] })
    expect(cpcHere(all, (_c, m) => m === 'UK')).toEqual({ campaigns: 2, limitedCount: 0, money: [{ currency: 'GBP', dailyBudgetCents: 1_200, ydayFeesCents: 200 }] })
  })
  it('never adds euro and pound', () => { expect(cpcHere(all, () => true)!.money).toEqual([{ currency: 'EUR', dailyBudgetCents: 5_000, ydayFeesCents: 1_000 }, { currency: 'GBP', dailyBudgetCents: 1_200, ydayFeesCents: 200 }]) })
  it('says nothing without a chosen market, or while it is not read', () => { expect([cpcHere(all, () => false), cpcHere(null, () => true), cpcHere({ pacing: { cpc: {} } }, () => true)]).toEqual([null, null, null]) })
  it('money a person may not see stays unknown, never 0', () => { expect(cpcHere(d(place('EBAY_IT', 'EUR', undefined, undefined), place('EBAY_DE', 'EUR', undefined, undefined)), () => true)!.money).toEqual([{ currency: 'EUR', dailyBudgetCents: undefined, ydayFeesCents: undefined }]) })
})
