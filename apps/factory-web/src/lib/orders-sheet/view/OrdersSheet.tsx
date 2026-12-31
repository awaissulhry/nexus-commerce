'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Check, Hourglass, Lock, TriangleAlert } from 'lucide-react'
import { Banner, EmptyState, MetricStrip, Tabs, useToast } from '@nexus/ui/components'
import {
  GridFooterSpacer,
  GridFooterStrip,
  GridSheet,
  GridToolbar,
  SHEET_GRID_OPTIONS,
  gridGeometry,
  groupToneClasses,
  selectEditor,
  type ColDef,
  type ColGroupDef,
  type GridApi,
  type GridReadyEvent,
  type IRowNode,
  type ICellRendererParams,
} from '@nexus/ui/grid'
import { LoadedRowsSelectionHeader } from '../../i18n/grid-parts'
import { NexusGrid } from '#table'
import { useCardsUntilTable } from '#table-or-cards'
import { WithMessages } from '../../../record-panels/i18n'
import { useLocale, useT } from '../../i18n/provider'
import { formatNumber } from '../../i18n/format'
import { shortWhenOf } from '../../change-log/model' // owr-s2-15: "last change 26/11 07:40" (the day and the time)
import { ListKeysInfo } from '../../../list-frame/ListKeysInfo'
import { onOwnControl, type ListKey } from '../../../list-frame/model'
import { letRowsStand } from '../../grid-fit/rows-stand'
import { useOneStop } from '../../one-stop/one-stop'
import { flashRows } from '../../typed-cell/flash-rows'
import { useRowLeaves } from '../../typed-cell/use-row-leaves'
import { begunCells } from '../../typed-cell/model'
import { useHand } from '../../typed-cell/use-hand'
import { useRoomWidth } from '../../order-cells/use-room-width'
import { ORDER_LIFE_NS } from '../../order-cells/words'
import { departmentToneClass, fixedDepartments, type Department } from '../../department/model'
import '../../department/department.css'
import type { GridTone, OrdersSheetProps, SheetColumnId, SheetCommit } from '../model'
import {
  COLUMN_GROUP,
  COLUMN_WIDTH,
  GROUP_TONE,
  IDENTITY_WIDTH,
  NEW_ROW_TYPEABLE,
  NUMBER_COLUMNS,
  OTHER_WORDS,
  SHEET_KEYS,
  SHEET_NS,
  TOTALS_ROW,
  askOf,
  cellValueOf,
  commitOf,
  placeWords,
  saysOf,
  withOnTheWay,
  groupsOf,
  hasTwoButtons,
  heldWhyOf,
  isPhoneRoom,
  isUnreadRow,
  mayType,
  pickable,
  saveStateOf,
  sheetRowsOf,
  takesWords,
  targetOf,
  totalsOf,
  type DataColumnId,
  type SaveState,
  type SheetGroup,
  type SheetRow,
} from '../rows'
import { widthsForRoom, type RoomColumnId } from '../room'
import { IdentityCell, ValueCell, actColumnOf, dayWords, type SheetContext } from './SheetCells'
import { DayCellEditor } from './DayCellEditor' // owr-s5-f1011 (row 38): "Wanted for" picks a day
import { SheetCards } from './SheetCards'
import { BulkBand } from './BulkBand'
import '../orders-sheet.css'

/**
 * owb-of3 step 1 — THE ORDERS SHEET (design § 5b, § 5c, § 5h, § 5zi, § 5zj A): ONE part for the office (kind `office`) and the
 * customer's portal (kind `portal`, S1 po7), on the design system's NexusGrid like the Product Edit Studio's grid: a coloured strip
 * of column groups · a pinned first column (chevron, P / C, the picture button, the number as a door, the department, + a piece, the
 * bin on a draft) · P rows (the order) and C rows (each line) · the active cell's ring · cells that save themselves (L2) · a totals
 * row · the foot (rows · Live · last change · the lock sentence · ONE ⓘ with the keys). Every column resizes. On a phone (its own room
 * under 640 px): cards, never the grid. The part has no fetch and knows no route: the door maps its read into the props, answers
 * every typed cell (`onCommit`) and opens every door (`onOpen(target)`); the pictures come from `SheetPicturesProvider`.
 */
export function OrdersSheet(props: OrdersSheetProps) {
  return (
    <WithMessages namespaces={[SHEET_NS, ORDER_LIFE_NS, 'lists', 'department', 'record-picture', 'product-cell', 'products']}>
      <Sheet {...props} />
    </WithMessages>
  )
}

/** A tile's tone as the strip's small dot (the design system's colour of that tone). */
const ACCENT: Readonly<Record<GridTone, string>> = Object.freeze({ neutral: 'var(--nds-text-3)', info: 'var(--nds-info)', success: 'var(--nds-success)', warning: 'var(--nds-warning)', danger: 'var(--nds-danger)' })

/** The totals row, pinned under the rows (one array, so the grid never draws it again for nothing). */
const PINNED_BOTTOM: SheetRow[] = [TOTALS_ROW]
/** Why something was not taken stands long enough to be read and done. */
const SAID_LONG_MS = 12_000
/** A saved value stands in its cell so long while the list is read again. */
const LANDED_MS = 10_000
interface OnTheWay {
  readonly commit: SheetCommit
  readonly was: string
  readonly landed: boolean
}
const NOTHING_ON_THE_WAY: ReadonlyMap<string, OnTheWay> = new Map()
const NONE_SHUT: ReadonlySet<string> = new Set()

const DEFAULT_COLUMN: ColDef<SheetRow> = { sortable: false, resizable: true, suppressMovable: true, filter: false, suppressHeaderMenuButton: true, suppressHeaderContextMenu: true }

function Sheet(props: OrdersSheetProps) {
  const t = useT(SHEET_NS)
  const lists = useT('lists')
  const say = useT('department')
  const locale = useLocale()
  const { kind, orders, columns } = props
  const said = orders.length === 0 && !props.loading ? props.empty : undefined // N33
  const withNew = !!props.onNewOrder && !said
  const propsRef = useRef(props)
  propsRef.current = props
  // owr-s1-f4a (F4 row 10): the product cell's editor — the door's product list as the DS select panel (no "clear" row: its placeholder
  // is the line as written, nothing picked), else typing.
  const productEditorOf = useCallback((params: { data?: SheetRow }) => {
    const row = params.data
    const pick = row && row.kind === 'C' && row.line && row.order ? (propsRef.current.productPick?.(row.line, row.order) ?? null) : null
    if (!pick) return { component: 'agTextCellEditor' }
    const editor = selectEditor(pick.options.map((option) => ({ value: option.value, label: option.label })))
    return { component: editor.cellEditor, params: { ...editor.cellEditorParams, placeholder: pick.placeholder }, popup: true, popupPosition: 'under' as const }
  }, [])
  // owr-s5-f1011 (plan-S2 F10 row 38; prototype sheet.js:98 + :117): a line's material cell whose door gives its leathers picks from "Not
  // decided yet" (value '') + them — the DS select panel; every other material cell types as before. The lead's addition: a line that takes
  // words too (not a catalogue line) has a last option "Other…" — it opens the same cell for typing (`wordsKey`: that one edit types).
  const wordsKey = useRef<string | null>(null)
  const leatherEditorOf = useCallback(
    (params: { data?: SheetRow }) => {
      const row = params.data
      const line = row?.kind === 'C' ? row.line : null
      const leather = line?.leather
      if (!row || !line || !leather) return { component: 'agTextCellEditor' }
      if (wordsKey.current === row.key) {
        wordsKey.current = null
        return { component: 'agTextCellEditor' }
      }
      const other = takesWords(line) ? [{ value: OTHER_WORDS, label: t('part.otherWords') }] : []
      const editor = selectEditor([...leather.options.map((name) => ({ value: name, label: name })), ...other], t('part.notDecided'))
      return { component: editor.cellEditor, params: editor.cellEditorParams, popup: true, popupPosition: 'under' as const }
    },
    [t],
  )
  /** "Other…" picked: the same cell opens again for typing (the select's edit has ended; AG starts the next one). */
  const typeWords = useCallback((rowKey: string) => {
    wordsKey.current = rowKey
    setTimeout(() => {
      const api = apiRef.current
      const node = api && !api.isDestroyed() ? api.getRowNode(rowKey) : null
      if (api && node && node.rowIndex !== null) api.startEditingCell({ rowIndex: node.rowIndex, colKey: 'material' })
      else wordsKey.current = null
    }, 0)
  }, [])
  // owr-s5-f1011 (row 38; prototype sheet.js:69, :80, :120): "Wanted for" picks its day (both doors), in a popup under the cell.
  const dayEditorOf = useCallback(() => ({ component: DayCellEditor, params: { label: t('part.col.wanted') }, popup: true, popupPosition: 'under' as const }), [t])
  const apiRef = useRef<GridApi<SheetRow> | null>(null)
  // The table comes a moment after its page (lib/table): what was asked of it meanwhile is done when it is here.
  const [gridHere, setGridHere] = useState(false)
  const { ref, value: narrow } = useRoomWidth(isPhoneRoom, false)
  const phone = useCardsUntilTable(narrow)
  useOneStop(ref, () => !!apiRef.current && !apiRef.current.isDestroyed() && apiRef.current.getEditingCells().length > 0)

  const [shut, setShut] = useState<ReadonlySet<string>>(() => new Set())
  const [selected, setSelected] = useState<readonly string[]>([])
  const [save, setSave] = useState<SaveState>({ kind: 'idle' })
  const selectedSet = useMemo(() => new Set(selected), [selected])

  /** What is on its way, by its cell: it stands there until the row says it by itself. `was`: what the row said when it went. */
  const [way, setWay] = useState<ReadonlyMap<string, OnTheWay>>(NOTHING_ON_THE_WAY)
  const rows = useMemo(() => sheetRowsOf(withOnTheWay(orders, [...way.values()].map((one) => one.commit)), shut, withNew), [orders, way, shut, withNew])
  /** What the row itself says in this cell, as the door gave it: never what is only on its way. */
  const rowSays = useCallback((row: SheetRow, column: SheetColumnId): string => {
    const given = row.order && saysOf(propsRef.current.orders, { orderKey: row.order.key, lineKey: row.kind === 'C' ? row.key : null, column })
    return given ?? cellValueOf(row, column)
  }, [])
  const offTheWay = useCallback((cell: string, commit: SheetCommit) => setWay((now) => (now.get(cell)?.commit === commit ? new Map([...now].filter(([key]) => key !== cell)) : now)), [])
  useEffect(() => {
    for (const [cell, one] of way) if (one.landed && saysOf(orders, one.commit) !== one.was) offTheWay(cell, one.commit)
  }, [orders, way, offTheWay])
  const totals = useMemo(() => totalsOf(orders, selectedSet), [orders, selectedSet])
  const departments = useMemo(() => new Map(fixedDepartments(say).map((dept) => [dept.no, dept])), [say])
  const department = useCallback((no: number): Department | null => departments.get(no) ?? null, [departments])

  // A selected order that left the page leaves the selection too.
  useEffect(() => {
    const keys = new Set(orders.map((order) => order.key))
    setSelected((current) => (current.every((key) => keys.has(key)) ? current : current.filter((key) => keys.has(key))))
  }, [orders])

  const onToggle = useCallback((orderKey: string) => {
    setShut((current) => {
      const next = new Set(current)
      if (next.has(orderKey)) next.delete(orderKey)
      else next.add(orderKey)
      return next
    })
  }, [])
  const onOpen = useCallback((target: string) => propsRef.current.onOpen(target), [])
  const onNewOrderAt = useCallback((column: SheetColumnId) => {
    void propsRef.current.onNewOrder?.({ column, value: '' })
  }, [])

  // owr-s5-f1011 (row 39): a size file picked with a line's paperclip goes to the door (none: no paperclip is drawn).
  const sizeFileOf = props.onSizeFile
  const onSizeFile = useMemo(() => (sizeFileOf ? (lineKey: string, file: File) => propsRef.current.onSizeFile?.(lineKey, file) : undefined), [sizeFileOf])
  const context = useMemo<SheetContext>(() => ({ kind, withNew, shut, totals, t, locale, department, onToggle, onOpen, onNewOrder: onNewOrderAt, ...(onSizeFile ? { onSizeFile } : {}) }), [kind, withNew, shut, totals, t, locale, department, onToggle, onOpen, onNewOrderAt, onSizeFile])
  // The cells read the context again when it changes (AG re-reads it only when told).
  useEffect(() => {
    const api = apiRef.current
    if (!api || api.isDestroyed()) return
    api.setGridOption('context', context)
    api.refreshCells({ force: true, suppressFlash: true })
  }, [context])

  // ---- typing: ONE commit per typed cell, its answer in the autosave state ------------------------------------------------------
  // What a cell said when its typing began, and what a person typed that was not taken because somebody else had changed the order: it stays in the
  // cell's editor until it is saved or Esc lets it go.
  const begun = useRef(begunCells()).current
  const hand = useHand()
  const { toast } = useToast()
  const typedRef = useRef(new Map<string, string>())
  /** The text that waited in the cell when its editor opened: Enter without a change sends that one, never one that this very Enter just put there. */
  const waitedRef = useRef<string | undefined>(undefined)
  /** The value comes from a list (a product, a leather), not from the keys: it is picked again, no text waits in the cell. */
  const isPicked = useCallback((row: SheetRow, column: SheetColumnId, raw: string) => {
    if (row.kind !== 'C' || !row.line || !row.order) return false
    if (column === 'what') return !!propsRef.current.productPick?.(row.line, row.order)
    return column === 'material' && !!row.line.leather && (raw === '' || row.line.leather.options.includes(raw))
  }, [])
  /** The cell is drawn again: it is marked while a text waits in it. */
  const redraw = useCallback((rowKey: string, column: string) => {
    const api = apiRef.current
    const node = api && !api.isDestroyed() ? api.getRowNode(rowKey) : null
    if (api && node) api.refreshCells({ rowNodes: [node], columns: [column], force: true, suppressFlash: true })
  }, [])
  /** What was typed stays; the cell opens on it again, unless the person already does something else (`still`): then it waits, marked. */
  const keepTyped = useCallback(
    (row: SheetRow, column: SheetColumnId, raw: string, still: () => boolean) => {
      typedRef.current.set(`${row.key}|${column}`, raw)
      redraw(row.key, column)
      setTimeout(() => {
        if (!still()) return
        const api = apiRef.current
        const node = api && !api.isDestroyed() ? api.getRowNode(row.key) : null
        if (api && node && node.rowIndex !== null) api.startEditingCell({ rowIndex: node.rowIndex, colKey: column })
      }, 0)
    },
    [redraw],
  )
  // Why something was not taken is said at the foot of the page, where every message stands: a sentence in the bar broke it into two lines, and the rows
  // slipped down under the hand. The bar says "Not saved" as long as a text waits in a cell.
  const refused = useRef('')
  const refuse = useCallback(
    (words: string) => {
      refused.current = words
      setSave({ kind: 'refused', words })
      toast(words, 'warning', { duration: SAID_LONG_MS })
    },
    [toast],
  )
  /** The saves that are on their way: "Saved" is said when the last one is. */
  const flying = useRef(0)
  /** What was typed last in each cell (null: nothing that goes to the door). */
  const newest = useRef(new Map<string, SheetCommit | null>())
  const settle = useCallback((state: SaveState) => {
    setSave(typedRef.current.size > 0 ? { kind: 'refused', words: refused.current } : flying.current > 1 ? { kind: 'saving' } : state)
  }, [])
  /** Nothing waits any more (Esc, the row's own value typed there, the order left the page): the bar no longer says "Not saved". */
  const calm = useCallback(() => {
    if (typedRef.current.size === 0) setSave((now) => (now.kind !== 'refused' ? now : flying.current > 0 ? { kind: 'saving' } : { kind: 'idle' }))
  }, [])
  useEffect(() => {
    const here = new Set(sheetRowsOf(orders, NONE_SHUT, false).map((row) => row.key))
    for (const cell of [...typedRef.current.keys()]) if (!here.has(cell.slice(0, cell.lastIndexOf('|')))) typedRef.current.delete(cell)
    calm()
  }, [orders, calm])
  // Who closes the page while something is on its way is asked first: what still stands in line would be lost.
  useEffect(() => {
    const ask = (event: BeforeUnloadEvent) => {
      if (flying.current > 0) event.preventDefault()
    }
    window.addEventListener('beforeunload', ask)
    return () => window.removeEventListener('beforeunload', ask)
  }, [])
  const commit = useCallback(
    async (row: SheetRow, column: SheetColumnId, raw: string) => {
      const current = propsRef.current
      const cell = `${row.key}|${column}`
      const says = rowSays(row, column)
      const { changed, seen } = begun.ended(cell, says)
      const still = hand()
      if (typedRef.current.delete(cell)) redraw(row.key, column)
      // owr-s5-f1011 (row 38): "Other…" writes nothing — it opens the cell for the words.
      if (column === 'material' && raw === OTHER_WORDS && row.kind === 'C') {
        typeWords(row.key)
        return
      }
      const plan = commitOf(row, column, raw, current.kind, !!current.onNewOrder)
      if (plan.kind === 'none') return calm()
      let sent: SheetCommit | null = null
      newest.current.set(cell, sent)
      // What was typed and not taken stays: the cell opens on it again, or it waits there, marked, when the person does something else already.
      const keep = (words: string, more: boolean) => {
        // Something newer was typed in this cell meanwhile, and goes after it: that is what the person wants, nothing of this one stays.
        if (newest.current.get(cell) !== sent) return settle({ kind: 'saved' })
        const picked = isPicked(row, column, raw)
        const open = !picked && still()
        const next = picked ? 'pick' : open ? 'enter' : 'waits'
        if (!picked) keepTyped(row, column, raw, still)
        refuse(more || next === 'waits' ? `${words} ${t(`part.refused.${next}`, { place: placeWords(row, t(`part.col.${column}`), (n) => t('part.refused.line', { n })) })}` : words)
      }
      if (plan.kind === 'refused') return keep(t(`part.refused.${plan.why}`), false)
      // Somebody else changed this very cell while it was typed in: their words are never written over unseen.
      const theirs = (now: string) => {
        begun.knows(cell, now)
        keep(now.trim() === '' ? t('part.refused.emptied') : t('part.refused.changed', { now: column === 'wanted' ? dayWords(now, locale) : now }), true)
      }
      if (plan.kind === 'commit' && changed) return theirs(says)
      flying.current += 1
      setSave({ kind: 'saving' })
      if (plan.kind === 'commit') sent = plan.commit
      newest.current.set(cell, sent)
      // Only what is saved in place: an ask changes nothing before the factory's yes, and a picked product says its name when it is saved.
      if (sent && row.order?.may.editLines === 'DRAFT' && !(column === 'what' && isPicked(row, column, raw))) {
        setWay((now) => new Map(now).set(cell, { commit: sent, was: says, landed: false }))
      }
      let landed = false
      try {
        if (plan.kind === 'new') {
          await current.onNewOrder?.(plan.seed)
          return settle({ kind: 'saved' })
        }
        begun.knows(cell, plan.commit.value)
        const answer = await current.onCommit({ ...plan.commit, seen })
        if (answer.kind === 'CHANGED') return theirs(answer.says)
        if (answer.kind === 'REFUSED') return keep(answer.words, false)
        landed = answer.kind === 'SAVED'
        settle(saveStateOf(answer))
        // The save is in the row at the next drawing: the cell says it in the row's own words (a picked product, sizes put in order). A row that is read
        // again later still says the old words: then what was typed stays known.
        if (answer.kind === 'SAVED')
          setTimeout(() => {
            const now = rowSays(row, column)
            if (now !== says) begun.knows(cell, now)
          }, 0)
      } catch {
        if (plan.kind === 'new') refuse(t('part.refused.failed'))
        else keep(t('part.refused.failed'), false)
      } finally {
        flying.current -= 1
        // Saved: it stands until the row says so by itself (a list that is read again later), at most LANDED_MS. Not saved: the row's own words are back.
        if (sent && landed) {
          const was = rowSays(row, column)
          setWay((now) => (now.get(cell)?.commit === sent ? new Map(now).set(cell, { ...now.get(cell)!, was, landed: true }) : now))
          setTimeout(() => offTheWay(cell, sent), LANDED_MS)
        } else if (sent) offTheWay(cell, sent)
      }
    },
    [t, locale, typeWords, begun, hand, isPicked, keepTyped, redraw, refuse, settle, calm, offTheWay, rowSays],
  )
  const leaves = useRowLeaves(
    useCallback((key: string) => rows.some((row) => row.key === key), [rows]),
    refuse,
  )
  const onCellEditingStarted = useCallback(
    (event: { data?: SheetRow; column?: { getColId(): string }; event?: Event | null }) => {
      const id = event.column?.getColId() as SheetColumnId | undefined
      if (event.data) leaves.began(event.data.key, event.event)
      if (!event.data || !id || !(id in COLUMN_GROUP)) return
      const cell = `${event.data.key}|${id}`
      begun.began(cell, rowSays(event.data, id))
      waitedRef.current = typedRef.current.get(cell)
    },
    [begun, leaves, rowSays],
  )
  // Enter on a text that stayed in the cell: the grid sees no change in it and asks nothing, so it is sent from here.
  const onCellEditingStopped = useCallback(
    (event: { data?: SheetRow; column?: { getColId(): string }; event?: Event | null; valueChanged?: boolean }) => {
      leaves.closed()
      const id = event.column?.getColId() as SheetColumnId | undefined
      if (!event.data || !id || event.valueChanged) return
      const cell = `${event.data.key}|${id}`
      const text = (event.event as KeyboardEvent | null | undefined)?.key === 'Enter' ? waitedRef.current : undefined
      if (text !== undefined) void commit(event.data, id, text)
      else begun.closed(cell)
    },
    [begun, commit, leaves],
  )
  const onCellEditRequest = useCallback(
    (event: { data?: SheetRow; column?: { getColId(): string }; newValue?: unknown }) => {
      const id = event.column?.getColId() as SheetColumnId | undefined
      if (!event.data || !id || !(id in COLUMN_GROUP)) return
      void commit(event.data, id, event.newValue === null || event.newValue === undefined ? '' : String(event.newValue))
    },
    [commit],
  )
  /** Esc: the text that waited in the cell is let go. */
  const letGo = useCallback(
    (rowKey: string, column: string) => {
      if (!typedRef.current.delete(`${rowKey}|${column}`)) return
      redraw(rowKey, column)
      calm()
    },
    [redraw, calm],
  )
  // Enter on a cell that is a door (not one to type in): the door opens.
  const onCellKeyDown = useCallback((event: { data?: SheetRow; column?: { getColId(): string }; event?: Event | null }) => {
    const key = (event.event as KeyboardEvent | undefined)?.key
    const row = event.data
    const id = event.column?.getColId()
    if (key === 'Escape' && row && id) return letGo(row.key, id)
    if (key !== 'Enter' || !row || onOwnControl(event.event?.target as Element | null | undefined)) return
    if (row.kind === 'N' && (id === 'identity' || id === 'customer') && propsRef.current.kind === 'office') onNewOrderAt('customer')
    else if (row.kind === 'P' && row.order && (id === 'identity' || id === 'where')) propsRef.current.onOpen(`open:${row.order.key}`)
  }, [onNewOrderAt, letGo])

  // ---- the columns: the strip's bands, the pinned first column, one renderer per data column ---------------------------------------
  const columnDefs = useMemo(() => {
    const identity: ColDef<SheetRow> = {
      colId: 'identity',
      // owr-s2-15 (look round 2, S2-2; prototype sheet.js:169 `<th class="ci">Order</th>`): "Order" under the strip in both doors (the strip
      // says "Your orders" / "Orders").
      headerName: t('part.head.order'),
      pinned: 'left',
      lockPinned: true,
      width: IDENTITY_WIDTH[kind],
      minWidth: 200,
      editable: false,
      cellRenderer: IdentityCell,
      cellClass: 'fw-osh-cell-id',
    }
    const dataColumn = (id: DataColumnId): ColDef<SheetRow> => ({
      colId: id,
      headerName: t(`part.col.${id}`),
      width: COLUMN_WIDTH[id],
      minWidth: 64,
      // The chips take the lines they need and the row grows to them: none is cut, none runs under the pinned buttons.
      ...(id === 'news' ? { autoHeight: true } : {}),
      valueGetter: (params) => (params.data ? (typedRef.current.get(`${params.data.key}|${id}`) ?? cellValueOf(params.data, id)) : ''),
      editable: (params) => !!params.data && mayType(params.data, id, kind, withNew),
      cellEditor: 'agTextCellEditor',
      // owr-s1-f4a (F4 row 10; prototype sheet.js:118): a line's product cell the door gives a product list picks from it (the DS select
      // panel, no "clear" row: the placeholder is the line as written); every other cell types as before.
      ...(id === 'what' ? { cellEditorSelector: productEditorOf } : {}),
      // owr-s5-f1011 (row 38): the leather select on a line's material, the day picker on "Wanted for".
      ...(id === 'material' ? { cellEditorSelector: leatherEditorOf } : {}),
      ...(id === 'wanted' ? { cellEditorSelector: dayEditorOf } : {}),
      cellRenderer: ValueCell,
      cellRendererParams: { sheetColumn: id },
      cellClassRules: { 'fw-osh-cell-waits': (params) => !!params.data && typedRef.current.has(`${params.data.key}|${id}`) },
      tooltipValueGetter: (params) => {
        const waits = params.data ? typedRef.current.get(`${params.data.key}|${id}`) : undefined
        if (waits !== undefined) return t('part.refused.typed', { typed: waits })
        const why = params.data ? heldWhyOf(params.data, id, kind) : null
        return why ? t(`part.held.${why}`) : undefined
      },
      cellClass: (params) => {
        const row = params.data
        const classes = ['fw-osh-cell']
        if (NUMBER_COLUMNS.has(id)) classes.push('fw-osh-cell-num')
        if (row && mayType(row, id, kind, withNew)) classes.push('fw-osh-cell-ed')
        if (row && askOf(row, id)) classes.push('fw-osh-cell-asked')
        return classes
      },
    })
    const bands: Array<ColGroupDef<SheetRow>> = [
      { groupId: 'identity-band' /* owb-of-lm11: not the column's id (AG warned: 'identity' already in use) */, headerName: t(kind === 'portal' ? 'part.group.yours' : 'part.group.orders'), headerClass: groupToneClasses('slate'), children: [identity] },
      ...groupsOf(columns).map(({ group, columns: ids }: { group: SheetGroup; columns: DataColumnId[] }) => ({
        groupId: `${group}:${ids[0]}`,
        headerName: t(`part.group.${group}`),
        headerClass: groupToneClasses(GROUP_TONE[group]),
        children: ids.map(dataColumn),
      })),
    ]
    // owb-of-lm1: the door's own columns after Details (in Details' band; without Details, a band of their own after the others).
    const extras = (props.extraColumns ?? []).map(
      (extra): ColDef<SheetRow> => ({
        colId: `extra:${extra.id}`,
        headerName: extra.words,
        width: 160,
        minWidth: 64,
        editable: false,
        valueGetter: (params) => (params.data?.kind === 'P' && params.data.order ? (extra.valueOf(params.data.order.key) ?? '') : ''),
        cellRenderer: ExtraCell,
        cellClass: 'fw-osh-cell',
      }),
    )
    if (extras.length > 0) {
      const at = bands.findIndex((band) => band.children.some((child) => 'colId' in child && child.colId === 'details'))
      if (at >= 0) bands[at] = { ...bands[at]!, children: [...bands[at]!.children, ...extras] }
      else bands.push({ groupId: 'extra', headerName: '', headerClass: groupToneClasses('slate'), children: extras })
    }
    // owr-s2-40 (BASE's ask 2026-12-01 09:36, #2478; prototype v2.css:436-441 `.sheet thead tr.heads th`): the column names are PLAIN —
    // no group tint, no step in, no 2 px group edge on a name (was the grid kit's group classes on every name); the strip's bands
    // keep their tone (its 2 px line under each band: shell/base.css).
    // N12 (the Owner 2026-12-17: "the buttons are cropped … pinned to the right, with proper width"): the act column is the design
    // system's actionsColumn after the bands — last, pinned right, as wide as its buttons (was a data column of 124 px that cut them).
    // N12 (the Owner, 2026-12-17): the row's buttons are never hidden — the act column is always drawn, last and pinned right (a
    // Customise pick or an old saved pick cannot take it away; both doors' Customise list it locked at the right edge).
    return [...bands, actColumnOf(kind, t, onOpen)]
  }, [columns, kind, t, withNew, props.extraColumns, productEditorOf, leatherEditorOf, dayEditorOf, onOpen])

  const rowSelection = useMemo(
    () =>
      ({
        mode: 'multiRow',
        checkboxes: (params: { data?: SheetRow }) => pickable(params.data),
        headerCheckbox: false,
        enableClickSelection: false,
        isRowSelectable: (node: IRowNode<SheetRow>) => pickable(node.data),
      }) as const,
    [],
  )
  const selectionColumnDef = useMemo(() => ({ width: gridGeometry.selectColW, maxWidth: gridGeometry.selectColW, resizable: false, headerComponent: LoadedRowsSelectionHeader, headerName: lists('selectAll'), pinned: 'left' as const }), [lists])

  // ---- a row another person changed flashes (the door names it) --------------------------------------------------------------------
  const flashKeys = props.live?.flashKeys
  const flashRef = useRef<ReadonlySet<string>>(new Set())
  useEffect(() => {
    flashRef.current = new Set(flashKeys ?? [])
    const api = apiRef.current
    if (!api || api.isDestroyed() || !flashKeys || flashKeys.length === 0) return
    flashRows(api, flashKeys)
  }, [flashKeys])
  // N15 (Session 3 PR 2): the order's own row is bold on a soft tint while something is new for this person (a rule: AG reads it again at every change).
  const rowClassRules = useMemo(() => ({ 'fw-osh-flash': (params: { data?: SheetRow }) => !!params.data && flashRef.current.has(params.data.key), 'is-unread': (params: { data?: SheetRow }) => isUnreadRow(params.data) }), [])
  const getRowClass = useCallback((params: { data?: SheetRow }) => {
    const row = params.data
    if (!row) return undefined
    return `fw-osh-row is-${row.kind.toLowerCase()}${row.order?.life === 'WITHDRAWN' ? ' is-gone' : ''}`
  }, [])
  const getRowId = useCallback((params: { data: SheetRow }) => params.data.key, [])

  const onGridReady = useCallback((event: GridReadyEvent<SheetRow>) => {
    apiRef.current = event.api
    setGridHere(true)
  }, [])
  // The columns take their widths from the room there is (room.ts): "Waits · news" stands whole before the pinned buttons. The room is the grid's own
  // (its middle and the pinned Order), so the ticks, the buttons and a scroll bar are never counted in. A width that a person pulled stays theirs.
  const pulled = useRef<Partial<Record<RoomColumnId, number>>>({})
  const resizing = useRef(false)
  const two = useMemo(() => orders.some((order) => hasTwoButtons(order, kind)), [orders, kind])
  const fit = useCallback(() => {
    const api = apiRef.current
    // Never under a hand that still holds a column's edge.
    if (!api || api.isDestroyed() || resizing.current) return
    const middle = api.getHorizontalPixelRange()
    const identity = api.getColumn('identity')
    // A column that was taken away and comes back starts anew: its pulled width went with it.
    const shown = api.getAllDisplayedColumns()
    pulled.current = Object.fromEntries(shown.filter((column) => column.getColId() in pulled.current).map((column) => [column.getColId(), column.getActualWidth()]))
    const news = shown.findIndex((column) => column.getColId() === 'news')
    const others = shown.slice(0, Math.max(0, news)).filter((column) => column.getColId().startsWith('extra:')).reduce((sum, column) => sum + column.getActualWidth(), 0)
    const widths = widthsForRoom(middle.right - middle.left + (identity?.getActualWidth() ?? 0), columns, kind, pulled.current, others, two)
    const state = Object.entries(widths).flatMap(([colId, width]) => (api.getColumn(colId) && api.getColumn(colId)!.getActualWidth() !== width ? [{ colId, width }] : []))
    if (state.length > 0) api.applyColumnState({ state })
  }, [columns, kind, two])
  // More rows can bring a scroll bar, and the middle is then narrower by it: one look more, once it is drawn.
  const soon = useRef(0)
  const onColumns = useCallback(
    (event: { readonly api: Pick<GridApi<SheetRow>, 'getGridId'> }) => {
      letRowsStand(event.api.getGridId())
      fit()
    },
    [fit],
  )
  const fitSoon = useCallback(() => {
    cancelAnimationFrame(soon.current)
    soon.current = requestAnimationFrame(fit)
  }, [fit])
  // The first order with both buttons came, or the last one went: the order's column has another least width.
  useEffect(fitSoon, [fitSoon])
  useEffect(() => () => cancelAnimationFrame(soon.current), [])
  const onColumnResized = useCallback(
    (event: { readonly finished?: boolean; readonly source?: string; readonly columns?: readonly { getColId(): string; getActualWidth(): number }[] | null }) => {
      if (event.source === 'uiColumnResized') resizing.current = !event.finished
      if (!event.finished) return
      if (event.source === 'uiColumnResized') for (const column of event.columns ?? []) pulled.current = { ...pulled.current, [column.getColId()]: column.getActualWidth() }
      fit()
    },
    [fit],
  )
  const onSelectionChanged = useCallback(() => {
    const api = apiRef.current
    if (!api) return
    setSelected(api.getSelectedRows().flatMap((row) => (row.kind === 'P' ? [row.key] : [])))
  }, [])
  const clear = useCallback(() => {
    apiRef.current?.deselectAll()
    setSelected([])
  }, [])

  const keys = useMemo<ListKey[]>(() => SHEET_KEYS.map((entry) => ({ keys: [...entry.keys], does: t(`part.keys.${entry.id}`) })), [t])
  const lineCount = orders.reduce((sum, order) => sum + order.lines.length, 0)
  const lastChange = props.live?.lastChange ?? null

  // owr-s2-3 (walk 33) → owr-s2-15: the selection's acts as ONE band across the card under the toolbar (the shared BulkBand — the same in
  // the Lists of both doors): "✓ n selected", each act with how many of the selected it takes, Clear at the end.
  const bulkBar = <BulkBand selected={selected} bulk={props.bulk} slot={props.bulkSlot && selected.length > 0 ? props.bulkSlot(selected) : null} onClear={clear} />

  // owr-s2-3 (P12): "+ New row" puts the cursor in the "New order" row's first typed cell and opens it (prototype sheetNewFocus).
  const newRowFocus = props.newRowFocus ?? 0
  // The page keeps its count: a sheet that is opened again does not go there by itself.
  const wentTo = useRef(newRowFocus)
  useEffect(() => {
    const api = apiRef.current
    if (newRowFocus === wentTo.current || !api || api.isDestroyed() || !withNew) return
    wentTo.current = newRowFocus
    const first = (NEW_ROW_TYPEABLE[kind] ?? []).find((column) => columns.includes(column))
    if (!first) return
    api.ensureIndexVisible(0, 'top')
    api.setFocusedCell(0, first)
    api.startEditingCell({ rowIndex: 0, colKey: first })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [newRowFocus, gridHere])

  // owr-s1-f4b (F4; prototype app.js:96 sheetGo): "Open the sheet" — the named line's product cell takes the cursor, once per key, when its
  // row is shown (the rows may come after the page opens).
  const focusLine = props.focusLine ?? null
  const focused = useRef<string | null>(null)
  useEffect(() => {
    if (!focusLine || focused.current === focusLine || !columns.includes('what')) return
    let tries = 0
    let timer: ReturnType<typeof setTimeout> | null = null
    const attempt = () => {
      const api = apiRef.current
      const node = api && !api.isDestroyed() ? api.getRowNode(focusLine) : undefined
      if (api && node && node.rowIndex !== null && node.rowIndex !== undefined) {
        focused.current = focusLine
        api.ensureIndexVisible(node.rowIndex, 'middle')
        api.setFocusedCell(node.rowIndex, 'what')
        return
      }
      // The grid or its rows may come a moment after the read: a few short tries, then nothing (the sheet stays as it is).
      if (++tries < 10) timer = setTimeout(attempt, 150)
    }
    attempt()
    return () => {
      if (timer) clearTimeout(timer)
    }
  }, [focusLine, orders, columns, gridHere])

  const tabRow = <SheetFilterTabs filters={props.filters} filtersEnd={props.filtersEnd} />

  return (
    <div className="fw-osh" ref={ref} onInput={leaves.typing}>
      {props.tiles && props.tiles.length > 0 && (
        <MetricStrip
          size="sm"
          metrics={props.tiles.map((tile) => ({ label: tile.words, value: formatNumber(tile.count, locale), accent: ACCENT[tile.tone], onClick: tile.onPick }))}
        />
      )}
      {props.error && <Banner tone="danger" title={props.error} />}

      {phone ? (
        <div className="fw-osh-phonecard">
          {/* owr-s2-15 (look round 2, S2-4; prototype v2.css:1355 `.sheetpage .tabrow .viewsw{display:none}` under 720 px): the Sheet's
              phone form has the tabs only — no Sheet · List switch */}
          <SheetFilterTabs filters={props.filters} />
          <SheetCards orders={orders} kind={kind} t={t} locale={locale} onOpen={onOpen} empty={said} department={department} loading={props.loading} />
        </div>
      ) : (
        <GridSheet
          density="compact"
          gutter={0}
          toolbar={
            <>
              {tabRow}
              <GridToolbar
                count={`${t('part.countOrders', { count: orders.length })} · ${t('part.countLines', { count: lineCount })}`}
                right={
                  <span className="fw-osh-barend">
                    {props.toolbarAside /* owb-of-wf2: the office's Withdrawn chip */}
                    <SaveWords save={save} t={t} />
                    {props.toolbarEnd}
                  </span>
                }
              >
                {props.toolbar}
              </GridToolbar>
              {bulkBar}
            </>
          }
          footer={
            <GridFooterStrip>
              <span>{t('part.foot.rows', { count: orders.length + rows.filter((row) => row.kind === 'C').length })}</span>
              {props.live && (
                <span className="fw-osh-live">
                  <i aria-hidden />
                  {lastChange ? t('part.foot.liveAt', { time: shortWhenOf(lastChange, locale) }) : t('part.foot.live')}
                </span>
              )}
              <GridFooterSpacer />
              <span className="fw-osh-lock">
                <Lock size={12} aria-hidden />
                {t(`part.lock.${kind}`)}
              </span>
              <ListKeysInfo keys={keys} />
            </GridFooterStrip>
          }
        >
          <NexusGrid<SheetRow>
            fill
            // owr-s2-15 (look round 2, S2-4 / S2-2; prototype v2.css:436 `.sheet th,.sheet td{height:40px}`): 40 px rows (the DS's
            // two-line row at compact), not the 52 px media row
            rows="two-line"
            {...SHEET_GRID_OPTIONS}
            cellSelection={false}
            undoRedoCellEditing={false}
            readOnlyEdit
            rowData={rows}
            columnDefs={columnDefs}
            defaultColDef={DEFAULT_COLUMN}
            pinnedBottomRowData={PINNED_BOTTOM}
            getRowId={getRowId}
            getRowClass={getRowClass}
            rowClassRules={rowClassRules}
            rowSelection={rowSelection}
            selectionColumnDef={selectionColumnDef}
            context={context}
            emptyCells="blank"
            loading={props.loading && orders.length === 0}
            reloading={props.loading && orders.length > 0}
            emptyState={said ?? <EmptyState title={t('part.empty')} />}
            onGridReady={onGridReady}
            onGridSizeChanged={fit}
            onColumnResized={onColumnResized}
            onDisplayedColumnsChanged={onColumns}
            onModelUpdated={fitSoon}
            onCellEditingStarted={onCellEditingStarted}
            onCellEditingStopped={onCellEditingStopped}
            onCellEditRequest={onCellEditRequest}
            onCellKeyDown={onCellKeyDown}
            onSelectionChanged={onSelectionChanged}
          />
        </GridSheet>
      )}
    </div>
  )
}

/**
 * owb-of-lm1 (LOOK MATCH, prototype filterTabs + viewSwitch): the filters are the card's underline tabs, each count in a chip tinted
 * with its tone (the open tab's chip filled); the door's view switch (`filtersEnd`) stands at their right. owb-of-wf2: exported, so the
 * office's List view (the design's second view) draws the SAME tab row above its table.
 */
export function SheetFilterTabs({ filters, filtersEnd }: Pick<OrdersSheetProps, 'filters' | 'filtersEnd'>) {
  const t = useT(SHEET_NS)
  const locale = useLocale()
  return (
    <div className="fw-osh-tabrow">
      <Tabs
        ariaLabel={t('part.filters')}
        overflow="scroll" /* gh-s1-visual (V03-P22): the shared strip's fade + arrow say more tabs wait past an edge ("Confir" at 390) */
        active={filters.active}
        onChange={(id) => filters.onPick(id)}
        tabs={filters.items.map((item) => ({
          id: item.id,
          label:
            item.count === undefined ? (
              item.words
            ) : item.count === null ? (
              // Not read yet: its place is there, so the tabs beside it stay where they are.
              <span className="fw-osh-tab">
                {item.words}
                <span className="fw-osh-tabn is-coming" aria-hidden>
                  0
                </span>
              </span>
            ) : (
              <span className="fw-osh-tab">
                {item.words}
                <span className={`fw-osh-tabn${item.tone ? ` ${departmentToneClass(item.tone)}` : ''}`}>{formatNumber(item.count, locale)}</span>
              </span>
            ),
        }))}
      />
      {filtersEnd ? <span className="fw-osh-switch">{filtersEnd}</span> : null}
    </div>
  )
}

/** owb-of-lm1: a cell of the door's own column — its value, a door to the order (P rows only). */
function ExtraCell(params: ICellRendererParams<SheetRow, unknown, SheetContext>) {
  const order = params.data?.kind === 'P' ? params.data.order : null
  const value = typeof params.value === 'string' ? params.value : ''
  if (!order || !value) return null
  return (
    <button type="button" className="fw-osh-door fw-osh-extra" onClick={() => params.context.onOpen(targetOf('open', order.key))}>
      {value}
    </button>
  )
}

/** The autosave's words: "Autosave on" · "Saving…" · "Saved" · "Asked" · "Not saved" (why: at the foot of the page, and in its tip). */
function SaveWords({ save, t }: { save: SaveState; t: (key: string) => string }) {
  const icon = save.kind === 'saving' ? <Hourglass size={12} aria-hidden /> : save.kind === 'refused' ? <TriangleAlert size={12} aria-hidden /> : <Check size={12} aria-hidden />
  return (
    <span className={`fw-osh-save is-${save.kind}`} role="status" aria-live="polite" title={save.kind === 'refused' ? save.words : undefined}>
      {icon}
      {t(`part.save.${save.kind}`)}
    </span>
  )
}
