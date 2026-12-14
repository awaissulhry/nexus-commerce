'use client'

/**
 * ISR v2 RE-3 — Forecast (board R05 top; phone R16Window lower): 60 days sold + the forecast with its 80 % band (the
 * forecast-detail series; 60 of the 90 read drawn to fit), how good the forecast is for THIS SKU (GET forecast-accuracy?sku:
 * MAPE, MAE, inside the band; bias from the read's own days), the model and when it was built, and the signals inside
 * the forecast (live DrawerPanels: holiday, weather, retail). Model A/B lives on Health.
 *
 * The divider "today · actual → forecast" waits for DayBars `marker` (W0-DS3, NEED S): until then a text line under the
 * bars says where today is.
 */
import Link from '@/lib/workspaces/Link'
import { Banner, KeyValue, SummaryTable } from '@/design-system/components'
import { DayBars } from '@/design-system/charts/day-bars'
import { ReadError } from '../../_ui/ReadError'
import { replRoute } from '../_lib/replRoutes'
import { whenInSentence } from '../../_lib/whenWords'
import { accuracyTiles, forecastDays, noForecastWords, signalRows, type WindowRow } from './skuWindowModel'
import { useWindowRead } from './useWindowRead'
import type { AccuracyRead, DetailBody } from './windowTypes'
import styles from './skuWindow.module.css'

const KEYS = [
  { id: 'sold', label: 'Sold a day', tone: 'neutral' },
  { id: 'forecast', label: 'Forecast', tone: 'cat-1' },
  { id: 'band', label: '80 % band (to high)', tone: 'cat-1', hatch: true },
] as const

export function ForecastTab({ row, detail }: { row: WindowRow; detail: DetailBody | null; narrow: boolean }) {
  const acc = useWindowRead<AccuracyRead>(`/api/fulfillment/replenishment/forecast-accuracy?sku=${encodeURIComponent(row.sku)}&windowDays=30`)
  const f = forecastDays(detail?.series)
  const tiles = accuracyTiles(acc.data)
  const signals = signalRows(detail?.signals)
  const health = replRoute('health')
  const rec = detail?.recommendation ?? null
  const noForecast = detail ? noForecastWords(f.aheadDays, detail.model, row.velocity) : null

  return (
    <div className={styles.stack}>
      <section className={styles.sec} aria-labelledby="sw-units">
        <h3 className={styles.h3} id="sw-units">Units a day</h3>
        {noForecast && (
          <Banner tone="info" title={noForecast.title}>{noForecast.desc}</Banner>
        )}
        {f.days.length === 0 ? <p className={styles.note}>No sales or forecast for this SKU yet.</p> : (
          <>
            <DayBars label={`Units a day for ${row.sku}: ${f.soldDays} days sold, ${f.aheadDays} days forecast`} days={f.days}
              keys={KEYS.map((k) => ({ ...k }))} height={150} start={f.first ?? undefined} end={f.last ? `forecast to ${f.last}` : undefined} />
            <div className={styles.axis}>
              <span>{f.soldDays} days sold</span>
              {f.today && <span>Today {f.today} · forecast from here</span>}
            </div>
            <p className={styles.small}>
              {f.soldDays} days sold · {f.aheadDays} days forecast{f.readAhead > f.aheadDays ? ` (${f.readAhead} in the read; ${f.aheadDays} drawn to fit)` : ''}
            </p>
          </>
        )}
      </section>

      <div className={styles.split}>
        <section className={styles.sec} aria-labelledby="sw-acc">
          <h3 className={styles.h3} id="sw-acc">How good the forecast is · this SKU</h3>
          {acc.error && !acc.data ? (
            <ReadError thing="the forecast accuracy" error={acc.error} shown={false} onRetry={acc.reload} reading={acc.reading} />
          ) : (
            <div className={styles.boxes}>
              {tiles.map((t) => (
                <div key={t.id} className={styles.box}>
                  <span className={styles.boxLabel}>{t.label}</span>
                  <span className={styles.boxValue}>{acc.reading && !acc.data ? '…' : t.value}</span>
                  <span className={styles.small}>{t.hint}</span>
                </div>
              ))}
            </div>
          )}
          <KeyValue columns={2} labelCase="upper" items={[
            { label: 'Model', value: detail?.model ? `${detail.model}${detail.generationTag ? ` · ${detail.generationTag}` : ''}` : '—' },
            { label: 'Built', value: rec?.generatedAt ? whenInSentence(rec.generatedAt) : '—' },
            { label: 'Basis now', value: detail?.model ? 'Forecast (stored)' : 'Sales of the last 30 days' },
            { label: 'Speed now', value: `${row.velocity.toFixed(1)} a day` },
          ]} />
        </section>

        <section className={styles.sec} aria-labelledby="sw-signals">
          <h3 className={styles.h3} id="sw-signals">Signals inside the forecast</h3>
          <SummaryTable label="Signals inside the forecast" columns={['Signal', 'Lift', 'Note']} align={[undefined, 'right', 'left']} widths={['40%', '20%']}
            rows={signals.map((x) => ({ id: x.id, cells: [x.signal, x.lift, x.note] }))} />
          <p className={styles.small}>
            Each lift counts once. Accuracy for all SKUs:{' '}
            {health?.live ? <Link href={health.path}>Health</Link> : <span title="The Health page comes with RE-7">Health (coming later)</span>}
          </p>
        </section>
      </div>
    </div>
  )
}
