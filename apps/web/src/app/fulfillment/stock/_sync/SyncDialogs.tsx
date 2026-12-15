'use client'

/**
 * ISR v2 ST-13 — the page's own dialogs (boards S13, S13s):
 *
 *   useEuConfirm      Amazon EU one quantity: the server answered 409 euExpandRequired with the true scope (nothing was
 *                     written). One confirm "This covers ALL Amazon EU markets", then the page resends with expandEuAligned.
 *                     (The Excel round trip is SyncExcel since ST-14, board S18b.)
 */
import { useCallback, useMemo, useRef, useState, type ReactNode } from 'react'
import { Modal } from '@/design-system/components'
import { DataGrid, type Column } from '@/design-system/grid/datagrid'
import { Button } from '@/design-system/primitives'
import { actionLabel } from '../sync-control/sync-control-shared'
import { RowIdentity } from '../../_ui/table/RowIdentity'
import { EU_CONFIRM_TITLE, listingName, type EuPreview, type Row } from './syncModel'
import s from './sync.module.css'

interface EuAsk { action: string; sentence: string; preview: EuPreview[]; addedRows: number }

const EU_KEY = (p: EuPreview) => p.sku
const EU_COLUMNS = (bySku: ReadonlyMap<string, Row>): Array<Column<EuPreview>> => [
  { key: 'sku', label: 'Product', width: 300, render: (p) => { const r = bySku.get(p.sku); return <RowIdentity row={p} image={r?.imageUrl} sku={p.sku} title={r ? listingName(r) : p.sku} /> } },
  { key: 'markets', label: 'Markets it will also cover', render: (p) => p.addedMarkets.join(' · ') || '—' },
]

/** One EU confirm per page: render `dialog`, await `ask` (true = resend with expandEuAligned). */
export function useEuConfirm(rows: readonly Row[]): { dialog: ReactNode; ask: (request: EuAsk) => Promise<boolean> } {
  const [request, setRequest] = useState<EuAsk | null>(null)
  const columns = useMemo(() => EU_COLUMNS(new Map(rows.map((r) => [r.sku, r]))), [rows])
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
        {skus > 0 && <DataGrid<EuPreview> size="sm" headerMenus={false} columns={columns} rows={request.preview} rowKey={EU_KEY} />}
        <p className={s.muted}>It never expands into a closed market. The server answered 409 euExpandRequired with this true scope.</p>
      </div>
    </Modal>
  ) : null
  return { dialog, ask }
}
