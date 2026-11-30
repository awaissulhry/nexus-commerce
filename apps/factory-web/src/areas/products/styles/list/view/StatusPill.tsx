'use client'

import { Check, CheckCheck, FileText, Lock } from 'lucide-react'
import { Pill } from '@nexus/ui/primitives'
import type { StyleRow } from '../../api'
import { READY_LOOK, STATUS_LOOK } from '../list-model'
import './status-pill.css'

const ICON = { checks: CheckCheck, check: Check, file: FileText, lock: Lock } as const

/** owb-pd-lm2: a product's status chip — one look on the list, the phone card and the band (prototype PROD_ST: tone and icon).
 *  owb-pd-wf2: Active draws the design's green (the grid's emerald tone, `status-pill.css`). owr-s4-14b (look SP-1 a; prototype
 *  prod.js:15 PROD_ST.ready = violet, check, "Ready for release"): a draft with nothing before release (`ready`) is ONE violet chip. */
export function StatusPill({ status, label, ready = false }: { status: StyleRow['status']; label: string; ready?: boolean }) {
  const look = ready && status === 'DRAFT' ? READY_LOOK : STATUS_LOOK[status]
  const Icon = ICON[look.icon]
  return (
    <Pill tone={look.tone} className={look.emerald ? 'fw-pd-st is-emerald' : look.violet ? 'fw-pd-st is-violet' : 'fw-pd-st'} icon={<Icon size={12} aria-hidden />}>
      {label}
    </Pill>
  )
}
