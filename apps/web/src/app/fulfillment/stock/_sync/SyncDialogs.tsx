'use client'

/**
 * ISR v2 ST-13 — the page's own dialogs (boards S13, S13s):
 *
 *   useEuConfirm      Amazon EU one quantity: the server answered 409 euExpandRequired with the true scope (nothing was
 *                     written). One confirm "This covers ALL Amazon EU markets", then the page resends with expandEuAligned.
 *   ExcelRoundTrip    the header's "Excel round trip": the existing Excel export / import flow (the old SyncExcelBar), its
 *                     export scoped to the filters on the page. ST-14 (board S18b) rebuilds it.
 */
import { useCallback, useRef, useState, type ReactNode } from 'react'
import { Modal } from '@/design-system/components'
import { DataGrid, type Column } from '@/design-system/grid/datagrid'
import { Button } from '@/design-system/primitives'
import { actionLabel } from '../sync-control/sync-control-shared'
import SyncExcelBar from '../sync-control/SyncExcelBar'
import { EU_CONFIRM_TITLE, type EuPreview } from './syncModel'
import s from './sync.module.css'

interface EuAsk { action: string; sentence: string; preview: EuPreview[]; addedRows: number }

const EU_KEY = (p: EuPreview) => p.sku
const EU_COLUMNS: Array<Column<EuPreview>> = [
  { key: 'sku', label: 'SKU', width: 200, render: (p) => <span className={s.mono}>{p.sku}</span> },
  { key: 'markets', label: 'Markets it will also cover', render: (p) => p.addedMarkets.join(' · ') || '—' },
]

/** One EU confirm per page: render `dialog`, await `ask` (true = resend with expandEuAligned). */
export function useEuConfirm(): { dialog: ReactNode; ask: (request: EuAsk) => Promise<boolean> } {
  const [request, setRequest] = useState<EuAsk | null>(null)
  const resolver = useRef<((ok: boolean) => void) | null>(null)
  const ask = useCallback((next: EuAsk) => new Promise<boolean>((resolve) => { resolver.current = resolve; setRequest(next) }), [])
  const finish = (ok: boolean) => { resolver.current?.(ok); resolver.current = null; setRequest(null) }
  const skus = request?.preview.length ?? 0
  const dialog = request ? (
    <Modal open onClose={() => finish(false)} size="md" title={EU_CONFIRM_TITLE}
      subtitle={`${skus} ${skus === 1 ? 'SKU' : 'SKUs'}${request.addedRows ? ` · ${request.addedRows} more ${request.addedRows === 1 ? 'row' : 'rows'}` : ''}`}
      footer={<>
        <Button onClick={() => finish(false)}>Cancel</Button>
        <Button variant="primary" onClick={() => finish(true)}>{`${actionLabel(request.action)} on all EU markets`}</Button>
      </>}>
      <div className={s.dialogBody}>
        <p>{request.sentence} Nothing was written.</p>
        {skus > 0 && <DataGrid<EuPreview> size="sm" headerMenus={false} columns={EU_COLUMNS} rows={request.preview} rowKey={EU_KEY} />}
        <p className={s.muted}>It never expands into a closed market. The server answered 409 euExpandRequired with this true scope.</p>
      </div>
    </Modal>
  ) : null
  return { dialog, ask }
}

/**
 * Drawn as a card under the header (not a dialog): the old bar's import preview is its own overlay, and a dialog around
 * it would trap it.
 */
export function ExcelRoundTrip({ onClose, exportQuery, notify, onApplied }: {
  onClose: () => void
  exportQuery: string
  notify: (msg: string) => void
  onApplied: () => void
}) {
  return (
    <section className={s.excelCard} aria-label="Excel round trip">
      <div className={s.excelText}>
        <b>Excel round trip</b>
        <span className={s.muted}>Export the rows in view (Listings and Routes sheets, the filters on this page apply), edit them in Excel, import them back: a preview shows every change before anything is written. Amazon FBA rows come through greyed and locked.</span>
      </div>
      <div className={s.excelRow}>
        <SyncExcelBar exportQuery={exportQuery} notify={notify} onApplied={onApplied} />
        <Button size="sm" variant="ghost" onClick={onClose}>Close</Button>
      </div>
    </section>
  )
}
