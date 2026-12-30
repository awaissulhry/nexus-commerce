'use client'

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Check, CheckCheck, Download, Hourglass, Lock, Search, X } from 'lucide-react'
import { Button, Input, Spinner } from '@nexus/ui/primitives'
import { Banner, Tabs, useToast } from '@nexus/ui/components'
import {
  GridFooterSpacer,
  GridFooterStrip,
  GridSearchSlot,
  GridSelectionActions,
  GridSheet,
  GridToolbar,
  SelectionLabel,
  SHEET_GRID_OPTIONS,
  gridGeometry,
  groupToneClasses,
  rendererOwnsKeyboard,
  type ColDef,
  type ColGroupDef,
  type GridApi,
  type GridReadyEvent,
  type IRowNode,
} from '@nexus/ui/grid'
import { LoadedRowsSelectionHeader } from '../../i18n/grid-parts'
import { NexusGrid } from '#table'
import { useCardsUntilTable } from '#table-or-cards'
import { priceRefusalWords } from '@nexus/factory-domain/pricing/write-words'
import { WithMessages } from '../../../record-panels/i18n'
import { ListKeysInfo } from '../../../list-frame/ListKeysInfo'
import type { ListKey } from '../../../list-frame/model'
import { useLocale, useT } from '../../i18n/provider'
import { typedShown } from '../../i18n/typed-decimal'
import { formatNumber, formatTime } from '../../i18n/format'
import { useRoomWidth } from '../../order-cells/use-room-width'
import { useOneStop } from '../../one-stop/one-stop'
import { ScrollHint } from '../../scroll-hint/ScrollHint'
import { departmentToneClass, fixedDepartments, type Department } from '../../department/model'
import '../../department/department.css'
import { LINES_GRID_NS } from '../../lines-grid/model'
import { unclearIn } from '../../lines-grid/numbers'
import { euroWords, plainAmount, sameAmount } from '../decimal-sum'
import { flashRows } from '../../typed-cell/flash-rows'
import { begunCells, inTurns } from '../../typed-cell/model'
import { useRowLeaves } from '../../typed-cell/use-row-leaves'
import { useHand } from '../../typed-cell/use-hand'
import {
  COLUMN_GROUP,
  COLUMN_WIDTH,
  GROUP_TONE,
  IDENTITY_WIDTH,
  NS,
  NUMBER_COLUMNS,
  PRICE_KEYS,
  PRICE_ROW_PX,
  PRICE_TABS,
  SHEET_HEAD_PX,
  SHEET_SCROLLER,
  SHEET_STRIP_PX,
  TAB_TONE,
  TOTALS_KEY,
  columnsOf,
  csvOf,
  groupsOf,
  isCardsRoom,
  lockedGroupOf,
  mayTypeOurs,
  mayTypeOwn,
  readsOnly,
  orderKey,
  orderNameOf,
  priceRowHeightOf,
  priceTyped,
  refusalToastOf,
  sheetFaceOf,
  sheetRowsOf,
  takeableCount,
  takeableOf,
  toastOf,
  totalsOf,
  typedRefusalOf,
  type PriceColumn,
  type PriceGroup,
  type PriceTab,
  type PricesAct,
  type PricesAnswer,
  type PricesDoor,
  type Toast,
  type ActMay,
  type HrefAct,
  type InPlaceAct,
} from '../model'
import type { PriceLine, PriceOrder, PricesRead } from '../schema'
import { CustomiseWindow } from './CustomiseWindow'
import { DeleteDraftWindow } from './DeleteDraftWindow'
import { EqualWindow } from './EqualWindow'
import { FreeWindow } from './FreeWindow'
import { PriceCards } from './PriceCards'
import { PriceKpis } from './PriceKpis'
import { IdentityCell, ValueCell, actColumnOf, type GridRow, type PricesContext } from './PriceCells'
import '../prices-sheet.css'

const NONE_SHUT: ReadonlySet<string> = new Set()

/**
 * owr-s4-4 step 4.1 — THE PRICES SHEET (design § 5c; prototype sheet.js `pricesPage` + `sheetHTML` prices): ONE part for the customer's
 * portal (Orders › Prices: "Your prices — you calculate" vs "Factory prices") and the office (Finance › Prices by customer: "The customer's
 * prices" vs "Our prices"), on the design system's NexusGrid as the orders sheet is. Five KPI tiles (three filter) → the door's note → the
 * card: tabs All · Not equal · Not priced yet · Equal with their counts, the toolbar ("n orders · n piece lines", "Find an order…",
 * "✓ Autosave on", Customise, Export), the bulk bar, the strip, P rows (the order) and C rows (its lines), the totals row, the foot (rows,
 * Live, the lock sentence, ONE ⓘ). Under 720 px of its own room: cards, never the sheet. A typed price is worked out in Decimal and a
 * refused one stays typed; a red "≠" opens the window. The part has no fetch: the door reads, answers every act and opens its orders.
 */
export interface PricesSheetProps {
  readonly door: PricesDoor
  /** The read on screen; null before the first one. */
  readonly read: PricesRead | null
  readonly loading: boolean
  readonly reloading: boolean
  readonly error: string | null
  /** Reads again after a failed read (the banner's button). */
  readonly onRetry?: () => void
  readonly tab: PriceTab
  readonly onTab: (tab: PriceTab) => void
  readonly query: string
  readonly onQuery: (query: string) => void
  /** The office types its price on an ORDER line (pricelists.manage + the price grain); the portal never. */
  readonly mayPrice: boolean
  /** The portal takes the factory price (the answer right + the price grain); the office never. */
  readonly mayTake: boolean
  /** The rows another person changed: they flash once (the door clears them). */
  readonly flashKeys: readonly string[]
  /** The door's note (the lock, its words and the ghost button to Agreed prices). */
  readonly note?: ReactNode
  /** owr-s4-4: who may do which act of the act column (the acts live on today's order pages). */
  readonly acts: ActMay
  /** Where an order opens: its page, or the page that holds an act (Send…, Confirm, Withdraw, Ask to cancel). */
  readonly hrefOf: (order: PriceOrder, act?: HrefAct) => string
  /** owr-s4-f7 (PORTAL H11): the page acts in place on Send…, Withdraw and Ask to cancel (the portal, S2's mechanics); absent: links. */
  readonly onRowAct?: (order: PriceOrder, act: InPlaceAct) => void
  /** owr-s4-f2b (PRODUCTS row 16): the line's picture opens its mockup in the door's file viewer; absent: a picture only. */
  readonly onOpenMockup?: (mockup: { readonly fileId: string; readonly name: string }, returnTo: HTMLElement | null) => void
  readonly onAct: (act: PricesAct) => Promise<PricesAnswer>
  /** The page offers an Undo for a deleted draft: its bin asks nothing first. */
  readonly deletesAtOnce?: boolean
  /**
   * owr-gh-c-visual-p4 (glitch hunt V13-P26): no connection — the browser is offline or the API does not answer (the tab's live state
   * `offline`). The foot then says "Offline", never the green "Live" beside the page's own "No connection". Absent: live.
   */
  readonly offline?: boolean
}

export function PricesSheet(props: PricesSheetProps) {
  return (
    <WithMessages namespaces={[NS, 'lists', 'department', LINES_GRID_NS]}>
      <Sheet {...props} />
    </WithMessages>
  )
}

const TOTALS_ROW: GridRow = { key: TOTALS_KEY, kind: 'T', order: null, line: null }
const PINNED_BOTTOM: GridRow[] = [TOTALS_ROW]
/** How long the next price of a draft waits for the rows after the one before it. */
const READ_WAIT_MS = 5_000

/** What a typed price cell says, read from its row ('' = no price). */
const saysOf = (row: GridRow, column: PriceColumn): string => {
  if (row.kind !== 'C' || !row.line) return ''
  return column === 'ownPrice' ? plainAmount(row.line.own.price) : column === 'factoryPrice' ? plainAmount(row.line.factory.price) : ''
}

const DEFAULT_COLUMN: ColDef<GridRow> = {
  sortable: false,
  resizable: true,
  suppressMovable: true,
  filter: false,
  suppressHeaderMenuButton: true,
  suppressHeaderContextMenu: true,
  // A door in a cell (the order's number, "≠", the undo arrow, "Open") keeps its own keys; the cell itself edits with Enter. owr-s4-10
  // (P6 bug): while a cell EDITS, its editor's own field has the keys — the grid must still take Enter / Tab / Esc there, or a typed
  // price is never handed in (no save, no refusal words: the editor just stayed open).
  suppressKeyboardEvent: (params: { readonly editing: boolean; readonly event: KeyboardEvent }) => !params.editing && rendererOwnsKeyboard(params),
}

type SaveState = 'idle' | 'saving' | 'saved'

/** The columns a person hid, kept on this device (a remembered convenience: the page works without it). */
function useHiddenColumns(door: PricesDoor): [ReadonlySet<PriceColumn>, (column: PriceColumn, shown: boolean) => void] {
  const storageKey = `fw-prices-sheet-hidden:${door}`
  const [hidden, setHidden] = useState<ReadonlySet<PriceColumn>>(() => new Set())
  useEffect(() => {
    try {
      const kept = JSON.parse(window.localStorage.getItem(storageKey) ?? '[]') as unknown
      if (Array.isArray(kept)) setHidden(new Set(kept.filter((entry): entry is PriceColumn => typeof entry === 'string' && entry in COLUMN_GROUP)))
    } catch {
      // No storage (a private window): every column shows.
    }
  }, [storageKey])
  const change = useCallback(
    (column: PriceColumn, shown: boolean) => {
      setHidden((current) => {
        const next = new Set(current)
        if (shown) next.delete(column)
        else next.add(column)
        try {
          window.localStorage.setItem(storageKey, JSON.stringify([...next]))
        } catch {
          // Kept for this visit only.
        }
        return next
      })
    },
    [storageKey],
  )
  return [hidden, change]
}

function Sheet(props: PricesSheetProps) {
  const { door, read, tab } = props
  const reader = readsOnly(door, props.mayTake, props.acts)
  const t = useT(NS)
  const lists = useT('lists')
  const sayDepartment = useT('department')
  const numberWords = useT(LINES_GRID_NS)
  const locale = useLocale()
  const { toast } = useToast()
  const { ref, value: narrow } = useRoomWidth(isCardsRoom, false)
  const cards = useCardsUntilTable(narrow)
  const departments = useMemo(() => new Map(fixedDepartments(sayDepartment).map((dept) => [dept.no, dept])), [sayDepartment])
  const department = useCallback((no: number): Department | null => departments.get(no) ?? null, [departments])
  const propsRef = useRef(props)
  propsRef.current = props
  const apiRef = useRef<GridApi<GridRow> | null>(null)
  useOneStop(ref, () => !!apiRef.current && !apiRef.current.isDestroyed() && apiRef.current.getEditingCells().length > 0)
  /** What a person typed and the sheet refused, by cell: the editor opens on it again (the typed value stays). */
  const typedRef = useRef(new Map<string, string>())
  /** The price that waited in the cell when its editor opened: Enter without a change sends that one, never one that this very Enter just put there. */
  const waitedRef = useRef<string | undefined>(undefined)
  /** What a price said when its typing began (lib/typed-cell). */
  const begun = useRef(begunCells()).current
  const hand = useHand()
  const turns = useRef(inTurns()).current
  const onTheWay = useRef(new Map<string, { readonly price: string | null }>())
  /** The prices that have no answer yet. */
  const flying = useRef(0)
  // Who closes the page while a price is on its way is asked first: what still stands in line would be lost.
  useEffect(() => {
    const ask = (event: BeforeUnloadEvent) => {
      if (flying.current > 0) event.preventDefault()
    }
    window.addEventListener('beforeunload', ask)
    return () => window.removeEventListener('beforeunload', ask)
  }, [])
  /** The rows that the next read brings (at most READ_WAIT_MS: a price that waits for them goes then with what is here). */
  const readers = useRef(new Set<() => void>()).current
  useEffect(() => {
    for (const tell of [...readers]) tell()
  }, [read, readers])
  const nextRead = useCallback(
    () =>
      new Promise<void>((done) => {
        const tell = () => {
          clearTimeout(timer)
          readers.delete(tell)
          done()
        }
        const timer = setTimeout(tell, READ_WAIT_MS)
        readers.add(tell)
      }),
    [readers],
  )

  const [shut, setShut] = useState<ReadonlySet<string>>(() => new Set())
  const [selected, setSelected] = useState<readonly string[]>([])
  const [save, setSave] = useState<SaveState>('idle')
  const [busy, setBusy] = useState(false)
  const [windowKey, setWindowKey] = useState<{ order: string; line: string } | null>(null)
  /** owr-s4-23: the draft whose bin was pressed ("Delete this draft?" asks first), by its order key. */
  const [deleting, setDeleting] = useState<string | null>(null)
  const [customising, setCustomising] = useState(false)
  /** A price of 0 that waits for its words, and the cell it was typed in. */
  const [freeing, setFreeing] = useState<{ readonly act: Extract<PricesAct, { kind: 'ours' }>; readonly cell: string } | null>(null)
  const [hidden, setColumnShown] = useHiddenColumns(door)

  const orders = useMemo(() => read?.orders ?? [], [read])
  const selectedSet = useMemo(() => new Set(selected), [selected])
  const rows = useMemo<GridRow[]>(() => sheetRowsOf(orders, shut), [orders, shut])
  const ordersRef = useRef(orders)
  ordersRef.current = orders
  const totals = useMemo(() => totalsOf(orders, selectedSet), [orders, selectedSet])
  const pickedOrders = useMemo(() => orders.filter((order) => selectedSet.has(orderKey(order))), [orders, selectedSet])

  // A selected order that left the read leaves the selection too.
  useEffect(() => {
    const keys = new Set(orders.map((order) => orderKey(order)))
    setSelected((current) => (current.every((key) => keys.has(key)) ? current : current.filter((key) => keys.has(key))))
    // A refused price stays typed over a new read; it goes with its line.
    const lines = new Set(sheetRowsOf(orders, NONE_SHUT).map((row) => row.key))
    for (const cell of [...typedRef.current.keys()]) if (!lines.has(cell.slice(0, cell.lastIndexOf('|')))) typedRef.current.delete(cell)
  }, [orders])

  const say = useCallback((words: Toast | null) => words && toast(words.words ? priceRefusalWords(words.words, locale) : t(words.key, words.params), words.tone), [locale, t, toast])

  /** One act through the door: its toast; true when it was done. */
  const run = useCallback(
    async (act: PricesAct): Promise<PricesAnswer> => {
      // owr-s4-23: a delete is no typed value — the toolbar's autosave words ("Saving…", "Saved") speak of typing only
      const typing = act.kind !== 'deleteDraft'
      setBusy(true)
      if (typing) setSave('saving')
      let answer: PricesAnswer
      try {
        answer = await propsRef.current.onAct(act)
      } catch {
        answer = { ok: false, why: 'failed' }
      } finally {
        setBusy(false)
      }
      if (typing) setSave(flying.current > 1 ? 'saving' : answer.ok ? 'saved' : 'idle')
      if (!(answer.ok && answer.said)) say(toastOf(act, answer, propsRef.current.door))
      return answer
    },
    [say],
  )

  const onToggle = useCallback((key: string) => {
    setShut((current) => {
      const next = new Set(current)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }, [])
  const onEqual = useCallback((order: PriceOrder, line: PriceLine) => setWindowKey({ order: orderKey(order), line: line.lineId }), [])
  const onBack = useCallback((order: PriceOrder, line: PriceLine) => void run({ kind: 'back', order, line }), [run])
  const onDeleteDraft = useCallback((order: PriceOrder) => (propsRef.current.deletesAtOnce ? void run({ kind: 'deleteDraft', order }) : setDeleting(orderKey(order))), [run])
  const hrefOf = useCallback((order: PriceOrder, act?: HrefAct) => propsRef.current.hrefOf(order, act), [])
  const rowActs = Boolean(props.onRowAct)
  const onRowAct = useCallback((order: PriceOrder, act: InPlaceAct) => propsRef.current.onRowAct?.(order, act), [])
  const opensMockup = Boolean(props.onOpenMockup) // owr-s4-f2b
  const onOpenMockup = useCallback((mockup: { readonly fileId: string; readonly name: string }, returnTo: HTMLElement | null) => propsRef.current.onOpenMockup?.(mockup, returnTo), [])
  const onKpiTab = useCallback((next: PriceTab) => propsRef.current.onTab(next), [])

  const context = useMemo<PricesContext>(
    () => ({ door, t, locale, shut, totals, mayPrice: props.mayPrice, acts: props.acts, department, hrefOf, onToggle, onEqual, onBack, onDeleteDraft, ...(rowActs ? { onRowAct } : {}), ...(opensMockup ? { onOpenMockup } : {}) }),
    [door, t, locale, shut, totals, props.mayPrice, props.acts, department, hrefOf, onToggle, onEqual, onBack, onDeleteDraft, rowActs, onRowAct, opensMockup, onOpenMockup],
  )
  useEffect(() => {
    const api = apiRef.current
    if (!api || api.isDestroyed()) return
    api.setGridOption('context', context)
    api.refreshCells({ force: true, suppressFlash: true })
  }, [context])

  // ---- typing: ONE act per typed cell; a refused value opens the editor on it again -------------------------------------------------
  /** The cell is drawn again: it is marked while a price waits in it. */
  const redraw = useCallback((rowKey: string, column: PriceColumn) => {
    const api = apiRef.current
    const node = api && !api.isDestroyed() ? api.getRowNode(rowKey) : null
    if (api && node) api.refreshCells({ rowNodes: [node], columns: [column], force: true, suppressFlash: true })
  }, [])
  const reopen = useCallback((rowKey: string, column: PriceColumn) => {
    setTimeout(() => {
      const api = apiRef.current
      const node = api && !api.isDestroyed() ? api.getRowNode(rowKey) : null
      if (api && node && node.rowIndex !== null) api.startEditingCell({ rowIndex: node.rowIndex, colKey: column })
    }, 0)
  }, [])
  const commit = useCallback(
    async (row: GridRow, column: PriceColumn, raw: string) => {
      if (row.kind !== 'C') return
      const { order, line } = row
      if (!line) return
      const cell = `${row.key}|${column}`
      const says = saysOf(row, column)
      const { changed, seen } = begun.ended(cell, says)
      const still = hand()
      typedRef.current.delete(cell) // on its way: Enter on it again sends nothing twice
      const typed = priceTyped(raw)
      const refused = typedRefusalOf(typed)
      if (refused || typed.kind === 'unclear') {
        typedRef.current.set(cell, raw)
        if (typed.kind === 'unclear') toast(unclearIn(numberWords, typed, locale), 'warning')
        else if (refused) say(refusalToastOf(refused, propsRef.current.door))
        reopen(row.key, column)
        return
      }
      const price = typed.kind === 'value' ? typed.value : null
      let act: PricesAct
      // The price that is on its way in this cell: the one that stood there first, typed back at that moment, is a change too.
      const way = onTheWay.current.get(cell)
      let mine: { readonly price: string | null } | null = null
      // Refused for any reason: what was typed stays in the cell (Esc lets it go), it never falls back to the old price by itself. It opens again, unless the
      // person already does something else: a cell that opens under their hand ends that typing and sends half of it.
      const keep = () => {
        // Something newer was typed in this cell meanwhile, and goes after it or waits there itself: nothing of this one stays.
        if (mine && (onTheWay.current.get(cell) !== mine || typedRef.current.has(cell))) return
        typedRef.current.set(cell, raw)
        if (still()) return reopen(row.key, column)
        redraw(row.key, column)
        toast(t('refused.waits', { place: `${orderNameOf(order, propsRef.current.door, t, locale)}, ${t(`col.${column}.${propsRef.current.door}`)}` }), 'warning')
      }
      const theirs = (now: string) => {
        begun.knows(cell, now)
        say({ key: now === '' ? 'refused.emptied' : 'refused.changed', params: { now: euroWords(now, locale) }, tone: 'danger' })
        keep()
      }
      // Somebody else changed this very price while it was typed in: theirs is never written over unseen. What was typed stays in the cell.
      if (changed && !sameAmount(price, says)) return theirs(says)
      begun.knows(cell, plainAmount(price ?? (column === 'factoryPrice' ? line.factory.agreed : null)))
      if (column === 'ownPrice') {
        if (sameAmount(price, way ? way.price : line.own.price)) return
        act = { kind: 'own', order, line, price }
      } else {
        if (price === null) {
          // An empty price of ours = back to the agreed price (prototype `sheetSetLine` fprice: empty → the agreed price).
          if (line.factory.agreed === null || (!way && line.factory.source !== 'HAND')) return
          act = { kind: 'back', order, line }
        } else {
          if (sameAmount(price, way ? (way.price ?? line.factory.agreed) : line.factory.price)) return
          act = { kind: 'ours', order, line, price }
          // Free of charge: its words first, then the price.
          if (sameAmount(price, '0')) {
            typedRef.current.set(cell, raw)
            setFreeing({ act, cell })
            return
          }
        }
      }
      // One price after the other where the next needs what the one before made: the same price again, and the customer's own prices of one draft (they go
      // with the draft's version, which comes with the next read). So a quick hand is never refused by its own save before.
      const draft = column === 'ownPrice' && order.kind === 'DRAFT'
      const own = { price }
      mine = own
      onTheWay.current.set(cell, own)
      flying.current += 1
      let answered = false
      const done = () => {
        if (answered) return
        answered = true
        flying.current -= 1
        // Nothing is on its way any more: the bar does not go on saying "Saving…".
        if (flying.current === 0) setSave((now) => (now === 'saving' ? 'idle' : now))
      }
      await turns(draft ? orderKey(order) : row.key, async (waited) => {
        let go = act
        if (waited) {
          const now = sheetRowsOf(ordersRef.current, NONE_SHUT).find((entry) => entry.key === row.key)
          if (!now || now.kind !== 'C' || !now.line) {
            say(refusalToastOf('gone', propsRef.current.door))
            return keep()
          }
          const nowSays = saysOf(now, column)
          if (!seen.includes(nowSays) && !sameAmount(price, nowSays)) return theirs(nowSays)
          if (act.kind === 'back' && now.line.factory.source !== 'HAND') return // the agreed price stands there already
          go = { ...act, order: now.order, line: now.line }
        }
        const answer = await run(go)
        done()
        if (!answer.ok) return keep()
        await nextRead()
      }).finally(() => {
        done()
        if (onTheWay.current.get(cell) === own) onTheWay.current.delete(cell)
      })
    },
    [begun, hand, turns, nextRead, redraw, t, locale, numberWords, reopen, run, say, toast],
  )
  const leaves = useRowLeaves(
    useCallback((key: string) => rows.some((row) => row.key === key), [rows]),
    useCallback((words: string) => void toast(words, 'warning'), [toast]),
  )
  const onCellEditingStarted = useCallback(
    (event: { data?: GridRow; column?: { getColId(): string }; event?: Event | null }) => {
      const id = event.column?.getColId()
      if (event.data) leaves.began(event.data.key, event.event)
      if (!event.data || (id !== 'ownPrice' && id !== 'factoryPrice')) return
      const cell = `${event.data.key}|${id}`
      begun.began(cell, saysOf(event.data, id))
      waitedRef.current = typedRef.current.get(cell)
    },
    [begun, leaves],
  )
  // Enter on a price that stayed in the cell: the grid sees no change in it and asks nothing, so it is sent from here.
  const onCellEditingStopped = useCallback(
    (event: { data?: GridRow; column?: { getColId(): string }; event?: Event | null; valueChanged?: boolean }) => {
      leaves.closed()
      const id = event.column?.getColId()
      if (!event.data || (id !== 'ownPrice' && id !== 'factoryPrice') || event.valueChanged) return
      const cell = `${event.data.key}|${id}`
      const text = (event.event as KeyboardEvent | null | undefined)?.key === 'Enter' ? waitedRef.current : undefined
      if (text !== undefined) void commit(event.data, id, text)
      else begun.closed(cell)
    },
    [begun, commit, leaves],
  )
  const onCellEditRequest = useCallback(
    (event: { data?: GridRow; column?: { getColId(): string }; newValue?: unknown }) => {
      const id = event.column?.getColId()
      if (!event.data || (id !== 'ownPrice' && id !== 'factoryPrice')) return
      void commit(event.data, id, event.newValue === null || event.newValue === undefined ? '' : String(event.newValue))
    },
    [commit],
  )
  // Esc in a reopened editor lets the refused text go. owr-s4-f2 (PRODUCTS row 15; P sheet.js:85): Enter on "Where it is" opens its door.
  const onCellKeyDown = useCallback((event: { data?: GridRow; column?: { getColId(): string }; event?: Event | null }) => {
    const key = (event.event as KeyboardEvent | undefined)?.key
    if (key === 'Enter' && event.column?.getColId() === 'where') {
      ;((event.event?.target as HTMLElement | null)?.querySelector<HTMLAnchorElement>('a.fw-prs-door'))?.click()
      return
    }
    if (key !== 'Escape' || !event.data) return
    const id = event.column?.getColId()
    if (id && typedRef.current.delete(`${event.data.key}|${id}`)) redraw(event.data.key, id as PriceColumn)
  }, [redraw])

  // ---- the columns: the strip's bands, the pinned order column, one renderer per data column -----------------------------------------
  const columns = useMemo(() => columnsOf(door), [door])
  const hiddenKey = [...hidden].sort().join(',')
  const columnDefs = useMemo(() => {
    const locked = lockedGroupOf(door)
    // owr-s4-14a (look S4 K10, P1 / P5-a / P8; prototype css/v2.css:437-440): the column heads row reads PLAIN — the raised row, the words
    // in the text colour — under every band (the agreed grid's heads, owr-s4-10 K8); only the strip above it wears the group's tone.
    // owr-s4-20a (look S4 K13 b): plain = NO tone on the heads at all — the DS head itself, `--nds-surface-raised` (#f7f9fb light / #1f2c3d
    // dark) with its 11.5 px / 700 words (v2.css:437 `.sheet thead th{…background:var(--nds-surface-raised)}`), never the slate tint (#f1f5f9).
    // The strip's band: its group's tint and a 2 px line in the group's solid tone under it (prototype css/v2.css:438 `.sheet thead
    // tr.strip th{… background:var(--t-bg); color:var(--t-fg); border-bottom:2px solid var(--t-solid)}`), no edge on its left.
    const bandClass = (group: PriceGroup | 'identity'): string[] => {
      const tone = group === 'identity' ? 'slate' : GROUP_TONE[group]
      return [...groupToneClasses(tone, false), 'fw-prs-band', `fw-prs-band-${tone}`]
    }
    const identity: ColDef<GridRow> = {
      colId: 'identity',
      headerName: t('head.identity'),
      pinned: 'left',
      lockPinned: true,
      width: IDENTITY_WIDTH,
      minWidth: 200,
      editable: false,
      cellRenderer: IdentityCell,
      cellClass: 'fw-prs-cell fw-prs-cell-id',
    }
    const dataColumn = (id: PriceColumn): ColDef<GridRow> => {
      const editableOf = (row: GridRow | undefined): boolean => {
        if (!row || row.kind !== 'C' || !row.line) return false
        if (id === 'ownPrice') return mayTypeOwn(door, row.line)
        if (id === 'factoryPrice') return mayTypeOurs(door, propsRef.current.mayPrice)
        return false
      }
      return {
        colId: id,
        headerName: t(`col.${id}.${door}`),
        width: COLUMN_WIDTH[id],
        minWidth: 64,
        hide: hidden.has(id),
        valueGetter: (params) => {
          const row = params.data
          if (!row || row.kind !== 'C' || !row.line) return ''
          const typed = typedRef.current.get(`${row.key}|${id}`)
          if (typed !== undefined) return typed
          // As it is typed in: with the reader's own mark ("540,5" in Italian), as the page writes the price in this very cell.
          return typedShown(saysOf(row, id), locale)
        },
        editable: (params) => editableOf(params.data),
        cellEditor: 'agTextCellEditor',
        // owr-s4-14a (K10; prototype css/v2.css:444 `.sheet th.num{text-align:right}`): a money head (and Pieces) ends where its numbers end.
        headerClass: NUMBER_COLUMNS.has(id) ? 'nds-ag-head-num' : undefined,
        cellRenderer: ValueCell,
        cellRendererParams: { sheetColumn: id },
        cellClassRules: { 'fw-prs-cell-waits': (params) => !!params.data && typedRef.current.has(`${params.data.key}|${id}`) },
        tooltipValueGetter: (params) => {
          const row = params.data
          if (id === 'ownPrice' && row && row.kind === 'C' && row.line && door === 'portal' && !row.line.own.editable && row.line.own.why) return row.line.own.why
          return undefined
        },
        cellClass: (params) => {
          const classes = ['fw-prs-cell']
          if (NUMBER_COLUMNS.has(id)) classes.push('fw-prs-cell-num')
          if (editableOf(params.data)) classes.push('fw-prs-cell-ed')
          if ((id === 'ownPrice' && door === 'office') || (id === 'factoryPrice' && door === 'portal')) classes.push('fw-prs-cell-lock')
          if (id === 'ownPrice' && door === 'office') classes.push('fw-prs-cell-theirs')
          if (id === 'ownPrice' || id === 'factoryPrice') classes.push('fw-money-input') // N18: its editor's typed price hides with the amounts
          return classes
        },
      }
    }
    const shown = columns.filter((id) => !hidden.has(id))
    const bands: Array<ColGroupDef<GridRow>> = [
      { groupId: 'identity-band', headerName: t(`strip.identity.${door}`), headerClass: bandClass('identity'), children: [identity] },
      ...groupsOf(shown).map(({ group, columns: ids }: { group: PriceGroup; columns: PriceColumn[] }) => ({
        groupId: `${group}:${ids[0]}`,
        headerName: t(`strip.${group}.${door}`),
        headerClass: bandClass(group),
        headerGroupComponent: group === locked ? StripLockHead : undefined,
        children: ids.map(dataColumn),
      })),
    ]
    // N12 (the Owner 2026-12-17: "the buttons are cropped … pinned to the right, with proper width"): the act column is the design system's
    // actionsColumn after the bands — last, pinned right, as wide as its buttons (was a data column of 84 px that cut them). It reads the
    // door's rights and in-place acts when a row draws (the context's change redraws the cells), so they do not rebuild the columns.
    return [...bands, actColumnOf(() => ({ t, door, acts: propsRef.current.acts, hrefOf: propsRef.current.hrefOf, onRowAct: propsRef.current.onRowAct }))]
    // `hiddenKey` stands for `hidden` (a new Set when a box changes).
  }, [columns, door, t, locale, hiddenKey])

  const rowSelection = useMemo(
    () =>
      ({
        mode: 'multiRow',
        checkboxes: (params: { data?: GridRow }) => params.data?.kind === 'P',
        headerCheckbox: false,
        enableClickSelection: false,
        isRowSelectable: (node: IRowNode<GridRow>) => node.data?.kind === 'P',
      }) as const,
    [],
  )
  const selectionColumnDef = useMemo(() => ({ width: gridGeometry.selectColW, maxWidth: gridGeometry.selectColW, resizable: false, headerComponent: LoadedRowsSelectionHeader, headerName: lists('selectAll'), pinned: 'left' as const }), [lists])

  // ---- a row another person changed flashes once (the door names it; reduced motion: no flash, prices-sheet.css) ---------------------
  const flashRef = useRef<ReadonlySet<string>>(new Set())
  useEffect(() => {
    flashRef.current = new Set(props.flashKeys)
    const api = apiRef.current
    if (!api || api.isDestroyed() || props.flashKeys.length === 0) return
    flashRows(api, props.flashKeys)
  }, [props.flashKeys])
  const rowClassRules = useMemo(() => ({ 'fw-prs-flash': (params: { data?: GridRow }) => !!params.data && flashRef.current.has(params.data.key) }), [])
  const getRowClass = useCallback((params: { data?: GridRow }) => (params.data ? `fw-prs-row is-${params.data.kind.toLowerCase()}` : undefined), [])
  const getRowId = useCallback((params: { data: GridRow }) => params.data.key, [])
  const onGridReady = useCallback((event: GridReadyEvent<GridRow>) => {
    apiRef.current = event.api
  }, [])
  const onSelectionChanged = useCallback(() => {
    const api = apiRef.current
    if (api) setSelected(api.getSelectedRows().flatMap((row) => (row.kind === 'P' ? [row.key] : [])))
  }, [])
  const clear = useCallback(() => {
    apiRef.current?.deselectAll()
    setSelected([])
  }, [])

  // ---- bulk, Export, the window ----------------------------------------------------------------------------------------------
  const takeCount = takeableCount(pickedOrders)
  const onTakeMany = () => {
    const act: PricesAct = { kind: 'take', lines: takeableOf(pickedOrders), scope: 'bulk' }
    if (act.lines.length === 0) say(toastOf(act, { ok: true, count: 0 }, door))
    else void run(act)
  }
  const onExport = () => {
    const base = pickedOrders.length > 0 ? pickedOrders : orders
    const head = Object.fromEntries(['order', 'customer', 'subject', 'product', 'material', 'pieces', 'own', 'ownTotal', 'equal', 'factory', 'factoryTotal'].map((key) => [key, t(`csv.${key}.${door}`)]))
    const blob = new Blob([csvOf(base, door, head, t, locale)], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = t('csv.file')
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 0)
  }
  const windowed = useMemo(() => {
    if (!windowKey) return null
    const order = orders.find((entry) => orderKey(entry) === windowKey.order)
    const line = order?.lines.find((entry) => entry.lineId === windowKey.line)
    return order && line ? { order, line } : null
  }, [orders, windowKey])
  // owr-s4-23: the draft the bin asks about, as the read has it now (a DRAFT still; gone from the read: no window)
  const deletingOrder = useMemo(() => (deleting ? (orders.find((entry) => orderKey(entry) === deleting && entry.kind === 'DRAFT') ?? null) : null), [orders, deleting])

  // ---- the parts around the sheet -------------------------------------------------------------------------------------------
  // owr-s4-15a (honest error; look S4 P8 after a 429: every tile 0, empty tabs, no words): the tiles, the tab counts and the totals row
  // come only from a read — with none the page says it reads, or that the read failed (the Banner with Try again), never 0 as if it were
  // the data (model.ts `sheetFaceOf`).
  const face = sheetFaceOf(read !== null, props.loading, props.error !== null)
  const tabCounts = read?.tabs

  const tabRow = tabCounts ? (
    <div className="fw-prs-tabrow">
      <Tabs
        ariaLabel={t('tabs.label')}
        active={tab}
        onChange={(id) => props.onTab(id as PriceTab)}
        tabs={PRICE_TABS.map((id) => {
          const tone = TAB_TONE[id]
          return {
            id,
            label: (
              <span className="fw-prs-tab">
                {t(`tabs.${id}`)}
                <span className={`fw-prs-tabn${tone ? ` ${departmentToneClass(tone)}` : ''}`}>{formatNumber(tabCounts[id], locale)}</span>
              </span>
            ),
          }
        })}
      />
    </div>
  ) : null

  const lineCount = orders.reduce((sum, order) => sum + order.lines.length, 0)
  const keys = useMemo<ListKey[]>(() => PRICE_KEYS.map((entry) => ({ keys: [...entry.keys], does: t(`keys.${entry.id}`) })), [t])
  // owr-s4-10 (P5-a; prototype sheet.js sheetBulk): the selection's acts as ONE band across the card under the toolbar (the toolbar
  // keeps "Find an order…") — "✓✓ n selected", "Take the factory price · n", Export, and "× Clear" at the right end (S2's orders sheet band).
  const bulkBar =
    selected.length > 0 ? (
      <div className="fw-prs-bulk" role="region" aria-label={t('bulk.selected', { count: selected.length })}>
        <GridSelectionActions>
          <span className="fw-prs-selcount">
            <CheckCheck size={16} aria-hidden />
            {t('bulk.selected', { count: selected.length })}
          </span>
          {door === 'portal' && props.mayTake && (
            <Button size="sm" variant="primary" heldReason={busy ? t('busy') : takeCount === 0 ? t('toast.takeNone') : null} onClick={onTakeMany}>
              <Check size={14} aria-hidden />
              <SelectionLabel>{takeCount > 0 ? t('bulk.takeCount', { count: takeCount }) : t('bulk.take')}</SelectionLabel>
            </Button>
          )}
          <Button size="sm" onClick={onExport}>
            <Download size={14} aria-hidden />
            <SelectionLabel>{t('toolbar.export')}</SelectionLabel>
          </Button>
          <span className="fw-prs-grow" />
          {/* owr-s4-14a (P5-a): in the design's link blue (prices-sheet.css `.fw-prs-clear`; prototype js/ui.js:197 `btn sm ghost`) */}
          <Button size="sm" variant="quiet" className="fw-prs-clear" onClick={clear}>
            <X size={14} aria-hidden /> {t('bulk.clear')}
          </Button>
        </GridSelectionActions>
      </div>
    ) : null

  // owr-s4-13 (look S4 K5): an empty tab (Not equal 0, Equal 0) shows only the totals row — the sheet ends after it, never a tall blank
  // sheet (prices-sheet.css `.fw-prs-empty`, AG's auto height with no minimum body). A read again with Try again keeps the full sheet for its
  // loading rows (owr-s4-15a: the first read draws no sheet at all — "Reading the prices…", `sheetFaceOf`).
  const emptyTab = rows.length === 0 && !props.loading
  const sheet = (
    <GridSheet
      density="compact"
      gutter={0}
      className={emptyTab ? 'fw-prs-empty' : undefined}
      toolbar={
        <>
          {tabRow}
          {/* owr-s4-15a (look S4 K16, P1 / P8): "13 orders" bold, then "· 18 piece lines" muted (prototype js/sheet.js:163 `<span class="b">…
              </span><span class="muted">· …</span>`) — the DS count's own bold (`.nds-toolbar .cnt b`: the text colour, 700; the rest muted). */}
          <GridToolbar
            count={
              <>
                <b>{t('toolbar.orders', { count: orders.length })}</b> · {t('toolbar.lines', { count: lineCount })}
              </>
            }
            right={
              <>
                {reader ? null : <SaveWords save={save} t={t} />}
                {/* owr-s4-10 (P1): the design's two toolbar buttons are words only */}
                <Button size="sm" onClick={() => setCustomising(true)}>
                  {t('toolbar.customise')}
                </Button>
                <Button size="sm" heldReason={orders.length === 0 ? t('toolbar.nothing') : null} onClick={onExport}>
                  {t('toolbar.export')}
                </Button>
              </>
            }
          >
            {/* PR-5 E4 (R4 item 4): the DS search slot — its field fills it (the home-made span left the field at its own ~20 letters) */}
            <GridSearchSlot>
              <Input size="sm" leadingIcon={<Search size={14} aria-hidden />} value={props.query} placeholder={t('toolbar.find')} aria-label={t('toolbar.find')} onChange={(event) => props.onQuery(event.target.value)} />
            </GridSearchSlot>
          </GridToolbar>
          {bulkBar}
        </>
      }
      footer={
        <GridFooterStrip>
          <span className="fw-prs-foot">{t('foot.rows', { count: rows.length })}</span>
          <span className={props.offline ? 'fw-prs-live is-offline' : 'fw-prs-live'}>
            <i aria-hidden />
            {props.offline
              ? read?.lastChange
                ? t('foot.offlineAt', { time: formatTime(read.lastChange, { locale }) })
                : t('foot.offline')
              : read?.lastChange
                ? t('foot.liveAt', { time: formatTime(read.lastChange, { locale }) })
                : t('foot.live')}
          </span>
          <GridFooterSpacer />
          <span className="fw-prs-lock">
            <Lock size={12} aria-hidden />
            {t(reader ? 'foot.lock.reads' : `foot.lock.${door}`)}
          </span>
          <ListKeysInfo keys={keys} />
        </GridFooterStrip>
      }
    >
      {/* owr-s4-13 (look S4 K6): the design's sideways-scroll hint (lib/scroll-hint; prototype js/sheet.js:167 `.sheetwrap`, js/app.js:323)
          reads the grid's own viewport — no second scroll box. K4: the design's 40 px row (PRICE_ROW_PX), not the DS media row. */}
      <ScrollHint scroller={SHEET_SCROLLER} className="fw-prs-shint">
        <NexusGrid<GridRow>
          fill={!emptyTab}
          domLayout={emptyTab ? 'autoHeight' : 'normal'}
          rowHeight={PRICE_ROW_PX}
          // owr-s4-20a (look S4 K21): the totals row 44 px, as the design's table foot (prototype css/v2.css:465; model.ts SHEET_TOTALS_PX).
          getRowHeight={priceRowHeightOf}
          // owr-s4-15a (look S4 K13): the heads row 40 px and the strip 30 px, as the design's table (prototype css/v2.css:436, :438).
          headerHeight={SHEET_HEAD_PX}
          groupHeaderHeight={SHEET_STRIP_PX}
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
          reloading={props.reloading && orders.length > 0}
          // P15: with no line the sheet shows its totals row only (no "nothing here" block).
          suppressNoRowsOverlay
          onGridReady={onGridReady}
          onCellEditingStarted={onCellEditingStarted}
          onCellEditingStopped={onCellEditingStopped}
          onCellEditRequest={onCellEditRequest}
          onCellKeyDown={onCellKeyDown}
          onSelectionChanged={onSelectionChanged}
        />
      </ScrollHint>
    </GridSheet>
  )

  return (
    <div className="fw-prs" ref={ref} onInput={leaves.typing}>
      {/* owr-s4-13 (look S4 K3): the design's KPI tiles (lib/kpi-tile; prototype js/sheet.js:233-234) — owr-s4-15a: only from a read */}
      {read && <PriceKpis kpis={read.kpis} door={door} tab={tab} onTab={onKpiTab} t={t} locale={locale} />}
      {props.note}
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
      {face === 'reading' && (
        <p className="fw-prs-loading" role="status">
          <Spinner size={14} />
          {t('page.reading')}
        </p>
      )}
      {face === 'sheet' &&
        (cards ? (
          <div className="fw-prs-phonecard">
            {tabRow}
            <PriceCards orders={orders} door={door} t={t} locale={locale} hrefOf={hrefOf} />
          </div>
        ) : (
          sheet
        ))}
      {windowed && (
        <EqualWindow
          door={door}
          order={windowed.order}
          line={windowed.line}
          t={t}
          locale={locale}
          orderHref={hrefOf(windowed.order)}
          busy={busy}
          onTake={
            door === 'portal' && props.mayTake && windowed.line.own.editable
              ? () => {
                  const act: PricesAct = { kind: 'take', lines: [{ order: windowed.order, line: windowed.line }], scope: 'one' }
                  void run(act).then((answer) => answer.ok && setWindowKey(null))
                }
              : undefined
          }
          onClose={() => setWindowKey(null)}
        />
      )}
      {/* owr-s4-23: the draft's bin asks first (prototype js/app.js:65 `bindraft`); "Delete the draft" → the door's EXISTING delete
          (`onAct` 'deleteDraft'), then the window closes either way and the toast says what happened (app.js:217 binDraft); the door
          reads again, so the row goes and the tabs, the KPIs and the totals follow. A draft that left the read closes it. */}
      {deletingOrder && (
        <DeleteDraftWindow
          door={door}
          order={deletingOrder}
          t={t}
          locale={locale}
          busy={busy}
          onDelete={() => void run({ kind: 'deleteDraft', order: deletingOrder }).then(() => setDeleting(null))}
          onClose={() => setDeleting(null)}
        />
      )}
      {freeing && (
        <FreeWindow
          name={`${freeing.act.line.product} · ${orderNameOf(freeing.act.order, door, t, locale)}`}
          t={t}
          busy={busy}
          onSave={(freeReason) =>
            void run({ ...freeing.act, freeReason }).then((answer) => {
              if (!answer.ok) return
              typedRef.current.delete(freeing.cell)
              setFreeing(null)
            })
          }
          onClose={() => {
            // Not free after all: the cell shows its price again.
            typedRef.current.delete(freeing.cell)
            setFreeing(null)
            apiRef.current?.refreshCells({ force: true, suppressFlash: true })
          }}
        />
      )}
      {customising && <CustomiseWindow door={door} hidden={hidden} t={t} onChange={setColumnShown} onClose={() => setCustomising(false)} />}
    </div>
  )
}

/** The strip's band over the side this person cannot change, with its lock (portal "Factory prices", office "The customer's prices"). */
function StripLockHead({ displayName }: { readonly displayName?: string }) {
  return (
    <span className="fw-prs-strip">
      <Lock size={12} aria-hidden />
      <span>{displayName}</span>
    </span>
  )
}

/** The autosave's words: "✓ Autosave on" · "Saving…" · "Saved" (said to a screen reader too). */
function SaveWords({ save, t }: { save: SaveState; t: (key: string) => string }) {
  return (
    <span className={`fw-prs-save is-${save}`} role="status" aria-live="polite">
      {save === 'saving' ? <Hourglass size={12} aria-hidden /> : <Check size={12} aria-hidden />}
      {t(`toolbar.save.${save}`)}
    </span>
  )
}
