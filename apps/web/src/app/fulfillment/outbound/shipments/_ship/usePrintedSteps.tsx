'use client'

/**
 * Outbound › Shipments — the Label printed steps (plan U6 PR 2, board O19LabelPrinted): Mark shipped, Reprint and Void,
 * per row and for the ticked rows, with their confirms and the bulk result (StepResultModal). The screen owns the list,
 * the ticks and the "not settled" marks; this hook owns the steps.
 *
 *   Mark shipped   row: at once (board), the notice names where the tracking goes · ticked: "Mark n parcels shipped?"
 *                  (≤ 200, one bulk-mark-shipped call)
 *   Mark delivered row, on In transit: the screen asks first (deliverAsk), then one call; a second one changes nothing
 *   Reprint        the stored labels as one PDF (labels.pdf: buys nothing). The tab is opened inside the press, before the
 *                  answer, so the browser lets it through; a blocked tab is said, never hidden.
 *   Void           "Void n labels?" (≤ 50), then one KEYED void per label, one after the other (voidLabel): a resend
 *                  after an unknown answer or VOIDED_STATE_CHANGED replays the server's stored answer, never a second
 *                  void. bulk-void-label is not used: it is not keyed, and its per-row answers carry no code, so "the
 *                  carrier did not answer" could not be told from "the carrier refused".
 *
 * A row whose step did not answer, or whose label was voided but not recorded, is held (Mark shipped, Reprint, Void, and
 * the bulk steps) until the next list read. One run at a time, shared with the label buy.
 */
import { useCallback, useRef, useState, type MutableRefObject } from 'react'
import { emitInvalidation } from '@/lib/sync/invalidation-channel'
import { channelWords } from '../../_lib/outboundWords'
import { emptyTab, labelHref } from '../../_lib/openPaper'
import { CountConfirm } from '../../_ui/CountConfirm'
import { bulkMarkShipped, markDelivered, markShipped, reprintLabel, voidLabel } from './shipmentsApi'
import {
  DELIVER_UNSURE, SHIP_UNSURE, VOID_MOVED, bulkShipOutcomes, deliverAnswer, reprintUrl, reprintWords, shipAnswer, shipLine, shipTrackingLine, stepResultWords,
  voidAnswer, voidKeyName, voidLine, voidOutcome, type StepAnswer, type StepBanner, type StepKind, type StepOutcome, type VoidMark,
} from './printedModel'
import type { ShipRow } from './shipmentsModel'

type Banner = StepBanner & { orderId?: string | null }

export interface PrintedStepsInput {
  rowsRef: MutableRefObject<readonly ShipRow[]>
  blockedRef: MutableRefObject<Readonly<Record<string, string>>>
  /** The page-wide held reason (no permission, …): every step is held with it. */
  held: string | null
  running: MutableRefObject<boolean>
  setRunningNow: (on: boolean) => void
  markWaiting: (ids: ReadonlyArray<{ id: string; reason: string }>) => void
  /** A void with no known outcome: kept until the row leaves Label printed or its label changes (not by a read). */
  markVoidUnsure: (marks: Record<string, VoidMark>) => void
  setNotice: (b: StepBanner | null) => void
  setConflict: (b: Banner | null) => void
  clearTicks: () => void
  load: () => Promise<void> | void
}

const ref = (row: ShipRow) => row.order?.channelOrderId || 'this parcel'

export function usePrintedSteps(input: PrintedStepsInput) {
  const { rowsRef, blockedRef, running, setRunningNow, markWaiting, markVoidUnsure, setNotice, setConflict, clearTicks, load } = input
  const [working, setWorking] = useState<ReadonlySet<string>>(new Set())
  const toggle = (ids: readonly string[], on: boolean) => setWorking((w) => {
    const next = new Set(w)
    for (const id of ids) { if (on) next.add(id); else next.delete(id) }
    return next
  })
  const heldRef = useRef(input.held)
  heldRef.current = input.held
  const free = (row: ShipRow) => !heldRef.current && !blockedRef.current[row.id] && !running.current

  // ── One row's step: Mark shipped, Mark delivered ──
  const oneStep = useCallback(async (row: ShipRow, unsure: string, send: () => Promise<StepAnswer>) => {
    if (!free(row)) return
    // One step at a time on the page: a row's step takes the same lock as the bulk runs and the label buy.
    running.current = true
    setRunningNow(true)
    toggle([row.id], true)
    setNotice(null)
    setConflict(null)
    let a: StepAnswer | null = null
    try {
      a = await send()
    } finally {
      if (!a || a.kind === 'unsure') markWaiting([{ id: row.id, reason: unsure }])
      toggle([row.id], false)
      running.current = false
      setRunningNow(false)
    }
    if (a.kind === 'done') { setNotice(a.banner); emitInvalidation({ type: 'shipment.updated', meta: { count: 1 } }) }
    else setConflict({ ...a.banner, orderId: row.orderId })
    void load()
  }, [load])
  const shipOne = useCallback((row: ShipRow) => oneStep(row, SHIP_UNSURE, async () => {
    const r = await markShipped(row.id)
    return shipAnswer(r.status, r.body, ref(row), row.order ? channelWords(row.order.channel, row.order.marketplace) : 'the channel', row)
  }), [oneStep])
  const deliverOne = useCallback((row: ShipRow) => oneStep(row, DELIVER_UNSURE, async () => {
    const r = await markDelivered(row.id)
    return deliverAnswer(r.status, r.body, ref(row))
  }), [oneStep])

  const [shipAsk, setShipAsk] = useState<ShipRow[] | null>(null)
  const [result, setResult] = useState<{ kind: StepKind; outcomes: StepOutcome[] } | null>(null)
  const runShip = useCallback(async (list: ShipRow[]) => {
    const rows = list.filter(free)
    if (rows.length === 0) return
    running.current = true
    setRunningNow(true)
    const ids = rows.map((r) => r.id)
    toggle(ids, true)
    setNotice(null)
    setConflict(null)
    let outcomes: StepOutcome[] = []
    try {
      const r = await bulkMarkShipped(ids)
      outcomes = bulkShipOutcomes(rows, r.status, r.body, r.conflict)
    } finally {
      markWaiting(outcomes.length ? outcomes.filter((o) => o.kind === 'unsure').map((o) => ({ id: o.id, reason: SHIP_UNSURE })) : ids.map((id) => ({ id, reason: SHIP_UNSURE })))
      toggle(ids, false)
      running.current = false
      setRunningNow(false)
    }
    const done = outcomes.filter((o) => o.kind === 'done').length
    if (done) emitInvalidation({ type: 'shipment.updated', meta: { count: done } })
    if (done === outcomes.length) setNotice({ tone: 'success', title: `${done} ${done === 1 ? 'parcel' : 'parcels'} marked shipped`, desc: `They moved to In transit. ${shipTrackingLine(rows)}` })
    else setResult({ kind: 'ship', outcomes })
    clearTicks()
    void load()
  }, [clearTicks, load])

  // ── Void ──
  const [voidAsk, setVoidAsk] = useState<ShipRow[] | null>(null)
  const runVoid = useCallback(async (list: ShipRow[]) => {
    const rows = list.filter(free)
    if (rows.length === 0) return
    running.current = true
    setRunningNow(true)
    const ids = rows.map((r) => r.id)
    toggle(ids, true)
    setNotice(null)
    setConflict(null)
    const outcomes: StepOutcome[] = []
    const banners: Banner[] = []
    try {
      // One keyed void per label, one after the other: a mid-run no never undoes the labels already voided.
      for (const row of rows) {
        const r = await voidLabel(row)
        const a = voidAnswer(r.status, r.body, ref(row), { resend: r.resend })
        outcomes.push(voidOutcome(row, a))
        banners.push({ ...a.banner, orderId: row.orderId })
      }
    } finally {
      const answered = new Set(outcomes.map((o) => o.id))
      // Not sure (or never answered): the row still shows its label, so no list read can settle it — a kept mark.
      const unsure = rows.filter((row) => !answered.has(row.id) || outcomes.some((o) => o.id === row.id && o.kind === 'unsure'))
      markVoidUnsure(Object.fromEntries(unsure.map((row) => [row.id, { ref: ref(row), orderId: row.orderId, stamp: voidKeyName(row) }])))
      markWaiting(outcomes.filter((o) => o.kind === 'moved').map((o) => ({ id: o.id, reason: VOID_MOVED })))
      toggle(ids, false)
      running.current = false
      setRunningNow(false)
    }
    const done = outcomes.filter((o) => o.kind === 'done').length
    if (done) emitInvalidation({ type: 'shipment.updated', meta: { count: done } })
    if (rows.length === 1) {
      if (outcomes[0]?.kind === 'done') setNotice(banners[0])
      // Not sure: the row's own kept banner says it (ShipmentsScreen, VOID_UNSURE), with Open the order.
      else if (outcomes[0]?.kind !== 'unsure' && banners[0]) setConflict(banners[0])
    } else if (done === outcomes.length) {
      setNotice({ tone: 'success', title: `${done} labels voided`, desc: 'The parcels are back in Label to buy.' })
    } else {
      setResult({ kind: 'void', outcomes })
    }
    clearTicks()
    void load()
  }, [clearTicks, load])

  // ── Reprint: one tab opens inside the press; the one PDF of all labels follows ──
  const reprint = useCallback(async (list: readonly ShipRow[]) => {
    const rows = list.filter(free)
    if (rows.length === 0) return
    const tab = emptyTab()
    // The server says no for a parcel that waits: its label is not in the PDF.
    const good: string[] = []
    for (const row of rows) {
      const r = await reprintLabel(row.id)
      if (reprintUrl(r.status, r.body)) good.push(row.id)
    }
    if (tab && good.length) tab.location.href = labelHref(good)
    else tab?.close()
    const opened = tab ? good.length : 0
    const words = reprintWords(rows.length, opened, rows.length - good.length)
    if (rows.length === 1 && opened === 1) setNotice({ ...words, title: `Label opened for ${ref(rows[0])}` })
    else setNotice(words)
  }, [])

  const resultWords = result ? stepResultWords(result.kind, result.outcomes) : null
  const retryRows = resultWords ? rowsRef.current.filter((r) => resultWords.retryIds.includes(r.id)) : []

  const modals = (
    <>
      <CountConfirm
        open={!!shipAsk}
        verb="Mark"
        count={shipAsk?.length ?? 0}
        noun="parcel"
        title={shipAsk ? `Mark ${shipAsk.length} ${shipAsk.length === 1 ? 'parcel' : 'parcels'} shipped?` : undefined}
        confirmLabel={shipAsk ? `Mark ${shipAsk.length} shipped` : undefined}
        subtitle={`They move to In transit. ${shipTrackingLine(shipAsk ?? [])}`}
        lines={(shipAsk ?? []).map(shipLine)}
        asides={['Only parcels with a printed label move. Up to 200 at a time.']}
        busy={!!shipAsk && shipAsk.some((r) => working.has(r.id))}
        busyWords="Marking…"
        onCancel={() => setShipAsk(null)}
        onConfirm={() => { const rows = shipAsk; setShipAsk(null); if (rows && !running.current) void runShip(rows) }}
      />
      <CountConfirm
        open={!!voidAsk}
        verb="Void"
        count={voidAsk?.length ?? 0}
        noun="label"
        tone="danger"
        cancelLabel={(voidAsk?.length ?? 0) === 1 ? 'Keep the label' : 'Keep the labels'}
        subtitle="The carrier cancels each label. Refunds follow the carrier’s own rules."
        lines={(voidAsk ?? []).map(voidLine)}
        asides={['Up to 50 labels at a time. The parcels go back to Label to buy.']}
        busy={!!voidAsk && voidAsk.some((r) => working.has(r.id))}
        busyWords="Voiding…"
        onCancel={() => setVoidAsk(null)}
        onConfirm={() => { const rows = voidAsk; setVoidAsk(null); if (rows && !running.current) void runVoid(rows) }}
      />
    </>
  )

  return {
    working,
    shipOne,
    deliverOne,
    askShip: (rows: ShipRow[]) => setShipAsk(rows),
    askVoid: (rows: ShipRow[]) => setVoidAsk(rows),
    reprint,
    modals,
    result: resultWords,
    closeResult: () => setResult(null),
    retry: resultWords?.retryLabel && result ? {
      heldReason: retryRows.length === 0 ? 'The failed parcels are not on this tab any more: reload' : null,
      // Retry asks again (the same confirm), for the definite refusals only.
      onRetry: () => { const kind = result.kind; setResult(null); if (kind === 'ship') setShipAsk(retryRows); else setVoidAsk(retryRows) },
    } : null,
  }
}
