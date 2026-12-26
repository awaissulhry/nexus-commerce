'use client'

/**
 * Outbound › Analytics — the cards under the trend (visual pass, boards O29Analytics and O29AnalyticsPhone):
 *
 *   Time to ship           the spread (< 12 h … over 72 h) as a DS BarList, median · p95 · p99 under it
 *   Carriers               shipped per carrier, on time / late / no ship-by stacked, cost per shipment in the sub line
 *   On time                By channel · By market (tabs), the same stacked bars
 *   Label cost by source   the cost per source (estimated in warning), the coverage meter and why some have none
 *   Packed by              who packed the shipped parcels, the median created → packed (a table on desktop)
 *
 * "Show as table" on Carriers and On time keeps the numbers as the earlier small DS grids. The old footnotes are the cards'
 * info tips. Phone: the same cards stacked; Packed by as a list. Words: `analyticsModel.ts` (tested).
 */
import { useMemo, useState, type ReactNode } from 'react'
import { BarList, type BarListKey } from '@/design-system/charts/bar-list'
import { Card, EmptyState, ProgressBar, Tabs, tabPanelProps } from '@/design-system/components'
import { NexusGrid, numericColumn, type ColDef, type ICellRendererParams } from '@/design-system/grid'
import { Button, InfoTip, Tag } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { CARRIER_METRICS_HREF } from '../../../_area/links'
import {
  EMPTY, OLD_ENTRY_TIP, ON_TIME_NOTE, PACKED_NOTE, SLA_TABS, TIPS, bucketRows, carrierBars, carrierRows, channelBars, costBars,
  costView, marketBars, noPackerWords, onTimeView, packerRows, spreadWords, type AnalyticsAnswer, type CarrierRow, type ChannelRow,
  type MarketRow, type PackerRow, type SlaBar, type SlaBy,
} from './analyticsModel'
import { centsWords } from '../../../_lib/money'
import s from './analytics.module.css'

// ── Cells ────────────────────────────────────────────────────────────────────────────────────────────────────────────

const Estimated = () => <Tag tone="warning">estimated</Tag>

/** A share: the bar and its percentage (the bar is decoration; the words are read). */
function Share({ bar, words, of }: { bar: number | null; words: string; of: string }) {
  return (
    <span className={s.share}>
      {/* The bar is decoration here: the words beside it are read. */}
      <span aria-hidden="true" className={s.shareBar}><ProgressBar ariaLabel={`${words} of ${of}`} value={bar} height={6} /></span>
      <span className={s.muted}>{words}</span>
    </span>
  )
}

/** A late rate: a danger tag above the board's 4 %, plain words otherwise. */
function Rate({ hot, words, suffix = '' }: { hot: boolean; words: string; suffix?: string }) {
  return hot ? <Tag tone="danger">{`${words}${suffix}`}</Tag> : <>{`${words}${suffix}`}</>
}

function CarrierCell({ data }: ICellRendererParams<CarrierRow>) {
  if (!data) return null
  return <><span className="nds-cell-strong">{data.name}</span>{data.estimated && <> <Estimated /></>}</>
}
const CarrierLateCell = ({ data }: ICellRendererParams<CarrierRow>) => (data ? <Rate hot={data.hot} words={data.late} /> : null)

const ChannelShareCell = ({ data }: ICellRendererParams<ChannelRow>) => (data ? <Share bar={data.bar} words={data.share} of="the shipped" /> : null)
const ChannelRateCell = ({ data }: ICellRendererParams<ChannelRow>) => (data ? <Rate hot={data.hot} words={data.rate} /> : null)
const MarketRateCell = ({ data }: ICellRendererParams<MarketRow>) => (data ? <Rate hot={data.hot} words={data.rate} /> : null)

/**
 * The "old free-text entry" tag with its reason, read as "old free-text entry: …". In the grid it is the cell's one
 * control: the DS read-grid keys reach it (Tab to the grid, the arrows to the cell, Enter), and focus opens the tip.
 */
function OldEntryTag() {
  return (
    <InfoTip tip={OLD_ENTRY_TIP}>
      <span className={`nds-tag-tip ${s.cellTip}`} tabIndex={0} role="note" aria-label={`old free-text entry: ${OLD_ENTRY_TIP}`}>
        <Tag tone="neutral">old free-text entry</Tag>
      </span>
    </InfoTip>
  )
}

function PackerCell({ data }: ICellRendererParams<PackerRow>) {
  if (!data) return null
  return data.old
    ? <><span className={`nds-cell-muted ${s.mono}`}>{data.name}</span> <OldEntryTag /></>
    : <span className="nds-cell-strong">{data.name}</span>
}
function CycleCell({ data }: ICellRendererParams<PackerRow>) {
  if (!data) return null
  return <>{data.cycle}{data.samples && <> <span className={s.muted}>{data.samples}</span></>}</>
}

// ── Columns ──────────────────────────────────────────────────────────────────────────────────────────────────────────

// The minimums of a table stay under 582 px, the room of a card on a screen of 1280: no column stands half behind the edge.
const CARRIER_COLUMNS: ColDef<CarrierRow>[] = [
  { sortable: false, colId: 'carrier', headerName: 'Carrier', cellRenderer: CarrierCell, minWidth: 150, flex: 1.1 },
  { sortable: false, colId: 'count', headerName: 'Shipped', field: 'count', minWidth: 78, flex: 0.5, ...numericColumn },
  // Board widths (176 · 79 · 161 · 124 · 83 of 623): the header "Average per shipment" is never cut.
  { sortable: false, colId: 'avg', headerName: 'Average per shipment', field: 'avg', minWidth: 152, flex: 1, ...numericColumn },
  { sortable: false, colId: 'total', headerName: 'Total cost', field: 'total', minWidth: 106, flex: 0.8, ...numericColumn },
  { sortable: false, colId: 'late', headerName: 'Late rate', cellRenderer: CarrierLateCell, minWidth: 82, flex: 0.5, ...numericColumn },
]
const CHANNEL_COLUMNS: ColDef<ChannelRow>[] = [
  { sortable: false, colId: 'channel', headerName: 'Channel', field: 'name', cellClass: 'nds-cell-strong', minWidth: 85, flex: 0.55 },
  { sortable: false, colId: 'count', headerName: 'Shipped', field: 'count', minWidth: 78, flex: 0.5, ...numericColumn },
  { sortable: false, colId: 'share', headerName: 'Share', cellRenderer: ChannelShareCell, minWidth: 120, flex: 1 },
  { sortable: false, colId: 'late', headerName: 'Late', field: 'late', minWidth: 57, flex: 0.35, ...numericColumn },
  { sortable: false, colId: 'rate', headerName: 'Late rate', cellRenderer: ChannelRateCell, minWidth: 82, flex: 0.5, ...numericColumn },
  // Board widths (85 · 81 · 158 · 57 · 85 · 157 of 623): the header "Average time to ship" is never cut.
  { sortable: false, colId: 'tts', headerName: 'Average time to ship', field: 'tts', minWidth: 155, flex: 1, ...numericColumn },
]
const MARKET_COLUMNS: ColDef<MarketRow>[] = [
  { sortable: false, colId: 'market', headerName: 'Channel · market', field: 'name', cellClass: 'nds-cell-strong', minWidth: 160, flex: 1.4 },
  { sortable: false, colId: 'count', headerName: 'Shipped', field: 'count', minWidth: 85, flex: 0.6, ...numericColumn },
  { sortable: false, colId: 'late', headerName: 'Late', field: 'late', minWidth: 70, flex: 0.5, ...numericColumn },
  { sortable: false, colId: 'rate', headerName: 'Late rate', cellRenderer: MarketRateCell, minWidth: 90, flex: 0.6, ...numericColumn },
]
const PACKER_COLUMNS: ColDef<PackerRow>[] = [
  {
    sortable: false, colId: 'name', headerName: 'Packed by', cellRenderer: PackerCell, minWidth: 180, flex: 1.4,
  },
  { sortable: false, colId: 'count', headerName: 'Shipments', field: 'count', minWidth: 95, flex: 0.6, ...numericColumn },
  { sortable: false, colId: 'cycle', headerName: 'Median created to packed', cellRenderer: CycleCell, minWidth: 150, flex: 1, ...numericColumn },
]
const ROW_ID = (p: { data: { id: string } }) => p.data.id

// ── Cards ────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** A card whose body meets its edges (the grid), with the notes under it. */
function TableCard({ title, sub, children }: { title: string; sub?: string; children: ReactNode }) {
  return <Card header={title} description={sub} headingLevel={3} padded={false}>{children}</Card>
}

const Note = ({ children }: { children: ReactNode }) => <p className={s.note}>{children}</p>
const Empty = ({ text }: { text: string }) => <div className={s.empty}><EmptyState title={text} /></div>

const ON_TIME_TABS = SLA_TABS.map((t) => ({ id: t.id, label: t.label }))
const ON_TIME_ID = 'analytics-on-time'

/** A card title with its info tip (the old footnote). */
function Titled({ title, tip }: { title: string; tip: string }) {
  return <span className={s.titled}>{title} <InfoTip tip={tip} /></span>
}

const count = (v: number) => v.toLocaleString('en-GB')
const slaKeys = (bars: readonly SlaBar[]): BarListKey[] => [
  { id: 'onTime', label: 'On time', tone: 'cat-1' },
  { id: 'late', label: 'Late', tone: 'danger' },
  ...(bars.some((b) => b.parts.none > 0) ? [{ id: 'none', label: 'No ship-by', tone: 'neutral' as const }] : []),
]
const slaItems = (bars: readonly SlaBar[]) => bars.map((b) => ({ id: b.id, label: b.label, sub: b.sub, value: b.value, valueText: b.valueText, parts: b.parts }))

export function AnalyticsTables({ answer, phone }: { answer: AnalyticsAnswer; phone: boolean }) {
  const cost = useMemo(() => costView(answer), [answer])
  const carriers = useMemo(() => carrierRows(answer), [answer])
  const onTime = useMemo(() => onTimeView(answer), [answer])
  const packers = useMemo(() => packerRows(answer), [answer])
  // Phone (board O29AnalyticsPhone): the shorter sub lines, so no row wraps to three lines.
  const buckets = useMemo(() => bucketRows(answer, phone), [answer, phone])
  const cBars = useMemo(() => carrierBars(answer, phone), [answer, phone])
  const chBars = useMemo(() => channelBars(answer, phone), [answer, phone])
  const mBars = useMemo(() => marketBars(answer), [answer])
  const srcBars = useMemo(() => costBars(answer, phone), [answer, phone])
  const noPacker = useMemo(() => noPackerWords(answer), [answer])
  const [slaBy, setSlaBy] = useState<SlaBy>('channel')
  const [carrierTable, setCarrierTable] = useState(false)
  const [onTimeTable, setOnTimeTable] = useState(false)
  const shipped = answer.totals.shipped
  const tableToggle = (on: boolean, set: (v: boolean) => void) => phone ? undefined : (
    <Button size="sm" aria-pressed={on} onClick={() => set(!on)}>{on ? 'Show as bars' : 'Show as table'}</Button>
  )
  const slaBars = slaBy === 'channel' ? chBars : mBars

  return (
    <>
      <Card header={<Titled title="Time to ship" tip={TIPS.timeToShip} />} description={`Order placed to shipped · ${count(answer.timeToShipHours.count)} shipped`} headingLevel={3}>
        {buckets.length > 0 && answer.timeToShipHours.count > 0 ? (
          <div className={s.body}>
            <BarList label="Time to ship" format={count} items={buckets} />
            <p className={s.spread}>{spreadWords(answer)}</p>
          </div>
        ) : <Empty text={shipped === 0 ? EMPTY.carriers : 'No shipped order has a purchase date.'} />}
      </Card>

      <Card
        header={<Titled title="Carriers" tip={TIPS.carriers} />}
        description="Shipped per carrier · late hatched · cost per shipment in the line under the name"
        headingLevel={3}
        padded={!carrierTable}
        headerAction={<span className={s.actions}>{!phone && <Link className="nds-btn quiet sm" href={CARRIER_METRICS_HREF}>Time to deliver</Link>}{tableToggle(carrierTable, setCarrierTable)}</span>}
      >
        {carriers.length === 0 ? <Empty text={EMPTY.carriers} />
          : carrierTable
            ? <div className={`nds-gridcard ${s.inCard}`}><NexusGrid<CarrierRow> plain rowData={carriers} columnDefs={CARRIER_COLUMNS} getRowId={ROW_ID} /></div>
            : <BarList label="Carriers" format={count} keys={slaKeys(cBars)} items={slaItems(cBars)} />}
      </Card>

      <Card header="On time" description={onTime.sub} headingLevel={3} headerAction={tableToggle(onTimeTable, setOnTimeTable)} padded={false}>
        <div className={s.tabs}>
          <Tabs ariaLabel="Group on-time numbers" tabs={ON_TIME_TABS} active={slaBy} onChange={(id) => setSlaBy(id as SlaBy)} idBase={ON_TIME_ID} />
        </div>
        <div {...tabPanelProps(ON_TIME_ID, slaBy)} className={onTimeTable ? undefined : s.body}>
          {onTime.channels.length === 0 ? <Empty text={EMPTY.onTime} />
            : onTimeTable
              ? slaBy === 'channel'
                ? <div className={`nds-gridcard ${s.inCard}`}><NexusGrid<ChannelRow> plain rowData={onTime.channels} columnDefs={CHANNEL_COLUMNS} getRowId={ROW_ID} /></div>
                : <div className={`nds-gridcard ${s.inCard}`}><NexusGrid<MarketRow> plain rowData={onTime.markets} columnDefs={MARKET_COLUMNS} getRowId={ROW_ID} /></div>
              : <BarList label={slaBy === 'channel' ? 'On time by channel' : 'On time by market'} format={count} keys={slaKeys(slaBars)} items={slaItems(slaBars)} />}
        </div>
        {onTimeTable && <Note>{ON_TIME_NOTE}{onTime.note && ` ${onTime.note}`}</Note>}
      </Card>

      <Card header={<Titled title="Label cost by source" tip={TIPS.cost} />} description={cost.sub} headingLevel={3}>
        <div className={s.body}>
          {srcBars.length > 0
            ? <BarList label="Label cost by source" format={(v) => centsWords(v)} items={srcBars} />
            : <p className={s.noteText}>{EMPTY.cost}</p>}
          <div className={s.coverage}>
            <div className={s.row}><b>Coverage</b><span className={s.muted}>{cost.coverage}</span></div>
            <ProgressBar ariaLabel={cost.coverage} value={cost.coverageBar} height={8} />
            {cost.coverageWhy && <p className={s.noteText}>{cost.coverageWhy}</p>}
          </div>
        </div>
      </Card>

      <div className={s.span}>
        {phone ? (
          <Card header="Packed by" headingLevel={3}>
            {packers.length > 0 ? (
              <ul className={s.list} aria-label="Packed by">
                {packers.map((r) => (
                  <li key={r.id} className={s.item}>
                    <div className={s.row}>
                      <span>{r.old ? <><span className={`${s.muted} ${s.mono}`}>{r.name}</span> <Tag tone="neutral">old entry</Tag></> : <b>{r.name}</b>}</span>
                      <span className={s.muted}>{r.count} · {r.cycle}</span>
                    </div>
                  </li>
                ))}
              </ul>
            ) : <p className={s.noteText}>{EMPTY.packed}</p>}
            {packers.length > 0 && noPacker && <p className={s.noteText}>{noPacker}</p>}
          </Card>
        ) : (
          <TableCard title="Packed by" sub="People who packed the shipped parcels">
            {packers.length > 0
              ? <div className={`nds-gridcard ${s.inCard}`}><NexusGrid<PackerRow> plain rowData={packers} columnDefs={PACKER_COLUMNS} getRowId={ROW_ID} /></div>
              : <Empty text={EMPTY.packed} />}
            <Note>{packers.length > 0 && noPacker ? `${noPacker}. ` : ''}{PACKED_NOTE}</Note>
          </TableCard>
        )}
      </div>
    </>
  )
}
