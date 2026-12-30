'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { useDepartments } from '../../../lib/department/use-departments'
import { useOfficeApi, useOfficeSession } from '../../../lib/session/context'
import { ListToolsContext, useListToolsTransport, type ListToolsTransport } from '../../../list-frame/tools/transport'
import { WithMessages } from '../../../record-panels/i18n'
import { useOfficeScope } from '../../../shell/scope/scope-context'
import { useLive } from '../_shared/hooks'
import { readProblem } from '../_shared/model'
import { readHistory, type HistoryRow } from './api'
import { addressOf, addressText, HISTORY_NAMESPACES, HISTORY_RIGHT, isHistoryChange, type HistoryAddress } from './model'
import { HistoryView } from './view/HistoryView'
import { useUpdates } from '../../../shell/live/use-updates'

/**
 * `/w/<company>/production/history?q=&f=` — Who had what (S5 N26): every give, take back, start for, done for and move, newest first, of
 * the top bar's site (all of the person's sites when none is chosen), 50 at a time with "Show 50 more", live behind "N updates · Show".
 * `f` is the filter bar's term (N33). Export ▾ is told the top bar's site, so the file holds the rows of the screen.
 */
export function HistoryPage() {
  return (
    <WithMessages namespaces={HISTORY_NAMESPACES}>
      <Container />
    </WithMessages>
  )
}

interface Rows {
  readonly items: readonly HistoryRow[] | null
  readonly next: string | null
  readonly cut: boolean
  readonly problem: string | null
}
const READING: Rows = { items: null, next: null, cut: false, problem: null }

function Container() {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const scope = useOfficeScope()
  const router = useRouter()
  const pathname = usePathname()
  const { q, f } = addressOf(useSearchParams())
  const { departments } = useDepartments(api)
  const canView = session.permissions.includes(HISTORY_RIGHT)
  const site = scope.siteId

  const [rows, setRows] = useState<Rows>(READING)
  const [moreProblem, setMoreProblem] = useState<string | null>(null)
  const [updates, setUpdates, news] = useUpdates()
  const readId = useRef(0)

  const go = useCallback((next: Partial<HistoryAddress>) => router.replace(`${pathname}${addressText({ q, f, ...next })}`, { scroll: false }), [router, pathname, q, f])

  const load = useCallback(() => {
    if (!canView) return
    const id = ++readId.current
    setMoreProblem(null)
    readHistory(api, { q, f, site })
      .then((page) => {
        if (id !== readId.current) return
        setRows({ items: page.rows, next: page.nextBefore, cut: page.searchCut, problem: null })
        setUpdates(0)
      })
      .catch((error: unknown) => id === readId.current && setRows({ ...READING, items: [], problem: readProblem(error) }))
  }, [api, canView, q, f, site])
  useEffect(() => {
    setRows(READING)
    load()
  }, [load])

  const more = useCallback(() => {
    const id = readId.current // a page of another search or filter never comes under the new one
    if (!rows.next) return
    setMoreProblem(null)
    readHistory(api, { q, f, site, before: rows.next })
      .then((page) => id === readId.current && setRows((now) => ({ ...now, items: [...(now.items ?? []), ...page.rows.filter((row) => !now.items?.some((seen) => seen.id === row.id))], next: page.nextBefore })))
      .catch((error: unknown) => id === readId.current && setMoreProblem(readProblem(error)))
  }, [api, q, f, site, rows.next])

  useLive((change) => isHistoryChange(change.type) && news(change), load, canView)

  // The file holds the rows of the screen: the top bar's site is not in the address, so Export is told it.
  const outer = useListToolsTransport()
  const tools = useMemo<ListToolsTransport | null>(() => (outer && site ? { ...outer, startExport: (ask, key) => outer.startExport({ ...ask, query: withSite(ask.query, site) }, key) } : outer), [outer, site])

  return (
    <ListToolsContext.Provider value={tools}>
      <HistoryView
        model={{ canView, departments, sites: session.sites, q, f, rows: rows.items, cut: rows.cut, problem: rows.problem, more: rows.next !== null, moreProblem, updates }}
        actions={{ onSearch: (words) => go({ q: words }), onFilter: (term) => go({ f: term }), onMore: more, onRetry: load, onShowUpdates: load }}
      />
    </ListToolsContext.Provider>
  )
}

/** An export's address query with the top bar's site in it. */
export function withSite(query: string, site: string): string {
  const terms = new URLSearchParams(query)
  terms.set('site', site)
  return terms.toString()
}
