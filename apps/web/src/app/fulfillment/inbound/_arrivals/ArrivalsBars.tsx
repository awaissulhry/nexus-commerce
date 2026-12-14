'use client'

/**
 * ISR v2 IN-2 — the two bars under the Inbound strip (boards I01, I03, I07; IB-3 N11), from GET /fulfillment/inbound/kpis:
 *
 * - Arriving: "6 shipments on the way · 808 units · 2 late" over a StageBar share of the ETA parts. Late is the strip's
 *   Late filter (I07); the other chips are the list's ETA filter (`eta=`). A press toggles; Esc clears.
 * - Today: "24 units in · 1 of 2 due arrived" over Arrived / Not here yet (a read-only legend).
 * A failed read says "—", never 0.
 */
import { StageBar } from '@/design-system/charts/stage-bar'
import { arrivingSegments, todaySegments, type ArrivalsKpis } from './arrivalsModel'
import s from './arrivals.module.css'

export interface ArrivalsBarsProps {
  kpis: ArrivalsKpis | null
  /** The Arriving numbers could not be read (the read failed, or the answer has no `arriving`). */
  failed: boolean
  /** The same for Today. */
  todayFailed?: boolean
  selected: readonly string[]
  onSelect: (id: string | null) => void
  phone?: boolean
}

const n = (v: number) => v.toLocaleString('en-GB')

export function ArrivalsBars({ kpis, failed, todayFailed = failed, selected, onSelect, phone = false }: ArrivalsBarsProps) {
  const a = kpis?.arriving ?? null
  const t = kpis?.today ?? null
  const status = (has: boolean, bad: boolean) => (has ? 'ready' : bad ? 'failed' : 'loading') as 'ready' | 'failed' | 'loading'
  return (
    <div className={s.bars}>
      <StageBar
        label="Arriving"
        title="Arriving"
        summary={a ? (
          <>
            <b>{n(a.shipments)}</b> {a.shipments === 1 ? 'shipment' : 'shipments'} on the way · <b>{n(a.units)}</b> units
            {a.parts.late > 0 && <> · <span className="is-late">{n(a.parts.late)} late</span></>}
          </>
        ) : failed ? '—' : '…'}
        segments={arrivingSegments(a)}
        status={status(!!a, failed)}
        summaryTitle={failed && !a ? 'The arriving numbers could not be read' : undefined}
        noun="shipments"
        selected={selected}
        onSelect={onSelect}
        labels={{ empty: 'Nothing is on the way' }}
        phone={phone ? 'scroll' : undefined}
      />
      {t && t.due > 0 ? (
        <StageBar
          label="Today"
          title="Today"
          size="sm"
          headOnly={phone}
          summary={<><b>{n(t.unitsIn)}</b> units in · <b>{n(t.arrived)}</b> of {n(t.due)} due arrived</>}
          summaryTitle={`${n(t.unitsIn)} units received today; ${n(t.arrived)} of the ${n(t.due)} shipments due today arrived`}
          segments={todaySegments(t)}
          noun="shipments"
        />
      ) : (
        <StageBar
          label="Today"
          title="Today"
          size="sm"
          headOnly
          summary={t ? <>Nothing due today · <b>{n(t.unitsIn)}</b> units in</> : todayFailed ? '—' : '…'}
          summaryTitle={todayFailed && !t ? "Today's numbers could not be read" : undefined}
          status={status(!!t, todayFailed)}
          segments={[]}
        />
      )}
    </div>
  )
}
