/**
 * Outbound › FBA automation › Run log — the page's parts (board F06FbaRunLog, Today half): the header's Rules link and
 * held Export CSV, the Today banner and the empty run list. No state, no read: exported for the markup test.
 */
import { Download, History, ListChecks, Warehouse } from 'lucide-react'

import { EmptyState } from '@/design-system/components'
import { GridCard } from '@/design-system/grid'
import { GridToolbar } from '@/design-system/patterns'
import { Button } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'

import { AutoTodayBanner } from '../AutoTodayBanner'
import { RUNS_COPY, RUNS_HELD, RUNS_LINKS } from './runLogModel'
import s from '../automationPages.module.css'

/** The header: Rules (back to FBA automation) · Export CSV, held. */
export function RunLogActions() {
  return (
    <>
      <Button size="sm" asChild><Link href={RUNS_LINKS.rules}><ListChecks size={13} aria-hidden /> {RUNS_COPY.rules}</Link></Button>
      <Button size="sm" heldReason={RUNS_HELD.exportCsv}><Download size={13} aria-hidden /> {RUNS_COPY.exportCsv}</Button>
    </>
  )
}

/** The page body: the Today banner, then the run list with no run in it. */
export function RunLogBody() {
  return (
    <>
      <AutoTodayBanner title={RUNS_COPY.todayTitle}>{RUNS_COPY.todayText}</AutoTodayBanner>
      <GridCard
        toolbar={<GridToolbar count={RUNS_COPY.count} />}
        footer={<div className="nds-grid-pager"><span className="nds-grid-pager-grow" /><span className="nds-grid-pager-count">{RUNS_COPY.foot}</span></div>}
      >
        <EmptyState
          icon={<History size={20} aria-hidden />}
          title={RUNS_COPY.emptyTitle}
          description={RUNS_COPY.emptyText}
          action={(
            <span className={s.row}>
              <Button variant="primary" asChild><Link href={RUNS_LINKS.fbaShipments}>{RUNS_COPY.fbaShipments}</Link></Button>
              <Button asChild><Link href={RUNS_LINKS.fbaStock}><Warehouse size={14} aria-hidden /> {RUNS_COPY.fbaStock}</Link></Button>
            </span>
          )}
        />
      </GridCard>
    </>
  )
}
