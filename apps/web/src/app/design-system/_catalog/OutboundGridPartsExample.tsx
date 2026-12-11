'use client'
import { useState } from 'react'
import { Button } from '@/design-system/primitives/Button'
import { Thumbnail } from '@/design-system/components/Thumbnail'
import { BulkResultModal, bulkResultWords, type BulkResultRow } from '@/design-system/patterns'
import { GridKeyHint, GridPager, GridSheetFooter, GridToolbar, SelectAllMatching } from '@/design-system/grid/toolbars'

/**
 * Outbound v2 grid parts (2026-12-10): "Select all N matching" in the toolbar count (O02d), the ONE key hint of a grid
 * page (R-7: the sheet's round `?`, the card's pager glyph), the bulk result with Retry failed (O02d, O19b) and the 48 px
 * thumbnail of a phone order line. Verify in light and dark, at 1440 and 390 px. Keyboard: Tab reaches Select all, the
 * `?` (Enter pins the keys, Esc closes them), the glyph (focus shows the keys) and both result buttons; Esc closes a
 * result and returns focus to its button.
 */
const NOUN = { one: 'order', other: 'orders' }
const HINTS = [
  { keyLabel: '/', label: 'Search' }, { keyLabel: 'j', label: 'Next row' }, { keyLabel: 'k', label: 'Previous row' },
  { keyLabel: 'x', label: 'Tick the row' }, { keyLabel: 'Enter', label: 'Open the order' }, { keyLabel: 'Esc', label: 'Clear the ticks' },
]
const CREATED: BulkResultRow[] = [
  { id: 'o1', label: '402-6630112-7781045', ok: false, reason: 'Shipment already exists' },
  { id: 'o2', label: '028-1180442-5520311', ok: false, reason: 'Order not found' },
  { id: 'o3', label: '#1042', ok: false, reason: 'Shipment already exists' },
]
const BOUGHT: BulkResultRow[] = [
  { id: 's1', label: '402-6630112-7781045', ok: true, detail: 'DHL Paket · €6.20' },
  { id: 's2', label: '171-2210443-1180212', ok: false, detail: 'DHL Paket · €6.20', reason: 'The carrier refused the address' },
]

export function OutboundGridPartsExample() {
  const [ticked, setTicked] = useState(50)
  const [all, setAll] = useState(false)
  const [open, setOpen] = useState<null | 'failed' | 'all'>(null)
  const state = { ticked, onPage: 50, total: 64, all, noun: NOUN }
  return (
    <>
    <div id="outbound-grid-parts-example" style={{ display: 'grid', gap: 'var(--nds-space-12)', maxWidth: 960, marginBottom: 'var(--nds-space-18)' }}>
      <div style={{ border: '1px solid var(--nds-border)', borderRadius: 'var(--nds-radius-lg)', overflow: 'hidden' }}>
        <GridToolbar count={<SelectAllMatching {...state} onSelectAll={() => setAll(true)} />}>
          <Button size="sm" variant="link" onClick={() => { setTicked(ticked === 50 ? 3 : 50); setAll(false) }}>
            {ticked === 50 ? 'Tick 3' : 'Tick the page'}
          </Button>
        </GridToolbar>
        <GridPager page={1} pageCount={2} pageSize={50} onPage={() => {}} onPageSize={() => {}} left={<GridKeyHint hints={HINTS} placement="pager" />} />
        <div style={{ display: 'flex', justifyContent: 'flex-end', padding: 'var(--nds-space-6) var(--nds-space-12)', borderTop: '1px solid var(--nds-border)' }}>
          <GridKeyHint hints={HINTS} placement="sheet" />
        </div>
      </div>
      <div style={{ display: 'flex', gap: 'var(--nds-space-8)', alignItems: 'center', flexWrap: 'wrap' }}>
        <Button onClick={() => setOpen('failed')}>Show a failed list</Button>
        <Button onClick={() => setOpen('all')}>Show every row</Button>
        <Thumbnail src={null} alt="GALE jacket" />
        <Thumbnail src={null} alt="GALE jacket" size="lg" />
      </div>
      <BulkResultModal
        open={open === 'failed'} onClose={() => setOpen(null)}
        title="3 orders got no shipment" subtitle={`${bulkResultWords(61, 64, { one: 'shipment', other: 'shipments' }, 'were created')}.`}
        rows={CREATED} note="The created shipments moved to Shipments. These orders stay in the queue."
        retry={{ label: 'Retry 3 failed', onRetry: () => setOpen(null) }}
      />
      <BulkResultModal
        open={open === 'all'} onClose={() => setOpen(null)} list="all" labels={{ done: 'Bought' }}
        title={bulkResultWords(1, 2, { one: 'label', other: 'labels' }, 'bought', '€6.20')} subtitle="One label failed. Nothing was charged for it."
        rows={BOUGHT} note="Labels bought here are in Label printed. Each opens in its own tab to print."
        retry={{ label: 'Retry failed (1) · €6.20', onRetry: () => setOpen(null) }}
        extra={<Button variant="primary" onClick={() => setOpen(null)}>Open 1 label</Button>}
      />
    </div>
    {/* The ONE footer of a docked sheet page (round 2, L2): count · pages + rows per page (past one page) · `?`. */}
    <div id="outbound-sheet-footer-example" style={{ maxWidth: 960, marginBottom: 'var(--nds-space-18)', border: '1px solid var(--nds-border)', borderRadius: 'var(--nds-radius-lg)', overflow: 'hidden' }}>
      <GridSheetFooter count="64 orders" hints={HINTS} pager={{ page: 1, pageCount: 2, pageSize: 50, onPage: () => {}, onPageSize: () => {} }} />
    </div>
    </>
  )
}
