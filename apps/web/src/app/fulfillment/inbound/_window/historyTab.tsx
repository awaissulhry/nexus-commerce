'use client'

/**
 * ISR v2 IN-6 — the window's History tab (board I17 WindowHistory): All · Status · Edits · Receipts, newest first, each
 * row "when · icon · what happened · where / how" (`historyModel.historyRows`). QC decisions are not in this list yet
 * (their own table): a held note with the link to Quality check › Decided.
 */
import { useState } from 'react'
import { ArrowRight, FileText, Info, Package, Pencil, ShieldCheck, Trash2, TriangleAlert } from 'lucide-react'
import { Banner, Card, EmptyState } from '@/design-system/components'
import { SegmentedControl } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { HISTORY_FILTERS, QC_NOT_HERE, historyRows, type HistoryFilter, type HistoryKind } from './historyModel'
import type { WindowShipment } from './windowModel'
import s from './window.module.css'

const ICON: Record<HistoryKind, typeof Package> = {
  receipt: Package, hold: ShieldCheck, status: ArrowRight, edit: Pencil, created: FileText, trash: Trash2, late: TriangleAlert,
}

export function HistoryTab({ shipment, decidedHref, showQcNote = true }: { shipment: WindowShipment; decidedHref: string; showQcNote?: boolean }) {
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
          <EmptyState title="Nothing here yet" description={filter === 'all' ? 'Status moves, edits and receipts show here.' : 'Nothing of this kind yet. All shows everything.'} />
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
      {showQcNote && (
        <Banner tone="neutral" icon={<Info size={16} aria-hidden />} title={QC_NOT_HERE.title}>
          {QC_NOT_HERE.body} <Link href={decidedHref} className={s.inlineLink}>{QC_NOT_HERE.link}</Link>{QC_NOT_HERE.after}
        </Banner>
      )}
    </div>
  )
}
