'use client'

/** Outbound › MCF orders — the row parts the grid and the phone cards share (visual pass, boards O27 / O27Phone). */
import { memo } from 'react'
import { MilestoneTracker } from '@/design-system/components/MilestoneTracker'
import type { McfRowView } from './mcfModel'
import s from './mcf.module.css'

/** Board O27: the row's line through Amazon's steps, the current one lit and its word, "Step 4 of 5 · read Today 10:30". */
export const StatusCell = memo(function StatusCell({ data }: { data?: McfRowView }) {
  if (!data) return null
  return (
    <span className={s.steps} title={data.status.sub}>
      <MilestoneTracker layout="compact" steps={data.steps} label={`${data.orderNumber} at Amazon`} />
    </span>
  )
})

/** Board O27: the tracking dot after the Amazon ref (filled once Amazon gave a number; the number in its title). */
export function TrackDot({ row }: { row: McfRowView }) {
  return (
    <span className={s.track} data-on={row.tracked ? '' : undefined} title={row.trackingText}>
      <span className={s.trackDot} aria-hidden />
      <span className={row.tracked ? s.trackText : 'nds-vh'}>{row.trackingText}</span>
    </span>
  )
}
