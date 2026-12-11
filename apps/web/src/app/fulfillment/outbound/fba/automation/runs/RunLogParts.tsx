/**
 * Outbound › FBA automation › Run log — the page's parts (board F06FbaRunLog, Today half): the header's Rules link and
 * held Export CSV, the Today banner and the empty run list. No read: exported for the markup test.
 */
import { Download, History, ListChecks, Warehouse } from 'lucide-react'

import { EmptyState } from '@/design-system/components'
import { GridCard, GridSheetFooter } from '@/design-system/grid'
import { useCardList } from '@/design-system/grid/card-list'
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

/**
 * The page body: the Today banner, then the run list with no run in it. A sheet page (round 2, L1): the banner at the
 * 16 px inset, the list docked edge to edge under the pinned band with the DS sheet footer; a phone keeps an inset card.
 */
export function RunLogBody() {
  const phone = useCardList()
  return (
    <>
      <div className={s.sheetAbove}>
        <AutoTodayBanner title={RUNS_COPY.todayTitle}>{RUNS_COPY.todayText}</AutoTodayBanner>
      </div>
      <div className={phone ? s.sheetCard : s.sheetSlot}>
        <GridCard
          dock={!phone}
          toolbar={<GridToolbar count={RUNS_COPY.count} />}
          footer={<GridSheetFooter count={RUNS_COPY.foot} />}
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
      </div>
    </>
  )
}
