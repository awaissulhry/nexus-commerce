'use client'

/** Reads for the picker of products: the search of one market, the variations of a family, Amazon's word, the kept sets. */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { getBackendUrl } from '@/lib/backend-url'
import { meant, MOST_TYPED, productOf, saidOf, typedLines, typedSays, type Family, type RawProduct, type Said, type WireSaid } from './products'
import type { Product } from './plans'

const api = () => getBackendUrl()
const json = async <T,>(url: string, init?: RequestInit): Promise<T> => { const r = await fetch(url, init); const j = (await r.json().catch(() => null)) as (T & { error?: string }) | null; if (!r.ok || j == null) throw new Error(j?.error || `HTTP ${r.status}`); return j }
interface Page { items?: RawProduct[]; total?: number; facets?: Record<string, Array<{ value: string }>> }
export const ROWS = 10
export const SORTS = [{ value: 'updated-desc', label: 'Changed last' }, { value: 'created-desc', label: 'Newest' }, { value: 'name-asc', label: 'Name A–Z' }, { value: 'name-desc', label: 'Name Z–A' }, { value: 'sku-asc', label: 'SKU A–Z' }, { value: 'sku-desc', label: 'SKU Z–A' }] as const

export interface Search { q: string; kind: string; status: string; sort: string; page: number }
export interface Products {
  list: Family[]; total: number
  state: 'reading' | 'ready' | 'notRead'
  again: () => void
  /** Every kind and state of the market, as they were before a filter was set. */
  kinds: string[]; states: string[]
  kids: Readonly<Record<string, Family[] | 'reading' | 'notRead'>>
  readKids: (id: string) => Promise<Family[]>
  said: (p: Product) => Said | null
  /** Amazon could not be asked: said over the list, never drawn as a yes. */
  askFailed: boolean
  typed: (text: string, marketWords: string) => Promise<{ found: Family[]; says: string }>
}

/** `market` '' = none picked: nothing is read. `extra`: products that are in the campaign already, so their word is known too. */
export function useProducts(market: string, s: Search, open: readonly string[], extra: readonly Product[]): Products {
  const scope = market ? `AMAZON_${market}` : ''
  const url = useCallback((q: string) => `${api()}/api/products/search?advertisableOn=${encodeURIComponent(scope)}&${q}`, [scope])
  const [page, setPage] = useState<{ of: string; list: Family[]; total: number; state: Products['state'] }>({ of: '', list: [], total: 0, state: 'reading' })
  const [facets, setFacets] = useState<{ of: string; kinds: string[]; states: string[] }>({ of: '', kinds: [], states: [] })
  const [kids, setKids] = useState<Record<string, Family[] | 'reading' | 'notRead'>>({}), [round, setRound] = useState(0)
  const query = [`search=${encodeURIComponent(s.q.trim())}`, `page=${s.page}`, `limit=${ROWS}`, `sort=${encodeURIComponent(s.sort)}`, s.kind && `productTypes=${encodeURIComponent(s.kind)}`, s.status && `status=${encodeURIComponent(s.status)}`].filter(Boolean).join('&'), key = `${scope}|${query}`

  useEffect(() => { setKids({}) }, [scope])
  useEffect(() => {
    if (!scope) return
    const stop = new AbortController()
    const t = setTimeout(() => {
      setPage((p) => ({ ...p, state: p.state === 'ready' && p.of.startsWith(`${scope}|`) ? 'ready' : 'reading' }))
      json<Page>(url(query), { signal: stop.signal }).then((j) => {
        setPage({ of: key, list: (j.items ?? []).map(productOf), total: Number(j.total ?? 0), state: 'ready' })
        // With a filter on, the answer names only the values that are left: the whole list is kept from the read without one.
        if (j.facets && !s.kind && !s.status) setFacets({ of: scope, kinds: (j.facets.productType ?? []).map((x) => x.value).sort(), states: (j.facets.status ?? []).map((x) => x.value).sort() })
      }).catch(() => { if (!stop.signal.aborted) setPage({ of: key, list: [], total: 0, state: 'notRead' }) })
    }, s.q ? 280 : 0)
    return () => { clearTimeout(t); stop.abort() }
    // `key` holds everything the request says.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, round])

  const held = useRef(kids); held.current = kids
  const readKids = useCallback(async (id: string): Promise<Family[]> => {
    const have = held.current[id]
    if (Array.isArray(have)) return have
    setKids((k) => ({ ...k, [id]: 'reading' }))
    try {
      // The market is asked too: a family can be listed in part.
      const all = ((await json<Page>(url(`parentId=${encodeURIComponent(id)}&limit=500`))).items ?? []).map(productOf)
      setKids((k) => ({ ...k, [id]: all })); return all
    } catch { setKids((k) => ({ ...k, [id]: 'notRead' })); return [] }
  }, [url])

  // Amazon's word: single products of the page, variations of an open family, and what is in already. Each number once.
  const [said, setSaid] = useState<{ of: string; by: Record<string, WireSaid> }>({ of: '', by: {} }), [asking, setAsking] = useState(false), [failed, setFailed] = useState(false)
  const asked = useRef<{ of: string; set: Set<string> }>({ of: '', set: new Set() })
  const wanted = useMemo(() => {
    const out = new Set<string>(), put = (p: Product) => { if (p.asin) out.add(p.asin.toUpperCase()) }
    for (const p of page.list) if (!p.variations) put(p)
    for (const id of open) { const k = kids[id]; if (Array.isArray(k)) k.forEach(put) }
    extra.forEach(put)
    return [...out].sort().join(',')
  }, [page.list, open, kids, extra])
  useEffect(() => {
    if (!market) return
    if (asked.current.of !== market) { asked.current = { of: market, set: new Set() }; setSaid({ of: market, by: {} }); setFailed(false) }
    const missing = wanted.split(',').filter((a) => a && !asked.current.set.has(a))
    if (!missing.length) return
    missing.forEach((a) => asked.current.set.add(a)); setAsking(true)
    const at = market
    void Promise.all(Array.from({ length: Math.ceil(missing.length / 150) }, (_, i) => missing.slice(i * 150, (i + 1) * 150)).map((part) =>
      json<{ items?: Record<string, WireSaid>; degraded?: boolean }>(`${api()}/api/advertising/eligibility?marketplace=${encodeURIComponent(at)}&adType=sp&asins=${encodeURIComponent(part.join(','))}`)
        .then((j) => { if (asked.current.of === at) { setSaid((x) => ({ of: at, by: { ...(x.of === at ? x.by : {}), ...(j.items ?? {}) } })); setFailed(!!j.degraded) } })
        .catch(() => { if (asked.current.of === at) setFailed(true) }))).finally(() => { if (asked.current.of === at) setAsking(false) })
  }, [market, wanted])
  const by = said.of === market ? said.by : {}

  const typed = useCallback(async (text: string, marketWords: string) => {
    const lines = typedLines(text), some = lines.slice(0, MOST_TYPED)
    const hits = await Promise.all(some.map((l) => json<Page>(url(`search=${encodeURIComponent(l)}&includeChildren=1&limit=25`)).then((j) => meant(l, (j.items ?? []).map(productOf)))))
    const found = hits.filter((p): p is Family => !!p)
    return { found, says: typedSays(found.length, some.filter((_, i) => !hits[i]), lines.length - some.length, marketWords) }
  }, [url])

  const here = page.of.startsWith(`${scope}|`)
  return {
    list: here ? page.list : [], total: here ? page.total : 0, state: !scope ? 'ready' : here ? page.state : page.state === 'notRead' ? 'notRead' : 'reading', again: () => setRound((n) => n + 1),
    kinds: facets.of === scope ? facets.kinds : [], states: facets.of === scope ? facets.states : [], kids, readKids,
    said: (p) => saidOf(p, by, failed ? 'failed' : asking ? 'asking' : null), askFailed: failed, typed,
  }
}

// ── kept sets ────────────────────────────────────────────────────────────────

export interface ProductSet { id: string; name: string; count: number }
const SETS = () => `${api()}/api/advertising/product-sets`
export async function listSets(market: string): Promise<ProductSet[]> { return (await json<{ items?: ProductSet[] }>(`${SETS()}?channel=AMAZON&marketplace=${encodeURIComponent(market)}`)).items ?? [] }
export const saveSet = (market: string, name: string, productIds: string[]): Promise<{ count: number }> => json(SETS(), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, channel: 'AMAZON', marketplace: market, productIds }) })
export const forgetSet = (id: string): Promise<unknown> => json(`${SETS()}/${encodeURIComponent(id)}`, { method: 'DELETE' })
/** What a set holds today: what is not in this market any more comes back by name. */
export async function openSet(id: string): Promise<{ products: Family[]; gone: string[] }> {
  const j = await json<{ items?: RawProduct[]; dropped?: Array<{ sku: string | null }> }>(`${SETS()}/${encodeURIComponent(id)}`)
  return { products: (j.items ?? []).map(productOf), gone: (j.dropped ?? []).map((d) => d.sku ?? 'a deleted product') }
}
