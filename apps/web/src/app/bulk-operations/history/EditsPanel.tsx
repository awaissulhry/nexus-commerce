'use client'

/**
 * Bulk operations › History › Edits (HIST-2, board History-edits): every save of the product sheet (Edit in bulk, the
 * studio), newest first, ONE line per operation (the server groups its requests).
 *   filters  Who · When (on the server) · Clear
 *   grid     When (+ how long ago) · Who · Where · Products · Cells (+ the fields) · Result (+ the first reason) · From
 *   footer   "Showing 1–50" · Previous / Next page (the server's cursor)
 *   note     one save is one ⌘Z; older saves show no person
 * The row opens the save (EditDetailModal): each cell before → after, grouped by product. No tick boxes: nothing is
 * done to saves in bulk.
 */
import { memo, useCallback, useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight, Info } from 'lucide-react'
import { Banner } from '@/design-system/components'
import { FilterBar } from '@/design-system/patterns'
import { GridCard, GridNoRowsOverlay, GridToolbar, NexusGrid, type ColDef, type ICellRendererParams, type NexusGridProps } from '@/design-system/grid'
import { Button, Pill, Skeleton } from '@/design-system/primitives'
import { EditDetailModal } from './EditDetailModal'
import { useActors, type SheetSavesState } from './historyApi'
import {
  DEFAULT_EDITS_WHEN, EDITS_NOTE, EDITS_PAGE, EDITS_WHEN, actorOptions, agoWords, dayAndTime, fieldsWords, saveCountWords, saveResult, sourceWords,
  type SheetSaveLine,
} from './historyModel'
import s from './history.module.css'

export interface EditsFilters { who: string[]; when: string }

type Cell = ICellRendererParams<SheetSaveLine>

const WhenCell = memo(function WhenCell({ data }: Cell) {
  if (!data) return null
  const { day, time } = dayAndTime(data.savedAt)
  return (
    <span className={s.stack}>
      <span className={s.name}>{`${day} ${time}`}</span>
      <span className={s.sub}>{agoWords(data.savedAt)}</span>
    </span>
  )
})

const CellsCell = memo(function CellsCell({ data }: Cell) {
  if (!data) return null
  const fields = fieldsWords(data.fields)
  return (
    <span className={s.stack}>
      <span className={s.nums}>{data.cells.toLocaleString('en-GB')}</span>
      <span className={s.sub} title={fields}>{fields}</span>
    </span>
  )
})

const ResultCell = memo(function ResultCell({ data }: Cell) {
  if (!data) return null
  const r = saveResult(data)
  return (
    <span className={s.stackStart}>
      <Pill tone={r.tone}>{r.words}</Pill>
      {r.note && <span className={s.sub} title={r.note}>{r.note}</span>}
    </span>
  )
})

/** The board's columns and widths; Where takes the room that is left (no dead space). */
const EDIT_COLUMNS: ColDef<SheetSaveLine>[] = [
  { colId: 'when', headerName: 'When', width: 150, cellRenderer: WhenCell, sort: 'desc', sortable: true, valueGetter: (p) => p.data?.savedAt ?? '' },
  { colId: 'who', headerName: 'Who', width: 150, valueGetter: (p) => p.data?.who ?? '—', sortable: true },
  { colId: 'where', headerName: 'Where', flex: 1, minWidth: 150, valueGetter: (p) => p.data?.where ?? '—', sortable: true },
  { colId: 'products', headerName: 'Products', width: 118, type: 'rightAligned', field: 'products', sortable: true },
  { colId: 'cells', headerName: 'Cells', width: 200, cellRenderer: CellsCell, valueGetter: (p) => p.data?.cells ?? 0, sortable: true },
  { colId: 'result', headerName: 'Result', width: 220, cellRenderer: ResultCell, valueGetter: (p) => (p.data ? saveResult(p.data).words : ''), sortable: true },
  { colId: 'from', headerName: 'From', width: 150, valueGetter: (p) => sourceWords(p.data?.source ?? null), sortable: true },
]

export interface EditsPanelProps {
  saves: SheetSavesState
  filters: EditsFilters
  onFilters: (next: EditsFilters) => void
}

export default function EditsPanel({ saves, filters, onFilters }: EditsPanelProps) {
  const [openKey, setOpenKey] = useState<string | null>(null)
  const people = actorOptions(useActors('saves'))
  const all = saves.rows
  const rowData = useMemo(() => all ?? [], [all])
  const active = (filters.who.length ? 1 : 0) + (filters.when !== DEFAULT_EDITS_WHEN ? 1 : 0)
  const clear = useCallback(() => onFilters({ who: [], when: DEFAULT_EDITS_WHEN }), [onFilters])

  const getRowId = useCallback((p: { data: SheetSaveLine }) => p.data.key, [])
  const onRowClicked = useCallback<NonNullable<NexusGridProps<SheetSaveLine>['onRowClicked']>>((e) => {
    const target = (e.event?.target ?? null) as HTMLElement | null
    if (target?.closest?.('a, button, [role="dialog"]')) return
    if (e.data) setOpenKey(e.data.key)
  }, [])
  const onCellKeyDown = useCallback<NonNullable<NexusGridProps<SheetSaveLine>['onCellKeyDown']>>((e) => {
    const key = e.event as KeyboardEvent | null | undefined
    if (key?.key !== 'Enter' || !e.data) return
    setOpenKey(e.data.key)
  }, [])
  const noRowsParams = useMemo(() => (active > 0
    ? { title: 'No save matches this filter', message: 'Pick another person or a longer time.', action: { label: 'Show every save', onClick: clear } }
    : { title: 'No sheet saves yet', message: 'A save of the product sheet appears here.' }), [active, clear])

  const shown = rowData.length
  const from = saves.page * EDITS_PAGE + 1
  const keys = useMemo(() => rowData.map((r) => r.key), [rowData])

  return (
    <>
      <FilterBar
        layout="inline"
        dimensions={[
          { key: 'who', label: 'Who', kind: 'multiselect', options: people, value: filters.who, onChange: (v) => onFilters({ ...filters, who: v }), placeholder: 'Anyone', heldReason: people.length === 0 ? 'Nobody has saved the sheet yet' : null },
          { key: 'when', label: 'When', kind: 'listbox', options: EDITS_WHEN.map((c) => ({ value: c.value, label: c.label })), value: filters.when, onChange: (v) => onFilters({ ...filters, when: v }) },
        ]}
        onClear={clear}
        activeCount={active}
      />

      {saves.error && (
        <Banner
          tone="danger"
          title={all ? 'The saves could not be read again. They show what was read last.' : 'The sheet saves could not be read.'}
          action={<Button size="sm" onClick={() => void saves.refresh()} heldReason={saves.loading ? 'Reading the list…' : undefined}>Try again</Button>}
        >
          {saves.error}
        </Banner>
      )}

      {(all || !saves.error) && (
        <GridCard
          toolbar={<GridToolbar count={all ? <><b>{shown.toLocaleString('en-GB')}</b> {saveCountWords(shown)} on this page</> : '—'} />}
          footer={all ? (
            <div className={s.pager}>
              <span>{shown === 0 ? 'Nothing to show' : `Showing ${from.toLocaleString('en-GB')}–${(from + shown - 1).toLocaleString('en-GB')}`}</span>
              <span className={s.pagerButtons}>
                <Button size="sm" variant="ghost" aria-label="Previous page" heldReason={saves.page === 0 ? 'This is the first page' : undefined} onClick={saves.previous}>
                  <ChevronLeft size={14} aria-hidden />
                </Button>
                <Button size="sm" variant="ghost" aria-label="Next page" heldReason={saves.hasNext ? undefined : 'This is the last page'} onClick={saves.next}>
                  <ChevronRight size={14} aria-hidden />
                </Button>
              </span>
            </div>
          ) : undefined}
        >
          {!all ? (
            <div className={s.pad}><Skeleton height={320} /></div>
          ) : (
            <NexusGrid<SheetSaveLine>
              domLayout="autoHeight"
              rows="two-line"
              rowData={rowData}
              columnDefs={EDIT_COLUMNS}
              getRowId={getRowId}
              onRowClicked={onRowClicked}
              onCellKeyDown={onCellKeyDown}
              noRowsOverlayComponent={GridNoRowsOverlay}
              noRowsOverlayComponentParams={noRowsParams}
            />
          )}
        </GridCard>
      )}

      <p className={s.note}>
        <Info size={14} aria-hidden className={s.noteIcon} />
        <span>{EDITS_NOTE}</span>
      </p>

      {openKey && (
        <EditDetailModal
          saveKey={openKey}
          known={rowData.find((row) => row.key === openKey)}
          nav={keys.includes(openKey) ? { ids: keys, current: openKey, onGo: setOpenKey, noun: 'save' } : undefined}
          onClose={() => setOpenKey(null)}
        />
      )}
    </>
  )
}
