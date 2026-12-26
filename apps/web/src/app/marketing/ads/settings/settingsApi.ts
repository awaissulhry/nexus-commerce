/** The writes of Ads settings that no other page has a client for. Each goes to the route that always saved it. */
import type { AdsTakeAnswer } from '@nexus/shared/ads-settings'
import { getBackendUrl } from '@/lib/backend-url'
import { commandKeyFor, sendCommand } from '@/lib/command-key'
import { serverWords } from '../_shared/serverWords'

export async function call<T = unknown>(method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown): Promise<T> {
  const r = await fetch(`${getBackendUrl()}/api${path}`, { method, cache: 'no-store', ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) }), out = (await r.json().catch(() => null)) as (T & { error?: unknown; message?: unknown }) | null
  if (!r.ok) throw new Error(serverWords(out?.message ?? out?.error, { status: r.status }))
  return out as T
}
/** The older highest and lowest bid of a market, once the new place holds them. */
export const dropOldLimit = async (market: string): Promise<void> => { await call('DELETE', `/advertising/bid-policies?${new URLSearchParams({ grain: 'MARKET', scopeId: market })}`) }
export interface RaiseBody { grain: string; scopeId: string; label: string; dailyCapCents: number | null; enabled?: boolean }
export const saveRaise = (b: RaiseBody) => call('PUT', '/advertising/spend-ceilings', b)
export const dropRaise = (c: { grain: string; scopeId: string }) => call('DELETE', `/advertising/spend-ceilings?${new URLSearchParams({ grain: c.grain, scopeId: c.scopeId })}`)

// ── the doors of a market (Amazon) ───────────────────────────────────────

const CONNECTION = '/advertising/connection'
export async function setReading(profileId: string, on: boolean): Promise<void> {
  const { response, body } = await sendCommand<{ message?: string; error?: string }>(commandKeyFor(`ads-read:${profileId}`), `${getBackendUrl()}/api/advertising/connection/set-active`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ profileId, isActive: on }) })
  if (!response.ok) throw new Error(serverWords(body?.message ?? body?.error, { status: response.status }))
}
/** Nexus only plays the shop there (true), or works for real. Into the test mode takes the permission to change away as well. */
export const setTestMode = (profileId: string, on: boolean) => call('POST', `${CONNECTION}/set-mode`, { profileId, mode: on ? 'sandbox' : 'production' })
export const closeMarket = (profileId: string) => call('POST', `${CONNECTION}/disable-writes`, { profileId })
/** The server gives a key for one minute, and opens only with it. */
export async function openMarket(profileId: string): Promise<void> {
  const { confirmationToken } = await call<{ confirmationToken: string }>('POST', `${CONNECTION}/preview-writes`, { profileId })
  await call('POST', `${CONNECTION}/enable-writes`, { confirmationToken })
}
export const letInAll = (marketplace: string, on: boolean) => call<{ count: number }>('POST', '/advertising/campaigns/live-writes/bulk', { marketplace, enabled: on })
export const dropAccount = (profileId: string) => call('DELETE', `/advertising/connections/${encodeURIComponent(profileId)}`)
export const testLogin = (profileId: string, region: string) => call<{ ok: boolean; mode: string; profileCount: number; error: string | null }>('POST', '/advertising/ads-connection/test', { profileId, region })

// ── trust: the same here and at the shops ──────────────────────────────────

export const compareNow = () => call<{ started: boolean }>('POST', '/advertising/ads-settings/compare')
export const takeTheirs = (items: ReadonlyArray<{ id: string; seen: string | null }>) => call<AdsTakeAnswer>('POST', '/advertising/ads-settings/take', { items })
export const takeBack = (ids: readonly string[]) => call<AdsTakeAnswer>('POST', '/advertising/ads-settings/take-back', { ids })
/** eBay: keep the value of eBay as the right one (`accept`: only Nexus changes), or send ours again (`reapply`: it goes to eBay at once). */
export const settleEbay = (d: { campaignId: string; kind: string; listingId: string | null }, action: 'accept' | 'reapply') => call('POST', '/ebay-ads/reconciliation/repair', { campaignId: d.campaignId, kind: d.kind, listingId: d.listingId, action })
