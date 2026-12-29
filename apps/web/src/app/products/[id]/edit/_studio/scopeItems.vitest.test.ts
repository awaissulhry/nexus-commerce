import { describe, expect, it } from 'vitest'
import { scopeDetailText, scopeMenuOptions } from '@/design-system/patterns/ScopeBar'
import { connectionHealth } from './presence/connection'
import { parseReadinessResponse } from './readiness'
import { dotMarket, measuredNonParticipation, participationSuffix, scopeItems, type ScopeItemsInput } from './scopeItems'
import { deriveScopeOptions, flattenGrouped } from './scopes'
import type { MarketplaceLite, ScopeReadinessQuery } from './types'

/**
 * A-55 (SR1) — the scope dropdown said "Not set up" for almost every channel.
 *
 * Every fixture takes the path production takes. The Marketplace rows are a `GET /marketplaces/grouped` payload read
 * through `flattenGrouped` and `deriveScopeOptions`. The readiness is a `GET /products/:id/readiness` body read through
 * `parseReadinessResponse`. The words asserted are the ones the menu prints (`scopeMenuOptions`, the function the open
 * panel renders).
 *
 * Production facts copied into the fixtures (read-only read, 2026-09-24):
 * - `isParticipating` is only ever written by the Amazon participation refresher, together with
 *   `participationStatus` and `participationCheckedAt`. eBay/Shopify/Etsy rows keep the column DEFAULT `false` with
 *   both of those NULL.
 * - Xavia GALE-JACKET index: Amazon·DE `de` 284/590 = 48 % blocked; eBay·DE `de` blocked, no %; eBay·IT `it` blocked
 *   100 %; Shopify·GLOBAL `en` blocked, no %.
 * - Motovento has no channel index rows yet.
 */

const CHECKED = '2026-09-08T13:15:00.000Z'
const measured = { isParticipating: true, participationStatus: 'PARTICIPATING', participationCheckedAt: CHECKED }
/** The column default, as production holds it on every eBay / Shopify / Etsy / WooCommerce row. */
const unmeasured = { isParticipating: false, participationStatus: null, participationCheckedAt: null }
const row = (channel: string, code: string, languages: string[], participation: object) =>
  ({ id: `${channel}:${code}`, channel, code, name: `${channel} ${code}`, language: languages[0], languages, isActive: true, ...participation })

const health = connectionHealth({ isActive: true, authStatus: 'connected' }, Date.parse('2026-09-24T16:00:00Z'))
/** `studio-data.ts` attaches the business's accounts; a channel with none is not offered (Motovento's Amazon). */
function marketplacesOf(grouped: Record<string, unknown>, withAccounts: string[]): MarketplaceLite[] {
  return flattenGrouped(grouped).map(m => withAccounts.includes(m.channel)
    ? { ...m, connected: true, connectionHealth: health, accounts: [{ id: `acct-${m.channel}`, label: m.channel, primary: true, health }] }
    : { ...m, connected: false, connectionHealth: null, accounts: [] })
}

const xavia = marketplacesOf({
  AMAZON: [row('AMAZON', 'DE', ['de'], measured), row('AMAZON', 'IT', ['it'], measured), row('AMAZON', 'BE', ['fr', 'nl'], measured)],
  EBAY: [row('EBAY', 'DE', ['de'], unmeasured), row('EBAY', 'IT', ['it'], unmeasured)],
  SHOPIFY: [row('SHOPIFY', 'GLOBAL', ['en'], unmeasured)],
  _meta: { primaryLanguage: 'it' },
}, ['AMAZON', 'EBAY', 'SHOPIFY'])

const motovento = marketplacesOf({
  AMAZON: [row('AMAZON', 'DE', ['de'], unmeasured)],
  EBAY: [row('EBAY', 'DE', ['de'], unmeasured)],
  ETSY: [row('ETSY', 'GLOBAL', ['en'], unmeasured)],
  _meta: { primaryLanguage: 'it' },
}, ['EBAY', 'ETSY'])

const NOT_COMPUTED = 'Readiness has not been computed for this language.'
const ready = (scopes: unknown[]): ScopeReadinessQuery => ({ status: 'ready', byScope: parseReadinessResponse({ scopes }), matrix: [], at: 0, coordinate: 'c' })
const input = (over: Partial<ScopeItemsInput> & Pick<ScopeItemsInput, 'marketplaces' | 'market' | 'scope' | 'locale' | 'readiness'>): ScopeItemsInput => ({
  channels: deriveScopeOptions(over.marketplaces, 'it').channels, save: { kind: 'idle' }, discoveryFailed: false, destination: over.scope === 'master' ? 'idle' : 'ready', ...over,
})
const menu = (i: ScopeItemsInput) => scopeMenuOptions(scopeItems(i)).map(o => o.trailing)
const item = (i: ScopeItemsInput, id: string) => scopeItems(i).find(x => x.id === id)
/** The reason behind the word: the card's words (2026-12-24), or the tooltip of an answer without a card. */
const title = (i: ScopeItemsInput, id: string) => {
  const readiness = item(i, id)?.readiness
  return readiness && readiness !== 'loading' && readiness.detail ? scopeDetailText(readiness.detail) : scopeMenuOptions(scopeItems(i)).find(o => o.value === id)?.title
}

/** Shared product · DE — the landing screen (a two-channel tie broken alphabetically). The Shared language is Italian. */
const xaviaSharedDE = input({ marketplaces: xavia, market: 'DE', scope: 'master', locale: 'it', readiness: ready([
  { id: 'master', pct: 100, state: 'warn', note: '1 of 1 required values filled across this scope.' },
  { id: 'AMAZON', pct: null, state: 'notComputed', note: NOT_COMPUTED, languages: [{ language: 'de', pct: 48, state: 'blocked' }] },
  { id: 'EBAY', pct: null, state: 'notComputed', note: NOT_COMPUTED, languages: [{ language: 'de', pct: null, state: 'blocked' }] },
  { id: 'SHOPIFY', pct: null, state: 'notComputed', note: NOT_COMPUTED, languages: [{ language: 'en', pct: null, state: 'blocked' }] },
]) })
const xaviaEbayIT = input({ marketplaces: xavia, market: 'IT', scope: 'EBAY', locale: 'it', readiness: ready([
  { id: 'master', pct: 100, state: 'warn' },
  { id: 'AMAZON', pct: 100, state: 'blocked', note: '630 of 630 required values filled across this scope.', languages: [{ language: 'it', pct: 100, state: 'blocked' }] },
  { id: 'EBAY', pct: 100, state: 'blocked', note: '126 of 126 required values filled across this scope.', languages: [{ language: 'it', pct: 100, state: 'blocked' }] },
  { id: 'SHOPIFY', pct: null, state: 'blocked', note: 'Category metadata is incomplete: SHOPIFY:*', languages: [{ language: 'en', pct: null, state: 'blocked' }] },
]) })
const xaviaShopifyGlobal = input({ marketplaces: xavia, market: 'GLOBAL', scope: 'SHOPIFY', locale: 'en', readiness: ready([
  { id: 'master', pct: 100, state: 'blocked' },
  { id: 'SHOPIFY', pct: null, state: 'blocked', note: 'Category metadata is incomplete: SHOPIFY:*', languages: [{ language: 'en', pct: null, state: 'blocked' }] },
]) })
const motoventoEbayDE = input({ marketplaces: motovento, market: 'DE', scope: 'EBAY', locale: 'de', readiness: ready([
  { id: 'master', pct: null, state: 'absent', note: 'No content languages configured.' },
  { id: 'EBAY', pct: null, state: 'notComputed', note: NOT_COMPUTED, languages: [] },
  { id: 'ETSY', pct: null, state: 'notComputed', note: NOT_COMPUTED, languages: [] },
]) })

/** One Amazon·DE row with a given participation, the server answering Blocked 48 %. */
const amazonDE = (participation: object) => input({
  marketplaces: xavia.map(m => m.channel === 'AMAZON' && m.code === 'DE' ? { ...m, ...participation } : m),
  market: 'DE', scope: 'AMAZON', locale: 'de', readiness: ready([
    { id: 'master', pct: 100, state: 'warn' },
    { id: 'AMAZON', pct: 48, state: 'blocked', note: '284 of 590 required values filled across this scope.', languages: [{ language: 'de', pct: 48, state: 'blocked' }] },
    { id: 'EBAY', pct: null, state: 'blocked', note: 'Category metadata is incomplete: EBAY:*', languages: [{ language: 'de', pct: null, state: 'blocked' }] },
  ]),
})

describe('A-55 arm A — participation is a measurement, not a column default', () => {
  it('T1: eBay·IT with the production default (false, never checked) shows the server verdict, not "Not set up"', () => {
    const r = item(xaviaEbayIT, 'EBAY')?.readiness
    expect(r).toMatchObject({ state: 'blocked', pct: 100 })
  })
  it('T2: a MEASURED non-participation (Amazon said so) still reads "Not set up", and the hover says when it was checked', () => {
    const i = amazonDE({ isParticipating: false, participationStatus: 'NOT_PARTICIPATING', participationCheckedAt: CHECKED })
    expect(menu(i)[1]).toBe('Not set up')
    expect(title(i, 'AMAZON')).toContain('not participating')
    expect(title(i, 'AMAZON')).toContain('2026-09-08')
  })
  it('T3: an UNKNOWN status is not a measurement of non-participation — the server verdict stands', () => {
    const i = amazonDE({ isParticipating: false, participationStatus: 'UNKNOWN', participationCheckedAt: CHECKED })
    expect(menu(i)[1]).toBe('Blocked · 48%')
  })
  it('T4: the Market list says "(not participating)" only for a measured non-participation', () => {
    const ebayIT = xavia.find(m => m.channel === 'EBAY' && m.code === 'IT')
    expect(ebayIT).toMatchObject(unmeasured)
    expect(participationSuffix(ebayIT)).toBe('')
    expect(participationSuffix({ isParticipating: false, participationStatus: 'NOT_PARTICIPATING', participationCheckedAt: CHECKED })).toBe(' (not participating)')
    expect(measuredNonParticipation(undefined)).toBe(false)
  })
})

describe('A-55 arm B (Q1 (a)) — a market that does not sell the chosen language shows its own-language verdict', () => {
  it('T5: Shared · DE in Italian — Amazon shows its German verdict, and the hover names German', () => {
    expect(item(xaviaSharedDE, 'AMAZON')?.readiness).toMatchObject({ state: 'blocked', pct: 48 })
    expect(title(xaviaSharedDE, 'AMAZON')).toContain('German')
    expect(title(xaviaSharedDE, 'AMAZON')).toContain('Italian')
  })
  it('T6: a market that DOES sell the chosen language keeps the server answer, even when another language is scored', () => {
    // Amazon·BE sells French and Dutch. Dutch is chosen and has no rows; French has a verdict. "Not computed" is the truth.
    const i = input({ marketplaces: xavia, market: 'BE', scope: 'AMAZON', locale: 'nl', readiness: ready([
      { id: 'master', pct: 100, state: 'warn' },
      { id: 'AMAZON', pct: null, state: 'notComputed', note: NOT_COMPUTED, languages: [{ language: 'fr', pct: null, state: 'blocked' }] },
    ]) })
    expect(menu(i)[1]).toBe('Not computed')
  })
  it('T7: no verdict in the market\'s own language either (Motovento today) — "Not computed" with the server\'s sentence', () => {
    const i = input({ marketplaces: motovento, market: 'DE', scope: 'master', locale: 'it', readiness: ready([
      { id: 'master', pct: null, state: 'absent', note: 'No content languages configured.' },
      { id: 'EBAY', pct: null, state: 'notComputed', note: NOT_COMPUTED, languages: [] },
    ]) })
    expect(menu(i)[1]).toBe('Not computed')
    expect(title(i, 'EBAY')).toContain(NOT_COMPUTED)
  })
})

describe('A-55 arm C and cases (2)/(3) — an unmeasured scope is never "Not set up"', () => {
  it('T8: while a channel scope\'s destination loads, every row says Checking…', () => {
    const i = input({ marketplaces: xavia, market: 'DE', scope: 'EBAY', locale: 'de', destination: 'loading',
      readiness: { status: 'unavailable', reason: 'No market selected.' } })
    expect(menu(i)).toEqual(['Checking…', 'Checking…', 'Checking…', 'Checking…'])
  })
  it('T9: a failed readiness read is "Not computed", and the hover carries the failure verbatim', () => {
    const i = input({ marketplaces: xavia, market: 'DE', scope: 'master', locale: 'de', readiness: { status: 'error', message: 'Readiness request failed (500).' } })
    expect(menu(i)[1]).toBe('Not computed')
    expect(title(i, 'AMAZON')).toContain('Readiness request failed (500).')
  })
  it('T10: a channel missing from the response is "Not computed"', () => {
    const i = input({ marketplaces: xavia, market: 'DE', scope: 'master', locale: 'de', readiness: ready([{ id: 'master', pct: 100, state: 'warn' }]) })
    expect(menu(i)[1]).toBe('Not computed')
  })
})

describe('A-55 — T11: the four production screens, as the menu prints them', () => {
  it('(a) Xavia · Shared · DE (the landing screen)', () => {
    expect(menu(xaviaSharedDE)).toEqual(['Each channel has its own dot', 'Blocked · 48%', 'Blocked · —', 'Blocked · —'])
  })
  it('(b) Xavia · eBay · IT — Shopify has no markets: its answer shows on every market (it was blank until 2026-12-24)', () => {
    expect(menu(xaviaEbayIT)).toEqual(['Each channel has its own dot', 'Blocked · 100%', 'Blocked · 100%', 'Blocked · —'])
  })
  it('(c) Xavia · Shopify · GLOBAL', () => {
    // The shared facts themselves are blocked here, so the Shared product says so (2026-12-24).
    expect(menu(xaviaShopifyGlobal)).toEqual(['Blocked · 100%', undefined, undefined, 'Blocked · —'])
  })
  it('(d) Motovento · eBay · DE', () => {
    expect(menu(motoventoEbayDE)).toEqual(['Each channel has its own dot', 'Not computed', 'Not computed'])
  })
})

describe('Step 4 (D2) — "not listed here" reads the same on the chip as on the sheet', () => {
  it('the open channel with no listing and no verdict says "Not listed yet", and the hover is the sheet notice', () => {
    const i = { ...motoventoEbayDE, unlisted: true }
    expect(menu(i)).toEqual(['Each channel has its own dot', 'Not listed yet', 'Not computed'])
    expect(title(i, 'EBAY')).toContain('Not listed on eBay · DE yet. Your first edit here starts a draft.')
  })
  it('a real verdict still wins: the rules are judged before the first listing exists', () => {
    expect(menu({ ...xaviaEbayIT, unlisted: true })).toEqual(['Each channel has its own dot', 'Blocked · 100%', 'Blocked · 100%', 'Blocked · —'])
  })
  it('only the OPEN scope is known to have no listing; another channel keeps its own answer', () => {
    const i = { ...input({ marketplaces: xavia, market: 'DE', scope: 'EBAY', locale: 'de', readiness: ready([{ id: 'master', pct: 100, state: 'warn' }]) }), unlisted: true }
    expect(menu(i)).toEqual(['Each channel has its own dot', 'Not computed', 'Not listed yet', 'Not computed'])
  })
  it('a channel the response did not score says so in plain words', () => {
    const i = input({ marketplaces: xavia, market: 'DE', scope: 'master', locale: 'de', readiness: ready([{ id: 'master', pct: 100, state: 'warn' }]) })
    expect(title(i, 'AMAZON')).toContain('Nexus has not checked Amazon · DE yet.')
    expect(title(i, 'AMAZON')).not.toContain('scored in this response')
  })
})

describe('editing speed (2026-10-13) — a scope the server is checking again says Checking…, never its earlier verdict', () => {
  it('a pending channel verdict and a pending Shared verdict both read Checking…; a current one keeps its words', () => {
    const PENDING = '2026-10-14T08:00:00.000Z'
    const i = input({ marketplaces: xavia, market: 'DE', scope: 'master', locale: 'de', readiness: ready([
      { id: 'master', pct: 70, state: 'warn', pendingSince: PENDING },
      { id: 'AMAZON', pct: 48, state: 'blocked', pendingSince: PENDING },
      { id: 'EBAY', pct: null, state: 'blocked' },
    ]) })
    expect(menu(i)).toEqual(['Checking…', 'Checking…', 'Blocked · —', 'Not computed'])
  })
})

/** 2026-12-24 — the Owner: "every dot is red and nobody says why". The words are the server's; the bar adds one action. */
describe('the dot says how many, why and where, with one action', () => {
  const blocked = { summary: '1 of 21 products blocked: Brand is required by eBay Italy', headline: '1 of 21 products cannot go out.', details: ['The other 20 have no blocking problem.'],
    items: [{ productId: 'p7', sku: 'SKU-7', field: 'brand', label: 'Brand', text: 'Brand is empty. eBay Italy requires it.', imageUrl: 'https://img.test/7.jpg' }], more: 0,
    show: { aliasId: null, rows: [{ productId: 'p7', fields: ['brand'] }] } }
  const absent = { summary: 'Not listed yet', headline: 'Not listed on Amazon Italy yet.', details: ['Still to fill: Title.'], items: [], more: 0, show: null }
  const it21 = (over: Partial<ScopeItemsInput> = {}) => input({ marketplaces: xavia, market: 'IT', scope: 'master', locale: 'it', readiness: ready([
    { id: 'master', pct: 100, state: 'ready', verdict: { summary: 'Ready', headline: 'All 21 products can go out.', details: [], items: [], more: 0, show: null } },
    { id: 'AMAZON', pct: null, state: 'absent', verdict: absent }, { id: 'EBAY', pct: 97, state: 'blocked', verdict: blocked },
  ]), ...over })

  it('the server\'s sentence is the row\'s text, with no percentage beside it; the Shared product stays hollow', () => {
    expect(menu(it21())).toEqual(['Each channel has its own dot', 'Not listed yet', '1 of 21 products blocked: Brand is required by eBay Italy', 'Not computed'])
    expect(item(it21(), 'master')?.readiness).toMatchObject({ state: 'absent' })
    expect(item(it21(), 'AMAZON')?.readiness).toMatchObject({ state: 'absent' })
  })
  it('the card: the product with its picture and reason, the others, and "Show the row" opens that scope in the language it was read in', () => {
    const shown: unknown[] = []
    const r = item(it21({ onShow: (...args) => { shown.push(args) } }), 'EBAY')?.readiness
    if (!r || r === 'loading') throw new Error('no answer')
    expect(r.detail).toMatchObject({ headline: '1 of 21 products cannot go out.', items: [{ title: 'SKU-7', text: 'Brand is empty. eBay Italy requires it.', imageUrl: 'https://img.test/7.jpg' }],
      notes: ['The other 20 have no blocking problem.'], action: { label: 'Show the row' } })
    r.detail!.action!.onSelect()
    expect(shown).toEqual([['EBAY', blocked.show, 'it']])
  })
  it('several rows: the button counts them; more products than the card names are counted too', () => {
    const many = { ...blocked, more: 2, show: { aliasId: null, rows: ['a', 'b', 'c', 'd', 'e'].map(productId => ({ productId, fields: ['brand'] })) } }
    const r = item(it21({ onShow: () => {}, readiness: ready([{ id: 'EBAY', pct: null, state: 'blocked', verdict: many }]) }), 'EBAY')?.readiness
    expect(r).toMatchObject({ detail: { action: { label: 'Show the 5 rows' }, notes: ['And 2 more products.', 'The other 20 have no blocking problem.'] } })
  })
  it('a language this market does not sell: its own language\'s words, and the card says which', () => {
    const i = input({ marketplaces: xavia, market: 'DE', scope: 'master', locale: 'it', onShow: () => {}, readiness: ready([
      { id: 'AMAZON', pct: null, state: 'notComputed', languages: [{ language: 'de', pct: 48, state: 'blocked', verdict: blocked }] }]) })
    expect(menu(i)[1]).toBe(blocked.summary)
    expect(title(i, 'AMAZON')).toContain('Shown in German: Italian is not sold on Amazon · DE.')
  })
  it('a market with two languages: the card adds the other language\'s answer (Publish sends both)', () => {
    const i = input({ marketplaces: xavia, market: 'BE', scope: 'AMAZON', locale: 'fr', readiness: ready([
      { id: 'AMAZON', pct: 100, state: 'ready', verdict: { summary: 'Ready', headline: 'This product can go out.', details: [], items: [], more: 0, show: null },
        languages: [{ language: 'fr', pct: 100, state: 'ready' }, { language: 'nl', pct: 80, state: 'warn', verdict: { summary: 'Will publish with 1 warning', headline: '', details: [], items: [], more: 0, show: null } }] }]) })
    expect(title(i, 'AMAZON')).toBe('This product can go out. Dutch: Will publish with 1 warning.')
  })
  it('🔴 a place is not green while another of its languages is blocked: that language gives the answer and its rows', () => {
    const shown: unknown[] = []
    const show = { aliasId: null, rows: [{ productId: 'p1', fields: ['title'] }] }
    const at = (nl: string) => input({ marketplaces: xavia, market: 'BE', scope: 'AMAZON', locale: 'fr', onShow: (...args) => shown.push(args), readiness: ready([
      { id: 'AMAZON', pct: 100, state: 'ready', verdict: { summary: 'Ready', headline: 'All 13 products can go out.', details: [], items: [], more: 0, show: null },
        languages: [{ language: 'fr', pct: 100, state: 'ready' }, { language: nl, pct: 80, state: 'blocked', verdict: { summary: 'All 13 products blocked', headline: 'None of the 13 products can go out.', details: [], items: [], more: 0, show } }] }]) })
    const dot = item(at('nl'), 'AMAZON')?.readiness
    expect(dot).toMatchObject({ state: 'blocked', summary: 'Dutch: All 13 products blocked' })
    expect(title(at('nl'), 'AMAZON')).toContain('Publish sends all languages of Amazon · BE together, and Dutch cannot go out.')
    if (dot && dot !== 'loading') dot.detail!.action!.onSelect()
    expect(shown).toEqual([['AMAZON', show, 'nl']])
    // A language that the market does not sell (any more) holds nothing back.
    expect(item(at('de'), 'AMAZON')?.readiness).toMatchObject({ state: 'ready', summary: 'Ready' })
  })
  it('fault 10: a check that could not run again never keeps the old colour; it says since when, and tries again', () => {
    let retried = 0
    const at = new Date(2026, 11, 24, 14, 5).getTime()
    const base = it21().readiness
    if (base.status !== 'ready') throw new Error('not ready')
    const i = it21({ readiness: { ...base, at, refreshError: 'Readiness request failed (502).' }, onRetry: () => { retried += 1 } })
    expect(menu(i)).toEqual(['Not checked since 14:05', 'Not checked since 14:05', 'Not checked since 14:05', 'Not computed'])
    const r = item(i, 'EBAY')?.readiness
    expect(r).toMatchObject({ state: 'notComputed', detail: { action: { label: 'Try again' } } })
    if (r && r !== 'loading') r.detail!.action!.onSelect()
    expect(retried).toBe(1)
    expect(title(i, 'EBAY')).toContain('Readiness request failed (502).')
  })
  it('a save that failed says "Not saved" with the reason, not "Blocked"', () => {
    const i = it21({ scope: 'EBAY', save: { kind: 'error', message: 'The value is too long.' } as ScopeItemsInput['save'] })
    expect(menu(i)[2]).toBe('Not saved')
    expect(title(i, 'EBAY')).toBe('The value is too long.')
  })
  it('a channel without markets has one dot, whatever market is open; a channel that is not in this market has none', () => {
    expect([dotMarket({ markets: ['GLOBAL'] }, 'IT'), dotMarket({ markets: ['IT', 'DE'] }, 'IT'), dotMarket({ markets: ['DE'] }, 'IT'), dotMarket({ markets: [] }, 'IT'), dotMarket({ markets: ['GLOBAL'] }, null)])
      .toEqual(['GLOBAL', 'IT', null, null, null])
  })
})
