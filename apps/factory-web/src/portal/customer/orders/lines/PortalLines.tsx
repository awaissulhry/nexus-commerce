'use client'

import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch, type ReactElement, type ReactNode, type SetStateAction } from 'react'
import { Banner, Menu } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import { WithMessages } from '../../../../record-panels/i18n'
import { newIdempotencyKey, type ApiClient } from '../../../../lib/api/client'
import { isApiError } from '../../../../lib/api/errors'
import { FILES_CELL_NS, type CellFile } from '../../../../lib/files-cell/model'
import { useCellFiles } from '../../../../lib/files-cell/use-cell-files'
import { FilesWindow, type FileUpload } from '../../../../lib/files-cell/view/FilesWindow'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { inputOfWrite, layoutForDraft, layoutOfDraft, type RowInputContext } from '../../../../lib/lines-grid/draft/model'
import { NotSavedWindow } from '../../../../lib/lines-grid/draft/NotSavedWindow'
import { useSettledLines } from '../../../../lib/lines-grid/draft/use-settled-lines'
import type { GridLayout } from '../../../../lib/lines-grid/labels'
import { LINES_GRID_NS, newRowKey, type CellInput, type CellMark, type GridRow, type GridRowActions, type RowResult, type RowWrite } from '../../../../lib/lines-grid/model'
import { askRefusalOf, asksOf, reviewRowsOf } from '../../../../lib/lines-grid/order/asks'
import { copiedCellsOf, nowWordsOf, typedWordsOf, type OrderCell } from '../../../../lib/lines-grid/order/cells'
import { isOrderLine, orderCountsOf, orderGridLinesOf, type OrderGridLine, type OutLine } from '../../../../lib/lines-grid/order/model'
import { OrderLinesGrid } from '../../../../lib/lines-grid/order/OrderLinesGrid'
import { askCellFilesOf, knownOf } from '../../../../lib/lines-grid/order/schema'
import { isNewKey, type Typed, type TypedLine } from '../../../../lib/lines-grid/order/typed'
import { useTypedLines } from '../../../../lib/lines-grid/order/use-typed-lines'
import { askPriceActs } from '../../../../lib/lines-grid/price-ask'
import { ChangesBar } from '../../../../lib/lines-grid/view/ChangesBar'
import type { LinesGridDoor } from '../../../../lib/lines-grid/view/LinesGrid'
import { ownColumnsOfRecord } from '../../../../lib/order-lines/model'
import type { OwnColumnsPort } from '../../../../lib/order-lines/api'
import type { OwnValue } from '../../../../lib/order-lines/schema'
import { useModelStyles } from '../../catalogue/use-model-styles'
import { fetchImpact, putBackPortalFile, removePortalFile, renamePortalFile, replacePortalFile, type ChangeRules, type OrderRecord } from '../api'
import { impactHeld, impactShown, impactViewOf, productionAskRefusal, uploadFailureOf } from '../ask-model'
import { useLiveImpact } from '../use-live-impact'
import { countedLinesOf, orderTitleOf } from '../model'
import { linesModeOf } from '../order-lines'
import { usePageWords } from '../page-words'
import { usePriceAsk } from '../../prices/agreed/use-price-ask'
import type { PriceCheckModel } from '../view/PriceCheck'
import { ReviewAskWindow } from '../view/ReviewAskWindow'
import { useOrderWords } from '../words'
import './portal-lines.css'
import { addAskFile, askAgain, fetchLineAsks, putAskRows, saveOrderLayout, withdrawAsk, type LineAsksRead, type PortalLineAsk } from './api'
import { askRulesOf, heldOfCell, OWN_COLOUR, portalAsksIn, portalLinesIn, portalPricesOf, someFixed, type HeldContext } from './model'
import { chooseDesign, designNameOf } from '../line-design'
import { changeBodyOf, readFirst, sendAsks, type AsksSent } from './send-asks'
import { useProductMaterials } from './use-product-materials'
import { sized } from '../../../../lib/size'

/** What the order's page gives its Lines tab. */
export interface PortalLinesHost {
  readonly api: ApiClient
  readonly orderId: string
  readonly record: OrderRecord
  readonly rules: { readonly state: 'loading' | 'ready' | 'error'; readonly read: ChangeRules | null }
  /** What is typed and not asked yet: the page's own, kept while another tab of the order is open. */
  readonly typed: Typed
  readonly setTyped: Dispatch<SetStateAction<Typed>>
  /** How many changes are typed and not asked yet (leaving the page says it). */
  readonly onCount: (count: number) => void
  readonly priceCheck: { readonly model: PriceCheckModel | null; readonly saveLine: (lineId: string, typed: string) => Promise<string | null> }
  /** This person's rights: ask for changes · the own columns' values and the grid's layout. */
  readonly may: { readonly ask: boolean; readonly own: boolean }
  /** Why nothing may be written now (a preview, offline), in words; null: it may. */
  readonly stopped: string | null
  /** The customer's name ("the buyers of Seed Racing"). */
  readonly customer: string
  readonly ownPort: OwnColumnsPort
  /** Changes with every read of the order. */
  readonly refreshKey: string
  /** The order and its rules, read again. */
  readonly reread: () => Promise<unknown>
  /** Something was asked, asked again or taken back: the page says it and reads again (`notice`: its words' key). */
  readonly onAsked: (notice: string) => void
  /** A change of the lines or new lines went to the factory: the page says it with its Undo. */
  readonly onSent: (sent: Pick<AsksSent, 'request' | 'made'>) => void
  /** Whole lines of the order the customer wants out: the page's window for it. */
  readonly onTakeOutLines: (lineIds: readonly string[]) => void
  readonly onColumns?: () => void
  readonly onFiles: () => void
  /** Where our counter-offer is answered. */
  readonly onWaiting: () => void
  /**
   * A design of its own for a line that has none (../line-waits.ts takesDesign): `put` sends the chosen file; null: it is on the line and the page said
   * so, with its Undo; else why not, in words. null: this person may add no file, or it is too late for one.
   */
  readonly design: { readonly takes: (lineId: string) => boolean; /** One is on its way to this line. */ readonly goes: (lineId: string) => boolean; readonly put: (lineId: string, file: File) => Promise<string | null> } | null
  /** A line's own design file, big. */
  readonly onMockup: (file: { readonly fileId: string; readonly name: string }, returnTo: HTMLElement | null) => void
}

const SPOKEN: readonly OrderCell[] = ['product', 'material', 'colour', 'size', 'pieces', 'note', 'deliver']

/**
 * Session 2 PR 4 (N10, O1; design 3, 6 and 7) — the customer's Lines tab of a confirmed order on THE grid: the order's lines with their state,
 * what waits for the factory in its cell, the new lines it asked for as amber rows. What is typed is an ask: it waits in the dark bar for
 * "Review and ask…". The customer's own price and its own columns are saved at once. A person who may only read sees the lines, and without
 * the price right no word of a price.
 */
export function PortalLines(host: PortalLinesHost): ReactElement {
  return (
    <WithMessages namespaces={[LINES_GRID_NS, FILES_CELL_NS]}>
      <Lines {...host} />
    </WithMessages>
  )
}

function Lines(host: PortalLinesHost): ReactElement {
  const { api, orderId, record, rules, may, stopped, refreshKey } = host
  const t = useT(LINES_GRID_NS)
  const fc = useT(FILES_CELL_NS)
  const page = usePageWords()
  const words = useOrderWords()
  const locale = useLocale()
  const now = useRef(host)
  now.current = host
  const writes = stopped === null
  const shipped = linesModeOf(record.order.status) === 'shipped'

  // ---- the reads of this tab: the new lines asked, the customer's own product list ---------------------------------------------------
  const [asks, showAsks] = useState<LineAsksRead | null>(null)
  const [asksFailed, setAsksFailed] = useState(false)
  // The grid's writes go one after the other, outside a render: each takes the version the one before was answered with.
  const newest = useRef<LineAsksRead | null>(null)
  const setAsks = useCallback((read: LineAsksRead) => {
    newest.current = read
    showAsks(read)
  }, [])
  const loadAsks = useCallback(
    () =>
      fetchLineAsks(api, orderId)
        .then((read) => {
          setAsks(read)
          setAsksFailed(false)
        })
        .catch(() => setAsksFailed(true)),
    [api, orderId, setAsks],
  )
  useEffect(() => {
    void loadAsks()
  }, [loadAsks, refreshKey])
  const { styles, newProduct } = useModelStyles({ api, locale })

  // ---- the rows ---------------------------------------------------------------------------------------------------------------------------
  const known = useMemo(() => knownOf(styles), [styles])
  const read = useMemo(() => orderGridLinesOf({ lines: portalLinesIn(record, known), asks: portalAsksIn(asks?.asks ?? [], known) }), [record, asks, known])
  const lines = useTypedLines({
    typed: host.typed,
    setTyped: host.setTyped,
    rows: read.rows,
    state: 'NOT_ASKED',
    locale,
    words: t,
    faceOf: useCallback(
      (styleId: string) => {
        const style = styles.find((entry) => entry.id === styleId)
        const face = known(styleId)
        return style && face ? { product: { id: style.id, name: style.name.trim() || style.code, code: style.code, own: style.ownLabel }, kind: null, kindName: face.kindName ?? null, picture: face.picture ?? null } : null
      },
      [styles, known],
    ),
  })
  useEffect(() => now.current.onCount(lines.count), [lines.count])
  const own = useMemo(() => ownColumnsOfRecord(record.ownColumns), [record.ownColumns])
  const materials = useMemo(() => [...new Set(read.rows.flatMap((row) => (row.material ? [row.material] : [])))], [read.rows])
  const productMaterials = useProductMaterials(api, lines.rows)
  const context: RowInputContext = { door: 'portal', own, materials, otherMaterial: t('draft.otherMaterial') }
  const ruleOf = (row: OrderGridLine | null) => (row?.lineId ? askRulesOf(rules.read?.lines.find((line) => line.lineId === row.lineId)) : null)
  const askOf = (row: OrderGridLine): PortalLineAsk | null => asks?.asks.find((ask) => ask.id === row.ask?.id) ?? null

  // ---- what may be typed where ------------------------------------------------------------------------------------------------------------
  const check = host.priceCheck.model
  const newHeld = asks === null ? words.t('held.reading') : asks.newLines.possible ? null : (asks.newLines.words?.[locale] ?? words.t('held.reading'))
  const held: HeldContext = {
    askHeld: may.ask ? null : words.t('held.mayAsk'),
    ownHeld: may.own ? null : page('lines.draftHeld'),
    priceHeld: check === null ? null : check.held,
    rules: rules.read,
    reading: rules.state === 'error' ? words.t('change.failed') : words.t('held.reading'),
    newHeld,
    locale,
    t,
  }
  const heldOf = (row: TypedLine, cell: string) => heldOfCell(row, cell, held)

  // ---- writing: the own price and the own columns at once, everything else waits for the Review window --------------------------------------
  const [marks, setMarks] = useState<readonly CellMark[]>([])
  const door = useRef<LinesGridDoor | null>(null)
  const settled = useSettledLines()
  const onDoor = useCallback(
    (next: LinesGridDoor | null) => {
      door.current = next
      settled.onDoor(next)
    },
    [settled.onDoor], // eslint-disable-line react-hooks/exhaustive-deps
  )
  const say = (said: string) => door.current?.say(said)
  const savedAtOnce = (row: TypedLine, cell: string): boolean => !isNewKey(row.id) && (cell.startsWith('own:') || cell === 'price:brand')
  /** The value of an own column as its route takes it, or why it cannot be read. */
  const ownOf = (cell: string, input: CellInput): { readonly value: OwnValue['value'] } | { readonly refused: string } => {
    const made = inputOfWrite({ key: 'own', cells: { [cell]: input } }, null, context)
    return 'refusal' in made ? { refused: t(made.refusal.key, made.refusal.params) } : { value: made.row.ownValues?.[0]?.value ?? null }
  }
  const versions = useRef(new Map<string, number>())
  /** Saves one cell now; null: it is saved, else why not, in words. */
  const saveNow = async (row: TypedLine, cell: string, input: CellInput): Promise<string | null> => {
    if (cell === 'price:brand') return now.current.priceCheck.saveLine(row.lineId!, input.kind === 'number' && input.value !== null ? String(input.value) : input.kind === 'words' ? input.text : '')
    const typed = ownOf(cell, input)
    if ('refused' in typed) return typed.refused
    const columnId = cell.slice('own:'.length)
    try {
      if (row.ask) {
        const version = newest.current?.asks.find((ask) => ask.id === row.ask!.id)?.version ?? row.ask.version
        const answer = await putAskRows(api, orderId, [{ key: row.id, askId: row.ask.id, version, ownValues: [{ columnId, value: typed.value }] }])
        setAsks(answer)
        const verdict = answer.rows[0]
        return verdict && !verdict.ok ? verdict.words[locale] : null
      }
      const at = `${row.lineId}:${columnId}`
      const version = Math.max(versions.current.get(at) ?? -1, now.current.record.ownColumns?.values[row.lineId!]?.[columnId]?.version ?? -1)
      const saved = await now.current.ownPort.putValue({ line: { kind: 'ORDER_LINE', id: row.lineId! }, columnId, value: typed.value, ...(version >= 0 ? { version } : {}) })
      versions.current.set(at, saved.version)
      return null
    } catch {
      return words.t('lines.ownFailed')
    }
  }
  const onWrite = async (batch: readonly RowWrite[]): Promise<RowResult[]> => {
    setMarks((before) => before.filter((mark) => !batch.some((write) => write.key === mark.key)))
    const refused = new Map<string, RowResult>()
    const later: RowWrite[] = []
    let reads = false
    for (const write of batch) {
      const row = lines.rows.find((entry) => entry.id === write.key) ?? null
      const rest: Record<string, CellInput> = {}
      for (const [cell, input] of Object.entries(write.cells)) {
        if (!row || !savedAtOnce(row, cell)) {
          rest[cell] = input
          continue
        }
        const why = await saveNow(row, cell, input)
        if (why !== null) refused.set(write.key, { key: write.key, ok: false, cell, words: why })
        else reads = reads || (cell !== 'price:brand' && row.ask === null)
      }
      if (Object.keys(rest).length > 0) later.push({ key: write.key, cells: rest })
    }
    const typed = lines.type(later, (cells, row) => askRefusalOf(cells, row, read.rows, ruleOf(row), context))
    if (reads) await now.current.reread()
    return batch.map((write) => refused.get(write.key) ?? typed.find((result) => result.key === write.key) ?? { key: write.key, ok: true })
  }

  // ---- "Review and ask…" -------------------------------------------------------------------------------------------------------------------
  const [review, setReview] = useState<{ readonly why: string; readonly busy: boolean; readonly problem: string | null } | null>(null)
  const keys = useRef(new Map<string, string>())
  const keyFor = (body: unknown): string => {
    const text = JSON.stringify(body)
    const key = keys.current.get(text) ?? newIdempotencyKey()
    keys.current.set(text, key)
    return key
  }
  const asked = asksOf(read.rows, lines.cells, context)
  const adds = asked.change !== null && Boolean(rules.read?.addsTo)
  // What a change of the lines means, read when its window stands: which part is fixed or has a price, and why.
  const { impact, again } = useLiveImpact({
    body: review && asked.change ? changeBodyOf(asked.change, '') : null,
    read: (body, signal) => fetchImpact(api, orderId, body, signal).then((answer) => impactViewOf('CHANGE', answer.impact, { seesPrices: record.seesPrices, fee: null, money: (minor) => words.money(minor, record.order.currency), sizesAsked: false })),
    refused: (error) => {
      const refusal = productionAskRefusal(error)
      if (refusal.reread) void now.current.reread()
      return isApiError(error) && (error.kind === 'conflict' || error.kind === 'invalid') ? refusal.key : null
    },
  })
  const impactWaits = impactHeld(impact)
  const openReview = async () => {
    if (await settled.settled('ask')) setReview({ why: '', busy: false, problem: null })
  }
  const closeReview = () => setReview((open) => (open?.busy ? open : null))
  const discard = () => {
    lines.discard()
    door.current?.forget()
    setMarks([])
    setReview(null)
  }
  const [asking, setAsking] = useState(false)
  /** `from`: the open window with its words, or the bar, which asks at once (what stops it opens the window, where everything typed stands). */
  const send = async (from: 'bar' | 'window') => {
    if (asking || stopped !== null || (from === 'window' && (!review || review.busy || impactWaits))) return
    if (from === 'bar' && !(await settled.settled('ask'))) return
    const why = from === 'window' ? (review?.why ?? '') : ''
    setAsking(true)
    if (from === 'bar' && asked.change) {
      const means = await fetchImpact(api, orderId, changeBodyOf(asked.change, '')).then((answer) => answer.impact, () => null)
      if (readFirst(means)) {
        setAsking(false)
        return setReview({ why: '', busy: false, problem: null })
      }
    }
    if (from === 'window') setReview((open) => (open ? { ...open, busy: true, problem: null } : open))
    const sent = await sendAsks(api, orderId, asksOf(read.rows, lines.cells, context), why, keyFor, locale)
    setAsking(false)
    if (sent.asks) setAsks(sent.asks)
    // What went is the factory's now; what did not go stays typed, with why in its cell.
    lines.drop([...(sent.changed ? read.rows.filter(isOrderLine).map((row) => row.id) : []), ...sent.gone])
    setMarks(sent.left)
    if (sent.stale) void now.current.reread()
    const went = sent.changed || sent.gone.length > 0
    const { problem } = sent
    if (problem) {
      if (went) void now.current.reread()
      again() // the order moved on while the window stood: what the change means is read once more, so the refusal is said there
      return setReview((open) => ({ why: open?.why ?? '', busy: false, problem: 'key' in problem ? (problem.key === 'ask.impact.blockedHeld' ? null : words.t(problem.key)) : (problem.words ?? t('save.failed')) })) // a fixed part is named by what it means
    }
    keys.current.clear()
    setReview(null)
    if (went) now.current.onSent(sent)
    if (sent.left.length > 0) say(page('lines.notAsked', { count: sent.left.length }))
  }

  // ---- the acts of a row -------------------------------------------------------------------------------------------------------------------
  const act = (run: () => Promise<LineAsksRead>, notice: string) =>
    run()
      .then((answer) => {
        setAsks(answer)
        now.current.onAsked(notice)
      })
      .catch((error: unknown) => {
        void loadAsks()
        say(isApiError(error) && error.kind === 'conflict' && error.message ? error.message : t('save.failed'))
      })
  const linesOf = (rows: readonly GridRow<TypedLine>[]) => rows.flatMap((row) => (row.line ? [row.line] : []))
  const takeOutHeld = (row: TypedLine): string | null => (isNewKey(row.id) ? null : (stopped ?? (row.state === 'REFUSED' ? t('row.refusedStays') : null)))
  const takeOut = (picked: readonly TypedLine[]) => {
    const free = picked.filter((row) => takeOutHeld(row) === null)
    if (free.length === 0) return picked.length > 0 ? say(takeOutHeld(picked[0]!)!) : undefined
    const fresh = free.filter((row) => isNewKey(row.id))
    const waiting = free.filter((row) => row.ask !== null)
    if (waiting.length > 0)
      void act(async () => {
        let answer = asks!
        for (const row of waiting) answer = await withdrawAsk(api, orderId, row.ask!)
        return answer
      }, 'notice.lineTakenBack')
    // Some sizes of a line: an ask like any other. All of it: the window that asks for the line itself.
    const ofOrder = free.filter(isOrderLine)
    const whole = new Set(ofOrder.flatMap((row) => (ofOrder.filter((other) => other.lineId === row.lineId).length >= row.rowsOfLine ? [row.lineId!] : [])))
    const sizes = ofOrder.filter((row) => !whole.has(row.lineId!))
    const stays = sizes.map((row) => heldOf(row, 'pieces')).find((why) => why !== null)
    lines.takeOut([...fresh, ...(stays ? [] : sizes)].map((row) => row.id))
    if (stays) return say(stays)
    if (whole.size > 0) now.current.onTakeOutLines([...whole])
  }
  const copy = (picked: readonly TypedLine[]) => {
    if (newHeld !== null) return say(newHeld)
    const copies = picked.map((row) => {
      const cells = { ...copiedCellsOf(row, t) }
      const colour = cells.colour
      if (colour?.kind === 'pick' && colour.value === OWN_COLOUR) {
        // The order names the colour; the product's own list has it.
        const same = styles.find((style) => style.id === row.product?.id)?.colours?.find((entry) => entry.name.trim().toLowerCase() === colour.label.trim().toLowerCase())
        cells.colour = same ? { kind: 'pick', value: same.id, label: same.name } : { kind: 'words', text: colour.label }
      }
      return { key: newRowKey(), cells }
    })
    lines.type(copies, () => null)
  }
  const mayNew = may.ask && writes && newHeld === null
  const mockupOf = (row: TypedLine) => record.lines.find((line) => line.id === row.lineId)?.mockup ?? null
  const priceAsk = usePriceAsk(api, may.ask && writes && !shipped && record.seesPrices)
  /** The line's own design, large: its picture in the cell shows it small. */
  const pictureOf = (row: TypedLine) => {
    const mockup = mockupOf(row)
    return mockup?.fileId ? (from: HTMLElement | null) => now.current.onMockup({ fileId: mockup.fileId!, name: mockup.name }, from) : null
  }
  /** One file and nothing to fill in: chosen, it goes to the line. */
  const putDesign = async (lineId: string) => {
    const { design } = now.current
    if (design?.goes(lineId)) return door.current?.note(page('filesTab.design.going'))
    const file = design ? await chooseDesign() : null
    if (!design || !file) return
    door.current?.note(page('filesTab.design.adding', { name: designNameOf(record.lines.find((one) => one.id === lineId)) }))
    const refused = await design.put(lineId, file)
    if (refused === null) door.current?.note('')
    else say(refused)
  }
  const more: GridRowActions<TypedLine>['more'] = ({ line }) => {
    const mockup = line ? mockupOf(line) : null
    const lineId = line?.lineId ?? null
    const takes = writes && lineId !== null && now.current.design?.takes(lineId) === true
    return [
      ...(takes ? [{ id: 'putDesign', label: page('filesTab.design.row'), onSelect: () => void putDesign(lineId) }] : []),
      ...(mockup?.fileId ? [{ id: 'design', label: t('row.openDesign'), onSelect: () => now.current.onMockup({ fileId: mockup.fileId!, name: mockup.name }, null) }] : []),
      ...askPriceActs(line, priceAsk, t, (said, tone) => (tone === 'note' ? door.current?.note(said) : say(said))),
    ]
  }
  const actions: GridRowActions<TypedLine> =
    may.ask && writes && !shipped
      ? {
          more,
          ...(mayNew ? { onCopy: (row: GridRow<TypedLine>) => copy(linesOf([row])), onCopyMany: (rows: readonly GridRow<TypedLine>[]) => copy(linesOf(rows)) } : {}),
          onTakeOut: (row) => takeOut(linesOf([row])),
          onTakeOutMany: (rows) => takeOut(linesOf(rows)),
          takeOutHeld: ({ line }) => (line ? takeOutHeld(line) : null),
          takeOutWords: ({ line }) => (line && isOrderLine(line) ? t('row.askOut') : null),
        }
      : { more }

  // ---- files: an ask's own stand here; a line's are in the Files tab --------------------------------------------------------------------------
  const fileRows = useMemo(() => (asks?.asks ?? []).map((ask) => askCellFilesOf(ask)), [asks])
  const files = useCellFiles(api, fileRows)
  const [filesFor, setFilesFor] = useState<string | null>(null)
  const [uploads, setUploads] = useState<readonly FileUpload[]>([])
  const filesAsk = asks?.asks.find((ask) => ask.id === filesFor) ?? null
  const addsFiles = (ask: PortalLineAsk | null): boolean => ask !== null && ask.status === 'ASKED' && may.ask && writes
  const addFiles = (ask: PortalLineAsk, picked: readonly File[], measures = false) => {
    for (const file of picked) {
      const key = newIdempotencyKey()
      setUploads((before) => [...before, { key, name: file.name, state: 'uploading' }])
      addAskFile(api, orderId, ask.id, measures ? 'SHEET' : 'REFERENCE', file)
        .then(() => setUploads((before) => before.filter((upload) => upload.key !== key)))
        .catch((error: unknown) => setUploads((before) => before.map((upload) => (upload.key === key ? { ...upload, state: 'failed', failure: uploadFailureOf(error, { network: fc('file.failed'), store: fc('file.failed'), refused: fc('file.failed') }) } : upload))))
        .finally(() => void loadAsks())
    }
  }
  const fileAct = (file: CellFile, run: () => Promise<unknown>) =>
    void run()
      .catch((error: unknown) => setUploads((before) => [...before, { key: newIdempotencyKey(), name: file.name ?? '', state: 'failed', failure: isApiError(error) && error.kind === 'conflict' && error.message ? error.message : t('save.failed') }]))
      .finally(() => void loadAsks())

  // ---- the columns ---------------------------------------------------------------------------------------------------------------------------
  const [layout, setLayout] = useState<GridLayout>(() => layoutOfDraft(record.order.lineLayout))
  useEffect(() => setLayout(layoutOfDraft(record.order.lineLayout)), [record.order.lineLayout])
  const onLayout = (next: GridLayout) => {
    setLayout(next)
    saveOrderLayout(api, orderId, layoutForDraft(next)).catch(() => {
      setLayout(layoutOfDraft(now.current.record.order.lineLayout))
      say(t('save.failed'))
    })
  }

  // ---- the words round the grid -------------------------------------------------------------------------------------------------------------
  const prices = useMemo(() => portalPricesOf(record, check?.check ?? null, check?.access === 'write'), [record, check?.check, check?.access])
  const counts = orderCountsOf(lines.rows)
  const total = prices ? countedLinesOf(record.lines).reduce((sum, line) => sum + (typeof line.netAmount === 'number' ? line.netAmount : 0), 0) : null
  const count = [t('bar.confirmed', { count: counts.confirmed }), t('bar.pieces', { count: counts.pieces }), ...(total !== null ? [words.money(total, record.order.currency)] : []), ...(counts.waiting > 0 ? [t('bar.waits', { count: counts.waiting })] : [])].join(' · ')
  const typesPrice = prices?.typesBrand === true && check?.held === null
  const [asksBefore, asksAfter = ''] = page(someFixed(rules.read) ? 'lines.strip.asksSome' : 'lines.strip.asks', { ask: '\u0000' }).split('\u0000')
  const strip: ReactNode = !may.ask ? (
    page(record.seesPrices ? 'lines.strip.readsPrices' : 'lines.strip.reads', { customer: host.customer })
  ) : shipped ? (
    page('lines.strip.shipped')
  ) : (
    <>
      {asksBefore}
      <strong>{page('lines.strip.ask')}</strong>
      {asksAfter}
      {typesPrice ? ` ${page('lines.strip.ownPrice')}` : null}
      {asks && !asks.newLines.possible && asks.newLines.words ? ` ${asks.newLines.words[locale]}` : null}
    </>
  )
  const hintOf = (row: TypedLine): string | null => {
    const ask = askOf(row)
    if (row.state === 'REFUSED') return [ask?.refuseReason ? t('hint.refusedWhy', { at: words.at(ask.answeredAt ?? ask.createdAt), reason: ask.refuseReason }) : t('hint.refused', { at: words.at(ask?.answeredAt ?? ask?.createdAt ?? record.asOf) }), t('hint.stays')].join(' ')
    if (row.state === 'CHANGE_REFUSED') return row.reason ? t('hint.changeRefusedWhy', { reason: row.reason }) : t('hint.changeRefused')
    return null
  }
  const ownValueOf = (row: TypedLine, columnId: string) => {
    const typed = row.typed[`own:${columnId}`]
    if (typed) {
      const value = ownOf(`own:${columnId}`, typed)
      return 'value' in value ? value.value : null
    }
    if (row.lineId) return record.ownColumns?.values[row.lineId]?.[columnId]?.value ?? null
    return askOf(row)?.ownValues.find((value) => value.columnId === columnId)?.value ?? null
  }
  const outWords = ({ row }: OutLine): string => [row.seq !== null ? t('removed.line', { n: row.seq }) : t(`state.${row.state}`), row.product?.name ?? row.words, sized(row.size)].filter(Boolean).join(' · ')
  const out = read.out.map((line) => {
    const again = line.back === 'ASK_AGAIN' && line.row.ask !== null && may.ask ? line.row.ask.id : null
    return { id: line.row.id, label: again ? t('removed.askAgain', { line: outWords(line) }) : outWords(line), disabled: again === null || newHeld !== null || !writes, onSelect: () => again !== null && void act(() => askAgain(api, orderId, again), 'notice.askedAgain') }
  })

  // ---- the Review window's rows ---------------------------------------------------------------------------------------------------------------
  const columnWords = (cell: string): string => layout.labels[cell]?.trim() || t(`col.${cell}`)
  const reviewRows = review || lines.count === 1
    ? reviewRowsOf(lines.rows, (row, cell) => (SPOKEN.includes(cell as OrderCell) ? nowWordsOf({ ...row, typed: {} }, cell as OrderCell, 'portal', t) : ''), (input) => typedWordsOf(input, t)).map((row) => ({
        id: row.id,
        what: row.cell === null ? (row.name ? page('review.newLine', { name: row.name }) : page('review.newLineNone')) : page('review.what', { name: row.name, seq: row.seq ?? '', column: columnWords(row.cell) }),
        before: row.before || '—',
        after: row.after || '—',
      }))
    : []
  // One change says itself on the bar: "1 change: Race suit · line 2 · Pieces, 1 → 2".
  const single = lines.count === 1 && reviewRows.length === 1 ? reviewRows[0]! : null

  return (
    <div className="fw-pord-lines">
      <Banner tone={may.ask && !shipped ? 'info' : 'neutral'}>{strip}</Banner>
      {asksFailed ? <Banner tone="danger" title={page('lines.newFailed')} action={<Button size="sm" onClick={() => void loadAsks()}>{page('lines.again')}</Button>} /> : null}
      <div className="fw-pord-linessheet">
        <OrderLinesGrid
          door="portal"
          customer={null}
          rows={lines.rows}
          own={own}
          ownValueOf={ownValueOf}
          prices={prices}
          styles={styles}
          materials={materials}
          addresses={(rules.read?.addresses ?? []).map((address) => ({ id: address.id, name: null, line: address.label, isDefault: false, state: 'OK' }))}
          offerOf={ruleOf}
          pictureOf={pictureOf}
          materialsOf={productMaterials}
          newProduct={newProduct}
          heldOf={heldOf}
          {...(writes && ((may.ask && !shipped) || (may.own && own.length > 0) || typesPrice) ? { onWrite } : {})}
          marks={marks}
          heldWhy={stopped}
          newRows={mayNew}
          files={{
            of: (row) => {
              const ask = askOf(row)
              return ask ? files.withPictures(askCellFilesOf(ask)) : isOrderLine(row) ? null : []
            },
            mayAdd: (row) => addsFiles(askOf(row)),
            onOpen: (row) => (isOrderLine(row) ? now.current.onFiles() : row.ask && setFilesFor(row.ask.id)),
          }}
          hintOf={hintOf}
          onVerb={(row, verb) => {
            if (verb === 'answer') return now.current.onWaiting()
            if (verb === 'again' && row.ask) void act(() => askAgain(api, orderId, row.ask!.id), 'notice.askedAgain')
          }}
          actions={actions}
          {...(actions.onTakeOut ? { onPutBack: (rows: readonly TypedLine[]) => lines.putBack(rows.map((row) => row.id)) } : {})}
          layout={layout}
          {...(may.own && writes ? { onLayout } : {})}
          {...(host.onColumns && !shipped ? { onAddColumn: host.onColumns } : {})}
          count={count}
          foot={t(may.ask && !shipped ? 'foot.asks' : 'foot.reads', { count: lines.rows.length })}
          footAside={out.length > 0 ? <Menu label={t('removed.title', { count: out.length })} items={out} /> : null}
          onDoor={onDoor}
          loading={asks === null && !asksFailed && record.lines.length === 0}
        />
      </div>
      {lines.count > 0 || lines.tookOut > 0 ? (
        <ChangesBar
          words={single ? page('bar.one', { what: single.what, before: single.before, after: single.after }) : lines.count > 0 ? page('bar.changes', { count: lines.count }) : t('changes.tookOut', { count: lines.tookOut })}
          // A change that joins the one that waits is looked at first: taking it back takes back both.
          act={lines.count === 0 ? null : adds ? t('changes.reviewAsk') : page('bar.ask')}
          held={stopped ?? (asking ? words.t('held.busy') : null)}
          calm={{ putBack: page('bar.putBack', { count: lines.count }), look: page('bar.look', { count: lines.count }), onLook: () => void openReview() }}
          onUndo={lines.undo}
          onDiscard={discard}
          onReview={() => void (adds ? openReview() : send('bar'))}
        />
      ) : null}
      <NotSavedWindow ask={settled.ask} />
      {review ? (
        <ReviewAskWindow
          model={{
            open: true,
            subtitle: `${orderTitleOf(record.order, locale, words.t)} · ${page('review.changes', { count: reviewRows.length })}`, // owr-s2-36: every window names its order
            rows: reviewRows,
            why: asked.change ? review.why : null,
            adds: asked.change ? (rules.read?.addsTo?.words[locale] ?? null) : null,
            note: page(typesPrice ? 'review.note' : 'review.notePlain'),
            impact: impactShown(impact, (view) => view.frozen.length === 0),
            held: stopped ?? (impactWaits ? words.t(impactWaits) : null),
            busy: review.busy,
            problem: review.problem ?? (impact?.problem ? words.t(impact.problem) : null),
          }}
          actions={{ onRetryImpact: again, onWhy: (why) => setReview((open) => (open ? { ...open, why, problem: null } : open)), onSend: () => void send('window'), onClose: closeReview, onDiscard: discard }}
        />
      ) : null}
      {filesAsk ? (
        <FilesWindow
          title={[filesAsk.style?.name ?? filesAsk.description, sized(filesAsk.size)].filter(Boolean).join(' · ') || t('col.files')}
          files={files.withPictures(askCellFilesOf(filesAsk))}
          uploads={uploads}
          door={{
            ...files.door,
            ...(addsFiles(filesAsk) ? { onFiles: (picked: File[]) => addFiles(filesAsk, picked) } : {}),
            ...(writes
              ? {
                  onRename: (file: CellFile, name: string) => fileAct(file, () => renamePortalFile(api, file.id, name)),
                  onReplace: (file: CellFile, next: File) => fileAct(file, () => replacePortalFile(api, file.id, next, next.name)),
                  onRemove: (file: CellFile) => fileAct(file, () => removePortalFile(api, file.id)),
                  onPutBack: (file: CellFile) => fileAct(file, () => putBackPortalFile(api, file.id)),
                }
              : {}),
          }}
          addHeld={stopped}
          filesInOrder={filesAsk.filesCount}
          {...(filesAsk.madeToMeasure && addsFiles(filesAsk) ? { onMeasures: (picked: File[]) => addFiles(filesAsk, picked, true) } : {})}
          onClose={() => {
            setFilesFor(null)
            setUploads([])
          }}
        />
      ) : null}
    </div>
  )
}
