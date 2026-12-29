'use client'

/**
 * The inventory editor — the modal behind the Available cell.
 *
 * One AG Grid for both cases (a family's variations, or a single product as a one-row family),
 * edited like a spreadsheet, applied as ONE audited batch: every change the operator has typed
 * sits in `pending` until Apply, with one reason and one note for the batch. Each typed on-hand
 * keeps the base the person saw; the server books it only while the on-hand is still that number
 * and answers per change; a refused cell stays pending and marked (a sale in between moves its
 * base to the current number), a confirmed one clears. Nothing here writes a number the server
 * has not confirmed. After an Apply its Undo stands beside the words: the saved cells go back to the number they had, and a cell
 * that moved since stays and is named.
 *
 * Cases (Step 3): a typed sealed count (one per case size) sits in `pendingCases` and travels in
 * the SAME change as that cell's on-hand, so the server writes and checks them in one transaction.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { SteadyWords } from '@/app/_shared/steady-words/SteadyWords'
import { Redo2, Search, Undo2 } from 'lucide-react'

import { Modal, Combobox, Listbox, MultiSelect } from '@/design-system/components'
import { GridToolbar } from '@/design-system/patterns'
import { Input, Button, Pill } from '@/design-system/primitives'
import { GridFooterSpacer, GridFooterStrip, GridPanel, undoShortcut, type GridApi } from '@/design-system/grid'
import { needsPermission } from '@/app/fulfillment/_lib/heldWords'
import { useAuth } from '@/lib/auth/AuthProvider'
import { refusedCells } from '@/lib/refused-cells'
import { NOT_A_COUNT, countProblem } from '@/lib/typed-count'
import { useInventoryEditor, type InventoryEditorTarget } from './useInventoryEditor'
import type { DensityMode } from './density'
import { InventoryGrid, OPTIONAL_COLUMN_KINDS, OPTIONAL_COLUMN_LABELS, optionalKindsOf, type OptionalColumnKind } from './InventoryGrid'
import {
  casesFailKey, changesOf, countOf, DEFAULT_REASON, editorModeForRow, keepCasesOf, keepRefusedEdits, movedMessage, pendingCellCount, pendingKey, REASON_OPTIONS, refusedColumn, undoOf, withCasesEdit, withEdit,
  type CellChange, type MatrixRow, type PendingEdit,
} from './inventoryEditor.logic'
import { StockSteps, type Typed } from './stockSteps'
import styles from './styles.module.css'

/** Which optional columns the operator has hidden; remembered per browser. */
const COLUMNS_KEY = 'products-next:inventory-editor:hidden-columns'
const readHidden = (): OptionalColumnKind[] => {
  try {
    const raw = JSON.parse(localStorage.getItem(COLUMNS_KEY) ?? '[]')
    return Array.isArray(raw) ? raw.filter((k): k is OptionalColumnKind => (OPTIONAL_COLUMN_KINDS as readonly string[]).includes(k)) : []
  } catch { return [] }
}

export interface InventoryEditorModalProps {
  row: InventoryEditorTarget | null
  density: DensityMode
  onClose: () => void
  /** The dialog's title; absent = the product's name (the Products page). The Matrix passes "Stock · <SKU>". */
  title?: string
  /** The line under the title; absent = SKU · variations · locations. The Matrix passes the product's name. */
  subtitle?: ReactNode
}

export function InventoryEditorModal({ row, density, onClose, title, subtitle: subtitleProp }: InventoryEditorModalProps) {
  const open = row != null
  const single = row ? editorModeForRow(row) === 'list' : true
  const { loading, error, model, reload, applyBatch } = useInventoryEditor(row)
  const { status, has } = useAuth()
  const mayNot = status !== 'authed' || has('inventory.adjust') ? null : needsPermission('Adjust stock', 'save a count')

  const [pending, setPending] = useState<Map<string, PendingEdit>>(new Map())
  const [pendingCases, setPendingCases] = useState<Map<string, number>>(new Map())
  const [failed, setFailed] = useState<Map<string, string>>(new Map())
  const [selected, setSelected] = useState<string[]>([])
  const [reason, setReason] = useState<string>(DEFAULT_REASON)
  const [notes, setNotes] = useState('')
  const [search, setSearch] = useState('')
  const [confirmDiscard, setConfirmDiscard] = useState(false)
  const [applying, setApplying] = useState(false)
  const [message, setMessage] = useState<{ text: string; tone: 'success' | 'danger'; undo?: CellChange[] } | null>(null)
  const [history, setHistory] = useState({ undo: 0, redo: 0 })
  const [setLocation, setSetLocation] = useState<string>('')
  const [setValue, setSetValue] = useState('')
  const [gridApi, setGridApi] = useState<GridApi<never> | null>(null)
  const [hiddenKinds, setHiddenKinds] = useState<OptionalColumnKind[]>([])
  useEffect(() => { setHiddenKinds(readHidden()) }, [])
  const setVisibleKinds = useCallback((visible: string[]) => {
    // A kind this product does not offer (Cases without a case size) keeps the choice made elsewhere.
    const offered: readonly OptionalColumnKind[] = model ? optionalKindsOf(model) : OPTIONAL_COLUMN_KINDS
    const hidden = OPTIONAL_COLUMN_KINDS.filter((k) => (offered.includes(k) ? !visible.includes(k) : hiddenKinds.includes(k)))
    setHiddenKinds(hidden)
    try { localStorage.setItem(COLUMNS_KEY, JSON.stringify(hidden)) } catch { /* the choice just won't survive a reload */ }
  }, [model, hiddenKinds])

  /** What is typed right now, ahead of React's next draw: many cells of one paste change it one after the other. */
  const typed = useRef<{ pending: Map<string, PendingEdit>; cases: Map<string, number> }>({ pending, cases: pendingCases })
  typed.current = { pending, cases: pendingCases }
  const [steps] = useState(() => new StockSteps())
  const put = useCallback((next: Typed) => {
    const now = { pending: new Map(next.pending), cases: new Map(next.cases) }
    typed.current = now
    setPending(now.pending); setPendingCases(now.cases)
  }, [])
  /** One press is one step. The grid hands over all cells of a paste or a fill in one go, so the step ends right after it. */
  const change = useCallback((next: (now: Typed) => Typed) => {
    steps.begin(typed.current)
    put(next(typed.current))
    setTimeout(() => { steps.end(typed.current); setHistory(steps.size) }, 0)
  }, [steps, put])
  const step = useCallback((way: 'undo' | 'redo') => {
    const to = way === 'undo' ? steps.undo(typed.current) : steps.redo(typed.current)
    if (!to) return
    put(to)
    setHistory(steps.size); setFailed(new Map()); setMessage(null)
  }, [steps, put])
  const forgetSteps = useCallback(() => { steps.forget(); setHistory({ undo: 0, redo: 0 }) }, [steps])
  // ⌘Z anywhere in the window. A field that is being typed in keeps its own.
  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => {
      const way = undoShortcut(event)
      if (!way || event.defaultPrevented || (event.target instanceof HTMLElement && event.target.closest('input:not([type="checkbox"]), textarea, [contenteditable="true"]'))) return
      event.preventDefault()
      step(way)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open, step])

  // A fresh product is a fresh session: nothing pending carries over.
  useEffect(() => {
    setPending(new Map()); setPendingCases(new Map()); setFailed(new Map()); setSelected([]); setReason(DEFAULT_REASON); setNotes('')
    setSearch(''); setConfirmDiscard(false); setMessage(null); forgetSteps(); setSetValue('')
  }, [row?.id, forgetSteps])

  const editableLocations = useMemo(() => (model?.columns ?? []).filter((c) => c.editable), [model])

  /*
   * Focus (Matrix polish, Owner 2026-10-08): the editor opens on its first FIELD — the first row's first editable On hand
   * cell, so a keyboard open can type at once — never on the ✕. The DS Modal focuses its first focusable (the ✕) on
   * open, before the grid has loaded: the box itself holds focus meanwhile (it draws no ring), then the cell takes it.
   * Only while nothing inside was chosen yet (a click in the meantime wins).
   */
  const focusedFirst = useRef(false)
  useEffect(() => {
    focusedFirst.current = false
    if (!open) return
    const active = document.activeElement
    if (active instanceof HTMLElement && active.matches('.nds-modal-x')) active.closest<HTMLElement>('[role="dialog"]')?.focus()
  }, [open, row?.id])
  useEffect(() => {
    if (!gridApi || !model || focusedFirst.current) return
    const first = editableLocations[0]
    const active = document.activeElement
    const untouched = active instanceof HTMLElement && (active.matches('[role="dialog"]') || active.matches('.nds-modal-x'))
    if (!first || !untouched || (model.rows.length ?? 0) === 0) return
    focusedFirst.current = true
    gridApi.setFocusedCell(0, `onhand:${first.locationId}`)
  }, [gridApi, model, editableLocations])
  useEffect(() => {
    if (!setLocation || !editableLocations.some((c) => c.locationId === setLocation)) setSetLocation(editableLocations[0]?.locationId ?? '')
  }, [editableLocations, setLocation])

  /** Every edit path — keystroke, fill, paste, undo, "Set selected" — lands here, On hand or Cases. */
  const onEdit = useCallback((r: MatrixRow, locationId: string, value: unknown, kind: 'onhand' | 'cases' = 'onhand', unitsPerCase?: number) => {
    if (kind === 'onhand') change((now) => ({ ...now, pending: withEdit(now.pending, r, locationId, value) }))
    else if (unitsPerCase !== undefined) change((now) => ({ ...now, cases: withCasesEdit(now.cases, r, locationId, unitsPerCase, value, now.pending) }))
    // The cell's change is a new one: the last Apply's refusal of it no longer stands (a count that still
    // does not fit the units stays red from the live check).
    setFailed((prev) => {
      const keys = [pendingKey(r.productId, locationId), casesFailKey(r.productId, locationId)]
      if (!keys.some((k) => prev.has(k))) return prev
      const next = new Map(prev); for (const k of keys) next.delete(k); return next
    })
    setMessage(null)
  }, [change])

  /** Cells that were given no count (typed, pasted, cleared) keep their number; one line says it, for a whole paste too. */
  const [onRefused] = useState(() => refusedCells((text) => setMessage({ text, tone: 'danger' })))

  const setSelectedTo = useCallback(() => {
    if (!model || !setLocation) return
    const n = countOf(setValue)
    if (n === null) { setMessage({ text: countProblem(setValue) ?? NOT_A_COUNT, tone: 'danger' }); return }
    change((now) => ({
      ...now,
      pending: selected.reduce((next, id) => {
        const r = model.rows.find((x) => x.productId === id)
        return r ? withEdit(next, r, setLocation, n) : next
      }, now.pending),
    }))
    setMessage(null)
  }, [model, selected, setLocation, setValue, change])

  const pendingCount = pendingCellCount(pending, pendingCases)
  const apply = useCallback(async () => {
    if (!pendingCount || applying) return
    setApplying(true)
    setMessage(null)
    const changes = changesOf(pending, pendingCases), sent = { pending, cases: pendingCases }
    const rows = model?.rows ?? []
    const res = await applyBatch({ reason, notes: notes.trim() || undefined, changes })
    setApplying(false)
    if (!res.ok) { setMessage({ text: res.error, tone: 'danger' }); return }
    // A refused change keeps its cell pending (On hand and Cases alike); the red goes on the cell it concerns.
    const refusedCells = new Set<string>()
    const refused = new Map<string, string>()
    let applied = 0
    for (const r of res.results) {
      if (r.ok) { applied += 1; continue }
      const key = pendingKey(r.productId, r.locationId)
      refusedCells.add(key)
      const change = changes.find((c) => c.productId === r.productId && c.locationId === r.locationId)
      refused.set(refusedColumn(change, r.code) === 'cases' ? casesFailKey(r.productId, r.locationId) : key, r.error ?? 'Refused')
    }
    // A cell refused because stock moved meanwhile stays pending on the server's current number.
    setPending((prev) => keepRefusedEdits(prev, res.results, sent.pending))
    setPendingCases((prev) => keepCasesOf(prev, refusedCells, sent.cases))
    setFailed(refused)
    forgetSteps()
    const back = undoOf(changes, res.results, (c, size) => rows.find((r) => r.productId === c.productId)?.cells[c.locationId]?.cases?.find((x) => x.unitsPerCase === size)?.cases ?? 0)
    const undo = back.length ? { undo: back } : {}
    const moved = movedMessage(res.results.flatMap((r) => {
      const edit = sent.pending.get(pendingKey(r.productId, r.locationId))
      if (r.ok || r.code !== 'STALE_ON_HAND' || typeof r.current !== 'number' || !edit) return []
      return [{ sku: rows.find((x) => x.productId === r.productId)?.sku ?? '', code: model?.columns.find((c) => c.locationId === r.locationId)?.locationCode ?? '', seen: edit.seen, now: r.current, value: edit.value }]
    }))
    const others = res.results.filter((r) => !r.ok && r.code !== 'STALE_ON_HAND').length
    setMessage(
      moved ? { text: [applied ? `${applied} applied.` : '', others ? `${others} refused, hover a red cell for why.` : '', moved].filter(Boolean).join(' '), tone: 'danger', ...undo }
      : refusedCells.size
        ? { text: `${applied} applied · ${refusedCells.size} refused — hover a red cell for why`, tone: 'danger', ...undo }
        : { text: `${applied} ${applied === 1 ? 'change' : 'changes'} applied`, tone: 'success', ...undo },
    )
  }, [pending, pendingCases, pendingCount, applying, applyBatch, reason, notes, model, forgetSteps])
  /** Takes the last Apply back, once. The numbers go to the channels as after any count. */
  const undoApplied = useCallback(async (changes: CellChange[]) => {
    if (applying) return
    setApplying(true)
    const res = await applyBatch({ reason: 'INVENTORY_COUNT', notes: '[UNDO]', changes })
    setApplying(false)
    if (!res.ok) { setMessage({ text: `Could not undo: ${res.error}`, tone: 'danger', undo: changes }); return }
    const left = res.results.filter((r) => !r.ok)
    setMessage(left.length
      ? { text: `${left.length} of ${changes.length} ${left.length === 1 ? 'stays as it is' : 'stay as they are'}: ${left[0].error ?? 'the count moved since'}`, tone: 'danger' }
      : { text: changes.length === 1 ? 'The old count is back' : 'The old counts are back', tone: 'success' })
  }, [applying, applyBatch])

  /**
   * Close asks first when there is unapplied work; the DS modal routes Esc, ✕ and the backdrop here too. Asking again
   * keeps the question up: only its own Discard button throws the work away — a second Esc used to discard it unasked.
   */
  const requestClose = useCallback(() => {
    if (pendingCount) { setConfirmDiscard(true); return }
    onClose()
  }, [pendingCount, onClose])

  const rowCount = model?.rows.length ?? 0
  // A passed name (the Matrix) can be long: two lines at most, the whole name on hover.
  const subtitle = typeof subtitleProp === 'string' ? <span className={styles.ieSubtitle} title={subtitleProp}>{subtitleProp}</span>
    : subtitleProp !== undefined ? subtitleProp : row
    ? [row.sku, single ? null : `${rowCount} ${rowCount === 1 ? 'variation' : 'variations'}`, model ? `${model.columns.length} ${model.columns.length === 1 ? 'location' : 'locations'}` : null].filter(Boolean).join(' · ')
    : undefined

  /** The card's footer strip — the page's pager row, carrying the batch's reason, notes and Apply. */
  const footerStrip = (
    <GridFooterStrip>
      {confirmDiscard ? (
        <>
          <span className={styles.ieDiscard}>Discard {pendingCount} unapplied {pendingCount === 1 ? 'change' : 'changes'}?</span>
          <GridFooterSpacer />
          <Button size="sm" variant="secondary" onClick={() => setConfirmDiscard(false)}>Keep editing</Button>
          <Button size="sm" variant="danger" onClick={onClose}>Discard</Button>
        </>
      ) : (
        <>
          <span className={styles.ieSetLabel}>Reason</span>
          <Combobox options={[...REASON_OPTIONS]} value={reason} onChange={setReason} placeholder="Select reason" className={styles.ieReason} />
          <Input fieldClassName={styles.ieNotes} placeholder="Notes (optional)" title="Stored on every movement in this batch" value={notes} onChange={(e) => setNotes(e.target.value)} aria-label="Adjustment notes" />
          <GridFooterSpacer />
          <Button size="sm" variant="secondary" onClick={requestClose}><SteadyWords now={pendingCount ? 'Cancel' : 'Close'} all={['Cancel', 'Close']} /></Button>
          <Button size="sm" variant="primary" heldReason={mayNot ?? (applying ? 'Saving…' : pendingCount ? null : 'Type a new count first')} onClick={() => void apply()}>
            <SteadyWords now={applying ? 'Applying…' : pendingCount ? `Apply ${pendingCount} ${pendingCount === 1 ? 'change' : 'changes'}` : 'Apply'} all={['Apply 100 changes']} />
          </Button>
        </>
      )}
    </GridFooterStrip>
  )

  return (
    <Modal open={open} onClose={requestClose} size="xxl" className={styles.ieModal} title={title ?? (row ? row.name || row.sku : 'Inventory')} subtitle={subtitle}>
      {loading && <div className={styles.invState}>Loading inventory…</div>}

      {!loading && error && (
        <div className={styles.invState}>
          <p>{error}</p>
          <Button type="button" variant="secondary" size="sm" onClick={() => void reload()}>Try again</Button>
        </div>
      )}

      {!loading && !error && model && (
        model.columns.length === 0 ? (
          <div className={styles.invState}>
            <p>No active locations yet.</p>
            <a href="/fulfillment/stock/locations" className={styles.invManageLink} target="_blank" rel="noopener noreferrer">Create a location →</a>
          </div>
        ) : (
          <>
            {/* The page's own grid card and toolbar: the editor is the products grid, in a modal. */}
            <GridPanel footer={footerStrip}>
              <GridToolbar
                count={
                  pendingCount
                    ? <Pill tone="warning" size="sm">{pendingCount} {pendingCount === 1 ? 'change' : 'changes'} pending</Pill>
                    : <Pill tone="neutral" size="sm">No changes</Pill>
                }
                right={
                  <>
                    <Button size="sm" variant="ghost" heldReason={history.undo ? null : 'Nothing to undo'} onClick={() => step('undo')} title="Undo (⌘Z)"><Undo2 size={13} /> Undo</Button>
                    <Button size="sm" variant="ghost" heldReason={history.redo ? null : 'Nothing to redo'} onClick={() => step('redo')} title="Redo (⌘⇧Z)"><Redo2 size={13} /> Redo</Button>
                    {selected.length > 0 && editableLocations.length > 0 && (
                      <span className={styles.ieSetSel}>
                        <span className={styles.ieSetLabel}>Set {selected.length} selected at</span>
                        <Listbox size="sm" width={150} options={editableLocations.map((c) => ({ value: c.locationId, label: c.locationCode }))} value={setLocation} onChange={setSetLocation} ariaLabel="Location" />
                        <span className={styles.ieSetLabel}>to</span>
                        <Input fieldClassName={styles.ieSetInput} inputMode="numeric" placeholder="0" value={setValue} onChange={(e) => setSetValue(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') setSelectedTo() }} aria-label="On hand value" />
                        <Button size="sm" onClick={setSelectedTo} disabled={setValue.trim() === ''}>Set</Button>
                      </span>
                    )}
                    {/* With ticks on, "Set n selected" stands in the place of "Columns": the bar keeps its one line and the table does not move. */}
                    {!(selected.length > 0 && editableLocations.length > 0) && (
                      <>
                        <span className={styles.ieSetLabel}>Columns</span>
                        <MultiSelect
                          className={styles.ieColumns}
                          options={optionalKindsOf(model).map((k) => ({ value: k, label: OPTIONAL_COLUMN_LABELS[k] }))}
                          value={optionalKindsOf(model).filter((k) => !hiddenKinds.includes(k))}
                          onChange={setVisibleKinds}
                          placeholder="Columns"
                          ariaLabel="Columns"
                        />
                      </>
                    )}
                  </>
                }
              >
                {!single && (
                  <span className={styles.searchField}>
                    <Input leadingIcon={<Search size={13} style={{ color: 'var(--nds-text-3)' }} />} placeholder="Search variations…" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search variations" style={{ width: '100%' }} />
                  </span>
                )}
              </GridToolbar>
              <InventoryGrid
                model={model}
                density={density}
                hiddenKinds={hiddenKinds}
                pending={pending}
                pendingCases={pendingCases}
                failed={failed}
                onEdit={onEdit}
                onRefused={onRefused}
                onSelectionChanged={setSelected}
                onReady={(api) => setGridApi(api as unknown as GridApi<never>)}
                quickFilterText={search}
                single={single}
              />
            </GridPanel>
            {/* What happened stands right under the button that did it, over the whole width, in the room of the hint: nothing moves. */}
            <div className={styles.ieUnder}>{message ? (
              <>
                <span className={message.tone === 'danger' ? styles.ieMsgDanger : styles.ieMsgSuccess} role="status">{message.text}</span>
                {message.undo && <Button size="sm" variant="quiet" heldReason={applying ? 'Saving…' : null} title="Put the counts of before back" onClick={() => void undoApplied(message.undo!)}><Undo2 size={13} aria-hidden /> Undo</Button>}
              </>
            ) : <p className={styles.ieHint}>Type into a cell to edit · <kbd>Enter</kbd> moves down · <kbd>Tab</kbd> moves right · <kbd>Esc</kbd> reverts · drag a cell's corner to fill · paste a column from a sheet · <kbd>⌘Z</kbd> undo</p>}</div>
          </>
        )
      )}
    </Modal>
  )
}
