'use client'

/**
 * ISR v2 IN-14 — the Problems page's own states (board I39) that are not the area's shared ones:
 *
 *   ReadOnlyBanner     403 on writes (needs Manage inbound): "You can read problems but not change them".
 *   ArrivedBanner      live: "1 new problem · Late: DRG-INV-88120 not arrived 2 days after the ETA" + Show it.
 *
 * The others are drawn where they live: loading (tiles "…", the grid's overlay), empty per tab and filtered-empty
 * (`emptyWords`), read failed + Try again (`ReadError`), refresh failed (`RefreshFailedBanner`), 409 single (in the move
 * dialog, the note kept) and bulk partly done (`bulkWords` in the conflict banner), PDF failed (in `SupplierReport`).
 */
import { Lock } from 'lucide-react'
import { Banner } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import type { ProblemRow } from './problemsModel'

/** "Late: DRG-INV-88120 not arrived 2 days after the ETA". */
export function arrivedLine(r: Pick<ProblemRow, 'reason' | 'shipmentName' | 'happened'>): string {
  return `${r.reason}: ${r.shipmentName} · ${r.happened}`
}

export function ReadOnlyBanner() {
  return (
    <Banner tone="info" icon={<Lock size={18} aria-hidden />} title="You can read problems but not change them">
      Ask an admin of this business for Manage inbound.
    </Banner>
  )
}

export function ArrivedBanner({ rows, touch, onShow, onDismiss }: {
  rows: readonly ProblemRow[]; touch: boolean; onShow: () => void; onDismiss: () => void
}) {
  if (rows.length === 0) return null
  const n = rows.length
  return (
    <Banner
      tone="info"
      title={`${n} new ${n === 1 ? 'problem' : 'problems'}`}
      action={<Button size="sm" variant="secondary" touch={touch} onClick={onShow}>Show {n === 1 ? 'it' : 'them'}</Button>}
      onDismiss={onDismiss}
    >
      {rows.slice(0, 2).map(arrivedLine).join(' · ')}{n > 2 ? ` · and ${n - 2} more` : ''}
    </Banner>
  )
}
