'use client'

/**
 * The living catalog — one screen that renders every design token, driven by the
 * actual token objects (`@/design-system/tokens`) so it can never drift from the
 * source of truth. Components are added here as Phases 3–5 land.
 *
 * Chrome uses `var(--nds-*)` (so the dark toggle exercises the CSS layer +
 * dark-readiness); swatches show the literal primitive/semantic values. This is
 * both the documentation surface and the screenshot-diff harness target
 * (.analysis/ds-catalog-verify.mjs captures it @2x).
 */

import { PresenceExample } from './PresenceExample'
import { ScrollingTabsExample } from './ScrollingTabsExample'
import { DateTimeFieldExample } from './DateTimeFieldExample'
import { DetailPopoverExample } from './DetailPopoverExample'
import { ProgressExample } from './ProgressExample'
import { PublishStatusExample } from './PublishStatusExample'
import { SellingStatusExample } from './SellingStatusExample'
import { SheetFooterStartExample } from './SheetFooterStartExample'
import { SheetSurfaceExample } from './SheetSurfaceExample'
import { SheetFamilyPagerExample } from './SheetFamilyPagerExample'
import { MappingStatusExample } from './MappingStatusExample'
import { useMemo, useState, type ComponentProps, type ReactNode } from 'react'
import { GridCard, LoadedRowsSelectionHeader, NexusGrid, gridSelection, integerColumn, moneyColumn, percentColumn, statusColumn, textColumn, type ColDef } from '@/design-system/grid'
import { PROJECTION_STATES, ProjectionCell, projectionMeta } from '@/design-system/grid/renderers'
import { DataGrid } from '@/design-system/grid/datagrid'
import { Search, Inbox, Home, Megaphone, BarChart3, Settings, Settings2, Filter, Download, Trash2, Columns } from 'lucide-react'
import {
  palette,
  color,
  fontSize,
  fontWeight,
  letterSpacing,
  space,
  size,
  radius,
  shadow,
  focusRing,
  duration,
  zIndex,
  breakpoint,
} from '@/design-system/tokens'
import {
  Button,
  Pill,
  Tag,
  Badge,
  Input,
  Select,
  Checkbox,
  Toggle,
  Radio,
  RadioCard,
  Tooltip,
  TooltipPortalProvider,
  Spinner,
  Skeleton,
  AliasMark,
  Kbd,
  Divider,
  AxisChip,
  MappingChip,
  SegmentedControl,
  ToolbarButton,
  ToolbarDivider,
  type AdProgram,
  type Tone,
} from '@/design-system/primitives'
import {
  Card as DSCard,
  EmptyState,
  Tabs,
  Pagination,
  ProgressBar,
  SourceIndicator,
  Modal,
  Drawer,
  Menu,
  MultiSelect,
  Combobox,
  MetricStrip,
  PressableRow,
  HoverCard,
  DateRangePicker,
  PerformanceGraph,
  Heatmap,
  ImageUpload,
  Banner,
  Stepper,
  FileDropzone,
  Disclosure,
  type Column,
  ToastProvider,
  useToast,
  Field,
} from '@/design-system/components'
import {
  AppShell,
  PageHeader,
  DetailHeader,
  ScopeBar,
  FilterPanel,
  FilterField,
  FilterBar,
  type FilterDimension,
  GridToolbar,
  BulkActionBar,
  EditModeBar,
  Builder,
  ColumnCustomizer,
  PreferencesModal,
  type PreferencesValue,
  type CustomizableColumn,
} from '@/design-system/patterns'

import { FormulaEditorExample } from './FormulaEditorExample'
import { SlotListEditorExample } from './SlotListEditorExample'
import { FilterGroupsExample } from './FilterGroupsExample'
import { MetafieldValueExample } from './MetafieldValueExample'
import { EmptyCellsExample } from './EmptyCellsExample'
import { GridViewsMenuExample } from './GridViewsMenuExample'
import { RecordListExample } from './RecordListExample'
import { ChangeReviewExample } from './ChangeReviewExample'
import { FileRowExample } from './FileRowExample'
import { JobProgressExample } from './JobProgressExample'
import { DownloadExample } from './DownloadExample'
import { OrderedListExample } from './OrderedListExample'
import { AsyncListboxExample } from './AsyncListboxExample'
import { MediaGalleryExample } from './MediaGalleryExample'
import { MediaPickersExample } from './MediaPickersExample'
import { ShopifyOptionsExample } from './ShopifyOptionsExample'
import { EmbeddedDrawerExample } from './EmbeddedDrawerExample'
import { DrawerFooterExample } from './DrawerFooterExample'
import { StepUpModalExample } from './StepUpModalExample'
import { TickBoxesExample } from './controls/TickBoxesExample'
import { ControlOptionsExample } from './controls/ControlOptionsExample'
import { WorkspaceSubheaderExample } from './WorkspaceSubheaderExample'
import { AppRailExample } from './AppRailExample'
import { BreadcrumbsExample } from './BreadcrumbsExample'
import { AreaFrameExample } from './AreaFrameExample'
import { ChangeValueExample } from './ChangeValueExample'
import { CountdownExample } from './CountdownExample'
import { DensityTiersExample } from './DensityTiersExample'
import { FloorKitExample } from './floor/FloorKitExample'
import { FloorCountsExample } from './quantity/FloorCountsExample'
import { LabelPreviewExample } from './labels/LabelPreviewExample'
import { SignBlockExample } from './sign/SignBlockExample'
import { GridRowVerbsExample } from './GridRowVerbsExample'
import { TableRowsExample } from './TableRowsExample'
import { FamilyFooterFrameExample } from './FamilyFooterFrameExample'
import { OutboundGridPartsExample } from './OutboundGridPartsExample'
import { VizPartsExample } from './VizPartsExample'
import { SwitchColumnExample } from './SwitchColumnExample'
import { ModeColumnExample } from './ModeColumnExample'
import { BidPartsExample } from './BidPartsExample'
import { HarvestPartsExample } from './HarvestPartsExample'
import { NegativesPartsExample } from './NegativesPartsExample'
import { LinkTabsExample } from './LinkTabsExample'
import { ReviewChangesModalExample } from './ReviewChangesModalExample'
import { DetailModalExample } from './DetailModalExample'
import { ReviewPartsExample } from './ReviewPartsExample'
import { BottomBarExample, BrandingExample } from './shell'
import { PdfViewerExample, QrCodeExample } from './documents'
import { SizeGridExample } from './size-grid/SizeGridExample'
import { VizExtensionsExample } from './VizExtensionsExample'
import { NextStepHeroExample } from './NextStepHeroExample'
import { PlanningBoardExample } from './planning/PlanningBoardExample'
import { BoardViewExample } from './board-view/BoardViewExample'
import { CalendarGridExample } from './calendar/CalendarGridExample'
import { ReasonGridExample } from './floor/ReasonGridExample'
import { IsrAreaMenuExample } from './isr/IsrAreaMenuExample'
import { IsrLiveScanExample } from './isr/IsrLiveScanExample'
import { BucketSplitExample } from './isr/BucketSplitExample'
import { EquationStripExample } from './isr/EquationStripExample'
import { DayBarsIsrExample } from './isr/DayBarsIsrExample'
import { IsrBannerWindowExample } from './isr/IsrBannerWindowExample'
import { IsrToolbarToneExample } from './isr/IsrToolbarToneExample'
import { PhotoCaptureExample } from './photo/PhotoCaptureExample'
import { SupplyPartsExample } from './isr/SupplyPartsExample'

const ramps: Array<[string, Record<string, string>]> = [
  ['Blue', palette.blue],
  ['Grey', palette.grey],
  ['Green', palette.green],
  ['Red', palette.red],
  ['Amber', palette.amber],
  ['Purple', palette.purple],
  ['Cyan', palette.cyan],
]

const mono = 'var(--nds-font-mono)'

/**
 * A catalog specimen of a grid cell. `ProjectionCell` takes AG's own `ICellRendererParams`, which
 * only AG can build — the catalog renders it outside a grid on purpose, so the five states can be
 * seen side by side. The cast is confined to this one function rather than sprinkled per specimen.
 */
function projectionSpecimen(partial: Partial<ComponentProps<typeof ProjectionCell>>): ComponentProps<typeof ProjectionCell> {
  return { colDef: { headerName: 'eBay · IT' }, ...partial } as unknown as ComponentProps<typeof ProjectionCell>
}

function Section({ title, desc, children }: { title: string; desc?: string; children: ReactNode }) {
  return (
    <section style={{ marginBottom: 40 }}>
      <h2 style={{ fontSize: 18, fontWeight: 700, margin: '0 0 2px', letterSpacing: '-0.01em' }}>{title}</h2>
      {desc && <p style={{ fontSize: 13, color: 'var(--nds-text-3)', margin: '0 0 14px' }}>{desc}</p>}
      <div style={{ marginTop: desc ? 0 : 12 }}>{children}</div>
    </section>
  )
}

function Card({ children }: { children: ReactNode }) {
  return (
    <div
      style={{
        background: 'var(--nds-surface)',
        border: '1px solid var(--nds-border-subtle)',
        borderRadius: 12,
        padding: 18,
        boxShadow: 'var(--nds-shadow-card)',
      }}
    >
      {children}
    </div>
  )
}

function Swatch({ name, value }: { name: string; value: string }) {
  return (
    <div style={{ minWidth: 0 }}>
      <div
        style={{
          height: 52,
          borderRadius: 8,
          background: value,
          border: '1px solid var(--nds-border-subtle)',
        }}
      />
      <div style={{ fontSize: 12, fontWeight: 600, marginTop: 6, overflow: 'hidden', textOverflow: 'ellipsis' }}>{name}</div>
      <div style={{ fontSize: 11, fontFamily: mono, color: 'var(--nds-text-3)' }}>{value}</div>
    </div>
  )
}

/** The data-viz roles (D1, 2026-12-14), drawn as `var()` so a swatch follows the theme. */
const VIZ_ROLES = [
  ...[1, 2, 3, 4, 5, 6].map((n) => `--nds-viz-cat-${n}`),
  ...[1, 2, 3, 4, 5].map((n) => `--nds-viz-seq-${n}`),
  ...['good', 'warn', 'bad', 'neutral', 'track', 'grid', 'axis', 'target', 'gap'].map((s) => `--nds-viz-${s}`),
]

function SwatchGrid({ children }: { children: ReactNode }) {
  return <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(108px, 1fr))', gap: 12 }}>{children}</div>
}

/** Canonical grouped column modal, shared by product and advertising grids. */
function PreferencesModalDemo() {
  const [open, setOpen] = useState(false)
  const [value, setValue] = useState<PreferencesValue>({
    visibleColumns: ['spend', 'acos', 'roas'],
    lockedColumns: [],
    stickyFirstColumn: true,
    stickyLastColumn: true,
    pageSize: 100,
    sortBy: 'spend',
    sortDir: 'desc',
  })
  return (
    <>
      <Button onClick={() => setOpen(true)}>Open Customise…</Button>
      <PreferencesModal
        attributeGroups
        groupToggles
        inViewCount
        bulkPick
        rememberInteraction
        title="Customise columns"
        open={open}
        onClose={() => setOpen(false)}
        value={value}
        onConfirm={setValue}
        allColumns={[
          { key: 'campaign', label: 'Campaign', locked: true },
          { key: 'spend', label: 'Spend', group: 'Cost' },
          { key: 'acos', label: 'ACoS', group: 'Cost' },
          { key: 'roas', label: 'ROAS', group: 'Results' },
          { key: 'orders', label: 'Orders', group: 'Results' },
          { key: 'actions', label: 'Actions', locked: true, lockSide: 'right' },
        ]}
        defaultVisible={['spend', 'acos', 'roas']}
        sortFieldOptions={[
          { value: 'spend', label: 'Spend' },
          { value: 'acos', label: 'ACoS' },
        ]}
      />
    </>
  )
}

/** Config-driven FilterBar — the declarative bar every grid workspace reuses. */
function FilterBarDemo() {
  const [filters, setFilters] = useState({
    channels: [] as string[],
    status: [] as string[],
    type: [] as string[],
    priceMin: '',
    priceMax: '',
  })
  const active =
    filters.channels.length + filters.status.length + filters.type.length + (filters.priceMin || filters.priceMax ? 1 : 0)
  const dims: FilterDimension[] = [
    {
      key: 'channels',
      label: 'Channel',
      kind: 'multiselect',
      value: filters.channels,
      onChange: (v) => setFilters((f) => ({ ...f, channels: v })),
      // Counted options still search by their words (`searchText`, default the label).
      searchable: true,
      options: [
        { value: 'amazon', label: 'Amazon', count: 212 },
        { value: 'ebay', label: 'eBay', count: 64 },
        { value: 'shopify', label: 'Shopify', count: 38 },
      ],
    },
    {
      key: 'status',
      label: 'Status',
      kind: 'multiselect',
      value: filters.status,
      onChange: (v) => setFilters((f) => ({ ...f, status: v })),
      options: [
        { value: 'active', label: 'Active' },
        { value: 'draft', label: 'Draft' },
        { value: 'inactive', label: 'Inactive' },
      ],
    },
    {
      key: 'type',
      label: 'Product type',
      kind: 'multiselect',
      value: filters.type,
      onChange: (v) => setFilters((f) => ({ ...f, type: v })),
      options: [
        { value: 'jacket', label: 'Giacca' },
        { value: 'helmet', label: 'Casco' },
        { value: 'gloves', label: 'Guanti' },
      ],
    },
    {
      // HELD: nothing to pick here now — focusable, says why on hover and focus, does not open.
      key: 'brand',
      label: 'Brand',
      kind: 'multiselect',
      value: [],
      onChange: () => {},
      options: [],
      heldReason: 'No brand in this market',
    },
    {
      key: 'price',
      label: 'Price',
      kind: 'range',
      unit: '€',
      min: filters.priceMin,
      max: filters.priceMax,
      onChange: (min, max) => setFilters((f) => ({ ...f, priceMin: min, priceMax: max })),
    },
  ]
  return (
    <FilterBar
      dimensions={dims}
      activeCount={active}
      onClear={() => setFilters({ channels: [], status: [], type: [], priceMin: '', priceMax: '' })}
    />
  )
}

function ToastButton() {
  const { toast } = useToast()
  return <Button onClick={() => toast('Changes saved', 'success')}>Show toast</Button>
}

// Self-contained demo: a local provider so the catalog needn't wrap its root.
function ToastDemo() {
  return (
    <ToastProvider>
      <ToastButton />
    </ToastProvider>
  )
}

// MetricStrip `size="sm"` (cq-band, 2026-11-23): a band of doors above a list — each a filter tile (pressed again: all), a plain
// one without a door, a dot that waits on us with its words in the tip.
function CompactMetricStripDemo() {
  const [door, setDoor] = useState<string | null>('quoted')
  const tile = (id: string, label: string, value: number, extra: { title?: string; accent?: string } = {}) => ({
    label,
    value,
    ...extra,
    onClick: () => setDoor((now) => (now === id ? null : id)),
    active: door === id,
  })
  return (
    <MetricStrip
      size="sm"
      metrics={[
        tile('writing', 'Customer is writing', 2, { title: 'Show the 2 in “Customer is writing”' }),
        tile('answer', 'To answer', 3, { title: 'Show the 3 in “To answer” · waits on us', accent: 'var(--nds-warning)' }),
        tile('quoted', 'Quote being prepared', 2, { title: 'Show everything (11)' }),
        { label: 'Waiting for approval', value: 0, title: 'A count with no door' },
        tile('customer', 'Waiting for the customer', 1, { title: 'Show the 1 in “Waiting for the customer”' }),
      ]}
    />
  )
}

// A deterministic inline SVG so the ImageUpload "filled" preview renders without
// a network fetch (SSR + client match; no flaky asset dependency).
const SAMPLE_IMG =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    "<svg xmlns='http://www.w3.org/2000/svg' width='160' height='160'><rect width='160' height='160' fill='%23e7f0fd'/><circle cx='80' cy='62' r='30' fill='%231f6fde'/><rect x='28' y='104' width='104' height='30' rx='8' fill='%231a60c4'/></svg>",
  )

// Resolves immediately to the sample image — the catalog owns the UX, not transport.
const demoUpload = (_file: File): Promise<string> => Promise.resolve(SAMPLE_IMG)

// Deterministic sample data (Math.sin, no random) so SSR + client match.
const CHART_DATA = Array.from({ length: 14 }, (_, i) => ({
  day: `Jun ${i + 1}`,
  spend: 60 + Math.round(40 * Math.sin(i / 2) + i * 3),
  sales: 320 + Math.round(180 * Math.sin(i / 2 + 1) + i * 14),
}))
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const HOURS = Array.from({ length: 24 }, (_, h) => (h % 6 === 0 ? `${h}` : ''))
const HEAT_DATA = DAYS.map((_, d) =>
  Array.from({ length: 24 }, (_, h) => {
    const peak = Math.max(0, Math.sin(((h - 6) / 24) * Math.PI))
    return Math.round(peak * 100 * (0.55 + d * 0.07))
  }),
)

interface GridRow {
  id: string
  name: string
  status: Tone
  program: AdProgram
  spend: number
  sales: number
  acos: number
}
const GRID_ROWS: GridRow[] = [
  { id: '1', name: 'Helmets · Auto', status: 'success', program: 'sp', spend: 1284, sales: 8640, acos: 14.9 },
  { id: '2', name: 'Brand Defense', status: 'success', program: 'sb', spend: 642, sales: 3120, acos: 20.6 },
  { id: '3', name: 'Retargeting', status: 'warning', program: 'sd', spend: 318, sales: 1090, acos: 29.2 },
  { id: '4', name: 'Gloves · Manual', status: 'neutral', program: 'sp', spend: 96, sales: 410, acos: 23.4 },
]
const gridSum = (k: 'spend' | 'sales') => GRID_ROWS.reduce((s, r) => s + r[k], 0)
const STATUS_LABEL: Record<Tone, string> = { success: 'Active', warning: 'Paused', neutral: 'Archived', danger: 'Error', info: 'Info' }
const GRID_COLS: Column<GridRow>[] = [
  {
    key: 'name',
    label: 'Campaign',
    sticky: true,
    width: 220,
    sortable: true,
    sortValue: (r) => r.name,
    render: (r) => (
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
        <Badge program={r.program}>{r.program.toUpperCase()}</Badge>
        <span style={{ fontWeight: 600 }}>{r.name}</span>
      </span>
    ),
  },
  { key: 'status', label: 'Status', render: (r) => <Pill tone={r.status}>{STATUS_LABEL[r.status]}</Pill> },
  { key: 'spend', label: 'Spend', align: 'right', sortable: true, sortValue: (r) => r.spend, render: (r) => `€${r.spend.toLocaleString('en-IE')}`, total: `€${gridSum('spend').toLocaleString('en-IE')}` },
  { key: 'sales', label: 'Sales', align: 'right', sortable: true, sortValue: (r) => r.sales, render: (r) => `€${r.sales.toLocaleString('en-IE')}`, total: `€${gridSum('sales').toLocaleString('en-IE')}` },
  { key: 'acos', label: 'ACOS', align: 'right', sortable: true, sortValue: (r) => r.acos, render: (r) => `${r.acos}%` },
]


/* ── GDS demo — module-scope constants: every option handed to <NexusGrid> keeps ONE identity ── */
interface GdsRow { id: string; campaign: string; status: 'ACTIVE' | 'PAUSED'; spendCents: number; salesCents: number; acos: number | null; clicks: number }
const GDS_ROWS: GdsRow[] = [
  { id: 'g1', campaign: 'SP | Brand Defense | Exact', status: 'ACTIVE', spendCents: 41255, salesCents: 210430, acos: 0.196, clicks: 1204 },
  { id: 'g2', campaign: 'SP | Category | Broad', status: 'ACTIVE', spendCents: 98812, salesCents: 341088, acos: 0.2897, clicks: 2988 },
  { id: 'g3', campaign: 'SB | Headline | Top of Search', status: 'PAUSED', spendCents: 22000, salesCents: 64010, acos: 0.3437, clicks: 604 },
  { id: 'g4', campaign: 'SD | Retargeting | Views', status: 'ACTIVE', spendCents: 0, salesCents: 0, acos: null, clicks: 0 },
  { id: 'g5', campaign: 'SP | Competitor ASINs', status: 'ACTIVE', spendCents: 64071, salesCents: 118802, acos: 0.5393, clicks: 1811 },
]
const GDS_TOTALS: GdsRow[] = [{ id: '__total', campaign: 'Total', status: 'ACTIVE', spendCents: GDS_ROWS.reduce((a, r) => a + r.spendCents, 0), salesCents: GDS_ROWS.reduce((a, r) => a + r.salesCents, 0), acos: null, clicks: GDS_ROWS.reduce((a, r) => a + r.clicks, 0) }]
const GDS_ROW_ID = (p: { data: GdsRow }) => p.data.id
const GDS_SELECTION_COLUMN = { headerComponent: LoadedRowsSelectionHeader }
const GDS_COLS: ColDef<GdsRow>[] = [
  { colId: 'campaign', headerName: 'Campaign', flex: 1, minWidth: 260, ...textColumn<GdsRow>('campaign') },
  { colId: 'status', headerName: 'Status', width: 96, ...statusColumn<GdsRow>('status', { tones: { ACTIVE: { tone: 'success', label: 'Active' }, PAUSED: { tone: 'neutral', label: 'Paused' } } }) },
  { colId: 'spendCents', headerName: 'Spend', width: 110, ...moneyColumn<GdsRow>('spendCents', { decimals: true }) },
  { colId: 'salesCents', headerName: 'Sales', width: 120, ...moneyColumn<GdsRow>('salesCents', { decimals: true, zero: 'dash', zeroTitle: 'No attributed sales' }) },
  { colId: 'acos', headerName: 'ACoS', width: 96, ...percentColumn<GdsRow>('acos') },
  { colId: 'clicks', headerName: 'Clicks', width: 96, ...integerColumn<GdsRow>('clicks') },
]

export function TokenCatalog() {
  const [scope, setScope] = useState('master')
  const [prowLog, setProwLog] = useState('')
  const [prowActive, setProwActive] = useState(false)
  const [prowExpanded, setProwExpanded] = useState(false)
  const gdsSelection = useMemo(() => gridSelection<GdsRow>(), [])
  const [dark, setDark] = useState(false)
  const [tab, setTab] = useState('overview')
  const [pg, setPg] = useState(2)
  const [modalOpen, setModalOpen] = useState(false)
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [msVal, setMsVal] = useState<string[]>(['sp', 'sd'])
  const [comboVal, setComboVal] = useState('it')
  const [segVal, setSegVal] = useState('live')
  const [dateRange, setDateRange] = useState(() => ({ start: new Date(2026, 5, 1), end: new Date(2026, 5, 22) }))
  const [gridSel, setGridSel] = useState<Set<string>>(() => new Set(['1']))
  const [builderOpen, setBuilderOpen] = useState(false)
  const [colCustOpen, setColCustOpen] = useState(false)
  const [colCustCols, setColCustCols] = useState<CustomizableColumn[]>([
    { key: 'name', label: 'Campaign', visible: true, locked: true },
    { key: 'status', label: 'Status', visible: true },
    { key: 'spend', label: 'Spend', visible: true },
    { key: 'sales', label: 'Sales', visible: true },
    { key: 'acos', label: 'ACOS', visible: false },
  ])
  return (
    <div
      className={dark ? 'dark' : undefined}
      style={{
        background: 'var(--nds-bg)',
        color: 'var(--nds-text)',
        minHeight: '100vh',
        fontFamily: 'var(--nds-font-sans)',
        WebkitFontSmoothing: 'auto',
        padding: '32px 36px 64px',
      }}
    >
      <header style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', marginBottom: 28 }}>
        <div>
          <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--nds-text-3)' }}>Nexus Design System · H10</div>
          <h1 style={{ fontSize: 27, fontWeight: 800, letterSpacing: '-0.02em', margin: '2px 0 0' }}>Token Catalog</h1>
          <p style={{ fontSize: 13, color: 'var(--nds-text-2)', margin: '4px 0 0' }}>
            Phase 2 — the living style guide + verify harness target. Every value below is driven by{' '}
            <code style={{ fontFamily: mono }}>@/design-system/tokens</code>.
          </p>
        </div>
        <button
          onClick={() => setDark((d) => !d)}
          style={{
            fontSize: 13,
            fontWeight: 600,
            color: 'var(--nds-text)',
            background: 'var(--nds-surface)',
            border: '1px solid var(--nds-border)',
            borderRadius: 8,
            padding: '8px 13px',
            cursor: 'pointer',
          }}
        >
          {dark ? '☀ Light' : '☾ Dark'}
        </button>
      </header>

      <Section title="Color — primitive ramps" desc="The raw scale. Components never consume these directly.">
        <Card>
          {ramps.map(([label, ramp]) => (
            <div key={label} style={{ marginBottom: 14 }}>
              <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--nds-text-3)', marginBottom: 8 }}>
                {label}
              </div>
              <SwatchGrid>
                {Object.entries(ramp).map(([k, v]) => (
                  <Swatch key={k} name={k} value={v} />
                ))}
              </SwatchGrid>
            </div>
          ))}
          <SwatchGrid>
            <Swatch name="white" value={palette.white} />
            <Swatch name="railBg" value={palette.railBg} />
            <Swatch name="railBorder" value={palette.railBorder} />
            <Swatch name="amazon" value={palette.amazon} />
          </SwatchGrid>
        </Card>
      </Section>

      <Section title="Color — semantic roles" desc="What components consume (text / surface / border / primary / status).">
        <Card>
          <SwatchGrid>
            {Object.entries(color).map(([k, v]) => (
              <Swatch key={k} name={k} value={v} />
            ))}
          </SwatchGrid>
        </Card>
      </Section>

      <Section title="Color — data viz" desc="--nds-viz-* (D1): series in a fixed order, one intensity ramp, status marks, chart chrome. Follows the dark toggle.">
        <Card>
          <SwatchGrid>
            {VIZ_ROLES.map((name) => (
              <Swatch key={name} name={name.replace('--nds-viz-', '')} value={`var(${name})`} />
            ))}
          </SwatchGrid>
        </Card>
      </Section>

      <section data-cat="primitives" style={{ marginBottom: 40 }}>
        <h2 style={{ fontSize: 18, fontWeight: 700, margin: '0 0 2px', letterSpacing: '-0.01em' }}>
          Primitives <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--nds-text-3)' }}>· Phase 3 · Wave 1</span>
        </h2>
        <p style={{ fontSize: 13, color: 'var(--nds-text-3)', margin: '0 0 14px' }}>
          Real components from <code style={{ fontFamily: mono }}>@/design-system/primitives</code>, tokenized to the H10 spec.
        </p>
        <Card>
          <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--nds-text-3)', marginBottom: 10 }}>Button</div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
            <Button variant="primary">Primary</Button>
            <Button variant="secondary">Secondary</Button>
            <Button variant="ghost">Ghost</Button>
            <Button variant="primary" size="sm">Small</Button>
            <Button variant="secondary" size="sm">Small</Button>
            <Button variant="primary" disabled>Disabled</Button>
            <Button variant="secondary" disabled>Disabled</Button>
          </div>
          <div style={{ maxWidth: 220, marginTop: 10 }}>
            {/* `wrap`: a link whose label is data (a SKU) breaks inside its container instead of overflowing. */}
            <strong><Button asChild inline wrap variant="link"><a href="#button-wrap">A-VERY-LONG-UNBROKEN-SKU-THAT-MUST-WRAP-001</a></Button></strong>
          </div>

          <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--nds-text-3)', margin: '18px 0 10px' }}>Status pill</div>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
            <Pill tone="success">Active</Pill>
            <Pill tone="warning">Paused</Pill>
            <Pill tone="neutral">Archived</Pill>
          </div>
          <MappingStatusExample />
          <h3 className="nds-type-sm">Metadata tags · 7:1 text in both themes</h3>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--nds-space-8)', alignItems: 'center' }}>
            {(['neutral', 'info', 'success', 'warning', 'danger'] as const).map(tone => <Tag key={tone} tone={tone}>{tone}</Tag>)}
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--nds-space-8)', maxWidth: 240 }}>
            <Tag truncate title="Merchant Center (not read yet): A very long feed name that does not fit">Merchant Center (not read yet): A very long feed name that does not fit</Tag>
          </div>

          <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--nds-text-3)', margin: '18px 0 10px' }}>Program / targeting badge</div>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
            <Badge program="sp">SP</Badge>
            <Badge program="sd">SD</Badge>
            <Badge program="sb">SB</Badge>
            <Badge program="auto">A</Badge>
            <Badge program="manual">M</Badge>
          </div>
        </Card>

        <Card>
          <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--nds-text-3)', marginBottom: 10 }}>Input</div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
            <Input placeholder="Plain input" />
            <Input leadingIcon={<Search size={15} />} placeholder="Search campaigns" />
            <Input prefix="€" placeholder="0.00" style={{ flex: 'none', width: 76 }} />
            <Input suffix="%" placeholder="0" style={{ flex: 'none', width: 58 }} />
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', marginTop: 10 }}>
            <Input size="sm" placeholder="sm — 12.5px" />
            <Input size="xs" placeholder="xs — dense grid tier" />
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 18, marginTop: 14 }}>
            <Field label="Campaign name" required hint="Shown in Seller Central">
              <Input placeholder="Summer — Broad" />
            </Field>
            <Field label="Daily budget" hint="Amazon's day starts at 00:00 UTC">
              <Input prefix="€" placeholder="0.00" style={{ flex: 'none', width: 90 }} />
            </Field>
            <Field label="SKU" required error="GALE-JACKET already exists in this business." hint="Unique in this business">
              <Input defaultValue="GALE-JACKET" />
            </Field>
          </div>

          <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--nds-text-3)', margin: '18px 0 10px' }}>Select</div>
          <Select defaultValue="all">
            <option value="all">All campaigns</option>
            <option value="sp">Sponsored Products</option>
            <option value="sb">Sponsored Brands</option>
          </Select>

          <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--nds-text-3)', margin: '18px 0 10px' }}>Checkbox</div>
          <div style={{ display: 'flex', gap: 16, alignItems: 'center' }}>
            <Checkbox defaultChecked label="Checked" />
            <Checkbox label="Unchecked" />
            <Checkbox disabled label="Disabled" />
          </div>

          <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--nds-text-3)', margin: '18px 0 10px' }}>Toggle</div>
          <div style={{ display: 'flex', gap: 16, alignItems: 'center' }}>
            <Toggle checked />
            <Toggle checked={false} />
            <Toggle checked={false} disabled />
          </div>
        </Card>

        <Card>
          <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--nds-text-3)', marginBottom: 10 }}>Radio</div>
          <div style={{ display: 'flex', gap: 16, alignItems: 'center' }}>
            <Radio name="opt" defaultChecked label="Option A" />
            <Radio name="opt" label="Option B" />
            <Radio name="opt" disabled label="Disabled" />
          </div>

          <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--nds-text-3)', margin: '18px 0 10px' }}>Radio card</div>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <RadioCard name="tgt" defaultChecked selected title="Automatic" description="Amazon targets relevant searches" />
            <RadioCard name="tgt" title="Manual" description="You choose keywords & products" />
          </div>

          <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--nds-text-3)', margin: '18px 0 10px' }}>Tooltip</div>
          <Tooltip label="Helpful hint shown on hover">
            <Button size="sm">Hover me</Button>
          </Tooltip>
          <div style={{ overflow: 'hidden', padding: 'var(--nds-space-8)', marginTop: 'var(--nds-space-8)' }}>
            <Tooltip portal label="This shared tooltip layer stays above sticky headers and scroll containers.">
              <Button size="sm">Tooltip above a scrolling grid</Button>
            </Tooltip>
          </div>
          <TooltipPortalProvider disabled>
            <Tooltip label="Details are available through an explicit action instead of hover.">
              <Button size="sm">Quiet grid control</Button>
            </Tooltip>
          </TooltipPortalProvider>

          <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--nds-text-3)', margin: '18px 0 10px' }}>Spinner</div>
          <div style={{ display: 'flex', gap: 16, alignItems: 'center' }}>
            <Spinner />
            <Spinner size={22} />
          </div>

          <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--nds-text-3)', margin: '18px 0 10px' }}>Skeleton</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxWidth: 240 }}>
            <Skeleton width={200} height={12} />
            <Skeleton width={140} height={12} />
          </div>

          <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--nds-text-3)', margin: '18px 0 10px' }}>Kbd</div>
          <div style={{ display: 'flex', gap: 5, alignItems: 'center' }}>
            <Kbd>⌘</Kbd>
            <Kbd>K</Kbd>
          </div>

          <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--nds-text-3)', margin: '18px 0 10px' }}>AliasMark</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            {['Main listing', 'Winter', 'Outlet'].map((label, position) => <span key={label} style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}><AliasMark position={position} />{label}</span>)}
          </div>

          <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--nds-text-3)', margin: '18px 0 10px' }}>Divider</div>
          <Divider />

          <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--nds-text-3)', margin: '18px 0 10px' }}>Segmented control</div>
          <div style={{ display: 'flex', gap: 16, alignItems: 'center', flexWrap: 'wrap' }}>
            <SegmentedControl
              options={[
                { value: 'live', label: 'Live' },
                { value: 'official', label: 'Official' },
              ]}
              value={segVal}
              onChange={setSegVal}
            />
            <SegmentedControl
              size="sm"
              options={[
                { value: 'live', label: 'List' },
                { value: 'official', label: 'Board' },
                { value: 'cal', label: 'Calendar' },
              ]}
              value={segVal === 'cal' ? 'cal' : segVal}
              onChange={setSegVal}
            />
            <SegmentedControl
              disabled
              options={[
                { value: 'live', label: 'On' },
                { value: 'official', label: 'Off' },
              ]}
              value="live"
              onChange={() => {}}
            />
          </div>
        </Card>
      </section>

      <section data-cat="feedback" style={{ marginBottom: 40 }}>
        <h2 style={{ fontSize: 18, fontWeight: 700, margin: '0 0 2px', letterSpacing: '-0.01em' }}>
          Banner · Stepper · FileDropzone <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--nds-text-3)' }}>· Phase 4 · Wave 6</span>
        </h2>
        <p style={{ fontSize: 13, color: 'var(--nds-text-3)', margin: '0 0 14px' }}>
          Inline status callouts, a multi-step progress indicator, and a generic file picker.
        </p>
        <DSCard padded elevated>
          <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--nds-text-3)', marginBottom: 10 }}>Banner</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <Banner variant="info" title="Sandbox mode" action={<Button size="sm">Learn more</Button>} onDismiss={() => {}}>
              Changes here won&apos;t push to live marketplaces until you publish.
            </Banner>
            <Banner variant="success" title="All channels in sync">Amazon, eBay and Shopify reflect the latest catalogue.</Banner>
            <Banner variant="warning" title="2 listings missing images">Add a main image before these can go live.</Banner>
            <Banner variant="error" title="Publish failed — rate limited" action={<Button size="sm">Retry</Button>}>
              Amazon throttled the feed. We&apos;ll back off and retry automatically.
            </Banner>
          </div>

          <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--nds-text-3)', margin: '18px 0 10px' }}>Stepper</div>
          <Stepper
            current={2}
            steps={[
              { key: 'details', label: 'Details' },
              { key: 'pricing', label: 'Pricing' },
              { key: 'images', label: 'Images' },
              { key: 'review', label: 'Review' },
              { key: 'publish', label: 'Publish' },
            ]}
          />

          <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--nds-text-3)', margin: '18px 0 10px' }}>PressableRow</div>
          <div data-testid="prow-story" style={{ display: 'flex', flexDirection: 'column', gap: 8, maxWidth: 520 }}>
            <PressableRow
              label="Open the September restock plan"
              onClick={() => setProwLog('row opened')}
              actions={
                <>
                  <input
                    aria-label="Include in export"
                    type="checkbox"
                    onChange={(e) => setProwLog(`checkbox → ${e.target.checked}`)}
                  />
                  <Button size="sm" variant="ghost" onClick={() => setProwLog('nested button')}>
                    Edit
                  </Button>
                </>
              }
            >
              <span>12 SKUs</span>
            </PressableRow>
            <PressableRow
              label="Only show out of stock"
              active={prowActive}
              onClick={() => { setProwActive((v) => !v); setProwLog('toggled') }}
            />
            <PressableRow label="Disabled row" disabled onClick={() => setProwLog('should never fire')} />
            {/* hub #657 — the three states PES.4's rows need. Each maps to a DIFFERENT aria
                property, and supplying two throws in dev. */}
            <PressableRow
              label="Channel overrides"
              expanded={prowExpanded}
              onClick={() => { setProwExpanded((v) => !v); setProwLog('disclosure toggled') }}
            />
            <PressableRow
              label="Amazon UK"
              current
              onClick={() => setProwLog('current row')}
            />
            <PressableRow
              label="Xavia"
              description="inherited value; activate to pin an override"
              onClick={() => setProwLog('ghost row')}
            />
            {/* The spec reads this line; it is how "the nested control did not activate the row"
                is asserted from outside the component. */}
            <div data-testid="prow-log" style={{ fontSize: 'var(--nds-font-size-xs)', color: 'var(--nds-text-3)' }}>
              last: {prowLog || '(nothing yet)'}
            </div>
          </div>

          <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--nds-text-3)', margin: '18px 0 10px' }}>FileDropzone</div>
          <div style={{ maxWidth: 420 }}>
            <FileDropzone accept=".csv,.tsv,.xlsx,.xls,.json" maxBytes={10 * 1024 * 1024} onFiles={() => {}} />
          </div>

          <div style={{ display: 'grid', gap: 'var(--nds-space-12)', marginTop: 'var(--nds-space-18)' }}>
            <PresenceExample />
            <Disclosure summary="Disclosure · supporting details">
              Content stays hidden until requested. Use Tab, then Enter or Space to expand it.
            </Disclosure>
            <Disclosure summary="Disclosure · initially open" open>
              <Field label="Optional reference" hint="Controls belong in the disclosure body.">
                <Input placeholder="Reference" />
              </Field>
            </Disclosure>
          </div>

          <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--nds-text-3)', margin: '18px 0 10px' }}>ImageUpload</div>
          <div style={{ maxWidth: 180 }}>
            <ImageUpload value={null} onChange={() => {}} onUpload={demoUpload} />
          </div>
        </DSCard>
      </section>

      <section data-cat="components" style={{ marginBottom: 40 }}>
        <h2 style={{ fontSize: 18, fontWeight: 700, margin: '0 0 2px', letterSpacing: '-0.01em' }}>
          Components <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--nds-text-3)' }}>· Phase 4 · Wave 1</span>
        </h2>
        <p style={{ fontSize: 13, color: 'var(--nds-text-3)', margin: '0 0 14px' }}>
          Composite components from <code style={{ fontFamily: mono }}>@/design-system/components</code>.
        </p>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 14, marginBottom: 14 }}>
          <DSCard header="Card with header" headerAction={<Button size="sm">Action</Button>}>
            <div style={{ fontSize: 13, color: 'var(--nds-text-2)' }}>Bordered surface with a header row and a padded body.</div>
          </DSCard>
          <DSCard header="Card with a long sub-line" description="lx-editor-0a1b2c3d4e5f60718293a4b5@example.test · Operations Manager" headerAction={<Button size="sm">Manage access</Button>}>
            <div style={{ fontSize: 13, color: 'var(--nds-text-2)' }}>A long word in the head breaks at the card&apos;s edge; under 600 px the action moves under the text.</div>
          </DSCard>
          <DSCard header="Card without a body" description="A list row: title, sub-line and an action; the card ends at its head." headerAction={<Button size="sm">Action</Button>} style={{ alignSelf: 'start' }} />
          <DSCard padded elevated>
            <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 4 }}>Padded + elevated</div>
            <div style={{ fontSize: 13, color: 'var(--nds-text-2)' }}>A plain padded card with the resting shadow.</div>
          </DSCard>
          <DSCard>
            <EmptyState
              icon={<Inbox size={20} />}
              title="No campaigns yet"
              description="Create your first campaign to start advertising."
              action={
                <Button variant="primary" size="sm">
                  New campaign
                </Button>
              }
            />
          </DSCard>
        </div>
        <DSCard padded elevated>
          <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--nds-text-3)', marginBottom: 10 }}>Tabs</div>
          <Tabs
            tabs={[
              { id: 'overview', label: 'Overview' },
              { id: 'targeting', label: 'Targeting' },
              { id: 'history', label: 'History' },
            ]}
            active={tab}
            onChange={setTab}
          />

          <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--nds-text-3)', margin: '18px 0 10px' }}>Scrolling tabs — the scrollbar's band</div>
          <ScrollingTabsExample />

          <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--nds-text-3)', margin: '18px 0 10px' }}>Link tabs — real links, the active tab from the route</div>
          <LinkTabsExample />

          <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--nds-text-3)', margin: '18px 0 10px' }}>Pagination</div>
          <Pagination page={pg} pageCount={12} onPage={setPg} />

          <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--nds-text-3)', margin: '18px 0 10px' }}>Date and time</div>
          <DateTimeFieldExample />

          <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--nds-text-3)', margin: '18px 0 10px' }}>Detail popover</div>
          <DetailPopoverExample />

          <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--nds-text-3)', margin: '18px 0 10px' }}>Countdown</div>
          <CountdownExample />

          <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--nds-text-3)', margin: '18px 0 10px' }}>Progress</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10, maxWidth: 320 }}>
          <ProgressBar value={64} />
            <ProgressBar indeterminate />
          </div>
          <div style={{ marginTop: 12 }}><ProgressExample /></div>

          <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--nds-text-3)', margin: '18px 0 10px' }}>Publish status</div>
          <PublishStatusExample />

          <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--nds-text-3)', margin: '18px 0 10px' }}>Status and Action columns</div>
          <SellingStatusExample />

          <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--nds-text-3)', margin: '18px 0 10px' }}>Sheet footer start slot · unsaved rows</div>
          <SheetFooterStartExample />

          <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--nds-text-3)', margin: '18px 0 10px' }}>Product sheet surface · studio and Bulk operations</div>
          <SheetSurfaceExample />

          <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--nds-text-3)', margin: '18px 0 10px' }}>Product sheet · family pager</div>
          <SheetFamilyPagerExample />
          <div style={{ marginTop: 18, color: 'var(--nds-text)', fontWeight: 600 }}>Value sources · compact container</div>
          <div style={{ marginTop: 8, display: 'flex', flexWrap: 'wrap', gap: '4px 16px', maxWidth: 320 }} aria-label="Value source indicators">
            <SourceIndicator showLabel kind="master" label="Follows Shared" description="Uses the resolved Shared value through the channel mapping" />
            <SourceIndicator showLabel quiet kind="master" label="Follows Shared · quiet" description="A routine source on a dense sheet: muted, never hidden" />
            <SourceIndicator showLabel kind="override" label="Listing override" description="This listing stores its own value" />
            <SourceIndicator showLabel kind="pending" label="Waits for Publish" description="Saved in Nexus; sent to the channel when you publish" />
            <SourceIndicator showLabel kind="rule" label="Mapping rule" description="Calculated by the configured rule" />
            <SourceIndicator showLabel kind="default" label="Channel default" description="Supplied by a configured default" />
            <SourceIndicator showLabel kind="missing" label="No mapping" description="No source has been configured" />
            <SourceIndicator showLabel kind="warning" label="Formula needs attention" description="The supplied value is not allowed for Status." tooltip="The supplied value is not allowed for Status." />
          </div>
        </DSCard>

        <DSCard padded elevated>
          <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--nds-text-3)', marginBottom: 10 }}>Overlays</div>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
            <Button variant="primary" onClick={() => setModalOpen(true)}>
              Open modal
            </Button>
            <Button onClick={() => setDrawerOpen(true)}>Open drawer</Button>
            <Menu
              label="Actions ▾"
              items={[
                { id: 'edit', label: 'Edit' },
                { id: 'dup', label: 'Duplicate' },
                { id: 'arch', label: 'Archive', disabled: true },
              ]}
            />
            {/* 2026-09-27 — section headings and an on/off item (`heading`, `checked`). */}
            <Menu
              label="Rows ▾"
              items={[
                { id: 'h-rows', label: 'Show', heading: true },
                { id: 'all', label: 'All rows ✓' },
                { id: 'missing', label: 'Missing required · 168 cells' },
                { id: 'sep', separator: true },
                { id: 'narrow', label: 'Only columns with matches', checked: true },
              ]}
            />
          </div>
        </DSCard>

        <DSCard padded elevated>
          <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--nds-text-3)', marginBottom: 10 }}>Multi-select</div>
          <MultiSelect
            options={[
              { value: 'sp', label: 'Sponsored Products' },
              { value: 'sb', label: 'Sponsored Brands' },
              { value: 'sd', label: 'Sponsored Display' },
            ]}
            value={msVal}
            onChange={setMsVal}
          />

          <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--nds-text-3)', margin: '18px 0 10px' }}>Combobox</div>
          <Combobox
            options={[
              { value: 'it', label: 'Amazon Italy' },
              { value: 'de', label: 'Amazon Germany' },
              { value: 'fr', label: 'Amazon France' },
              { value: 'es', label: 'Amazon Spain' },
            ]}
            value={comboVal}
            onChange={setComboVal}
            placeholder="Search marketplace…"
          />

          <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--nds-text-3)', margin: '18px 0 10px' }}>Toast</div>
          <ToastDemo />
        </DSCard>

        <DSCard padded elevated>
          <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--nds-text-3)', marginBottom: 10 }}>Metric strip</div>
          <MetricStrip
            metrics={[
              { label: 'Spend', value: '€1,284', delta: { value: '▲ 12%', positive: true } },
              { label: 'Sales', value: '€8,640', delta: { value: '▲ 9%', positive: true } },
              { label: 'ACOS', value: '14.9%', delta: { value: '▼ 1.3pt', positive: true } },
              { label: 'Orders', value: '212', delta: { value: '▼ 3%', positive: false } },
            ]}
          />
          <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--nds-text-3)', margin: '14px 0 8px' }}>Compact — a band of doors (size=&quot;sm&quot;)</div>
          <CompactMetricStripDemo />

          <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--nds-text-3)', margin: '18px 0 10px' }}>Date range</div>
          <DateRangePicker value={dateRange} onChange={setDateRange} />

          <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--nds-text-3)', margin: '18px 0 10px' }}>Hover card</div>
          <HoverCard
            rows={[
              ['Campaign', 'Sponsored Products · Auto'],
              ['Created', '12 Mar 2026'],
              ['Ad groups', '3'],
              ['Spend', '€1,284'],
            ]}
            delay={300}
          >
            <span style={{ color: 'var(--nds-primary)', fontWeight: 600, borderBottom: '1px dashed var(--nds-primary-ghost-border)' }}>Hover for details</span>
          </HoverCard>
        </DSCard>

        <Modal
          open={modalOpen}
          onClose={() => setModalOpen(false)}
          title="Create ad group"
          subtitle="Name it and set a default bid."
          footer={
            <>
              <Button onClick={() => setModalOpen(false)}>Cancel</Button>
              <Button variant="primary" onClick={() => setModalOpen(false)}>
                Create
              </Button>
            </>
          }
        >
          Modal body — forms, settings, confirmations. Esc or the backdrop closes it.
        </Modal>

        <Drawer
          open={drawerOpen}
          onClose={() => setDrawerOpen(false)}
          title="Campaign details"
          footer={
            <Button variant="primary" onClick={() => setDrawerOpen(false)}>
              Done
            </Button>
          }
        >
          Drawer body — a right-side slide-over for details, filters, or editing.
        </Drawer>
      </section>

      <section data-cat="charts" style={{ marginBottom: 40 }}>
        <h2 style={{ fontSize: 18, fontWeight: 700, margin: '0 0 2px', letterSpacing: '-0.01em' }}>
          Charts <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--nds-text-3)' }}>· Phase 4 · Wave 5</span>
        </h2>
        <p style={{ fontSize: 13, color: 'var(--nds-text-3)', margin: '0 0 14px' }}>
          Recharts dual-axis graph + intensity heatmap, tokenized.
        </p>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <DSCard padded elevated>
            <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--nds-text-3)', marginBottom: 10 }}>Performance · dual-axis</div>
            <PerformanceGraph
              data={CHART_DATA}
              xKey="day"
              left={{ key: 'spend', label: 'Spend', axisLabel: 'Spend (EUR)', color: palette.blue[900], axis: 'left', format: (v) => `€${v}` }}
              right={{ key: 'sales', label: 'Sales', axisLabel: 'Sales (EUR)', color: palette.blue[600], axis: 'right', format: (v) => `€${v}` }}
            />
          </DSCard>
          <DSCard padded elevated>
            <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--nds-text-3)', marginBottom: 10 }}>Heatmap · dayparting</div>
            <Heatmap data={HEAT_DATA} rowLabels={DAYS} colLabels={HOURS} format={(v) => `${v}`} />
          </DSCard>
        </div>
        <VizPartsExample />
      </section>

      <section data-cat="grid" style={{ marginBottom: 40 }}>
        <h2 style={{ fontSize: 18, fontWeight: 700, margin: '0 0 2px', letterSpacing: '-0.01em' }}>
          Grid <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--nds-text-3)' }}>· GDS · the one grid</span>
        </h2>
        <p style={{ fontSize: 13, color: 'var(--nds-text-3)', margin: '0 0 14px' }}>
          <code>NexusGrid</code> on AG Grid Enterprise: the DS theme from <code>tokens/grid.ts</code>, three densities, the cell library
          (a null is a dash, a measured zero is not), presets, a toolbar and a pager. Every scenario is rendered and measured in{' '}
          <a href="/design/grid-lab?tab=gds">/design/grid-lab → GDS scenarios</a>; the spec is <code>design-system/docs/GRID.md</code>.
        </p>
        <FormulaEditorExample />
        <SlotListEditorExample />
        <MetafieldValueExample />
        <EmptyCellsExample />
        <GridViewsMenuExample />
        <ChangeValueExample />
        <GridRowVerbsExample />
        <TableRowsExample />
        <FamilyFooterFrameExample />
        <OutboundGridPartsExample />
        <SwitchColumnExample />
        <ModeColumnExample />
        <BidPartsExample />
        <HarvestPartsExample />
        <NegativesPartsExample />
        <SizeGridExample />
        <VizExtensionsExample />
        <NextStepHeroExample />

        <GridCard toolbar={<GridToolbar count={<><b>{GDS_ROWS.length}</b> campaigns</>} />}>
          <NexusGrid<GdsRow> density="cozy" domLayout="autoHeight" rowData={GDS_ROWS} getRowId={GDS_ROW_ID} columnDefs={GDS_COLS} rowSelection={gdsSelection} selectionColumnDef={GDS_SELECTION_COLUMN} pinnedBottomRowData={GDS_TOTALS} />
        </GridCard>
      </section>

      <section data-cat="datagrid" style={{ marginBottom: 40 }}>
        <h2 style={{ fontSize: 18, fontWeight: 700, margin: '0 0 2px', letterSpacing: '-0.01em' }}>
          DataGrid <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--nds-text-3)' }}>· the DataGrid props on NexusGrid (<code>grid/datagrid</code>)</span>
        </h2>
        <p style={{ fontSize: 13, color: 'var(--nds-text-3)', margin: '0 0 14px' }}>
          The universal grid — sortable headers, row selection, a pinned Campaign column, and a sticky totals row.
        </p>
        <DataGrid
          columns={GRID_COLS}
          rows={GRID_ROWS}
          rowKey={(r) => r.id}
          selectable
          selected={gridSel}
          onSelectedChange={setGridSel}
          showTotals
          initialSort={{ key: 'spend', dir: 'desc' }}
        />
      </section>

      <section data-cat="patterns" style={{ marginBottom: 40 }}>
        <h2 style={{ fontSize: 18, fontWeight: 700, margin: '0 0 2px', letterSpacing: '-0.01em' }}>
          Patterns <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--nds-text-3)' }}>· Phase 5 · Wave 1</span>
        </h2>
        <p style={{ fontSize: 13, color: 'var(--nds-text-3)', margin: '0 0 14px' }}>
          Page-level organisms — the app shell + headers that every section adopts.
        </p>

        <AppRailExample />
        <h3>WorkspaceSubheader · collapsible secondary navigation</h3>
        <WorkspaceSubheaderExample />
        <BreadcrumbsExample />
        <AreaFrameExample />
        <RecordListExample />
        <ChangeReviewExample />
        <FileRowExample />
        <JobProgressExample />
        <DownloadExample />
        <OrderedListExample />
        <AsyncListboxExample />
        <MediaGalleryExample />
        <MediaPickersExample />
        <ShopifyOptionsExample />
        <EmbeddedDrawerExample />
        <DrawerFooterExample />
        <TickBoxesExample />
        <ControlOptionsExample />
        <StepUpModalExample />
        <ReviewChangesModalExample />
        <DetailModalExample />
        <ReviewPartsExample />
        <BottomBarExample /><BrandingExample /><PdfViewerExample /><QrCodeExample />

        <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--nds-text-3)', marginBottom: 10 }}>PageHeader</div>
        <DSCard padded elevated>
          <PageHeader
            eyebrow="Campaigns"
            title="Ad Manager"
            subtitle="212 active campaigns across 4 marketplaces"
            actions={
              <>
                <Button>Export</Button>
                <Button variant="primary">New campaign</Button>
              </>
            }
          />
        </DSCard>

        <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--nds-text-3)', margin: '18px 0 10px' }}>DetailHeader</div>
        <DSCard padded elevated>
          <DetailHeader
            backLabel="Back to Ad Manager"
            onBack={() => {}}
            badge={<Badge program="auto">A</Badge>}
            title="Helmets · Auto"
            actions={<Button variant="primary">Edit</Button>}
          />
        </DSCard>

        <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--nds-text-3)', margin: '18px 0 10px' }}>
          DetailHeader <span style={{ textTransform: 'none', fontWeight: 500 }}>· dense — a page BAND, not a section head</span>
        </div>
        <DSCard elevated>
          <DetailHeader
            dense
            backLabel="Products"
            onBack={() => {}}
            title="GALE Pro Racing Suit"
            meta={
              <>
                <span style={{ fontFamily: 'var(--nds-font-mono)' }}>GALE-KAN-PRO</span>
                <Pill tone="success" dot>Active</Pill>
              </>
            }
            status="Saved 12:41"
            actions={<Button variant="primary">Publish</Button>}
          />
        </DSCard>

        <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--nds-text-3)', margin: '18px 0 10px' }}>
          DetailHeader <span style={{ textTransform: 'none', fontWeight: 500 }}>· dense with tabs — an area&apos;s pages in the band itself</span>
        </div>
        <DSCard elevated>
          <DetailHeader
            dense
            title="Orders"
            tabs={<Tabs ariaLabel="Orders pages" active="needs" onChange={() => {}} tabs={[{ id: 'needs', label: 'Needs you', count: 9 }, { id: 'all', label: 'All orders' }, { id: 'buyers', label: 'Buyers' }]} />}
            status="Updated 09:11"
            actions={<Button variant="primary">Print 13 labels</Button>}
          />
        </DSCard>

        <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--nds-text-3)', margin: '18px 0 10px' }}>
          ScopeBar <span style={{ textTransform: 'none', fontWeight: 500 }}>· which LAYER of a record you are editing — not a filter bar</span>
        </div>
        <DSCard elevated>
          <ScopeBar
            label="Scope"
            active={scope}
            onChange={setScope}
            items={[
              { id: 'master', label: 'Shared', readiness: { pct: 96, state: 'ready' } },
              { id: 'AMAZON', label: 'Amazon', readiness: { pct: 92, state: 'warn' } },
              { id: 'EBAY', label: 'eBay', readiness: { pct: 71, state: 'blocked', note: 'Missing: EAN, country of origin.' } },
              { id: 'SHOPIFY', label: 'Shopify', readiness: { pct: null, state: 'absent', note: 'Not scored for this product type.' } },
              { id: 'ETSY', label: 'Etsy', disabled: true, disabledReason: 'Etsy is not configured for this market.' },
            ]}
            onAdd={() => {}}
            addLabel="Add a listing alias"
            right={<Button size="sm">IT · Italy</Button>}
          />
        </DSCard>
        <DSCard elevated>
          <ScopeBar variant="menu" label="Editing" active={scope} onChange={setScope}
            items={[
              { id: 'master', label: 'Shared product', readiness: { pct: null, state: 'blocked', summary: 'See each channel', note: 'Worst channel: eBay — Blocked.' } },
              { id: 'AMAZON', label: 'Amazon', readiness: { pct: 92, state: 'warn' } },
              { id: 'EBAY', label: 'eBay', readiness: { pct: 71, state: 'blocked', note: 'Missing: EAN, country of origin.' } },
              { id: 'ETSY', label: 'Etsy', disabled: true, disabledReason: 'Etsy is not configured for this market.' },
            ]}
            right={<MultiSelect size="sm" width="auto" minSelected={1} ariaLabel="Content languages" value={['it', 'de']} onChange={() => {}}
              options={[{ value: 'it', label: 'Italian' }, { value: 'de', label: 'German' }, { value: 'fr', label: 'French' }]}
              formatLabel={(v) => (v.length > 1 ? `Italian +${v.length - 1}` : 'Italian')} />}
          />
        </DSCard>
        {/* `detail` (opt-in): the words have room, and a card says why the dot has its colour, with one action. */}
        <DSCard elevated>
          <ScopeBar variant="menu" label="Editing" active={scope} onChange={setScope}
            items={[
              { id: 'master', label: 'Shared product', readiness: { pct: null, state: 'absent', summary: 'Each channel has its own dot', detail: { headline: 'Each channel has its own dot.' } } },
              { id: 'AMAZON', label: 'Amazon · IT', readiness: { pct: null, state: 'ready', summary: 'Ready', detail: { headline: 'All 21 products can go out.' } } },
              { id: 'EBAY', label: 'eBay · IT', readiness: { pct: null, state: 'blocked', summary: '1 of 21 products blocked: Brand is required by eBay Italy',
                detail: { headline: '1 of 21 products cannot go out.', items: [{ id: '1', title: 'DEMO-JACKET-3XL', text: 'Brand is empty. eBay Italy requires it.' }], notes: ['The other 20 have no blocking problem.'],
                  action: { label: 'Show the row', onSelect: () => {} } } } },
              { id: 'SHOPIFY', label: 'Shopify', readiness: { pct: null, state: 'absent', summary: 'Not listed yet', detail: { headline: 'Not listed on Shopify yet.', notes: ['Still to fill: Title, Description.'] } } },
            ]}
          />
        </DSCard>

        <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--nds-text-3)', margin: '18px 0 10px' }}>
          AppShell <span style={{ textTransform: 'none', fontWeight: 500 }}>· hover the rail to expand</span>
        </div>
        <div style={{ height: 360, border: '1px solid var(--nds-border)', borderRadius: 12, overflow: 'hidden', position: 'relative' }}>
          <AppShell
            brand={{ mark: 'N', name: 'Nexus Ads' }}
            nav={[
              { id: 'home', label: 'Dashboard', icon: <Home size={20} />, active: true },
              { id: 'camp', label: 'Campaigns', icon: <Megaphone size={20} />, badge: 3 },
              {
                id: 'rep',
                label: 'Reporting',
                icon: <BarChart3 size={20} />,
                defaultOpen: true,
                items: [
                  { id: 'rep-overview', label: 'Overview' },
                  { id: 'rep-brand', label: 'Brand metrics', active: true },
                  { id: 'rep-amc', label: 'AMC audiences' },
                ],
              },
              { id: 'set', label: 'Settings', icon: <Settings size={20} /> },
            ]}
            footer="v2.0 · Nexus DS"
          >
            <PageHeader
              eyebrow="Campaigns"
              title="Ad Manager"
              subtitle="The rail collapses to icons; hover to expand it."
              actions={<Button variant="primary" size="sm">New</Button>}
            />
            <div style={{ fontSize: 13, color: 'var(--nds-text-2)' }}>Main content scrolls independently of the rail.</div>
          </AppShell>
        </div>
      </section>

      <section data-cat="filters" style={{ marginBottom: 40 }}>
        <h2 style={{ fontSize: 18, fontWeight: 700, margin: '0 0 2px', letterSpacing: '-0.01em' }}>
          Filters &amp; action bars <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--nds-text-3)' }}>· Phase 5 · Wave 2</span>
        </h2>
        <p style={{ fontSize: 13, color: 'var(--nds-text-3)', margin: '0 0 14px' }}>
          The grid-adjacent patterns — a collapsible filter panel and the sticky selection / edit bars.
        </p>

        <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--nds-text-3)', marginBottom: 10 }}>FilterPanel</div>
        <FilterPanel
          presets={
            <>
              <Button size="sm">All</Button>
              <Button size="sm">Active</Button>
              <Button size="sm">Paused</Button>
            </>
          }
          onReset={() => {}}
          onApply={() => {}}
          footerExtra={<Button>Save to library</Button>}
        >
          <FilterField label="Campaign type">
            <MultiSelect
              options={[
                { value: 'sp', label: 'Sponsored Products' },
                { value: 'sb', label: 'Sponsored Brands' },
                { value: 'sd', label: 'Sponsored Display' },
              ]}
              value={msVal}
              onChange={setMsVal}
            />
          </FilterField>
          <FilterField label="Marketplace">
            <Combobox
              options={[
                { value: 'it', label: 'Amazon Italy' },
                { value: 'de', label: 'Amazon Germany' },
                { value: 'fr', label: 'Amazon France' },
                { value: 'es', label: 'Amazon Spain' },
              ]}
              value={comboVal}
              onChange={setComboVal}
              placeholder="Search…"
            />
          </FilterField>
          <FilterField label="Status">
            <Select defaultValue="all">
              <option value="all">All</option>
              <option value="active">Active</option>
              <option value="paused">Paused</option>
            </Select>
          </FilterField>
          <FilterField label="Min spend">
            <Input prefix="€" placeholder="0" />
          </FilterField>
          <FilterField label="Max ACOS">
            <Input suffix="%" placeholder="100" />
          </FilterField>
        </FilterPanel>

        <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--nds-text-3)', margin: '18px 0 10px' }}>
          FilterBar <span style={{ textTransform: 'none', fontWeight: 500 }}>· config-driven (pass `dimensions`); the grid-workspace bar · Hide it: the header says what filters and offers Clear</span>
        </div>
        <FilterBarDemo />

        <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--nds-text-3)', margin: '18px 0 10px' }}>
          MultiSelect groups, FilterBar head control <span style={{ textTransform: 'none', fontWeight: 500 }}>· option `group` · `headEnd` · `count` in words</span>
        </div>
        <FilterGroupsExample />

        <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--nds-text-3)', margin: '18px 0 10px' }}>
          GridToolbar <span style={{ textTransform: 'none', fontWeight: 500 }}>· seated in `.nds-gridcard` above a grid</span>
        </div>
        <div className="nds-gridcard">
          <GridToolbar
            count={<>Viewing <b>1–16</b> of 16 products</>}
            right={
              <>
                <Button size="sm"><Settings2 size={13} /> Customise</Button>
                <Button size="sm"><Download size={13} /> Export</Button>
                <Button size="sm" variant="primary">+ New product</Button>
              </>
            }
          />
          <div style={{ padding: 24, fontSize: 13, color: 'var(--nds-text-3)', textAlign: 'center' }}>DataGrid renders here (borderless inside the card).</div>
        </div>

        <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--nds-text-3)', margin: '18px 0 10px' }}>BulkActionBar</div>
        <BulkActionBar count={3} onClear={() => {}}>
          <Button size="sm">Set status</Button>
          <Button size="sm">Adjust bids</Button>
          <Button size="sm" variant="primary">
            Apply to 3
          </Button>
        </BulkActionBar>

        <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--nds-text-3)', margin: '18px 0 10px' }}>EditModeBar</div>
        <EditModeBar count={2} onDiscard={() => {}} onApply={() => {}} />
      </section>

      <section data-cat="builders" style={{ marginBottom: 40 }}>
        <h2 style={{ fontSize: 18, fontWeight: 700, margin: '0 0 2px', letterSpacing: '-0.01em' }}>
          Builder &amp; ColumnCustomizer <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--nds-text-3)' }}>· Phase 5 · finale</span>
        </h2>
        <p style={{ fontSize: 13, color: 'var(--nds-text-3)', margin: '0 0 14px' }}>
          Full-screen wizard with a scroll-spy nav, and the column visibility/reorder modal.
        </p>
        <DSCard padded elevated>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <Button variant="primary" onClick={() => setBuilderOpen(true)}>
              Open builder
            </Button>
            <Button onClick={() => setColCustOpen(true)}>Customize columns</Button>
          </div>
        </DSCard>

        <Builder
          open={builderOpen}
          onClose={() => setBuilderOpen(false)}
          title="Create rule"
          primaryLabel="Create rule"
          onPrimary={() => setBuilderOpen(false)}
          sections={[
            { id: 'name', label: 'Rule name', title: 'Rule name', content: <Input placeholder="e.g. Pause high-ACOS keywords" /> },
            {
              id: 'setup',
              label: 'Setup',
              title: 'Setup',
              content: (
                <Select defaultValue="sp">
                  <option value="sp">Sponsored Products</option>
                  <option value="sb">Sponsored Brands</option>
                </Select>
              ),
            },
            { id: 'criteria', label: 'Criteria', title: 'Criteria', content: <div style={{ fontSize: 13, color: 'var(--nds-text-2)' }}>IF ACOS &gt; 30% over the last 14 days…</div> },
            { id: 'action', label: 'Action', title: 'Action', content: <div style={{ fontSize: 13, color: 'var(--nds-text-2)' }}>THEN lower the bid by 15%.</div> },
            { id: 'review', label: 'Review', title: 'Review', content: <div style={{ fontSize: 13, color: 'var(--nds-text-2)' }}>Confirm and create the rule.</div> },
          ]}
        />
        <ColumnCustomizer open={colCustOpen} onClose={() => setColCustOpen(false)} columns={colCustCols} onApply={setColCustCols} />

        <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--nds-text-3)', margin: '18px 0 10px' }}>
          PreferencesModal <span style={{ textTransform: 'none', fontWeight: 500 }}>· grouped columns · bulk visibility and pins · keyboard reorder</span>
        </div>
        <PreferencesModalDemo />
      </section>

      <Section title="ToolbarButton" desc="Square 28×28 toolbar button with DS Tooltip + Kbd shortcut chip, badge, and pressed state. Use ToolbarDivider to separate button groups.">
        <Card>
          <div style={{ display: 'flex', alignItems: 'center', gap: 4, padding: '4px 0' }}>
            <ToolbarButton icon={<Filter size={14} />} label="Filter" description="Filter rows by condition" shortcut="⌘K" />
            <ToolbarButton icon={<Download size={14} />} label="Export" description="Download as CSV or XLSX" />
            <ToolbarDivider />
            <ToolbarButton icon={<Trash2 size={14} />} label="Delete" description="Delete selected rows" active />
            <ToolbarDivider />
            <ToolbarButton icon={<Columns size={14} />} label="Columns" description="Show, hide and reorder columns" shortcut="⌘G" badge={3} />
            <ToolbarButton icon={<Trash2 size={14} />} label="Disabled" description="Cannot do this right now" disabled />
          </div>
        </Card>
      </Section>

      <section data-cat="variants" style={{ marginBottom: 40 }}>
        <h2 style={{ fontSize: 18, fontWeight: 700, margin: '0 0 2px', letterSpacing: '-0.01em' }}>
          Variants page <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--nds-text-3)' }}>· VP.5 · the three pieces</span>
        </h2>
        <p style={{ fontSize: 13, color: 'var(--nds-text-3)', margin: '0 0 14px' }}>
          <code>AxisChip</code> and <code>MappingChip</code> are the 28px chips the Variants page&rsquo;s two 40px bands are built
          from; <code>ProjectionCell</code> is one variant row against one channel coordinate. Every tone below is read from{' '}
          <code>readinessMeta()</code> through <code>projectionMeta()</code> — the table declares which readiness state each word
          borrows its colour from, and nothing here picks a colour. Spec{' '}
          <code>docs/2026-09-11-variants-page-spec.md</code> §3.1, §3.3, §4.1.
        </p>

        <h3 style={{ fontSize: 13, fontWeight: 700, margin: '0 0 8px' }}>Family band · AxisChip</h3>
        <div className="nds-pageband" style={{ marginBottom: 14 }}>
          <span className="nds-pageband-label">Axes</span>
          <div className="nds-pageband-main">
            <AxisChip label="Colore" count="2 values" dragHandleProps={{ draggable: true }} />
            <span style={{ fontSize: 'var(--nds-font-size-sm-plus)', color: 'var(--nds-text-3)' }}>×</span>
            <AxisChip label="Taglia" count="10 values" dragHandleProps={{ draggable: true }} />
            <AxisChip label="Materiale" count="1 value" pressed />
            <AxisChip label="Stagione" count="4 values" grip={false} />
            <span className="nds-pageband-divider" />
            <span className="nds-pageband-note"><b>20</b> of 20 combinations exist · <b>0</b> missing</span>
          </div>
        </div>

        <h3 style={{ fontSize: 13, fontWeight: 700, margin: '0 0 8px' }}>Mapping band · MappingChip</h3>
        <div className="nds-pageband" style={{ marginBottom: 14 }}>
          <span className="nds-pageband-label">Mapping</span>
          <div className="nds-pageband-main">
            <MappingChip from="Colore" to="Colore" title="eBay specific" />
            <MappingChip from="Taglia" to="Size" title="eBay specific" />
            <MappingChip from="Materiale" title="Not mapped to an eBay specific yet" />
            <span className="nds-pageband-divider" />
            <span className="nds-pageband-note">One listing · <b>19</b> of 20 variants included · 20 of 250 allowed</span>
          </div>
        </div>

        <h3 style={{ fontSize: 13, fontWeight: 700, margin: '0 0 8px' }}>Projection cells · every state, and where its tone comes from</h3>
        <div style={{ border: '1px solid var(--nds-border-subtle)', borderRadius: 'var(--nds-radius-lg)', overflow: 'hidden' }}>
          {PROJECTION_STATES.map((state, i) => {
            const meta = projectionMeta(state)
            return (
              <div key={state} style={{ display: 'flex', alignItems: 'center', height: 36, padding: '0 9px', gap: 6, fontSize: 'var(--nds-font-size-base)', fontWeight: 500, background: 'var(--nds-surface)', borderTop: i ? '1px solid var(--nds-border-subtle)' : undefined }}>
                <div style={{ width: 220, flex: 'none' }}>
                  <ProjectionCell
                    {...projectionSpecimen({
                      value: state !== 'excluded',
                      facts: () => ({ state }),
                      onToggle: () => {},
                    })}
                  />
                </div>
                <code style={{ fontSize: 'var(--nds-font-size-xs)', color: 'var(--nds-text-3)' }}>{state}</code>
                <span style={{ marginLeft: 'auto', fontSize: 'var(--nds-font-size-xs)', color: 'var(--nds-text-2)' }}>
                  tone {meta.tone} {meta.from ? `← readinessMeta(${meta.from.split(':')[1]}, ${meta.from.split(':')[0]})` : '· paints no status colour'}
                </span>
              </div>
            )
          })}
          <div style={{ display: 'flex', alignItems: 'center', height: 36, padding: '0 9px', gap: 6, fontSize: 'var(--nds-font-size-base)', fontWeight: 500, background: 'var(--nds-surface)', borderTop: '1px solid var(--nds-border-subtle)' }}>
            <div style={{ width: 220, flex: 'none' }}>
              <ProjectionCell {...projectionSpecimen({ value: null, facts: () => ({ detail: '115703481922', note: '1 listing' }) })} />
            </div>
            <code style={{ fontSize: 'var(--nds-font-size-xs)', color: 'var(--nds-text-3)' }}>parent row</code>
            <span style={{ marginLeft: 'auto', fontSize: 'var(--nds-font-size-xs)', color: 'var(--nds-text-2)' }}>
              value null · no tick, the channel&rsquo;s own id and a note instead
            </span>
          </div>
        </div>
      </section>

      <Section title="Typography" desc="Inter via --font-sans, rendered with H10's heavier (auto) smoothing.">
        <Card>
          {Object.entries(fontSize).map(([k, v]) => (
            <div key={k} style={{ display: 'flex', alignItems: 'baseline', gap: 16, padding: '5px 0', borderBottom: '1px solid var(--nds-border-subtle)' }}>
              <code style={{ fontFamily: mono, fontSize: 12, color: 'var(--nds-text-3)', width: 120, flexShrink: 0 }}>
                {k} · {v}
              </code>
              <span style={{ fontSize: v, fontWeight: fontWeight.semibold }}>The quick brown fox</span>
            </div>
          ))}
          <div style={{ display: 'flex', gap: 18, marginTop: 12, flexWrap: 'wrap' }}>
            {Object.entries(fontWeight).map(([k, v]) => (
              <span key={k} style={{ fontSize: 15, fontWeight: v }}>
                {k} {v}
              </span>
            ))}
          </div>
          <div style={{ display: 'flex', gap: 18, marginTop: 10, flexWrap: 'wrap', fontSize: 12, color: 'var(--nds-text-3)', fontFamily: mono }}>
            {Object.entries(letterSpacing).map(([k, v]) => (
              <span key={k}>
                {k}: {v}
              </span>
            ))}
          </div>
        </Card>
      </Section>

      <Section title="Spacing">
        <Card>
          {Object.entries(space).map(([k, v]) => (
            <div key={k} style={{ display: 'flex', alignItems: 'center', gap: 14, padding: '3px 0' }}>
              <code style={{ fontFamily: mono, fontSize: 12, color: 'var(--nds-text-3)', width: 90, flexShrink: 0 }}>
                {k} · {v}
              </code>
              <div style={{ height: 12, width: v, background: 'var(--nds-primary)', borderRadius: 3 }} />
            </div>
          ))}
          <div style={{ fontSize: 12, color: 'var(--nds-text-3)', fontFamily: mono, marginTop: 10 }}>
            structural: rail {size.railCollapsed}→{size.railExpanded} · nav row {size.rowNav} · icon zone {size.iconZone}
          </div>
        </Card>
      </Section>

      <Section
        title="Density tiers"
        desc="How big a screen's controls, type and touch targets are: standard (the console, the default), comfortable (portal and links) and floor (gloved hands on a tablet). --nds-density-* tokens; tokens/density.ts."
      >
        <DensityTiersExample />
      </Section>

      <Section title="Floor kit" desc="Parts for the factory's floor tablets, on the floor density tier: frame, operator chip, offline banner, idle sign-out, Help, scan input, PIN pad, tiles, action bar, list rows and confirm feedback (gaps G2 G3 G4 G5 G8; packages/ui/src/floor)."><FloorKitExample /></Section>
      <Section title="Floor counts" desc="Counting on the floor tier: the quantity pad (big number, − and +, digit pad, quick values), size buttons with what is left per size, and the AQL sample counter (gap G6; packages/ui/src/floor/QuantityPad, SizeButtons)."><FloorCountsExample /></Section>
      <Section title="Label preview" desc="Labels as data drawn to scale — bundle ticket, hide tag, garment PPE label, badge, carrier label — with Code 128 drawn here, QR and pictograms from the app, and the print state with retry (gap G11; packages/ui/src/components/LabelPreview)."><LabelPreviewExample /></Section>
      <Section title="Sign and accept" desc="Accept by typing your name: what is accepted, what it means, ticks, the typed name matched loosely, an optional email check, busy, done and held states, on the comfortable tier of a link page (gap G12; packages/ui/src/components/SignBlock)."><SignBlockExample /></Section>
      <Section title="Planning board" desc="Resource lanes over days with work in standard minutes: drag or keyboard moves (Space or M, arrows, Enter, Escape) with the load after the drop, pins, held lanes, the tray, Undo / Redo, the allocation layout and the phone list; the load bar per lane and bucket says over capacity in words (gap D18; packages/ui/src/patterns/planning-board)."><PlanningBoardExample /></Section>
      <Section title="Board view" desc="A list's rows as a board by status: one column per status with its count and the app's line, cards with the list's fields; drag, keyboard moves (Space or M, left and right, Enter, Escape) or the Move to… menu, every refusal in words (the board's, the card's, the column's, the app's rule), the app's dialog before a move, Show more, the stacked phone list (gap D19; packages/ui/src/grid/views/board)."><BoardViewExample /></Section>
      <Section title="Calendar grid" desc="A month or a year of days with their state: working days, weekends, public holidays, closures and dated exceptions (an extra shift, a short day, a line closed), each with its tone and a pattern and named in words; today in words; a key with the count of each kind; click or Enter opens a day, a drag or Shift + arrows selects days; read-only holds the selection with its reason; the list of the days that differ from the weekly pattern is the screen-reader and phone twin (factory part CalendarGrid; packages/ui/src/components/CalendarGrid)."><CalendarGridExample /></Section>
      <Section title="Reason grid" desc="The floor's icon reason grid on the floor tier: big tiles with an icon or an example photo, a colour and a word; pick one (a radio group) or count (each tap adds one, − takes one off), nine a page with More reasons, held reasons with their reason, a reason that needs a photo (gap D20; packages/ui/src/floor/ReasonGrid)."><ReasonGridExample /></Section>
      <Section title="Area menu: sub-lines, link card, footer, phone bar" desc="An area menu row's smaller line under its label, a group that holds a link card into another area, outside links, a note under the last group, and the area's phone bottom bar whose More opens the area menu (ISR v2 S00, S00P, R00; patterns/WorkspaceSubheader, components/BottomBar onMore)."><IsrAreaMenuExample /></Section>
      <Section title="Live note and camera scan" desc="The list boards' 'Updated 10:42 · live' note with Refresh (live, checking, old, refresh failed, offline, reading) and the camera barcode reader with its blocked / not supported words and a typed fallback (ISR v2; packages/ui/src/patterns/LiveNote, floor/CameraScan)."><IsrLiveScanExample /></Section>
      <Section title="Bucket split" desc="One received quantity split into Good / Hold / Failed / Scrap: ±1 and ±10 that stop at the room left, a status line that says what is left or over, one bucket as the rest (ISR v2; packages/ui/src/floor/BucketSplit)."><BucketSplitExample /></Section>
      <Section title="Equation strip" desc="The why-this-number line: terms with operators and an emphasised result, one sentence for a screen reader, an unknown value as a dash (ISR v2; packages/ui/src/components/EquationStrip)."><EquationStripExample /></Section>
      <Section title="Day bars · today marker and signed" desc="DayBars for ISR v2: marker draws a dashed Today line before the first forecast day, its words on the line, the forecast days as a light outline (board R05, S15); signed draws a zero baseline with weeks below zero hanging down in the danger tone, one scale for both sides (board R12). One Tab stop, ← → walk across the marker; each day is named in its own words (packages/ui/src/charts/day-bars)."><DayBarsIsrExample /></Section>
      <Section title="Offline banner on a phone and the window's list label" desc="OfflineBanner with the sentence under the title and the waiting count on its own line, and back online the refusal with the server's sentence and its button (board I48); DetailModal's counter names the list it walks: 'Receiving · 1 of 3' (board I12; packages/ui/src/floor/OfflineBanner, patterns/DetailModal)."><IsrBannerWindowExample /></Section>
      <Section title="More filters fold, compact search and row tones" desc="FilterBar chips with the less used filters behind one More filters chip (a dialog; held with a lock), the board's compact search slot, NexusGrid rowTone (a family header row, a muted row on a draft) and SummaryTable row tones (a totals row, a row kept apart) (ISR v2 I01–I04, R01, S03; patterns/FilterBar, grid/NexusGrid, components/SummaryTable)."><IsrToolbarToneExample /></Section>
      <Section title="Photo capture" desc="A photo from the camera or a file with arrows and circles drawn on it: the outline guide and the faces hint, a blocked or missing camera said in words with Use a file, drag or tap to mark, a keyboard crosshair (arrows, Enter, Escape), Undo / Clear held with their reason, each mark numbered and listed in words; Use photo returns the photo, its marks and a marked copy — nothing is uploaded (gap D21; packages/ui/src/components/PhotoCapture)."><PhotoCaptureExample /></Section>
      <Section title="Supply status parts" desc="The ONE supply ladder Out · Critical · Low · OK · Over on every page (FBA v3 board X01): the level pill (Out solid, so Out and Critical differ by more than colour), the S grid cell (level, where, cover days, five pipeline dots as an image with words, the next step as the one link to the page that acts), the M card for every window (both lanes, node links, one next step, ONE button, the read-only ads line; stacks under 560 px) and the ladder bar for list headers (a StageBar whose parts are the filter). Read only: nothing changes a quantity (packages/ui/src/viz/supply)."><SupplyPartsExample /></Section>

      <Section title="Radius">
        <Card>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 18 }}>
            {Object.entries(radius).map(([k, v]) => (
              <div key={k} style={{ textAlign: 'center' }}>
                <div style={{ width: 64, height: 64, background: 'var(--nds-wash-primary)', border: '1px solid var(--nds-primary-ghost-border)', borderRadius: v === '999px' ? '999px' : v }} />
                <div style={{ fontSize: 11, fontFamily: mono, color: 'var(--nds-text-3)', marginTop: 6 }}>
                  {k}·{v}
                </div>
              </div>
            ))}
          </div>
        </Card>
      </Section>

      <Section title="Elevation & focus">
        <Card>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 26 }}>
            {Object.entries(shadow).map(([k, v]) => (
              <div key={k} style={{ textAlign: 'center' }}>
                <div style={{ width: 132, height: 64, background: 'var(--nds-surface)', borderRadius: 10, boxShadow: v }} />
                <div style={{ fontSize: 11, fontFamily: mono, color: 'var(--nds-text-3)', marginTop: 10 }}>{k}</div>
              </div>
            ))}
            <div style={{ textAlign: 'center' }}>
              <div style={{ width: 132, height: 64, background: 'var(--nds-surface)', borderRadius: 8, boxShadow: focusRing, border: '1px solid var(--nds-primary)' }} />
              <div style={{ fontSize: 11, fontFamily: mono, color: 'var(--nds-text-3)', marginTop: 10 }}>focus ring</div>
            </div>
          </div>
        </Card>
      </Section>

      <Section title="Motion · z-index · breakpoints">
        <Card>
          <div style={{ fontFamily: mono, fontSize: 12, color: 'var(--nds-text-2)', lineHeight: 1.9 }}>
            <div>motion: {Object.entries(duration).map(([k, v]) => `${k} ${v}`).join(' · ')}</div>
            <div>z-index: {Object.entries(zIndex).map(([k, v]) => `${k} ${v}`).join(' · ')}</div>
            <div>breakpoints: {Object.entries(breakpoint).map(([k, v]) => `${k} ${v}`).join(' · ')}</div>
          </div>
        </Card>
      </Section>
    </div>
  )
}
