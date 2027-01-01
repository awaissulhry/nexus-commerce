import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import type { ApiClient } from '../../../../../lib/api/client'
import { render, textOf } from '../../../../../lib/record-thread/parts/testing'
import { euroWords } from '../../../../../lib/prices-sheet/decimal-sum'
import { askLineOf, fetchPriceAsks, priceAsksRights, type PriceAsk, type PriceAsksHook } from './price-asks'
import { PriceAsksSection } from './view/PriceAsksSection'

/**
 * owr-s2-7 step 2 (R3 § 1 C; prototype rec.js:209) — the customer page's "Incoming & price asks" › Price asks: S4's ONE read of the open
 * asks, Accept on a wished price, the door "Agreed prices"; the money wall (pricelists.view AND the price grain read; Sales, the designer
 * and the floor read one line and make NO call). Written, not run (Owner rule).
 */

const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8')
const words = (locale: string) => JSON.parse(readFileSync(new URL(`../../../../../../messages/${locale}/before-order.json`, import.meta.url), 'utf8')) as { priceAsks: Record<string, string> }

const ask = (over: Partial<PriceAsk> = {}): PriceAsk => ({
  id: '00000000-0000-4000-8000-0000000000a1',
  ref: { styleId: '00000000-0000-4000-8000-0000000000s1', materialValueId: '00000000-0000-4000-8000-0000000000m1' },
  product: 'Race suit',
  material: 'Kangaroo',
  step: '1 – 50',
  from: 1,
  upTo: 50,
  wish: '480.00',
  at: '2026-11-29T10:00:00.000Z',
  ...over,
})

const hook = (model: PriceAsksHook['model'], over: Partial<PriceAsksHook> = {}): PriceAsksHook => ({ model, busy: null, said: null, onAccept: () => undefined, onRetry: () => undefined, ...over })
const draw = (h: PriceAsksHook, mayAccept: boolean, agreedHref: string | null, locale: 'en' | 'it' = 'en', expected: number | null = null) => render(createElement(PriceAsksSection, { hook: h, mayAccept, agreedHref, expected }), locale)

describe('owr-s2-7 step 2 — Price asks: who reads, who answers (the money grain)', () => {
  it('the owner reads and accepts; a reader with the grain reads only; Sales (pricelists.view, no grain), the designer and the floor read nothing', () => {
    expect(priceAsksRights(['pricelists.view', 'pricelists.manage', 'money.price'])).toEqual({ read: true, accept: true })
    expect(priceAsksRights(['pricelists.view', 'money.price'])).toEqual({ read: true, accept: false })
    expect(priceAsksRights(['pricelists.view', 'pricelists.manage', 'quotes.view', 'sales.inquiries.view'])).toEqual({ read: false, accept: false })
    expect(priceAsksRights(['orders.view.own', 'sales.inquiries.view'])).toEqual({ read: false, accept: false })
    expect(priceAsksRights([])).toEqual({ read: false, accept: false })
  })

  it('NO call without the right: the hook says "withheld" before any read, and the tab gives the door only to a reader', () => {
    const source = read('./price-asks.ts')
    expect(source).toMatch(/if \(!rights\.read\) \{\s*setModel\(\{ state: 'withheld' \}\)\s*return undefined\s*\}/)
    expect(source).toContain("useState<PriceAsksState>(rights.read ? { state: 'reading' } : { state: 'withheld' })")
    expect(read('../QuotesIncomingTab.tsx')).toContain('const agreedHref = askRights.read ?')
  })

  it('reads S4\'s ONE route for this customer (its own asks only: the brand wall is the server\'s)', async () => {
    const calls: { path: string; query: unknown }[] = []
    const api: ApiClient = {
      request: async () => undefined as never,
      get: async (path, options) => {
        calls.push({ path, query: options?.query })
        return (options?.schema ? options.schema.parse({ asks: [ask()] }) : undefined) as never
      },
      post: async () => undefined as never,
      bytes: async () => new Uint8Array([1]),
    }
    const answer = await fetchPriceAsks(api, '00000000-0000-4000-8000-0000000000p1')
    expect(calls).toEqual([{ path: '/pricing/agreed/asks', query: { partyId: '00000000-0000-4000-8000-0000000000p1' } }])
    expect(answer.asks).toHaveLength(1)
  })

  it('ONE price source: Accept is S4\'s accept route (the wish becomes the agreed price); the section computes no price', () => {
    expect(read('./price-asks.ts')).toContain("import { acceptAsks } from '../../../../finance/agreed-prices/api'")
    expect(read('./price-asks.ts')).toContain('acceptAsks(api, { partyId, askIds: [ask.id] })')
    expect(read('./view/PriceAsksSection.tsx')).not.toMatch(/agreedOrListPrice|Number\(|parseFloat/)
  })
})

describe('owr-s2-7 step 2 — Price asks: the rows as the design (rec.js:209)', () => {
  it('a line: product + material · the step — "what is your price?" or "asks € n"; Accept only on a wished price', () => {
    expect(askLineOf(ask())).toEqual({ name: 'Race suit Kangaroo', step: { key: 'priceAsks.stepRange', params: { from: 1, upTo: 50 } }, wish: '480.00', acceptable: true })
    expect(askLineOf(ask({ from: 101, upTo: null, step: '101+' })).step).toEqual({ key: 'priceAsks.stepOpen', params: { from: 101 } })
    expect(askLineOf(ask({ from: null, upTo: null, step: '' })).step).toBeNull()
    expect(askLineOf(ask({ material: null })).name).toBe('Race suit')
    expect(askLineOf(ask({ wish: null })).acceptable).toBe(false)
  })

  it('draws the head (Price asks, its count, the Agreed prices door) and each row', () => {
    const html = draw(hook({ state: 'ready', asks: [ask(), ask({ id: '00000000-0000-4000-8000-0000000000a2', wish: null, from: 101, upTo: null })] }), true, '/w/demo/finance/agreed-prices')
    const text = textOf(html)
    expect(text).toContain('Price asks')
    expect(text).toContain('Agreed prices')
    expect(html).toContain('href="/w/demo/finance/agreed-prices"')
    expect(text).toContain(`Race suit Kangaroo · 1 – 50 pieces — asks ${euroWords('480.00', 'en').replace(/\s/g, ' ')}`)
    expect(text).toContain('Race suit Kangaroo · 101 and more pieces — what is your price?')
    expect(text.match(/Accept/g)).toHaveLength(1) // only the wished price
  })

  it('a reader who may not answer sees the asks without Accept', () => {
    expect(textOf(draw(hook({ state: 'ready', asks: [ask()] }), false, '/w/demo/finance/agreed-prices'))).not.toContain('Accept')
  })

  it('empty, withheld (no call made), reading, failed — each in the design\'s words', () => {
    expect(textOf(draw(hook({ state: 'ready', asks: [] }), true, '/x'))).toContain('No price is asked.')
    const withheld = draw(hook({ state: 'withheld' }), false, null)
    expect(textOf(withheld)).toContain('Prices are not part of your access.')
    expect(withheld).not.toContain('href=')
    expect(textOf(draw(hook({ state: 'failed' }), true, '/x'))).toContain('The price asks could not be read.')
    expect(textOf(draw(hook({ state: 'ready', asks: [ask()] }, { said: { tone: 'success', key: 'priceAsks.agreed' } }), true, '/x'))).toContain('Agreed.')
  })

  it('while it is read: as many grey rows as the counts say, one line for who asks nothing; the drafts under it wait for it', () => {
    const rows = (html: string) => html.match(/nds-skeleton/g)?.length ?? 0
    const first = '<span hidden="" class="fw-first-read"></span>'
    const reading = (expected: number | null) => draw(hook({ state: 'reading' }), true, '/x', 'en', expected)
    expect(reading(null)).toContain(first)
    expect(rows(reading(null))).toBe(1)
    expect(rows(reading(0))).toBe(1)
    expect(rows(reading(3))).toBe(3)
    expect(rows(reading(200))).toBe(8)
    for (const model of [{ state: 'ready', asks: [] }, { state: 'failed' }, { state: 'withheld' }] as const) expect(draw(hook(model), true, '/x')).not.toContain(first)
    expect(read('../QuotesIncomingTab.tsx')).toContain('expected={tab.counts?.priceAsks ?? null}')
  })

  it('Italian (the office says "tu")', () => {
    const text = textOf(draw(hook({ state: 'ready', asks: [ask({ wish: null })] }), true, '/x', 'it'))
    expect(text).toContain('Richieste di prezzo')
    expect(text).toContain('Race suit Kangaroo · 1 – 50 pezzi — qual è il tuo prezzo?')
    for (const value of Object.values(words('it').priceAsks)) expect(value).not.toMatch(/\bvostr[oaie]\b|\bvoi\b/)
  })

  it('every word key in en AND it, no "⋯" (U+22EF) in any value', () => {
    const en = words('en').priceAsks
    const it = words('it').priceAsks
    expect(Object.keys(it).sort()).toEqual(Object.keys(en).sort())
    for (const key of ['title', 'info', 'agreedPrices', 'none', 'noPrices', 'readFailed', 'stepRange', 'stepOpen', 'whatPrice', 'asks', 'accept', 'busy', 'agreed', 'nothing', 'failed']) expect(en[key], key).toBeTruthy()
    for (const value of [...Object.values(en), ...Object.values(it)]) expect(value).not.toContain('⋯')
    expect(en.title).toBe('Price asks')
    expect(en.none).toBe('No price is asked.')
    expect(en.noPrices).toBe('Prices are not part of your access.')
  })

  it('the tab places it before the drafts (the design\'s secFlow(Price asks, Drafts))', () => {
    const frame = read('./view/QuotesTabParts.tsx')
    expect(frame.indexOf('{priceAsks}')).toBeGreaterThan(0)
    expect(frame.indexOf('{priceAsks}')).toBeLessThan(frame.indexOf('{tab.rights.drafts && drafts}'))
  })
})
