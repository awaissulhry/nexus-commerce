'use client'

/**
 * Health › Forecast quality (board R18, second section). Every number as the server measured it; nothing measured yet
 * says so.
 *
 *   Forecast bias · worst first   GET …/forecast-bias?limit=20&minSamples=5 — Too low / Too high / Both; Open → the SKU
 *                                 window on its Forecast tab
 *   Accuracy by kind of SKU       GET …/forecast-accuracy/aggregate?windowDays=30&groupBy=regime — MAPE per model regime
 *   Forecast models · A/B         GET …/forecast-models/active; Promote (POST …/promote), Stop test (POST …/rollout 0 %),
 *                                 Seed champions (POST …/seed-champions); Pin and Start a test are Coming later
 *   Backtest                      GET …/forecast-backtest on demand (nothing is saved)
 *   Seasonality preview           GET /fulfillment/forecast/seasonality-preview — the month shape per product type
 */
import { useMemo, useState } from 'react'
import { History, Lock } from 'lucide-react'
import { BarList } from '@/design-system/charts/bar-list'
import { Card, EmptyState, Modal } from '@/design-system/components'
import { DataGrid, type Column } from '@/design-system/grid/datagrid'
import { Button, SegmentedControl, Select, Skeleton, Tag } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import {
  DIRECTION_WORDS, accuracyOverallWords, accuracyRows, backtestWords, biasRows, modelRows, modelWords, percent,
  seasonalityRows, signedPercent,
  type AccuracyAnswer, type BiasAnswer, type BiasSide, type BiasSku, type ModelRow, type ModelsAnswer, type SeasonalityAnswer,
} from './healthModel'
import s from './health.module.css'
import { typeName } from '@/lib/type-name'

const PIN_HELD = 'Coming later: Nexus pins one SKU at a time; a pin per kind of SKU needs its own read.'
const TEST_HELD = 'Coming later: Nexus has no list of the models a test can use yet.'

export interface Read<T> { data: T | null; error: string | null }

export interface QualitySectionProps {
  narrow: boolean
  bias: Read<BiasAnswer>
  accuracy: Read<AccuracyAnswer>
  models: Read<ModelsAnswer>
  seasonality: Read<SeasonalityAnswer>
  /** The SKU window on its Forecast tab. */
  windowHref: (sku: string) => string
  /** Why a model change is held (no "Run replenishment"), or null. */
  writeHeld: string | null
  busy: ReadonlySet<string>
  onPromote: (modelId: string) => void
  onStopTest: (modelId: string) => void
  onSeed: () => void
  backtest: { body: unknown; error: string | null; running: boolean }
  onBacktest: () => void
}

function unread<T>(r: Read<T>, what: string) {
  if (r.data) return null
  return r.error
    ? <p className={s.muted}>Could not read {what}: {r.error}</p>
    : <div className={s.skeleton} aria-busy="true" aria-label={`Reading ${what}`}>{[0, 1, 2].map(i => <Skeleton key={i} height={22} />)}</div>
}

export function QualitySection(p: QualitySectionProps) {
  const [side, setSide] = useState<BiasSide>('both')
  const [confirm, setConfirm] = useState<{ kind: 'promote' | 'stop'; modelId: string } | null>(null)
  const types = useMemo(() => (p.seasonality.data?.indices ?? []).filter(i => i.applied), [p.seasonality.data])
  const [type, setType] = useState<string | null>(null)
  const pickedType = type ?? types[0]?.productType ?? null

  const biasCols: Column<BiasSku>[] = [
    { key: 'sku', label: 'Product', render: r => <span className={s.mono}>{r.sku}</span> },
    {
      key: 'bias', label: 'Bias', render: r => (
        <span className={s.cellStack}>
          <strong className={s.num}>{signedPercent(r.biasPercent)}</strong>
          <span className={s.cellSub}>{DIRECTION_WORDS[r.direction]}</span>
        </span>
      ),
    },
    { key: 'error', label: 'Error', numeric: true, render: r => percent(r.mapePercent) },
    { key: 'samples', label: 'Days', numeric: true, render: r => r.samples },
    { key: 'open', label: '', render: r => <Button size="sm" variant="link" touch={p.narrow} asChild><Link href={p.windowHref(r.sku)}>Open</Link></Button> },
  ]

  const rows = biasRows(p.bias.data, side)
  const models = modelRows(p.models.data)
  const modelCols: Column<ModelRow>[] = [
    { key: 'role', label: 'Role', render: m => (m.role === 'champion' ? 'Champion' : 'Challenger') },
    { key: 'model', label: 'Model', render: m => modelWords(m.modelId) },
    { key: 'share', label: 'Share of SKUs', render: m => `${m.skus.toLocaleString('en-GB')} · ${m.share}` },
    { key: 'error', label: 'Error', render: () => <span className={s.cellSub} title="Nexus does not score each model separately yet">Not measured yet</span> },
    {
      key: 'act', label: '', render: m => (m.role === 'champion'
        ? <Button size="sm" variant="ghost" touch={p.narrow} heldReason={PIN_HELD}><Lock size={13} aria-hidden /> Pin <Tag>Coming later</Tag></Button>
        : (
          <span className={s.row}>
            <Button size="sm" touch={p.narrow} heldReason={p.busy.has(`promote:${m.modelId}`) ? 'Running…' : p.writeHeld} onClick={() => setConfirm({ kind: 'promote', modelId: m.modelId })}>Promote</Button>
            <Button size="sm" variant="ghost" touch={p.narrow} heldReason={p.busy.has(`stop:${m.modelId}`) ? 'Running…' : p.writeHeld} onClick={() => setConfirm({ kind: 'stop', modelId: m.modelId })}>Stop test</Button>
          </span>
        )),
    },
  ]

  const bt = backtestWords(p.backtest.body)
  const season = seasonalityRows(p.seasonality.data, pickedType)

  return (
    <>
      <div className={s.pair}>
        <Card
          padded
          header="Forecast bias · worst first"
          description={`Bias = (forecast − sold) ÷ sold over the last ${p.bias.data?.params.windowDays ?? 30} days. SKUs with at least ${p.bias.data?.params.minSamples ?? 5} scored days.`}
          headerAction={(
            <SegmentedControl
              ariaLabel="Which side"
              size="sm"
              value={side}
              onChange={v => setSide(v as BiasSide)}
              options={[{ value: 'low', label: 'Too low' }, { value: 'high', label: 'Too high' }, { value: 'both', label: 'Both' }]}
            />
          )}
        >
          {unread(p.bias, 'the forecast bias') ?? (rows.length
            ? <DataGrid<BiasSku> ariaLabel="Forecast bias" size="sm" columns={biasCols} rows={rows} rowKey={r => r.sku} />
            : <p className={s.muted}>{p.bias.data?.totals.skusEvaluated ? 'No SKU on this side.' : 'Not measured yet: no SKU has 5 scored days in the last 30.'}</p>)}
        </Card>

        <Card padded header={`Accuracy by kind of SKU · ${p.accuracy.data?.windowDays ?? 30} days`} description="MAPE: lower is better. Grouped by the model that made the forecast.">
          {unread(p.accuracy, 'the forecast accuracy') ?? (
            <div className={s.cardBody}>
              {accuracyRows(p.accuracy.data).length > 0 && <BarList label="Forecast error by kind of SKU" format={n => `${Math.round(n)} %`} items={accuracyRows(p.accuracy.data)} />}
              <p className={s.muted}>{accuracyOverallWords(p.accuracy.data)}</p>
            </div>
          )}
        </Card>
      </div>

      <Card
        padded
        header="Forecast models · A/B"
        description="The champion forecasts; a challenger takes a share to compare. Promote it when it wins for 4+ weeks."
        headerAction={(
          <span className={s.row}>
            <Button size="sm" variant="ghost" touch={p.narrow} heldReason={p.busy.has('seed') ? 'Running…' : p.writeHeld} onClick={p.onSeed}>Seed champions</Button>
            <Button size="sm" touch={p.narrow} heldReason={TEST_HELD}>Start a test… <Tag>Coming later</Tag></Button>
          </span>
        )}
      >
        {unread(p.models, 'the forecast models') ?? (models.length
          ? <DataGrid<ModelRow> ariaLabel="Forecast models" size="md" columns={modelCols} rows={models} rowKey={m => `${m.role}:${m.modelId}`} />
          : <EmptyState title="No model assigned yet" description="Seed champions gives every SKU the default model." />)}
      </Card>

      <div className={s.pair}>
        <Card
          padded
          header="Backtest · last 30 days held out"
          description="Replays the base forecast on past weeks and compares it with what sold. Nothing is saved."
          headerAction={<Button size="sm" touch={p.narrow} heldReason={p.backtest.running ? 'Running…' : null} onClick={p.onBacktest}><History size={13} aria-hidden /> Backtest…</Button>}
        >
          {p.backtest.error
            ? <p className={s.muted}>The backtest did not run: {p.backtest.error}</p>
            : bt
              ? (
                <div className={s.three}>
                  {bt.map(w => (
                    <div key={w.label} className={s.fact}>
                      <span className={s.factLabel}>{w.label}</span>
                      <span className={s.num}>{w.value}</span>
                    </div>
                  ))}
                </div>
              )
              : <p className={s.muted}>{p.backtest.running ? 'Running the backtest…' : 'Not run yet. Press Backtest… (Amazon IT, the base forecast).'}</p>}
        </Card>

        <Card
          padded
          header={`Seasonality preview${pickedType ? ` · ${pickedType}` : ''}`}
          description="The month shape the forecast uses, per product type."
          headerAction={types.length > 0 ? (
            <Select size="sm" aria-label="Product type" value={pickedType ?? ''} onChange={e => setType(e.target.value)}>
              {types.map(t => <option key={t.productType} value={t.productType}>{typeName(t.productType)}</option>)}
            </Select>
          ) : undefined}
        >
          {unread(p.seasonality, 'the seasonality') ?? (season.length
            ? <BarList label={`Seasonality of ${pickedType}`} format={n => `×${n.toFixed(1)}`} items={season} />
            : <p className={s.muted}>Not measured yet: no product type has enough months of sales for a season shape.</p>)}
        </Card>
      </div>

      {confirm && (
        <Modal
          open
          size="sm"
          onClose={() => setConfirm(null)}
          title={confirm.kind === 'promote' ? `Promote ${modelWords(confirm.modelId)}?` : `Stop the test of ${modelWords(confirm.modelId)}?`}
          subtitle={confirm.kind === 'promote'
            ? 'Its test SKUs keep it as their champion, and the old champion\'s assignments are removed. Suggestions change at the next 04:30 run.'
            : 'Its SKUs go back to the champion. Suggestions change at the next 04:30 run.'}
          footer={(
            <>
              <Button onClick={() => setConfirm(null)}>Cancel</Button>
              <Button
                variant="primary"
                heldReason={p.writeHeld}
                onClick={() => { const c = confirm; setConfirm(null); if (c.kind === 'promote') p.onPromote(c.modelId); else p.onStopTest(c.modelId) }}
              >
                {confirm.kind === 'promote' ? 'Promote' : 'Stop test'}
              </Button>
            </>
          )}
        />
      )}
    </>
  )
}
