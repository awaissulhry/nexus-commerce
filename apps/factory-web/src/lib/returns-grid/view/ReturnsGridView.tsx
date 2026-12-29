'use client'

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Check, CircleMinus, EyeOff, Hourglass, Lock, NotebookPen, Plus, Search, Undo2, Wrench } from 'lucide-react'
import { Button, Input, Pill, Spinner } from '@nexus/ui/primitives'
import { Banner, Tabs, useToast, type MenuItemDef } from '@nexus/ui/components'
import {
  GridFooterSpacer,
  GridFooterStrip,
  GridSearchSlot,
  GridSheet,
  GridToolbar,
  SHEET_GRID_OPTIONS,
  gridGeometry,
  groupToneClasses,
  rendererOwnsKeyboard,
  selectEditor,
  type ColDef,
  type ColGroupDef,
  type GridApi,
  type GridReadyEvent,
  type IRowNode,
} from '@nexus/ui/grid'
import { LoadedRowsSelectionHeader } from '../../i18n/grid-parts'
import { FitGrid } from '../../grid-fit/FitGrid'
import { ListKeysInfo } from '../../../list-frame/ListKeysInfo'
import type { ListKey } from '../../../list-frame/model'
import { WithMessages } from '../../../record-panels/i18n'
import { departmentToneClass } from '../../department/model'
import '../../department/department.css'
import { formatDate, formatDateTime, formatNumber, formatTime } from '../../i18n/format'
import { PreferencesModal } from '../../i18n/ds-parts'
import type { Locale } from '../../i18n/locales'
import type { Translate } from '../../i18n/messages'
import { Note } from '../../note/Note'
import { useRoomWidth } from '../../order-cells/use-room-width'
import { useCardsUntilTable } from '#table-or-cards'
import { flashRows } from '../../typed-cell/flash-rows'
import { useRowLeaves } from '../../typed-cell/use-row-leaves'
import { begunCells } from '../../typed-cell/model'
import { useHand } from '../../typed-cell/use-hand'
import { OfficeTiles, type OfficeTile } from '../../orders-sheet'
import '../../prices-sheet/prices-sheet.css'
import { ScrollHint } from '../../scroll-hint/ScrollHint'
import {
  NUMBER_COLUMNS,
  TOTALS_ROW,
  WISHES,
  amountDraft,
  bandsOf,
  isTab,
  rowsOf,
  sameOf,
  say,
  theirColumn,
  type ActAnswer,
  type BandId,
  type ColumnId,
  type Door,
  type ReasonOption,
  type ReturnsActs,
  type RowAt,
  type SheetCase,
  type SheetLine,
  type SheetRead,
  type SheetRow,
  type Tab,
} from '../model'
import { useReturnsWords } from '../words'
import { AmountsWindow, WordsWindow, whyHeld } from './AmountsWindow'
import { PhotosWindow } from './PhotosWindow'
import { EditRowWindow, ReturnsCards, reasonOptionsOf } from './ReturnsCards'
import { CaseCell, NOTE_MAX, ValueCell, actColumnOf, caseNameOf, cellSaysOf, cellTipOf, columnChangesOf, columnChoicesOf, cellSays, draftSeen, draftWords, reasonSays, editKindOf, headWords, lineWords, mayType, preferencesOf, takeWords, typedOf, wishWordsOf, type OpenPhotos, type CellContext, type RowHands, type Typed } from './ReturnsGridCells'
import '../returns-grid.css'

/**
 * s4 (N28) — THE RETURNS SHEET, one part for both doors: the customer's Returns & claims (portal) and the office's Returns (Sales). On the
 * design system's NexusGrid with the Prices sheet's look (prices-sheet.css): tabs with counts, the toolbar "n cases · n rows", Find, Autosave,
 * Customise, Export, the page's filter bar over it (N33), the strip's bands, P rows (a case) and C rows (its rows), the totals row, the
 * foot "n rows · Taken out (n) · Live". The money band only with the price right; without it it is not drawn and one sentence says why.
 * Under 640 px of its own room: cards. It types as the Prices sheet does: Enter or a key opens the cell, Enter saves it as ONE write, Esc
 * leaves; a refused text stays typed, with its words. No fetch: the page gives the read and carries out the acts (`ReturnsActs`).
 */
export interface ReturnsGridViewProps {
  readonly door: Door
  /** The read on screen; null before the first one. */
  readonly read: SheetRead | null
  readonly loading: boolean
  readonly reloading?: boolean
  /** Why the read failed, in words; null: it did not. */
  readonly error: string | null
  readonly onRetry?: () => void
  readonly tab: Tab
  readonly onTab: (tab: Tab) => void
  readonly q: string
  readonly onQ: (q: string) => void
  readonly acts: ReturnsActs
  /** The rows another person changed: they flash once (the page clears them). */
  readonly flashKeys?: readonly string[]
  /** The office's count tiles over the sheet. */
  readonly tiles?: readonly OfficeTile[]
  readonly onNew?: () => void
  readonly onNewRepair?: () => void
  /** Why "New repair" waits, in words (null: it does not). */
  readonly newRepairHeld?: string | null
  /** The cases to export: the ticked ones, else all on the sheet. */
  readonly onExport?: (cases: readonly SheetCase[]) => void
  /** More buttons while cases are ticked, before Export (the office's Copy numbers). */
  readonly tickedActs?: (cases: readonly SheetCase[]) => ReactNode
  /** The page's own acts in a case's ⋯, after Open; read when the menu is drawn. */
  readonly caseItems?: (item: SheetCase) => readonly MenuItemDef[]
  /** A small mark beside a case's number (the person's new messages). Keep it in a memo: a new function draws the cells again. */
  readonly caseMark?: (item: SheetCase) => ReactNode
  /** The ticked cases (`SheetCase.key`), when the page needs to know them; the sheet keeps them itself without it. */
  readonly selection?: { readonly keys: readonly string[]; readonly onChange: (keys: readonly string[]) => void }
  readonly hidden?: ReadonlySet<ColumnId>
  /** Shows or hides a column: Customise is offered with it. Called once per column that changed, so the page updates its set from the last one. */
  readonly onCustomise?: (column: ColumnId, shown: boolean) => void
  /** A small picture did not load (its address lives 60 seconds): the page asks for the ended ones again. */
  readonly onPictureFailed?: () => void
  /** N33: the page's filter bar, over the sheet (drawn once, whatever the read: a filter that finds nothing or is refused is cleared there). */
  readonly filterSlot?: ReactNode
  /** N33: what stands in place of the rows when the page's filters find none (useNoRows); else the sheet's own words. */
  readonly noRows?: ReactNode
  /** No connection: the foot says "Offline", never the green "Live". */
  readonly offline?: boolean
  /** Drawn open from the start (a design case): the two amounts of a row, the big view of its photos, the fold "Taken out (n)". */
  readonly start?: { readonly amounts?: { readonly caseKey: string; readonly lineId: string }; readonly photos?: { readonly caseKey: string; readonly lineId: string | null; readonly index: number }; readonly outOpen?: boolean }
}

export function ReturnsGridView(props: ReturnsGridViewProps) {
  // `lists`: the words of the ONE ⓘ (ListKeysInfo)
  return (
    <WithMessages namespaces={['lists', 'department']}>
      <Sheet {...props} />
    </WithMessages>
  )
}

const ROW_PX = 40
const TOTALS_PX = 44
const HEAD_PX = 40
const STRIP_PX = 30

/** The sheet's own room: cards (session 2's phone rule), a narrow sheet (the money scrolls with the rest, so the middle keeps its room), wide. */
type Room = 'cards' | 'narrow' | 'wide'
export const roomOf = (width: number): Room => (width <= 0 ? 'wide' : width < 640 ? 'cards' : width < 960 ? 'narrow' : 'wide')

/**
 * First widths (px), and the least each column keeps (plan § 7, fixes 1 and 2): its longest word in EN and IT is never cut, and the grid scrolls
 * sideways between the pinned parts instead ("Approvato — da rispedire", "— nessun importo della fabbrica", a free row's words on two lines).
 */
const WIDTH: Readonly<Record<Door, Readonly<Record<ColumnId, number>>>> = {
  portal: { case: 214, customer: 148, item: 204, pieces: 68, reason: 116, wish: 108, photos: 92, status: 188, next: 216, received: 96, decision: 132, owner: 112, brand: 126, same: 124, factory: 126 },
  office: { case: 256, customer: 148, item: 204, pieces: 68, reason: 116, wish: 108, photos: 92, status: 168, next: 188, received: 96, decision: 132, owner: 112, brand: 126, same: 124, factory: 126 },
}

/**
 * The approved design (session 4's plan: "MONEY + ⋯ pinned right"): the two amounts and Same? stand beside the ⋯. Written out, so the guard
 * scripts/factory/check-row-actions.mjs (rule 2) reads each one: its ALLOW list names these three data columns and no other of this sheet.
 */
const MONEY_PINNED: Partial<Record<ColumnId, ColDef<SheetRow>>> = {
  brand: { colId: 'brand', pinned: 'right', lockPinned: true },
  same: { colId: 'same', pinned: 'right', lockPinned: true },
  factory: { colId: 'factory', pinned: 'right', lockPinned: true },
}

/**
 * The customer's sheet pins its money only where every column has its room beside it: it says where a case is and what comes next, and pinned
 * money would lie over just that. In a smaller room the money is the last part of the row, as in a narrow sheet.
 */
const PORTAL_WHOLE = Object.entries(WIDTH.portal).reduce((sum, [id, width]) => sum + (id === 'customer' ? 0 : width), 0)
export const portalRoomOf = (width: number): Room => {
  const room = roomOf(width)
  return room === 'wide' && width > 0 && width < PORTAL_WHOLE ? 'narrow' : room
}

/** The chip tone of a tab's count: the two that ask for something. */
const TAB_TONE: Partial<Record<Tab, 'yellow'>> = { WAITING: 'yellow', ASKED: 'yellow', NOT_EQUAL: 'yellow' }

const isSpaceOnCase = (params: { readonly event: KeyboardEvent; readonly data?: SheetRow | undefined }): boolean => params.event.key === ' ' && params.data?.kind === 'P' && !params.data.item.readOnly

const DEFAULT_COLUMN: ColDef<SheetRow> = {
  sortable: false,
  resizable: true,
  suppressMovable: true,
  filter: false,
  suppressHeaderMenuButton: true,
  suppressHeaderContextMenu: true,
  wrapHeaderText: true,
  // A door in a cell (the case's number, ≠, ⋯) keeps its own keys; Space on a case shows or hides its rows (onCellKeyDown), never ticks it.
  suppressKeyboardEvent: (params) => !params.editing && (rendererOwnsKeyboard(params) || isSpaceOnCase(params)),
}

const PINNED_BOTTOM: SheetRow[] = [TOTALS_ROW]
const NO_COLUMNS: ReadonlySet<ColumnId> = new Set()
const NO_KEYS: readonly string[] = []

type SaveState = 'idle' | 'saving' | 'saved'

/** The one window open over the sheet. */
type Win =
  | { readonly kind: 'amounts' | 'take' | 'takeOut'; readonly caseKey: string; readonly lineId: string }
  | { readonly kind: 'note'; readonly caseKey: string; readonly lineId: string; readonly reason: ReasonOption | null }
  | { readonly kind: 'edit'; readonly caseKey: string; readonly lineId: string; readonly column: ColumnId }
  /** A row's photos (a case's own: no row), open on the photo at `index`; `dropped` on its cell: they go up. */
  | { readonly kind: 'photos'; readonly caseKey: string; readonly lineId: string | null; readonly index: number; readonly dropped?: readonly File[] }
  | { readonly kind: 'customise' }

/** A moment as the sheet says it: today the time alone ("10:41"), any other day the day too ("16/12/2026, 10:41"). */
export const momentWords = (at: string, locale: Locale, now: Date = new Date()): string => (formatDate(at, { locale }) === formatDate(now, { locale }) ? formatTime(at, { locale }) : formatDateTime(at, { locale }))

const atOf = (item: SheetCase, line: SheetLine): RowAt => ({ caseId: item.id, lineId: line.id })

function Sheet(props: ReturnsGridViewProps) {
  const { door, read, tab, q } = props
  const { t, locale } = useReturnsWords()
  const { toast } = useToast()
  const { ref, value: measured } = useRoomWidth(door === 'portal' ? portalRoomOf : roomOf, 'wide')
  const room: Room = useCardsUntilTable(measured === 'cards') ? 'cards' : measured
  const propsRef = useRef(props)
  propsRef.current = props
  const apiRef = useRef<GridApi<SheetRow> | null>(null)
  // The table comes a moment after its page (lib/table): what was asked of it meanwhile is done when it is here.
  const [gridHere, setGridHere] = useState(false)
  /** What a person typed and the sheet or the server refused, by cell: the editor opens on it again until it is saved or Esc lets it go (a
   *  refusal often reads the sheet again, so a new read never throws it away). */
  const typedRef = useRef(new Map<string, string>())

  const [shut, setShut] = useState<ReadonlySet<string>>(() => new Set())
  const [ticked, setTicked] = useState<readonly string[]>(props.selection?.keys ?? NO_KEYS)
  const [save, setSave] = useState<SaveState>('idle')
  const [win, setWin] = useState<Win | null>(props.start?.amounts ? { kind: 'amounts', ...props.start.amounts } : props.start?.photos ? { kind: 'photos', ...props.start.photos } : null)
  const [outOpen, setOutOpen] = useState(props.start?.outOpen ?? false)
  const [reasons, setReasons] = useState<readonly ReasonOption[] | null>(null)
  /** What the focused cell says about itself (why it is held …): the foot says it, so the keyboard reads what the pointer's tip says. */
  const [focusWords, setFocusWords] = useState<string | null>(null)

  const cases = useMemo(() => read?.cases ?? [], [read])
  const seesPrices = read?.seesPrices ?? false
  const hidden = props.hidden ?? NO_COLUMNS
  const rows = useMemo(() => rowsOf(cases, shut), [cases, shut])
  // Who types nothing here (a customer's Finance) is not told that the sheet saves by itself.
  const types = useMemo(() => cases.some((item) => item.lines.some((line) => line.may.change === null || line.may.amount === null)), [cases])
  const picked = useMemo(() => {
    const keys = new Set(ticked)
    return cases.filter((item) => keys.has(item.key))
  }, [cases, ticked])

  // ---- the reasons of the list: read once something may change --------------------------------------------------------------------
  const reasonsRef = useRef<readonly ReasonOption[] | null>(null)
  const loadReasons = useCallback(async (): Promise<readonly ReasonOption[] | null> => {
    if (reasonsRef.current) return reasonsRef.current
    try {
      const list = await propsRef.current.acts.reasons()
      if (list.length === 0) return null
      reasonsRef.current = list
      setReasons(list)
      return list
    } catch {
      return null
    }
  }, [])
  const mayChange = useMemo(() => cases.some((item) => !item.readOnly && item.lines.some((line) => line.may.change === null)), [cases])
  useEffect(() => {
    if (mayChange) void loadReasons()
  }, [mayChange, loadReasons])

  // ---- one act: its save words, the server's warnings, its refusal in words ---------------------------------------------------------
  /** Null when it was done (its warnings, else `done`, are said); else the refusal in words, for the cell or the window that asked. */
  const perform = useCallback(
    async (run: () => Promise<ActAnswer>, done: string | null): Promise<string | null> => {
      setSave('saving')
      let answer: ActAnswer | null = null
      try {
        answer = await run()
      } catch {
        // Not answered at all: the words below.
      }
      if (answer === null || !answer.ok) {
        setSave('idle')
        return answer === null ? t('refused.failed') : say(answer.words, locale)
      }
      setSave('saved')
      // Never a stop: a warning is said, the act is done.
      for (const words of answer.warnings) toast(say(words, locale), 'warning')
      if (answer.warnings.length === 0 && done !== null) toast(done, 'success')
      return null
    },
    [locale, t, toast],
  )
  const refuse = useCallback((words: string | null) => words !== null && toast(words, 'danger'), [toast])

  /** The ONE write of a typed field; the refusal in words, or null. */
  const write = useCallback(
    (item: SheetCase, line: SheetLine, typed: Typed): Promise<string | null> => {
      const { acts } = propsRef.current
      if (typed.kind === 'change') return perform(() => acts.changeRow(atOf(item, line), typed.change), null)
      if (typed.kind === 'amount') return perform(() => acts.setAmount(atOf(item, line), typed.amount), null)
      return Promise.resolve(typed.kind === 'refused' ? typed.words : null)
    },
    [perform],
  )

  // ---- the hands of a row (the grid's act column and the phone's cards) ---------------------------------------------------------------
  const open = useCallback((kind: 'amounts' | 'take' | 'takeOut', item: SheetCase, line: SheetLine) => setWin({ kind, caseKey: item.key, lineId: line.id }), [])
  const onPhotos = useCallback<OpenPhotos>((item, line, index, dropped) => setWin({ kind: 'photos', caseKey: item.key, lineId: line?.id ?? null, index, ...(dropped ? { dropped } : {}) }), [])
  const hands = useMemo<RowHands>(
    () => ({
      door,
      t,
      locale,
      onAmounts: (item, line) => open('amounts', item, line),
      onTakeOut: (item, line) => open('takeOut', item, line),
      onPhotos,
      onNote: (item, line) => {
        setWin({ kind: 'note', caseKey: item.key, lineId: line.id, reason: null })
      },
      // The portal takes the factory's amount at once; the office says why first.
      onTake: (item, line, amount) => {
        if (door === 'office') open('take', item, line)
        else void perform(() => propsRef.current.acts.takeTheirs(atOf(item, line), amount, null), t('toast.took')).then(refuse)
      },
      onPutBack: (item, line) => void perform(() => propsRef.current.acts.putBack(atOf(item, line)), t('toast.putBack')).then(refuse),
      caseItems: (item) => propsRef.current.caseItems?.(item) ?? [],
    }),
    [door, locale, onPhotos, open, perform, refuse, t],
  )
  const handsRef = useRef(hands)
  handsRef.current = hands

  const onToggle = useCallback((key: string) => {
    setShut((current) => {
      const next = new Set(current)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }, [])

  const caseMark = props.caseMark
  const context = useMemo<CellContext>(
    () => ({ ...(caseMark ? { caseMark } : {}), door, t, locale, shut, totals: { cases: picked.length > 0 ? picked : cases, selected: picked.length > 0 }, onToggle, onAmounts: hands.onAmounts, onPhotos }),
    [door, t, locale, shut, picked, cases, onToggle, hands, onPhotos, caseMark],
  )
  useEffect(() => {
    const api = apiRef.current
    if (!api || api.isDestroyed()) return
    api.setGridOption('context', context)
    api.refreshCells({ force: true, suppressFlash: true })
  }, [context])

  // ---- typing in the grid: one write per cell; a refused text opens the editor on it again -----------------------------------------------
  /** What a cell said when its typing began: somebody else's value is never written over unseen (lib/typed-cell). */
  const begun = useRef(begunCells()).current
  /** The open editor stands on words that waited in its cell: Enter on them, unchanged, writes them. Read as it opens: what is kept while it closes is for the next time. */
  const waited = useRef<{ readonly cell: string; readonly text: string } | null>(null)
  const hand = useHand()
  /** The cell is drawn again: it is marked while typed words wait in it. */
  const redraw = useCallback((rowKey: string, column: string) => {
    const api = apiRef.current
    const node = api && !api.isDestroyed() ? api.getRowNode(rowKey) : null
    if (api && node) api.refreshCells({ rowNodes: [node], columns: [column], force: true, suppressFlash: true })
  }, [])
  const reopen = useCallback((rowKey: string, column: string) => {
    setTimeout(() => {
      const api = apiRef.current
      const node = api && !api.isDestroyed() ? api.getRowNode(rowKey) : null
      if (api && node && node.rowIndex !== null) api.startEditingCell({ rowIndex: node.rowIndex, colKey: column })
    }, 0)
  }, [])
  const commit = useCallback(
    async (row: SheetRow, column: ColumnId, raw: string) => {
      if (row.kind !== 'C') return
      const { item, line } = row
      const kind = editKindOf(door, column, item, line)
      if (kind === null) return
      const cell = `${row.key}|${column}`
      const says = cellSays(kind, line, door)
      const { changed } = begun.ended(cell, says)
      const still = hand()
      typedRef.current.delete(cell) // on its way: Enter on it again sends nothing twice
      // A picked reason or wish is picked again from its list; a typed text stays in the cell.
      const picked = kind === 'reason' || kind === 'wish'
      const typed = typedOf(kind, line, raw, reasonsRef.current ?? [], { door, t, locale })
      if (typed.kind === 'none') return redraw(row.key, column)
      if (changed && typed.kind !== 'refused') {
        refuse(t(picked ? 'refused.changedPick' : says === '' ? 'refused.emptied' : 'refused.changed', { now: draftWords(kind, line, { door, t, locale }) }))
        if (picked) return
        typedRef.current.set(cell, raw)
        return reopen(row.key, column)
      }
      if (typed.kind === 'note') return setWin({ kind: 'note', caseKey: item.key, lineId: line.id, reason: typed.reason })
      if (typed.kind !== 'refused') begun.knows(cell, typed.kind === 'amount' ? amountDraft(typed.amount) : kind === 'reason' ? reasonSays(raw.trim(), null) : raw.trim())
      const refusal = await write(item, line, typed)
      if (refusal === null) return redraw(row.key, column)
      refuse(refusal)
      if (picked) return
      typedRef.current.set(cell, raw)
      // A "no" that comes late opens no cell under the hand of who types in the next one already: the words wait, marked.
      if (still()) return reopen(row.key, column)
      redraw(row.key, column)
      toast(t('refused.waits', { place: `${caseNameOf(item, t)}, ${headWords(door, column, t)}` }), 'warning')
    },
    [begun, door, hand, locale, redraw, refuse, reopen, t, toast, write],
  )
  const onCellEditRequest = useCallback(
    (event: { data?: SheetRow; column?: { getColId(): string }; newValue?: unknown }) => {
      const id = event.column?.getColId()
      if (event.data && id) void commit(event.data, id as ColumnId, event.newValue === null || event.newValue === undefined ? '' : String(event.newValue))
    },
    [commit],
  )
  const leaves = useRowLeaves(
    useCallback((key: string) => rows.some((row) => row.key === key), [rows]),
    useCallback((words: string) => void toast(words, 'warning'), [toast]),
  )
  const onCellEditingStarted = useCallback(
    (event: { data?: SheetRow; column?: { getColId(): string }; event?: Event | null }) => {
      const row = event.data
      const id = (event.column?.getColId() ?? '') as ColumnId
      const kind = row?.kind === 'C' ? editKindOf(door, id, row.item, row.line) : null
      if (row?.kind !== 'C' || kind === null) return
      leaves.began(row.key, event.event)
      const cell = `${row.key}|${id}`
      const text = typedRef.current.get(cell)
      waited.current = text === undefined ? null : { cell, text }
      begun.began(cell, cellSays(kind, row.line, door))
    },
    [begun, door, leaves],
  )
  // Enter again on a refused text (the connection is back …): the grid sees no change in it and asks nothing, so it is sent from here.
  const onCellEditingStopped = useCallback(
    (event: { data?: SheetRow; column?: { getColId(): string }; event?: Event | null; valueChanged?: boolean }) => {
      const id = (event.column?.getColId() ?? '') as ColumnId
      leaves.closed()
      const before = waited.current
      waited.current = null
      if (!event.data || event.valueChanged) return
      const cell = `${event.data.key}|${id}`
      const text = (event.event as KeyboardEvent | null | undefined)?.key === 'Enter' && before?.cell === cell ? before.text : undefined
      if (text !== undefined) void commit(event.data, id, text)
      else begun.closed(cell)
    },
    [begun, commit, leaves],
  )
  const onCellKeyDown = useCallback(
    (event: { data?: SheetRow; column?: { getColId(): string }; event?: Event | null }) => {
      const key = event.event as KeyboardEvent | undefined
      const row = event.data
      const id = (event.column?.getColId() ?? '') as ColumnId
      if (!key || !row || row.kind === 'T') return
      // Esc in a reopened editor lets the refused text go.
      if (key.key === 'Escape') {
        if (typedRef.current.delete(`${row.key}|${id}`)) setTimeout(() => redraw(row.key, id), 0)
        return
      }
      const target = key.target as HTMLElement | null
      // The tick box keeps its own keys (Space ticks the case).
      if (!target?.classList.contains('ag-cell') || key.metaKey || key.ctrlKey || key.altKey || id.startsWith('ag-Grid') || mayType(door, id, row)) return
      if (key.key === 'Enter') {
        const button = target.querySelector<HTMLButtonElement>('button')
        if ((event.column?.getColId() ?? '') === 'actions') return button?.focus()
        if (button && (id === 'same' || id === 'photos')) return button.click()
        // A held cell stays where it is: the foot says why.
        if (row.kind === 'C' && editKindOf(door, id, row.item, row.line) !== null) return
        const link = [...(ref.current?.querySelectorAll<HTMLAnchorElement>('a[data-case]') ?? [])].find((entry) => entry.dataset.case === row.item.key)
        if (link) link.click()
        else window.location.assign(row.item.href)
      } else if (key.key === ' ' && row.kind === 'P' && !row.item.readOnly) {
        key.preventDefault()
        onToggle(row.key)
      } else if (key.key === 'p' && row.kind === 'C' && (row.line.photos.length > 0 || row.line.may.photos === null)) onPhotos(row.item, row.line, 0)
    },
    [door, onPhotos, onToggle, redraw, ref],
  )
  const onCellFocused = useCallback(
    (event: { rowIndex?: number | null; rowPinned?: string | null; column?: { getColId(): string } | string | null; api: GridApi<SheetRow> }) => {
      const id = typeof event.column === 'string' ? event.column : event.column?.getColId()
      const row = event.rowIndex === null || event.rowIndex === undefined || event.rowPinned ? undefined : event.api.getDisplayedRowAtIndex(event.rowIndex)?.data
      setFocusWords(id ? cellSaysOf({ door, t, locale }, id as ColumnId, row) : null)
    },
    [door, locale, t],
  )

  // ---- the columns: the bands of the door, then the design system's act column ---------------------------------------------------------
  const hiddenKey = [...hidden].sort().join(',')
  const moneyPinned = room === 'wide'
  const columnDefs = useMemo(() => {
    const bandClass = (tone: string) => [...groupToneClasses(tone, false), 'fw-prs-band', `fw-prs-band-${tone}`, `fw-rgr-band-${tone}`]
    const headOf = (id: ColumnId): string => headWords(door, id, t)
    const bandWords = (id: BandId): string => (id === 'customer' ? '' : t(`strip.${id}`))
    let asking = false
    const reasonEditorOf = (params: { data?: SheetRow; api: GridApi<SheetRow> }) => {
      const row = params.data
      if (row?.kind !== 'C') return undefined
      // The list not read yet (or a read that failed): read it now and open the list again with it.
      if (reasonsRef.current === null && !asking) {
        asking = true
        void loadReasons().then((list) => {
          asking = false
          if (params.api.isDestroyed()) return
          params.api.stopEditing(true)
          if (list === null) toast(t('refused.reasons'), 'danger')
          else reopen(row.key, 'reason')
        })
      }
      const editor = selectEditor(reasonOptionsOf(row.line, reasonsRef.current ?? [], locale))
      return { component: editor.cellEditor, params: editor.cellEditorParams, popup: true, popupPosition: 'under' as const }
    }
    const wishEditorOf = () => {
      const editor = selectEditor(WISHES.map((wish) => ({ value: wish, label: wishWordsOf(wish, t) })), wishWordsOf(null, t))
      return { component: editor.cellEditor, params: editor.cellEditorParams, popup: true, popupPosition: 'under' as const }
    }
    const valueOf = (id: ColumnId, row: SheetRow | undefined): string => {
      if (row?.kind !== 'C') return ''
      const kind = editKindOf(door, id, row.item, row.line)
      if (kind === null) return ''
      const typed = typedRef.current.get(`${row.key}|${id}`)
      if (typed !== undefined) return typed
      return draftSeen(kind, row.line, door, locale)
    }
    const bands = bandsOf(door, seesPrices).map(
      (band): ColGroupDef<SheetRow> => ({
        groupId: `band-${band.id}`,
        headerName: bandWords(band.id),
        headerClass: bandClass(band.tone),
        children: band.columns.map(
          (id): ColDef<SheetRow> => ({
            colId: id,
            headerName: headOf(id),
            width: WIDTH[door][id],
            minWidth: WIDTH[door][id],
            // Item and Next step take the room that is left: no dead space on the right.
            ...(id === 'item' ? { flex: 2 } : id === 'next' ? { flex: 1 } : {}),
            ...(band.pinned ? { pinned: band.pinned, lockPinned: true } : ((moneyPinned ? MONEY_PINNED[id] : undefined) ?? { pinned: null })),
            hide: hidden.has(id),
            headerClass: NUMBER_COLUMNS.has(id) ? 'nds-ag-head-num' : undefined,
            cellRenderer: id === 'case' ? CaseCell : ValueCell,
            cellRendererParams: { sheetColumn: id },
            valueGetter: (params) => valueOf(id, params.data),
            editable: (params) => mayType(door, id, params.data),
            cellEditor: 'agTextCellEditor',
            ...(id === 'reason' ? { cellEditorSelector: reasonEditorOf } : id === 'wish' ? { cellEditorSelector: wishEditorOf } : {}),
            tooltipValueGetter: (params) => cellTipOf({ door, t, locale }, id, params.data),
            cellClass: (params) => {
              const classes = ['fw-prs-cell']
              const row = params.data
              const money = id === 'brand' || id === 'factory'
              if (NUMBER_COLUMNS.has(id)) classes.push('fw-prs-cell-num')
              if (money) classes.push('fw-money-input') // N18: its editor's typed amount hides with the amounts
              if (mayType(door, id, row)) classes.push('fw-prs-cell-ed')
              if (id === theirColumn(door) && row?.kind === 'C' && !row.item.readOnly) classes.push('fw-prs-cell-lock', ...(door === 'office' ? ['fw-prs-cell-theirs'] : []))
              return classes
            },
            // What was typed and not taken waits in this cell: open it, Enter writes it.
            cellClassRules: { 'fw-prs-cell-waits': (params) => !!params.data && typedRef.current.has(`${params.data.key}|${id}`) },
          }),
        ),
      }),
    )
    return [...bands, actColumnOf(() => handsRef.current)]
    // `hiddenKey` stands for `hidden` (a new Set when a box changes).
  }, [door, seesPrices, moneyPinned, t, locale, hiddenKey, loadReasons, reopen, toast])

  // ---- the ticked cases -----------------------------------------------------------------------------------------------------------------
  const rowSelection = useMemo(
    () =>
      ({
        mode: 'multiRow',
        checkboxes: (params: { data?: SheetRow }) => params.data?.kind === 'P',
        headerCheckbox: false,
        enableClickSelection: false,
        isRowSelectable: (node: IRowNode<SheetRow>) => node.data?.kind === 'P',
      }) as const,
    [],
  )
  const selectionColumnDef = useMemo(() => ({ width: gridGeometry.selectColW, maxWidth: gridGeometry.selectColW, resizable: false, headerComponent: LoadedRowsSelectionHeader, headerName: t('selectAll'), pinned: 'left' as const }), [t])
  const onSelectionChanged = useCallback(() => {
    const keys = apiRef.current?.getSelectedRows().flatMap((row) => (row.kind === 'P' ? [row.key] : [])) ?? []
    setTicked(keys)
    propsRef.current.selection?.onChange(keys)
  }, [])
  // The page cleared or changed the ticks itself: the grid follows.
  const wanted = props.selection?.keys
  useEffect(() => {
    const api = apiRef.current
    if (!api || api.isDestroyed() || wanted === undefined) return
    const keys = new Set(wanted)
    api.forEachNode((node) => {
      if (node.data?.kind === 'P' && Boolean(node.isSelected()) !== keys.has(node.data.key)) node.setSelected(keys.has(node.data.key))
    })
  }, [wanted, gridHere])

  // ---- a row another person changed flashes once (reduced motion: no flash, prices-sheet.css) --------------------------------------------
  const flashRef = useRef<ReadonlySet<string>>(new Set())
  const flashKeys = props.flashKeys ?? NO_KEYS
  useEffect(() => {
    flashRef.current = new Set(flashKeys)
    const api = apiRef.current
    if (!api || api.isDestroyed() || flashKeys.length === 0) return
    flashRows(api, flashKeys)
  }, [flashKeys])
  const rowClassRules = useMemo(() => ({ 'fw-prs-flash': (params: { data?: SheetRow }) => !!params.data && flashRef.current.has(params.data.key) }), [])
  const getRowId = useCallback((params: { data: SheetRow }) => params.data.key, [])
  const getRowClass = useCallback((params: { data?: SheetRow }) => (params.data ? `fw-prs-row is-${params.data.kind.toLowerCase()}${params.data.item?.readOnly ? ' is-readonly' : ''}` : undefined), [])
  const rowHeight = useCallback((params: { node: { rowPinned?: string | null } }) => (params.node.rowPinned ? TOTALS_PX : ROW_PX), [])
  const onGridReady = useCallback((event: GridReadyEvent<SheetRow>) => {
    apiRef.current = event.api
    setGridHere(true)
  }, [])

  // ---- the parts around the sheet ----------------------------------------------------------------------------------------------------------
  const lines = useMemo(() => cases.flatMap((item) => item.lines), [cases])
  const differ = seesPrices ? lines.filter((line) => sameOf(line.money).kind === 'differs').length : 0
  const taken = useMemo(() => cases.flatMap((item) => item.out.map((line) => ({ item, line }))), [cases])
  const lastChange = useMemo(() => cases.reduce<string | null>((latest, item) => (latest === null || item.lastUpdate > latest ? item.lastUpdate : latest), null), [cases])
  const time = (at: string) => momentWords(at, locale)
  const empty = read !== null && rows.length === 0 && !props.loading

  const counts = (
    <>
      <b>{t('toolbar.cases', { count: cases.length })}</b> · {t('toolbar.rows', { count: lines.length })}
      {differ > 0 ? (
        <Pill tone="warning" className="fw-rgr-differ">
          {t('toolbar.differ', { count: differ })}
        </Pill>
      ) : null}
    </>
  )
  const tabRow = read ? (
    <div className="fw-prs-tabrow fw-rgr-tabrow">
      {/* fix 3: the strip scrolls sideways with the design system's fade and arrow; no tab's word is cut */}
      <Tabs
        overflow="scroll"
        touch={room === 'cards'}
        ariaLabel={t('tabs.label')}
        active={tab}
        onChange={(id) => isTab(door, id) && props.onTab(id)}
        tabs={read.tabs.map((entry) => {
          const tone = entry.count > 0 ? TAB_TONE[entry.id] : undefined
          return {
            id: entry.id,
            label: (
              <span className="fw-prs-tab">
                {t(`tabs.${entry.id}`)}
                <span className={`fw-prs-tabn${tone ? ` ${departmentToneClass(tone)}` : ''}`}>{formatNumber(entry.count, locale)}</span>
              </span>
            ),
          }
        })}
      />
    </div>
  ) : null
  // PR-5 E4 (R4 item 4): the DS search slot, whose field fills it — the home-made span left the field at its own width (about 20 letters),
  // so "Cerca una pratica o un cliente" was cut after 24.
  const find = (
    <GridSearchSlot>
      <Input size="sm" touch={room === 'cards'} leadingIcon={<Search size={14} aria-hidden />} value={q} placeholder={t(`toolbar.find.${door}`)} aria-label={t(`toolbar.find.${door}All`)} title={t(`toolbar.find.${door}All`)} onChange={(event) => props.onQ(event.target.value)} />
    </GridSearchSlot>
  )
  const nothing = (
    <p className="fw-rgr-none" role="status">
      {q.trim() ? t('none.search', { query: q.trim() }) : t('none.tab')}
      {q.trim() ? (
        <Button size="sm" variant="link" onClick={() => props.onQ('')}>
          {t('none.clear')}
        </Button>
      ) : null}
    </p>
  )
  const none = empty ? (props.noRows ?? nothing) : null
  const fold = taken.length > 0 ? <TakenOutFold taken={taken} open={outOpen} onOpen={setOutOpen} hands={hands} /> : null
  const foldList = taken.length > 0 && outOpen ? <TakenOutList taken={taken} hands={hands} /> : null
  const keys = useMemo<ListKey[]>(
    () => [
      ...(props.onNew ? [{ keys: ['c'], does: t('keys.new') }] : []),
      ...(props.onNewRepair ? [{ keys: ['n'], does: t('keys.newRepair') }] : []),
      { keys: ['↵'], does: t('keys.enter') },
      { keys: ['Esc'], does: t('keys.esc') },
      { keys: ['Space'], does: t('keys.space') },
      { keys: ['p'], does: t('keys.photos') },
    ],
    [Boolean(props.onNew), Boolean(props.onNewRepair), t],
  )
  const onExport = props.onExport

  const sheet = (
    <GridSheet
      density="compact"
      gutter={0}
      className={empty ? 'fw-prs-empty' : undefined}
      toolbar={
        <>
          {tabRow}
          <GridToolbar
            count={counts}
            right={
              <>
                {door === 'office' || types ? <SaveWords save={save} t={t} /> : null}
                {props.onCustomise ? (
                  <Button size="sm" onClick={() => setWin({ kind: 'customise' })}>
                    {t('toolbar.customise')}
                  </Button>
                ) : null}
                {picked.length > 0 ? props.tickedActs?.(picked) : null}
                {onExport ? (
                  <Button size="sm" heldReason={cases.length === 0 ? t('toolbar.nothing') : null} onClick={() => onExport(picked.length > 0 ? picked : cases)}>
                    {t('toolbar.export')}
                  </Button>
                ) : null}
              </>
            }
          >
            {find}
          </GridToolbar>
          {none}
        </>
      }
      footer={
        <>
          {foldList}
          <GridFooterStrip>
            <span className="fw-prs-foot">{t('foot.rows', { count: rows.length })}</span>
            {fold}
            <span className={props.offline ? 'fw-prs-live is-offline' : 'fw-prs-live'}>
              <i aria-hidden />
              {lastChange ? t(props.offline ? 'foot.offlineAt' : 'foot.liveAt', { time: time(lastChange) }) : t(props.offline ? 'foot.offline' : 'foot.live')}
            </span>
            {read?.truncated ? <span className="fw-prs-foot">{t('foot.truncated')}</span> : null}
            <GridFooterSpacer />
            {/* The door's lock sentence; on a cell that has something to say (held, the other side's amount) its words stand here. */}
            <span className={focusWords ? 'fw-prs-lock fw-rgr-says' : 'fw-prs-lock'} role="status" aria-live="polite">
              <Lock size={12} aria-hidden />
              {focusWords ?? t(`${seesPrices ? 'foot.lockPrices' : 'foot.lock'}.${door}`)}
            </span>
            <ListKeysInfo keys={keys} />
          </GridFooterStrip>
        </>
      }
    >
      <ScrollHint scroller=".ag-grid-viewport" className="fw-prs-shint">
        <FitGrid<SheetRow>
          fill={!empty}
          domLayout={empty ? 'autoHeight' : 'normal'}
          rowHeight={ROW_PX}
          getRowHeight={rowHeight}
          headerHeight={HEAD_PX}
          groupHeaderHeight={STRIP_PX}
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
          reloading={(props.reloading ?? false) && cases.length > 0}
          suppressNoRowsOverlay
          onGridReady={onGridReady}
          onCellEditRequest={onCellEditRequest}
          onCellEditingStarted={onCellEditingStarted}
          onCellEditingStopped={onCellEditingStopped}
          onCellKeyDown={onCellKeyDown}
          onCellFocused={onCellFocused}
          onSelectionChanged={onSelectionChanged}
        />
      </ScrollHint>
    </GridSheet>
  )

  const cards = (
    <div className="fw-prs-phonecard fw-rgr-phonecard">
      {tabRow}
      <div className="fw-rgr-phonebar">
        <span className="fw-prs-foot">{counts}</span>
        {find}
      </div>
      {none}
      <ReturnsCards cases={cases} door={door} t={t} locale={locale} hands={hands} caseMark={caseMark} onPhotos={onPhotos} onEdit={(item, line, column) => setWin({ kind: 'edit', caseKey: item.key, lineId: line.id, column })} />
      {fold && (
        <div className="fw-rgr-phonefoot">
          {fold}
          {foldList}
        </div>
      )}
      {read?.truncated ? <p className="fw-prs-foot fw-rgr-phonefoot">{t('foot.truncated')}</p> : null}
    </div>
  )

  return (
    <div className={`fw-prs fw-rgr fw-rgr-${door}`} ref={ref} onInput={leaves.typing} onErrorCapture={(event) => (event.target instanceof HTMLImageElement ? props.onPictureFailed?.() : undefined)}>
      {door === 'office' && (
        <div className="fw-rgr-head">
          <span className="fw-rgr-head-words">
            {t(read !== null && !seesPrices ? 'head.wordsNoPrice' : 'head.words')}
            {read && (
              <span className={props.offline ? 'fw-prs-live is-offline' : 'fw-prs-live'}>
                <i aria-hidden />
                {t(props.offline ? 'head.updatedOffline' : 'head.updated', { time: time(read.asOf) })}
              </span>
            )}
          </span>
          <span className="fw-rgr-head-acts">
            {props.onNewRepair ? (
              <Button size="sm" aria-keyshortcuts="n" heldReason={props.newRepairHeld ?? null} onClick={props.onNewRepair}>
                <Wrench size={14} aria-hidden /> {t('head.newRepair')}
              </Button>
            ) : null}
            {props.onNew ? (
              <Button size="sm" variant="primary" aria-keyshortcuts="c" heldReason={read?.mayRequest ? say(read.mayRequest, locale) : null} onClick={props.onNew}>
                <Plus size={14} aria-hidden /> {t('head.new')}
              </Button>
            ) : null}
          </span>
        </div>
      )}
      {props.tiles && props.tiles.length > 0 ? <OfficeTiles tiles={props.tiles} label={t('tiles.label')} /> : null}
      {read !== null && !seesPrices && (
        <Note tone="info" icon={<EyeOff />} lead={t('noPrice.lead')}>
          {t(`noPrice.body.${door}`)}
        </Note>
      )}
      {props.error && (
        <Banner
          tone="danger"
          title={props.error}
          action={
            props.onRetry ? (
              <Button size="sm" onClick={props.onRetry}>
                {t(`page.retry.${door}`)}
              </Button>
            ) : undefined
          }
        />
      )}
      <div className="fw-rgr-filterslot" data-slot="filters">
        {props.filterSlot}
      </div>
      {read === null && props.noRows}
      {/* Before the first read: that it reads, or only the failed read's banner — never an empty sheet as if it were the data. */}
      {read === null && !props.error && !props.noRows && (
        <p className="fw-prs-loading" role="status">
          <Spinner size={14} />
          {t('page.reading')}
        </p>
      )}
      {read !== null && (room === 'cards' ? cards : sheet)}
      <Windows win={win} cases={cases} door={door} t={t} locale={locale} reasons={reasons ?? NO_REASONS} acts={props.acts} perform={perform} write={write} loadReasons={loadReasons} tell={refuse} onClose={() => setWin(null)} />
      {win?.kind === 'customise' && props.onCustomise && (
        <CustomiseWindow door={door} columns={bandsOf(door, seesPrices).flatMap((band) => band.columns)} hidden={hidden} t={t} onChange={props.onCustomise} onClose={() => setWin(null)} />
      )}
    </div>
  )
}

const NO_REASONS: readonly ReasonOption[] = []

/** The window open on a row, on the row as the read has it now (a row that left the read closes it). */
function Windows({ win, cases, door, t, locale, reasons, acts, perform, write, loadReasons, tell, onClose }: { tell: (words: string) => void; win: Win | null; cases: readonly SheetCase[]; door: Door; t: Translate; locale: Locale; reasons: readonly ReasonOption[]; acts: ReturnsActs; perform: (run: () => Promise<ActAnswer>, done: string | null) => Promise<string | null>; write: (item: SheetCase, line: SheetLine, typed: Typed) => Promise<string | null>; loadReasons: () => Promise<unknown>; onClose: () => void }) {
  const editsReason = win?.kind === 'edit' && win.column === 'reason'
  useEffect(() => {
    if (editsReason) void loadReasons()
  }, [editsReason, loadReasons])
  if (win === null || win.kind === 'customise') return null
  const item = cases.find((entry) => entry.key === win.caseKey)
  const line = item?.lines.find((entry) => entry.id === win.lineId)
  if (item && win.kind === 'photos' && (line || win.lineId === null)) {
    return <PhotosWindow key={`photos:${item.key}:${win.lineId ?? ''}`} door={door} item={item} line={line ?? null} start={win.index} t={t} locale={locale} dropped={win.dropped} acts={acts} perform={perform} tell={tell} onClose={onClose} />
  }
  if (!item || !line || win.kind === 'photos') return null
  const at = atOf(item, line)
  const ctx = { door, t, locale }
  const key = `${win.kind}:${item.key}:${line.id}`
  switch (win.kind) {
    case 'amounts':
      return (
        <AmountsWindow
          key={key}
          door={door}
          item={item}
          line={line}
          t={t}
          locale={locale}
          history={() => acts.history(at)}
          onTake={(amount, why) => perform(() => acts.takeTheirs(at, amount, why), t('toast.took'))}
          onTakeBack={(why) => perform(() => acts.takeBack(at, why), t('toast.takenBack'))}
          onClose={onClose}
        />
      )
    case 'take': {
      // The office's ✓: why first (3 to 500), then the brand's amount as it was read.
      const amount = line.money?.[theirColumn(door)] ?? null
      if (amount === null) return null
      const words = takeWords(ctx, line, amount)
      return <WordsWindow key={key} icon={Check} tone="emerald" title={words} item={item} line={line} label={t('why.label')} hint={t('why.accept')} go={words} heldOf={(text) => whyHeld(text, t)} t={t} locale={locale} onGo={(why) => perform(() => acts.takeTheirs(at, amount, why), t('toast.took'))} onClose={onClose} />
    }
    case 'takeOut':
      return <WordsWindow key={key} icon={CircleMinus} tone="orange" title={t('takeOut.title')} item={item} line={line} body={t('takeOut.body')} label={t('takeOut.label')} go={t('takeOut.go')} heldOf={() => null} t={t} locale={locale} onGo={(why) => perform(() => acts.takeOut(at, why === '' ? null : why), t('toast.takenOut'))} onClose={onClose} />
    case 'note': {
      const code = win.reason?.code ?? line.reason.code
      const reason = win.reason ?? line.reason
      return (
        <WordsWindow
          key={`${key}:${code}`}
          icon={NotebookPen}
          tone="blue"
          title={t('note.title', { reason: say(reason.words, locale) })}
          item={item}
          line={line}
          label={t('note.label')}
          go={t('note.save')}
          start={win.reason === null ? (line.reasonNote ?? '') : ''}
          says={reasonSays(line.reason.code, line.reasonNote)}
          theirs={draftWords('reason', line, { door, t, locale })}
          heldOf={(text) => (text.trim() === '' || text.trim().length > NOTE_MAX ? t('refused.note') : null)}
          t={t}
          locale={locale}
          onGo={(note) => write(item, line, { kind: 'change', change: { reason: { code, note } } })}
          onClose={onClose}
        />
      )
    }
    case 'edit': {
      const kind = editKindOf(door, win.column, item, line)
      if (kind === null) return null
      const what = win.column === 'wish' || win.column === 'brand' ? t(`col.${win.column}.${door}`) : t(`col.${win.column}`)
      return (
        <EditRowWindow
          key={`${key}:${win.column}`}
          door={door}
          kind={kind}
          what={what}
          line={line}
          reasons={reasons}
          t={t}
          locale={locale}
          onSave={(raw, note) => {
            const typed = typedOf(kind, line, raw, reasons, ctx)
            // The note was asked in the same window.
            if (kind === 'reason' && note !== null) return raw === line.reason.code && note === line.reasonNote ? Promise.resolve(null) : write(item, line, { kind: 'change', change: { reason: { code: raw, note } } })
            return write(item, line, typed)
          }}
          onClose={onClose}
        />
      )
    }
  }
}

type Taken = readonly { readonly item: SheetCase; readonly line: SheetLine }[]

/** The foot's fold (session 2's "nothing deleted"): "Taken out (n)" opens the list; closed, the first row with its own button. */
function TakenOutFold({ taken, open, onOpen, hands }: { taken: Taken; open: boolean; onOpen: (open: boolean) => void; hands: RowHands }) {
  const first = taken[0]!
  return (
    <span className="fw-rgr-fold">
      <Button size="sm" variant="link" aria-expanded={open} onClick={() => onOpen(!open)}>
        {hands.t('out.title', { count: taken.length })}
      </Button>
      {open ? null : (
        <>
          <span className="fw-prs-muted">
            {caseNameOf(first.item, hands.t)} · {lineWords(first.line)}
            {first.line.removed?.byYou && first.line.removed.reason ? ` (${first.line.removed.reason})` : null}
          </span>
          <PutBack {...first} hands={hands} />
        </>
      )}
    </span>
  )
}

/** Every row taken out: its case, what it is, by which side, when (the day too: it may be days ago) and why, and its own "Put it back" (held: it says why). */
export function TakenOutList({ taken, hands }: { taken: Taken; hands: RowHands }) {
  const { t, door, locale } = hands
  return (
    <ul className="fw-rgr-outs" aria-label={t('out.list')}>
      {taken.map(({ item, line }) => {
        const removed = line.removed
        // BRAND WALL: the portal never reads the factory's reason, only that the factory took it out.
        const why = removed && (door === 'office' || removed.byYou) ? removed.reason : null
        return (
          <li key={`${item.key}/${line.id}`}>
            <span className="fw-rgr-out-words">
              <b>{caseNameOf(item, hands.t)}</b> · {lineWords(line)}
              {removed ? <span className="fw-prs-muted"> · {[t(`out.${removed.byYou ? 'mine' : 'theirs'}.${door}`), formatDateTime(removed.at, { locale }), why].filter(Boolean).join(' · ')}</span> : null}
            </span>
            <PutBack item={item} line={line} hands={hands} />
          </li>
        )
      })}
    </ul>
  )
}

function PutBack({ item, line, hands }: { item: SheetCase; line: SheetLine; hands: RowHands }) {
  const { t, locale } = hands
  const held = line.may.putBack
  return (
    <Button size="sm" variant="link" aria-label={t('out.backNamed', { words: lineWords(line) })} heldReason={held === null ? null : say(held, locale)} onClick={() => hands.onPutBack(item, line)}>
      <Undo2 size={13} aria-hidden /> {t('out.back')}
    </Button>
  )
}

/** The toolbar's Customise: the design system's ONE dialog. The columns keep the bands' order, so only shown / hidden is taken from it. */
function CustomiseWindow({ door, columns, hidden, t, onChange, onClose }: { door: Door; columns: readonly ColumnId[]; hidden: ReadonlySet<ColumnId>; t: Translate; onChange: (column: ColumnId, shown: boolean) => void; onClose: () => void }) {
  return (
    <PreferencesModal
      open
      onClose={onClose}
      value={preferencesOf(columns, hidden)}
      onConfirm={(next) => {
        for (const { column, shown } of columnChangesOf(next, columns, hidden)) onChange(column, shown)
        onClose()
      }}
      allColumns={columnChoicesOf(columns, (column) => (column === 'wish' || column === 'brand' ? t(`col.${column}.${door}`) : t(`col.${column}`)))}
      defaultVisible={columns}
      pageSizeChoices={[]}
      sortFieldOptions={[]}
      showSticky={false}
      title={t('customise.title')}
      listHint={t('customise.sub')}
    />
  )
}

/** The autosave's words: "✓ Autosave on" · "Saving…" · "Saved" (said to a screen reader too). */
function SaveWords({ save, t }: { save: SaveState; t: Translate }) {
  return (
    <span className={`fw-prs-save is-${save}`} role="status" aria-live="polite">
      {save === 'saving' ? <Hourglass size={12} aria-hidden /> : <Check size={12} aria-hidden />}
      {t(`toolbar.save.${save}`)}
    </span>
  )
}
