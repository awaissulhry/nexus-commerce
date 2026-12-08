'use client'

/**
 * Bulk operations › History (`/bulk-operations/history`, HIST-1; boards History-runs, History-run-detail,
 * History-scheduled). The area's frame (crumbs "Products › Bulk operations › History", the title, the subtitle and
 * the header's actions: how fresh the list is, how often it reads itself, Refresh now), then DS Tabs
 * Runs · Edits · Scheduled. The address keeps the tab (`?tab=edits|scheduled`), the Runs status chip (`?status=`) and
 * an open run (`?jobId=`: a schedule's last run, a link from elsewhere).
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { NotebookPen, RefreshCw } from 'lucide-react'
import { EmptyState, Listbox, Tabs, ToastProvider, tabPanelProps } from '@/design-system/components'
import { Button, Pill } from '@/design-system/primitives'
import { usePathname, useRouter } from '@/lib/workspaces/navigation'
import { BulkOperationsFrame } from '../_shell/BulkOperationsFrame'
import { REFRESH_CHOICES, freshnessOf } from '../exports/exportsModel'
import RunsPanel, { type RunsFilters } from './RunsPanel'
import ScheduledPanel from './ScheduledPanel'
import { useRuns, useSchedules } from './historyApi'
import { DEFAULT_STARTED, EDITS_NEXT_STEP, chipOf, tabOf, type HistoryTab } from './historyModel'
import s from './history.module.css'

const TAB_BASE = 'history'
const TICK_MS = 10_000

export default function HistoryTabs() {
  return (
    <ToastProvider>
      <HistoryPage />
    </ToastProvider>
  )
}

function HistoryPage() {
  const params = useSearchParams()
  const router = useRouter()
  const pathname = usePathname()

  const [tab, setTab] = useState<HistoryTab>(() => tabOf(params.get('tab')))
  const [filters, setFilters] = useState<RunsFilters>(() => ({ chip: chipOf(params.get('status')), types: [], who: [], started: DEFAULT_STARTED }))
  const openId = params.get('jobId')
  const [now, setNow] = useState(() => Date.now())
  const query = useMemo(() => ({ chip: filters.chip, types: filters.types, started: filters.started }), [filters.chip, filters.types, filters.started])
  const runs = useRuns(query)
  const schedules = useSchedules()

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), TICK_MS)
    return () => window.clearInterval(timer)
  }, [])

  /** Change the address without a reload (the tab, the status chip, the open run). */
  const address = useCallback((patch: Record<string, string | null>) => {
    const q = new URLSearchParams(params.toString())
    for (const [k, v] of Object.entries(patch)) { if (v == null) q.delete(k); else q.set(k, v) }
    const qs = q.toString()
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false })
  }, [params, pathname, router])

  const choose = useCallback((id: string) => {
    const next = tabOf(id)
    setTab(next)
    address({ tab: next === 'runs' ? null : next })
  }, [address])

  const onFilters = useCallback((next: RunsFilters) => {
    setFilters(next)
    address({ status: next.chip === 'all' ? null : next.chip })
  }, [address])

  const onOpen = useCallback((id: string | null) => address({ jobId: id }), [address])
  const openRun = useCallback((jobId: string) => { setTab('runs'); address({ tab: null, jobId }) }, [address])

  const list = tab === 'scheduled' ? schedules : runs
  const pill = freshnessOf({ lastFetchedAt: list.lastFetchedAt, error: !!list.error, loading: list.loading }, now)
  const actions = tab === 'edits' ? undefined : (
    <div className={s.headerActions}>
      <Pill tone={pill.tone} dot size="md">{pill.words}</Pill>
      {tab === 'runs' && (
        <Listbox
          size="sm"
          ariaLabel="Refresh the list"
          options={REFRESH_CHOICES.map((c) => ({ value: c.value, label: c.label }))}
          value={String(runs.everyMinutes)}
          onChange={(v) => runs.setEveryMinutes(Number(v))}
          width={176}
        />
      )}
      <Button size="sm" aria-label="Refresh now" title="Refresh now" onClick={() => void list.refresh()} heldReason={list.loading ? 'Reading the list…' : undefined}>
        <RefreshCw size={13} aria-hidden />
      </Button>
    </div>
  )

  return (
    <BulkOperationsFrame title="History" subtitle="Bulk runs, sheet edits and what is scheduled" actions={actions}>
      <div className={s.page}>
        <Tabs
          ariaLabel="History"
          idBase={TAB_BASE}
          tabs={[
            { id: 'runs', label: 'Runs' },
            { id: 'edits', label: 'Edits' },
            { id: 'scheduled', label: 'Scheduled', count: schedules.rows ? schedules.rows.length : null },
          ]}
          active={tab}
          onChange={choose}
        />
        <div {...tabPanelProps(TAB_BASE, tab)} className={s.page}>
          {tab === 'runs' && <RunsPanel runs={runs} filters={filters} onFilters={onFilters} openId={openId} onOpen={onOpen} />}
          {tab === 'edits' && (
            <EmptyState icon={<NotebookPen size={24} aria-hidden />} title="Edits" description={EDITS_NEXT_STEP} />
          )}
          {tab === 'scheduled' && <ScheduledPanel schedules={schedules} onOpenRun={openRun} />}
        </div>
      </div>
    </BulkOperationsFrame>
  )
}
