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

/** Why the list is not whole yet: a window that needs every product waits for it. null = all of them are here. */
export const waitWords = (read: Pick<Read<PricesAnswer>, 'data' | 'error' | 'noRight'>, whole: boolean, broke: boolean): string | null =>
  read.data ? (whole ? null : broke ? 'Not all products could be read. Nexus tries again in a minute.' : 'The products are read…')
    : read.noRight ? 'You do not have the right to see prices' : read.error ? `The products could not be read: ${read.error}` : 'The products are read…'

export function usePriceRows(tick: number, ready: boolean): Read<PricesAnswer> & { again: () => void; whole: boolean; wait: string | null } {
  const read = useAnswer<PricesAnswer>(ready ? at('/prices', { take: String(PAGE) }) : null, tick)
  const [more, setMore] = useState<{ of: PricesAnswer; pages: PricesAnswer[] } | null>(null)
  // How the reading of the pages behind this first page ended.
  const [end, setEnd] = useState<{ of: PricesAnswer; broke: boolean } | null>(null)
  const first = read.data
  useEffect(() => {
    if (!first || first.found <= first.rows.length) return
    let gone = false
    void (async () => {
      const pages: PricesAnswer[] = []
      let broke = false
      for (let from = PAGE; from < first.found && !gone; from += PAGE) {
        const answer = await get<PricesAnswer>(at('/prices', { take: String(PAGE), from: String(from) }))
        if (!answer.data) { broke = true; break }
        pages.push(answer.data)
        // The older pages stay until the new ones are as many: a list that was whole never gets shorter for a moment.
        if (!gone) setMore((was) => (was && was.pages.length > pages.length ? was : { of: first, pages: [...pages] }))
      }
      if (gone) return
      if (!broke) setMore({ of: first, pages })
      setEnd({ of: first, broke })
    })()
    return () => { gone = true }
  }, [first])
  // While the pages behind a newer first page are on their way, the older ones stay on the screen.
  const data = useMemo(() => (first ? joinPages(first, first.found > first.rows.length ? more?.pages ?? [] : []) : null), [first, more])
  // A product can leave the shop between two pages: read to the end is whole too.
  const mine = end?.of === first ? end : null
  const whole = !data || data.rows.length >= data.found || (!!mine && !mine.broke)
  return { ...read, data, whole, wait: waitWords({ ...read, data }, whole, !!mine?.broke) }
}
