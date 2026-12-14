'use client'
import { DayBars, type DayBarsDay } from '@/design-system/charts/day-bars'

/**
 * DayBars for ISR v2: (a) the "today" marker — 30 days sold, then 14 forecast days drawn as a light outline, with
 * "Today" and "Forecast" on the dashed line (board R05 forecast tab, S15); (b) `signed` — a weekly cash flow with a zero
 * baseline, weeks below zero hanging down in the danger tone (board R12 cash flow). Verify light and dark, 1440 and 390 px.
 * Keyboard: Tab to the bars (one stop), ← → walk across the marker, Home / End the ends; each day says its own words.
 */
const SOLD = [3, 4, 5, 4, 6, 7, 5, 4, 3, 2, 3, 5, 6, 8, 7, 6, 5, 4, 4, 5, 6, 7, 9, 8, 6, 5, 4, 5, 6, 7]
const FORECAST = [6, 6, 6, 7, 7, 8, 8, 8, 7, 7, 7, 7, 6, 6]

const dayName = (offset: number) => {
  const d = new Date(Date.UTC(2026, 11, 14 + offset))
  return { id: d.toISOString().slice(0, 10), words: d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }) }
}

const UNITS: DayBarsDay[] = [
  ...SOLD.map((n, i) => {
    const { id, words } = dayName(i - 29)
    return { id, value: n, label: `${i === 29 ? 'Today, ' : ''}${words}: ${n} sold` }
  }),
  ...FORECAST.map((n, i) => {
    const { id, words } = dayName(i + 1)
    return { id, value: n, label: `${words}: ${n} forecast` }
  }),
]

const WEEKS: [string, number][] = [
  ['14 Dec', -9970], ['21 Dec', -7860], ['28 Dec', -1608], ['4 Jan', -28600], ['11 Jan', 1020], ['18 Jan', 0],
  ['25 Jan', 3000], ['1 Feb', -12500], ['8 Feb', -1000], ['15 Feb', 0], ['22 Feb', 3300], ['1 Mar', 1300], ['8 Mar', 3400],
]
const eur = (n: number) => `${n < 0 ? '−' : n > 0 ? '+' : ''}€${Math.abs(n).toLocaleString('en-GB')}`
const CASH: DayBarsDay[] = WEEKS.map(([week, net]) => ({ id: week, value: net, label: `Week of ${week}: ${eur(net)} net` }))

const box = { border: '1px solid var(--nds-border)', borderRadius: 'var(--nds-radius-lg)', padding: 'var(--nds-space-12)', minWidth: 0 } as const

export function DayBarsIsrExample() {
  return (
    <div style={{ display: 'grid', gap: 'var(--nds-space-12)', maxWidth: 1100 }}>
      <div style={box}>
        <DayBars
          label="Units a day: 30 days sold, 14 days forecast"
          days={UNITS}
          marker={{ at: UNITS[30].id, label: 'Today', forecastLabel: 'Forecast' }}
          start="15 Nov"
          end="Today 14 Dec · forecast to 28 Dec"
          height={160}
        />
      </div>
      <div style={box}>
        <DayBars
          label="Net cash per week, 13 weeks"
          days={CASH}
          signed
          start="Mon 14 Dec"
          end="Mon 8 Mar"
          height={160}
          labels={{ idle: 'Point at a week to see its net cash.', idleTouch: 'Tap or slide along the weeks to see a week.' }}
        />
      </div>
    </div>
  )
}
