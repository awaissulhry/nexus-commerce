'use client'

/**
 * Bulk operations › Exports (`/bulk-operations/exports`, EXP-1; boards Exports-recent + Exports-new). The area's frame
 * (crumbs "Products › Bulk operations › Exports", the title, the subtitle and the header's actions: how fresh the list
 * is, Refresh now, New export), then DS Tabs Recent · Scheduled (`?tab=scheduled` keeps the tab in the address).
 *
 * Recent is the list of files (ExportsClient). Scheduled keeps today's panel until EXP-2 rebuilds it on the design
 * system. Everything here needs the Export right (`products.export`): without it the page says so and New export is
 * held with the reason. Money columns follow people's rights on the server (making and downloading a file).
 */
import { useCallback, useEffect, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { FileLock2, Plus, RefreshCw } from 'lucide-react'
import { EmptyState, Tabs, ToastProvider, tabPanelProps, useToast } from '@/design-system/components'
import { Button, Pill } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import { usePathname, useRouter } from '@/lib/workspaces/navigation'
import { BulkOperationsFrame } from '../_shell/BulkOperationsFrame'
import ExportsClient from './ExportsClient'
import ScheduledExportsPanel from './ScheduledExportsPanel'
import { NewExportModal } from './NewExportModal'
import { downloadExport, useExportJobs, useScheduledCount } from './exportsApi'
import {
  EXPORT_RIGHT_HELD, FINANCIALS_VIEW, PRODUCTS_EXPORT, downloadHeld, freshnessOf, startResultWords, tabOf, type ExportJobRow, type ExportTab,
} from './exportsModel'
import s from './exports.module.css'

const TAB_BASE = 'exports'
const TICK_MS = 10_000

export default function ExportsTabs() {
  return (
    <ToastProvider>
      <ExportsPage />
    </ToastProvider>
  )
}

function ExportsPage() {
  const params = useSearchParams()
  const router = useRouter()
  const pathname = usePathname()
  const { toast } = useToast()
  const { status, has } = useAuth()
  // Until the session is read (or with permissions not enforced) the API decides: nothing is held on a guess.
  const can = useCallback((permission: string) => status !== 'authed' || has(permission), [status, has])
  // The sheet read's rule: financials.view, or the column's own permission.
  const sees = useCallback((permission: string) => can(FINANCIALS_VIEW) || can(permission), [can])
  const mayExport = can(PRODUCTS_EXPORT)

  const [tab, setTab] = useState<ExportTab>(() => tabOf(params.get('tab')))
  const [creating, setCreating] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  const jobs = useExportJobs(mayExport)
  const scheduledCount = useScheduledCount(mayExport)

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), TICK_MS)
    return () => window.clearInterval(timer)
  }, [])

  const choose = useCallback((id: string) => {
    const next = tabOf(id)
    setTab(next)
    const query = new URLSearchParams(params.toString())
    if (next === 'recent') query.delete('tab')
    else query.set('tab', next)
    const qs = query.toString()
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false })
  }, [params, pathname, router])

  const openNew = useCallback(() => setCreating(true), [])
  const newHeld = mayExport ? undefined : EXPORT_RIGHT_HELD

  const done = useCallback(async (job: ExportJobRow) => {
    setCreating(false)
    const { words, tone } = startResultWords(job)
    toast(words, tone)
    if (job.status === 'COMPLETED' && !downloadHeld(job)) {
      const res = await downloadExport(job)
      if ('error' in res) toast(res.error, 'danger')
    }
    await jobs.refresh()
  }, [toast, jobs])

  const pill = freshnessOf({ lastFetchedAt: jobs.lastFetchedAt, error: !!jobs.error, loading: jobs.loading }, now)
  const actions = tab === 'recent' ? (
    <div className={s.headerActions}>
      {mayExport && <Pill tone={pill.tone} dot size="md">{pill.words}</Pill>}
      {mayExport && (
        <Button size="sm" aria-label="Refresh now" title="Refresh now" onClick={() => void jobs.refresh()} heldReason={jobs.loading ? 'Reading the list…' : undefined}>
          <RefreshCw size={13} aria-hidden />
        </Button>
      )}
      <Button size="sm" variant="primary" onClick={openNew} heldReason={newHeld}>
        <Plus size={13} aria-hidden /> New export
      </Button>
    </div>
  ) : undefined

  return (
    <BulkOperationsFrame title="Exports" subtitle="Files of products, listings and stock" actions={actions}>
      <div className={s.page}>
        <Tabs
          ariaLabel="Exports"
          idBase={TAB_BASE}
          tabs={[{ id: 'recent', label: 'Recent' }, { id: 'scheduled', label: 'Scheduled', count: scheduledCount }]}
          active={tab}
          onChange={choose}
        />
        <div {...tabPanelProps(TAB_BASE, tab)} className={s.page}>
          {!mayExport ? (
            <EmptyState
              icon={<FileLock2 size={24} aria-hidden />}
              title="Exports need the Export right"
              description="You need 'Export' (Products & catalog) to see, make and download exports. Ask an owner of this business to add it to your role on the Team page."
            />
          ) : tab === 'recent' ? (
            <ExportsClient jobs={jobs} deleteHeld={null} onNew={openNew} newHeld={newHeld} />
          ) : (
            <ScheduledExportsPanel />
          )}
        </div>
      </div>
      {creating && <NewExportModal onClose={() => setCreating(false)} sees={sees} onDone={(job) => void done(job)} />}
    </BulkOperationsFrame>
  )
}
