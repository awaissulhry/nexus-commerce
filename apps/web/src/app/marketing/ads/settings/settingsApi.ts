/** The writes of Ads settings that no other page has a client for. Each goes to the route that always saved it. */
import { getBackendUrl } from '@/lib/backend-url'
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
