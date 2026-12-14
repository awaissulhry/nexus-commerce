'use client'

/**
 * ISR v2 ST-16 — Stock › Import / export (boards S11ImportExport, S11bImportSteps, S11PImportPhone).
 *
 *   /fulfillment/stock/import?tab=import|history|aliases|export
 *
 *   Header   CSV template · Export current stock · Updated … · refresh (phone: one "…" menu)
 *   Tabs     Import · History (count) · SKU aliases (count) · Export; "The session survives a refresh"
 *   Import   Upload → Map → Resolve → Preview → Apply, one step at a time, the five-step bar on top
 *   History  the last 50 imports: Details, Revert…, Failed rows, Retry the failed with the job's own settings
 *   Aliases  text a file uses → the product it means
 *   Export   one location's stock (CSV · XLSX), its ledger (Movements CSV), the Sync control workbook
 *
 * Seeing needs inventory.view; every write (import, revert, retry, alias) needs inventory.adjust. Nothing here writes
 * an Amazon FBA quantity: FBA locations are never offered.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Download, FileSpreadsheet, MoreHorizontal, RefreshCw } from 'lucide-react'
import { useSearchParams } from 'next/navigation'
import { Banner, EmptyState, Menu, Tabs, tabPanelProps, useNarrow, useToast } from '@/design-system/components'
import { downloadCsv } from '@/design-system/grid'
import { Button } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import { emitInvalidation, type InvalidationType } from '@/lib/sync/invalidation-channel'
import { usePolledList } from '@/lib/sync/use-polled-list'
import { useRouter } from '@/lib/workspaces/navigation'
import { useAreaLive } from '../../_area/live/useAreaLive'
import { windowHref } from '../../_area/window/windowParam'
import { needsPermission } from '../../_lib/heldWords'
import { RefreshFailedBanner } from '../../_ui/AreaStates'
import { LiveNote, RefreshButton } from '../_overview/OverviewHeader'
import { StockFrame } from '../_shell/StockShell'
import { PRODUCT_WINDOW } from '../_lib/stockParams'
import { stockHref } from '../_lib/stockRoutes'
import { AliasesTab } from './AliasesTab'
import { ApplyStep, RevertDialog } from './ApplyStep'
import { ExportTab } from './ExportTab'
import { HistoryTab } from './HistoryTab'
import { ALIASES_READ_URL, HISTORY_READ_URL, LOCATIONS_READ_URL, download, revert, stockExportPath } from './importApi'
import { TERMINAL, importLocations, templateCsv, type AliasRow, type ImportJob, type StockLocation } from './importModel'
import { IMPORT_TABS, IMPORT_TAB_WORDS, parseImportTab, withImportTab, type ImportTab } from './importParams'
import { MapCard, ResolveCard, StepBar, UploadCard } from './ImportSteps'
import { PreviewStep } from './PreviewStep'
import { useImportWizard } from './useImportWizard'
import s from './import.module.css'

const PATH = stockHref('importExport')
const SUBTITLE = 'Set or adjust stock from a file, with a preview of every row before anything is written'
const READ_TYPES: InvalidationType[] = ['stock.adjusted', 'inventory.stock_changed']
const READ_WORDS = 'The server did not answer.'

export function ImportScreen() {
  const router = useRouter()
  const search = useSearchParams()
  const phone = useNarrow()
  const { toast } = useToast()
  const { status: authStatus, has } = useAuth()
  const canView = authStatus !== 'authed' || has('inventory.view')
  const held = authStatus === 'loading'
    ? 'Checking your access…'
    : authStatus !== 'authed' || has('inventory.adjust') ? null : needsPermission('Adjust stock', 'import stock, revert an import or change an alias')

  // ── The address is the state ──
  const query = search?.toString() ?? ''
  const tab = parseImportTab(search?.get('tab'))
  const openJobId = search?.get('job') ?? null
  const setTab = useCallback((next: ImportTab) => {
    const qs = withImportTab(query, next)
    router.replace(qs ? `${PATH}?${qs}` : PATH, { scroll: false })
  }, [query, router])
  const setOpenJob = useCallback((id: string | null) => {
    const p = new URLSearchParams(withImportTab(query, 'history'))
    if (id) p.set('job', id); else p.delete('job')
    const qs = p.toString()
    router.replace(qs ? `${PATH}?${qs}` : PATH, { scroll: false })
  }, [query, router])
  const productHref = useCallback((sku: string) => windowHref(PRODUCT_WINDOW, query ? `${PATH}?${query}` : PATH, sku), [query])

  // ── Reads ──
  const locationsRead = usePolledList<{ locations?: StockLocation[] }>({ url: canView ? LOCATIONS_READ_URL : null, intervalMs: 0 })
  const locations = useMemo(() => importLocations(locationsRead.data?.locations ?? []), [locationsRead.data])
  const w = useImportWizard(locations[0]?.code ?? null)
  const [running, setRunning] = useState(false)
  const history = useAreaLive<{ jobs?: ImportJob[] }>({ url: canView ? HISTORY_READ_URL : null, stream: 'none', invalidationTypes: READ_TYPES, intervalMs: running ? 4_000 : 30_000 })
  const jobs = history.data ? history.data.jobs ?? [] : null
  useEffect(() => { setRunning(!!jobs?.some((j) => j.status === 'APPLYING')) }, [jobs])
  const aliasesRead = useAreaLive<{ aliases?: AliasRow[] }>({ url: canView ? ALIASES_READ_URL : null, stream: 'none', intervalMs: 0 })
  const aliases = aliasesRead.data ? aliasesRead.data.aliases ?? [] : null
  // An import that ends adds a job to History and may have saved aliases.
  const ended = w.job?.id ?? null
  useEffect(() => { if (ended) { history.refresh(); aliasesRead.refresh() } }, [ended]) // eslint-disable-line react-hooks/exhaustive-deps

  const refreshAll = useCallback(() => { history.refresh(); aliasesRead.refresh(); locationsRead.refetch() }, [history, aliasesRead, locationsRead])
  const reading = history.loading || aliasesRead.loading

  // ── Notices from the wizard become toasts ──
  useEffect(() => {
    if (!w.notice) return
    toast(w.notice.words, w.notice.tone)
    w.clearNotice()
  }, [w.notice]) // eslint-disable-line react-hooks/exhaustive-deps
  const fileError = useCallback((words: string) => toast(<span><b>The file did not come</b><br />{words}</span>, 'danger'), [toast])

  // ── Revert (Done screen and History) ──
  const [reverting, setReverting] = useState<ImportJob | null>(null)
  const [revertBusy, setRevertBusy] = useState(false)
  const [revertError, setRevertError] = useState<string | null>(null)
  const confirmRevert = async () => {
    if (!reverting) return
    setRevertBusy(true)
    const a = await revert(reverting.id)
    setRevertBusy(false)
    if (!a.ok) { setRevertError(a.error); return }
    const n = a.value.warehouse?.succeeded ?? 0
    const c = a.value.channel?.restored ?? 0
    toast(<span><b>{reverting.filename ?? 'The import'} reverted</b><br />{n} warehouse {n === 1 ? 'row' : 'rows'} booked back{c ? ` · ${c} channel ${c === 1 ? 'number' : 'numbers'} restored` : ''}.</span>, 'success')
    emitInvalidation({ type: 'stock.adjusted', meta: { source: 'stock-import-revert', jobId: reverting.id } })
    setReverting(null); setRevertError(null)
    history.refresh()
  }
  const retryFromHistory = (job: ImportJob) => { void w.retry(job); setTab('import') }

  // ── Header ──
  const exportCode = w.locationCode || locations[0]?.code || ''
  const template = () => downloadCsv('stock-import-template.csv', templateCsv())
  const exportNow = async () => {
    if (!exportCode) return
    const err = await download(stockExportPath(exportCode, 'xlsx'), `stock-${exportCode}-${new Date().toISOString().slice(0, 10)}.xlsx`)
    if (err) fileError(err)
  }
  const exportHeld = exportCode ? null : 'No own location to export'
  const actions = phone ? (
    <span className={s.headerEnd}>
      <RefreshButton phone reading={reading} onRefresh={refreshAll} />
      <Menu
        touch
        align="right"
        label={<MoreHorizontal size={16} aria-label="More" />}
        items={[
          { id: 'template', label: 'CSV template', icon: <FileSpreadsheet size={14} />, onSelect: template },
          { id: 'export', label: 'Export current stock', icon: <Download size={14} />, disabled: !!exportHeld, description: exportHeld ?? undefined, onSelect: () => void exportNow() },
        ]}
      />
    </span>
  ) : (
    <span className={s.headerEnd}>
      <Button size="sm" variant="quiet" onClick={template}><FileSpreadsheet size={14} aria-hidden /> CSV template</Button>
      <Button size="sm" heldReason={exportHeld} onClick={() => void exportNow()}><Download size={14} aria-hidden /> Export current stock</Button>
      <LiveNote updatedAt={history.updatedAt} live={history.live} failed={history.refreshFailed} reading={reading} onRefresh={refreshAll} />
    </span>
  )

  if (!canView) {
    return (
      <StockFrame kind="page" title="Import / export" subtitle={phone ? undefined : SUBTITLE}>
        <div className={s.emptyCentre}>
          <EmptyState title="You cannot see stock imports" description={needsPermission('See stock', 'see stock imports')} />
        </div>
      </StockFrame>
    )
  }

  const tabs = IMPORT_TABS.map((id) => ({
    id,
    label: IMPORT_TAB_WORDS[id],
    count: id === 'history' ? jobs?.length : id === 'aliases' ? aliases?.length : undefined,
  }))
  const location = locations.find((l) => l.code === w.locationCode)
  const runningHere = !!w.progress && !w.job && !TERMINAL.has(w.progress.status)

  let body
  if (tab === 'history') {
    body = (
      <HistoryTab
        jobs={jobs}
        readFailed={history.readFailed}
        error={history.error}
        reading={history.loading}
        onRetry={history.refresh}
        held={held ?? (runningHere ? 'An import is running: wait until it ends' : null)}
        phone={phone}
        onRevert={(j) => { setRevertError(null); setReverting(j) }}
        onRetryRows={retryFromHistory}
        onFileError={fileError}
        openJobId={openJobId}
        onOpenJob={setOpenJob}
      />
    )
  } else if (tab === 'aliases') {
    body = (
      <AliasesTab
        aliases={aliases}
        readFailed={aliasesRead.readFailed}
        error={aliasesRead.error}
        reading={aliasesRead.loading}
        onRetry={aliasesRead.refresh}
        onChanged={aliasesRead.refresh}
        held={held}
        phone={phone}
      />
    )
  } else if (tab === 'export') {
    body = <ExportTab locations={locations} defaultCode={exportCode} phone={phone} />
  } else {
    const liveNote = <LiveNote updatedAt={history.updatedAt} live={history.live} failed={history.refreshFailed} reading={reading} onRefresh={refreshAll} phone />
    body = (
      <div className={s.cardBody}>
        <StepBar step={w.step} phone={phone} onStep={w.setStep} />
        {locationsRead.error && !locationsRead.data && (
          <Banner tone="danger" title="The locations were not read" action={<Button size="sm" touch={phone} onClick={() => locationsRead.refetch()}>Try again</Button>}>
            {locationsRead.error}
          </Banner>
        )}
        {w.step === 'UPLOAD' && <UploadCard w={w} held={held} phone={phone} />}
        {w.step === 'MAP' && <MapCard w={w} locations={locations} held={held} phone={phone} />}
        {w.step === 'RESOLVE' && <ResolveCard w={w} held={held} phone={phone} />}
        {w.step === 'PREVIEW' && (
          <PreviewStep w={w} phone={phone} held={held} locationName={location ? `${location.code} — ${location.name}` : w.locationCode} productHref={productHref} liveNote={liveNote} />
        )}
        {w.step === 'APPLY' && (
          <ApplyStep w={w} phone={phone} held={held} onRevert={(j) => { setRevertError(null); setReverting(j) }} onHistory={() => setOpenJob(w.job?.id ?? null)} onFileError={fileError} />
        )}
      </div>
    )
  }

  return (
    <StockFrame kind="page" title="Import / export" subtitle={phone ? undefined : SUBTITLE} actions={actions}>
      <div className={s.page}>
        <div className={s.tabsRow}>
          <Tabs ariaLabel="Import / export" tabs={tabs} active={tab} onChange={(id) => setTab(id as ImportTab)} size="lg" overflow="scroll" touch={phone} idBase="stock-import" />
          {!phone && <span className={s.session}><RefreshCw size={12} aria-hidden /> The session survives a refresh</span>}
        </div>
        {history.refreshFailed && tab === 'history' && (
          <RefreshFailedBanner thing="the import history" error={READ_WORDS} at={history.updatedAt} onRetry={history.refresh} reading={history.loading} />
        )}
        {held && authStatus === 'authed' && tab !== 'export' && <Banner tone="info" title="You can look, not import">{held}</Banner>}
        <div {...tabPanelProps('stock-import', tab)}>{body}</div>
      </div>
      {reverting && (
        <RevertDialog job={reverting} busy={revertBusy} error={revertError} phone={phone} onClose={() => { setReverting(null); setRevertError(null) }} onConfirm={() => void confirmRevert()} />
      )}
    </StockFrame>
  )
}
