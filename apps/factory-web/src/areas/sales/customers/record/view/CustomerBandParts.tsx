'use client'

import { Archive, ArrowLeftRight, Ban, Check, CircleDashed, Clock, Mail, Pause, Tag as TagIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { Pill, Tag, type Tone } from '@nexus/ui/primitives'
import { useT } from '../../../../../lib/i18n/provider'
import { chipClassOf } from '../../../../_shared/record-frame/band-chip'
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
  priceAsks: { tone: 'warning', icon: <TagIcon size={12} aria-hidden /> }, // owr-s4-f3 (row 13; design rec.js:171 'tag')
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

/** owr-s2-29: the tones a tab's count takes when it needs you (prototype rec.js:187 custTabsOf). */
export type TabNeedTone = 'red' | 'blue' | 'yellow'

/**
 * owr-s2-29 (look round 3, C-O9 tabs; prototype rec.js:22 `recTabs` + v2.css:115 `.tab .n` on the tab's tone, q-order.css:25 `.qdot`) — a
 * tab whose count NEEDS you: its words, then the count as a chip of the tone (red "Late or a problem", blue "Your turn", yellow "It needs
 * you"), bold; a tab that needs you with no count gets the design's small solid dot (its words for a screen reader). The hint is written
 * only then. A count that needs nothing stays the DS tab's own grey pill (TabItem.count). DS tokens only (the grid tones).
 */
export function NeedTabLabel({ label, count, tone, tip }: { readonly label: string; readonly count: number | null; readonly tone: TabNeedTone; readonly tip: string }) {
  return (
    <span className="fw-cub-tab" title={tip}>
      {label}
      {count !== null ? (
        <span className={`fw-cub-tabn is-${tone}`} aria-label={`${count} · ${tip}`}>
          {count}
        </span>
      ) : (
        <i className={`fw-cub-tabdot is-${tone}`} role="img" aria-label={tip} />
      )}
    </span>
  )
}
