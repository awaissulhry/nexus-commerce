/** Reconciliation in its new coat (25 December 2026): what the old page showed is all still there, in words. */
import { describe, expect, it } from 'vitest'
import { ALL, CUT, MARKETS, STATES, confirmHeld, copyHeld, copyLines, countsOf, looksLikeId, marketChips, marketHint, marketLine, matchWords, priceWords, pullHeld, pullLine, readAddress, runSaid, sizeWords, stateOf, wasCut, writeAddress, type PullJob, type ReconRow, type ReconStats } from './reconModel'

const ROW: ReconRow = { id: 'r1', channel: 'AMAZON', marketplace: 'DE', externalSku: 'RV-STORM-BK-M', externalListingId: 'B0RV000001', parentAsin: 'B0RV000000', title: 'Jacke', channelPrice: '179.9', channelQuantity: 0, matchedProductId: 'p1', matchMethod: 'SKU', matchConfidence: 1, reconciliationStatus: 'PENDING', matchedProduct: { id: 'p1', sku: 'RV-STORM', name: 'Giacca' }, matchedVariation: null, isVariationChild: true }
const STATS: ReconStats = { total: 21, byStatus: { PENDING: 12, CONFIRMED: 8, CONFLICT: 1 }, byMarket: { IT: { PENDING: 9, CONFIRMED: 8 }, DE: { PENDING: 3 }, NL: { CONFLICT: 1 } } }

describe('states, matches and money', () => {
  it('has the five states of the server, each with a word', () => {
    expect(STATES.map((one) => one.id)).toEqual(['PENDING', 'CONFIRMED', 'CONFLICT', 'IGNORE', 'CREATE_NEW'])
    expect(STATES.every((one) => !/[A-Z_]{4}/.test(one.label))).toBe(true)
    expect(stateOf('SOMETHING_NEW').label).toBe('SOMETHING_NEW')
  })
  it('says how it found the product and how sure it is', () => {
    expect(matchWords('SKU', 1)).toEqual({ label: 'Same SKU · 100 %', tone: 'success' })
    expect(matchWords('ASIN', 0.8)).toEqual({ label: 'Same ASIN · 80 %', tone: 'warning' })
    expect(matchWords('UNMATCHED', 0)).toEqual({ label: 'No product found', tone: 'danger' })
    expect(matchWords(null, null).label).toBe('No product found')
  })
  it('writes the price in the money of the market, and never 0 for a price nobody knows', () => {
    expect(priceWords(ROW)).toBe('€179.90')
    expect(priceWords({ channelPrice: 149.5, marketplace: 'UK' })).toBe('£149.50')
    expect(priceWords({ channelPrice: null, marketplace: 'IT' })).toBe('Not known')
    expect(priceWords({ channelPrice: 0, marketplace: 'IT' })).toBe('€0.00')
  })
  it('names the size, else the SKU', () => {
    expect(sizeWords({ ...ROW, matchedVariation: { id: 'v', sku: 'x', variationAttributes: { Colore: 'Nero', Taglia: 'M' } } })).toBe('Colore: Nero · Taglia: M')
    expect(sizeWords(ROW)).toBe('RV-STORM')
  })
  it('a row can be confirmed only with a product and a number of the channel, and says why not', () => {
    expect(confirmHeld(ROW)).toBeNull()
    expect(confirmHeld({ ...ROW, matchedProductId: null })).toContain('Link it first')
    expect(confirmHeld({ ...ROW, externalListingId: null })).toContain('no listing number')
  })
})

describe('the numbers', () => {
  it('one market and all markets come from the same answer', () => {
    expect(countsOf(STATS, ALL).total).toBe(21)
    expect(countsOf(STATS, 'IT').of('CONFIRMED')).toBe(8)
    expect(countsOf(STATS, 'FR').of('PENDING')).toBe(0)
    expect(countsOf(null, ALL).of('PENDING')).toBeNull()
  })
  it('every market with rows has its chip, also one that is not in the list of five', () => {
    expect(marketChips(STATS, 'PENDING')).toEqual([{ market: ALL, count: 12 }, { market: 'IT', count: 9 }, { market: 'DE', count: 3 }, { market: 'FR', count: 0 }, { market: 'ES', count: 0 }, { market: 'UK', count: 0 }, { market: 'NL', count: 0 }])
    expect(marketChips(null, 'PENDING')).toHaveLength(1 + MARKETS.length)
  })
  it('the hint of a market holds all its states, as the table of markets did before', () => {
    expect(marketHint(STATS, 'IT')).toBe('Italy: 9 to check, 8 confirmed')
    expect(marketHint(STATS, 'FR')).toBe('France: nothing found yet')
    expect(marketHint(null, 'IT')).toBeUndefined()
  })
})

describe('what a run says', () => {
  const IT = { marketplace: 'IT', totalDiscovered: 120, matched: 100, unmatched: 20, skipped: 5, enriched: 14, fetchMethod: 'report' }
  it('one market: found, with product, before, new facts, and what is left to do', () => {
    expect(marketLine(IT)).toBe('Italy: 120 found, 100 with their product. 5 were confirmed before. 14 got new facts from Amazon.')
    expect(runSaid({ summary: IT })).toEqual({ tone: 'success', title: marketLine(IT), lines: ['20 have no product yet: link them or ignore them.'] })
    expect(marketLine({ ...IT, totalDiscovered: 0, fetchMethod: 'empty' })).toBe('Italy: no listing there.')
    expect(marketLine({ ...IT, skipped: 0, enriched: 0, fetchMethod: 'listings-api' })).toContain('Read one by one')
  })
  it('all markets: the sum, a line for each market, and the reason of one that failed', () => {
    const said = runSaid({ allMarkets: true, totalDiscovered: 1200, totalMatched: 1100, durationMs: 25 * 60_000, markets: [IT], errors: [{ marketplace: 'ES', error: 'RECON_NO_TOKEN: the sign-in has ended.' }] })
    expect(said.tone).toBe('warning')
    expect(said.title).toBe('1,200 listings found in all markets, 1,100 with their product. It took 25 minutes.')
    expect(said.lines[1]).toBe('Spain was not read: The sign-in has ended.')
  })
  it('a browser that stops waiting is no failure; an answer with a reason is one', () => {
    expect([0, 502, 503, 504].every((status) => wasCut(status, false))).toBe(true)
    expect(wasCut(500, false)).toBe(true)
    expect(wasCut(500, true)).toBe(false)
    expect(wasCut(400, false)).toBe(false)
    expect(CUT.tone).toBe('info')
  })
})

describe('the address', () => {
  const q = (text: string) => new URLSearchParams(text)
  it('old links open what they always opened', () => {
    expect(readAddress(q('channel=EBAY&marketplace=DE'))).toEqual({ view: 'found', channel: 'EBAY', market: 'DE', state: 'PENDING', page: 1, size: 100 })
    expect(readAddress(q(''))).toEqual({ view: 'found', channel: 'AMAZON', market: ALL, state: 'PENDING', page: 1, size: 100 })
    expect(readAddress(q('channel=x&marketplace=%3Cb%3E&state=nope&page=-3&size=7&view=z'))).toEqual(readAddress(q('')))
  })
  it('keeps the whole view over a reload', () => {
    const at = { view: 'found', channel: 'EBAY', market: 'UK', state: 'CONFLICT', page: 3, size: 50 } as const
    expect(readAddress(q(writeAddress(at).split('?')[1]))).toEqual(at)
    expect(writeAddress({ view: 'found', channel: 'AMAZON', market: ALL, state: 'PENDING', page: 1, size: 100 })).toBe('/reconciliation')
  })
})

describe('the two jobs', () => {
  const job: PullJob = { jobId: 'j', marketplace: 'DE', status: 'running', progress: 30, total: 120, pulled: 0, skipped: 0, failed: 0 }
  it('a market that waits, starts, runs, ended or failed', () => {
    expect(pullLine('DE', null).words).toBe('Waiting')
    expect(pullLine('DE', null, 'DE').words).toBe('Starting…')
    expect(pullLine('DE', job)).toMatchObject({ words: '30 of 120 SKUs', percent: 25, tone: 'busy' })
    expect(pullLine('DE', { ...job, total: 0, progress: 0 })).toMatchObject({ words: 'Counting the SKUs…', percent: 0 })
    expect(pullLine('DE', { ...job, status: 'done', pulled: 110, skipped: 8, failed: 2 })).toMatchObject({ words: '110 read', more: ['8 are not on Amazon Germany', '2 could not be read'], tone: 'good' })
    expect(pullLine('DE', { ...job, status: 'failed', fatalError: 'NO_TOKEN: sign in again.' })).toMatchObject({ words: 'Sign in again.', tone: 'bad' })
  })
  it('copying names its step, its rows and its reason', () => {
    const one = { status: 'running', phase: 'text', translated: 0, total: 9, errors: [] } as const
    expect(copyLines({ jobId: 'c', sourceMarket: 'IT', targetMarkets: ['DE', 'FR', 'ES'], status: 'running', markets: { DE: { ...one, errors: [] }, FR: { ...one, status: 'done', translated: 1, errors: [] }, ES: { ...one, status: 'failed', errors: ['no key.'] } } }).map((line) => line.words)).toEqual(['Translating the texts…', '1 row done', 'No key.'])
  })
  it('says what is missing before it starts', () => {
    expect(pullHeld(' ')).toBe('Choose a product type first.')
    expect(copyHeld('OUTERWEAR', [])).toContain('one market or more')
    expect(copyHeld('OUTERWEAR', ['DE'])).toBeNull()
  })
  it('a pasted id is an id, a name is not', () => {
    expect(looksLikeId('cmy29qusk08gqe97d22fq40ds')).toBe(true)
    expect(looksLikeId('giacca storm')).toBe(false)
  })
})
