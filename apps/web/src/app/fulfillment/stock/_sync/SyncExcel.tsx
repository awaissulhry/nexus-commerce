'use client'

/**
 * ISR v2 ST-14 — Stock sync › Excel round trip (`/fulfillment/stock/sync-control?excel=1`, board S18b): export what you
 * see, change it in Excel, see every change before it is written, then apply exactly that.
 *
 *   1 Export    Download workbook (.xlsx) scoped to the page's filters (or one product: `&master=`), or every row
 *   2·3 Upload  the edited file → POST /import/preview → every change (Target, Field, From, To) and every skip with its
 *               reason; the preview's id, its time, valid 15 minutes; Download the preview (CSV)
 *   4 Apply     sends the preview (id, time, its changes), not the file: the server writes exactly those rows, each re-read
 *               at write time. A row changed since the preview comes back "changed since the preview" (Preview again).
 *   5 Result    "5 applied · 1 failed · 1 waits for a new preview · 4 skipped", the failed rows, Retry (a new preview:
 *               applied rows are no-ops)
 *
 * Every rule of the old SyncExcelBar holds: FBA rows greyed and locked in the file and never written; Inactive never
 * written; Amazon EU checked per product; eBay Pin 0 refused when the out-of-stock option is not ON; the audit actor is
 * `excel:<you>`.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { AlertTriangle, Check, Download, RotateCw } from 'lucide-react'
import { Banner, FileDropzone, Stepper } from '@/design-system/components'
import { DataGrid, type Column } from '@/design-system/grid/datagrid'
import { csvFileName, downloadCsv, toCsv } from '@/design-system/grid'
import { Button } from '@/design-system/primitives'
import { emitInvalidation } from '@/lib/sync/invalidation-channel'
import Link from '@/lib/workspaces/Link'
import { clockWords } from '../../_lib/whenWords'
import { Tip } from '../sync-control/SyncTip'
import { CONTROL_HELP, numbersAgainWords } from '../sync-control/sync-control-shared'
import { applyPreview, downloadWorkbook, previewWorkbook } from './syncApi'
import {
  excelExportQuery, excelScopeWords, excelStep, fieldWords, minutesLeft, previewCsvRows, previewName, previewTitle, readApply,
  readPreview, resultParts, resultWords, workbookName, type ExcelApplied, type ExcelPreview, type SheetChange, type SheetSkip,
} from './syncExcelModel'
import { filterListingRows, type Row } from './syncModel'
import type { SyncParams } from './syncParams'
import s from './sync.module.css'

const STEPS = [
  { key: 'export', label: <span className={s.stepLabel}><b>Export</b><span className={s.sub}>2 sheets, scoped to your filters</span></span> },
  { key: 'edit', label: <span className={s.stepLabel}><b>Edit in Excel</b><span className={s.sub}>Mode, Pin qty, Until, Buffer, Routes</span></span> },
  { key: 'upload', label: <span className={s.stepLabel}><b>Upload &amp; preview</b><span className={s.sub}>every change and every skip</span></span> },
  { key: 'apply', label: <span className={s.stepLabel}><b>Apply what you saw</b><span className={s.sub}>exactly the previewed changes</span></span> },
  { key: 'result', label: <span className={s.stepLabel}><b>Result</b><span className={s.sub}>per row</span></span> },
]
const CHANGE_KEY = (c: SheetChange, i?: number) => `${c.key}|${c.field}|${i ?? ''}`
const SKIP_KEY = (k: SheetSkip) => `${k.key}|${k.reason}`
const CHANGE_COLUMNS: Array<Column<SheetChange>> = [
  { key: 'target', label: 'Target', render: (c) => c.key },
  { key: 'field', label: 'Field', width: 130, render: (c) => fieldWords(c.field) },
  { key: 'from', label: 'From', render: (c) => <span className={s.before}>{c.from || '—'}</span> },
  { key: 'to', label: 'To', render: (c) => <b>{c.to || '—'}</b> },
]
const SKIP_COLUMNS: Array<Column<SheetSkip>> = [
  { key: 'row', label: 'Row', render: (k) => k.key },
  { key: 'why', label: 'Why it is skipped', render: (k) => k.reason },
]

export interface SyncExcelProps {
  state: SyncParams
  /** Every row of the business (the export's count), null while read. */
  rows: readonly Row[] | null
  /** The product's name when the export is one product's. */
  productName?: string | null
  notify: (msg: string) => void
  onApplied: () => void
  historyHref: string
  heldReason: string | null
}

export function SyncExcel({ state, rows, productName, notify, onApplied, historyHref, heldReason }: SyncExcelProps) {
  const [file, setFile] = useState<File | null>(null)
  const [preview, setPreview] = useState<ExcelPreview | null>(null)
  const [result, setResult] = useState<ExcelApplied | null>(null)
  const [problem, setProblem] = useState<{ sentence: string; again: boolean } | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => { const t = window.setInterval(() => setNow(Date.now()), 30_000); return () => window.clearInterval(t) }, [])

  const query = excelExportQuery(state)
  const scope = excelScopeWords(state, productName)
  const count = useMemo(() => (rows && !state.master && !state.q ? filterListingRows(rows, { ...state, family: '' } as SyncParams).length : null), [rows, state])
  const held = heldReason ?? (busy ? 'Working…' : null)

  const exportNow = useCallback(async (q: string) => {
    setBusy('export')
    try { await downloadWorkbook(q, workbookName(new Date())) } catch (e) { notify(`Export failed: ${e instanceof Error ? e.message : String(e)}`) } finally { setBusy(null) }
  }, [notify])

  const previewFile = useCallback(async (f: File) => {
    setBusy('preview')
    setProblem(null)
    setResult(null)
    setFile(f)
    try {
      const res = await previewWorkbook(f)
      const read = readPreview(res.status, res.body)
      if ('error' in read) { setPreview(null); setProblem({ sentence: `Import preview failed: ${read.error}`, again: false }) } else setPreview(read.preview)
    } catch (e) {
      setPreview(null)
      setProblem({ sentence: `Import preview failed: ${e instanceof Error ? e.message : String(e)}`, again: false })
    } finally {
      setBusy(null)
    }
  }, [])

  const apply = useCallback(async () => {
    if (!preview) return
    setBusy('apply')
    setProblem(null)
    try {
      const res = await applyPreview({ previewId: preview.previewId, madeAt: preview.madeAt, changes: preview.changes })
      const answer = readApply(res.status, res.body)
      if (answer.kind === 'done') {
        setResult(answer.result)
        setPreview(null)
        emitInvalidation({ type: 'listing.updated', meta: { source: 'sync-control-excel-import', applied: answer.result.applied } })
        onApplied()
      } else {
        setProblem({ sentence: answer.sentence, again: answer.kind === 'previewAgain' })
      }
    } catch (e) {
      setProblem({ sentence: `Import failed: ${e instanceof Error ? e.message : String(e)}`, again: false })
    } finally {
      setBusy(null)
    }
  }, [preview, onApplied])

  const again = () => { if (file) void previewFile(file) }
  const cancel = () => { setPreview(null); setFile(null); setProblem(null) }
  const left = preview ? minutesLeft(preview, now) : 0
  const step = excelStep(!!preview, !!result)

  return (
    <div className={s.excel}>
      <Stepper steps={STEPS} current={step} className={s.excelSteps} />
      {problem && (
        <Banner tone={problem.again ? 'warning' : 'danger'} title={problem.sentence} onDismiss={() => setProblem(null)}
          action={problem.again && file ? <Button size="sm" onClick={again} heldReason={held}><RotateCw size={13} aria-hidden /> Preview again</Button> : undefined} />
      )}
      <div className={s.excelTwo}>
        <section className={s.card} aria-label="1 · Export">
          <h2 className={s.cardTitle}>1 · Export</h2>
          <span className={s.inlineEdit}>
            <Tip help={CONTROL_HELP.exportXlsx}>
              <Button size="sm" variant="primary" heldReason={held} onClick={() => void exportNow(query)}><Download size={13} aria-hidden /> Download workbook (.xlsx)</Button>
            </Tip>
            {(scope || state.master) && <Button size="sm" heldReason={held} onClick={() => void exportNow('')}>Export all {rows ? rows.length.toLocaleString('en') : ''} rows</Button>}
          </span>
          <p className={s.small}>
            Scope: {scope ? <>the filters now set ({scope}){count != null && <> → <b>{count}</b> {count === 1 ? 'listing' : 'listings'}</>}</> : <>every listing{rows ? <> → <b>{rows.length}</b> rows</> : null}</>}. From a product page: that product only.
          </p>
          <p className={s.small}><b>Listings</b> sheet: one row per listing / shared variant. FBA rows greyed and locked; Inactive rows read “Inactive”.</p>
          <p className={s.small}><b>Routes</b> sheet: one row per location, its sync routes.</p>
        </section>
        <section className={s.card} aria-label="2 · Edit in Excel → 3 · Upload">
          <h2 className={s.cardTitle}>2 · Edit in Excel → 3 · Upload</h2>
          <p className={s.small}>Columns you may change: <b>Mode</b> (Follow · Pinned · Held · Excluded) · <b>Pin qty</b> · <b>Until</b> · <b>Buffer</b>. Other columns are read only.</p>
          <p className={s.small}>Routes sheet: <b>Routes</b> per location (EBAY, IT, AMAZON:IT; empty = everywhere).</p>
          <Tip help={CONTROL_HELP.importXlsx} style={{ display: 'block', width: '100%' }}>
            <FileDropzone accept=".xlsx" disabled={!!held} onFiles={(fs) => { const f = fs[0]; if (f) void previewFile(f) }}
              hint={file ? `${file.name} · ${busy === 'preview' ? 'reading…' : 'drop another file to start over'}` : 'The edited workbook (.xlsx). Nothing is written until you apply the preview.'} />
          </Tip>
        </section>
      </div>

      {preview && (
        <section className={s.card} aria-label="3 · Preview">
          <div className={s.cardHead}>
            <div>
              <h2 className={s.cardTitle}>3 · {previewTitle(preview)}</h2>
              <p className={s.muted}>Preview id {previewName(preview.previewId)} · made {clockWords(preview.madeAt)} · {left > 0 ? `valid ${left} more ${left === 1 ? 'minute' : 'minutes'}` : 'expired: preview again'}</p>
            </div>
            <Button size="sm" variant="ghost" onClick={() => downloadCsv(csvFileName('stock-sync-preview', { filtered: false }), toCsv(previewCsvRows(preview), [
              { header: 'Kind', value: (r) => r.kind }, { header: 'Target', value: (r) => r.target }, { header: 'Field', value: (r) => r.field },
              { header: 'From', value: (r) => r.from }, { header: 'To / why', value: (r) => r.to },
            ]))}><Download size={13} aria-hidden /> Download the preview</Button>
          </div>
          {preview.changes.length === 0
            ? <p className={s.muted}>No changes detected — the sheet matches the current state (or only had blank/locked rows).</p>
            : <DataGrid<SheetChange> headerMenus={false} size="sm" columns={CHANGE_COLUMNS} rows={preview.changes} rowKey={(c) => CHANGE_KEY(c, preview.changes.indexOf(c))} />}
          {preview.skipped.length > 0 && <>
            <b className={s.small}>Skipped, with the reason</b>
            <DataGrid<SheetSkip> headerMenus={false} size="sm" columns={SKIP_COLUMNS} rows={preview.skipped} rowKey={SKIP_KEY} />
          </>}
        </section>
      )}

      {(preview || result) && (
        <div className={s.excelTwo}>
          <section className={s.card} aria-label="4 · Apply exactly what you saw">
            <h2 className={s.cardTitle}>4 · Apply exactly what you saw</h2>
            <p className={s.small}>Apply sends the preview id, not the file again. The server re-reads each row at write time: a row that changed since {preview ? clockWords(preview.madeAt) : 'the preview'} is not written and comes back as “changed since the preview”.</p>
            {preview && (
              <span className={s.inlineEdit}>
                <Tip help={CONTROL_HELP.importApply}>
                  <Button size="sm" variant="primary" heldReason={held ?? (preview.changes.length === 0 ? 'Nothing to apply' : left === 0 ? 'The preview is older than 15 minutes: preview again' : null)} onClick={() => void apply()}>
                    <Check size={13} aria-hidden /> {`Apply ${preview.changes.length} ${preview.changes.length === 1 ? 'change' : 'changes'}`}
                  </Button>
                </Tip>
                <Tip help={CONTROL_HELP.importCancel}><Button size="sm" onClick={cancel} heldReason={busy === 'apply' ? 'Working…' : null}>Cancel</Button></Tip>
              </span>
            )}
            {result && result.changedSincePreview.length > 0 && (
              <Banner tone="warning" title={`${result.changedSincePreview.length} ${result.changedSincePreview.length === 1 ? 'row' : 'rows'} changed since the preview`}
                action={file ? <Button size="sm" onClick={again} heldReason={held}><RotateCw size={13} aria-hidden /> Preview again</Button> : undefined}>
                {result.changedSincePreview.slice(0, 5).map((c) => `${c.key}: ${fieldWords(c.field)} is ${c.now ?? 'gone'} now (was ${c.from})`).join(' · ')}
                {result.changedSincePreview.length > 5 ? ` · +${result.changedSincePreview.length - 5} more` : ''}. Not written; the others were. Preview again to include them.
              </Banner>
            )}
          </section>
          <section className={s.card} aria-label="5 · Result">
            <h2 className={s.cardTitle}>5 · Result</h2>
            {!result ? <p className={s.muted}>Nothing is written until you apply.</p> : <>
              {result.failed.length > 0 ? (
                <Banner tone="warning" title={`Import PARTIAL: ${result.applied} applied, ${result.failed.length} FAILED`}
                  action={file ? <Button size="sm" onClick={again} heldReason={held}><RotateCw size={13} aria-hidden /> Retry the failed {result.failed.length === 1 ? 'row' : 'rows'}</Button> : undefined}>
                  {result.failed.slice(0, 3).map((f) => `${f.key}: ${f.error}`).join(' · ')}{result.failed.length > 3 ? ` · +${result.failed.length - 3} more` : ''}. Re-run applies only what is still different (applied rows are no-ops).
                </Banner>
              ) : (
                <Banner tone="success" title={`Import applied: ${result.applied} ${result.applied === 1 ? 'change' : 'changes'}${result.recascadeQueued ? `, ${numbersAgainWords(result.recascadeQueued)}` : ''}`} />
              )}
              <span className={s.resultBar} aria-hidden>
                {resultParts(result).map((p) => <span key={p.key} className={s[`res_${p.key}`]} style={{ flexGrow: p.value }} />)}
              </span>
              <p className={s.small}>{resultWords(result)}</p>
              {result.skipped.length > 0 && <DataGrid<SheetSkip> headerMenus={false} size="sm" columns={SKIP_COLUMNS} rows={result.skipped} rowKey={SKIP_KEY} />}
              <p className={s.muted}>The audit actor is Excel · you; every row names its listing, so <Link href={historyHref} className="nds-cell-title-link">History</Link> joins Excel and actions per listing.</p>
            </>}
          </section>
        </div>
      )}
      <p className={s.muted}>
        <AlertTriangle size={11} aria-hidden /> Rules on apply, all server side: FBA re-checked fail-closed at write time · Inactive never written · Amazon EU checked per product · eBay zero refused like the page action · Pin goes through the Pin step so the pin and its push commit together.
      </p>
    </div>
  )
}
