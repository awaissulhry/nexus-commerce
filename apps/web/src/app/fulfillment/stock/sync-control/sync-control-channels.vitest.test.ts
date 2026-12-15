/**
 * 2026-10-01 — Etsy joins the stock cascade, so Sync Control offers it where it offers Amazon, eBay and Shopify: the
 * channel filter and the new-policy editor. Etsy sells in one market (GLOBAL), so an Etsy policy is for All markets
 * only. The list must follow the API's (sync-control-core.ts), less WooCommerce, which has no stock writer.
 *
 * ISR v2 ST-19: the old page is gone. The channel filter lives in ../_sync/SyncScreen.tsx, the new-policy editor in
 * ../_sync/SyncRoutes.tsx (Routes & policies tab), its market choices in ../_sync/syncRulesModel.ts `policyMarketChoices`.
 */
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { QUANTITY_CHANNELS, marketFilterOptions, marketLabel } from './sync-control-shared'
import { policyMarketChoices } from '../_sync/syncRulesModel'

const DIR = dirname(fileURLToPath(import.meta.url))
const REPO = resolve(DIR, '../../../../../../..')
const read = (rel: string) => readFileSync(join(DIR, rel), 'utf8')

describe('the channels Sync Control offers for quantity control', () => {
  it('are Amazon, eBay, Shopify and Etsy, in that order, with their display names', () => {
    expect(QUANTITY_CHANNELS).toEqual([
      { value: 'AMAZON', label: 'Amazon' }, { value: 'EBAY', label: 'eBay' }, { value: 'SHOPIFY', label: 'Shopify' }, { value: 'ETSY', label: 'Etsy' },
    ])
  })

  it('follow the API: its Sync Control channels, less WooCommerce (no stock writer)', () => {
    const core = readFileSync(join(REPO, 'apps/api/src/services/sync-control-core.ts'), 'utf8')
    const known = core.match(/export const KNOWN_CHANNELS = \[([^\]]*)\] as const/)
    expect(known, 'KNOWN_CHANNELS not found in sync-control-core.ts').toBeTruthy()
    const api = [...known![1].matchAll(/'([A-Z]+)'/g)].map((m) => m[1]).filter((c) => c !== 'WOOCOMMERCE')
    expect(QUANTITY_CHANNELS.map((c) => c.value).sort()).toEqual(api.sort())
  })

  it('the channel filter and the policy editor both use that one list (no list of their own)', () => {
    const screen = read('../_sync/SyncScreen.tsx')
    const routes = read('../_sync/SyncRoutes.tsx')
    expect(screen).toMatch(/options: \[\.\.\.QUANTITY_CHANNELS\]/)
    expect(routes).toMatch(/ariaLabel="Policy channel" value=\{polChannel\} options=\{\[\.\.\.QUANTITY_CHANNELS\]\}/)
    expect((screen + routes).match(/\[\.\.\.QUANTITY_CHANNELS\]/g)?.length).toBe(2)
    expect(screen + routes).not.toMatch(/\{ value: 'SHOPIFY', label: 'Shopify' \}/)
    // The market list follows the chosen channel.
    expect(routes).toMatch(/policyMarketChoices\(polChannel, allRows\)/)
    expect(routes).toMatch(/ariaLabel="Policy market" value=\{polMarket\} onChange=\{setPolMarket\} options=\{marketChoices\}/)
  })
})

describe('the market of a new channel policy', () => {
  it('Etsy: All markets only — an Etsy policy for one country would never match an Etsy listing', () => {
    expect(policyMarketChoices('ETSY', [])).toEqual([{ value: '*', label: 'All markets' }])
    expect(policyMarketChoices('ETSY', [{ channel: 'ETSY', marketplace: 'IT' }])).toEqual([{ value: '*', label: 'All markets' }])
  })

  it('Amazon, eBay and Shopify keep All markets plus IT, DE, FR and ES, as before', () => {
    for (const channel of ['AMAZON', 'EBAY', 'SHOPIFY']) {
      expect(policyMarketChoices(channel, []).map((o) => o.value), channel).toEqual(['*', 'IT', 'DE', 'FR', 'ES'])
    }
  })

  it('switching the channel to Etsy moves a chosen country back to All markets; a market the channel offers is kept', () => {
    // The editor's channel change: keep the market when the new channel offers it, else All markets.
    const routes = read('../_sync/SyncRoutes.tsx')
    expect(routes).toMatch(/setPolMarket\(\(m\) => \(policyMarketChoices\(channel, allRows\)\.some\(\(o\) => o\.value === m\) \? m : '\*'\)\)/)
    const marketFor = (channel: string, market: string) => (policyMarketChoices(channel, []).some((o) => o.value === market) ? market : '*')
    expect(marketFor('ETSY', 'IT')).toBe('*')
    expect(marketFor('ETSY', '*')).toBe('*')
    expect(marketFor('AMAZON', 'IT')).toBe('IT')
    expect(marketFor('EBAY', 'DE')).toBe('DE')
  })
})

describe('the Market filter offers every market the rows are on', () => {
  it('GLOBAL (Shopify, Etsy) is offered, named plainly, and DEFAULT when rows still use it', () => {
    expect(marketFilterOptions(['GLOBAL', 'IT', 'DEFAULT', 'DE'])).toEqual([
      { value: 'IT', label: 'IT' }, { value: 'DE', label: 'DE' }, { value: 'GLOBAL', label: 'Global (Shopify, Etsy)' }, { value: 'DEFAULT', label: 'DEFAULT' },
    ])
    expect(marketLabel('GLOBAL')).toBe('Global (Shopify, Etsy)')
  })

  it('countries first in the usual order, any other market A–Z, then GLOBAL and DEFAULT; no duplicates', () => {
    expect(marketFilterOptions(['DEFAULT', 'UK', 'ES', 'GLOBAL', 'FR', 'SE', 'IT', 'DE', 'it']).map((o) => o.value))
      .toEqual(['IT', 'DE', 'FR', 'ES', 'SE', 'UK', 'GLOBAL', 'DEFAULT'])
  })

  it('a market still selected stays offered, even before the overview has answered', () => {
    expect(marketFilterOptions([], ['GLOBAL']).map((o) => o.value)).toEqual(['GLOBAL'])
    expect(marketFilterOptions(['IT'], ['GLOBAL']).map((o) => o.value)).toEqual(['IT', 'GLOBAL'])
  })

  it('the page takes the options from the overview\'s markets, not from a list of its own', () => {
    const src = read('../_sync/SyncScreen.tsx')
    expect(src).toMatch(/options: marketFilterOptions\(overview\.data\?\.markets \?\? \[\], state\.markets\)/)
    expect(src).not.toMatch(/\['IT', 'DE', 'FR', 'ES', 'DEFAULT'\]/)
  })

  it('the API sends those markets with the overview', () => {
    const route = readFileSync(join(REPO, 'apps/api/src/routes/sync-control.routes.ts'), 'utf8')
    expect(route).toMatch(/markets: rowMarkets\(rows\)/)
  })
})
