import { describe, expect, it } from 'vitest'
import type { MarketplaceLite } from '@/app/products/[id]/edit/_studio/types'
import { deriveScopeOptions } from '@/app/products/[id]/edit/_studio/scopes'
import { DEFAULT_BULK_OPS_QUERY, type BulkOpsQuery } from './bulkOpsQuery'
import {
  SHARED_SCOPE_ID, accountChoices, accountInUse, activeScopeId, bulkScopeItems, languageChoices, marketChoices, reconnectNote, scopeLocale,
  withAccount, withLanguage, withMarket, withScope, type ScopeWorld,
} from './bulkOpsScope'

const connected = { state: 'connected' } as never
const expired = { state: 'connected', authStatus: 'expired' } as never
const disconnected = { state: 'not-connected' } as never
const market = (channel: string, code: string, languages: string[], extra: Partial<MarketplaceLite> = {}): MarketplaceLite =>
  ({ id: `${channel}-${code}`, channel, code, name: code, language: languages[0], languages, ...extra })
const marketplaces: MarketplaceLite[] = [
  market('AMAZON', 'IT', ['it'], { accounts: [{ id: 'amz', label: 'Main', primary: true, health: connected }], connectionHealth: connected }),
  market('AMAZON', 'BE', ['nl', 'fr'], { accounts: [{ id: 'amz', label: 'Main', primary: true, health: connected }], connectionHealth: connected }),
  market('EBAY', 'IT', ['it'], { accounts: [{ id: 'e1', label: 'shop-a', primary: true, health: expired }, { id: 'e2', label: 'shop-b', primary: false, health: connected }], connectionHealth: connected }),
  market('ETSY', 'GLOBAL', ['en'], { accounts: [{ id: 'et', label: 'etsy', primary: true, health: disconnected }], connectionHealth: disconnected }),
]
const world: ScopeWorld = { marketplaces, options: deriveScopeOptions(marketplaces, 'it'), primaryLanguage: 'it' }
const channelQuery = (channel: string, mkt: string, accountId: string | null = null): BulkOpsQuery => ({ ...DEFAULT_BULK_OPS_QUERY, scope: { kind: 'channel', channel, market: mkt, accountId } })

describe('the Editing bar (plan §3.2)', () => {
  it('Shared product, then each channel; a disconnected channel is held with the reason, one that needs reconnecting is not', () => {
    const items = bulkScopeItems(world)
    expect(items[0]).toEqual({ id: SHARED_SCOPE_ID, label: 'Shared product' })
    const etsy = items.find((i) => i.id === 'ETSY')!
    expect(etsy.disabled).toBe(true)
    expect(etsy.disabledReason).toMatch(/disconnected/)
    expect(items.find((i) => i.id === 'EBAY')!.disabled).toBe(false)
    expect(activeScopeId(DEFAULT_BULK_OPS_QUERY)).toBe(SHARED_SCOPE_ID)
    expect(activeScopeId(channelQuery('EBAY', 'IT'))).toBe('EBAY')
  })

  it('a channel lands on the market in use when it sells there, else its first; the Shared-only filters are dropped', () => {
    const shared: BulkOpsQuery = { ...DEFAULT_BULK_OPS_QUERY, market: 'IT', page: 3, missing: true, noBase: true, listedOn: ['EBAY:IT'], brands: ['A'] }
    const next = withScope(shared, 'AMAZON', world)
    expect(next.scope).toEqual({ kind: 'channel', channel: 'AMAZON', market: 'IT', accountId: null })
    expect(next).toMatchObject({ page: 1, missing: false, noBase: false, listedOn: [], brands: ['A'] })
    expect(withScope({ ...shared, market: 'DE' }, 'AMAZON', world).scope).toMatchObject({ market: 'BE' })
    // Back to Shared: the channel's own filter goes.
    expect(withScope({ ...channelQuery('EBAY', 'IT'), listed: 'no' }, SHARED_SCOPE_ID, world)).toMatchObject({ scope: { kind: 'master' }, listed: null, page: 1 })
    expect(withScope(channelQuery('EBAY', 'IT'), 'NOPE', world)).toEqual(channelQuery('EBAY', 'IT'))
  })

  it('market, account and language changes start on page 1; a new market goes back to the primary account', () => {
    expect(withMarket({ ...channelQuery('AMAZON', 'IT', 'x'), page: 4 }, 'BE')).toMatchObject({ scope: { market: 'BE', accountId: null }, page: 1 })
    expect(withAccount(channelQuery('EBAY', 'IT'), 'e2').scope).toMatchObject({ accountId: 'e2' })
    expect(withLanguage({ ...DEFAULT_BULK_OPS_QUERY, page: 2 }, 'fr')).toMatchObject({ locale: 'fr', page: 1 })
  })

  it('the Account list shows the studio words; the account in use is the chosen one, else the primary', () => {
    expect(accountChoices(world, 'EBAY', 'IT')).toEqual([
      { value: 'e1', label: 'shop-a · primary · needs reconnecting' },
      { value: 'e2', label: 'shop-b' },
    ])
    expect(accountInUse(world, 'EBAY', 'IT', null)).toBe('e1')
    expect(accountInUse(world, 'EBAY', 'IT', 'e2')).toBe('e2')
    expect(accountInUse(world, 'EBAY', 'IT', 'gone')).toBe('e1')
  })

  it('a one-language market names its language; Language shows only for 2+ languages (Shared marks the source)', () => {
    const amazon = marketChoices(world, 'AMAZON')
    expect(amazon.find((m) => m.value === 'IT')!.label).toMatch(/· Italian$/)
    expect(amazon.find((m) => m.value === 'BE')!.label).not.toMatch(/·.*Dutch/)
    expect(languageChoices(world, channelQuery('AMAZON', 'BE')).map((l) => l.value)).toEqual(['nl', 'fr'])
    expect(languageChoices(world, channelQuery('AMAZON', 'IT'))).toHaveLength(1)
    expect(languageChoices(world, DEFAULT_BULK_OPS_QUERY).find((l) => l.value === 'it')!.label).toMatch(/· source$/)
  })

  it('the language a scope reads: the address while the scope takes it, else the market first (Shared: the source)', () => {
    expect(scopeLocale(world, { ...channelQuery('AMAZON', 'BE'), locale: 'fr' })).toBe('fr')
    expect(scopeLocale(world, { ...channelQuery('AMAZON', 'BE'), locale: 'it' })).toBe('nl')
    expect(scopeLocale(world, DEFAULT_BULK_OPS_QUERY)).toBe('it')
    expect(scopeLocale(world, { ...DEFAULT_BULK_OPS_QUERY, locale: 'zz' })).toBe('it')
  })

  it('the account in use needs reconnecting: the studio sentence, above the sheet', () => {
    expect(reconnectNote(world, channelQuery('EBAY', 'IT'))).toMatch(/^Reconnect shop-a in Settings → Channels/)
    expect(reconnectNote(world, channelQuery('EBAY', 'IT', 'e2'))).toBeNull()
    expect(reconnectNote(world, DEFAULT_BULK_OPS_QUERY)).toBeNull()
  })
})
