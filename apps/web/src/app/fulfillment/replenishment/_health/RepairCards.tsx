'use client'

/**
 * Health › Rebuild and repair + Stockout detector (board R18, under the job list).
 *
 *   Rebuild sales      a day range → POST …/replenishment/refresh-aggregates { from, to } (365 days at most)
 *   Forecast now       Every SKU → POST /fulfillment/forecast/run (the 03:30 forecast, by hand)
 *   Fill old accuracy  Last 30 / 90 / 365 days → POST …/forecast-accuracy/backfill { fromDay, toDay }
 *   Stockout detector  GET …/stockouts/status (its last run) + GET …/stockouts/summary?windowDays=30 (open now, lost sales)
 *
 * Long jobs run while the request is open; the button says "Running…" and the answer comes back as a toast.
 */
import { useState } from 'react'
import { History, Play, RefreshCw } from 'lucide-react'
import { Card, DateRangePicker, type DateRange } from '@/design-system/components'
import { Button, Select } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { BACKFILL_DAYS, atWords, durationWords, lostSalesWords, type StockoutSummaryRead } from './healthModel'
import s from './health.module.css'

export const STOCKOUTS_HREF = '/fulfillment/stock/insights?view=stockouts'

export interface CronCardRead {
  cron?: { lastRun?: { startedAt: string; finishedAt: string | null; status?: string } | null; lastRunAt?: string | null } | null
}

export interface RepairCardsProps {
  narrow: boolean
  now: Date
  busy: ReadonlySet<string>
  /** Why a replenishment write is held (no "Run replenishment"), or null. */
  writeHeld: string | null
  /** Why the forecast run is held (it sits under the fulfillment prefix: "Adjust inventory"), or null. */
  forecastHeld: string | null
  onRebuild: (range: DateRange) => void
  onForecast: () => void
  onBackfill: (days: number) => void
  stockoutStatus: CronCardRead | null
  stockoutSummary: StockoutSummaryRead | null
  stockoutFailed: boolean
}

function defaultRange(now: Date): DateRange {
  const end = new Date(now)
  const start = new Date(now)
  start.setDate(start.getDate() - 34)
  return { start, end }
}

export function RepairCards(p: RepairCardsProps) {
  const [range, setRange] = useState<DateRange>(() => defaultRange(p.now))
  const [days, setDays] = useState<number>(90)
  const held = (key: string, reason: string | null) => (p.busy.has(key) ? 'Running…' : reason)

  const run = p.stockoutStatus?.cron?.lastRun ?? null
  const lastRun = run
    ? [atWords(run.startedAt, p.now), durationWords(run.startedAt, run.finishedAt)].filter(Boolean).join(' · ')
    : p.stockoutFailed ? '—' : p.stockoutStatus ? 'No run yet' : '…'
  const open = p.stockoutSummary?.openCount

  return (
    <>
      <Card padded header="Rebuild and repair" description="Long jobs run in the background; you get a note when they finish.">
        <div className={s.three}>
          <div className={s.tool}>
            <h3 className={s.toolTitle}>Rebuild sales</h3>
            <p className={s.muted}>Sales totals for a date range (after an import or a channel fix).</p>
            <div className={s.row}>
              <DateRangePicker value={range} onChange={setRange} />
              <Button size="sm" touch={p.narrow} heldReason={held('rebuild', p.writeHeld)} onClick={() => p.onRebuild(range)}><RefreshCw size={13} aria-hidden /> Rebuild</Button>
            </div>
          </div>
          <div className={s.tool}>
            <h3 className={s.toolTitle}>Forecast now</h3>
            <p className={s.muted}>Runs the 03:30 forecast for every SKU.</p>
            <div className={s.row}>
              <Select size="sm" aria-label="Which SKUs" value="all" onChange={() => undefined}>
                <option value="all">Every SKU</option>
              </Select>
              <Button size="sm" touch={p.narrow} heldReason={held('forecast-run', p.forecastHeld)} onClick={p.onForecast}><Play size={13} aria-hidden /> Run forecast</Button>
            </div>
          </div>
          <div className={s.tool}>
            <h3 className={s.toolTitle}>Fill old accuracy</h3>
            <p className={s.muted}>Scores past forecasts that have no accuracy row yet (once after a gap).</p>
            <div className={s.row}>
              <Select size="sm" aria-label="How far back" value={String(days)} onChange={e => setDays(Number(e.target.value))}>
                {BACKFILL_DAYS.map(d => <option key={d} value={d}>Last {d} days</option>)}
              </Select>
              <Button size="sm" touch={p.narrow} heldReason={held('backfill', p.writeHeld)} onClick={() => p.onBackfill(days)}><History size={13} aria-hidden /> Backfill</Button>
            </div>
          </div>
        </div>
      </Card>

      <Card
        padded
        header="Stockout detector"
        description="Opens and closes stockout events for Stock › Stockouts"
        headerAction={<Button size="sm" variant="link" touch={p.narrow} asChild><Link href={STOCKOUTS_HREF}>Open in Stock</Link></Button>}
      >
        <div className={s.three}>
          <div className={s.fact}>
            <span className={s.factLabel}>Last run</span>
            <span>{lastRun}</span>
          </div>
          <div className={s.fact}>
            <span className={s.factLabel}>Open now</span>
            {open == null
              ? <span>{p.stockoutFailed ? '—' : '…'}</span>
              : <Link href={STOCKOUTS_HREF}>{open} {open === 1 ? 'SKU' : 'SKUs'}</Link>}
          </div>
          <div className={s.fact}>
            <span className={s.factLabel}>Lost sales · 30 d</span>
            <span>{p.stockoutSummary ? lostSalesWords(p.stockoutSummary) : p.stockoutFailed ? '—' : '…'}</span>
          </div>
        </div>
      </Card>
    </>
  )
}
