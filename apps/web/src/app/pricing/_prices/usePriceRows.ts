'use client'

/** Every price of the business: the first 500 products at once, the rest right behind it. Search, chips and filters then need no server. */
import { useEffect, useMemo, useState } from 'react'
import { useAnswer, type Read } from '../../insights/_lib/useAnswer'
import type { PriceRow, PricesAnswer } from '../_lib/answers'
import { at, get } from '../_lib/api'

const PAGE = 500
/** The pages behind the first one count their `parts` from their own list: they are put behind the first list. */
export function joinPages(first: PricesAnswer, more: readonly PricesAnswer[]): PricesAnswer {
  if (!more.length) return first
  const parts = [...first.parts]
  const rows: PriceRow[] = [...first.rows]
  for (const page of more) {
    const start = parts.length
    parts.push(...page.parts)
    rows.push(...page.rows.map((r) => ({ ...r, sizes: r.sizes.map((s) => ({ ...s, cells: Object.fromEntries(Object.entries(s.cells).map(([k, c]) => [k, c.parts === null ? c : { ...c, parts: c.parts + start }])) })) })))
  }
  return { ...first, rows, parts }
}

export function usePriceRows(tick: number, ready: boolean): Read<PricesAnswer> & { again: () => void; whole: boolean } {
  const read = useAnswer<PricesAnswer>(ready ? at('/prices', { take: String(PAGE) }) : null, tick)
  const [more, setMore] = useState<{ of: PricesAnswer; pages: PricesAnswer[] } | null>(null)
  const first = read.data
  useEffect(() => {
    if (!first || first.found <= first.rows.length) return
    let gone = false
    void (async () => {
      const pages: PricesAnswer[] = []
      for (let from = PAGE; from < first.found && !gone; from += PAGE) {
        const answer = await get<PricesAnswer>(at('/prices', { take: String(PAGE), from: String(from) }))
        if (!answer.data) break
        pages.push(answer.data)
        if (!gone) setMore({ of: first, pages: [...pages] })
      }
    })()
    return () => { gone = true }
  }, [first])
  // While the pages behind a newer first page are on their way, the older ones stay on the screen.
  const data = useMemo(() => (first ? joinPages(first, first.found > first.rows.length ? more?.pages ?? [] : []) : null), [first, more])
  return { ...read, data, whole: !data || data.rows.length >= data.found }
}
