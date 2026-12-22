'use client'

import { useSearchParams } from 'next/navigation'
import { ListChecks } from 'lucide-react'
import { Button } from '@nexus/ui/primitives'
import { useOfficeApi, useOfficeSession } from '../../../lib/session/context'
import { companyPrefix } from '../../../lib/session/session'
import { useOfficeScope } from '../../../shell/scope/scope-context'
import { CountsPage } from '../counts/list/CountsPage'
import { MovesPage } from '../moves/MovesPage'
import { ReceiptsPage } from '../receipts/list/ReceiptsPage'
import { StockPage } from '../stock/StockPage'
import { DeliveriesPage } from './deliveries/DeliveriesPage'
import { HistoryPage } from './history/HistoryPage'
import { opensStockList, stockRights } from './model'
import { NowPage } from './now/NowPage'
import { useCount } from './now/use-count'
import { StockPageTabs } from './PageTabs'
import { useStockWords } from './words'

/**
 * The addresses of Stock that had a page before: without a question they open the tab, with one (a filter, a saved view, one record, all of
 * it) the long list that answers it, so every old link and bookmark still opens what it always did.
 */
export function DeliveriesOrAll() {
  const params = useSearchParams()
  if (!opensStockList('deliveries', params)) return <DeliveriesPage />
  return (
    <>
      <StockPageTabs on="deliveries" />
      <ReceiptsPage />
    </>
  )
}

export function NowOrAll() {
  const params = useSearchParams()
  if (!opensStockList('now', params)) return <NowPage />
  return (
    <>
      <StockPageTabs on="now" />
      <StockPage />
    </>
  )
}

export function HistoryOrAll() {
  const params = useSearchParams()
  if (!opensStockList('history', params)) return <HistoryPage />
  return (
    <>
      <StockPageTabs on="history" />
      <MovesPage />
    </>
  )
}

/** Stock › Counts: the list of counts as it is (what waits for a second person stands in it), with "Count…" of one press above it. */
export function CountsUnderTabs() {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const { siteId } = useOfficeScope()
  const t = useStockWords()
  const count = useCount({ api, prefix: companyPrefix(session.company?.code ?? ''), onChanged: () => undefined })
  const sites = session.sites.filter((site) => siteId === null || site.id === siteId)
  return (
    <>
      <StockPageTabs
        on="counts"
        actions={
          sites.length > 0 && stockRights(session.permissions).count ? (
            <Button size="sm" onClick={() => count.open(sites)}>
              <ListChecks size={14} aria-hidden /> {t('now.count')}
            </Button>
          ) : null
        }
      />
      <CountsPage />
      {count.element}
    </>
  )
}
