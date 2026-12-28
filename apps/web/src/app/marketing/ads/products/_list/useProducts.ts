/** What the page Products reads: the products of the chosen places from the Ad Manager, and what is true of each everywhere. Each fails alone. */
import { useCallback, useEffect, useMemo, useState } from 'react'
import type { AdsManagerAnswer, AdsManagerProductLine } from '@nexus/shared/ads-manager'
import type { AdsProductBoard } from '@nexus/shared/ads-products'
import type { Where } from '../../_frame'
import { getJson, mustReadNow } from '../../campaigns/_manager/read'
import { useRead, type Read } from '../../rules-automation/dayparting/_data/api'
import { rowsOf, type ProductRow } from './model'

type Answer = AdsManagerAnswer<AdsManagerProductLine>
const PER = 200, MOST = 5
export interface ProductsRead { rows: ProductRow[] | null; answer: Answer | null; error: string | null; cut: number; board: Read<AdsProductBoard>; again: () => void }
export function useProducts(where: Where, days: { from: string; to: string } | null): ProductsRead {
  const [got, setGot] = useState<{ of: string; lines: AdsManagerProductLine[]; answer: Answer } | null>(null), [error, setError] = useState<string | null>(null), [round, setRound] = useState(0), query = JSON.stringify({ ...where.query, ...(days ?? {}) }), board = useRead<AdsProductBoard>('products/board', { every: 600_000 }), readBoard = board.again
  useEffect(() => {
    if (!where.ready) return
    const stop = new AbortController(), path = (page: number) => `/advertising/manager/lines?${new URLSearchParams({ ...(JSON.parse(query) as Record<string, string>), level: 'products', size: String(PER), page: String(page), sort: 'spend', ...(mustReadNow() ? { fresh: '1' } : {}) })}`
    void (async () => {
      try { const first = await getJson<Answer>(path(1), stop.signal), more = await Promise.all(Array.from({ length: Math.min(MOST, first.page.pages) - 1 }, (_, i) => getJson<Answer>(path(i + 2), stop.signal))); setGot({ of: query, lines: [first, ...more].flatMap((a) => a.lines), answer: first }); setError(null) } catch (e) { if (!stop.signal.aborted) setError(e instanceof Error ? e.message : String(e)) }
    })()
    return () => stop.abort()
  }, [query, round, where.ready])
  const rows = useMemo(() => (got && got.of === query ? rowsOf(got.lines, board.data?.products ?? null) : null), [got, query, board.data])
  return { rows, answer: got?.answer ?? null, error, cut: got ? Math.max(0, got.answer.page.lines - got.lines.length) : 0, board, again: useCallback(() => { setRound((n) => n + 1); void readBoard() }, [readBoard]) }
}
