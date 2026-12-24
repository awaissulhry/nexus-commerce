'use client'

/**
 * /products/next — the page's column registry, on the GDS cell library.
 *
 * The page owns its column IDS, labels, widths, groups and what each column's VALUE is (including
 * the aggregate a group row carries). The CELL — how a money, a date, a status, a tag list, an
 * actions cluster is drawn, and what a null looks like next to a measured zero — is the design
 * system's (`design-system/grid/renderers`, `columns/presets`). The cells a person works IN are the page's own (`cells/`,
 * 2026-12-24): the product, its channels, its status, its tags and its stock — each opens or changes right where it stands.
 *
 * Widths: at 1440 every column of the default layout is on screen beside a product column of 330 px and more; the product
 * column takes what a wider screen adds. A width a person drags still wins (#571).
 */
import type { ReactNode } from 'react'
import type { ProductRow } from '@/app/products/_types'
import { browserWorkspaceId, workspaceHref } from '@/lib/workspaces/paths'
import type { Tone } from '@/design-system/primitives'
import type { CoverageChannel, MenuItemDef } from '@/design-system/components'
import {
  NumericCell,
  actionsColumn,
  dateColumn,
  euroColumn,
  integerColumn,
  moneyColumn,
  statusColumn,
  textColumn,
  type ColDef,
  type ICellRendererParams,
} from '@/design-system/grid'
import { NULL_GROUP_KEY, type AggFunc, type ProductGroupRow } from './productsServerContract'
export type { ProductGroupRow }

import { InventoryCell } from './InventoryCell'
import { SourceCell, sourceExport } from './SourceCell'
import { ChannelsCell } from './cells/ChannelsCell'
import { ProductIdentity } from './cells/ProductIdentity'
import { STATUS_WORD, type CatalogStatus } from './quickChangeModel'
import { PriceCell } from './cells/PriceCell'
import { SoftNumericCell } from './cells/SoftValue'
import { StatusCell } from './cells/StatusCell'
import { TagsCell } from './cells/TagsCell'
import { TRAIL_COLUMN } from './columnLocks'

export const SALES_WINDOW_DAYS = 7

export const CHANNELS = ['AMAZON', 'EBAY', 'SHOPIFY', 'ETSY'] as const
export type Channel = (typeof CHANNELS)[number]

export const CHANNEL_OPTS = [
  { value: 'AMAZON', label: 'Amazon' },
  { value: 'EBAY', label: 'eBay' },
  { value: 'SHOPIFY', label: 'Shopify' },
  { value: 'ETSY', label: 'Etsy' },
]

/** Sharing studio step 2 — the Source column's filter: the API's own / following / shared. */
export const SOURCE_OPTS = [
  { value: 'own', label: 'Own' },
  { value: 'following', label: 'Follows another business' },
  { value: 'shared', label: 'Shared with other businesses' },
]

/** Build shape v2 (P11) — the products list's Status is the product's status in Nexus ("Catalog status"); it never changes a channel. */
export const CATALOG_STATUS_HINT = 'Nexus only — no channel changes'

export const STATUS_OPTS = [
  { value: 'ACTIVE', label: 'Active' },
  { value: 'DRAFT', label: 'Draft' },
  { value: 'INACTIVE', label: 'Inactive' },
]

const STATUS_TONES: Record<string, { tone: Tone; label: string }> = {
  ACTIVE: { tone: 'success', label: 'Active' },
  DRAFT: { tone: 'neutral', label: 'Draft' },
  INACTIVE: { tone: 'danger', label: 'Inactive' },
}

export interface PageColumn {
  key: string
  label: ReactNode
  prefsLabel?: string
  /** A shorter header than the column's name; the whole name is its tooltip, and Customise and the file keep it. */
  header?: string
  group?: string
  /** Stable presentation group ID, independent of the displayed label. */
  groupKey?: string
  width?: number
  sortable?: boolean
  defaultHidden?: boolean
  groupable?: boolean
  aggregate?: readonly AggFunc[]
  /** The value AG sorts, aggregates and hands the cell (a data row). Default: the `field`. */
  value?: (row: ProductRow) => unknown
  /** The aggregate a GROUP row carries for this column. */
  groupValue?: (g: ProductGroupRow) => unknown
  /** The DS cell: a preset's renderer + alignment. */
  preset?: Partial<ColDef<ProductRow>>
  /** A page-specific DATA cell; group rows still go through `preset`/`groupValue`. */
  render?: (row: ProductRow) => ReactNode
  /**
   * The CSV value, when the cell's own value is not a scalar.
   *
   * A column drawn by a renderer either carries no `value` at all (Product: the cell IS the
   * renderer) or carries a shape the renderer understands (Channels: `CoverageChannel[]`, Tags:
   * a tag array). Neither has an honest CSV form, and `csvField` writes an object as empty rather
   * than inventing "[object Object]" — measured 2026-08-31: Product, Channels and Tags all
   * exported blank. This is where such a column says what it means in a file.
   */
  exportValue?: (row: ProductRow) => string | number | null
}

export const isGroupRow = (d: unknown): d is ProductGroupRow =>
  !!d && typeof d === 'object' && (d as { __group?: boolean }).__group === true

export { STRUCTURAL_COLUMNS, isStructuralColumn, composeLocks, structuralPinState, withStructuralLocks } from './columnLocks'

/** The server's aggregate field per column — the `valueCols` AG sends under a grouping. */
const GROUP_FIELD: Record<string, string> = { available: 'totalStock', price: 'basePrice', sales: 'sales.revenueCents', units: 'sales.units' }

/**
 * A column's value for a DATA row — the one definition the grid's `valueGetter` and the CSV export
 * both read. Exported because a second implementation is how an export starts disagreeing with the
 * screen: coverage roll-ups, channel states and variation counts live in `c.value`, and nothing
 * else can re-derive them without becoming a copy that drifts.
 */
export const pageColumnField = (c: PageColumn): string => (c.preset?.field as string | undefined) ?? GROUP_FIELD[c.key] ?? c.key

export const readField = (field: string, row: unknown): unknown =>
  field.split('.').reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined), row)

export const pageColumnValue = (c: PageColumn, row: ProductRow): unknown =>
  c.value ? c.value(row) : readField(pageColumnField(c), row)

/** What the CSV writes: a column's own `exportValue` when it has one, else what the grid shows. */
export const pageColumnExportValue = (c: PageColumn, row: ProductRow): unknown =>
  c.exportValue ? c.exportValue(row) : pageColumnValue(c, row)

/** Channels, as the cell reads it — the same counts `CoverageSummary` draws, in the same order. */
export function coverageText(channels: readonly CoverageChannel[]): string {
  const count = (s: CoverageChannel['state']) => channels.filter((c) => c.state === s).length
  const parts: string[] = []
  const live = count('live')
  const issues = count('issues')
  const draft = count('draft')
  if (live > 0) parts.push(`${live} live`)
  if (issues > 0) parts.push(`${issues} ${issues === 1 ? 'issue' : 'issues'}`)
  if (draft > 0) parts.push(`${draft} draft`)
  return parts.length ? parts.join(' \u00b7 ') : 'Not listed'
}

export function groupRowLabel(g: ProductGroupRow, columns: readonly PageColumn[]): string {
  const col = columns.find((c) => c.key === g.groupColId)
  if (g.groupKey === NULL_GROUP_KEY) return `No ${(col?.prefsLabel ?? g.groupColId).toLowerCase()}`
  if (g.groupColId === 'status') return STATUS_OPTS.find((o) => o.value === g.groupKey)?.label ?? g.groupKey
  return g.groupKey
}

export function channelsOf(row: ProductRow, activeChannels: readonly string[]): CoverageChannel[] {
  return [...new Set([...activeChannels, ...Object.keys(row.coverage ?? {})])].map((ch) => {
    const cov = row.coverage?.[ch as Channel] ?? null
    if (!cov || cov.total === 0) return { channel: ch, state: 'missing' as const, detail: 'not listed' }
    if (cov.error > 0) return { channel: ch, state: 'issues' as const, detail: `${cov.error} error${cov.error > 1 ? 's' : ''}` }
    if (cov.live > 0) return { channel: ch, state: 'live' as const, detail: `${cov.live} live` }
    if (cov.draft > 0) return { channel: ch, state: 'draft' as const, detail: `${cov.draft} draft` }
    return { channel: ch, state: 'missing' as const, detail: 'not listed' }
  })
}

export function variationCount(row: ProductRow): number {
  return row.childCount ?? 0
}

/**
 * Every product link on this page stays inside the business it is opened in (`/w/<id>/…`). The grid's cells link
 * with `next/link` and plain `<a>`s, which drop the prefix: the name did nothing and "Open" landed on the profile
 * picker (product journey audit C7, 2026-10-01). Read at click/render time, in the browser.
 */
const inBusiness = (href: string) => workspaceHref(browserWorkspaceId(), href)
export const familyHref = (parentId: string) => inBusiness(`/products?parent=${encodeURIComponent(parentId)}`)
/** Where the product stands in every market (Listings opens its window); a size opens its whole product. */
export const marketsHref = (row: Pick<ProductRow, 'id' | 'parentId'>) => inBusiness(`/listings?product=${encodeURIComponent(row.parentId ?? row.id)}`)
export const editHref = (row: Pick<ProductRow, 'id'>) => inBusiness(`/products/${encodeURIComponent(row.id)}/edit/studio`)

/**
 * What you can do to one product — the ONE list.
 *
 * The `⋯` column and the right-click context menu offer the same actions, so they read the same
 * list rather than each declaring its own. Two menus that agree today and drift tomorrow is the
 * shape of defect this file has already been bitten by: `MultiSelect` and `GridSetFilter` shared a
 * stylesheet and diverged in behaviour, and no guard could see it.
 *
 * Labels are plain strings on purpose. AG's context menu takes `name: string`, so a ReactNode label
 * would render as nothing there while looking correct in the DS menu.
 */
export function rowActions(row: ProductRow, deps: RowActionDeps): MenuItemDef[] {
  const verb = (id: string, label: string, run: ((row: ProductRow) => void) | undefined): MenuItemDef[] => (run ? [{ id, label, onSelect: () => run(row) }] : [])
  return [
    { id: 'edit', label: 'Edit', onSelect: () => deps.navigate(editHref(row)) },
    { id: 'open-new', label: 'Open in new tab', onSelect: () => window.open(editHref(row), '_blank') },
    { id: 'markets', label: 'All markets…', onSelect: () => deps.navigate(marketsHref(row)) },
    ...verb('photos', 'Photos', deps.onPhotos),
    ...verb('stock', 'Stock…', deps.onStock),
    ...verb('publish', 'Publish…', deps.onPublish).map(held(deps.publishHeld)),
    held(deps.editHeld)({ id: 'duplicate', label: 'Duplicate', onSelect: () => deps.onDuplicate(row.id) }),
    ...(deps.onDelete ? [held(deps.editHeld)({ id: 'delete', label: 'Delete…', tone: 'danger' as const, onSelect: () => deps.onDelete!(row) })] : []),
  ]
}
/** An item a person may not use stays in the menu, grey, with the reason under it. */
const held = (reason: string | null | undefined) => (item: MenuItemDef): MenuItemDef => (reason ? { ...item, disabled: true, description: reason, onSelect: undefined } : item)
/** The verbs of one row; the page gives those it can run. */
export interface RowActionDeps {
  onDuplicate: (id: string) => void
  /** Same-tab navigation for Edit. */
  navigate: (href: string) => void
  onPhotos?: (row: ProductRow) => void
  onStock?: (row: ProductRow) => void
  onPublish?: (row: ProductRow) => void
  onDelete?: (row: ProductRow) => void
  /** Why this person may not change a product, or send one to a channel; null when they may. */
  editHeld?: string | null
  publishHeld?: string | null
}

export interface ProductCellProps {
  row: ProductRow
  isChild?: boolean
  hasChildren?: boolean
  isExpanded?: boolean
  onExpand?: () => void
  flat?: boolean
}

/** The product cell (`cells/ProductIdentity.tsx`) with this business's links. */
export function ProductCell({ row, ...rest }: ProductCellProps) {
  return <ProductIdentity row={row} {...rest} hrefs={{ edit: editHref(row), family: familyHref(row.id), found: row.foundSize ? editHref(row.foundSize) : null }} />
}

export interface ColumnDeps extends RowActionDeps {
  activeChannels: readonly string[]
}

export function buildPageColumns({ activeChannels, ...verbs }: ColumnDeps): PageColumn[] {
  const productCol: PageColumn = {
    key: 'product',
    groupKey: 'products-next:identity', group: 'Identity',
    label: 'Product',
    sortable: true,
    render: (row) => <ProductCell row={row} isChild={row.parentId !== null} />,
    exportValue: (row) => row.name,
  }
  const brandCol: PageColumn = { key: 'brand', groupKey: 'products-next:identity', group: 'Identity', label: 'Brand', width: 140, sortable: true, defaultHidden: true, groupable: true, preset: textColumn('brand') }
  const productTypeCol: PageColumn = { key: 'productType', groupKey: 'products-next:identity', group: 'Identity', label: 'Product type', width: 150, sortable: true, defaultHidden: true, groupable: true, preset: textColumn('productType') }
  const actionsCol: PageColumn = {
    key: 'actions',
    groupKey: 'products-next:meta', group: 'Meta',
    label: '',
    prefsLabel: 'Actions',
    width: 118,
    preset: actionsColumn<ProductRow>({
      primary: { label: 'Edit', href: editHref },
      items: (row) => rowActions(row, verbs),
      menuLabel: (row) => `More actions for ${row.name}`,
    }),
  }
  const noSalesTitle = (data: unknown) => `No sales in the last ${(data as ProductRow | undefined)?.sales?.days ?? SALES_WINDOW_DAYS} days`
  const noUnitsTitle = (data: unknown) => `No units sold in the last ${(data as ProductRow | undefined)?.sales?.days ?? SALES_WINDOW_DAYS} days`
  const movable: PageColumn[] = [
    {
      key: 'channels',
      groupKey: 'products-next:identity', group: 'Identity',
      label: 'Channels',
      /* Wide enough for "4 live · 1 missing" and "3 live · 1 draft" on one line. A width a person drags still wins (#571). */
      width: 152,
      value: (row) => channelsOf(row, activeChannels),
      exportValue: (row) => coverageText(channelsOf(row, activeChannels)),
      preset: { cellClass: 'nds-ag-cell' },
      render: (row) => <ChannelsCell row={row} channels={channelsOf(row, activeChannels)} />,
    },
    // Build shape v2 (P11): "Catalog status" — the product's status in Nexus only; a listing's selling state lives in the sheet.
    { key: 'status', exportValue: (row) => STATUS_WORD[row.status as CatalogStatus] ?? row.status, groupable: true, groupKey: 'products-next:identity', group: 'Identity', label: 'Catalog status', header: 'Status', width: 112, sortable: true,
      preset: { ...statusColumn('status', { tones: STATUS_TONES }), minWidth: 96, headerTooltip: `Catalog status. ${CATALOG_STATUS_HINT}` }, render: (row) => <StatusCell row={row} /> },
    { key: 'tags', groupKey: 'products-next:identity', group: 'Identity', label: 'Tags', width: 116, value: (row) => row.tags ?? [], exportValue: (row) => (row.tags ?? []).map((t) => t.name).join(', '), preset: { cellClass: 'nds-ag-cell' }, render: (row) => <TagsCell row={row} /> },
    // Sharing studio step 2 — between business profiles: what this product follows, and who follows it. Hidden at first since
    // 2026-12-24: in a business that shares nothing it was 170 px of empty column, and a product that is shared says so
    // beside its SKU. A saved layout that shows it keeps it.
    { key: 'source', groupKey: 'products-next:identity', group: 'Identity', label: 'Source', width: 170, defaultHidden: true, value: (row) => sourceExport(row.sharing), exportValue: (row) => sourceExport(row.sharing), preset: { cellClass: 'nds-ag-cell' }, render: (row) => <SourceCell row={row} /> },
    {
      key: 'available',
      aggregate: ['sum', 'avg', 'min', 'max'],
      groupKey: 'products-next:inventory', group: 'Inventory',
      label: 'Available',
      width: 108,
      sortable: true,
      groupValue: (g) => g.totalStock ?? null,
      /**
       * Mirror the CELL, which is the only thing the operator saw: FBA + FBM when the row carries a
       * split, else the units total.
       *
       * `totalStock` is the same number now — the API row carries the stock-level roll-up (self plus
       * EVERY variation, not the ten previewed) rather than the stale `Product.totalStock` column,
       * which read 0 on prod rows holding 105 and 16 FBM units. This still mirrors the cell rather
       * than reading the field, because the cell is what the file promises to reproduce.
       */
      exportValue: (row) =>
        row.fbaStock != null || row.fbmStock != null ? (row.fbaStock ?? 0) + (row.fbmStock ?? 0) : row.totalStock,
      preset: { cellClass: 'nds-ag-cell' },
      render: (row) => <InventoryCell row={row} />,
    },
    {
      key: 'sales',
      aggregate: ['sum', 'avg', 'min', 'max'],
      groupKey: 'products-next:commerce', group: 'Commerce',
      label: `Sales (${SALES_WINDOW_DAYS}d)`,
      header: `Sales ${SALES_WINDOW_DAYS}d`,
      width: 104,
      sortable: true,
      value: (row) => row.sales?.revenueCents ?? null,
      // CENTS on the wire, euros on screen (`moneyColumn`). Without this the file says 15900 where
      // the grid says €159.00 — the unit trap this codebase has been bitten by before.
      exportValue: (row) => (row.sales?.revenueCents == null ? null : row.sales.revenueCents / 100),
      groupValue: (g) => g.sales?.revenueCents ?? null,
      preset: {
        ...moneyColumn<ProductRow>('sales.revenueCents', { zero: 'dash', zeroTitle: noSalesTitle }), minWidth: 88, cellRenderer: SoftNumericCell,
        headerTooltip: 'Order line sales in EUR, by purchase date. Cancelled orders are excluded.',
        tooltipValueGetter: p => p.data?.sales && p.data.sales.revenueCents == null
          ? 'EUR total unavailable: this period includes orders in another currency.' : undefined,
      },
    },
    {
      key: 'units',
      aggregate: ['sum', 'avg', 'min', 'max'],
      groupKey: 'products-next:commerce', group: 'Commerce',
      label: `Units (${SALES_WINDOW_DAYS}d)`,
      header: `Units ${SALES_WINDOW_DAYS}d`,
      width: 100,
      sortable: true,
      value: (row) => row.sales?.units ?? null,
      groupValue: (g) => g.units ?? null,
      preset: { ...integerColumn<ProductRow>('sales.units', { zero: 'dash', zeroTitle: noUnitsTitle }), minWidth: 80, cellRenderer: SoftNumericCell },
    },
    {
      key: 'price',
      aggregate: ['avg', 'min', 'max', 'sum'],
      groupKey: 'products-next:commerce', group: 'Commerce',
      label: 'Price',
      width: 88,
      sortable: true,
      groupValue: (g) => g.basePrice ?? null,
      preset: { ...euroColumn<ProductRow>('basePrice'), cellRenderer: PriceCell },
    },
    { key: 'updated', groupKey: 'products-next:meta', group: 'Meta', label: 'Last updated', header: 'Updated', width: 112, sortable: true, preset: dateColumn<ProductRow>('updatedAt') },
  ]
  return [productCol, ...movable, brandCol, productTypeCol, actionsCol]
}

export const columnLabel = (c: PageColumn): string => c.prefsLabel ?? (typeof c.label === 'string' ? c.label : c.key)

/**
 * What a column holds on a GROUP row: its total, and on the column that makes the group the group's own key. AG asks that
 * column for the key when a group is opened; without it every group opened to the same list of groups again.
 */
export const groupRowValue = (c: Pick<PageColumn, 'key' | 'groupValue'>, group: ProductGroupRow): unknown =>
  group.groupColId === c.key ? group.groupKey : c.groupValue?.(group) ?? null
/** A group is not a product: it has no Edit, and a column without a total has nothing to say there. */
const Nothing = () => null
const NOTHING = { component: Nothing }

/** A group row's aggregate, drawn as the column's number. */
function GroupAggregate(p: ICellRendererParams<ProductRow>) {
  return <NumericCell {...p} kind="integer" />
}

/**
 * One renderer per column, for as long as the column lives. The definitions are made again whenever a tag, a filter list or a
 * lock moves; a renderer that was new each time made AG build every cell again — and closed the list a person had open in it.
 */
const renderers = new WeakMap<PageColumn, (p: ICellRendererParams<ProductRow>) => ReactNode>()
function rendererOf(c: PageColumn): (p: ICellRendererParams<ProductRow>) => ReactNode {
  let renderer = renderers.get(c)
  if (!renderer) {
    const render = c.render!
    renderer = (p) => (!p.data ? null : isGroupRow(p.data) ? <GroupAggregate {...p} /> : render(p.data))
    renderers.set(c, renderer)
  }
  return renderer
}

export function projectColDefs(
  columns: readonly PageColumn[],
  opts: { lockedColumns: readonly string[]; filterDefFor: (key: string) => Partial<ColDef<ProductRow>> },
): ColDef<ProductRow>[] {
  const locked = (key: string) => opts.lockedColumns.includes(key)
  return columns
    .filter((c) => c.key !== 'product')
    .map((c) => {
      // Resolved once per column, not per cell: this runs inside a valueGetter on every render.
      const field = pageColumnField(c)
      const byField = (row: ProductRow): unknown => readField(field, row)
      const def: ColDef<ProductRow> = {
        ...c.preset,
        colId: c.key,
        headerName: c.header ?? columnLabel(c),
        ...(c.header && !c.preset?.headerTooltip ? { headerTooltip: columnLabel(c) } : {}),
        width: c.width,
        sortable: !!c.sortable,
        // The operator's padlock, not the preset's: a locked column cannot move or hide.
        lockVisible: locked(c.key),
        suppressMovable: locked(c.key),
        /**
         * 🔴 The PIN is the ENGINE's, with ONE exception: this column.
         *
         * `prefsToColumnState` states `pinned` for every togglable column, so nothing here may
         * state a pin that would contradict it — a colDef `pinned` is re-applied out of the
         * definition on every `columnDefs` update (AG `reapplyColDef` → `updateSomeColumnState`),
         * which beats any column state applied before it. `actions` is the exception because its
         * `pinned: 'right'` and `lockPinned: true` come from the DS `actionsColumn` preset as
         * CONSTANTS: left alone they re-pin and re-freeze the column the operator has just
         * unlocked. Stated from the lock instead, the definition and the engine say the same thing.
         *
         * `lockPinned` follows the lock and only on the structural pair: it is what removes "Pin
         * column" from a structural column's header menu (AG hides the item when every column in
         * it is `lockPinned`), and leaving it on an unlocked column would refuse the operator a pin
         * the dialog had just released. It does NOT protect a pin from `applyColumnState` — AG
         * checks it for drags and the menu only — which is why the page re-asserts the structural
         * pins itself (`structuralPinState`).
         */
        ...(c.key === TRAIL_COLUMN
          ? {
              pinned: locked(c.key) ? ('right' as const) : null,
              lockPinned: locked(c.key),
              lockPosition: locked(c.key) ? ('right' as const) : undefined,
            }
          : {}),
        /**
         * 🔴 `initialHide`, not `hide` — measured 2026-09-05, and it is a defect on its own.
         *
         * `hide` is a STATE property, and AG re-applies the state properties of a definition on
         * every `columnDefs` update (`reapplyColDef` → `updateSomeColumnState`, whenever the array
         * came from the caller). This page re-derives `columnDefs` whenever the lock set, the
         * channel roster or the filter facets move — the facets land one to three seconds after
         * load — so `hide: true` re-hid Brand and Product type behind the operator's back: ticking
         * either in Customise put its row in "In view", applied a column state that showed it, and
         * the very next definition sweep hid it again. Measured on the live page: after Save the
         * header held 11 columns and neither was among them.
         *
         * `initialHide` says the same thing at column CREATION and never again, which is what
         * "hidden by default" means. Nothing else depended on the re-application: "Reset columns"
         * hides them explicitly through the engine (`prefsToColumnState`).
         */
        initialHide: c.defaultHidden || undefined,
        field: field as ColDef<ProductRow>['field'],
        enableRowGroup: !!c.groupable,
        enableValue: !!c.aggregate,
        allowedAggFuncs: c.aggregate ? [...c.aggregate] : undefined,
        valueGetter: (p) => (!p.data ? null : isGroupRow(p.data) ? groupRowValue(c, p.data) : c.value ? c.value(p.data) : byField(p.data)),
        ...opts.filterDefFor(c.key),
      }
      if (c.render) def.cellRenderer = rendererOf(c)
      def.cellRendererSelector = (p) => (isGroupRow(p.data) && (c.key === TRAIL_COLUMN || p.value == null) ? NOTHING : undefined)
      return def
    })
}
