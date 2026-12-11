'use client'

/**
 * Outbound › Analytics — the four cards under the trend (plan U13, PR 2 of 2; boards O29Analytics and O29AnalyticsPhone):
 *
 *   Label cost by source   where the cost came from, its share, the coverage meter and what is estimated
 *   Carriers               shipped, average per shipment, total cost, late rate per carrier
 *   On time                By channel · By market (button tabs), the server's late rates
 *   Packed by              who packed the shipped parcels, the median created → packed
 *
 * Desktop: small read-only DS grids (NexusGrid `plain`) in cards, two to a row. Phone (the DS narrow breakpoint): the
 * phone board's lists — Label cost, Carriers, On time by channel, Packed by — so nothing scrolls sideways. Every number
 * is the server's; the words are in `analyticsModel.ts` (tested).
 */
import { useMemo, useState, type ReactNode } from 'react'
import { Card, EmptyState, ProgressBar, Tabs, tabPanelProps } from '@/design-system/components'
import { IdentityCell, NexusGrid, numericColumn, type ColDef, type ICellRendererParams } from '@/design-system/grid'
import { InfoTip, Tag } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { CARRIER_METRICS_HREF } from '../../_lib/outboundLinks'
import {
  BILL_IMPORT_LATER, CARRIERS_NOTE, EMPTY, OLD_ENTRY_TIP, ON_TIME_NOTE, PACKED_NOTE, SLA_TABS, carrierRows, costView,
  onTimeView, packerRows, type AnalyticsAnswer, type CarrierRow, type ChannelRow, type CostSourceRow, type MarketRow,
  type PackerRow, type SlaBy,
} from './analyticsModel'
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

function SourceCell({ data }: ICellRendererParams<CostSourceRow>) {
  if (!data) return null
  return <IdentityCell noImage title={<>{data.word}{data.estimated && <> <Estimated /></>}</>} sub={<span>{data.hint}</span>} />
}
const SourceShareCell = ({ data }: ICellRendererParams<CostSourceRow>) => (data ? <Share bar={data.bar} words={data.share} of="the cost" /> : null)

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

const SOURCE_COLUMNS: ColDef<CostSourceRow>[] = [
  { sortable: false, colId: 'source', headerName: 'Where the cost came from', cellRenderer: SourceCell, minWidth: 220, flex: 1.6 },
  { sortable: false, colId: 'count', headerName: 'Shipments', field: 'count', minWidth: 100, flex: 0.6, ...numericColumn },
  { sortable: false, colId: 'cost', headerName: 'Cost', field: 'cost', minWidth: 110, flex: 0.7, ...numericColumn },
  { sortable: false, colId: 'share', headerName: 'Share', cellRenderer: SourceShareCell, minWidth: 140, flex: 0.9 },
]
const CARRIER_COLUMNS: ColDef<CarrierRow>[] = [
  { sortable: false, colId: 'carrier', headerName: 'Carrier', cellRenderer: CarrierCell, minWidth: 170, flex: 1.1 },
  { sortable: false, colId: 'count', headerName: 'Shipped', field: 'count', minWidth: 78, flex: 0.5, ...numericColumn },
  // Board widths (176 · 79 · 161 · 124 · 83 of 623): the header "Average per shipment" is never cut.
  { sortable: false, colId: 'avg', headerName: 'Average per shipment', field: 'avg', minWidth: 160, flex: 1, ...numericColumn },
  { sortable: false, colId: 'total', headerName: 'Total cost', field: 'total', minWidth: 120, flex: 0.8, ...numericColumn },
  { sortable: false, colId: 'late', headerName: 'Late rate', cellRenderer: CarrierLateCell, minWidth: 82, flex: 0.5, ...numericColumn },
]
const CHANNEL_COLUMNS: ColDef<ChannelRow>[] = [
  { sortable: false, colId: 'channel', headerName: 'Channel', field: 'name', cellClass: 'nds-cell-strong', minWidth: 85, flex: 0.55 },
  { sortable: false, colId: 'count', headerName: 'Shipped', field: 'count', minWidth: 78, flex: 0.5, ...numericColumn },
  { sortable: false, colId: 'share', headerName: 'Share', cellRenderer: ChannelShareCell, minWidth: 130, flex: 1 },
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

export function AnalyticsTables({ answer, phone }: { answer: AnalyticsAnswer; phone: boolean }) {
  const cost = useMemo(() => costView(answer), [answer])
  const carriers = useMemo(() => carrierRows(answer), [answer])
  const onTime = useMemo(() => onTimeView(answer), [answer])
  const packers = useMemo(() => packerRows(answer), [answer])
  const [slaBy, setSlaBy] = useState<SlaBy>('channel')

  if (phone) return <PhoneLists cost={cost} carriers={carriers} onTime={onTime} packers={packers} />

  // One carrier's Metrics tab (`?carrier=&tab=metrics`, the carrier window), as board O31cCarrierMetrics opens it: Sendcloud.
  const metricsLink = <Link className="nds-cell-title-link" href={CARRIER_METRICS_HREF}>Settings › Carriers › Metrics</Link>
  return (
    <>
      <TableCard title="Label cost by source" sub={cost.sub}>
        {cost.rows.length > 0
          ? <div className={`nds-gridcard ${s.inCard}`}><NexusGrid<CostSourceRow> plain rows="two-line" rowData={cost.rows} columnDefs={SOURCE_COLUMNS} getRowId={ROW_ID} /></div>
          : <Empty text={EMPTY.cost} />}
        <div className={s.coverage}>
          <div className={s.row}><b>Coverage</b><span className={s.muted}>{cost.coverage}</span></div>
          <ProgressBar ariaLabel={cost.coverage} value={cost.coverageBar} height={8} />
          {cost.coverageWhy && <p className={s.noteText}>{cost.coverageWhy}</p>}
          {cost.estimate && <p className={s.noteText}>{cost.estimate} {BILL_IMPORT_LATER} <Tag tone="neutral">Coming later</Tag></p>}
        </div>
      </TableCard>

      <TableCard title="Carriers" sub="Shipped shipments per carrier in this window">
        {carriers.length > 0
          ? <div className={`nds-gridcard ${s.inCard}`}><NexusGrid<CarrierRow> plain rowData={carriers} columnDefs={CARRIER_COLUMNS} getRowId={ROW_ID} /></div>
          : <Empty text={EMPTY.carriers} />}
        <Note>{CARRIERS_NOTE} {metricsLink}.</Note>
      </TableCard>

      <TableCard title="On time" sub={onTime.sub}>
        <div className={s.tabs}>
          <Tabs ariaLabel="Group on-time numbers" tabs={ON_TIME_TABS} active={slaBy} onChange={(id) => setSlaBy(id as SlaBy)} idBase={ON_TIME_ID} />
        </div>
        <div {...tabPanelProps(ON_TIME_ID, slaBy)}>
          {onTime.channels.length === 0 ? <Empty text={EMPTY.onTime} />
            : slaBy === 'channel'
              ? <div className={`nds-gridcard ${s.inCard}`}><NexusGrid<ChannelRow> plain rowData={onTime.channels} columnDefs={CHANNEL_COLUMNS} getRowId={ROW_ID} /></div>
              : <div className={`nds-gridcard ${s.inCard}`}><NexusGrid<MarketRow> plain rowData={onTime.markets} columnDefs={MARKET_COLUMNS} getRowId={ROW_ID} /></div>}
        </div>
        <Note>{ON_TIME_NOTE}{onTime.note && ` ${onTime.note}`}</Note>
      </TableCard>

      <TableCard title="Packed by" sub="People who packed the shipped parcels">
        {packers.length > 0
          ? <div className={`nds-gridcard ${s.inCard}`}><NexusGrid<PackerRow> plain rowData={packers} columnDefs={PACKER_COLUMNS} getRowId={ROW_ID} /></div>
          : <Empty text={EMPTY.packed} />}
        <Note>{PACKED_NOTE}</Note>
      </TableCard>
    </>
  )
}

// ── Phone (board O29AnalyticsPhone): lists, two lines a row ──────────────────────────────────────────────────────────

function PhoneLists({ cost, carriers, onTime, packers }: {
  cost: ReturnType<typeof costView>; carriers: CarrierRow[]; onTime: ReturnType<typeof onTimeView>; packers: PackerRow[]
}) {
  return (
    <>
      <Card header="Label cost" description={cost.coverage} headingLevel={3}>
        {cost.rows.length > 0 ? (
          <ul className={s.list} aria-label="Label cost by source">
            {cost.rows.map((r) => (
              <li key={r.id} className={s.item}>
                <div className={s.row}><b>{r.word}</b><span>{r.cost}</span></div>
                <div className={s.row}>
                  <span className={s.muted}>{r.count} shipments{r.estimated && <> · <Estimated /></>}</span>
                  <span className={s.muted}>{r.share}</span>
                </div>
              </li>
            ))}
          </ul>
        ) : <p className={s.noteText}>{EMPTY.cost}</p>}
        {cost.noCost && <p className={`${s.noteText} ${s.after}`}>{cost.noCost}</p>}
      </Card>

      <Card header="Carriers" headingLevel={3}>
        {carriers.length > 0 ? (
          <ul className={s.list} aria-label="Carriers">
            {carriers.map((r) => (
              <li key={r.id} className={s.item}>
                <div className={s.row}><b>{r.name}</b><span className={s.muted}>{r.count} shipped</span></div>
                <div className={s.row}>
                  <span>Average {r.avg}{r.estimated && <> <Estimated /></>}</span>
                  <span className={r.hot ? undefined : s.muted}><Rate hot={r.hot} words={r.late} suffix=" late" /></span>
                </div>
              </li>
            ))}
          </ul>
        ) : <p className={s.noteText}>{EMPTY.carriers}</p>}
      </Card>

      <Card header="On time by channel" headingLevel={3}>
        {onTime.channels.length > 0 ? (
          <ul className={s.list} aria-label="On time by channel">
            {onTime.channels.map((r) => (
              <li key={r.id} className={s.item}>
                <div className={s.row}><b>{r.name}</b><span className={s.muted}>{r.count} shipped · {r.tts}</span></div>
                <div className={s.row}>
                  <ProgressBar ariaLabel={`${r.share} of the shipped`} value={r.bar} height={6} className={s.grow} />
                  <span className={r.hot ? undefined : s.muted}><Rate hot={r.hot} words={r.rate} suffix=" late" /></span>
                </div>
              </li>
            ))}
          </ul>
        ) : <p className={s.noteText}>{EMPTY.onTime}</p>}
      </Card>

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
      </Card>
    </>
  )
}
