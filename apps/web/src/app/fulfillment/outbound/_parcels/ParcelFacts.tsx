'use client'

/**
 * Part shipments (PR A) — the facts of one parcel in the order drawer, from the design system: its number in the
 * parcel set, a held parcel's reason ("Waiting for stock": release it when the stock lands), its lines, and its own
 * channel upload state.
 */
import { Pill } from '@/design-system/primitives'
import { parcelLinesWords, parcelTitle, parcelUpload, type ParcelFactsInput } from './parcelModel'
import s from './parcels.module.css'

export function ParcelFacts({ parcel, live, channel }: { parcel: ParcelFactsInput; live: ParcelFactsInput[]; channel: string }) {
  const title = parcelTitle(parcel, live)
  const upload = parcelUpload(parcel, channel, live.length)
  return (
    <div className={s.facts}>
      {title && <span className={s.title}>{title}</span>}
      <div className={s.pills}>
        {parcel.status === 'ON_HOLD' && parcel.heldReason && (
          <Pill tone="warning" title="Release it when the stock lands">{parcel.heldReason}</Pill>
        )}
        <Pill tone={upload.tone} title={upload.title}>{upload.label}</Pill>
      </div>
      {parcel.items.length > 0 && <span className={s.lines}>{parcelLinesWords(parcel)}</span>}
    </div>
  )
}
