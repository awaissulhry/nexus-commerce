'use client'

/**
 * ISR v2 ST-3 — the Overview's bulk actions (boards S02, S02b, S02c; S14 refusals). The ticked rows (a family = its
 * sizes) get Adjust · Move · Reserve · More (Set reorder point, Pause selling) and Export ticked; on a phone the same
 * actions sit in the bottom bulk bar and every dialog is a bottom sheet.
 *
 *   Adjust    "Set the count" or "Add or remove", one of the same 10 reasons as one row, a note; the preview lists every
 *             row (now → after, available after, check). One press = ONE batch (POST /stock/adjust-locations) with its
 *             own Idempotency-Key, each row "after, if it is still now".
 *             As a write-off (`writeOff`, Stock › Insights › Slow movers, D3 A): the same dialog, batch, result and Undo;
 *             units to take off (never filled in), the write-off reasons only, the bin and the value at cost beside
 *             each row, and the warehouse picked by the person when a product sits in more than one.
 *   Move      to one of our own warehouses (Amazon FBA and Shopify are not destinations: Outbound › FBA), a quantity per
 *             row never above free; Move now (POST /stock/bulk-transfer) or Make a transfer (one transfer order).
 *   Reserve   why, units per row, until, order number (POST /stock/reserve per row, each with its own key).
 *   More      Set reorder point (the shelf's own; buying follows Replenishment › Rules) · Pause selling (POST /stock/pause).
 *   Result    saved / not saved (the server's words, a per-row fix: "Use 8 → 7", "Move 5 instead") / skipped; Retry the
 *             rows with no known outcome; Undo the saved rows (each put back only while it still shows the number left).
 *
 * Amazon FBA quantities are never a target: the rows are own warehouse shelves only.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Download, MoreHorizontal, RotateCcw, Undo2 } from 'lucide-react'
import { Banner, Field, Menu, Modal, SummaryTable, useToast } from '@/design-system/components'
import { StageBar } from '@/design-system/charts/stage-bar'
import { Button, Checkbox, Input, NumberStepper, Radio, SegmentedControl, Select, Tag } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { pauseOutcomeOf, type PauseResult } from '@/components/inventory/pauseOutcome'
import { centsWords, NO_MONEY } from '../../_lib/money'
import { BULK_PATHS, newRun, send } from './bulkApi'
import {
  CHECK_WORDS, CHOOSE_REASON, RESERVE_REASONS, WRITE_OFF_REASONS, adjustBody, adjustLines, adjustOutcome, adjustReason, adjustSummary, adjustWords,
  allFree, chosenShelves, costOf, expandTicked, fixableIds, keptReason, mergeResults, moveBody, moveCheck, moveLines, moveOutcome, overWords,
  parseAmount, parseWriteOff, pauseProductIds, pieceWay, plural, reasonGroups, reasonLabel, reasonMisfit, reorderHeld, reorderLines, reorderOutcome, reserveBody, reserveLines,
  reserveOutcome, resultCounts, resultLine, resultTitle, retryIds, signedUnits, tickedWords, toastWords, transferBody,
  transferOutcome, transferSource, typeHeld, pausedRows, undoBody, undoOutcome, undoable,
  type AdjustBody, type AdjustLine, type AdjustMode, type BulkTarget, type MoveLine, type PieceWay, type ReserveReason, type ResultRow, type WriteOffFacts,
} from './bulkModel'
import { UNDO_MS } from './countModel'
import type { ApiLocation, OverviewRow } from './overviewModel'
import s from './overview.module.css'

const OUTBOUND_FBA = '/fulfillment/outbound/fba'
const TRANSFERS = '/fulfillment/stock/transfers'
const RULES = '/fulfillment/replenishment/rules'

type Dialog = 'adjust' | 'move' | 'reserve' | 'reorder' | 'pause' | null
type ResultKind = 'adjust' | 'undo' | 'move' | 'transfer' | 'reserve' | 'reorder'

interface ResultState {
  kind: ResultKind
  title: string
  subtitle: string
  rows: ResultRow[]
  at: number
  /** The press whose outcome is unknown: Retry sends the same body with the same key. */
  again?: { slot: string; path: string; body: unknown; method: 'POST' | 'PATCH' }
  transferNumber?: string | null
}

export interface StockBulkProps {
  ticked: readonly OverviewRow[]
  sizesOf: (parentId: string) => readonly OverviewRow[] | undefined
  readSizes: (parentIds: readonly string[]) => Promise<void>
  locations: readonly ApiLocation[]
  /** Why the writes are held (no Adjust stock permission, access being checked); null = allowed. */
  held: string | null
  phone: boolean
  productHref: (sku: string) => string
  onExport: (rows: readonly OverviewRow[]) => void
  onWritten: () => void
  onClear: () => void
  /** Adjust is a write-off of these shelves (`ticked` is not read): opened with `openAdjust`. */
  writeOff?: { targets: BulkTarget[]; facts: (t: BulkTarget) => WriteOffFacts }
}

export interface StockBulk {
  /** The selection line: "7 rows ticked · 5 sizes of 1 product + 2 products". */
  words: ReactNode
  /** Adjust · Move · Reserve · More. */
  actions: ReactNode
  /** Export ticked · Clear (desktop toolbar's right side). */
  end: ReactNode
  dialogs: ReactNode
  openAdjust: () => void
}

const fmt = (n: number) => n.toLocaleString('en-GB')
const at = (ms: number) => new Date(ms).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
const STATE_TAG: Record<ResultRow['state'], { tone: 'success' | 'danger' | 'neutral' | 'warning'; word: string }> = {
  saved: { tone: 'success', word: 'Saved' }, notSaved: { tone: 'danger', word: 'Not saved' }, skipped: { tone: 'neutral', word: 'Skipped' }, unknown: { tone: 'warning', word: 'Not sure' },
}
const UNDO_TAG: Record<ResultRow['state'], { tone: 'success' | 'danger' | 'neutral' | 'warning'; word: string }> = {
  saved: { tone: 'success', word: 'Put back' }, notSaved: { tone: 'warning', word: 'Not put back' }, skipped: { tone: 'neutral', word: 'Skipped' }, unknown: { tone: 'warning', word: 'Not sure' },
}
const ORDER: Record<ResultRow['state'], number> = { notSaved: 0, unknown: 1, saved: 2, skipped: 3 }

export function useStockBulk(p: StockBulkProps): StockBulk {
  const { ticked, sizesOf, readSizes, locations, held, phone, productHref, onExport, onWritten, onClear, writeOff } = p
  const { toast } = useToast()
  const expansion = useMemo(() => expandTicked(ticked, sizesOf), [ticked, sizesOf])
  const targets = writeOff?.targets ?? expansion.targets
  const unreadKey = expansion.unread.join(',')
  const [tried, setTried] = useState('')
  // A ticked family reads its sizes at once: the line and every dialog list them (§6.2 #6).
  useEffect(() => {
    if (!unreadKey) return
    let live = true
    void readSizes(unreadKey.split(',')).finally(() => { if (live) setTried(unreadKey) })
    return () => { live = false }
  }, [unreadKey, readSizes])
  const reading = expansion.unread.length > 0 && tried !== unreadKey
  const unreadable = expansion.unread.length > 0 && tried === unreadKey

  const [dialog, setDialog] = useState<Dialog>(null)
  const [running, setRunning] = useState<string | null>(null)
  const [result, setResult] = useState<ResultState | null>(null)
  const [resultOpen, setResultOpen] = useState(false)
  const warehouses = useMemo(() => locations.filter((l) => l.type === 'WAREHOUSE'), [locations])

  const written = useCallback(() => {
    onWritten()
    const families = ticked.filter((r) => r.kind === 'parent').map((r) => r.productId)
    if (families.length) void readSizes(families)
  }, [onWritten, ticked, readSizes])

  const show = useCallback((r: ResultState) => { setResult(r); setResultOpen(true); setDialog(null) }, [])

  // ── Adjust ──
  const adjustWord = writeOff ? 'Write-off' : 'Adjust'
  const lastAdjust = useRef<{ mode: AdjustMode; lines: AdjustLine[]; reasonId: string; note: string; amount: number } | null>(null)
  const runAdjust = useCallback(async (lines: AdjustLine[], mode: AdjustMode, reasonId: string, note: string, amount: number) => {
    const body = adjustBody(lines, reasonId, note)
    const slot = `stock-bulk-adjust:${newRun()}`
    setRunning(`${writeOff ? 'Writing off' : 'Adjusting'} ${fmt(body.changes.length)} ${body.changes.length === 1 ? 'row' : 'rows'}…`)
    const answer = await send(slot, 'POST', BULK_PATHS.adjust, body)
    setRunning(null)
    const rows = adjustOutcome(lines, mode, answer.status, answer.body)
    lastAdjust.current = { mode, lines, reasonId, note, amount }
    const r = adjustReason(reasonId)
    const now = Date.now()
    show({
      kind: 'adjust', rows, at: now,
      title: resultTitle(adjustWord, resultCounts(rows)),
      subtitle: `${reasonLabel(r)} · ${mode === 'set' ? `set to ${amount}` : `${amount > 0 ? '+' : amount < 0 ? '−' : ''}${Math.abs(amount)} per row`} · ${at(now)} by you`,
      again: rows.some((x) => x.state === 'unknown') ? { slot, path: BULK_PATHS.adjust, body, method: 'POST' } : undefined,
    })
    written()
  }, [show, written, writeOff, adjustWord])

  // ── Move ──
  const lastMove = useRef<{ lines: MoveLine[]; qty: Record<string, number>; toId: string; toCode: string } | null>(null)
  const runMove = useCallback(async (lines: MoveLine[], qty: Record<string, number>, toId: string, toCode: string, how: 'now' | 'transfer') => {
    lastMove.current = { lines, qty, toId, toCode }
    const units = Object.entries(qty).filter(([id]) => lines.some((l) => l.offered && l.target.id === id)).reduce((sum, [, q]) => sum + q, 0)
    const now = Date.now()
    if (how === 'now') {
      const body = moveBody(lines, qty, toId)
      const slot = `stock-bulk-move:${newRun()}`
      setRunning(`Moving ${plural(units, 'unit')}…`)
      const answer = await send(slot, 'POST', BULK_PATHS.move, body)
      setRunning(null)
      const rows = moveOutcome(lines, qty, toCode, answer.status, answer.body)
      show({
        kind: 'move', rows, at: now, title: resultTitle('Move', resultCounts(rows), 'moved'),
        subtitle: `Move now → ${toCode} · ${at(now)} by you`,
        again: rows.some((x) => x.state === 'unknown') ? { slot, path: BULK_PATHS.move, body, method: 'POST' } : undefined,
      })
    } else {
      const source = transferSource(lines, qty)
      if (!('locationId' in source)) return
      const body = transferBody(lines, qty, source.locationId, toId)
      const slot = `stock-bulk-transfer:${newRun()}`
      setRunning('Making the transfer…')
      const answer = await send(slot, 'POST', BULK_PATHS.transferOrder, body)
      setRunning(null)
      const { rows, number } = transferOutcome(lines, qty, answer.status, answer.body)
      show({
        kind: 'transfer', rows, at: now, transferNumber: number,
        title: number ? `Transfer ${number} made` : resultTitle('Transfer', resultCounts(rows), 'on the transfer'),
        subtitle: `${source.code} → ${toCode} · ${at(now)} by you`,
        again: rows.some((x) => x.state === 'unknown') ? { slot, path: BULK_PATHS.transferOrder, body, method: 'POST' } : undefined,
      })
    }
    written()
  }, [show, written])

  // ── Reserve: one keyed write per row (the API has no bulk reserve) ──
  const lastReserve = useRef<{ run: string; units: number; bodies: Map<string, unknown>; targets: Map<string, BulkTarget> } | null>(null)
  const runReserve = useCallback(async (list: BulkTarget[], skipped: ResultRow[], units: number, reason: ReserveReason, orderId: string, untilMs: number | null, note: string) => {
    const run = newRun()
    const now = Date.now()
    const bodies = new Map<string, unknown>()
    const rows: ResultRow[] = [...skipped]
    setRunning(`Reserving on ${plural(list.length, 'row')}…`)
    for (const t of list) {
      const body = reserveBody(t, units, reason, orderId, untilMs, Date.now(), note)
      if (!body) { rows.push({ id: t.id, productId: t.productId, locationId: t.locationId, sku: t.sku, where: t.locationCode, state: 'notSaved', code: 'PAST_UNTIL', detail: 'The end time is in the past. Nothing was reserved.' }); continue }
      bodies.set(t.id, body)
      const answer = await send(`stock-bulk-reserve:${run}:${t.id}`, 'POST', BULK_PATHS.reserve, body)
      rows.push(reserveOutcome(t, units, answer.status, answer.body))
    }
    setRunning(null)
    lastReserve.current = { run, units, bodies, targets: new Map(list.map((t) => [t.id, t])) }
    show({ kind: 'reserve', rows, at: now, title: resultTitle('Reserve', resultCounts(rows), 'reserved'), subtitle: `${RESERVE_REASONS.find((r) => r.id === reason)?.label ?? reason} · ${units} per row · ${at(now)} by you` })
    written()
  }, [show, written])

  // ── Set reorder point: one write per stock level ──
  const lastReorder = useRef<{ value: number | null; targets: Map<string, BulkTarget> } | null>(null)
  const runReorder = useCallback(async (list: BulkTarget[], skipped: ResultRow[], value: number | null) => {
    const now = Date.now()
    const rows: ResultRow[] = [...skipped]
    setRunning(`Setting ${plural(list.length, 'reorder point')}…`)
    for (const t of list) {
      const answer = await send(`stock-bulk-reorder:${newRun()}`, 'PATCH', BULK_PATHS.level(t.levelId!), { reorderThreshold: value })
      rows.push(reorderOutcome(t, value, answer.status, answer.body))
    }
    setRunning(null)
    lastReorder.current = { value, targets: new Map(list.map((t) => [t.id, t])) }
    show({ kind: 'reorder', rows, at: now, title: resultTitle('Reorder point', resultCounts(rows), 'set'), subtitle: `${value == null ? 'The product’s own number' : `Reorder at ${value}`} · ${at(now)} by you` })
    written()
  }, [show, written])

  // ── Result: Retry, per-row fixes, Undo ──
  const undoSource = useRef<ResultRow[]>([])
  const retry = useCallback(async () => {
    if (!result) return
    const ids = new Set(retryIds(result.rows))
    if (!ids.size) return
    setRunning('Sending again…')
    let next: ResultRow[] = []
    if (result.again) {
      // The press's answer was lost: the same body with the same key (the server runs it once, or replays it).
      const answer = await send(result.again.slot, result.again.method, result.again.path, result.again.body)
      if (result.kind === 'adjust' && lastAdjust.current) next = adjustOutcome(lastAdjust.current.lines, lastAdjust.current.mode, answer.status, answer.body)
      else if (result.kind === 'move' && lastMove.current) next = moveOutcome(lastMove.current.lines, lastMove.current.qty, lastMove.current.toCode, answer.status, answer.body)
      else if (result.kind === 'transfer' && lastMove.current) next = transferOutcome(lastMove.current.lines, lastMove.current.qty, answer.status, answer.body).rows
      else if (result.kind === 'undo') next = undoOutcome(undoSource.current, answer.status, answer.body)
      next = next.filter((r) => r.state !== 'skipped')
    } else if (result.kind === 'adjust' && lastAdjust.current) {
      const lines = lastAdjust.current.lines.filter((l) => ids.has(l.target.id))
      const answer = await send(`stock-bulk-adjust:${newRun()}`, 'POST', BULK_PATHS.adjust, adjustBody(lines, lastAdjust.current.reasonId, lastAdjust.current.note))
      next = adjustOutcome(lines, lastAdjust.current.mode, answer.status, answer.body)
    } else if (result.kind === 'move' && lastMove.current) {
      const m = lastMove.current
      const lines = m.lines.filter((l) => ids.has(l.target.id))
      const answer = await send(`stock-bulk-move:${newRun()}`, 'POST', BULK_PATHS.move, moveBody(lines, m.qty, m.toId))
      next = moveOutcome(lines, m.qty, m.toCode, answer.status, answer.body)
    } else if (result.kind === 'reserve' && lastReserve.current) {
      const r = lastReserve.current
      for (const id of ids) {
        const t = r.targets.get(id)
        const body = r.bodies.get(id)
        if (!t || !body) continue
        const answer = await send(`stock-bulk-reserve:${r.run}:${id}`, 'POST', BULK_PATHS.reserve, body)
        next.push(reserveOutcome(t, r.units, answer.status, answer.body))
      }
    } else if (result.kind === 'reorder' && lastReorder.current) {
      const r = lastReorder.current
      for (const id of ids) {
        const t = r.targets.get(id)
        if (!t) continue
        const answer = await send(`stock-bulk-reorder:${newRun()}`, 'PATCH', BULK_PATHS.level(t.levelId!), { reorderThreshold: r.value })
        next.push(reorderOutcome(t, r.value, answer.status, answer.body))
      }
    }
    setRunning(null)
    const rows = mergeResults(result.rows, next)
    const still = rows.some((x) => x.state === 'unknown')
    setResult({ ...result, rows, title: resultTitle(result.title.split(':')[0], resultCounts(rows), result.kind === 'undo' ? 'put back' : 'saved'), again: still ? result.again : undefined })
    written()
  }, [result, written])

  const fix = useCallback(async (row: ResultRow) => {
    if (!result || !row.fix) return
    setRunning(`${row.fix.label}…`)
    let next: ResultRow[] = []
    if (row.fix.kind === 'adjust' && lastAdjust.current) {
      const line = lastAdjust.current.lines.find((l) => l.target.id === row.id)
      if (line) {
        const fixed: AdjustLine = { target: { ...line.target, onHand: row.fix.expected, free: Math.max(0, row.fix.expected - line.target.reserved) }, after: row.fix.value, availableAfter: row.fix.value - line.target.reserved, check: 'ok', send: true }
        const answer = await send(`stock-bulk-adjust:${newRun()}`, 'POST', BULK_PATHS.adjust, adjustBody([fixed], lastAdjust.current.reasonId, lastAdjust.current.note))
        next = adjustOutcome([fixed], 'set', answer.status, answer.body)
        lastAdjust.current = { ...lastAdjust.current, lines: lastAdjust.current.lines.map((l) => (l.target.id === row.id ? fixed : l)) }
      }
    } else if (row.fix.kind === 'move' && lastMove.current) {
      const m = lastMove.current
      const line = m.lines.find((l) => l.target.id === row.id)
      if (line) {
        const fixed: MoveLine = { ...line, target: { ...line.target, free: row.fix.quantity } }
        const qty = { ...m.qty, [row.id]: row.fix.quantity }
        const answer = await send(`stock-bulk-move:${newRun()}`, 'POST', BULK_PATHS.move, moveBody([fixed], qty, m.toId))
        next = moveOutcome([fixed], qty, m.toCode, answer.status, answer.body)
        lastMove.current = { ...m, qty, lines: m.lines.map((l) => (l.target.id === row.id ? fixed : l)) }
      }
    }
    setRunning(null)
    const rows = mergeResults(result.rows, next)
    setResult({ ...result, rows, title: resultTitle(result.title.split(':')[0], resultCounts(rows), result.kind === 'move' ? 'moved' : 'saved') })
    written()
  }, [result, written])

  const undo = useCallback(async (from: ResultState) => {
    const rows = undoable(from.rows)
    if (!rows.length) return
    undoSource.current = rows
    const body: AdjustBody = undoBody(rows)
    const slot = `stock-bulk-undo:${newRun()}`
    setRunning(`Putting back ${plural(rows.length, 'row')}…`)
    const answer = await send(slot, 'POST', BULK_PATHS.adjust, body)
    setRunning(null)
    const out = undoOutcome(rows, answer.status, answer.body)
    const c = resultCounts(out)
    show({
      kind: 'undo', rows: out, at: Date.now(),
      title: resultTitle('Undo', c, 'put back'), subtitle: 'Each row is put back only while it still shows the number you left.',
      again: out.some((x) => x.state === 'unknown') ? { slot, path: BULK_PATHS.adjust, body, method: 'POST' } : undefined,
    })
    written()
  }, [show, written])

  // ── Pause selling (the old bulk bar): one write for the press, Undo in its answer ──
  const runPause = useCallback(async (productIds: string[]) => {
    setRunning(`Pausing ${plural(productIds.length, 'product')}…`)
    const answer = await send(`stock-bulk-pause:${newRun()}`, 'POST', BULK_PATHS.pause, { productIds })
    setRunning(null)
    setDialog(null)
    const b = (answer.body ?? {}) as Partial<PauseResult> & { ok?: boolean; error?: string }
    if (answer.status >= 200 && answer.status < 300 && b.ok !== false && Array.isArray(b.failed)) {
      const outcome = pauseOutcomeOf(b as PauseResult)
      const words = outcome.message.replace(/^[✓✗] /, '')
      const back = pausedRows(b.levels)
      toast(
        back.length === 0 ? words : (
          <span className={s.headerEnd}>
            {words}
            <Button size="sm" variant="quiet" onClick={() => void undo({ kind: 'adjust', title: '', subtitle: '', rows: back, at: Date.now() })}>Undo</Button>
          </span>
        ),
        outcome.tone === 'error' ? 'danger' : 'success', { duration: back.length === 0 ? 12_000 : UNDO_MS },
      )
    } else if (answer.status === 0 || answer.status >= 500) {
      toast('Pause did not answer: some stock may have changed. The numbers are read again.', 'danger', { duration: 12_000 })
    } else {
      toast(`Nothing was paused: ${b.error ?? `HTTP ${answer.status}`}`, 'danger', { duration: 12_000 })
    }
    written()
  }, [toast, undo, written])

  const closeResult = useCallback(() => {
    setResultOpen(false)
    if (!result || result.kind !== 'adjust') return
    const left = UNDO_MS - (Date.now() - result.at)
    const c = resultCounts(result.rows)
    if (left < 2_000 || (c.notSaved === 0 && c.unknown === 0 && undoable(result.rows).length === 0)) return
    const r = result
    toast(
      <span className={s.headerEnd}>
        {toastWords(c)}
        {(c.notSaved > 0 || c.unknown > 0) && <Button size="sm" variant="quiet" onClick={() => setResultOpen(true)}>See why</Button>}
        {undoable(r.rows).length > 0 && <Button size="sm" variant="quiet" onClick={() => void undo(r)}>Undo ({Math.round(left / 1000)} s)</Button>}
      </span>,
      c.notSaved > 0 || c.unknown > 0 ? 'warning' : 'success',
      { duration: left },
    )
  }, [result, toast, undo])

  // ── The bar ──
  const none = targets.length === 0
  const heldAll = held ?? (reading ? 'Reading the sizes of the ticked families…' : unreadable ? 'The sizes of a ticked family could not be read: open it, or untick it.' : none ? (expansion.noShelf.length ? 'The ticked rows are not on an own warehouse shelf.' : 'Tick rows first.') : null)
  const open = (d: Dialog) => () => setDialog(d)
  const pauseHeld = held ?? (expansion.productIds.length ? null : 'Tick rows first.')
  const moreItems = [
    { id: 'reorder', label: 'Set reorder point…', disabled: !!heldAll, description: heldAll ?? undefined, onSelect: open('reorder') },
    { id: 'pause', label: 'Pause selling…', disabled: !!pauseHeld, description: pauseHeld ?? undefined, onSelect: open('pause') },
  ]
  const act = phone ? s.phoneAct : undefined
  const buttons = (
    <>
      <Button className={act} size={phone ? undefined : 'sm'} touch={phone} variant={phone ? 'primary' : 'secondary'} heldReason={heldAll} onClick={open('adjust')}>Adjust</Button>
      <Button className={act} size={phone ? undefined : 'sm'} touch={phone} heldReason={heldAll ?? (warehouses.length < 2 ? 'Only one own warehouse: there is nowhere to move to.' : null)} onClick={open('move')}>Move</Button>
      <Button className={act} size={phone ? undefined : 'sm'} touch={phone} heldReason={heldAll} onClick={open('reserve')}>Reserve</Button>
      <Menu
        touch={phone}
        label={phone ? <MoreHorizontal size={16} aria-hidden /> : 'More'}
        align="right"
        triggerProps={{ className: phone ? 'nds-btn touch' : 'nds-btn sm', 'aria-label': 'More bulk actions' }}
        items={moreItems}
      />
    </>
  )
  // On a small phone (360) three equal parts cut "Reserve": there each button takes the room of its own word.
  const actions = phone ? <span className={s.phoneActs}>{buttons}</span> : buttons
  const tickedRows = useMemo(() => {
    const ids = new Set(targets.map((t) => t.id))
    const shown = ticked.filter((r) => ids.has(r.id))
    const fromFamilies = ticked.filter((r) => r.kind === 'parent').flatMap((r) => (sizesOf(r.productId) ?? []).filter((x) => ids.has(x.id) && !shown.includes(x)))
    return [...shown, ...fromFamilies]
  }, [targets, ticked, sizesOf])
  // One box: where it does not fit beside the buttons (a tablet), both go to the next line together.
  const end = (
    <span className={s.bulkEnd}>
      <Button size="sm" onClick={() => onExport(tickedRows)} heldReason={tickedRows.length ? null : 'No own-shelf rows ticked'}><Download size={13} aria-hidden /> Export ticked</Button>
      <Button size="sm" variant="quiet" onClick={onClear}>Clear</Button>
    </span>
  )
  const words = (
    <span>
      <b>{fmt(ticked.length)}</b> ticked{reading ? ' · reading the sizes…' : ` · ${tickedWords(expansion)}`}
      {unreadable && <> · sizes of {fmt(expansion.unread.length)} {expansion.unread.length === 1 ? 'family' : 'families'} not read</>}
      {expansion.noShelf.length > 0 && <> · {fmt(expansion.noShelf.length)} not on an own shelf</>}
    </span>
  )

  const dialogs = (
    <>
      {dialog === 'adjust' && <AdjustDialog targets={targets} phone={phone} running={running} writeOff={writeOff?.facts} onClose={() => setDialog(null)} onRun={runAdjust} />}
      {dialog === 'move' && <MoveDialog targets={targets} warehouses={warehouses} phone={phone} running={running} onClose={() => setDialog(null)} onRun={runMove} />}
      {dialog === 'reserve' && <ReserveDialog targets={targets} phone={phone} running={running} onClose={() => setDialog(null)} onRun={runReserve} />}
      {dialog === 'reorder' && <ReorderDialog targets={targets} phone={phone} running={running} onClose={() => setDialog(null)} onRun={runReorder} />}
      {dialog === 'pause' && <PauseDialog productIds={pauseProductIds(expansion)} phone={phone} running={running} onClose={() => setDialog(null)} onRun={runPause} />}
      {result && (
        <ResultDialog
          open={resultOpen}
          result={result}
          phone={phone}
          running={running}
          held={held}
          productHref={productHref}
          onClose={closeResult}
          onRetry={() => void retry()}
          onFix={(row) => void fix(row)}
          onUndo={() => void undo(result)}
        />
      )}
    </>
  )

  return { words, actions, end, dialogs, openAdjust: open('adjust') }
}

// ── Dialog parts ────────────────────────────────────────────────────────────────────────────────────────────────────

interface DialogBase { phone: boolean; running: string | null; onClose: () => void }

const mono = (text: string) => <span className={s.mono}>{text}</span>

function Foot({ summary, children }: { summary: ReactNode; children: ReactNode }) {
  return (
    <>
      <span className={s.bulkFootWords}>{summary}</span>
      <span className={`grow ${s.bulkFootGap}`} />
      {children}
    </>
  )
}

function Running({ words }: { words: string | null }) {
  return words ? <Banner tone="info" title={words}>Each row is checked on the server; the answer lists every row.</Banner> : null
}

function AdjustDialog({ targets: offered, phone, running, writeOff, onClose, onRun }: DialogBase & {
  targets: BulkTarget[]
  /** The dialog is a write-off: what it shows beside each shelf. */
  writeOff?: (t: BulkTarget) => WriteOffFacts
  onRun: (lines: AdjustLine[], mode: AdjustMode, reasonId: string, note: string, amount: number) => Promise<void>
}) {
  const [mode, setMode] = useState<AdjustMode>('delta')
  // Never filled in: with "−1" in it, one press took a piece from every ticked size.
  const [text, setText] = useState('')
  // Never filled in either: "Damage" stood there, also over a number that brings pieces in.
  const [reasonId, setReasonId] = useState('')
  const [chosenFor, setChosenFor] = useState<PieceWay>(null)
  const [note, setNote] = useState('')
  const [skipUnder, setSkipUnder] = useState(true)
  const [showRows, setShowRows] = useState(!phone || !!writeOff)
  const [picked, setPicked] = useState<Record<string, string>>({})
  const shelves = chosenShelves(offered, picked)
  const targets = writeOff ? shelves.chosen : offered
  const unpicked = writeOff ? shelves.unpicked : []
  const amount = writeOff ? parseWriteOff(text) : parseAmount(text, mode)
  const way: PieceWay = writeOff ? null : pieceWay(mode, amount)
  const readAs = (nextMode: AdjustMode, nextText: string) => {
    setMode(nextMode)
    setText(nextText)
    if (!writeOff) setReasonId(keptReason(reasonId, chosenFor, pieceWay(nextMode, parseAmount(nextText, nextMode))))
  }
  const lines = adjustLines(targets, mode, amount, skipUnder)
  const sum = adjustSummary(lines)
  const under = lines.filter((l) => l.check === 'underReserved')
  const fam = new Set(targets.map((t) => t.productId)).size
  const pickWords = unpicked.length ? `Pick the warehouse for ${unpicked[0]}${unpicked.length > 1 ? ` and ${unpicked.length - 1} more` : ''}.` : null
  const typeWords = writeOff ? 'Type the units to write off: a whole number of 1 or more.' : typeHeld(text, amount, mode)
  const misfit = reasonMisfit(lines, reasonId)
  const held = running ? 'Sending…' : pickWords ?? (amount == null ? typeWords : sum.change === 0 ? 'No row changes.' : !reasonId ? CHOOSE_REASON : misfit)
  const cents = writeOff ? costOf(lines.filter((l) => l.send), writeOff) : null
  const checkOf = (l: AdjustLine) => (
    <Tag key="c" tone={l.check === 'ok' ? 'success' : l.check === 'underReserved' ? 'warning' : 'neutral'}>
      {l.check === 'underReserved' ? (l.send ? 'Under reserved · sent: the server refuses it' : 'Under reserved · skipped') : CHECK_WORDS[l.check]}
    </Tag>
  )
  const table = writeOff ? (
    <SummaryTable
      label="Rows and what is written off"
      columns={['Row', 'Warehouse · bin', 'On hand now → after', 'Available after', 'Value at cost', 'Check']}
      align={[undefined, undefined, 'right', 'right', 'right', 'left']}
      widths={['20%', '22%', '14%', '11%', '11%', undefined]}
      stackOnPhone
      rows={shelves.groups.map((g) => {
        const l = lines.find((x) => x.target.productId === g[0].productId)
        const value = l?.send ? costOf([l], writeOff) : null
        return {
          id: g[0].productId,
          cells: [
            mono(g[0].sku),
            <span key="w" className={s.writeOffWhere}>
              {g.length === 1 ? g[0].locationCode : (
                <Select size={phone ? 'md' : 'sm'} touch={phone} aria-label={`Warehouse for ${g[0].sku}`} value={l?.target.id ?? ''} onChange={(e) => setPicked((m) => ({ ...m, [g[0].productId]: e.target.value }))}>
                  <option value="" disabled>Pick the warehouse</option>
                  {g.map((t) => <option key={t.id} value={t.id}>{t.locationCode} · {t.onHand} on hand</option>)}
                </Select>
              )}
              {l && <span className="nds-summary-sub">{writeOff(l.target).bins}</span>}
            </span>,
            l ? <span key="n" className={s.tabular}>{l.target.onHand} → <b>{amount == null ? '—' : l.check === 'belowZero' ? 'below 0' : l.after}</b></span> : '—',
            l && amount != null && l.check !== 'belowZero' ? <span key="a" className={l.availableAfter < 0 ? s.zero : s.tabular}>{l.availableAfter}</span> : l ? `${l.target.free} free now` : '—',
            value == null ? <span key="v" title={l && writeOff(l.target).unitCostCents == null ? 'No unit cost known' : undefined}>{NO_MONEY}</span> : <span key="v" className={s.tabular}>{centsWords(value)}</span>,
            !l ? <Tag key="c" tone="warning">Pick the warehouse</Tag> : amount == null ? <Tag key="c" tone="neutral">Type the units</Tag> : checkOf(l),
          ],
        }
      })}
    />
  ) : (
    <SummaryTable
      label="Rows and what changes"
      columns={['Row', 'Location', 'On hand now → after', 'Available after', 'Check']}
      align={[undefined, undefined, 'right', 'right', 'left']}
      widths={['30%', '16%', '20%', '14%', undefined]}
      stackOnPhone
      rows={lines.map((l) => ({
        id: l.target.id,
        cells: [
          mono(l.target.sku),
          l.target.locationCode,
          <span key="n" className={s.tabular}>{l.target.onHand} → <b>{amount == null ? '—' : l.after}</b></span>,
          <span key="a" className={l.availableAfter < 0 ? s.zero : s.tabular}>{l.check === 'belowZero' ? '—' : l.availableAfter}</span>,
          amount == null ? <Tag key="c" tone="neutral">Type the pieces</Tag> : checkOf(l),
        ],
      }))}
    />
  )
  const rowCount = writeOff ? shelves.groups.length : targets.length
  const reasons = writeOff ? [{ label: 'Write-off', reasons: WRITE_OFF_REASONS }] : reasonGroups(way)
  return (
    <Modal
      open
      sheet
      size={phone ? 'md' : 'xl'}
      onClose={onClose}
      closeHeld={running ? 'The change is being sent.' : null}
      busy={!!running}
      title={writeOff ? `Write off ${rowCount === 1 ? offered[0]?.sku ?? '' : `units of ${fmt(rowCount)} products`}` : `Adjust ${fmt(targets.length)} ticked ${targets.length === 1 ? 'row' : 'rows'}`}
      subtitle={writeOff ? 'The units leave the own shelf for good. The same Adjust as on Overview, with a write-off reason.' : 'Write-off, adjustment or count — the same 10 reasons as one row'}
      footer={(
        <Foot summary={!writeOff ? adjustWords(lines, amount) : amount == null ? 'No units typed yet' : <><b>{fmt(sum.change)}</b> {sum.change === 1 ? 'row changes' : 'rows change'} · {fmt(sum.skipped)} skipped · {signedUnits(sum.units)}{sum.change > 0 ? ` · ${cents == null ? 'value not known' : `${centsWords(cents)} at cost`}` : ''}</>}>
          {phone
            ? <Button touch onClick={() => setShowRows((v) => !v)}>{showRows ? 'Hide the rows' : (rowCount === 1 ? 'Show the row' : `Show the ${fmt(rowCount)} rows`)}</Button>
            : <Button onClick={onClose} heldReason={running ? 'The change is being sent.' : null}>Cancel</Button>}
          <Button variant="primary" touch={phone} heldReason={held} onClick={() => amount != null && void onRun(lines, mode, reasonId, note, amount)}>
            {writeOff ? (sum.change ? `Write off ${plural(-sum.units, 'unit')}` : 'Write off') : sum.change ? `Adjust ${fmt(sum.change)} ${sum.change === 1 ? 'row' : 'rows'}` : 'Adjust'}
          </Button>
        </Foot>
      )}
    >
      <div className={s.bulkBody}>
        <Running words={running} />
        {!writeOff && (
          <SegmentedControl
            ariaLabel="How the number is read"
            size={phone ? 'md' : 'sm'}
            options={[{ value: 'set', label: 'Set the count' }, { value: 'delta', label: 'Add or remove' }]}
            value={mode}
            onChange={(v) => readAs(v as AdjustMode, '')}
          />
        )}
        <div className={s.bulkFields}>
          <Field label={writeOff ? (rowCount === 1 ? 'Units to write off' : 'Units to write off per row') : mode === 'set' ? 'Count per row' : 'Pieces per row'} hint={writeOff ? 'These units are taken off the shelf' : mode === 'set' ? 'The number on the shelf after a stock-take' : '− removes, + adds'}>
            <Input size={phone ? 'md' : 'sm'} touch={phone} inputMode="numeric" suffix="u" value={text} onChange={(e) => readAs(mode, e.target.value)} data-autofocus />
          </Field>
          <Field label="Reason" error={misfit ?? undefined}>
            <Select size={phone ? 'md' : 'sm'} touch={phone} value={reasonId} onChange={(e) => { setReasonId(e.target.value); setChosenFor(way) }}>
              <option value="" disabled>{CHOOSE_REASON}</option>
              {reasons.map((g) => (
                <optgroup key={g.label} label={g.label}>
                  {g.reasons.map((r) => <option key={r.id} value={r.id}>{reasonLabel(r)}{r.fiscal ? ' (Italian fiscal)' : ''}</option>)}
                </optgroup>
              ))}
            </Select>
          </Field>
          {!phone && (
            <Field label="Note">
              <Input size="sm" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Water damage, shelf A-03" />
            </Field>
          )}
        </div>
        {!phone && !writeOff && (
          <p className={s.bulkNote}>
            <b>Each ticked row changes once, at its own location.</b>{fam < targets.length ? ' A ticked family counts as its sizes (all listed).' : ''} Amazon FBA levels of these products are never changed.
          </p>
        )}
        {writeOff && (
          <p className={s.bulkNote}>
            Reserved units (for orders and on hold) stay. Amazon FBA units are never changed. A written-off product leaves this list: its last movement is today.
          </p>
        )}
        {showRows && table}
        {under.length > 0 && (
          <Checkbox
            checked={skipUnder}
            onChange={(e) => setSkipUnder(e.target.checked)}
            label={`Skip rows that would go under what is reserved (${under.length} ${under.length === 1 ? 'row' : 'rows'}: ${under.map((l) => l.target.sku).slice(0, 3).join(', ')}${under.length > 3 ? ' …' : ''})`}
          />
        )}
        {!phone && <p className={s.bulkNote}>Each row is sent as &ldquo;after, if it is still now&rdquo; (compare-and-swap) in one keyed request; a row that moved meanwhile is not changed and is listed in the result.</p>}
      </div>
    </Modal>
  )
}

function MoveDialog({ targets, warehouses, phone, running, onClose, onRun }: DialogBase & {
  targets: BulkTarget[]
  warehouses: readonly ApiLocation[]
  onRun: (lines: MoveLine[], qty: Record<string, number>, toId: string, toCode: string, how: 'now' | 'transfer') => Promise<void>
}) {
  // Nothing is filled in: it opened with a warehouse and with every free piece of every ticked size, one press away from leaving.
  const [toId, setToId] = useState('')
  const to = warehouses.find((w) => w.id === toId) ?? null
  const lines = moveLines(targets, to?.id ?? null, to?.code ?? null)
  const [qty, setQty] = useState<Record<string, number>>({})
  const [how, setHow] = useState<'now' | 'transfer'>('now')
  const check = moveCheck(lines, qty, to?.id ?? null)
  const source = transferSource(lines, qty)
  const fromCodes = [...new Set(targets.map((t) => t.locationCode))]
  const held = running ? 'Sending…' : !to ? 'Choose where to' : check.over.length ? `${check.over.length} ${check.over.length === 1 ? 'row asks' : 'rows ask'} for more than is free.` : check.invalid.length ? 'A quantity is not a whole number.' : check.rows === 0 ? 'Type how many pieces' : how === 'transfer' && !('locationId' in source) ? source.why : null
  return (
    <Modal
      open
      sheet
      size={phone ? 'md' : 'xl'}
      onClose={onClose}
      closeHeld={running ? 'The move is being sent.' : null}
      busy={!!running}
      title={`Move ${fmt(targets.length)} ticked ${targets.length === 1 ? 'row' : 'rows'}`}
      subtitle="Between our own warehouses"
      footer={(
        <Foot summary={check.over.length ? `${check.over.length} ${check.over.length === 1 ? 'row asks' : 'rows ask'} for more than is free` : check.rows === 0 ? 'Nothing typed yet' : <><b>{fmt(check.units)}</b> {check.units === 1 ? 'unit' : 'units'} in {plural(check.rows, 'row')} · {fromCodes.join(', ')} → {to?.code ?? '—'}</>}>
          {!phone && <Button onClick={onClose} heldReason={running ? 'The move is being sent.' : null}>Cancel</Button>}
          <Button variant="primary" touch={phone} heldReason={held} onClick={() => to && void onRun(lines, qty, to.id, to.code, how)}>
            {how === 'transfer' ? (check.rows === 0 ? 'Make a transfer' : `Make a transfer of ${plural(check.units, 'unit')}`) : check.over.length ? 'Move units' : check.rows === 0 ? 'Move' : `Move ${plural(check.units, 'unit')}`}
          </Button>
        </Foot>
      )}
    >
      <div className={s.bulkBody}>
        <Running words={running} />
        <div className={s.bulkFields}>
          <Field label="From, where each row stands"><Input size={phone ? 'md' : 'sm'} touch={phone} readOnly value={fromCodes.join(', ')} /></Field>
          <Field label="To" hint={<>Amazon FBA and Shopify locations are not destinations. Send stock to Amazon from <Link href={OUTBOUND_FBA} className={s.apartLink}>Outbound › FBA</Link>.</>}>
            <Select size={phone ? 'md' : 'sm'} touch={phone} value={toId} onChange={(e) => setToId(e.target.value)} data-autofocus>
              <option value="" disabled>Choose where to</option>
              {warehouses.map((w) => {
                const here = targets.every((t) => t.locationId === w.id)
                return <option key={w.id} value={w.id} disabled={here}>{w.code}{here ? ' · the rows are here' : ' · own warehouse'}</option>
              })}
            </Select>
          </Field>
        </div>
        <div className={s.bulkRadios} role="radiogroup" aria-label="How">
          <Radio name="move-how" checked={how === 'now'} onChange={() => setHow('now')} label={<><b>Move now</b> — both warehouses change at once (written as a received transfer)</>} />
          <Radio
            name="move-how"
            checked={how === 'transfer'}
            onChange={() => setHow('transfer')}
            label={<><b>Make a transfer</b> — a draft in <Link href={TRANSFERS} className={s.apartLink}>Transfers</Link>; nothing moves until it ships, then it is in transit until {to?.code ?? 'the destination'} receives it</>}
          />
        </div>
        <div className={s.moveFill}>
          <span className={s.bulkNote}><b>Reserved units never move.</b> The most you can move is what is free (on hand − reserved). A row with 0 free is not offered.</span>
          <Button size={phone ? undefined : 'sm'} touch={phone} heldReason={lines.some((l) => l.offered) ? null : 'No ticked row has a free unit'} onClick={() => setQty(allFree(lines))}>Fill in all that is free</Button>
        </div>
        <SummaryTable
          label="Rows and how many move"
          density="roomy"
          stackOnPhone
          columns={['Row', 'On hand', 'Reserved', 'Free to move', 'Move', 'After']}
          align={[undefined, 'right', 'right', 'right', 'left', 'right']}
          widths={['26%', '10%', '10%', '12%', '24%', undefined]}
          rows={lines.map((l) => {
            const q = qty[l.target.id] ?? 0
            const over = l.offered && q > l.target.free
            return {
              id: l.target.id,
              cells: [
                <span key="r">{mono(l.target.sku)} <span className="nds-summary-sub">{l.target.locationCode}</span></span>,
                l.target.onHand, l.target.reserved, l.target.free,
                l.offered ? (
                  <span key="q" className={s.moveQty}>
                    <NumberStepper
                      size={phone ? 'md' : 'sm'}
                      value={q}
                      min={0}
                      onChange={(n) => setQty((m) => ({ ...m, [l.target.id]: n }))}
                      aria-label={`Units to move for ${l.target.sku}`}
                      aria-invalid={over || undefined}
                      decrementLabel={`One fewer for ${l.target.sku}`}
                      incrementLabel={`One more for ${l.target.sku}`}
                    />
                    {over && <span className={s.overWords} role="alert">{overWords(l.target)}</span>}
                  </span>
                ) : <span key="w" className="nds-summary-sub">{l.why}</span>,
                l.offered && !over && q > 0 ? <span key="a" className={s.tabular}>{l.target.onHand} → <b>{l.target.onHand - q}</b>{to && <span className="nds-summary-sub">{to.code} +{fmt(q)}</span>}</span> : '—',
              ],
            }
          })}
        />
      </div>
    </Modal>
  )
}

function ReserveDialog({ targets, phone, running, onClose, onRun }: DialogBase & {
  targets: BulkTarget[]
  onRun: (list: BulkTarget[], skipped: ResultRow[], units: number, reason: ReserveReason, orderId: string, untilMs: number | null, note: string) => Promise<void>
}) {
  const [reason, setReason] = useState<ReserveReason>('MANUAL_HOLD')
  // Starts at 0: nobody asked for one piece of every ticked size.
  const [units, setUnits] = useState<number>(0)
  const [until, setUntil] = useState('')
  const [orderId, setOrderId] = useState('')
  const [note, setNote] = useState('')
  const lines = reserveLines(targets, units)
  const sending = lines.filter((l) => l.send)
  const untilMs = until ? Date.parse(until) : null
  const past = untilMs != null && (!Number.isFinite(untilMs) || untilMs <= Date.now())
  const held = running ? 'Sending…' : units <= 0 ? 'Type how many pieces' : sending.length === 0 ? 'No row has that many units free.' : past ? 'The end time is in the past.' : reason === 'PENDING_ORDER' && !orderId.trim() ? 'Type the order number.' : null
  const skipped: ResultRow[] = lines.filter((l) => !l.send).map((l) => ({ id: l.target.id, productId: l.target.productId, locationId: l.target.locationId, sku: l.target.sku, where: l.target.locationCode, state: 'skipped', detail: l.why ?? 'Skipped' }))
  return (
    <Modal
      open
      sheet
      size="md"
      onClose={onClose}
      closeHeld={running ? 'The reserve is being sent.' : null}
      busy={!!running}
      title={`Reserve units on ${fmt(targets.length)} ticked ${targets.length === 1 ? 'row' : 'rows'}`}
      footer={(
        <Foot summary={units <= 0 ? 'No units typed yet' : `${plural(sending.length, 'row')} · ${plural(sending.length * units, 'unit')}${skipped.length ? ` · ${fmt(skipped.length)} skipped: fewer free` : ''}`}>
          {!phone && <Button onClick={onClose} heldReason={running ? 'The reserve is being sent.' : null}>Cancel</Button>}
          <Button variant="primary" touch={phone} heldReason={held} onClick={() => void onRun(sending.map((l) => l.target), skipped, units, reason, orderId, untilMs, note)}>
            {units <= 0 ? 'Reserve' : `Reserve ${fmt(sending.length * units)} ${sending.length * units === 1 ? 'unit' : 'units'}`}
          </Button>
        </Foot>
      )}
    >
      <div className={s.bulkBody}>
        <Running words={running} />
        <div className={s.bulkFields}>
          <Field label="Why">
            <Select size={phone ? 'md' : 'sm'} touch={phone} value={reason} onChange={(e) => setReason(e.target.value as ReserveReason)}>
              {RESERVE_REASONS.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
            </Select>
          </Field>
          <Field label="Units per row">
            <NumberStepper className={s.stepper} size={phone ? 'md' : 'sm'} value={units} min={0} onChange={setUnits} suffix="u" data-autofocus />
          </Field>
        </div>
        <Field label="Until" hint="Empty = until released" error={past ? 'The end time is in the past.' : undefined}>
          <Input size={phone ? 'md' : 'sm'} touch={phone} type="datetime-local" value={until} onChange={(e) => setUntil(e.target.value)} />
        </Field>
        <Field label="Order number (for an order)">
          <Input size={phone ? 'md' : 'sm'} touch={phone} value={orderId} onChange={(e) => setOrderId(e.target.value)} placeholder="e.g. 402-8812345-1102231" />
        </Field>
        <Field label="Note" hint="Kept with each reservation. Stock › Reserved shows it.">
          <Input size={phone ? 'md' : 'sm'} touch={phone} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. For the fair in March" />
        </Field>
        <p className={s.bulkNote}>Reserved units stay on the shelf but the channels stop selling them. Release them from Reserved or the product window.</p>
      </div>
    </Modal>
  )
}

function ReorderDialog({ targets, phone, running, onClose, onRun }: DialogBase & {
  targets: BulkTarget[]
  onRun: (list: BulkTarget[], skipped: ResultRow[], value: number | null) => Promise<void>
}) {
  const [text, setText] = useState('')
  const [own, setOwn] = useState(false)
  const value = own ? null : parseAmount(text, 'set')
  const wait = reorderHeld(text, own)
  const bad = !!wait && text.trim() !== ''
  const lines = reorderLines(targets, value)
  const sending = wait ? [] : lines.filter((l) => l.send)
  const already = lines.length - sending.length
  const held = running ? 'Sending…' : wait ?? (sending.length === 0 ? 'Every row already has this number.' : null)
  const skipped: ResultRow[] = lines.filter((l) => !l.send).map((l) => ({ id: l.target.id, productId: l.target.productId, locationId: l.target.locationId, sku: l.target.sku, where: l.target.locationCode, state: 'skipped', detail: l.why ?? 'Skipped' }))
  return (
    <Modal
      open
      sheet
      size="sm"
      onClose={onClose}
      closeHeld={running ? 'The change is being sent.' : null}
      busy={!!running}
      title="Set reorder point"
      footer={(
        <Foot summary={wait ? `${plural(lines.length, 'row')} · ${bad ? 'no number yet' : 'nothing typed yet'}` : `${plural(lines.length, 'row')} · ${plural(sending.length, 'change')}${already ? `, ${fmt(already)} already there` : ''}.`}>
          {!phone && <Button onClick={onClose} heldReason={running ? 'The change is being sent.' : null}>Cancel</Button>}
          <Button variant="primary" touch={phone} heldReason={held} onClick={() => void onRun(sending.map((l) => l.target), skipped, value)}>{wait ? 'Set' : `Set on ${fmt(sending.length)} ${sending.length === 1 ? 'row' : 'rows'}`}</Button>
        </Foot>
      )}
    >
      <div className={s.bulkBody}>
        <Running words={running} />
        <Field label="Reorder at (units)" error={bad ? wait : undefined}>
          <Input size={phone ? 'md' : 'sm'} touch={phone} inputMode="numeric" suffix="u" disabled={own} value={text} onChange={(e) => setText(e.target.value)} data-autofocus />
        </Field>
        <Checkbox checked={own} onChange={(e) => { setOwn(e.target.checked); setText('') }} label="Use the product’s own number" />
        <Banner tone="info" title="The number of the Stock pages">
          At or under it the shelf is marked on the Stock pages. What Nexus says to buy follows the reorder settings in <Link href={RULES} className={s.apartLink}>Replenishment › Rules</Link>.
        </Banner>
      </div>
    </Modal>
  )
}

function PauseDialog({ productIds, phone, running, onClose, onRun }: DialogBase & { productIds: string[]; onRun: (ids: string[]) => Promise<void> }) {
  return (
    <Modal
      open
      sheet
      size="sm"
      onClose={onClose}
      closeHeld={running ? 'Pause is being sent.' : null}
      busy={!!running}
      title={`Pause selling ${fmt(productIds.length)} ${productIds.length === 1 ? 'product' : 'products'}`}
      footer={(
        <Foot summary="One recorded movement per stock level">
          {!phone && <Button onClick={onClose} heldReason={running ? 'Pause is being sent.' : null}>Cancel</Button>}
          <Button variant="danger" touch={phone} heldReason={running ? 'Sending…' : null} onClick={() => void onRun(productIds)}>Pause selling</Button>
        </Foot>
      )}
    >
      <div className={s.bulkBody}>
        <Running words={running} />
        <p className={s.bulkNote}>
          Own-warehouse stock of these products (a family: every size) drops to its reserved count, so nothing is left to
          sell; listings that follow stock then show 0. Reserved units stay. Amazon FBA units are never changed.
        </p>
        <p className={s.bulkNote}>To sell again, press Undo in the answer. After that, count the stock back (Adjust or the count in the row).</p>
      </div>
    </Modal>
  )
}

function ResultDialog({ open, result, phone, running, held, productHref, onClose, onRetry, onFix, onUndo }: {
  open: boolean
  result: ResultState
  phone: boolean
  running: string | null
  held: string | null
  productHref: (sku: string) => string
  onClose: () => void
  onRetry: () => void
  onFix: (row: ResultRow) => void
  onUndo: () => void
}) {
  const isUndo = result.kind === 'undo'
  const c = resultCounts(result.rows)
  const tags = isUndo ? UNDO_TAG : STATE_TAG
  const retrying = retryIds(result.rows)
  const fixes = new Set(fixableIds(result.rows))
  const canUndo = (result.kind === 'adjust') && undoable(result.rows).length > 0
  const rows = [...result.rows].sort((a, b) => ORDER[a.state] - ORDER[b.state])
  const firstNot = rows.find((r) => r.state === 'notSaved')
  const busy = running ? 'Sending…' : held
  const savedWord = isUndo ? 'put back' : result.kind === 'move' ? 'moved' : 'saved'
  const notWord = isUndo ? 'not put back' : result.kind === 'move' ? 'not moved' : 'not saved'
  return (
    <Modal
      open={open}
      sheet
      size={phone ? 'md' : isUndo ? 'lg' : 'xl'}
      onClose={onClose}
      closeHeld={running ? 'Rows are being sent.' : null}
      busy={!!running}
      title={result.title}
      subtitle={result.subtitle}
      footer={(
        <>
          {canUndo && <Button touch={phone} heldReason={busy} onClick={onUndo}><Undo2 size={14} aria-hidden /> {`Undo the ${undoable(result.rows).length} saved`}</Button>}
          {isUndo && firstNot && <Button touch={phone} asChild><Link href={productHref(firstNot.sku)}>{`Open ${firstNot.sku}`}</Link></Button>}
          {result.kind === 'transfer' && result.transferNumber && (
            <Button touch={phone} asChild><Link href={`${TRANSFERS}?transfer=${encodeURIComponent(result.transferNumber)}`}>{`Open ${result.transferNumber} in Transfers`}</Link></Button>
          )}
          <span className="grow" />
          <Button touch={phone} variant={retrying.length ? 'secondary' : 'primary'} onClick={onClose} heldReason={running ? 'Rows are being sent.' : null}>{isUndo ? 'Done' : 'Close'}</Button>
          {retrying.length > 0 && (
            <Button variant="primary" touch={phone} heldReason={busy} onClick={onRetry}><RotateCcw size={14} aria-hidden /> {`Retry the ${retrying.length} not ${result.kind === 'move' ? 'moved' : 'saved'}`}</Button>
          )}
        </>
      )}
    >
      <div className={s.bulkBody}>
        <Running words={running} />
        <StageBar
          variant="meter"
          label="Result"
          segments={[
            { id: 'saved', label: savedWord, value: c.saved, tone: 'good' },
            { id: 'not', label: notWord, value: c.notSaved, tone: isUndo ? 'warn' : 'bad' },
            { id: 'unknown', label: 'not sure', value: c.unknown, tone: 'warn' },
            { id: 'skipped', label: 'skipped', value: c.skipped, tone: 'neutral' },
          ]}
          words={resultLine(c, savedWord, notWord)}
          wordsText={resultLine(c, savedWord, notWord)}
        />
        <SummaryTable
          label="Every row"
          density="roomy"
          stackOnPhone
          columns={['Result', 'Row', 'What happened', '']}
          align={['left', 'left', 'left', 'right']}
          widths={['14%', '24%', undefined, '18%']}
          rows={rows.map((r) => ({
            id: r.id,
            cells: [
              <Tag key="t" tone={tags[r.state].tone}>{tags[r.state].word}</Tag>,
              <span key="r">{mono(r.sku)} <span className="nds-summary-sub">{r.where}</span></span>,
              <span key="d" className={r.state === 'saved' ? s.tabular : undefined}>{r.detail}</span>,
              fixes.has(r.id) && r.fix ? (
                <Button key="f" size="sm" touch={phone} heldReason={busy} onClick={() => onFix(r)}>{r.fix.label}</Button>
              ) : r.state === 'unknown' ? <span key="u" className="nds-summary-sub">Retry below</span> : null,
            ],
          }))}
        />
        {isUndo && <p className={s.bulkNote}>Undo puts a row back only while it still shows the number you left. The movement log keeps both changes.</p>}
      </div>
    </Modal>
  )
}
