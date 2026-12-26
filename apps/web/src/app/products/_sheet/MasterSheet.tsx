'use client'

/**
 * MS.3 — the MASTER SHEET, on live data, for one market.
 *
 * `docs/2026-08-29-master-sheet-design.md`. Self-contained on purpose: where this lives is still the
 * Owner's open question (§8.3), so it takes a market and nothing else and can be mounted anywhere —
 * a tab on /products, a route, the grid lab — without changing a line inside it.
 *
 *   <MasterSheet market="IT" />
 *
 * What it puts on screen: a page of FAMILIES (a parent and its variations, never split), the master
 * attributes this market's channels actually read, each cell showing whether it is the row's own,
 * the parent's (tinted) or absent, and beside them what each channel would do with the row right
 * now. Every edit autosaves on its own and paints the server's answer on that cell.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, EyeOff, FolderX, Search } from 'lucide-react'

import { Button, Input, InfoTip, Pill, SegmentedControl } from '@/design-system/primitives'
import { composeCellTooltip, formatGridValue, longTextTooltipLine, lengthCapOf, CellSaveTracker, EmptyValue, ExpandButton, ExpandSlot, GridPager, GridSearchSlot, GridSelectionActions, GridSheet, GridSheetStatus, GridToolbar, FollowsCell, IdentityChip, LongTextCell, NexusGrid, ReadinessCell, RequiredValue, SHEET_GRID_OPTIONS, SkuTag, gridSelection, lengthValidation, longTextEditor, numericColumn, numericEditor, roundTripClassRules, saveCell, selectEditor, selectValidation, sheetClassRules, sheetPasteProcessor, type ColDef, type ColGroupDef, type GridApi, type GridReadyEvent, type ICellRendererParams, type IRowNode, type ReadinessValue, type ValueGetterParams, type ValueSetterParams } from '@/design-system/grid'

import { columnApplies, columnRequiredByAny } from '@nexus/shared/master-sheet'

import { withoutClipboardEnd } from '@/app/_shared/paste/withoutClipboardEnd'
import { BulkSetControl } from './BulkSetControl'
import { PublishControl } from './PublishControl'
import { coordKey, type SheetColumn, type SheetRow } from './types'
import { bulkSetCells, saveSheetCell, setChannelFollows, useMasterSheet } from './useMasterSheet'

const PAGE_SIZES = [10, 25, 50, 100]

export interface MasterSheetProps {
  /** The market this sheet edits, e.g. `IT`. */
  market?: string
  /** Height when embedded in a page that keeps scrolling (a lab, a wizard step). */
  height?: number
  onMarketChange?: (market: string) => void
}

/** AG re-renders a cell renderer on expand; the node's own event is the only reliable source. */
function useExpanded(node: IRowNode): boolean {
  const [expanded, setExpanded] = useState(!!node.expanded)
  useEffect(() => {
    const on = () => setExpanded(!!node.expanded)
    node.addEventListener('expandedChanged', on)
    return () => node.removeEventListener('expandedChanged', on)
  }, [node])
  return expanded
}

/**
 * The tree control and nothing else. The name is an EDITABLE column — a sheet whose whole point is
 * editing must not spend 300px repeating it read-only beside the cell that writes it.
 */
function ProductCell(p: ICellRendererParams<SheetRow>) {
  const expanded = useExpanded(p.node)
  const d = p.data
  if (!d) return null
  const parent = d.isParent
  return (
    <span className="nds-cell-identity" style={{ gap: 6, alignItems: 'center', minWidth: 0 }}>
      {parent && d.childCount > 0 ? (
        <ExpandButton expanded={expanded} onToggle={() => p.node.setExpanded(!expanded)} labels={['Expand variations', 'Collapse variations']} />
      ) : (
        <ExpandSlot />
      )}
      <IdentityChip
        label={parent ? 'P' : 'C'}
        tone={parent ? 'accent' : 'neutral'}
        tip={parent ? `Parent · ${d.childCount} ${d.childCount === 1 ? 'variation' : 'variations'}` : 'Variation'}
      />
    </span>
  )
}

export function MasterSheet({ market: marketProp, height, onMarketChange }: MasterSheetProps) {
  const [market, setMarket] = useState(marketProp ?? 'IT')
  const [page, setPage] = useState(1)
  const [limit, setLimit] = useState(25)
  const [search, setSearch] = useState('')
  const [debounced, setDebounced] = useState('')
  const [selected, setSelected] = useState<string[]>([])
  const [pending, setPending] = useState(0)
  const [refused, setRefused] = useState(0)
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null)

  useEffect(() => { if (marketProp) setMarket(marketProp) }, [marketProp])
  useEffect(() => {
    const t = setTimeout(() => setDebounced(search), 300)
    return () => clearTimeout(t)
  }, [search])
  useEffect(() => { setPage(1) }, [market, debounced, limit])

  const { data, loading, error, reload, applyLocal } = useMasterSheet({ market, page, limit, search: debounced })
  const tracker = useMemo(() => new CellSaveTracker(), [])
  const apiRef = useRef<GridApi<SheetRow> | null>(null)
  const dataRef = useRef(data)
  dataRef.current = data

  const refreshCounts = useCallback(() => {
    const d = dataRef.current
    if (!d) return
    let p = 0
    let r = 0
    for (const row of d.rows) {
      for (const col of d.columns) {
        const e = tracker.get(row.id, col.key)
        if (e?.state === 'saving') p++
        if (e?.state === 'refused') r++
      }
    }
    setPending(p)
    setRefused(r)
  }, [tracker])

  const columnDefs = useMemo<(ColDef<SheetRow> | ColGroupDef<SheetRow>)[]>(() => {
    if (!data) return []
    const rt = roundTripClassRules<SheetRow>(tracker, (r) => r.id)
    const locale = data.locale

    // The SAME rules the API uses to compute readiness (`@nexus/shared/master-sheet`). Re-implementing
    // them here would let the cell say "required" while the readiness pill says "not applicable".
    const applies = (row: SheetRow, col: SheetColumn) => columnApplies(col, row)
    const requiredHere = (row: SheetRow, col: SheetColumn) => columnRequiredByAny(col, row)

    const build = (col: SheetColumn): ColDef<SheetRow> => {
      const base = col.kind === 'select'
        ? selectValidation<SheetRow>(col.options ?? [], col.mode ?? 'open', col.requiredBy.length > 0)
        : lengthValidation<SheetRow>(lengthCapOf(col), col.requiredBy.length > 0)
      // Warn-never-block, and never flag a cell that does not apply to this row.
      const validation = { validate: (v: unknown, d: SheetRow, key: string) => (applies(d, col) ? base.validate(v, d, key) : { level: null as null }) }

      const rules = sheetClassRules<SheetRow>(validation, (d, key) => !!d.values[key]?.inherited)
      const editable = (p: { data?: SheetRow }) => !!p.data && col.editable && applies(p.data, col)

      const def: ColDef<SheetRow> = {
        colId: col.key,
        headerName: col.label + (col.requiredBy.length > 0 ? ' *' : ''),
        headerTooltip: [
          col.requiredBy.length > 0 ? `Required by ${col.requiredBy.join(', ')}` : null,
          col.maxLength ? `Max ${col.maxLength} characters${col.capFrom ? ` (${col.capFrom})` : ''}` : null,
          col.maxBytes ? `Max ${col.maxBytes} bytes` : null,
          col.helpText,
        ].filter(Boolean).join(' · ') || undefined,
        width: col.width ?? (col.kind === 'longtext' ? 240 : 140),
        editable,
        valueGetter: (p: ValueGetterParams<SheetRow>) => (p.data ? p.data.values[col.key]?.value ?? null : null),
        valueSetter: (p: ValueSetterParams<SheetRow>) => {
          if (!p.data || !applies(p.data, col)) return false
          // AG re-reads `newValue` from params.data right after this returns — mutate, don't schedule.
          p.data.values = { ...p.data.values, [col.key]: { value: p.newValue, source: 'master', inheritedFrom: null, inherited: false } }
          return true
        },
        cellClass: (p) => (p.data && !applies(p.data, col) ? 'nds-ag-cell nds-cell-is-locked' : 'nds-ag-cell nds-cell-is-editable'),
        cellClassRules: { ...rules, ...rt },
        // COMPOSED, reason first (#662) — see cellTooltip.ts. The long-text figures arrive here
        // because the renderer no longer sets a rival `title` on its own span.
        tooltipValueGetter: (p) => {
          if (!p.data) return ''
          const own = (): string => {
            const v = validation.validate(p.value, p.data!, col.key)
            if (v.message) return v.message
            if (p.data!.values[col.key]?.inherited) return 'Inherited from the parent — edit to give this variation its own value'
            if (!applies(p.data!, col)) return p.data!.isParent ? 'Belongs to each variation, not to the parent' : `Not part of ${p.data!.productType ?? 'this product type'}`
            return ''
          }
          return composeCellTooltip(
            tracker.get(p.data.id, col.key)?.reason,
            own(),
            col.kind === 'longtext'
              ? longTextTooltipLine(p.value, { maxLength: col.maxLength, maxBytes: col.maxBytes, capFrom: col.capFrom })
              : undefined,
          )
        },
      }

      if (col.kind === 'select') {
        const opts = (col.options ?? []).map((o) => ({ value: o, label: col.optionLabels?.[o] ?? o }))
        return {
          ...def,
          ...selectEditor(opts),
          editable,
          cellRenderer: (p: ICellRendererParams<SheetRow>) => {
            if (p.value != null && p.value !== '') return <span>{col.optionLabels?.[String(p.value)] ?? String(p.value)}</span>
            if (p.data && applies(p.data, col) && requiredHere(p.data, col)) return <RequiredValue />
            return <EmptyValue />
          },
        }
      }
      if (col.kind === 'longtext') {
        return {
          ...def,
          /* 🔴 No `?? 2000`. This was the FOURTH invented cap for the same absent value (4000 twice,
             2000 twice), and it is the one I walked past: I edited this file for `lengthValidation`'s
             arity and did not grep it. My own rule says a fix to an invented default is not done
             until you have grepped for the DEFAULT, not the call site — and the call site is exactly
             what I fixed. The editor simply does not limit typing when the server declares no cap;
             the server stays the authority on what it accepts. Matches `columns.tsx`. */
          ...longTextEditor(col.maxLength ? { maxLength: Math.max(col.maxLength, 200) } : {}),
          editable,
          cellRenderer: LongTextCell,
          /* 🔴 The RAW caps, not a cap plus a unit flag (AG.1, §9.3a). `countBytes: !!col.maxBytes`
             passed the byte cap's EXISTENCE while dropping its VALUE, so a column with a byte cap
             and no character cap counted bytes against `undefined` and reported a capped field as
             uncapped. Missed on the first sweep because this file shares a basename with the
             studio's `MasterSheet.tsx`, and because every `LongTextCaps` field is optional — so
             dropping `maxBytes` and passing a `countBytes` nothing reads is silently legal. */
          cellRendererParams: { maxLength: col.maxLength, maxBytes: col.maxBytes, capFrom: col.capFrom, required: col.requiredBy.length > 0 },
        }
      }
      if (col.kind === 'number') {
        return {
          ...def,
          ...numericColumn,
          ...numericEditor({ min: 0, precision: 2 }),
          editable,
          cellClass: (p) => [...numericColumn.cellClass, p.data && applies(p.data, col) ? 'nds-cell-is-editable' : 'nds-cell-is-locked'].join(' '),
        }
      }
      if (col.kind === 'boolean') {
        return {
          ...def,
          ...selectEditor([{ value: 'true', label: 'Yes' }, { value: 'false', label: 'No' }]),
          editable,
          valueGetter: (p) => { const v = p.data?.values[col.key]?.value; return v == null ? null : String(v) },
          cellRenderer: (p: ICellRendererParams<SheetRow>) => (p.value == null ? <EmptyValue /> : <span>{p.value === 'true' ? 'Yes' : 'No'}</span>),
        }
      }
      return {
        ...def,
        cellEditor: 'agTextCellEditor',
        editable,
        cellRenderer: (p: ICellRendererParams<SheetRow>) => {
          if (p.value != null && p.value !== '') return <span>{String(p.value)}</span>
          if (p.data && applies(p.data, col) && requiredHere(p.data, col)) return <RequiredValue />
          return <EmptyValue />
        },
      }
    }

    const visible = data.columns.filter((c) => c.defaultVisible)
    const groups = new Map<string, SheetColumn[]>()
    for (const c of visible) groups.set(c.group, [...(groups.get(c.group) ?? []), c])

    const identity: ColGroupDef<SheetRow> = {
      groupId: 'identity',
      headerName: 'Identity',
      marryChildren: true,
      children: [
        { colId: 'sku', headerName: 'SKU', width: 170, pinned: 'left', lockPinned: true, cellClass: 'nds-ag-cell nds-cell-is-locked', valueGetter: (p) => p.data?.sku ?? null, cellRenderer: (p: ICellRendererParams) => (p.value ? <SkuTag>{p.value}</SkuTag> : <EmptyValue />), headerTooltip: 'The master key — never edited on the sheet' },
        { colId: 'completeness', headerName: 'Master', width: 86, pinned: 'left', lockPinned: true, ...numericColumn, valueGetter: (p) => p.data?.completeness.overall.pct ?? null, headerTooltip: 'Filled ÷ applicable master attributes', cellRenderer: (p: ICellRendererParams<SheetRow>) => (p.value == null ? <EmptyValue /> : <span className={p.value === 100 ? 'nds-cell-strong' : p.value < 40 ? 'nds-cell-stock-low' : undefined}>{p.value}%</span>) },
      ],
    }

    // The pinned pair keeps the group name "Identity"; everything else the API filed under Identity
    // becomes "Master". A `marryChildren` group that straddles the pinned boundary is rendered TWICE
    // by AG — measured on real data as two adjacent IDENTITY headers.
    const attrGroups: ColGroupDef<SheetRow>[] = [...groups.entries()]
      .map(([g, cols]) => [g === 'Identity' ? 'Master' : g, cols] as const)
      .map(([g, cols]) => ({
        groupId: g,
        headerName: g === 'Content' ? `Content · ${locale.toUpperCase()}` : g,
        marryChildren: true,
        children: cols.filter((c) => c.key !== 'sku').map(build),
      }))
      .filter((g) => g.children.length > 0)

    const readiness: ColGroupDef<SheetRow> = {
      groupId: 'readiness',
      headerName: `Readiness · ${data.market}`,
      marryChildren: true,
      children: data.coordinates.map((c) => ({
        colId: `ready:${coordKey(c)}`,
        headerName: c.label,
        width: 160,
        sortable: false,
        cellClass: 'nds-ag-cell nds-cell-is-locked',
        valueGetter: (p: ValueGetterParams<SheetRow>): ReadinessValue | null => {
          const r = p.data?.readiness[coordKey(c)]
          if (!r) return null
          return { state: r.state, issues: r.issues.map((i) => i.message), ref: r.ref }
        },
        cellRenderer: ReadinessCell,
      })),
    }

    /**
     * MS.6 — what each channel is ACTUALLY carrying, and where it has stopped following the master.
     *
     * Measured on the real IT catalogue: 232 of 525 listings carry `followMasterPrice: false` and 240
     * `followMasterTitle: false` — nearly half have diverged, and nothing in the console showed it.
     * (Those are legitimate legacy pins: the value lives in the `price` column rather than
     * `priceOverride`, and the resolver falls back to it.)
     *
     * READ ONLY, deliberately. `PATCH /products/:id/channel-pricing` pins a field when you write a
     * price, but there is NO route that sets a follow flag back to true — `price: null` is explicitly
     * ignored. A control that can pin but never un-pin is a trap: the operator breaks inheritance by
     * accident and cannot undo it from here. So the sheet shows the divergence and the flat-file
     * surfaces keep the edit until that route exists (docs §14).
     */
    const channelGroup: ColGroupDef<SheetRow> = {
      groupId: 'channel',
      headerName: `Channel · ${data.market}`,
      marryChildren: true,
      children: data.coordinates.flatMap((c) => {
        const k = coordKey(c)
        return [
          {
            colId: `price:${k}`,
            headerName: `${c.label} price`,
            width: 120,
            sortable: false,
            ...numericColumn,
            cellClass: [...numericColumn.cellClass, 'nds-cell-is-locked'],
            headerTooltip: `What ${c.label} is actually carrying. Read-only here — edit it on the channel surface.`,
            valueGetter: (p: ValueGetterParams<SheetRow>) => p.data?.listings[k]?.price ?? null,
            valueFormatter: (p) => formatGridValue('eur', p.value).text,
          },
          {
            colId: `follows:${k}`,
            headerName: `${c.label} price follows`,
            width: 170,
            sortable: false,
            // MS.7 — now a CONTROL, because un-pinning finally has a route. It governs the PRICE
            // flag specifically: one cell cannot set six flags without guessing which one was meant.
            ...selectEditor([{ value: 'true', label: 'Follows master' }, { value: 'false', label: 'Pinned' }]),
            editable: (p) => !!p.data?.listings[k],
            cellClass: (p) => (p.data?.listings[k] ? 'nds-ag-cell nds-cell-is-editable' : 'nds-ag-cell nds-cell-is-locked'),
            cellClassRules: rt,
            valueGetter: (p: ValueGetterParams<SheetRow>) => {
              const l = p.data?.listings[k]
              if (!l) return null
              return String(l.follows.followMasterPrice !== false)
            },
            valueSetter: (p: ValueSetterParams<SheetRow>) => {
              const l = p.data?.listings[k]
              if (!l) return false
              // Mutate in place: AG re-reads newValue from params.data right after this returns.
              l.follows = { ...l.follows, followMasterPrice: p.newValue === 'true' }
              return true
            },
            cellRenderer: (p: ICellRendererParams<SheetRow>) => (p.value == null ? <EmptyValue /> : <FollowsCell {...p} value={p.value === 'true'} of="master" />),
            tooltipValueGetter: (p) => {
              const l = p.data?.listings[k]
              if (!l) return `Not listed on ${c.label}`
              const pinned = Object.entries(l.follows).filter(([, v]) => !v).map(([f]) => f.replace(/^followMaster/, ''))
              const others = pinned.filter((f) => f !== 'Price')
              const head = l.follows.followMasterPrice === false
                ? `Price is PINNED on ${c.label} — the master no longer drives it. Setting this back to "Follows master" recomputes the price by the listing's rule and sends it to ${c.label} after a 30-second hold (a market in another currency keeps its own price).`
                : `Price follows the master on ${c.label}. Pinning keeps the price it has now; nothing is sent.`
              return others.length ? `${head}\nAlso pinned (not editable here): ${others.join(', ')}` : head
            },
          },
        ] as ColDef<SheetRow>[]
      }),
    }

    return [identity, ...attrGroups, channelGroup, readiness]
  }, [data, tracker])

  const onCellValueChanged = useCallback(
    (e: { data: SheetRow; colDef: { colId?: string }; api: GridApi<SheetRow>; newValue: unknown }) => {
      const d = dataRef.current
      const colId = e.colDef.colId
      if (!d || !colId) return
      // MS.7 — a follows cell is a ChannelListing flag, not a master cell: its own route.
      if (colId.startsWith('follows:')) {
        const [, channel, marketplace] = colId.split(':')
        void saveCell(e.api, tracker, e.data.id, colId, () =>
          setChannelFollows({ productId: e.data.id, channel, marketplace, field: 'price', follows: e.newValue === 'true' }),
        ).then((o) => {
          if (o.ok) setLastSavedAt(new Date().toISOString())
          refreshCounts()
          const n = e.api.getRowNode(e.data.id)
          if (n) e.api.refreshCells({ rowNodes: [n], force: true })
        })
        refreshCounts()
        return
      }

      const column = d.columns.find((c) => c.key === colId)
      if (!column) return

      void saveCell(e.api, tracker, e.data.id, colId, () => saveSheetCell({ row: e.data, column, value: e.newValue, locale: d.locale })).then((o) => {
        if (o.ok) {
          setLastSavedAt(new Date().toISOString())
          applyLocal(e.data.id, (row) => { row.values[colId] = { value: e.newValue, source: 'master', inheritedFrom: null, inherited: false } })
        }
        refreshCounts()
        // Readiness and completeness are derived from the row, and a PARENT's value is what every
        // variation inherits — so the row and its whole family repaint.
        const node = e.api.getRowNode(e.data.id)
        const family = node ? [node, ...(node.childrenAfterGroup ?? [])] : []
        if (family.length) e.api.refreshCells({ rowNodes: family, force: true })
      })
      refreshCounts()
    },
    [tracker, refreshCounts, applyLocal],
  )

  const rows = data?.rows ?? []
  const getRowId = useCallback((p: { data: SheetRow }) => p.data.id, [])
  const getDataPath = useCallback((d: SheetRow) => (d.parentId ? [d.parentId, d.id] : [d.id]), [])
  const autoGroupColumnDef = useMemo<ColDef<SheetRow>>(() => ({ headerName: '', colId: 'product', pinned: 'left', lockPinned: true, lockPosition: 'left', width: 76, cellRenderer: ProductCell, cellClass: 'nds-ag-cell', suppressHeaderMenuButton: true, headerTooltip: 'Family — a parent and its variations' }), [])
  const rowSelection = useMemo(() => gridSelection<SheetRow>(), [])
  const defaultColDef = useMemo<ColDef<SheetRow>>(() => ({ sortable: false, resizable: true, suppressHeaderMenuButton: true }), [])
  const onSelectionChanged = useCallback((e: { api: GridApi<SheetRow> }) => setSelected(e.api.getSelectedNodes().map((n) => n.data!.id)), [])
  const onGridReady = useCallback((e: GridReadyEvent<SheetRow>) => { apiRef.current = e.api }, [])
  const processDataFromClipboard = useMemo(
    () => withoutClipboardEnd(sheetPasteProcessor<SheetRow>((data?.columns ?? []).filter((c) => c.defaultVisible).map((c) => ({ colId: c.key, headerName: c.label })))),
    [data],
  )
  const selectedRows = useMemo(() => (data?.rows ?? []).filter((r) => selected.includes(r.id)), [data, selected])
  const appliesFor = useCallback((row: SheetRow, col: SheetColumn) => columnApplies(col, row), [])

  const applyBulk = useCallback(
    async (column: SheetColumn, value: unknown) => {
      const d = dataRef.current
      if (!d) return { ok: false, updated: [], refused: [], skipped: [], error: 'The sheet is still loading' }
      const out = await bulkSetCells({ rows: selectedRows, column, value, locale: d.locale, applies: appliesFor })
      // A bulk fill carries no per-row version, so the page is refetched: readiness, completeness and
      // every row's version come back fresh rather than being guessed at locally.
      if (out.updated.length > 0) { setLastSavedAt(new Date().toISOString()); reload() }
      return out
    },
    [selectedRows, appliesFor, reload],
  )

  const markets = data?.availableMarkets ?? []
  const marketOptions = useMemo(() => markets.map((m) => ({ value: m, label: m })), [markets])

  const switchMarket = useCallback((next: string) => {
    setMarket(next)
    onMarketChange?.(next)
  }, [onMarketChange])

  const staleTypes = data?.schemaAge.filter((a) => Date.now() - new Date(a.fetchedAt).getTime() > 7 * 864e5) ?? []
  const amazonSchemaMissing = data?.schemaMissing.filter((m) => !m.startsWith('MASTER:')) ?? []

  return (
    <GridSheet
      height={height}
      toolbar={
        <GridToolbar
          count={
            selected.length > 0 ? (
              <>Selected <b>{selected.length}</b> {selected.length === 1 ? 'row' : 'rows'}</>
            ) : (
              <>
                <b>{data?.total ?? 0}</b> {data?.total === 1 ? 'product' : 'products'} · <b>{rows.length}</b> rows on this page · market <b>{market}</b>
              </>
            )
          }
          right={
            <>
              {marketOptions.length > 1 && (
                <SegmentedControl size="sm" options={marketOptions} value={market} onChange={switchMarket} ariaLabel="Market" />
              )}
              {/* `MASTER:` entries are the family schema's own note; the "without family" pill states that gap. */}
              {(staleTypes.length > 0 || amazonSchemaMissing.length > 0) && (
                <InfoTip
                  tip={
                    amazonSchemaMissing.length > 0
                      ? `No cached Amazon schema for ${amazonSchemaMissing.join(', ')} — those columns carry no length caps or closed lists.`
                      : `Length caps and lists come from a schema last fetched ${staleTypes.map((t) => `${t.productType} ${t.fetchedAt.slice(0, 10)}`).join(', ')}.`
                  }
                >
                  <Pill tone="warning" size="md"><AlertTriangle size={11} /> caps</Pill>
                </InfoTip>
              )}
              {/*
                Step 2.4 / R4 — a column that vanishes is worse than one that states why. The
                sheet now builds its coordinates from THESE products' listings, so a channel this
                page sells nothing on contributes no columns. That is deliberate, and it is said
                here rather than left to look like a missing feature.
              */}
              {(data?.coordinatesNotListed.length ?? 0) > 0 && (
                <InfoTip
                  tip={`No listing on ${data!.coordinatesNotListed.join(', ')} for the products on this page, so those columns are not shown. They return when a listing exists.`}
                >
                  <Pill tone="neutral" size="md"><EyeOff size={11} /> {data!.coordinatesNotListed.length} not listed</Pill>
                </InfoTip>
              )}
              {/*
                A-20 (R-14) / R4 — this sheet takes its columns from the channels, not from a product
                family, until every product has a family. Said here, with the count, so it does not
                read as the family's choice.
              */}
              {(data?.productsWithoutFamily?.count ?? 0) > 0 && (
                <InfoTip
                  tip={`${data!.productsWithoutFamily.count} of ${data!.productsWithoutFamily.of} products on this page have no product family. Until every product has one, this sheet takes its columns from the channels the products are listed on, not from a family.`}
                >
                  <Pill tone="neutral" size="md"><FolderX size={11} /> {data!.productsWithoutFamily.count} without family</Pill>
                </InfoTip>
              )}
              <Button size="sm" onClick={reload} disabled={loading}>{loading ? 'Loading…' : 'Reload'}</Button>
            </>
          }
        >
          {selected.length > 0 ? (
            <GridSelectionActions>
              <BulkSetControl rows={selectedRows} columns={data?.columns ?? []} applies={appliesFor} onApply={applyBulk} />
              <PublishControl rows={selectedRows} coordinates={data?.coordinates ?? []} onDone={reload} />
              <Button size="sm" variant="link" onClick={() => apiRef.current?.deselectAll()}>Clear</Button>
            </GridSelectionActions>
          ) : (
            <GridSearchSlot>
              <Input leadingIcon={<Search size={13} />} placeholder="Find a SKU or a name…" aria-label="Find" value={search} onChange={(e) => setSearch(e.target.value)} style={{ width: '100%' }} />
            </GridSearchSlot>
          )}
        </GridToolbar>
      }
      footer={
        <>
          <GridPager
            page={page}
            pageCount={Math.max(1, Math.ceil((data?.total ?? 0) / limit))}
            pageSize={limit}
            onPage={setPage}
            onPageSize={setLimit}
            pageSizes={PAGE_SIZES}
            left={<span className="nds-cell-muted">{data ? `${data.total} ${data.total === 1 ? 'product' : 'products'} · families per page` : ''}</span>}
          />
          <GridSheetStatus rows={rows.length} selected={selected.length} pending={pending} refused={refused} lastSavedAt={lastSavedAt}>
            <span className="nds-cell-muted">Type to edit · F2 · Enter ↓ · Tab → · drag the corner to fill · ⌘Z</span>
          </GridSheetStatus>
        </>
      }
    >
      {error ? (
        <div style={{ padding: 24, color: 'var(--nds-danger-text)' }}>
          Could not load the sheet: {error}{' '}
          <Button size="sm" onClick={reload}>Try again</Button>
        </div>
      ) : (
        <NexusGrid<SheetRow>
          fill
          {...SHEET_GRID_OPTIONS}
          suppressLastEmptyLineOnPaste
          rowData={rows}
          getRowId={getRowId}
          treeData
          flatTree
          getDataPath={getDataPath}
          groupDefaultExpanded={-1}
          autoGroupColumnDef={autoGroupColumnDef}
          columnDefs={columnDefs}
          defaultColDef={defaultColDef}
          groupHeaderHeight={30}
          rowSelection={rowSelection}
          onSelectionChanged={onSelectionChanged}
          onGridReady={onGridReady}
          onCellValueChanged={onCellValueChanged}
          processDataFromClipboard={processDataFromClipboard}
          loading={loading}
          tooltipShowDelay={300}
        />
      )}
    </GridSheet>
  )
}

export default MasterSheet
