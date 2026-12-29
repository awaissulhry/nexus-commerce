'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { CheckCheck, Lock, MessageSquare, Plus, X } from 'lucide-react'
import { Button, Input, Pill } from '@nexus/ui/primitives'
import { useToast, useNarrow } from '@nexus/ui/components'
import {
  GridCard,
  GridDensityProvider,
  GridFooterSpacer,
  GridFooterStrip,
  GridSelectionActions,
  GridToolbar,
  SelectionLabel,
  gridGeometry,
  groupToneClasses,
  rendererOwnsKeyboard,
  type CellClassParams,
  type ColDef,
  type ColGroupDef,
  type GridApi,
  type GridReadyEvent,
  type IRowNode,
} from '@nexus/ui/grid'
import { LoadedRowsSelectionHeader } from '../../i18n/grid-parts'
import { NexusGrid } from '#table'
import { useCardsUntilTable } from '#table-or-cards'
import { WithMessages } from '../../../record-panels/i18n'
import { ListKeysInfo } from '../../../list-frame/ListKeysInfo'
import type { ListKey } from '../../../list-frame/model'
import { useLocale, useT } from '../../i18n/provider'
import { useRoomWidth } from '../../order-cells/use-room-width'
import { LINES_GRID_NS } from '../../lines-grid/model'
import { unclearIn } from '../../lines-grid/numbers'
import { sameAmount, type Unclear } from '../../prices-sheet/decimal-sum'
import { SHEET_HEAD_PX, SHEET_SCROLLER, SHEET_STRIP_PX } from '../../prices-sheet/model'
import { ScrollHint } from '../../scroll-hint/ScrollHint'
import { inTurns } from '../../typed-cell/model'
import { useUndo } from '../../undo/use-undo'
import {
  AGREED_KEYS,
  AGREED_ROW_PX,
  NO_CHOICE_TOAST,
  NS,
  WIDTHS,
  AGREED_PHONE_PX,
  agreedRowHeightOf,
  askableOf,
  barChipsOf,
  cellKey,
  countsOf,
  gridRowsOf,
  hasRow,
  mayAdd,
  mayAddStep,
  mayTick,
  offersOf,
  percentTyped,
  pickOf,
  priceTyped,
  pricedRefsOf,
  isPhoneRoom,
  productWidthOf,
  stepWidthOf,
  refKey,
  refusalToastOf,
  roomOf,
  stepTyped,
  stepWordsOf,
  tickedRowsOf,
  toastOf,
  wishAsksOf,
  wishTyped,
  type AgreedAct,
  type AgreedAnswer,
  type AgreedDoor,
  type AgreedMay,
  type GridRow,
  type Toast,
} from '../model'
import type { AgreedCell, AgreedRow, AgreedSheet, AgreedStep } from '../schema'
import { AgreedCards } from './AgreedCards'
import type { HalfTyped } from '../../typed-cell/field'
import { AgreedChip, LinesCell, PriceCell, ProductCell, StepHead, StripHead, type AgreedContext, type StepHeadParams } from './AgreedCells'
import '../agreed-grid.css'

/**
 * owr-s4-3 step 3.1 — THE AGREED GRID (design § 5d–5e; prototype sheet.js `priceGrid`, the look of the orders sheet): ONE part for the
 * office (Finance › Agreed prices: one card per customer) and the customer's portal (Orders › Agreed prices: "Your agreed prices"), on the
 * design system's NexusGrid in a GridCard (as tall as its rows; the page scrolls). A card: the top bar (the customer, the year, the
 * chips, "Yes to all n new prices", "Quantity step"), the bulk bar on a tick, the strip (Product · Price for one piece — by the quantity
 * in one order · Orders), the heads (one per quantity step), one row per product in a material, the last row (two pickers + "Add this
 * product" / "Ask the factory for a price"), the foot (counts, the lock sentence, ONE ⓘ). The part has no fetch and knows no route: it
 * checks what was typed, asks its door for each act (`onAct`) and says the answer in a toast, word for word from the design.
 */
export interface AgreedGridProps {
  readonly door: AgreedDoor
  readonly sheet: AgreedSheet
  readonly may: AgreedMay
  /** A re-read of the sheet on screen (a live change): the rows stay under the grid's veil. */
  readonly reloading?: boolean
  /** Runs one act through the door's route; the door puts the answered sheet on screen and answers how it went. */
  readonly onAct: (act: AgreedAct) => Promise<AgreedAnswer>
}

/** To the last row's pickers. */
function toAdd(card: HTMLElement | null) {
  const picker = card?.querySelector<HTMLSelectElement>('.fw-agr-add select')
  picker?.scrollIntoView({ block: 'center' })
  picker?.focus()
}

export function AgreedGrid(props: AgreedGridProps) {
  return (
    <WithMessages namespaces={[NS, 'lists', LINES_GRID_NS]}>
      <Grid {...props} />
    </WithMessages>
  )
}

/** owr-s4-13 (look S4 K4): the design's row heights (46 px a product, 50 px the add row; model.ts `agreedRowHeightOf`). */
const ROW_HEIGHT = {
  office: (params: { readonly data: GridRow | undefined }): number => agreedRowHeightOf(params.data),
  portal: (params: { readonly data: GridRow | undefined }): number => agreedRowHeightOf(params.data, 'portal'),
  phone: (params: { readonly data: GridRow | undefined }): number => agreedRowHeightOf(params.data, 'phone'),
}

const DEFAULT_COLUMN: ColDef<GridRow> = {
  sortable: false,
  resizable: true,
  suppressMovable: true,
  filter: false,
  suppressHeaderMenuButton: true,
  suppressHeaderContextMenu: true,
  // A field, a picker or a button in a cell keeps its own keys (Tab leaves the field, so it saves).
  suppressKeyboardEvent: rendererOwnsKeyboard,
  suppressHeaderKeyboardEvent: rendererOwnsKeyboard,
}

function Grid({ door, sheet, may, reloading = false, onAct }: AgreedGridProps) {
  const t = useT(NS)
  const lists = useT('lists')
  const numberWords = useT(LINES_GRID_NS)
  const locale = useLocale()
  const { toast } = useToast()
  const { doneWithUndo } = useUndo()
  const { ref, value: room } = useRoomWidth(roomOf, 0)
  const apiRef = useRef<GridApi<GridRow> | null>(null)
  const sheetRef = useRef(sheet)
  sheetRef.current = sheet
  const onActRef = useRef(onAct)
  onActRef.current = onAct

  const [selected, setSelected] = useState<readonly string[]>([])
  const [asking, setAsking] = useState<string | null>(null)
  const [picked, setPicked] = useState<{ styleId: string | null; materialValueId: string | null }>({ styleId: null, materialValueId: null })
  const [busy, setBusy] = useState<ReadonlySet<string>>(() => new Set())
  const [pct, setPct] = useState('')

  const say = useCallback((words: Toast) => toast(t(words.key, words.params), words.tone), [t, toast])
  /** A number that can be read two ways ("1.200"): what to write. */
  const sayUnclear = useCallback((typed: Unclear, whole = false) => toast(unclearIn(numberWords, typed, locale, whole), 'warning'), [locale, numberWords, toast])
  const mark = useCallback((key: string, on: boolean) => {
    setBusy((current) => {
      const next = new Set(current)
      if (on) next.add(key)
      else next.delete(key)
      return next
    })
  }, [])

  /** The Undo on the page, by the cell it is of: a newer act on that cell ends it (it could only say no). */
  const bar = useRef<{ readonly key: string; readonly end: () => void } | null>(null)
  /** One act through the door: the toast of its answer; true when it was done. */
  const run = useCallback(
    async (act: AgreedAct, busyKey: string): Promise<boolean> => {
      mark(busyKey, true)
      let answer: AgreedAnswer
      try {
        answer = await onActRef.current(act)
      } catch {
        answer = { ok: false, why: 'failed' }
      } finally {
        mark(busyKey, false)
      }
      if (answer.ok && answer.said) return true
      const words = toastOf(act, answer, door)
      const back = answer.ok ? (answer.back ?? null) : null
      if (answer.ok && bar.current?.key === busyKey) bar.current.end()
      if (back === null) say(words)
      else {
        const { end } = doneWithUndo({
          message: t(words.key, words.params),
          undo: async () => {
            const undone = await onActRef.current(back)
            if (undone.ok) return 'undone'
            if (undone.why === 'offline') return 'lost'
            say(refusalToastOf(undone.why, door))
            return 'said'
          },
        })
        bar.current = { key: busyKey, end }
      }
      return answer.ok
    },
    [door, doneWithUndo, mark, say, t],
  )

  // A ticked row that left the sheet leaves the selection too; an ask on a cell that is gone closes.
  useEffect(() => {
    const keys = new Set(sheet.rows.map((row) => refKey(row)))
    setSelected((current) => (current.every((key) => keys.has(key)) ? current : current.filter((key) => keys.has(key))))
    setAsking((current) => (current !== null && !keys.has(current.slice(0, current.indexOf('|'))) ? null : current))
  }, [sheet.rows])

  // owr-s4-14a (K9; prototype js/sheet.js:260): the first product + material not on the card yet stands picked from the start.
  const pick = useMemo(() => pickOf(sheet.choices, picked, sheet.rows), [sheet.choices, sheet.rows, picked])

  // ---- the cells' handlers (stable: they read the sheet through its ref) ---------------------------------------------------------
  /** The saves of one cell go one after the other; `unsure`: its last one was not taken, or nobody knows. */
  const [turns] = useState(inTurns)
  const unsure = useRef(new Set<string>())
  const onPrice = useCallback(
    async (row: AgreedRow, cell: AgreedCell, text: string): Promise<boolean> => {
      const typed = priceTyped(text)
      if (typed.kind === 'unclear') {
        sayUnclear(typed)
        return false
      }
      if (typed.kind === 'bad') {
        say(refusalToastOf('price', door))
        return false
      }
      // owr-s4-2's final Shape: a stored price is never emptied ("A price stays once it is typed: type another price instead.").
      if (typed.kind === 'empty' && cell.priceId !== null) {
        say(refusalToastOf('priceStays', door))
        return false
      }
      const price = typed.kind === 'empty' ? null : typed.value
      const key = cellKey(row, cell.stepId)
      return turns(key, async (waited) => {
        // The sheet still says this price, but another one went before it, or may have arrived without its answer: back to this one is meant.
        if (sameAmount(price, cell.price) && !waited && !unsure.current.has(key)) return true
        const went = await run({ kind: 'price', ref: { styleId: row.styleId, materialValueId: row.materialValueId }, stepId: cell.stepId, price, version: cell.version }, key)
        if (went) unsure.current.delete(key)
        else unsure.current.add(key)
        return went
      })
    },
    [door, run, say, sayUnclear, turns],
  )
  const onAccept = useCallback(
    (row: AgreedRow, cell: AgreedCell) => {
      if (!cell.ask || cell.ask.wish === null) return
      void run({ kind: 'accept', askIds: [cell.ask.id], bulk: false }, cellKey(row, cell.stepId))
    },
    [run],
  )
  const onTakeBack = useCallback(
    (row: AgreedRow, cell: AgreedCell) => void run({ kind: 'takeBack', ref: { styleId: row.styleId, materialValueId: row.materialValueId }, stepId: cell.stepId, version: cell.version ?? 0 }, cellKey(row, cell.stepId)),
    [run],
  )
  const onYes = useCallback(
    (row: AgreedRow, cell: AgreedCell) => {
      const act: AgreedAct = { kind: 'yes', cells: cell.state === 'OFFER' ? [{ ref: { styleId: row.styleId, materialValueId: row.materialValueId }, stepId: cell.stepId, version: cell.version ?? 0 }] : [], scope: 'one' }
      if (act.cells.length === 0) say(toastOf(act, { ok: true, count: 0 }, door))
      else void run(act, cellKey(row, cell.stepId))
    },
    [door, run, say],
  )
  const onAskSend = useCallback(
    async (row: AgreedRow, cell: AgreedCell, text: string): Promise<boolean> => {
      const typed = wishTyped(text)
      if (typed.kind === 'unclear') {
        sayUnclear(typed)
        return false
      }
      if (typed.kind === 'bad') {
        say(refusalToastOf('wish', door))
        return false
      }
      const ok = await run({ kind: 'ask', cells: [{ ref: { styleId: row.styleId, materialValueId: row.materialValueId }, stepId: cell.stepId }], wish: typed.kind === 'empty' ? null : typed.value, bulk: false }, cellKey(row, cell.stepId))
      if (ok) setAsking(null)
      return ok
    },
    [door, run, say, sayUnclear],
  )
  const onAskBack = useCallback((row: AgreedRow, cell: AgreedCell) => void (cell.ask && run({ kind: 'askBack', askIds: [cell.ask.id] }, cellKey(row, cell.stepId))), [run])
  const onPick = useCallback((styleId: string, materialValueId: string | null) => setPicked({ styleId, materialValueId }), [])
  const pickRef = useRef(pick)
  pickRef.current = pick
  const onAdd = useCallback(() => {
    const ref = pickRef.current
    // owr-s4-14a (K9): the button is never faded — with no product to pick at all it says so.
    if (!ref) return say(NO_CHOICE_TOAST)
    const act: AgreedAct = { kind: 'rowAdd', ref }
    if (hasRow(sheetRef.current, ref)) say(refusalToastOf('duplicate', door))
    // Added: the pickers move on to the next product not on the card.
    else void run(act, 'add').then((ok) => ok && setPicked({ styleId: null, materialValueId: null }))
  }, [door, run, say])
  const onStepUpTo = useCallback(
    async (step: AgreedStep, index: number, text: string): Promise<boolean> => {
      const typed = stepTyped(text, sheetRef.current.steps, index)
      if (typed.kind === 'unclear') {
        sayUnclear(typed, true)
        return false
      }
      if (typed.kind === 'bad') {
        say(refusalToastOf('step', door))
        return false
      }
      if (typed.kind === 'same') return true
      return run({ kind: 'stepUpTo', stepId: step.id, upTo: typed.upTo, version: step.version }, `step:${step.id}`)
    },
    [door, run, say, sayUnclear],
  )
  const onStepOut = useCallback((step: AgreedStep) => void run({ kind: 'stepOut', stepId: step.id, version: step.version }, `step:${step.id}`), [run])
  const onStepAdd = useCallback(() => void run({ kind: 'stepAdd' }, 'step:new'), [run])

  const typed = useRef(new Map<string, HalfTyped>())
  const context = useMemo<AgreedContext>(
    () => ({ typed: typed.current, door, may, sheet, t, locale, asking, pick, busy, onPrice, onAccept, onTakeBack, onYes, onAskOpen: setAsking, onAskBack, onAskSend, onPick, onAdd }),
    [door, may, sheet, t, locale, asking, pick, busy, onPrice, onAccept, onTakeBack, onYes, onAskBack, onAskSend, onPick, onAdd],
  )
  // The cells read the context again when it changes (AG re-reads it only when told).
  useEffect(() => {
    const api = apiRef.current
    if (!api || api.isDestroyed()) return
    api.setGridOption('context', context)
    api.refreshCells({ force: true, suppressFlash: true })
  }, [context])

  // ---- the columns: the strip's three bands, the pinned product, one column per quantity step, "Lines that use it" ------------------
  const rows = useMemo(() => gridRowsOf(sheet, mayAdd(door, may)), [sheet, door, may])
  const steps = sheet.steps
  const stepBusy = useMemo(() => new Set([...busy].filter((key) => key.startsWith('step:'))), [busy])
  const stepBusyKey = [...stepBusy].join(',')
  const columnDefs = useMemo(() => {
    // owr-s4-10 (K8, A1 / A8): only the strip's band is violet; the step heads under it read plain, as the product's and the orders'
    // heads (the design's white heads row: "1 – [50] pieces ×" in black words). owr-s4-20a (look S4 K13 b): the heads row wears NO tone
    // at all — the DS head itself, `--nds-surface-raised` (#f7f9fb light / #1f2c3d dark) with the 11.5 px / 700 words, as the design's
    // (prototype css/v2.css:437 `.sheet thead th{font-size:11.5px;font-weight:700;background:var(--nds-surface-raised)}`) — never the
    // slate strip's tint (#f1f5f9); only the strip's bands are tinted (bandClass, below).
    // owr-gh-s2-s4v-planning (visual review V03-P05 / V13-P11): the product column follows the grid's room (model.ts productWidthOf: 230,
    // up to 300 at 1440) — a fixed column, so NexusGrid hands its `width` to AG on every change (a pinned column never flexes)
    const productWidth = productWidthOf(room, steps.length, door)
    const stepWidth = stepWidthOf(room, door)
    const product: ColDef<GridRow> = {
      colId: 'product',
      headerName: t('head.product'),
      pinned: 'left',
      lockPinned: true,
      resizable: false,
      width: productWidth,
      minWidth: productWidth,
      cellRenderer: ProductCell,
      cellClass: 'fw-agr-cell fw-agr-cell-id',
      headerClass: 'fw-agr-head-id',
    }
    const stepColumns = steps.map((step, index): ColDef<GridRow> => {
      const words = stepWordsOf(step)
      const params: Omit<StepHeadParams, 'displayName'> = { step, index, steps, rows: sheet.rows, door, mayPrice: may.price, t, busy: stepBusy.has(`step:${step.id}`), typed: typed.current, onUpTo: onStepUpTo, onOut: onStepOut }
      return {
        colId: `step:${step.id}`,
        headerName: t('head.pieces', { step: t(words.key, words.params) }),
        headerComponent: StepHead,
        headerComponentParams: params,
        flex: 1, // the steps share the card's width: no empty band on the right at 1440 / 1920
        minWidth: stepWidth,
        cellRenderer: PriceCell,
        cellRendererParams: { stepId: step.id, first: index === 0 },
        colSpan: index === 0 ? (cell: { data?: GridRow }) => (cell.data?.kind === 'N' ? steps.length : 1) : undefined,
        cellClass: (cell: CellClassParams<GridRow>) => {
          const classes = ['fw-agr-cell', 'fw-agr-cell-price']
          const found = cell.data?.row?.cells.find((entry) => entry.stepId === step.id)
          if (found?.ask) classes.push('fw-agr-cell-asked')
          else if (found && countsOf(found)) classes.push('fw-agr-cell-waits')
          return classes
        },
      }
    })
    const lines: ColDef<GridRow> = {
      colId: 'lines',
      headerName: t('head.lines'),
      width: WIDTHS.lines,
      minWidth: WIDTHS.lines,
      cellRenderer: LinesCell,
      cellClass: 'fw-agr-cell fw-agr-cell-num',
      headerClass: 'fw-agr-head-num',
    }
    // owr-s4-15a (look S4 K13, A1 / A8 / A14): each band its tint with a 2 px line in its SOLID tone under it — slate under Product and
    // Orders, violet under the price band (prototype css/v2.css:438 `.sheet thead tr.strip th{…border-bottom:2px solid var(--t-solid)}`,
    // js/sheet.js:256 `t-slate` · `t-violet` · `t-slate`) — and no 2 px edge of its own: a band's edge is the 1 px line every head and cell
    // draws (agreed-grid.css), as the Prices sheet's strip (K10).
    const bandClass = (tone: 'slate' | 'violet'): string[] => [...groupToneClasses(tone, false), 'fw-agr-stripband', `fw-agr-stripband-${tone}`]
    const bands: Array<ColGroupDef<GridRow>> = [
      { groupId: 'product-band', headerName: t('strip.product'), headerClass: bandClass('slate'), children: [product] },
      { groupId: 'steps-band', headerName: t('strip.steps'), headerClass: bandClass('violet'), headerGroupComponent: StripHead, headerGroupComponentParams: { lock: door === 'portal' }, children: stepColumns },
      { groupId: 'orders-band', headerName: t('strip.orders'), headerClass: bandClass('slate'), children: [lines] },
    ]
    return bands
    // `stepBusyKey` stands for `stepBusy` (a new Set on every render): the heads are drawn again only when a step's wait changes.
  }, [steps, sheet.rows, door, may.price, t, room, stepBusyKey, onStepUpTo, onStepOut]) // gh-s4 (AP-4): a price typed or an ask hides its step's ×

  // ---- the ticks --------------------------------------------------------------------------------------------------------------
  const ticks = mayTick(door, may)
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
  const getRowId = useCallback((params: { data: GridRow }) => params.data.key, [])
  const getRowClass = useCallback((params: { data?: GridRow }) => (params.data?.kind === 'N' ? 'fw-agr-row is-add' : 'fw-agr-row'), [])

  // ---- the bulk acts over the ticked rows -------------------------------------------------------------------------------------
  const ticked = () => tickedRowsOf(sheetRef.current, selected)
  const onPercent = () => {
    const typed = percentTyped(pct)
    if (typed.kind === 'bad') return say(refusalToastOf('percent', door))
    if (typed.kind === 'low') return say(refusalToastOf('percentRange', door))
    const refs = pricedRefsOf(ticked())
    const act: AgreedAct = { kind: 'percent', refs, pct: typed.pct }
    if (refs.length === 0) return say(toastOf(act, { ok: true, count: 0 }, door))
    void run(act, 'bulk').then((ok) => ok && setPct(''))
  }
  const onBulkAccept = () => {
    const act: AgreedAct = { kind: 'accept', askIds: wishAsksOf(ticked()), bulk: true }
    if (act.askIds.length === 0) say(toastOf(act, { ok: true, count: 0 }, door))
    else void run(act, 'bulk')
  }
  const onBulkYes = () => {
    const act: AgreedAct = { kind: 'yes', cells: offersOf(ticked()), scope: 'ticked' }
    if (act.cells.length === 0) say(toastOf(act, { ok: true, count: 0 }, door))
    else void run(act, 'bulk')
  }
  const onBulkAsk = () => {
    const act: AgreedAct = { kind: 'ask', cells: askableOf(ticked()), wish: null, bulk: true }
    if (act.cells.length === 0) say(toastOf(act, { ok: true, count: 0 }, door))
    else void run(act, 'bulk')
  }
  const onYesAll = () => {
    const act: AgreedAct = { kind: 'yes', cells: offersOf(sheetRef.current.rows), scope: 'all' }
    if (act.cells.length === 0) say(toastOf(act, { ok: true, count: 0 }, door))
    else void run(act, 'yesAll')
  }

  const held = busy.has('bulk') ? t('busy') : null
  const bulkBar =
    ticks && selected.length > 0 ? (
      <GridToolbar wrap count={<span className="fw-agr-selcount">{t('bulk.selected', { count: selected.length })}</span>}>
        <GridSelectionActions>
          {door === 'office' ? (
            <>
              <span className="fw-agr-pct">
                <Input
                  size="xs"
                  className="fw-agr-num"
                  fieldClassName="fw-agr-pctfield"
                  value={pct}
                  placeholder="+5"
                  inputMode="decimal"
                  aria-label={t('bulk.pctLabel')}
                  onChange={(event) => setPct(event.target.value)}
                  onKeyDown={(event) => {
                    // Enter in the percent field = its button (design round 36, QA W2-10).
                    if (event.key === 'Enter') {
                      event.preventDefault()
                      onPercent()
                    }
                  }}
                />
                <span className="fw-agr-strong">%</span>
              </span>
              <Button size="sm" variant="primary" heldReason={held} onClick={onPercent}>
                <CheckCheck size={14} aria-hidden />
                <SelectionLabel>{t('bulk.percent')}</SelectionLabel>
              </Button>
              <Button size="sm" heldReason={held} onClick={onBulkAccept}>
                <CheckCheck size={14} aria-hidden />
                <SelectionLabel>{t('bulk.accept')}</SelectionLabel>
              </Button>
            </>
          ) : (
            <>
              {may.yes && (
                <Button size="sm" variant="primary" heldReason={held} onClick={onBulkYes}>
                  <CheckCheck size={14} aria-hidden />
                  <SelectionLabel>{t('bulk.yes')}</SelectionLabel>
                </Button>
              )}
              {may.ask && (
                <Button size="sm" heldReason={held} onClick={onBulkAsk}>
                  <MessageSquare size={14} aria-hidden />
                  <SelectionLabel>{t('bulk.ask')}</SelectionLabel>
                </Button>
              )}
            </>
          )}
          <Button size="sm" variant="ghost" onClick={clear}>
            <X size={14} aria-hidden />
            {t('bulk.clear')}
          </Button>
        </GridSelectionActions>
      </GridToolbar>
    ) : null

  // ---- the card's top bar: whose prices, the year, the chips; "Yes to all n new prices"; "Quantity step" -------------------------
  const readOnly = door === 'portal' && !may.yes && !may.ask
  const chips = barChipsOf(sheet.counts, door, readOnly)
  const topBar = (
    <GridToolbar
      wrap
      count={
        door === 'office' ? (
          <span className="fw-agr-who">
            <span className="fw-agr-cav" aria-hidden>
              {sheet.party.name.trim().charAt(0).toLocaleUpperCase()}
            </span>
            <span className="fw-agr-strong">{sheet.party.name}</span>
          </span>
        ) : (
          <span className="fw-agr-strong">{t('bar.yours')}</span>
        )
      }
      right={
        <span className="fw-agr-baracts">
          {door === 'portal' && may.yes && sheet.counts.offers > 0 && (
            <Button size="sm" variant="primary" heldReason={busy.has('yesAll') ? t('busy') : null} onClick={onYesAll}>
              <CheckCheck size={14} aria-hidden />
              {t('bar.yesAll', { count: sheet.counts.offers })}
            </Button>
          )}
          {door === 'office' && mayAdd(door, may) && (
            // The last row holds the two pickers: this opens them, however long the list is.
            <Button size="sm" onClick={() => toAdd(ref.current)}>
              <Plus size={14} aria-hidden />
              {t('bar.add')}
            </Button>
          )}
          {mayAddStep(door, may) && (
            <Button size="sm" heldReason={busy.has('step:new') ? t('busy') : null} onClick={onStepAdd}>
              <Plus size={14} aria-hidden />
              {t('bar.step')}
            </Button>
          )}
        </span>
      }
    >
      <span className="fw-agr-chips">
        <Pill tone="neutral">{sheet.year}</Pill>
        {chips.map((chip) => (
          <AgreedChip key={chip.id} chip={chip} t={t} locale={locale} />
        ))}
      </span>
    </GridToolbar>
  )

  // The customer's phone: a card for each product, never a table to push sideways.
  const narrow = useNarrow()
  const cards = useCardsUntilTable(door === 'portal' && narrow)
  const phone = isPhoneRoom(room, door)
  // The grid asks the height of a row once. When the form changes (the room is measured, a phone is turned) it is asked again; it stays the same table, with its ticks and
  // a price that is half typed.
  const form = useRef<keyof typeof ROW_HEIGHT>(door)
  form.current = phone ? 'phone' : door
  const rowHeight = useCallback((params: { readonly data: GridRow | undefined }): number => ROW_HEIGHT[form.current](params), [])
  useEffect(() => {
    const api = apiRef.current
    if (api && !api.isDestroyed()) api.resetRowHeights()
  }, [phone])
  const keys = useMemo<ListKey[]>(() => AGREED_KEYS.map((entry) => ({ keys: [...entry.keys], does: t(entry.id === 'enter' ? `keys.enter.${door}` : `keys.${entry.id}`) })), [t, door])

  return (
    <div className={phone ? 'fw-agr is-phone' : 'fw-agr'} ref={ref}>
      <GridDensityProvider value="compact">
        <GridCard
          className="fw-agr-card"
          toolbar={
            <>
              {topBar}
              {bulkBar}
            </>
          }
          footer={
            <GridFooterStrip>
              <span className="fw-agr-foot">
                {t('foot.products', { count: sheet.rows.length })} · {t('foot.steps', { count: steps.length })}
              </span>
              <GridFooterSpacer />
              <span className="fw-agr-lock">
                <Lock size={12} aria-hidden />
                {t(readOnly ? 'foot.lock.reads' : `foot.lock.${door}`)}
              </span>
              {cards ? null : <ListKeysInfo keys={keys} />}
            </GridFooterStrip>
          }
        >
          {/* owr-s4-13 (look S4 K6): the design's sideways-scroll hint (lib/scroll-hint; prototype js/sheet.js:256 `.sheetwrap`, js/app.js:323)
              reads the grid's own viewport — no second scroll box. K4: the design's row heights, not the DS media row. */}
          {cards ? (
            <AgreedCards ctx={context} adds={mayAdd(door, may)} />
          ) : (
            <ScrollHint scroller={SHEET_SCROLLER}>
              <NexusGrid<GridRow>
                domLayout="autoHeight"
                rowHeight={AGREED_ROW_PX}
                getRowHeight={rowHeight}
                // owr-s4-15a (look S4 K13): the heads row 40 px, the strip 30 px — the design's table (prototype css/v2.css:436, :438).
                headerHeight={phone ? AGREED_PHONE_PX.head : SHEET_HEAD_PX}
                groupHeaderHeight={SHEET_STRIP_PX}
                rowData={rows}
                columnDefs={columnDefs}
                defaultColDef={DEFAULT_COLUMN}
                getRowId={getRowId}
                getRowClass={getRowClass}
                rowSelection={ticks ? rowSelection : undefined}
                selectionColumnDef={selectionColumnDef}
                context={context}
                emptyCells="blank"
                reloading={reloading}
                onGridReady={onGridReady}
                onSelectionChanged={onSelectionChanged}
              />
            </ScrollHint>
          )}
        </GridCard>
      </GridDensityProvider>
    </div>
  )
}
