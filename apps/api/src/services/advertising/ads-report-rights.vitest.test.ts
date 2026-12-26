/** Which right each number of a report needs. Goes through every report there is, so a new number has to be written down before it is seen. */
import { describe, expect, it, vi } from 'vitest'
import { FIELDS } from '@nexus/shared/permissions'
import { isKnown, lacks, maySee, REPORT_RIGHTS, rightsOf, seesBut, SEES_ALL } from './ads-report-rights.js'
vi.mock('../../db.js', () => ({ default: {} }))
const { REPORT_SPECS } = await import('./ads-report-specs.js')
const AD = FIELDS.financialsAdspendView, all = Object.values(REPORT_SPECS).flatMap((s) => s.metrics.map((m) => ({ s, m })))

describe('the right of a number', () => {
  it('🔴 every number of every report is written down as open or with its right', () => { expect(all.length).toBeGreaterThan(100); expect(all.filter(({ m }) => !isKnown(m.id)).map(({ s, m }) => `${s.id}: ${m.id}`)).toEqual([]) })
  it('🔴 none that is read from a column of money, or that is written as money, is open', () =>
    expect(all.filter(({ m }) => (m.format === 'money' || /"[^"]*(cost|sales|spend|fees|proceeds|budget|bid)[^"]*"/i.test(m.sql.replace(/"salesIndex"/g, ''))) && !rightsOf(m).length).map(({ s, m }) => `${s.id}: ${m.id}`)).toEqual([]))
  it('🔴 no name or day of a line is read from a column of money: these have no right', () => expect(Object.values(REPORT_SPECS).flatMap((s) => s.dimensions.filter((d) => /"[^"]*(cost|sales|spend|fees|proceeds|budget|bid|price)[^"]*"/i.test(d.sql)).map((d) => `${s.id}: ${d.id}`))).toEqual([]))
  it('🔴 one that nobody wrote down is closed: the right of the ads does not open it', () => {
    const ads = (r: string) => r === AD
    expect([rightsOf({ id: 'newColumn' }), maySee({ id: 'newColumn' }, ads), maySee({ id: 'x', uses: ['clicks', 'newColumn'] }, ads), maySee({ id: 'toString' }, ads), maySee({ id: 'newColumn' }, SEES_ALL)]).toEqual([[FIELDS.financialsView], false, false, false, true])
  })
  it('the ads ask for one right; what the shop takes, what a product costs and what is left ask for their own', () => {
    expect(['cost', 'sales', 'cpc', 'acos', 'clicks'].map((id) => rightsOf({ id }))).toEqual([[AD], [AD], [AD], [AD], []])
    expect(['netProductSales', 'feesTotal', 'adsTotal', 'costOfGoodsSold', 'netProceedsTotal', 'unitsOrdered'].map((id) => rightsOf({ id }))).toEqual([[FIELDS.financialsRevenueView], [FIELDS.financialsFeesView], [AD], [FIELDS.financialsCostsView], [FIELDS.financialsMarginsView], []])
  })
  it('what a customer of ours brings is money of the shop, what one of the category brings is not', () => expect(['roeAddToCarts', 'roeAddToCartsMedian', 'roeViewedDetailPageTop'].map((id) => rightsOf({ id }))).toEqual([[FIELDS.financialsRevenueView], [], []]))
  it('🔴 a number that a person wrote needs the rights of all its parts', () => expect([rightsOf({ id: 'own', uses: ['feesTotal', 'netProductSales'] }), rightsOf({ id: 'own', uses: ['unitsOrdered'] })]).toEqual([[FIELDS.financialsFeesView, FIELDS.financialsRevenueView], []]))
})
describe('what goes with a shared link', () => {
  it('the rights that the one who shares does not have', () => {
    const reader = (r: string) => r === AD
    expect([lacks(SEES_ALL), lacks(reader).includes(AD), lacks(reader).length]).toEqual([[], false, REPORT_RIGHTS.length - 1])
    expect([seesBut(lacks(reader))(AD), seesBut(lacks(reader))(FIELDS.financialsFeesView), seesBut(undefined)(AD)]).toEqual([true, false, true])
  })
})
