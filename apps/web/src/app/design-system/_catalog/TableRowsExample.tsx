'use client'

/**
 * One structure for every fulfilment table (look/TABLE-RULES.md): every kind of row in one list. Below 720 px the same
 * rows are cards. Nothing is read or saved: "Glove" answers on "Try again", "Boot" never answers.
 */
import { useCallback, useMemo, useRef, useState } from 'react'
import { RowIdentity } from '@/app/fulfillment/_ui/table/RowIdentity'
import { childRowSelection, useChildRows, type ChildRowsControl } from '@/app/fulfillment/_ui/table/useChildRows'
import { childRowId } from '@/app/fulfillment/_ui/table/childRows'
import { useLazyChildren } from '@/app/fulfillment/_ui/table/useLazyChildren'
import { GridCard, NexusGrid, actionsColumn, numericColumn, type ColDef, type ICellRendererParams, type NexusGridProps } from '@/design-system/grid'
import { GridCardList, useCardList } from '@/design-system/grid/card-list'
import { DataGrid, type Column } from '@/design-system/grid/datagrid'
import { Button, SegmentedControl } from '@/design-system/primitives'

interface Row { id: string; kind: string; name: string; sku: string | null; lines: number; word: string; units: number; photo: string | null; document?: boolean; child?: boolean }

const picture = (fill: string) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><rect width="40" height="40" fill="${fill}"/></svg>`)}`
const NAVY = picture('#334e7a'); const RED = picture('#b23b3b'); const SAND = picture('#c9a227')

const ROWS: Row[] = [
  { id: 'jacket', kind: 'Parent', name: 'Touring Jacket', sku: 'DEMO-JKT', lines: 2, word: 'sizes', units: 24, photo: NAVY },
  { id: 'helmet', kind: 'Single', name: 'Jet Helmet', sku: 'DEMO-HLM', lines: 0, word: '', units: 5, photo: SAND },
  { id: 'transfer', kind: 'Document', name: 'TR-000128', sku: null, lines: 2, word: 'lines', units: 7, photo: null, document: true },
  { id: 'move', kind: 'Log row', name: 'Winter Gloves', sku: 'DEMO-GLV-M', lines: 1, word: 'other line', units: -1, photo: RED },
  { id: 'move-alone', kind: 'Log row, alone', name: 'Jet Helmet', sku: 'DEMO-HLM', lines: 0, word: '', units: -2, photo: SAND },
  { id: 'boot', kind: 'Reading', name: 'Adventure Boot', sku: 'DEMO-BOOT', lines: 3, word: 'sizes', units: 9, photo: NAVY },
  { id: 'glove', kind: 'Read failed', name: 'Summer Gloves', sku: 'DEMO-SGL', lines: 1, word: 'size', units: 4, photo: RED },
  { id: 'vest', kind: 'No lines', name: 'Hi-Vis Vest', sku: 'DEMO-VEST', lines: 1, word: 'size', units: 0, photo: SAND },
]
const child = (parent: string, id: string, name: string, sku: string, units: number, photo: string | null): Row =>
  ({ id: childRowId(parent, id), kind: 'Child', name, sku, lines: 0, word: '', units, photo, child: true })
const LINES: Record<string, Row[]> = {
  jacket: [child('jacket', 's', 'Size S', 'DEMO-JKT-S', 10, NAVY), child('jacket', 'm', 'Size M', 'DEMO-JKT-M', 14, null)],
  transfer: [child('transfer', 'a', 'Jet Helmet', 'DEMO-HLM', 5, SAND), child('transfer', 'b', 'Winter Gloves', 'DEMO-GLV-M', 2, RED)],
  move: [child('move', 'a', 'Winter Gloves', 'DEMO-GLV-L', -3, RED)],
  glove: [child('glove', 'm', 'Size M', 'DEMO-SGL-M', 4, RED)],
  vest: [],
}
const PHOTO_OF: Record<string, string | null> = Object.fromEntries(ROWS.map((r) => [r.id, r.photo]))
const START_OPEN: ReadonlySet<string> = new Set(['jacket', 'transfer', 'move', 'boot', 'glove', 'vest'])

const rowIdOf = (r: Row) => r.id
const hasLines = (r: Row) => r.lines > 0
const photoOf = (r: Row) => r.photo ?? PHOTO_OF[r.id.split('~')[0]] ?? null
/** The sizes of a product may be ticked here; the lines of a document or a log row may not (no action takes them). */
const canTick = (r: Row) => !r.child || r.id.startsWith('jacket') || r.id.startsWith('glove')
const SELECTION = childRowSelection<Row>({ selectAll: 'all', canTick })

const identity = (tree: ChildRowsControl<Row>, r: Row) => (
  <RowIdentity tree={tree} row={r} image={r.photo} fallbackImage={photoOf(r)} noPhoto={r.document} title={<b>{r.name}</b>} sku={r.sku} sub={r.lines ? `${r.sku ? '· ' : ''}${r.lines} ${r.word}` : undefined} />
)

const columnsFor = (tree: ChildRowsControl<Row>, act: (words: string) => void): ColDef<Row>[] => [
  {
    colId: 'product', headerName: 'Product', minWidth: 260, flex: 1, sortable: false,
    valueGetter: (p) => p.data?.name,
    cellRenderer: ({ data }: ICellRendererParams<Row>) => data && identity(tree, data),
  },
  { colId: 'kind', headerName: 'Row', width: 130, sortable: false, valueGetter: (p) => p.data?.kind },
  { colId: 'units', headerName: 'Units', width: 90, ...numericColumn, sortable: false, valueGetter: (p) => p.data?.units },
  actionsColumn<Row>({ primary: (r) => (r.child ? [] : [{ id: 'open', label: 'Open', onSelect: () => act(`Button: ${r.name}`) }]), items: () => [], menuLabel: (r) => `More for ${r.name}` }),
]

const CARD_COLUMNS: ColDef<Row>[] = [
  { colId: 'product', headerName: 'Product', valueGetter: (p) => p.data?.name },
  { colId: 'sku', headerName: 'SKU' },
  { colId: 'kind', headerName: 'Row', valueGetter: (p) => p.data?.kind },
  { colId: 'units', headerName: 'Units', valueGetter: (p) => p.data?.units },
  { colId: 'open', headerName: '' },
]

export function TableRowsExample() {
  const cards = useCardList()
  const [said, setSaid] = useState('nothing yet')
  const [ticked, setTicked] = useState<string[]>([])
  const [open, setOpen] = useState(START_OPEN)
  const [kind, setKind] = useState<'nexus' | 'data'>('nexus')
  const tries = useRef(0)
  const read = useCallback(async (id: string): Promise<Row[] | null> => {
    if (id === 'boot') return new Promise(() => {})
    if (id === 'glove' && tries.current++ < 2) return null
    return LINES[id] ?? []
  }, [])
  const lines = useLazyChildren<Row>(read, 'The sizes could not be read.')
  const { childrenOf, failed, load } = lines
  const tree = useChildRows<Row>({
    rows: ROWS,
    rowId: rowIdOf,
    hasChildren: hasLines,
    childrenOf: useCallback((r: Row) => childrenOf(r.id), [childrenOf]),
    failed: useCallback((r: Row) => failed(r.id), [failed]),
    load: (r) => void load(r.id),
    // The page owns what is open here; leave both out and the hook starts closed and keeps it.
    open,
    onToggle: useCallback((r: Row, nextOpen: boolean) => setOpen((o) => (nextOpen ? new Set(o).add(r.id) : new Set([...o].filter((id) => id !== r.id)))), []),
    linesWords: (r) => `${r.lines} ${r.word}`,
    nameOf: (r) => r.name,
  })
  const { control } = tree
  const columnDefs = useMemo(() => columnsFor(control, setSaid), [control])
  const onRowClicked = useCallback<NonNullable<NexusGridProps<Row>['onRowClicked']>>((e) => { if (e.data) setSaid(`Row: ${e.data.name}`) }, [])
  const onSelectionChanged = useCallback<NonNullable<NexusGridProps<Row>['onSelectionChanged']>>((e) => setTicked(e.api.getSelectedRows().map((r) => r.id)), [])

  const dataColumns = useMemo<Column<Row>[]>(() => [
    { key: 'product', label: 'Product', width: 300, sticky: true, render: (r) => identity(control, r) },
    { key: 'kind', label: 'Row', width: 130, render: (r) => r.kind },
    { key: 'units', label: 'Units', width: 90, numeric: true, render: (r) => r.units },
    { key: 'actions', label: '', width: 90, stickyRight: true, render: (r) => (r.child ? null : <Button size="sm" onClick={() => setSaid(`Button: ${r.name}`)}>Open</Button>) },
  ], [control])

  return <section id="table-rows-example" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--nds-space-8)', marginBlock: 'var(--nds-space-24)' }}>
    <h3>One table structure — <code>useChildRows</code> · <code>RowIdentity</code></h3>
    <p>Tick box, chevron or empty slot, photo, name and SKU, values, actions last. A child is a real row with the same parts. The chevron never opens the row.</p>
    {!cards && (
      <SegmentedControl ariaLabel="Grid" size="sm" value={kind} onChange={(v) => setKind(v as 'nexus' | 'data')} options={[{ value: 'nexus', label: 'NexusGrid' }, { value: 'data', label: 'DataGrid' }]} />
    )}
    {cards ? (
      <GridCardList<Row>
        touch
        label="Every kind of row"
        rows={tree.list}
        rowId={rowIdOf}
        columns={CARD_COLUMNS}
        fields={{
          sku: { role: 'subtitle', draw: (r) => r.sku },
          open: { role: 'footer', hideWhileSelecting: true, draw: (r) => (r.child ? null : <Button onClick={() => setSaid(`Button: ${r.name}`)}>Open</Button>) },
        }}
        photo={(r) => (r.document ? null : { src: photoOf(r) })}
        tree={tree.cardTree}
        selection={{ selected: ticked, onChange: setTicked, actions: <span>{ticked.length} ticked</span> }}
        isRowSelectable={(r) => (canTick(r) ? null : 'No action takes this line')}
      />
    ) : kind === 'data' ? (
      <DataGrid<Row>
        rows={ROWS}
        rowKey={rowIdOf}
        columns={dataColumns}
        expanded={tree.open}
        getSubRows={(r) => [...(childrenOf(r.id) ?? [])]}
        renderExpanded={tree.note}
        selectable
        subRowSelectable
        rowSelectable={canTick}
        selected={new Set(ticked)}
        onSelectedChange={(ids) => setTicked([...ids])}
      />
    ) : (
      <GridCard>
        <NexusGrid<Row> density="compact" rows="two-line" domLayout="autoHeight" suppressCellFocus={false} columnDefs={columnDefs} rowSelection={SELECTION} onRowClicked={onRowClicked} onSelectionChanged={onSelectionChanged} {...tree.gridProps} />
      </GridCard>
    )}
    <p role="status" id="table-rows-said" style={{ fontSize: 'var(--nds-font-size-sm)' }}>Last: {said} · Ticked: {ticked.length}</p>
  </section>
}
