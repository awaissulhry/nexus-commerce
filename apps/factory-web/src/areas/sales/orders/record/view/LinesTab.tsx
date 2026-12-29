'use client'

import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement, type ReactNode } from 'react'
import { Check, Lock } from 'lucide-react'
import { Banner, Menu } from '@nexus/ui/components'
import { Button, Tag } from '@nexus/ui/primitives'
import { FILES_CELL_NS } from '../../../../../lib/files-cell/model'
import { FilesWindow } from '../../../../../lib/files-cell/view/FilesWindow'
import { formatDate } from '../../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import { layoutOfDraft, inputOfWrite, type RowInputContext } from '../../../../../lib/lines-grid/draft/model'
import { NotSavedWindow } from '../../../../../lib/lines-grid/draft/NotSavedWindow'
import { useSettledLines } from '../../../../../lib/lines-grid/draft/use-settled-lines'
import type { GridLayout } from '../../../../../lib/lines-grid/labels'
import { LINES_GRID_NS, newRowKey, type CellInput, type CellMark, type GridRow, type GridRowActions, type KeepPrice, type RowResult, type RowWrite } from '../../../../../lib/lines-grid/model'
import { reviewRowsOf } from '../../../../../lib/lines-grid/order/asks'
import { copiedCellsOf, typedWordsOf } from '../../../../../lib/lines-grid/order/cells'
import { isOrderLine, orderCountsOf, orderGridLinesOf, type OutLine } from '../../../../../lib/lines-grid/order/model'
import { OrderLinesGrid } from '../../../../../lib/lines-grid/order/OrderLinesGrid'
import { askCellFilesOf, askInOf, knownOf, typedDescriptionOf } from '../../../../../lib/lines-grid/order/schema'
import { isNewKey, isTypedOut, type TypedLine } from '../../../../../lib/lines-grid/order/typed'
import { useTypedLines } from '../../../../../lib/lines-grid/order/use-typed-lines'
import { paidWithVat } from '../../../../../lib/lines-grid/vat-on-top'
import { gridMoney, priceCheckCounts } from '../../../../../lib/lines-grid/prices'
import { ChangesBar } from '../../../../../lib/lines-grid/view/ChangesBar'
import type { LinesGridDoor } from '../../../../../lib/lines-grid/view/LinesGrid'
import { customerNameOf } from '../../../../../lib/order-cells/customer-name'
import { ownColumnsOfRecord } from '../../../../../lib/order-lines/model'
import type { OwnValue } from '../../../../../lib/order-lines/schema'
import { WithMessages } from '../../../../../record-panels/i18n'
import { useRecordFrame } from '../../../../_shared/record-frame/RecordFrame'
import type { Order, OrderLine } from '../../api'
import { amendHeld, cellFloorsOf, reopenHeld } from '../../daily-model'
import { NAMESPACE as DEPTH } from '../../depth/model'
import { keepTargetOf } from '../../keep-agreed'
import { dayInstant, isFinal, isShippedInFull, type Phrase } from '../../model'
import { ConfirmNewLinesWindow } from '../confirm-new-lines'
import { useFlowWords } from '../flow-words'
import { MAKE_STATUSES } from '../line-moves'
import { autoReasonOf, goodsLines } from '../lines-draft'
import { NO_LINES_READS } from '../lines-tab-model'
import { ownDayOf } from '../promise-days'
import { cellFactsOf, checksOf, closesShort, coloursOf, heldOfOffice, isLineText, leatherOfNew, LINE_TEXTS, keptPricesOf, lineOf, missingOfNew, moneyNowOf, officeLinesIn, officePricesOf, officeRefusalOf, officeSameOf, piecesNowOf, priceSourceOf, sayOf, sizesOfStyle, stylesWithColours, takeOutWayOf, toMakeOf, typedOn } from '../lines/office-model'
import { priceCheckOf } from '../money/price'
import { readOf } from '../overview/model'
import type { OrderRecordActions, OrderRecordModel } from '../record-model'
import { ownColumnsWritable } from '../use-own-columns'
import { useLineMenu } from './LineMenu'
import { LinesFoot } from './lines/LinesLook'
import { ChargesBlock, DesignTotals } from './lines/LinesMoney'
import { LinesNotices } from './lines/LinesNotices'
import { NotesWindow } from './lines/NotesWindow'
import { ReviewSave, type ReviewLine } from './lines/ReviewSave'
import { sized } from '../../../../../lib/size'
import './lines/lines.css'

/**
 * Session 2 PR 4 (O1, O2, O5, D5, D6; design 4) — the Lines tab of a confirmed order, on THE grid: the order's lines with their state, what the
 * customer asks in its cell, the new lines it asked for as amber rows with Confirm…, and what is typed here, blue, until "Review and save…".
 * Factory price beside the customer's own, with Same?; with one tick a typed price is kept as the agreed one. Who sees no prices has no price
 * column and no word of one; who may not change the lines reads the same table. Fetches nothing: the containers (record/lines) hand it all.
 */
export function LinesTab(props: { readonly order: Order; readonly model: OrderRecordModel; readonly actions?: OrderRecordActions }): ReactElement {
  return (
    <WithMessages namespaces={[LINES_GRID_NS, FILES_CELL_NS]}>
      <Lines {...props} />
    </WithMessages>
  )
}

const NOT_TYPED = () => undefined

function Lines({ order, model, actions }: { readonly order: Order; readonly model: OrderRecordModel; readonly actions?: OrderRecordActions }): ReactElement {
  const g = useT(LINES_GRID_NS)
  const t = useT('orders')
  const d = useT(DEPTH)
  const f = useFlowWords()
  const locale = useLocale()
  const tab = model.linesTab ?? null
  // A line's picture opens in the page's ONE viewer, as its files do.
  const openFiles = useRecordFrame()?.openFiles
  const acts = actions?.linesTab
  const { can } = model
  const reads = tab?.reads ?? NO_LINES_READS
  const now = useRef({ order, tab, acts, actions, model })
  now.current = { order, tab, acts, actions, model }
  const customer = order.party ? customerNameOf(order.party) : null
  const say = (phrase: Phrase) => t(phrase.key, phrase.params?.date ? { ...phrase.params, date: formatDate(dayInstant(String(phrase.params.date)), { locale }) } : phrase.params)

  // ---- who may do what ----------------------------------------------------------------------------------------------------------------
  const gone = isShippedInFull(order) || isFinal(order)
  const changeHeld = amendHeld(order, can)
  const busy = model.busy || tab?.saving === true
  const busyWords = busy ? t('held.busy') : null
  const ownWrites = ownColumnsWritable(order, can) && !!acts?.onOwnValue
  const writes = can.manage && changeHeld === null && tab !== null
  const floors = useMemo(() => cellFloorsOf(readOf(model.production)?.lines ?? []), [model.production])
  const freeze = model.depth?.freeze?.value ?? null

  // ---- the rows -------------------------------------------------------------------------------------------------------------------------
  const known = useMemo(() => knownOf(reads.products), [reads.products])
  // FR-7 (R2 #21): the grid's product list with each product's colours once the container read them (a product picked in a new row).
  const styles = useMemo(() => stylesWithColours(reads.products, tab?.styles ?? {}), [reads.products, tab?.styles])
  const read = useMemo(() => orderGridLinesOf({ lines: officeLinesIn(order, known), asks: (reads.asks?.asks ?? []).map((ask) => askInOf(ask, ask.style ? known(ask.style.id) : null)) }), [order, reads.asks, known])
  const same = useMemo(() => officeSameOf(order), [order])
  const lines = useTypedLines({
    typed: tab?.typed ?? [],
    setTyped: acts?.setTyped ?? NOT_TYPED,
    rows: read.rows,
    state: 'NOT_SAVED',
    same,
    locale,
    words: g,
    faceOf: useCallback(
      (styleId: string) => {
        const style = reads.products.find((entry) => entry.id === styleId)
        const face = known(styleId)
        return style && face ? { product: { id: style.id, name: style.name.trim() || style.code, code: style.code, own: style.ownLabel }, kind: null, kindName: face.kindName ?? null, picture: face.picture ?? null } : null
      },
      [reads.products, known],
    ),
  })
  const own = useMemo(() => ownColumnsOfRecord(order.ownColumns), [order.ownColumns])
  const materials = useMemo(() => [...new Set(read.rows.flatMap((row) => (row.material ? [row.material] : [])))], [read.rows])
  const context: RowInputContext = { door: 'office', own, materials, otherMaterial: g('draft.otherMaterial') }
  const askOf = (row: TypedLine | null) => (row?.ask ? (reads.asks?.asks.find((ask) => ask.id === row.ask!.id) ?? null) : null)
  // The products of the order's lines: their colours and sizes, as this customer may have them (asked once each by the container).
  const productIds = useMemo(() => [...new Set(goodsLines(order).map((line) => line.styleId))].join(','), [order])
  useEffect(() => {
    if (writes) for (const styleId of productIds.split(',').filter(Boolean)) now.current.acts?.readColours?.(styleId).catch(() => undefined) // the server's preview says what does not go
  }, [writes, productIds])

  // ---- what may be typed where -----------------------------------------------------------------------------------------------------------
  const held = { change: changeHeld ? say(changeHeld) : null, own: ownWrites ? null : say(changeHeld ?? { key: 'held.noManage' }), t: g }
  const heldOf = (row: TypedLine, cell: string): string | null => {
    const sent = cell === 'price:factory' ? (lineOf(order, row)?.progress.shipped ?? 0) : 0
    return heldOfOffice(row, cell, order, held) ?? (sent > 0 ? t('lines.cell.priceShipped', { count: sent }) : null)
  }
  /** A line's two texts as they stand with what is typed. `text:order`: typed words only, never the product's name the order writes itself. */
  const notesOf = (row: TypedLine) => {
    const line = lineOf(order, row)
    return { order: row.typed['text:order'] ? textOf(row, 'text:order') : ((line && typedDescriptionOf(line)) ?? ''), floor: textOf(row, 'text:floor') }
  }
  const cellHintOf = (row: TypedLine, cell: string): string | null => {
    if (cell === 'note') {
      if (!writes) return null
      const notes = notesOf(row)
      // The words the cell shows are not said twice (an older line has the customer's note in its description).
      const shown = row.typed.note ? typedWordsOf(row.typed.note, g) : (row.note ?? '')
      return [notes.floor ? `${t('review.field.note')}: ${notes.floor}` : null, notes.order && notes.order !== shown ? `${t('review.field.description')}: ${notes.order}` : null].filter(Boolean).join(' · ') || null
    }
    if (cell === 'price:factory' && isNewKey(row.id)) return row.typed[cell] ? null : t('lines.row.listPrice')
    if (cell === 'material' && isNewKey(row.id)) return row.product?.id && tab?.leathers[row.product.id] === null ? t('lines.row.leathersUnread') : null
    const unit = cell === 'size' && row.madeToMeasure ? lineOf(order, row) : null
    if (unit) return [unit.baseSize ? t('lines.mtm.unit', { count: unit.quantity, size: unit.baseSize }) : null, unit.rider ? t('lines.rider', { rider: unit.rider.name, garment: unit.rider.garmentType, revision: unit.rider.revision }) : null].filter(Boolean).join(' · ') || null
    const facts = writes ? cellFactsOf(row, cell, { floors, freeze }) : null
    if (!facts) return null
    const lock = facts.lock ? t(facts.lock.state === 'BLOCKED' ? 'lines.cell.lockedForGood' : 'lines.cell.locked', { stage: facts.lock.stage ? d(`stage.${facts.lock.stage}`) : d('stage.none') }) : null
    const cut = facts.shipped > 0 ? t('lines.cell.minShipped', { count: facts.shipped, shipped: facts.shipped }) : facts.cut > 0 ? t('lines.cell.minCut', { count: facts.cut }) : null
    return [cut, lock].filter(Boolean).join(' · ') || null
  }

  const cellSubOf = (row: TypedLine, cell: 'pieces' | 'note'): string | null => {
    if (cell === 'note') return writes && notesOf(row).floor !== '' ? t('lines.notes.alsoFloor') : null
    const toMake = toMakeOf(order, row)
    const line = lineOf(order, row)
    // A line that comes on another day than the order says its day, under its pieces.
    const own = line && !line.takenOut ? ownDayOf(order, line) : null
    return [toMake === null ? null : t('lines.short.toMake', { count: toMake }), own ? t('lines.ownDay', { day: formatDate(dayInstant(own), { locale }) }) : null].filter(Boolean).join(' · ') || null
  }

  // ---- the doors of the grid ---------------------------------------------------------------------------------------------------------------
  const door = useRef<LinesGridDoor | null>(null)
  const settled = useSettledLines()
  const rowsNow = useRef(lines.rows)
  rowsNow.current = lines.rows
  /** Another tab, or a link, asked for a cell: there, once the grid and its rows are here. */
  const toPlace = useCallback(() => {
    const place = now.current.tab?.place
    if (!place || !door.current) return
    now.current.acts?.onPlaced?.()
    if (place.lineId === null) return door.current.goToNew()
    const row = rowsNow.current.find((entry) => entry.lineId === place.lineId)
    if (row) door.current.goTo(row.id, place.cell)
  }, [])
  const placeAt = tab?.place?.at ?? null
  useEffect(() => {
    if (placeAt !== null) toPlace()
  }, [placeAt, toPlace])
  const onDoor = useCallback(
    (next: LinesGridDoor | null) => {
      door.current = next
      settled.onDoor(next)
      if (next) toPlace()
    },
    [settled.onDoor, toPlace], // eslint-disable-line react-hooks/exhaustive-deps
  )
  const tell = (words: string) => door.current?.say(words)
  // `n`: to the first empty row (never while something is typed in, nor under a window).
  useEffect(() => {
    if (!writes) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'n' || event.metaKey || event.ctrlKey || event.altKey || !(event.target instanceof HTMLElement) || event.target.closest('input, textarea, select, [contenteditable="true"], [role="dialog"], [role="grid"]')) return
      event.preventDefault()
      door.current?.goToNew()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [writes])

  // ---- writing: the customer's own columns at once, everything else waits for "Review and save" ---------------------------------------------
  /** The value of an own column as its route takes it, or why it cannot be read. */
  const ownOf = (cell: string, input: CellInput): { readonly value: OwnValue['value'] } | { readonly refused: string } => {
    const made = inputOfWrite({ key: 'own', cells: { [cell]: input } }, null, context)
    return 'refusal' in made ? { refused: g(made.refusal.key, made.refusal.params) } : { value: made.row.ownValues?.[0]?.value ?? null }
  }
  const styleOf = (styleId: string) => tab?.styles[styleId]
  const onWrite = async (batch: readonly RowWrite[]): Promise<RowResult[]> => {
    const refused = new Map<string, RowResult>()
    const later: RowWrite[] = []
    for (const write of batch) {
      const row = lines.rows.find((entry) => entry.id === write.key) ?? null
      const rest: Record<string, CellInput> = {}
      for (const [cell, input] of Object.entries(write.cells)) {
        if (!row?.lineId || !cell.startsWith('own:')) {
          rest[cell] = input
          continue
        }
        const value = ownOf(cell, input)
        const problem = 'refused' in value ? null : ((await now.current.acts?.onOwnValue?.(row.lineId, cell.slice('own:'.length), value.value)) ?? null)
        const words = 'refused' in value ? value.refused : problem ? say(problem) : null
        if (words !== null) refused.set(write.key, { key: write.key, ok: false, cell, words })
      }
      if (Object.keys(rest).length > 0) later.push({ key: write.key, cells: rest })
    }
    const typed = lines.type(later, (cells, row) => officeRefusalOf(cells, row, { order, rows: read.rows, styleOf, floors, context }))
    return batch.map((write) => refused.get(write.key) ?? typed.find((result) => result.key === write.key) ?? { key: write.key, ok: true })
  }
  const discard = () => {
    acts?.onDiscard?.()
    door.current?.forget()
  }

  // ---- money: a person with the price right only ---------------------------------------------------------------------------------------------
  const check = model.priceCheck?.read.state === 'ready' ? model.priceCheck.read.check : null
  const agreedPrice = (price: string) => gridMoney(price, reads.agreed?.currency ?? order.currency, locale)
  const prices = useMemo(() => {
    const of = officePricesOf(order, check?.lines ?? null, { sees: can.price, types: writes })
    if (!of) return null
    return {
      ...of,
      source: (row: TypedLine) => {
        const source = priceSourceOf(lineOf(order, row))
        // A private customer: what they pay for the price as it stands here, typed or read.
        const typed = row.typed['price:factory']
        const paid = paidWithVat(typed === undefined ? (row.lineId ? (of.byLine[row.id] ?? of.byLine[row.lineId])?.factory : null) : typed.kind === 'number' && typed.value !== null ? String(typed.value) : null, typedOn(order).vatOnTop, order.currency, locale)
        return [source ? g(`price.${source}`) : null, paid ? g('price.withVat', { price: paid }) : null].filter((words) => words !== null).join(' · ') || null
      },
      keepOf: (row: TypedLine): KeepPrice | null => {
        const line = lineOf(order, row)
        const at = keepTargetOf(order, line, reads.agreed)
        if (!line || !at || !customer) return null
        const typed = row.typed['price:factory']
        return {
          title: g('keep.title', { n: line.seq }),
          sign: order.currency === 'EUR' ? '€' : order.currency,
          tick: g('keep.tick', { customer }),
          facts: [line.style?.name ?? line.description, line.material?.name, String(at.year), g('keep.from', { count: at.from }), at.price === null ? g('keep.noneToday') : g(at.state === 'OFFER' ? 'keep.offeredToday' : 'keep.agreedToday', { price: agreedPrice(at.price) })].filter(Boolean).join(' · '),
          foot: g('keep.foot', { customer }),
          done: g('keep.done'),
          on: typed?.kind === 'number' && typed.keep === true,
        }
      },
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `agreedPrice` follows reads.agreed, the order and the language
  }, [order, check, can.price, writes, reads.agreed, customer, g, locale])
  const checks = priceCheckCounts(checksOf(lines.rows, prices))
  const accept = check && model.priceCheck ? priceCheckOf({ check, order, can, prefix: model.prefix, canHistory: model.priceCheck.canHistory }).accept : null

  // ---- the new lines the customer asks for: Confirm…, and the change it waits for: Answer… -----------------------------------------------------
  const [confirming, setConfirming] = useState<readonly { readonly id: string }[] | null>(null)
  const waiting = (reads.asks?.asks ?? []).filter((ask) => ask.status === 'ASKED')
  const answers = reads.asks?.mayAnswer === true
  const answerDoor = can.manage ? model.requestDoor?.open : undefined

  // ---- the acts of a row -----------------------------------------------------------------------------------------------------------------------
  const menu = useLineMenu(order, model, actions)
  const [notesFor, setNotesFor] = useState<string | null>(null)
  const takeOutHeld = (row: TypedLine): string | null => {
    if (isNewKey(row.id)) return null
    if (!row.lineId) return row.state === 'REFUSED' ? g('order.refusedStays') : g('order.askStays')
    const way = takeOutWayOf(order, row.lineId, floors, can)
    return way.way === 'held' ? say(way.why) : busyWords
  }
  const takeOut = (picked: readonly TypedLine[]) => {
    const free = picked.filter((row) => takeOutHeld(row) === null)
    if (free.length === 0) return picked.length > 0 ? tell(takeOutHeld(picked[0]!)!) : undefined
    const typed = free.filter((row) => row.lineId && takeOutWayOf(order, row.lineId, floors, can).way === 'type')
    lines.takeOut([...free.filter((row) => isNewKey(row.id)), ...typed].map((row) => row.id))
    const closed = new Set(free.flatMap((row) => (row.lineId && !typed.includes(row) ? [row.lineId] : [])))
    if (closed.size > 0) actions?.onDialog?.({ kind: 'closeLines', lineIds: [...closed] })
  }
  const copy = (picked: readonly TypedLine[]) => {
    const copies = picked.flatMap((row) => {
      const cells = { ...copiedCellsOf(row, g) }
      if (row.madeToMeasure) delete cells.size
      return cells.product?.kind === 'pick' ? [{ key: newRowKey(), cells }] : []
    })
    if (copies.length > 0) lines.type(copies, () => null)
    if (copies.length < picked.length) tell(g('order.newFromList'))
  }
  const more: NonNullable<GridRowActions<TypedLine>['more']> = ({ line: row }) => {
    if (!row) return []
    const texts = LINE_TEXTS.filter((cell) => textOf(row, cell) !== '').length
    const notes = writes && (row.lineId || isNewKey(row.id)) ? [{ id: 'notes', label: texts > 0 ? `${g('row.notes')} (${texts})` : g('row.notes'), held: held.change ?? busyWords, onSelect: () => setNotesFor(row.id) }] : []
    const line = lineOf(order, row)
    if (!line) return notes
    const moves = menu.movesOf([line.id]).filter((move) => move.id !== 'remove' && move.id !== 'close')
    const items = menu.itemsOf(moves, { seq: line.seq, name: row.product?.name ?? '' }).filter((item) => !item.heading && !item.separator)
    const product = acts?.onProduct ? [{ id: 'product', label: g('row.openProduct'), held: null, onSelect: () => acts.onProduct?.(line.styleId) }] : []
    return [...product, ...notes, ...items.map((item) => ({ id: item.id, label: String(item.label), held: item.disabled ? String(item.description ?? '') : null, onSelect: () => item.onSelect?.() }))]
  }
  const pictureOf = (row: TypedLine) => {
    const line = lineOf(order, row)
    const file = line?.picture
    if (!file || !openFiles) return null
    const name = [row.product?.code, row.product?.name].filter(Boolean).join(' · ')
    return (from: HTMLElement | null) => openFiles({ files: [{ id: file.fileId, name, contentType: file.contentType }], fileId: file.fileId, returnTo: from })
  }
  const rowsIn = (rows: readonly GridRow<TypedLine>[]) => rows.flatMap((row) => (row.line ? [row.line] : []))
  const rowActions: GridRowActions<TypedLine> = writes
    ? { more, onCopy: (row) => copy(rowsIn([row])), onCopyMany: (rows) => copy(rowsIn(rows)), onTakeOut: (row) => takeOut(rowsIn([row])), onTakeOutMany: (rows) => takeOut(rowsIn(rows)), takeOutHeld: ({ line }) => (line ? takeOutHeld(line) : null) }
    : { more }

  // ---- files: an asked line's own stand here; a line's are in the Files tab ------------------------------------------------------------------------
  const [filesFor, setFilesFor] = useState<string | null>(null)
  const filesAsk = reads.asks?.asks.find((ask) => ask.id === filesFor) ?? null

  // ---- the columns, kept on the order -----------------------------------------------------------------------------------------------------------------
  const [layout, setLayout] = useState<GridLayout>(() => layoutOfDraft(order.lineLayout))
  useEffect(() => setLayout(layoutOfDraft(order.lineLayout)), [order.lineLayout])
  const onLayout = (next: GridLayout) => {
    setLayout(next)
    void acts?.onLayout?.(next).then((saved) => {
      if (saved) return
      setLayout(layoutOfDraft(now.current.order.lineLayout))
      tell(g('save.failed'))
    })
  }

  // ---- the words round the grid -------------------------------------------------------------------------------------------------------------------------
  const counts = orderCountsOf(lines.rows)
  const pieces = piecesNowOf(order, lines.rows)
  const total = moneyNowOf(lines.rows, prices)
  const count = [g('bar.confirmed', { count: counts.confirmed }), g('bar.pieces', { count: pieces }), ...(total !== null ? [typedOn(order).vatOnTop ? g('bar.noVat', { amount: gridMoney(total, order.currency, locale) }) : gridMoney(total, order.currency, locale)] : []), ...(counts.waiting > 0 ? [g('bar.waits', { count: counts.waiting })] : [])].join(' · ')
  const barAside = checks.differ > 0 ? <Tag tone="warning">{customer ? g('bar.differ', { count: checks.differ, brand: customer }) : g('bar.differNone', { count: checks.differ })}</Tag> : null
  const barActs =
    answers && waiting.length > 0 ? (
      <Button size="sm" variant="secondary" heldReason={busyWords} onClick={() => setConfirming(waiting)}>
        <Check size={14} aria-hidden /> {g('bar.confirmAll', { count: waiting.length })}
      </Button>
    ) : !can.manage && can.makeWorkOrders && MAKE_STATUSES.includes(order.status) ? (
      // Who plans the work and changes no line: the one act this person has here (a writer has it in each row's menu).
      <Button size="sm" variant="secondary" heldReason={busyWords} onClick={() => actions?.makeWorkOrders?.onOpen?.()}>
        {t('bandMenu.makeWorkOrders')}
      </Button>
    ) : null
  const foot: ReactNode =
    prices && check ? (
      <>
        {g('foot.priceCheck', { same: checks.same, differ: checks.differ, none: checks.noBrand })}
        {accept ? (
          <>
            {' · '}
            <Button size="xs" variant="link" heldReason={accept.held ? t(accept.held.key, accept.held.params) : busyWords} onClick={() => actions?.onDialog?.({ kind: 'priceAccept' })}>
              {g('foot.accept')}
            </Button>{' '}
            {g('foot.acceptWho')}
          </>
        ) : null}
        {writes ? ` · ${g('foot.colours')}` : null}
      </>
    ) : (
      g(writes ? 'foot.office' : 'foot.reads', { count: lines.rows.length })
    )
  const at = (instant: string) => formatDate(instant, { locale })
  /** A line closed with fewer pieces: how many are made, who closed it, when and why. */
  const closedWords = (line: OrderLine, closed: NonNullable<OrderLine['closedShort']>): string => {
    const by = closed.byId ? (order.people.find((person) => person.id === closed.byId)?.name ?? t('dates.someone')) : null
    const automatic = autoReasonOf(closed.reason)
    return [t('lines.short.figures', { ordered: line.quantity, make: line.quantity - closed.quantity, cancelled: closed.quantity }), by ? t('lines.short.by', { name: by, day: closed.at ? at(closed.at) : '—' }) : null, automatic ? t(automatic.key) : closed.reason].filter(Boolean).join(' · ')
  }
  const hintOf = (row: TypedLine): string | null => {
    if (isNewKey(row.id)) {
      const missing = missingOfNew(row.typed, row.product?.id ? styleOf(row.product.id) : null)
      return missing.length > 0 ? needs(row, missing) : null
    }
    if (isTypedOut(row) && closesShort(order, lines.rows, row)) return t('lines.row.closesShort')
    const closed = lineOf(order, row)?.closedShort
    if (closed) return closedWords(lineOf(order, row)!, closed)
    const ask = askOf(row)
    if (ask && row.state === 'REFUSED') return [ask.refuseReason ? g('hint.refusedWhy', { at: at(ask.answeredAt ?? ask.createdAt), reason: ask.refuseReason }) : g('hint.refused', { at: at(ask.answeredAt ?? ask.createdAt) }), g('hint.stays')].join(' ')
    if (ask) return ask.missing.map((entry) => entry.words[locale]).join(' ') || null
    if (row.state === 'CHANGE_REFUSED') return row.reason ? g('hint.changeRefusedWhy', { reason: row.reason }) : g('hint.changeRefused')
    return row.state === 'COUNTER' && row.said ? row.said[locale] : null
  }
  const columnWords = (cell: string): string => layout.labels[cell]?.trim() || (cell === 'price:factory' ? g('col.factoryPrice') : cell === 'text:order' ? t('review.field.description') : cell === 'text:floor' ? t('review.field.note') : g(`col.${cell}`))
  const needs = (row: TypedLine, missing: readonly string[]) => g('order.newNeeds', { name: row.product?.name ?? g('order.newRow'), cells: missing.map(columnWords).join(', ') })
  const ownValueOf = (row: TypedLine, columnId: string) => {
    const typed = row.typed[`own:${columnId}`]
    if (typed) {
      const value = ownOf(`own:${columnId}`, typed)
      return 'value' in value ? value.value : null
    }
    if (row.lineId) return order.ownColumns?.values[row.lineId]?.[columnId]?.value ?? null
    return askOf(row)?.ownValues.find((value) => value.columnId === columnId)?.value ?? null
  }
  const costs = goodsLines(order).flatMap((line) => {
    const mark = model.lineCost?.(line) ?? null
    return mark === null ? [] : [{ line, mark }]
  })
  const reopenWait = reopenHeld(order, can)
  const out = read.out.map(({ row, back }: OutLine) => {
    const words = [row.seq !== null ? g('removed.line', { n: row.seq }) : g(`state.${row.state}`), row.product?.name ?? row.words, sized(row.size)].filter(Boolean).join(' · ')
    const reopens = back === 'REOPEN' && row.lineId !== null && can.manage
    return { id: row.id, label: reopens ? g('removed.putBack', { line: words }) : words, disabled: !reopens || reopenWait !== null || busy, ...(reopens && reopenWait ? { description: say(reopenWait) } : {}), onSelect: () => row.lineId && actions?.onDialog?.({ kind: 'reopenLines', lineIds: [row.lineId] }) }
  })

  // ---- "Review and save" -----------------------------------------------------------------------------------------------------------------------------------
  const sayOwn = sayOf(order, g)
  const moneyWords = (amount: number | string) => gridMoney(amount, order.currency, locale)
  const before = (row: TypedLine, cell: string) => (cell === 'price:factory' ? (lineOf(order, row)?.unitPrice ? moneyWords(sayOwn(row, cell)) : g('price.toSet')) : sayOwn(row, cell))
  const typedIn = (row: TypedLine, cell: string) => {
    const input = row.typed[cell]!
    return cell === 'price:factory' ? (input.kind === 'number' && input.value !== null ? moneyWords(input.value) : '') : cell === 'pieces' && input.kind === 'number' && input.value === 0 ? t(closesShort(order, lines.rows, row) ? 'review.closesShort' : 'review.removed') : typedWordsOf(input, g)
  }
  const lineWords = (row: TypedLine | undefined, name?: string) => (row ? (row.seq === null ? (name ?? row.product?.name ?? g('order.newRow')) : t('review.line', { seq: row.seq, name: name ?? row.product?.name ?? '' })) : null)
  const reviewRows = (): ReviewLine[] => {
    const changes = reviewRowsOf(lines.rows, before, (input) => typedWordsOf(input, g)).map((entry): ReviewLine => {
      const row = lines.rows.find((candidate) => entry.id === candidate.id || entry.id.startsWith(`${candidate.id}:`) || (candidate.lineId !== null && entry.id === `${candidate.lineId}:${entry.cell}`))!
      const price = entry.cell === null && row.typed['price:factory'] ? typedIn(row, 'price:factory') : null
      return { key: entry.id, what: lineWords(row, entry.name)!, field: entry.cell === null ? t('review.field.added') : columnWords(entry.cell), before: entry.before, after: entry.cell === null ? [entry.after, price].filter(Boolean).join(' · ') : entry.cell === 'size' ? sized(typedIn(row, entry.cell)) : typedIn(row, entry.cell) }
    })
    // What the tick keeps has a line of its own: it changes the customer's agreed prices, not only this order.
    const kept = keptPricesOf(lines.rows, lines.cells).flatMap(({ lineId, price }): ReviewLine[] => {
      const target = keepTargetOf(order, order.lines.find((line) => line.id === lineId) ?? null, reads.agreed)
      return target ? [{ key: `keep:${lineId}`, what: lineWords(lines.rows.find((row) => row.lineId === lineId)) ?? '', field: g('keep.review', { year: target.year }), before: target.price === null ? '' : agreedPrice(target.price), after: agreedPrice(price) }] : []
    })
    return [...changes, ...kept]
  }
  const incomplete = lines.rows.filter((row) => isNewKey(row.id)).map((row) => ({ row, missing: missingOfNew(row.typed, row.product?.id ? styleOf(row.product.id) : null) })).find((entry) => entry.missing.length > 0)
  // Which leather a new line is in decides its price: it is known before the changes are looked over.
  const reading = lines.rows.some((row) => isNewKey(row.id) && row.product?.id != null && tab?.leathers[row.product.id] === undefined)
  const clashes = tab?.clashes ?? []
  const reviewHeld = busyWords ?? held.change ?? (clashes.length > 0 ? t('save.held.clash', { count: clashes.length }) : incomplete ? needs(incomplete.row, incomplete.missing) : reading ? t('lines.row.reading') : tab?.sent && !tab.sent.keepsALine ? t('save.held.empty') : null)
  const openReview = async () => {
    if (await settled.settled('save')) acts?.onReview?.()
  }
  const marks = useMemo<CellMark[]>(
    () => clashes.flatMap((clash) => (isLineText(clash.cell) ? [] : [{ key: clash.rowId, cell: clash.cell, words: t('save.held.clash', { count: 1 }) }])),
    [clashes, t],
  )
  const notesRow = lines.rows.find((row) => row.id === notesFor) ?? null
  const textOf = (row: TypedLine, cell: 'text:order' | 'text:floor') => (row.typed[cell] ? typedWordsOf(row.typed[cell]!, g) : sayOwn(row, cell))

  return (
    <div className="fw-lt">
      {tab ? <LinesNotices order={order} tab={tab} actions={acts} words={{ row: (clash) => lineWords(lines.rows.find((row) => row.id === clash.rowId)) ?? '', column: columnWords, mine: (clash) => typedIn(lines.rows.find((row) => row.id === clash.rowId)!, clash.cell), theirs: (clash) => before(lines.rows.find((row) => row.id === clash.rowId)!, clash.cell) }} rows={lines.rows} onShow={(lineId) => door.current?.goTo(lines.rows.find((row) => row.lineId === lineId)?.id ?? '', 'product')} /> : null}
      {reads.asksFailed ? <Banner tone="danger" title={t('lines.asksUnread')} action={<Button size="sm" onClick={() => acts?.onAsksAgain?.()}>{t('common.retry')}</Button>} /> : null}
      {/* owr-s4-f7 (OFFICE-ORDERS row 22): the designer reads the lines of the orders they are on. */}
      {model.flow && can.viewOwn && !can.manage && !gone ? <Banner tone="info" icon={<Lock size={16} aria-hidden />} title={f('lm.lines.designerReads')} /> : can.manage && changeHeld ? <Banner tone="neutral" icon={<Lock size={16} aria-hidden />} title={say(changeHeld)} /> : null}
      {model.production?.status === 'failed' && writes ? <p className="fw-lt-quiet">{t('lines.floorsUnread')}</p> : null}
      {model.depth?.freeze?.problem && writes ? <p className="fw-lt-quiet">{t('lines.freezeUnread')}</p> : null}
      {/* B-W2b-380: the lines whose cost moved since they were priced (the cost grain only: nobody else is handed a mark). */}
      {costs.length > 0 ? (
        <p className="fw-lt-quiet">
          {costs.map(({ line, mark }) => (
            <span key={line.id} className="fw-cc-line">
              {t('review.line', { seq: line.seq, name: line.style?.name ?? '' })} {mark}
            </span>
          ))}
        </p>
      ) : null}
      <div className="fw-lt-sheet">
        <OrderLinesGrid
          door="office"
          customer={customer}
          rows={lines.rows}
          own={own}
          ownValueOf={ownValueOf}
          prices={prices}
          styles={styles}
          materials={materials}
          addresses={reads.addresses}
          {...(openFiles ? { pictureOf } : {})}
          offerOf={(row) => {
            const style = row.product?.id ? styleOf(row.product.id) : null
            return style ? { colours: coloursOf(style), sizes: sizesOfStyle(style, row.typed.colour?.kind === 'pick' ? row.typed.colour.value : row.colour?.id) } : null
          }}
          mayMeasure={(row) => (row.product?.id ? styleOf(row.product.id)?.mtmAllowed === true : false)}
          materialsOf={(row) => {
            const leathers = row.product?.id ? tab?.leathers[row.product.id] : null
            return leathers ? { options: leathers, only: leatherOfNew(row.typed, leathers)?.name ?? null } : null
          }}
          {...(acts?.readColours ? { readColours: acts.readColours } : {})}
          heldOf={heldOf}
          cellHintOf={cellHintOf}
          cellSubOf={cellSubOf}
          {...(writes || (ownWrites && own.length > 0) ? { onWrite } : {})}
          marks={marks}
          heldWhy={busyWords}
          newRows={writes}
          files={{
            of: (row) => {
              const ask = askOf(row)
              return ask ? reads.withPictures(askCellFilesOf(ask)) : isOrderLine(row) ? null : []
            },
            mayAdd: () => false,
            onOpen: (row) => (isOrderLine(row) ? now.current.acts?.onFiles?.() : row.ask && setFilesFor(row.ask.id)),
          }}
          hintOf={hintOf}
          {...(answers || answerDoor
            ? {
                onVerb: (row: TypedLine, verb) => {
                  if (verb === 'confirm' && row.ask) setConfirming([row.ask])
                  else if (row.request) answerDoor?.(row.request.id)
                },
              }
            : {})}
          actions={rowActions}
          {...(writes ? { onPutBack: (rows: readonly TypedLine[]) => lines.putBack(rows.map((row) => row.id)) } : {})}
          layout={layout}
          {...(ownWrites && acts?.onLayout ? { onLayout } : {})}
          {...(actions?.ownColumns ? { onAddColumn: actions.ownColumns.onColumns } : {})}
          count={count}
          barAside={barAside}
          barActs={barActs}
          foot={foot}
          footAside={out.length > 0 ? <Menu label={g('removed.title', { count: out.length })} items={out} /> : null}
          onDoor={onDoor}
        />
      </div>
      <LinesFoot
        order={order}
        pieces={pieces}
        prices={can.price}
        charges={<ChargesBlock order={order} prices={can.price} fromQuote={!model.addCharge} />}
        totals={<DesignTotals order={order} figures={tab?.figures ?? null} pieces={pieces} />}
        addCharge={model.addCharge ?? null}
        addActions={actions?.addCharge}
      />
      {writes && (lines.count > 0 || lines.tookOut > 0) ? <ChangesBar words={lines.count > 0 ? g('changes.notSaved', { count: lines.count }) : g('changes.tookOut', { count: lines.tookOut })} act={lines.count > 0 ? g('changes.reviewSave') : null} held={reviewHeld} onUndo={lines.undo} onDiscard={discard} onReview={() => void openReview()} /> : null}
      <NotSavedWindow ask={settled.ask} />
      {tab?.review ? <ReviewSave order={order} subject={model.flow?.subject ?? null} rows={reviewRows()} labelOf={(index) => lineWords(lines.rows.find((row) => row.id === tab.sent?.of[index] || row.lineId === tab.sent?.of[index]))} review={tab.review} seesPrices={can.price} freeze={freeze} saving={busy} actions={{ ...acts, onDiscard: discard }} /> : null}
      {notesRow ? (
        <NotesWindow
          title={notesRow.seq === null ? g('notes.titleNew') : g('notes.title', { n: notesRow.seq })}
          order={textOf(notesRow, 'text:order')}
          floor={textOf(notesRow, 'text:floor')}
          onUse={(texts) => {
            lines.type([{ key: notesRow.id, cells: { 'text:order': { kind: 'words', text: texts.order }, 'text:floor': { kind: 'words', text: texts.floor } } }], () => null)
            setNotesFor(null)
          }}
          onClose={() => setNotesFor(null)}
        />
      ) : null}
      {confirming ? (
        <ConfirmNewLinesWindow
          orderId={order.id}
          asks={confirming}
          onDone={(changed) => {
            setConfirming(null)
            if (changed) actions?.onReload?.()
          }}
        />
      ) : null}
      {filesAsk ? <FilesWindow title={[filesAsk.style?.name ?? filesAsk.description, sized(filesAsk.size)].filter(Boolean).join(' · ') || g('col.files')} files={reads.withPictures(askCellFilesOf(filesAsk))} uploads={[]} door={reads.filesDoor} addHeld={null} filesInOrder={filesAsk.filesCount} onClose={() => setFilesFor(null)} /> : null}
    </div>
  )
}
