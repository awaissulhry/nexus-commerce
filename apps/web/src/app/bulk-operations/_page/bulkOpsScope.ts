/**
 * Bulk operations › Edit in bulk — the "Editing" bar's rules (plan §3.2, P1 §2.2, board "Amazon IT"): Shared product or
 * one channel × market × account at a time, and the content language. The studio's own rules and words (`StudioBar.tsx`,
 * `scopeItems.ts`, `scopes.ts`), read from the same `GET /api/marketplaces/grouped`; no readiness on the items (it is per
 * product in the studio; the tiles carry the counts here).
 *
 * Pure: the tests import it in Node. `BulkOpsScopeBar.tsx` draws it with the DS `ScopeBar` and `Listbox`.
 */
import type { ScopeBarItem } from '@/design-system/patterns'
import { connectionScopePolicy } from '@/app/products/[id]/edit/_studio/presence/connection'
import { primaryStudioAccount } from '@/app/products/[id]/edit/_studio/accountScope'
import { languageLabel, localeForMarketChange, scopeLanguages } from '@/app/products/[id]/edit/_studio/scopes'
import type { MarketplaceLite, StudioScopeOptions } from '@/app/products/[id]/edit/_studio/types'
import { SHARED_SCOPE_LABEL } from '../_sheet/catalogueSheetModel'
import type { BulkOpsQuery } from './bulkOpsQuery'

/** The Shared product's item id on the bar (the studio's `MASTER_SCOPE`). */
export const SHARED_SCOPE_ID = 'master'

/** What the bar reads: the business's markets (with their accounts and languages), as the studio derives them. */
export interface ScopeWorld {
  marketplaces: MarketplaceLite[]
  options: StudioScopeOptions
  /** The business's source language (the Shared product's own). */
  primaryLanguage: string | null
}

export interface Choice { value: string; label: string }

/** Shared product, then each channel the business sells on. A channel whose account is disconnected is held with the reason. */
export function bulkScopeItems(world: ScopeWorld): ScopeBarItem[] {
  return [
    { id: SHARED_SCOPE_ID, label: SHARED_SCOPE_LABEL },
    ...world.options.channels.map((c) => {
      const policy = connectionScopePolicy(c.health, c.label, false)
      return { id: c.id, label: c.label, disabled: policy.disabled, ...(policy.disabledReason ? { disabledReason: policy.disabledReason } : {}) }
    }),
  ]
}

/** The bar's active item for a query. */
export const activeScopeId = (query: BulkOpsQuery) => (query.scope.kind === 'channel' ? query.scope.channel : SHARED_SCOPE_ID)

const marketplaceOf = (world: ScopeWorld, channel: string, market: string) => world.marketplaces.find((m) => m.channel === channel && m.code === market)

/** The channel's accounts on this market (the Account list shows only when there are 2 or more). */
export function channelAccounts(world: ScopeWorld, channel: string, market: string): NonNullable<MarketplaceLite['accounts']> {
  return marketplaceOf(world, channel, market)?.accounts ?? []
}

/** The Account list's choices: "name · primary · needs reconnecting", the studio's words. */
export function accountChoices(world: ScopeWorld, channel: string, market: string): Choice[] {
  return channelAccounts(world, channel, market).map((a) => ({
    value: a.id,
    label: a.label + (a.primary ? ' · primary' : '') + (connectionScopePolicy(a.health, channel, false).needsReconnect ? ' · needs reconnecting' : ''),
  }))
}

/** The account a channel view works on: the address's, else the channel's primary on this market (the API's own default). */
export function accountInUse(world: ScopeWorld, channel: string, market: string, accountId: string | null): string | null {
  const accounts = channelAccounts(world, channel, market)
  return accounts.find((a) => a.id === accountId)?.id ?? primaryStudioAccount(accounts)?.id ?? null
}

/** The Market list's choices for a channel: a one-language market names its language ("IT · Italy · Italian"). */
export function marketChoices(world: ScopeWorld, channel: string): Choice[] {
  return world.options.markets.filter((m) => m.channels.includes(channel)).map((m) => {
    const only = scopeLanguages(channel, m.code, world.marketplaces, null)
    return { value: m.code, label: m.label + (only.length === 1 ? ` · ${languageLabel(only[0])}` : '') }
  })
}

/**
 * The languages the scope can show: on the Shared product every language the business sells in (the source marked
 * "· source"); on a channel the market's own. The bar draws one "Language" list only when there are 2 or more (a
 * one-language market names its language in the Market list instead).
 */
export function languageChoices(world: ScopeWorld, query: BulkOpsQuery): Choice[] {
  if (query.scope.kind === 'channel') return scopeLanguages(query.scope.channel, query.scope.market, world.marketplaces, null).map((code) => ({ value: code, label: languageLabel(code) }))
  return world.options.locales.map((l) => ({ value: l.code, label: `${languageLabel(l.code)}${l.code === world.primaryLanguage ? ' · source' : ''}` }))
}

/** The content language a scope reads: the address's while the scope accepts it, else the market's first (Shared: the source). */
export function scopeLocale(world: ScopeWorld, query: BulkOpsQuery): string | null {
  if (query.scope.kind === 'channel') return localeForMarketChange(query.scope.channel, query.scope.market, query.locale, world.marketplaces)
  const all = world.options.locales.map((l) => l.code)
  return query.locale && (all.length === 0 || all.includes(query.locale)) ? query.locale : world.primaryLanguage
}

/**
 * The account in use needs reconnecting (it still reads and saves in Nexus; sends wait): the studio's sentence, shown
 * above the sheet. A disconnected account holds the channel's item instead.
 */
export function reconnectNote(world: ScopeWorld, query: BulkOpsQuery): string | null {
  if (query.scope.kind !== 'channel') return null
  const { channel, market } = query.scope
  const id = accountInUse(world, channel, market, query.scope.accountId)
  const account = channelAccounts(world, channel, market).find((a) => a.id === id)
  const health = account?.health ?? marketplaceOf(world, channel, market)?.connectionHealth
  const policy = connectionScopePolicy(health, world.options.channels.find((c) => c.id === channel)?.label ?? channel, false, account?.label)
  return policy.needsReconnect ? policy.note : null
}

/** The filters a channel view cannot take (the read refuses them there), and the one only a channel view takes. */
const SHARED_ONLY = { missing: false, noBase: false, listedOn: [] as string[] }

/**
 * A press on the bar's item: Shared product, or a channel on the market in use when the channel sells there (else its
 * first market), on its primary account. A new scope is a new sheet on page 1; the filters it cannot take are dropped.
 */
export function withScope(query: BulkOpsQuery, id: string, world: ScopeWorld): BulkOpsQuery {
  if (id === SHARED_SCOPE_ID) return query.scope.kind === 'master' ? query : { ...query, scope: { kind: 'master' }, listed: null, page: 1 }
  const channel = world.options.channels.find((c) => c.id === id)
  if (!channel || (query.scope.kind === 'channel' && query.scope.channel === id)) return query
  const current = query.scope.kind === 'channel' ? query.scope.market : query.market
  const market = current && channel.markets.includes(current) ? current : channel.markets[0]
  if (!market) return query
  return { ...query, ...SHARED_ONLY, scope: { kind: 'channel', channel: channel.id, market, accountId: null }, page: 1 }
}

/** Another market of the same channel (its primary account; the language kept while the new market accepts it). */
export function withMarket(query: BulkOpsQuery, market: string): BulkOpsQuery {
  if (query.scope.kind !== 'channel' || query.scope.market === market) return query
  return { ...query, scope: { ...query.scope, market, accountId: null }, page: 1 }
}

/** Another account of the channel on this market. */
export function withAccount(query: BulkOpsQuery, accountId: string): BulkOpsQuery {
  if (query.scope.kind !== 'channel' || query.scope.accountId === accountId) return query
  return { ...query, scope: { ...query.scope, accountId }, page: 1 }
}

/** Another content language (one at a time: the read takes one language). */
export function withLanguage(query: BulkOpsQuery, locale: string): BulkOpsQuery {
  return query.locale === locale ? query : { ...query, locale, page: 1 }
}
