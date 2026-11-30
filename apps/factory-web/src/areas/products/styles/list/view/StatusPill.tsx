'use client'

import { CheckCheck, FileText, Lock } from 'lucide-react'
import { Pill } from '@nexus/ui/primitives'
import type { StyleRow } from '../../api'
import { STATUS_LOOK } from '../list-model'
import './status-pill.css'

const ICON = { checks: CheckCheck, file: FileText, lock: Lock } as const

/** owb-pd-lm2: a product's status chip — one look on the list, the phone card and the band (prototype PROD_ST: tone and icon).
 *  owb-pd-wf2: Active draws the design's green (the grid's emerald tone, `status-pill.css`). */
export function StatusPill({ status, label }: { status: StyleRow['status']; label: string }) {
  const look = STATUS_LOOK[status]
  const Icon = ICON[look.icon]
  return (
    <Pill tone={look.tone} className={look.emerald ? 'fw-pd-st is-emerald' : 'fw-pd-st'} icon={<Icon size={12} aria-hidden />}>
      {label}
    </Pill>
  )
}
