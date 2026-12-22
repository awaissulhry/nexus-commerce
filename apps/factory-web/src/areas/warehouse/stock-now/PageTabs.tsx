'use client'

import type { ReactNode } from 'react'
import { useOfficeSession } from '../../../lib/session/context'
import { companyPrefix } from '../../../lib/session/session'
import type { StockTab } from './model'
import { useStockCounts } from './use-counts'
import { StockTabs } from './view/StockTabs'

/** The tabs of Stock over a page that keeps its own body (a long list, one count's page). */
export function StockPageTabs({ on, actions }: { readonly on: StockTab; readonly actions?: ReactNode }) {
  const session = useOfficeSession()
  return (
    <div className="fw-sn-over">
      <StockTabs on={on} prefix={companyPrefix(session.company?.code ?? '')} permissions={session.permissions} counts={useStockCounts()} actions={actions} />
    </div>
  )
}
