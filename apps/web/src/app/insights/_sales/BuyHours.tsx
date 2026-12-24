'use client'

/** When people buy: orders by hour, for each day of a short period, else for the seven days of the week. Hours that are still to come are striped. */
import { Heatmap } from '@/design-system/components'
import type { PeriodView, SalesAnswer } from '../_lib/answers'
import { dayWithName, plural, WEEKDAYS } from '../_lib/words'

export function BuyHours({ when, period, narrow }: { when: SalesAnswer['when']; period: PeriodView; narrow: boolean }) {
  const step = narrow ? 3 : 1, columns = 24 / step
  const until = period.until ? Number(new Date(period.until).toLocaleTimeString('en-GB', { hour: '2-digit', hour12: false, timeZone: period.timeZone })) : null
  const data = when.rows.map((row) => Array.from({ length: columns }, (_, c) => (until !== null && when.by === 'DAY' && row.key === period.lastDay && c * step > until ? null : row.hours.slice(c * step, c * step + step).reduce((a, b) => a + b, 0))))
  const hour = (c: number) => String(c * step).padStart(2, '0')
  return (
    <Heatmap data={data} rowLabels={when.rows.map((r) => (when.by === 'DAY' ? dayWithName(r.key) : WEEKDAYS[Number(r.key)]))} colLabels={Array.from({ length: columns }, (_, c) => (narrow || c % 3 === 0 ? hour(c) : ''))} colTitles={Array.from({ length: columns }, (_, c) => (step === 1 ? `${hour(c)}:00` : `${hour(c)}:00 to ${String(c * step + step).padStart(2, '0')}:00`))}
      labelWidth={44} format={(v) => plural(v, 'order')} emptyLabel="not yet" label="Orders by day and hour" />
  )
}
