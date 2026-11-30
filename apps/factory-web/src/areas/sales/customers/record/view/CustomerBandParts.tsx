'use client'

import { Archive, ArrowLeftRight, Ban, Check, CircleDashed, Clock, Mail, Pause } from 'lucide-react'
import type { ReactNode } from 'react'
import { Pill, Tag, type Tone } from '@nexus/ui/primitives'
import { useT } from '../../../../../lib/i18n/provider'
import { STATUS_TONE } from '../../../../parties/_shared/model'
import { customerLetterOf, needChipsOf, type CustomerBandStatus, type CustomerNeeds, type NeedKind } from '../band-status'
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

// ---- owr-b-12 (12.2; BASE look B-7 (1)(2); prototype rec.js:190 custBand `flag t-red` / `flag t-emerald`, rec.js:171 needChips, v2.css:78
// `.flag` = the tone's soft ground, its words and a 1 px rule in the tone; the tones v2.css:7 blue · :12 yellow · :13 emerald · :14 red,
// dark :18/:23/:24/:25) — each band chip in the design's group tone with its outline (customer-band.css `.fw-cub-chip.is-<tone>`). The DS
// success pill is blue in this theme, so "Active" takes the grid's emerald tone, as the order sheet does (lib/order-cells/order-cells.css:201-210).
type ChipTone = 'emerald' | 'red' | 'blue' | 'yellow' | 'slate'
/** The design's tone of a DS tone (the customer's own states the design does not draw keep their DS meaning in a group tone). */
const CHIP_TONE: Readonly<Record<Tone, ChipTone>> = { success: 'emerald', danger: 'red', info: 'blue', warning: 'yellow', neutral: 'slate' }
/** The class a band chip adds to its DS Pill / Tag: the design's flag in that tone. */
export function chipClassOf(tone: Tone): string {
  return `fw-cub-chip is-${CHIP_TONE[tone]}`
}
// ---- end owr-b-12

/** The band's ONE status chip: "On hold" (red) / "Active" (emerald) as the design, else the customer's own state in its tone. */
export function CustomerStatus({ status }: { readonly status: CustomerBandStatus }) {
  const t = useT('parties')
  const tone: Tone = status === 'ON_HOLD' ? 'danger' : STATUS_TONE[status]
  return (
    <Pill tone={tone} icon={ICON[status]} className={chipClassOf(tone)}>
      {status === 'ON_HOLD' ? t('customers.band.onHold') : t(`status.${status}`)}
    </Pill>
  )
}

// ---- owr-b-5a (the base lead's Decide 2 b; prototype rec.js `needChips`): what waits, as chips after the status (none at 0) ----
const NEED: Readonly<Record<NeedKind, { readonly tone: 'info' | 'warning' | 'danger'; readonly icon: ReactNode }>> = {
  toConfirm: { tone: 'info', icon: <Mail size={12} aria-hidden /> },
  asks: { tone: 'warning', icon: <ArrowLeftRight size={12} aria-hidden /> },
  late: { tone: 'danger', icon: <Clock size={12} aria-hidden /> },
}

/** The need chips — the band's tags after its ONE status pill: "2 to confirm" (blue) · "1 ask" (yellow) · "1 late" (red), each only
 * when something waits (band-status needChipsOf). */
export function CustomerNeedChips({ needs }: { readonly needs: CustomerNeeds | null | undefined }) {
  const t = useT('parties')
  const chips = needChipsOf(needs)
  if (chips.length === 0) return null
  return (
    <>
      {chips.map((chip) => (
        <Tag key={chip.kind} tone={NEED[chip.kind].tone} className={chipClassOf(NEED[chip.kind].tone)}>
          {NEED[chip.kind].icon} {t(`customers.band.need.${chip.kind}`, { count: chip.count })}
        </Tag>
      ))}
    </>
  )
}
// ---- end owr-b-5a
