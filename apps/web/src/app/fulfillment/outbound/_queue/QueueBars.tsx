'use client'

/**
 * Outbound › Ship queue — the Due bar beside the Today bar (visual pass P1 §3.1; boards O02 / O03 / O05 / O02ShipQueuePhone).
 *
 * - Due: a StageBar share of the tab's six ship-by parts. A chip is the Due filter: pressing it adds or drops that part
 *   (the toolbar's Due chip shows the same pick); ← → walk the chips, Space / Enter press, Esc clears. A failed read
 *   says "—", never 0.
 * - Today (GET /outbound/today): "2 shipped · 3 labelled · 7 to go of 12 due · 2 late from before" over a small bar of the
 *   orders due today. At 1440 it sits to the right of the Due bar; on a phone under it, one line (its words in its title).
 */
import { StageBar } from '@/design-system/charts/stage-bar'
import type { ShipQueueTab, Urgency } from '../_lib/outboundParams'
import {
  dueEmptyWords, dueSegments, dueSummary, todayFullWords, todayLateWords, todaySegments, todayToGo, type TodayView,
} from './queueBarsModel'
import type { QueueAnswer } from './queueModel'
import s from './queue.module.css'

export type TodayRead = { kind: 'loading' } | { kind: 'failed' } | { kind: 'ok'; today: TodayView }

export interface QueueBarsProps {
  tab: ShipQueueTab
  answer: QueueAnswer | null
  /** The queue read failed with no rows to show. */
  failed: boolean
  urgency: readonly Urgency[]
  onUrgency: (u: Urgency | null) => void
  today: TodayRead
  phone?: boolean
  /** A search or filter is on: an empty bar says nothing matches, not "0 ready". */
  filtered?: boolean
}

export function QueueBars({ tab, answer, failed, urgency, onUrgency, today, phone = false, filtered = false }: QueueBarsProps) {
  const sum = dueSummary(answer, tab)
  const dueStatus = sum ? 'ready' : failed ? 'failed' : 'loading'
  return (
    <div className={s.dueRow}>
      <StageBar
        label="Due"
        title="Due"
        summary={sum && filtered && sum.total === 0 ? 'No orders match' : sum ? (
          <><b>{sum.total}</b> {sum.noun}{sum.late > 0 && <> · <span className="is-late">{sum.late} late</span></>}</>
        ) : dueStatus === 'failed' ? '—' : '…'}
        segments={dueSegments(answer)}
        status={dueStatus}
        noun="orders"
        selected={urgency}
        onSelect={(id) => onUrgency(id as Urgency | null)}
        labels={{ empty: dueEmptyWords(tab, filtered) }}
        phone={phone ? 'scroll' : undefined}
      />
      <TodayBar today={today} phone={phone} />
    </div>
  )
}

function TodayBar({ today, phone }: { today: TodayRead; phone: boolean }) {
  if (today.kind !== 'ok') {
    return (
      <StageBar label="Today" title="Today" size="sm" headOnly={phone}
        summary={today.kind === 'failed' ? '—' : '…'}
        status={today.kind === 'failed' ? 'failed' : 'loading'}
        segments={[]}
        summaryTitle={today.kind === 'failed' ? "Today's numbers could not be read" : undefined}
      />
    )
  }
  const t = today.today
  const late = t.lateBefore > 0 ? <> · <span className="is-late">{todayLateWords(t.lateBefore)}</span></> : null
  if (t.due === 0) {
    return <StageBar label="Today" title="Today" size="sm" headOnly summary={<>Nothing due today{late}</>} summaryTitle={todayFullWords(t)} segments={[]} />
  }
  const words = (
    <><b>{t.shipped}</b> shipped · <b>{t.labelled}</b> labelled · <b>{todayToGo(t)}</b> to go{phone ? null : <> of {t.due} due</>}{late}</>
  )
  return (
    <StageBar label={todayFullWords(t)} title="Today" size="sm" headOnly={phone} summary={words} summaryTitle={todayFullWords(t)} segments={todaySegments(t)} />
  )
}
