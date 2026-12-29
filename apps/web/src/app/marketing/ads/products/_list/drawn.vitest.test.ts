/** The small pieces of the Products list as they are drawn. No browser. */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { AdsProductFacts } from '@nexus/shared/ads-products'
import { SizeMini, StageTag, StockBar } from './parts'

const NOW = Date.parse('2026-05-13T00:00:00Z'), stock = (o: object) => renderToStaticMarkup(createElement(StockBar, { now: NOW, s: { units: 100, days: 40, atAmazon: null, next: null, old: null, ...o } }))
describe('the stock', () => {
  it('days, a red gap when the delivery comes too late, and no gap when it comes in time', () => { const late = stock({ days: 9, next: { day: '2026-05-30', units: 1200 } }); expect(late).toContain('9 days'); expect(late).toContain('data-tone="warn"'); expect(late).toContain('class="gap"'); expect(late).toContain('Next: 30 May, 1,200'); expect(stock({ next: { day: '2026-05-20', units: 5 } })).not.toContain('class="gap"') })
  it('sold out, no pace, not read are three different things', () => { expect(stock({ units: 0, days: 0 })).toContain('Sold out'); expect(stock({ days: null })).toContain('Not known'); expect(renderToStaticMarkup(createElement(StockBar, { s: null }))).toContain('Not known') })
})
it('the sizes of a row: what is gone is marked, and the words say how many buyers find theirs', () => {
  const f = { stock: { units: 9 }, servedPct: 55, steps: [], colours: [{ name: 'Black', sizes: [{ name: 'M', units: 0, sharePct: 45 }, { name: 'L', units: 9, sharePct: 55 }] }] } as unknown as AdsProductFacts, html = renderToStaticMarkup(createElement(SizeMini, { f }))
  expect(html).toContain('<i data-l="gone">M</i>'); expect(html).toContain('55 of 100 buyers'); expect(html).toContain('title="Black: M 0, L 9"'); expect(renderToStaticMarkup(createElement(SizeMini, { f: null }))).toContain('Not known')
})
it('a stage has its word, and none says so', () => { expect(renderToStaticMarkup(createElement(StageTag, { stage: 'CLEAR_STOCK' }))).toContain('Clear stock'); expect(renderToStaticMarkup(createElement(StageTag, { stage: null, words: 'No ads yet' }))).toContain('No ads yet') })
