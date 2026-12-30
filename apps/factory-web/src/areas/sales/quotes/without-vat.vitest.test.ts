import { describe, expect, it } from 'vitest'
import type { PricingLine } from './record/price-depth/api'
import { quote } from './record/fixtures'
import { goalWithoutVat, offerPrices, pricingWithoutVat, quoteWithoutVat } from './without-vat'

const business = quote()
const theirs = quote({ current: { priceBasis: 'GROSS', vatOnTop: '22.00' }, lines: business.lines.map((line) => ({ ...line, vatRatePct: '22.00', unitPrice: '756.4', listUnitPrice: '793', sizes: line.sizes.map((size, at) => ({ ...size, unitPrice: at === 0 ? '768.6' : null })) })) })

describe('the page of an offer reads and types every price without VAT', () => {
  it('a business: nothing is counted', () => {
    expect(quoteWithoutVat(business)).toBe(business)
    expect(offerPrices(business).onOrder('620')).toBe('620')
  })
  it('a private customer: 620, not the 756.40 they pay; the list and a size beside it the same; a missing price stays missing', () => {
    const [line] = quoteWithoutVat(theirs).lines
    expect([line!.unitPrice, line!.listUnitPrice, line!.sizes[0]!.unitPrice, line!.sizes[1]!.unitPrice]).toEqual(['620', '650', '630', null])
    const blind = quoteWithoutVat({ ...theirs, lines: theirs.lines.map((entry) => ({ ...entry, unitPrice: undefined })) })
    expect(blind.lines[0]!.unitPrice).toBeUndefined()
  })
  it('what is typed goes with their VAT; the price it shows, typed again, stays to the last digit', () => {
    expect(Number(offerPrices(theirs).onOrder('500'))).toBe(610)
    expect(offerPrices(theirs).onOrder('655.73', '799.99')).toBe('799.99')
  })
  it('an offer without a line yet knows the rate of its customer', () => {
    expect(Number(offerPrices({ ...theirs, lines: [] }).onOrder('500'))).toBe(610)
  })
  it('the steps of a price still add up, and a target price reads the same way', () => {
    const line = { lineId: 'l', unitPrice: '680.76', listUnitPrice: '756.4', steps: [{ kind: 'LIST', unitPrice: '756.4' }, { kind: 'DISCOUNT', delta: '-75.64', pct: '10' }, { kind: 'NET', unitPrice: '680.76' }], fromList: null, suggested: { unitPrice: '732', marginPct: '20', basedOn: null, problem: null } } as unknown as PricingLine
    const shown = pricingWithoutVat(line, offerPrices(theirs))
    expect(shown.steps!.map((step) => Number(step.unitPrice ?? step.delta))).toEqual([620, -62, 558])
    expect([shown.unitPrice, shown.suggested!.unitPrice]).toEqual(['558', '600'])
    const goal = { lines: [{ lineId: 'l', start: { kind: 'LIST', unitPrice: '756.4' }, from: { unitPrice: '756.4' }, to: { unitPrice: '610' } }] } as unknown as Parameters<typeof goalWithoutVat>[0]
    expect(goalWithoutVat(goal, offerPrices(theirs)).lines[0]).toMatchObject({ from: { unitPrice: '620' }, to: { unitPrice: '500' } })
  })
})
