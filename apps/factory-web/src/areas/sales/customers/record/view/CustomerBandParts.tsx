'use client'

import { Archive, Ban, Check, CircleDashed, Pause } from 'lucide-react'
import type { ReactNode } from 'react'
import { Pill } from '@nexus/ui/primitives'
import { useT } from '../../../../../lib/i18n/provider'
import { STATUS_TONE } from '../../../../parties/_shared/model'
import { customerLetterOf, type CustomerBandStatus } from '../band-status'
import './customer-band.css'

/**
 * owr-b-5a (plan § 3 D12, sample band 1; R2 § 3 F2; prototype rec.js `custBand`, ui.js `avatar`, v2.css `.av` / `.flag`) — the parts the
 * customer band puts in the record frame's design band: the picture (the customer's letter in a 32 px round tile, emerald, as the
 * design's `custFace`; letters only, never a photo: plan D13) and the ONE status (Active with a check, On hold with a pause; a prospect,
 * a blocked or an archived customer in its own word). DS parts and tokens only; fetches nothing.
 */

/** The customer's picture: its letter (decorative: the name stands in words beside it). */
export function CustomerLetter({ name }: { readonly name: string }) {
  return (
    <span className="fw-cub-pic" aria-hidden="true">
      {customerLetterOf(name)}
    </span>
  )
}

const ICON: Readonly<Record<CustomerBandStatus, ReactNode>> = {
  ACTIVE: <Check size={12} aria-hidden />,
  ON_HOLD: <Pause size={12} aria-hidden />,
  PROSPECT: <CircleDashed size={12} aria-hidden />,
  BLOCKED: <Ban size={12} aria-hidden />,
  ARCHIVED: <Archive size={12} aria-hidden />,
}

/** The band's ONE status chip: "On hold" (red) / "Active" (green) as the design, else the customer's own state in its tone. */
export function CustomerStatus({ status }: { readonly status: CustomerBandStatus }) {
  const t = useT('parties')
  return (
    <Pill tone={status === 'ON_HOLD' ? 'danger' : STATUS_TONE[status]} icon={ICON[status]}>
      {status === 'ON_HOLD' ? t('customers.band.onHold') : t(`status.${status}`)}
    </Pill>
  )
}
