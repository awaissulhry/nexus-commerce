/** The writes of Ads settings that no other page has a client for. Each goes to the route that always saved it. */
import type { AdsOlderAnswer, AdsTakeAnswer } from '@nexus/shared/ads-settings'
import { getBackendUrl } from '@/lib/backend-url'
import { commandKeyFor, sendCommand } from '@/lib/command-key'
import { serverWords } from '../_shared/serverWords'

export async function call<T = unknown>(method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown): Promise<T> {
  const r = await fetch(`${getBackendUrl()}/api${path}`, { method, cache: 'no-store', ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) }), out = (await r.json().catch(() => null)) as (T & { error?: unknown; message?: unknown }) | null
  if (!r.ok) throw new Error(serverWords(out?.message ?? out?.error, { status: r.status }))
  return out as T
}
interface OldLimit { grain: string; scopeId: string; label: string; minBidCents: number | null; maxBidCents: number | null; enabled: boolean; note: string | null }
export interface OldLimitGone { /** Why it could not be taken away; null: it went. */ failed: string | null; /** Writes it again, all of the line as it was. Also after a failure: an answer that was lost says nothing about the limit. */ back: () => Promise<void> }
/** What moves when the older limit of a market goes and these cents stand in its new place. */
export const lookOlder = (market: string, next: { min: number | null; max: number | null }) => call<AdsOlderAnswer>('GET', `/advertising/ads-settings/older-limit?${new URLSearchParams({ market, ...(next.min === null ? {} : { min: String(next.min) }), ...(next.max === null ? {} : { max: String(next.max) }) })}`)
/** Takes the older highest and lowest bid of a market away, once the new place holds them. `understood`: the person ticked that bids can go higher; the server asks for it, and for the right. */
export async function dropOldLimit(market: string, understood: boolean): Promise<OldLimitGone> {
  const { policies } = await call<{ policies: OldLimit[] }>('GET', '/advertising/bid-policies'), was = policies.find((p) => p.grain === 'MARKET' && p.scopeId === market)
  if (!was) return { failed: null, back: async () => {} }
  const { grain, scopeId, label, minBidCents, maxBidCents, enabled, note } = was
  const back = async () => { await call('PUT', '/advertising/bid-policies', { grain, scopeId, label, minBidCents, maxBidCents, enabled, note }) }
  return call('POST', '/advertising/ads-settings/older-limit/drop', { market, understood }).then(() => ({ failed: null, back }), (e: unknown) => ({ failed: e instanceof Error ? e.message : String(e), back }))
}
/**
 * Back to the numbers of before, never through a moment without a limit: first the older limit is written again, then the new one goes. Is the
 * first refused, the second is not even asked.
 */
export async function backWithOld<T>(old: (() => Promise<void>) | null, undo: () => Promise<T>): Promise<T> {
  if (old) try { await old() } catch (e) { throw new Error(`The older limit could not be written again, so nothing was taken back. ${e instanceof Error ? e.message : ''}`.trim()) }
  return undo()
}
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
