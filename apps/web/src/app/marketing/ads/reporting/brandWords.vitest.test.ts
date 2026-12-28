/** Reporting › Brand in words. Every number is made up. */
import { describe, expect, it } from 'vitest'
import { bandVerdict, farOf, labelOf, nodeWords, timesOf, valueOf, weeksOfBrand } from './brandWords'
import type { BrandBenchmark, BrandSeriesPoint } from './strategy-api'

const b = (value: number | null, median: number | null, over: Partial<BrandBenchmark> = {}): BrandBenchmark => ({ id: 'brandCustomers', label: 'x', format: 'int', value, median, top: 900, ratio: value != null && median ? value / median : null, verdict: 'ahead', distance: 1, discriminates: true, ...over })
describe('beside the middle brand', () => {
  it('how far, in words; six times fills the bar', () => { expect([farOf(b(60, 10)).words, farOf(b(10, 20)).words, farOf(b(600, 1)).off]).toEqual(['6.0 times more', '2.0 times less', 1]) })
  it('four reasons for no bar, each in its own words', () => { expect([farOf(b(null, 5)).words, farOf(b(5, null)).words, farOf(b(0, 5, { ratio: 0 })).words, farOf(b(5, 5, { discriminates: false })).words]).toEqual(['Not sent', 'No middle sent', 'Yours is zero', 'the same for all']) })
  it('not sent is never 0', () => { expect([valueOf(null, 'int'), valueOf(0, 'int'), valueOf(0.61, 'pct'), timesOf(b(null, 3)), timesOf(b(53, 10)), labelOf(b(1, 1))]).toEqual(['Not sent', '0', '61%', 'Not sent', '5.3×', 'Buyers']) })
  it('a range is beside a range', () => {
    const r = { id: '', label: '', lower: 18, upper: 24, medianLower: 12, medianUpper: 16, topLower: 31, topUpper: 38, discriminates: true }
    expect([bandVerdict(r), bandVerdict({ ...r, lower: 0, upper: 5 }), bandVerdict({ ...r, lower: 13, upper: 17 })]).toEqual(['over the middle', 'under the middle', 'about the same'])
  })
})
describe('the weeks', () => {
  it('new and old buyers are together all buyers; a week without the part of new ones says nothing', () => {
    const p = (brandCustomers: number, newToBrandRate: number | null): BrandSeriesPoint => ({ week: '2026-12-13', awarenessIndex: 0.67, considerationIndex: null, salesIndex: 0.3, brandCustomers, addToCarts: 1, viewedDetailPageOnly: 1, brandCustomersMedian: 2, newToBrandRate })
    expect(weeksOfBrand([p(206, 0.61), p(10, null)], (d) => d).map((w) => [w.known, w.liked, w.isNew, w.old])).toEqual([[67, null, 126, 80], [67, null, null, null]])
  })
  it('a category without the first word of Amazon', () => { expect([nodeWords('/Categorie/Moto/Guanti'), nodeWords('/Categorie')]).toEqual(['Moto › Guanti', 'Categorie']) })
})
