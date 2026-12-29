'use client'

/**
 * ISR v2 IN-6 — the window's History tab (board I17 WindowHistory): All · Status · Edits · Receipts · Quality, newest first,
 * each row "when · icon · what happened · where / how" (`historyModel.historyRows`). Under it, where the rest stands: the
 * decisions of every shipment (Quality check › Decided) and the moves of a problem (the Problems tab).
 */
import { useState } from 'react'
import { ArrowRight, FileText, Package, Pencil, ShieldCheck, Trash2, TriangleAlert } from 'lucide-react'
import { Card, EmptyState } from '@/design-system/components'
import { SegmentedControl } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { HISTORY_FILTERS, historyRows, type HistoryFilter, type HistoryKind } from './historyModel'
import type { WindowShipment } from './windowModel'
import s from './window.module.css'

const ICON: Record<HistoryKind, typeof Package> = {
  receipt: Package, hold: ShieldCheck, passed: ShieldCheck, scrapped: Trash2, status: ArrowRight, edit: Pencil, created: FileText, trash: Trash2, late: TriangleAlert,
}

/** `decidedHref` null: an old send to Amazon, it was never in Quality check. */
export function HistoryTab({ shipment, decidedHref }: { shipment: WindowShipment; decidedHref: string | null }) {
  const [filter, setFilter] = useState<HistoryFilter>('all')
  const rows = historyRows(shipment, filter)
  return (
    <div className={s.stack}>
      <div>
        <SegmentedControl ariaLabel="Show in the history" size="sm" value={filter} onChange={(v) => setFilter(v as HistoryFilter)}
          options={HISTORY_FILTERS.map((f) => ({ value: f.id, label: f.label }))} />
      </div>
      <Card header="History · newest first" headingLevel={3}>
        {rows.length === 0 ? (
          <EmptyState title="Nothing here yet" description={filter === 'all' ? 'Status moves, edits, receipts and decisions of Quality check show here.' : 'Nothing of this kind yet. All shows everything.'} />
        ) : (
          <ol className={s.history}>
            {rows.map((r) => {
              const Icon = ICON[r.kind]
              return (
                <li key={r.id} className={s.historyRow}>
                  <span className={s.historyWhen}>{r.when}</span>
                  <Icon size={14} aria-hidden className={s.historyIcon} />
                  <span>
                    <span className={s.historyTitle}>{r.title}</span>
                    {r.sub && <span className="nds-cell-sub">{r.sub}</span>}
                  </span>
                </li>
              )
            })}
          </ol>
        )}
      </Card>
      {decidedHref && (
        <p className={s.note}>
          The decisions of every shipment: <Link href={decidedHref} className={s.inlineLink}>Quality check › Decided</Link>. What was done about a problem shows on the Problems tab.
        </p>
      )}
    </div>
  )
}
