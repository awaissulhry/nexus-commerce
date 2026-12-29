'use client'

import Link from 'next/link'
import { MetricStrip, SummaryTable, type Metric } from '@nexus/ui/components'
import { Pill, Tag } from '@nexus/ui/primitives'
import { BarList as DsBarList } from '@nexus/ui/charts/bar-list/index'
import { MarginMeter as DsMarginMeter } from '@nexus/ui/charts/margin-meter/index'
import { Waterfall as DsWaterfall } from '@nexus/ui/charts/waterfall/index'
import { useDsWords } from '../../../../lib/i18n/ds-parts'
import { formatNumber } from '../../../../lib/i18n/format' // owr-s4-27
import type { Locale } from '../../../../lib/i18n/locales'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import type { OrderMargin } from '../api'
import { bridgeOf, changeTone, MARGINS_NAMESPACE, moneyText, pctText, pctTone, pointsBetween, waterfallOf, workOrderCostHref, type Bar, type MarginsCan } from '../model'
import '../margins.css'

/**
 * The margin parts the Margins page (SCR-155: its profitability DetailModal, By customer and style) and the sales order's
 * Margin tab share: MarginStrip (quoted → now → so far, the difference in tone; DS MetricStrip), MarginMeter, Waterfall
 * and BarList — the DS charts (B-W2b-18; composed here until B-W2b-09 built them) in this page's words — and
 * ProfitBridge (price − each cost − freight − the costs set by hand = margin, composed: the design's "NEW Bridge"; F-OM-306: the
 * same figures as the order's Money › Margin, from the same read).
 * Each figure only with its grain; a margin amount only with the margin AND the cost grain (Owner answer S2).
 */

/** Margin, quoted → now (design order.margin.strip): quoted %, current estimate %, actual so far %, the difference € in tone. */
export function MarginStrip({ detail, can }: { detail: OrderMargin; can: Pick<MarginsCan, 'margin' | 'cost'> }) {
  const t = useT(MARGINS_NAMESPACE)
  const locale = useLocale()
  const points = pointsBetween(detail.quotedMarginPct, detail.estimateMarginPct)
  // Material left that has no price yet: what it cost so far is not all, so no margin is said.
  const noPrice = detail.workOrderShares.some((share) => share.noPrice === true)
  const metrics: Metric[] = [
    { label: t('strip.quoted'), value: pctText(detail.quotedMarginPct ?? null, locale), hint: detail.quotedCost === null ? t('strip.noQuotedCost') : t('strip.quotedHint') },
    {
      label: t('strip.estimate'),
      value: pctText(detail.estimateMarginPct ?? null, locale),
      hint: detail.fromProduct ? t('strip.fromProduct') : points === null ? t('strip.estimateHint') : t('strip.points', { points: pctText(String(points), locale, true).replace(' %', '') }),
    },
    { label: t('strip.actual'), value: detail.started ? pctText(detail.actualMarginPct ?? null, locale) : '—', hint: noPrice ? t('strip.noPrice') : detail.final ? t('strip.actualFinal') : detail.started ? t('strip.actualOpen') : t('strip.actualNone') },
    ...(can.margin && can.cost
      ? [{ label: t('strip.difference'), value: <span className={`fw-fmg-tone is-${changeTone(detail.marginChange)}`}>{signed(detail.marginChange ?? null, detail.currency, locale)}</span>, hint: t('strip.differenceHint') } satisfies Metric]
      : []),
  ]
  return <MetricStrip metrics={metrics} minTileWidth={170} className="fw-money" /* N18: its margin figures hide with the amounts */ />
}

/** A decimal the API writes as text ("24.50"), as a number; null when not known. */
const numberOf = (value: string | null | undefined): number | null => (value === null || value === undefined || !Number.isFinite(Number(value)) ? null : Number(value))

/**
 * The margin now against the margin as quoted (design order.margin.meter): the DS MarginMeter (B-W2b-18) with the
 * quoted margin as its mark, in this page's sentence ("Margin now 24 % against 30 % quoted"); an unknown margin says so,
 * never 0. Drawn only with the margin grain.
 */
export function MarginMeter({ quoted, now, allowed = true }: { quoted: string | null | undefined; now: string | null | undefined; allowed?: boolean }) {
  const t = useT(MARGINS_NAMESPACE)
  const locale = useLocale()
  const ds = useDsWords()
  const against = (value: string, mark: string) => t('meter.label', { now: value, quoted: mark })
  return (
    // N18: the meter's margin figures hide with the amounts (lib/money-privacy).
    <div className="fw-money">
      <DsMarginMeter
        value={numberOf(now)}
        target={numberOf(quoted)}
        allowed={allowed}
        format={(value) => pctText(String(value), locale)}
        labels={{ ...ds.marginMeter, underTarget: against, onTarget: against, plain: (value) => t('meter.noQuoted', { now: value }), targetMark: (mark) => t('meter.quotedMark', { quoted: mark }) }}
      />
    </div>
  )
}

/**
 * Where the margin went (design order.margin.waterfall): the DS Waterfall (B-W2b-18) — the margin as quoted, each part's
 * difference (a cost part that rose takes margin off), the margin now; a cost step opens Finance › Standard vs actual
 * (the order's work order when it has one). Without the margin and the cost grain, the reason in place of the chart.
 */
export function Waterfall({ detail, can, prefix }: { detail: OrderMargin; can: Pick<MarginsCan, 'margin' | 'cost' | 'costing'>; prefix: string }) {
  const t = useT(MARGINS_NAMESPACE)
  const locale = useLocale()
  const ds = useDsWords()
  const allowed = can.margin && can.cost
  const steps = allowed ? waterfallOf(detail) : null
  if (allowed && !steps) return <p className="fw-fmg-muted">{t('waterfall.none')}</p>
  const workOrders = detail.workOrderShares.map((share) => share.workOrder.id)
  const target = workOrders.length === 1 ? workOrders[0]! : null
  return (
    <DsWaterfall
      label={t('waterfall.title')}
      format={(value) => moneyText(value, detail.currency, locale)}
      heldReason={allowed ? null : t('waterfall.noGrain')}
      labels={ds.waterfall}
      steps={(steps ?? []).map((step) =>
        step.reason === 'QUOTED' || step.reason === 'NOW'
          ? { id: step.id, kind: step.reason === 'QUOTED' ? ('start' as const) : ('total' as const), label: t(`waterfall.${step.reason}`), amount: step.amount }
          : {
              id: step.id,
              kind: 'step' as const,
              label: t(`waterfall.reason.${step.reason}`),
              amount: step.amount,
              ...(step.reason !== 'PRICE' && can.costing ? { href: workOrderCostHref(prefix, target) } : {}),
            },
      )}
    />
  )
}

/** Margin % per customer or per style (design "BarList with margin %" = the DS BarList, B-W2b-18): a row filters the orders. */
export function BarList({ bars, label, onPick, active }: { bars: readonly Bar[]; label: string; onPick?: (id: string) => void; active?: string | null }) {
  const t = useT(MARGINS_NAMESPACE)
  const locale = useLocale()
  const ds = useDsWords()
  if (bars.length === 0) return <p className="fw-fmg-muted">{t('by.empty')}</p>
  return (
    // N18: the bars' margin figures hide with the amounts (lib/money-privacy); names and codes stay.
    <div className="fw-money">
      <DsBarList
        label={label}
        format={(value) => pctText(String(value), locale)}
        labels={ds.barList}
        {...(onPick ? { onPick } : {})}
        active={active ?? null}
        items={bars.map((bar) => ({
          id: bar.id,
          label: bar.label,
          sub: bar.sub ? `${bar.sub} · ${t('by.orders', { count: bar.orders })}` : t('by.orders', { count: bar.orders }),
          value: numberOf(bar.pct),
          ...(pctTone(bar.pct) === 'danger' ? { tone: 'danger' as const } : {}),
        }))}
      />
    </div>
  )
}

/** The order's profitability now (design pop:order "Bridge: price − material − labour − subcontract − freight = margin"). */
export function ProfitBridge({ detail, can }: { detail: OrderMargin; can: Pick<MarginsCan, 'cost' | 'price' | 'margin'> }) {
  const t = useT(MARGINS_NAMESPACE)
  const locale = useLocale()
  const rows = bridgeOf(detail, can)
  if (!rows) return <p className="fw-fmg-muted">{t('bridge.noGrain')}</p>
  return (
    <dl className="fw-fmg-bridge" aria-label={t('bridge.title')}>
      {rows.map((row) => (
        <div key={row.id} className={`fw-fmg-bridge-row is-${row.kind}`}>
          <dt>{t(row.label)}</dt>
          <dd>
            {/* F-OM-306: freight and the costs set by hand as the read counts them (one number per order); no freight yet: said so. */}
            {row.kind === 'freight' && row.amount === null ? (
              <span className="fw-fmg-muted">{t('bridge.noFreight')}</span>
            ) : row.kind === 'cost' || row.kind === 'freight' || row.kind === 'hand' ? (
              `− ${moneyText(row.amount, detail.currency, locale)}`
            ) : row.kind === 'margin' ? (
              <span className="fw-fmg-inline">
                {moneyText(row.amount, detail.currency, locale)}
                {can.margin && <Pill tone={pctTone(detail.estimateMarginPct)} className="fw-money" /* N18 */>{pctText(detail.estimateMarginPct ?? null, locale)}</Pill>}
              </span>
            ) : (
              moneyText(row.amount, detail.currency, locale)
            )}
          </dd>
        </div>
      ))}
    </dl>
  )
}

/**
 * By line on Finance's own page (design order.margin.lines; the profitability DetailModal): line, net (price), cost estimate and actual
 * (cost), margin % (margin). owr-s4-27: was `MarginLines`; the name now draws the ORDER page's table (below) — Finance's stays as it was.
 */
export function MarginLinesByStage({ detail, can }: { detail: OrderMargin; can: Pick<MarginsCan, 'price' | 'cost' | 'margin'> }) {
  const t = useT(MARGINS_NAMESPACE)
  const locale = useLocale()
  if (detail.lines.length === 0) return <p className="fw-fmg-muted">{t('lines.none')}</p>
  const columns = [t('lines.line'), ...(can.price ? [t('lines.net')] : []), ...(can.cost ? [t('lines.estimate'), t('lines.actual')] : []), ...(can.margin ? [t('lines.quotedPct'), t('lines.marginPct')] : [])]
  return (
    <SummaryTable
      label={t('lines.title')}
      stackOnPhone
      columns={columns}
      align={[undefined, ...columns.slice(1).map(() => 'right' as const)]}
      rows={detail.lines.map((line) => ({
        id: line.id,
        cells: [
          <span key="l" className="fw-fmg-cell">
            <span>{`${line.seq} · ${line.style.code} · ${line.colourway.code}`}</span>
            <span className="fw-fmg-cell-sub">{line.closedShort > 0 ? t('lines.pieces', { count: line.quantity, closed: line.closedShort }) : t('lines.piecesOnly', { count: line.quantity })}</span>
          </span>,
          ...(can.price ? [moneyText(line.value ?? null, detail.currency, locale)] : []),
          ...(can.cost ? [moneyText(line.estimateCost ?? null, detail.currency, locale), moneyText(line.actualCost ?? null, detail.currency, locale)] : []),
          // N18: the margin figures hide with the amounts (lib/money-privacy).
          ...(can.margin ? [<span key="q" className="fw-money">{pctText(line.quotedMarginPct ?? null, locale)}</span>, <Pill key="p" tone={pctTone(line.estimateMarginPct)} className="fw-money">{pctText(line.estimateMarginPct ?? null, locale)}</Pill>] : []),
        ],
      }))}
    />
  )
}

/** owr-s4-27: each column's share of the row (the design's auto table, measured on look/S2/S2-15-money-proto-pc-light-r7.png). */
const ORDER_LINE_WEIGHT = { line: 26, pieces: 13, price: 15, cost: 31, margin: 15 } as const
type OrderLineColumn = keyof typeof ORDER_LINE_WEIGHT

/**
 * The Money tab's ONE percent format (orders' money/view/say.ts `pctOf`; F-OM-fx3 W-19): at most one decimal, a whole number without one,
 * a no-break space before the sign ("27 %", "40.2 %"; "40,2 %" in Italian). Written here so Finance reads nothing of the order page;
 * order-lines.vitest.test.ts holds the two equal.
 */
export function orderLinePct(value: string | null | undefined, locale: Locale): string {
  if (value === null || value === undefined || value === '') return '—'
  const number = Number(value)
  return Number.isFinite(number) ? `${formatNumber(number, locale, { minimumFractionDigits: 0, maximumFractionDigits: 1 })}\u00a0%` : '—'
}

/**
 * owr-s4-27 (look round 7 S2-15; prototype js/rec.js:686 moneyTab "Margin", css/v2.css:888 table.lt2, css/q-order.css:38-51 table.qstk): the
 * ORDER page's Margin lines as the design — Line · Pieces · Price · Cost · Margin, in that order, no totals row (the design has none).
 * From the SAME read (GET /costing/margins/orders/:id), no new price source. owr-s4-29 (F1, the lead's D2; the design's Price and Cost are
 * ONE piece's): Price = one piece's net now (`unitValue`, the price grain), Cost = one piece's cost now (`unitEstimateCost`, the cost
 * grain; no cost yet: "—" and the tag "no cost") — both divided on the server (factory-domain margins perPieceOf), never here — Margin =
 * the line's margin now (`estimateMarginPct`, the margin grain; the same per piece or per line); each column only with its grain (the API
 * drops the figure too: the money wall). Money in the kit's ONE money (`moneyText` = formatMoney), percents in the Money tab's
 * (`orderLinePct`). The design's tag "standard" / "by hand" beside
 * a cost is left out: the read names no cost source per line (a cost set by hand is the order's own line, the section's list above).
 * Mounted by the order page (sales/orders/record/money/view/MarginSection.tsx, S2's); Finance's page draws MarginLinesByStage.
 */
export function MarginLines({ detail, can }: { detail: OrderMargin; can: Pick<MarginsCan, 'price' | 'cost' | 'margin'> }) {
  const t = useT(MARGINS_NAMESPACE)
  const locale = useLocale()
  if (detail.lines.length === 0) return <p className="fw-fmg-muted">{t('lines.none')}</p>
  const shown: OrderLineColumn[] = ['line', 'pieces', ...(can.price ? (['price'] as const) : []), ...(can.cost ? (['cost'] as const) : []), ...(can.margin ? (['margin'] as const) : [])]
  const sum = shown.reduce((total, column) => total + ORDER_LINE_WEIGHT[column], 0)
  const columns = shown.map((column) => t(`orderLines.${column}`))
  const cellOf = (column: OrderLineColumn, line: OrderMargin['lines'][number]) => {
    if (column === 'line') return <span className="fw-fmg-ol-b">{[String(line.seq), line.style.name || line.style.code, line.colourway.code].filter(Boolean).join(' · ')}</span>
    if (column === 'pieces')
      return (
        <span>
          {formatNumber(line.quantity, locale)}
          {line.closedShort > 0 ? <span className="nds-summary-sub">{t('orderLines.closed', { count: line.closedShort })}</span> : null}
        </span>
      )
    if (column === 'price') return moneyText(line.unitValue ?? null, detail.currency, locale)
    if (column === 'cost')
      return line.estimateCost === null || line.estimateCost === undefined ? (
        <span className="fw-fmg-ol-cost">
          <span className="fw-fmg-ol-none">—</span>
          <Tag>{t('orderLines.noCost')}</Tag>
        </span>
      ) : (
        moneyText(line.unitEstimateCost ?? null, detail.currency, locale)
      )
    return <span className="fw-fmg-ol-b fw-money" /* N18: hides with the amounts */>{orderLinePct(line.estimateMarginPct, locale)}</span>
  }
  return (
    <div className="fw-fmg-ol">
      <SummaryTable
        label={t('orderLines.title')}
        stackOnPhone
        columns={columns}
        align={shown.map((column) => (column === 'line' ? ('left' as const) : ('right' as const)))}
        widths={shown.map((column) => `${((ORDER_LINE_WEIGHT[column] / sum) * 100).toFixed(1)}%`)}
        rows={detail.lines.map((line) => ({ id: line.id, cells: shown.map((column) => cellOf(column, line)) }))}
      />
    </div>
  )
}

/** The work orders behind the cost: each a link to its cost in Finance › Standard vs actual. */
export function WorkOrderShares({ detail, can, prefix }: { detail: OrderMargin; can: Pick<MarginsCan, 'cost' | 'costing'>; prefix: string }) {
  const t = useT(MARGINS_NAMESPACE)
  const locale = useLocale()
  if (detail.workOrderShares.length === 0) return <p className="fw-fmg-muted">{t('shares.none')}</p>
  return (
    <SummaryTable
      label={t('shares.title')}
      stackOnPhone
      columns={[t('shares.workOrder'), t('shares.pieces'), t('shares.plan'), ...(can.cost ? [t('shares.estimate'), t('shares.actual')] : [])]}
      align={[undefined, 'right', undefined, ...(can.cost ? (['right', 'right'] as const) : [])]}
      rows={detail.workOrderShares.map((share) => ({
        id: share.workOrder.id,
        cells: [
          can.costing ? (
            <Link key="w" className="fw-fmg-link" href={workOrderCostHref(prefix, share.workOrder.id)}>
              {share.workOrder.number}
            </Link>
          ) : (
            share.workOrder.number
          ),
          t('shares.of', { pieces: share.pieces, of: share.ofPieces }),
          <span key="p" className="fw-fmg-cell">
            <span>{t(`plan.${share.plan}`)}</span>
            <span className="fw-fmg-cell-sub">{share.done ? t('shares.done') : share.provisional ? t('shares.provisional') : t('shares.open')}</span>
          </span>,
          ...(can.cost ? [moneyText(share.estimateCost ?? null, detail.currency, locale), moneyText(share.actualCost ?? null, detail.currency, locale)] : []),
        ],
      }))}
    />
  )
}

function signed(minor: number | null, currency: string, locale: Locale): string {
  if (minor === null) return '—'
  const text = moneyText(Math.abs(minor), currency, locale)
  return minor > 0 ? `+${text}` : minor < 0 ? `−${text}` : text
}
