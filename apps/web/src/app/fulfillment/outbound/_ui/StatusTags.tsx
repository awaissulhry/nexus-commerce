'use client'

/**
 * Outbound v2 — the status tags (P1-wave1 §1b): ship-by, stock and a shipment's status, each one DS Tag. Words and
 * tones in `_lib/statusWords.ts` (the same the Ship queue has drawn since U2).
 */
import { Tag } from '@/design-system/primitives'
import { shipByWords, shipmentStatusWords, stockWords, urgencyOfRow, type ShipmentStatus, type ShortLine, type StockState } from '../_lib/statusWords'
import { whenWords } from '../../_lib/whenWords'
import { statusTone } from '../../_ui/statusTone'

export interface ShipByTagProps {
  /** The API's urgency (OVERDUE · TODAY · TOMORROW · THIS_WEEK · LATER · UNKNOWN). */
  urgency: string
  /** The ship-by time (ISO), or null. */
  at: string | null
  /** The clock for "in 5h"; default now. */
  now?: number
}

/** "Due today" — its title says when: "in 5h · Wed 9 Dec 18:00". */
export function ShipByTag({ urgency, at, now }: ShipByTagProps) {
  const def = urgencyOfRow(urgency)
  const when = [at ? shipByWords(at, now ?? Date.now()) : null, at ? whenWords(at, { now }) : null].filter(Boolean).join(' · ')
  return <Tag tone={def.tone} title={when || undefined}>{def.label}</Tag>
}

export interface StockTagProps {
  state: StockState
  shortLines: readonly ShortLine[]
  /** The units missing, as the server counted them; left out → counted from the lines. */
  shortUnits?: number
}

/** "Ready" / "Short 2" / "Not linked" — its title names the short lines. */
export function StockTag({ state, shortLines, shortUnits }: StockTagProps) {
  const w = stockWords({ stockState: state, shortLines, shortUnits })
  return <Tag tone={w.tone} title={w.detail}>{w.label}</Tag>
}

export interface ShipmentStatusTagProps { status: ShipmentStatus | string }

/** "Label printed", "On hold", … */
export function ShipmentStatusTag({ status }: ShipmentStatusTagProps) {
  const w = shipmentStatusWords(status)
  return <Tag tone={w.tone}>{w.label}</Tag>
}

export interface StatusTagProps {
  /** The status word as the page says it ("Processing", "Shipped"); its tone is the word's (R4, `statusTone.ts`). */
  word: string
  title?: string
}

/** Any status word as a DS Tag, in the one tone every Outbound page gives that word. */
export function StatusTag({ word, title }: StatusTagProps) {
  return <Tag tone={statusTone(word)} title={title}>{word}</Tag>
}
