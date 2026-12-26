'use client'

/** What the makers read and keep: drafts and starts (`/api/advertising/makers/…`). The launches are in `useLaunch.ts`. */
import { getBackendUrl } from '@/lib/backend-url'
import type { AdsMaker, AdsMakerDraft, AdsStart, AdsStartDetail, AdsStartPart, AdsStartProgress } from '@nexus/shared/ads-makers'

export { useRead, type Read } from '../../rules-automation/_maker/api'

const at = (path: string) => `${getBackendUrl()}/api/advertising/${path}`
/** An answer that is not good says why, in the words of the server when it has some. */
async function ask<T>(method: string, path: string, body?: unknown, o: { keepalive?: boolean } = {}): Promise<T> {
  const r = await fetch(at(path), { method, cache: 'no-store', ...o, ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) })
  const j = (await r.json().catch(() => null)) as (T & { error?: string }) | null
  if (!r.ok || j == null) throw new Error(j?.error || `HTTP ${r.status}`)
  return j
}

export interface DraftToKeep { id?: string; maker: AdsMaker; title: string; market: string | null; step: string; body: object }
export const keepDraft = (d: DraftToKeep, o?: { keepalive?: boolean }): Promise<AdsMakerDraft> => ask('POST', 'makers/drafts', d, o)
export const readDraft = (id: string): Promise<AdsMakerDraft> => ask('GET', `makers/drafts/${encodeURIComponent(id)}`)
export const forgetDraft = (id: string): Promise<unknown> => ask('DELETE', `makers/drafts/${encodeURIComponent(id)}`)
export const DRAFTS = 'makers/drafts', STARTS = 'makers/starts'
export type Drafts = { items: AdsMakerDraft[] }
export type Starts = { items: AdsStart[] }
export const readStart = (id: string): Promise<AdsStartDetail> => ask('GET', `makers/starts/${encodeURIComponent(id)}`)
export const readProgress = async (key: string): Promise<AdsStartProgress | null> => (await ask<{ progress: AdsStartProgress | null }>('GET', `makers/starts/key/${encodeURIComponent(key)}`)).progress
export const sayParts = (id: string, parts: readonly AdsStartPart[]): Promise<unknown> => ask('PATCH', `makers/starts/${encodeURIComponent(id)}/parts`, { parts })
export const readBackAgain = <T,>(campaignIds: readonly string[]): Promise<T> => ask('POST', 'launches/verify', { campaignIds })
