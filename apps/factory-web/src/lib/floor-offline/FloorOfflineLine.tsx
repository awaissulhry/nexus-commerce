'use client'

import { Check, WifiOff } from 'lucide-react'
import { useFloorWords } from '../floor-words/FloorWords'
import { formatNumber } from '../i18n/format'
import { useLocale } from '../i18n/provider'
import './floor-offline.css'

/**
 * owr-b-32 (32.5, look S5 W-84 (1); shared-asks 2026-11-30 12:11 (1)) — the floor's "no network" line as the design draws it: ONE low line in
 * the foot of every floor page, "No network. Your work is saved on this phone." and a yellow chip "✓ n wait" (prototype js/fplus.js:103
 * `fNet`: nothing while the network is there; `n` = the actions saved on the phone, `S.log.filter((l) => l.q).length`; the words
 * fplus.js:14 `noNet`, `netWait`). It stands in for the DS OfflineBanner's big card at the TOP on the floor (packages/ui
 * floor/OfflineBanner.tsx, frozen). A part of factory-web (BASE's); WHERE it sits is the floor frame's (S5 places it in the frame's foot).
 * Its words: the catalogue `floor-offline` (en + it); in Urdu the floor's two-line label (lib/floor-words) — the Urdu drafts and the
 * catalogue's place in FLOOR_NAMESPACES are the floor's (S5).
 */
export const FLOOR_OFFLINE_NAMESPACE = 'floor-offline'

export interface FloorOfflineLineProps {
  /** The network as the floor frame knows it: the line shows only while it is gone (the design's fNet draws nothing online). */
  readonly online: boolean
  /** The floor actions saved on this phone, not yet sent (the frame's queue count); a missing or negative count says 0. */
  readonly waiting: number
}

/** The count the chip says: a whole number, never below 0. */
export function waitingCountOf(waiting: number): number {
  return Number.isFinite(waiting) && waiting > 0 ? Math.floor(waiting) : 0
}

export function FloorOfflineLine({ online, waiting }: FloorOfflineLineProps) {
  const w = useFloorWords(FLOOR_OFFLINE_NAMESPACE)
  const locale = useLocale()
  if (online) return null
  return (
    <div className="fw-fnet" role="status">
      <WifiOff className="fw-fnet-icon" aria-hidden="true" />
      <div className="fw-fnet-words">{w('line')}</div>
      <span className="fw-fnet-wait">
        <Check aria-hidden="true" />
        <b>{formatNumber(waitingCountOf(waiting), locale)}</b> {w('wait')}
      </span>
    </div>
  )
}
