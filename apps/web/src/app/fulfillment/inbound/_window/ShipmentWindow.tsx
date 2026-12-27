'use client'

/**
 * ISR v2 IN-5 / IN-6 — THE Inbound window (boards I12 Lines, I12b In transit, I12P phone, I13 Receipts, I14 Problems,
 * I14P phone, I15 Costs, I16 Files, I17 History, I18 Old FBA, I19 states), on the DS
 * DetailModal (centred 1160 × 880 px, fixed height so nothing jumps between tabs or rows; a full sheet on a phone).
 * `ShipmentWindowHost` mounts it once for every Inbound page from `?shipment=<id>&tab=`.
 *
 *   header   name (the supplier's reference, else the PO) · "supplier → warehouse · n lines · n units" · Open purchase
 *            order · type, status, "Arrived 4 d after ETA" · ⋯ · ▲ "Receiving · 1 of 3" ▼ (the Arrivals list on show)
 *   lead     the ONE next step (DS NextStepHero, `windowModel.heroOf`) and the milestones (DS MilestoneTracker)
 *   tabs     Lines (n) · Receipts (n) · Problems (n open, ⚠ while any is open) · Costs · Files (n) · History; ←/→
 *            between them, ▲▼ and J / K walk the list, Esc closes and gives the focus back to the row. An old FBA
 *            shipment (I18) is read only: the Outbound › FBA banner, Lines · History, and Close.
 *   footer   "Updated 10:41 · live" on the left, Edit details (I41, IN-4) · Receive on the right; on Costs: Cancel ·
 *            Save costs (one PATCH, version-checked). Close short… (IN-9) opens THE Close short dialog (`_closeShort`, ruling
 *            L3), as Cancel's "Close it short instead" does.
 *   menu     Discrepancy report · Print receiving sheet · Open the purchase order · Cancel… (I10) · Move to trash… /
 *            Restore from trash (IN-4, `editDialogs.tsx`; each held item says why in the menu).
 *   writes   every write goes through `run` (one flash, the 409 banner + Load the new numbers, a write clears old
 *            notes, the window reads itself again); the tabs ask through `send` (`windowWrite.ts`).
 *   states   I19: reading (the row's name kept, a skeleton) · read failed + Try again · 404 not here (Open Trash) ·
 *            403 no permission · refresh failed (one banner, data kept) · 409 in the server's words + "Load the new
 *            numbers" · a receipt that came in while open (info banner; the numbers are already new) · refused codes
 *            in words.
 *   line     IN-12 (board I32): Quality check opens this window on one line (`line`, from `_qc/RowWindow`): its lead says what
 *            waits on the line, Lines shows the line beside its decide pane, ▲▼ walk the QC rows ("On hold · 3 of 5"), and
 *            Esc gives the focus back to the row.
 */
import { useCallback, useEffect, useMemo, useReducer, useRef, useState, type ReactNode } from 'react'
import { ArchiveRestore, Ban, Check, ExternalLink, Inbox, Lock, MoreHorizontal, Pencil, ScanLine, Trash2, TriangleAlert, Truck } from 'lucide-react'
import { Banner, EmptyState, Menu, useNarrow, type MenuItemDef } from '@/design-system/components'
import { MilestoneTracker } from '@/design-system/components/MilestoneTracker'
import { NextStepHero } from '@/design-system/components/NextStepHero'
import { DetailModal } from '@/design-system/patterns'
import { Button, Pill, Skeleton, Tag } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import { getBackendUrl } from '@/lib/backend-url'
import { fileUrl } from '@/lib/file-url'
import { emitInvalidation, useInvalidationChannel, type InvalidationType } from '@/lib/sync/invalidation-channel'
import { useInboundEvents } from '@/lib/sync/use-inbound-events'
import Link from '@/lib/workspaces/Link'
import { needsPermission } from '../../_lib/heldWords'
import { answerWords } from '../../_lib/readErrorWords'
import { ConflictBanner } from '../../_ui/AreaStates'
import { ReadError } from '../../_ui/ReadError'
import { liveNoteWords } from '../_arrivals/arrivalsModel'
import { receiveHref as receiveDeskHref } from '../_lib/inboundParams'
import { INBOUND_ROOT, inboundRoute } from '../_lib/inboundRoutes'
import { qcHref as qcPage } from '../_qc/qcModel'
import { COSTS_FOOT, CostsTab, saveCosts, useCostsDraft } from './costsTab'
import { CloseShortDialog } from '../_closeShort/CloseShortDialog'
import { CancelDialog, EditDetailsDialog, TrashDialog, type EditOutcome } from './editDialogs'
import { LINE_CODES, cancelGoesToCloseShort, cancelHeldOf, closeShortShown, editHeldOf, editSavedWords, editSteps, partWords, trashHeldOf, versionOf, type EditPlan } from './editModel'
import { fileCount, type WindowFile } from './filesModel'
import { FilesTab } from './filesTab'
import { HistoryTab } from './historyTab'
import { LinesTab, ReceiveLink } from './linesTab'
import { isOldFba, oldFbaMilestones, oldFbaSubtitle } from './oldFbaModel'
import { OldFbaBanner, OldFbaLinesTab } from './oldFbaTab'
import { problemsSummary, type WindowProblem } from './problemsModel'
import { ProblemsTab } from './problemsTab'
import { problemsPageHref } from '../_problems/problemsModel'
import type { WriteAsk } from './windowWrite'
import { ReceiptsTab, LotDialog, UndoDialog } from './receiptsTab'
import { positionWords, shipmentListRow, useShipmentList } from './shipmentList'
import {
  NO_ACCESS_WORDS, NOT_FOUND_WORDS, NO_NOTES, canReceive, conflictWords, headerOf, heroOf, liveReceiptWords, loadStateOf,
  milestonesOf, receiptCount, receivingSheetHtml, notesOn, refusalWords, undoBody, undoOf, windowTab,
  type ExpectedEditOutcome, type WindowFlash, type WindowLine, type WindowShipment, type WindowTab,
} from './windowModel'
import { poHref as purchaseOrderHref } from '../../replenishment/_orders/ordersParams'
import s from './window.module.css'

/** IN-12: the window opened on one line from Quality check (`_qc/RowWindow`). */
export interface WindowLinePart {
  /** What ▲▼ walk: the QC rows on show (line ids), the line shown, and the list's name ("On hold"). */
  walk: { ids: readonly string[]; current: string; onGo: (lineId: string) => void; name: string }
  /** The lead under the header (instead of the next step and milestones). */
  lead: (data: WindowShipment) => ReactNode
  /** The Lines tab: the lines beside the line's decide pane. */
  lines: (data: WindowShipment, onTab: (tab: WindowTab) => void) => ReactNode
  /** Where Esc puts the focus: the row. */
  returnFocusTo: () => HTMLElement | null
}

export interface ShipmentWindowProps {
  shipmentId: string
  /** IN-12: opened on one line from Quality check. */
  line?: WindowLinePart
  tab: string | null
  /** Show another shipment (▲▼, J / K); the host writes the address. */
  onGo: (id: string) => void
  onTab: (tab: WindowTab) => void
  onClose: () => void
}

type Read = { id: string; data: WindowShipment | null; status: number | null; words: string | null; retrying: boolean; at: number | null; refreshError: string | null }
type Flash = WindowFlash

const api = (path: string) => `${getBackendUrl()}/api${path}`
const EVENTS: InvalidationType[] = ['inbound.updated', 'inbound.received', 'inbound.discrepancy', 'inbound.cancelled']
const MANAGE = needsPermission('Manage inbound', 'receive or change inbound shipments')
const PROBLEMS_HELD = 'Coming later: the Problems page.'

async function post(path: string, body: unknown): Promise<{ ok: boolean; status: number; body: any }> {
  const res = await fetch(api(path), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}) })
  return { ok: res.ok, status: res.status, body: await res.json().catch(() => null) }
}

// The supplier's name (the detail read carries only its id): asked once per supplier.
const supplierNames = new Map<string, Promise<string | null>>()
function supplierName(id: string): Promise<string | null> {
  let p = supplierNames.get(id)
  if (!p) {
    p = fetch(api(`/fulfillment/suppliers/${encodeURIComponent(id)}`), { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null)).then((b) => (typeof b?.name === 'string' ? b.name : null)).catch(() => null)
    supplierNames.set(id, p)
  }
  return p
}

/** The lot lookup names a shipment by its PO when its reference holds one ("Expected from PO-2026-0412"). */
function lotShipmentName(id: string, reference: string | null): string {
  const po = reference?.match(/PO-[\w-]+/)?.[0]
  return po ?? reference?.trim() ?? `Shipment ${id.slice(-6)}`
}

function Loading() {
  return (
    <div className={s.stack} aria-hidden="true">
      <Skeleton width="40%" height={14} />
      {[70, 90, 60, 80, 55].map((w, i) => <Skeleton key={i} width={`${w}%`} height={12} />)}
    </div>
  )
}

export function ShipmentWindow({ shipmentId, line: linePart, tab: tabParam, onGo, onTab, onClose }: ShipmentWindowProps) {
  const list = useShipmentList()
  const row = shipmentListRow(list, shipmentId)
  const narrow = useNarrow()
  const { status: authStatus, has, user } = useAuth()
  const canManage = authStatus !== 'authed' || has('inbound.manage')
  const stream = useInboundEvents()
  const [read, setRead] = useState<Read | null>(null)
  const [notes, note] = useReducer(notesOn, NO_NOTES)
  const { flash, conflict } = notes
  const setFlash = (f: Flash) => note({ type: 'flash', flash: f })
  const setConflict = (sentence: string) => note({ type: 'conflict', sentence })
  const [liveNews, setLiveNews] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [undoOpen, setUndoOpen] = useState(false)
  const [lot, setLot] = useState<string | null>(null)
  const [dialog, setDialog] = useState<'edit' | 'cancel' | 'trash' | 'close' | null>(null)
  const [sender, setSender] = useState<string | null>(null)
  const abort = useRef<AbortController | null>(null)
  const ownWriteAt = useRef(0)
  const dataRef = useRef<WindowShipment | null>(null)

  const load = useCallback(async (quiet = false) => {
    abort.current?.abort()
    const ctrl = new AbortController()
    abort.current = ctrl
    if (!quiet) setRead((r) => (r && r.id === shipmentId ? { ...r, retrying: true } : null))
    try {
      const res = await fetch(api(`/fulfillment/inbound/${encodeURIComponent(shipmentId)}`), { cache: 'no-store', signal: ctrl.signal })
      const json = await res.json().catch(() => null)
      const data = res.ok ? (json as WindowShipment) : null
      const words = res.ok ? null : answerWords(res.status, json)
      if (data && quiet && dataRef.current && dataRef.current.id === data.id && Date.now() - ownWriteAt.current > 4000) {
        const news = liveReceiptWords(dataRef.current, data)
        if (news) setLiveNews(news)
      }
      setRead((r) => {
        // A quiet refresh that failed keeps what is shown and says so (one banner, I19).
        if (!data && quiet && r?.id === shipmentId && r.data) return { ...r, refreshError: words, retrying: false }
        return { id: shipmentId, data, status: res.status, words, retrying: false, at: data ? Date.now() : r?.at ?? null, refreshError: null }
      })
    } catch {
      if (ctrl.signal.aborted) return
      setRead((r) => (quiet && r?.id === shipmentId && r.data
        ? { ...r, refreshError: 'Nexus did not answer.', retrying: false }
        : { id: shipmentId, data: null, status: null, words: 'Nexus did not answer.', retrying: false, at: null, refreshError: null }))
    }
  }, [shipmentId])

  // Another shipment: forget the last one's banners and dialogs, read it.
  useEffect(() => {
    note({ type: 'reset' })
    setLiveNews(null)
    setMenuOpen(false)
    setUndoOpen(false)
    setLot(null)
    setDialog(null)
    void load()
    return () => abort.current?.abort()
  }, [load])
  useInvalidationChannel(EVENTS, (e) => { if (!e.id || e.id === shipmentId) void load(true) })

  const current = read && read.id === shipmentId ? read : null
  const data = current?.data ?? null
  dataRef.current = data
  const loading = !current || (!data && current.retrying)
  const failed = !!current && !data && !current.retrying
  const tab = windowTab(tabParam, data)
  const oldFba = !!data && isOldFba(data)
  const costs = useCostsDraft(data)
  const [costsError, setCostsError] = useState<string | null>(null)

  // The sender: the list row knows it; else the detail names it (IB-7 supplierName); an older API: read the supplier once.
  const supplierId = data?.purchaseOrder?.supplierId ?? null
  const detailSupplier = (data as { supplierName?: string | null } | null)?.supplierName ?? data?.purchaseOrder?.supplier?.name ?? null
  useEffect(() => {
    let live = true
    setSender(row?.sender ?? detailSupplier ?? null)
    if (!row?.sender && !detailSupplier && supplierId) void supplierName(supplierId).then((n) => { if (live && n) setSender(n) })
    return () => { live = false }
  }, [row?.sender, detailSupplier, supplierId])

  const qcHref = qcPage({ shipment: shipmentId })
  const decidedHref = qcPage({ tab: 'decided' })
  // All problems → the Problems page searched by this shipment's PO number or reference (`?shipment=` opens this window).
  const problemsHref = inboundRoute('problems').live ? problemsPageHref(data) : null
  const receivable = !!data && canReceive(data)
  const receiveHeld = !canManage ? MANAGE : busy ? 'Working…' : null
  // The Receive desk (IN-7) with this shipment open; a line's "Receive n" adds `&line=` (linesTab).
  const receiveHref = receiveDeskHref({ shipment: shipmentId })
  const editHeld = receiveHeld ?? (data && !canReceive(data) ? "Closed shipments can't be edited." : null)
  // Problems, costs and files: anyone with "Manage inbound", while nothing else is being written; not in Trash.
  const writeHeld = !canManage ? MANAGE : busy ? 'Working…' : data?.deletedAt ? 'In Trash. Restore it first.' : null
  // I41: Edit details — the right, no write in flight, not closed / cancelled / in Trash.
  const detailsHeld = !canManage ? MANAGE : busy ? 'Working…' : data ? editHeldOf(data) : null

  const run = useCallback(async (step: () => Promise<Flash | null>) => {
    setBusy(true)
    setMenuOpen(false)
    note({ type: 'write' })
    ownWriteAt.current = Date.now()
    try {
      const out = await step()
      if (out) setFlash(out)
    } catch {
      setFlash({ tone: 'danger', title: 'Nexus did not answer', desc: 'It may or may not have happened: the numbers below are read again.' })
    } finally {
      setBusy(false)
      ownWriteAt.current = Date.now()
      emitInvalidation({ type: 'inbound.updated', id: shipmentId, meta: { source: 'window' } })
      void load(true)
    }
  }, [shipmentId, load])

  // IN-6: a tab's write. 409 → the server's sentence in the one banner (+ Load the new numbers); other refusals → a flash.
  const send = useCallback(async (ask: WriteAsk): Promise<ExpectedEditOutcome> => {
    let outcome: ExpectedEditOutcome = 'refused'
    await run(async () => {
      const res = await fetch(api(ask.path), { method: ask.method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(ask.body ?? {}) })
      const body = await res.json().catch(() => null)
      if (!res.ok) {
        if (res.status === 409) { outcome = 'conflict'; setConflict(refusalWords(body, res.status)); return null }
        return { tone: 'danger', title: ask.failTitle, desc: refusalWords(body, res.status) }
      }
      outcome = 'saved'
      return ask.done(body)
    })
    return outcome
  }, [run])

  const markExpected = () => void run(async () => {
    const r = await post(`/fulfillment/inbound/${encodeURIComponent(shipmentId)}/transition`, { status: 'SUBMITTED' })
    if (!r.ok) {
      if (r.status === 409) { setConflict(refusalWords(r.body, r.status)); return null }
      return { tone: 'danger', title: 'It is still a draft', desc: refusalWords(r.body, r.status) }
    }
    return { tone: 'success', title: 'Expected now', desc: 'Its units show as coming in. When it is at the door, mark it arrived.' }
  })
  const markArrived = () => void run(async () => {
    const r = await post(`/fulfillment/inbound/${encodeURIComponent(shipmentId)}/transition`, { status: 'ARRIVED' })
    if (!r.ok) {
      if (r.status === 409) { setConflict(refusalWords(r.body, r.status)); return null }
      return { tone: 'danger', title: 'It was not marked arrived', desc: refusalWords(r.body, r.status) }
    }
    return { tone: 'success', title: 'Marked arrived', desc: 'It waits in Receiving now. Count the units in with Receive.' }
  })

  // I12 pencil: the expected quantity of one line, at the version shown; a 409 says the server's sentence.
  const editExpected = useCallback(async (line: WindowLine, quantity: number): Promise<ExpectedEditOutcome> => {
    const version = dataRef.current?.version
    if (version == null) return 'refused'
    let outcome: ExpectedEditOutcome = 'refused'
    await run(async () => {
      const res = await fetch(api(`/fulfillment/inbound/${encodeURIComponent(shipmentId)}/items/${encodeURIComponent(line.id)}`), {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ expectedVersion: version, quantityExpected: quantity }),
      })
      const body = await res.json().catch(() => null)
      if (!res.ok) {
        if (res.status === 409) { outcome = 'conflict'; setConflict(refusalWords(body, res.status)); return null }
        return { tone: 'danger', title: 'The expected quantity was not changed', desc: refusalWords(body, res.status) }
      }
      outcome = 'saved'
      return { tone: 'success', title: `${line.sku} now expects ${quantity}`, desc: `It was ${line.quantityExpected}. The change is in the shipment's history.` }
    })
    return outcome
  }, [run, shipmentId])

  // IN-4 — I41 Edit details: the steps in order, each at the version the last one answered. A 409 VERSION_MOVED /
  // NOT_EDITABLE is the one banner (in the dialog while it is open); BELOW_RECEIVED / OVER_PO stay under their line.
  const saveDetails = useCallback(async (plan: EditPlan, baseVersion: number): Promise<EditOutcome> => {
    const steps = editSteps(shipmentId, plan)
    let outcome: EditOutcome = { kind: 'refused', version: null }
    await run(async () => {
      let version = baseVersion
      let done = 0
      for (const step of steps) {
        const res = await fetch(api(step.path), { method: step.method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(step.body(version)) })
        const body = await res.json().catch(() => null)
        if (!res.ok) {
          const moved = done > 0 ? version : null
          const code = typeof body?.code === 'string' ? body.code : null
          if (res.status === 409 && step.itemId && code && LINE_CODES.has(code)) {
            outcome = { kind: 'line', itemId: step.itemId, words: refusalWords(body, res.status), version: moved }
            return done > 0 ? { tone: 'warning', title: 'Saved in part', desc: partWords(done, steps.length) } : null
          }
          if (res.status === 409) {
            outcome = { kind: 'conflict', version: moved }
            setConflict(`${refusalWords(body, res.status)} ${partWords(done, steps.length)}`)
            return null
          }
          outcome = { kind: 'refused', version: moved }
          return { tone: 'danger', title: 'The details were not saved', desc: `${refusalWords(body, res.status)} ${partWords(done, steps.length)}` }
        }
        version = versionOf(body) ?? version + 1
        done += 1
      }
      outcome = { kind: 'saved' }
      setDialog(null)
      return { tone: 'success', title: editSavedWords(plan), desc: "The change is in the shipment's history." }
    })
    return outcome
  }, [run, shipmentId])

  // IN-4 — I10 Cancel: transition CANCELLED with its reason (kept on the history row).
  const doCancel = (reason: string) => void run(async () => {
    const r = await post(`/fulfillment/inbound/${encodeURIComponent(shipmentId)}/transition`, { status: 'CANCELLED', reason })
    setDialog(null)
    if (!r.ok) {
      if (r.status === 409) { setConflict(refusalWords(r.body, r.status)); return null }
      return { tone: 'danger', title: 'It was not cancelled', desc: refusalWords(r.body, r.status) }
    }
    return { tone: 'success', title: 'Cancelled', desc: 'Nothing more is expected from it. The cancel is in its history.' }
  })

  // IN-4 — Move to trash / Restore (one id); a shipment with receipts is refused by the server (HAS_RECEIPTS).
  const doTrash = (restore: boolean) => void run(async () => {
    const r = await post(`/fulfillment/inbound/${restore ? 'bulk-restore' : 'bulk-soft-delete'}`, { ids: [shipmentId] })
    setDialog(null)
    if (!r.ok) return { tone: 'danger', title: restore ? 'It was not restored' : 'It was not moved to trash', desc: refusalWords(r.body, r.status) }
    if (Array.isArray(r.body?.refused) && r.body.refused.length) {
      return { tone: 'warning', title: 'It stays here', desc: 'It received units, so it keeps its record: its receipts back stock movements. Close it short instead.' }
    }
    if (r.body?.changed === 0) return { tone: 'info', title: restore ? 'Already out of Trash' : 'Already in Trash', desc: 'Someone else did it first. The numbers below are read again.' }
    return restore
      ? { tone: 'success', title: 'Restored', desc: 'It is back on Arrivals as it was.' }
      : { tone: 'success', title: 'Moved to trash', desc: 'It left Arrivals. Restore brings it back as it was.' }
  })

  const undo = data ? undoOf(data) : null
  const doUndo = () => void run(async () => {
    if (!undo) return null
    setUndoOpen(false)
    const r = await post(`/fulfillment/inbound/${encodeURIComponent(shipmentId)}/receive`, undoBody(undo))
    if (!r.ok) {
      if (r.status === 409) { setConflict(conflictWords(r.body, 1) ?? refusalWords(r.body, r.status)); return null }
      return { tone: 'danger', title: 'The receipt was not undone', desc: refusalWords(r.body, r.status) }
    }
    return { tone: 'success', title: 'Receipt undone', desc: `${undo.line.sku} is back to ${undo.after} received. The correction is the newest receipt.` }
  })

  const head = data ? headerOf(data, sender) : null
  const print = () => {
    if (!data || !head) return
    setMenuOpen(false)
    const w = window.open('', '_blank')
    if (!w) { setFlash({ tone: 'warning', title: 'The receiving sheet did not open', desc: 'The browser blocked the new window: allow pop-ups for Nexus and try again.' }); return }
    w.document.write(receivingSheetHtml(data, head))
    w.document.close()
    w.focus()
    w.print()
  }

  // ── Header ──
  const rowTitle = row?.title ?? null
  const title: ReactNode = head ? <span className={s.title}>{head.title}</span> : loading && !rowTitle ? <Skeleton width={200} height={18} /> : <span className={s.title}>{rowTitle ?? 'Shipment'}</span>
  const poHref = data?.purchaseOrderId ? purchaseOrderHref(data.purchaseOrderId) : null
  const subtitle: ReactNode = head ? (
    <>
      {oldFba && data ? oldFbaSubtitle(data) : head.subtitle}
      {poHref && <> · <Link href={poHref} className={s.inlineLink} title="Opens the purchase order">Open purchase order <ExternalLink size={12} aria-hidden /></Link></>}
    </>
  ) : loading ? (row?.sender ?? <Skeleton width={300} height={12} />) : null
  const meta: ReactNode = head ? (
    <>{head.tags.map((t) => (t.dot ? <Pill key={t.word} tone={t.tone} dot size="sm">{t.word}</Pill> : <Tag key={t.word} tone={t.tone}>{t.word}</Tag>))}</>
  ) : null

  const reportHref = fileUrl(`/api/fulfillment/inbound/${encodeURIComponent(shipmentId)}/discrepancies/report.pdf`)
  const menuItems: MenuItemDef[] = [
    { id: 'report', label: 'Discrepancy report (PDF)', description: 'Every problem with SKU, quantity and cost', href: reportHref, target: '_blank' },
    { id: 'print', label: 'Print receiving sheet', onSelect: print, disabled: !data },
  ]
  if (poHref) menuItems.push({ id: 'po', label: 'Open the purchase order', href: poHref })
  if (data && head) {
    // Units received → Cancel still opens its dialog: it says "Close it short instead" beside Close short… (I10).
    const cancelHeld = !canManage ? MANAGE : cancelGoesToCloseShort(data) ? null : cancelHeldOf(data, head.poNumber ?? head.title)
    menuItems.push({ id: 'cancel', label: 'Cancel…', icon: <Ban size={14} aria-hidden />, tone: 'danger', onSelect: () => setDialog('cancel'),
      disabled: !!cancelHeld, description: cancelHeld ?? undefined })
    if (data.deletedAt) {
      menuItems.push({ id: 'restore', label: 'Restore from trash', icon: <ArchiveRestore size={14} aria-hidden />, onSelect: () => doTrash(true),
        disabled: !canManage || busy, description: !canManage ? MANAGE : busy ? 'Working…' : undefined })
    } else {
      const trashHeld = !canManage ? MANAGE : trashHeldOf(data)
      menuItems.push({ id: 'trash', label: 'Move to trash…', icon: <Trash2 size={14} aria-hidden />, tone: 'danger', onSelect: () => setDialog('trash'),
        disabled: !!trashHeld, description: trashHeld ?? undefined })
    }
  }
  // I18: an old FBA window has no More menu (nothing to do here).
  const actions = data && !oldFba ? (
    <Menu label={<MoreHorizontal size={16} aria-hidden />} items={menuItems} align="right" open={menuOpen} onOpenChange={setMenuOpen}
      triggerProps={{ className: 'nds-btn sm', 'aria-label': 'More actions for this shipment' }} />
  ) : null

  // ── Lead: the next step + milestones ──
  const hero = data ? heroOf(data) : null
  let heroButton: ReactNode = null
  if (hero?.action) {
    const a = hero.action
    if (a.kind === 'qc') heroButton = <Button variant="primary" touch={narrow} asChild><Link href={qcHref}>{a.label}</Link></Button>
    else if (a.kind === 'arrive') heroButton = <Button variant="primary" touch={narrow} onClick={markArrived} heldReason={!canManage ? MANAGE : busy ? 'Working…' : null}><Truck size={14} aria-hidden /> {a.label}</Button>
    else if (a.kind === 'expect') heroButton = <Button variant="primary" touch={narrow} onClick={markExpected} heldReason={!canManage ? MANAGE : busy ? 'Working…' : null}><Check size={14} aria-hidden /> {a.label}</Button>
    else heroButton = <ReceiveLink href={receiveHref} held={receiveHeld} touch={narrow} variant="primary"><ScanLine size={14} aria-hidden /> {a.label}</ReceiveLink>
  }
  const lead: ReactNode = failed ? null : linePart && data && !oldFba ? linePart.lead(data) : oldFba && data ? (
    <div className={s.lead}>
      <OldFbaBanner />
      <MilestoneTracker className={s.milestones} steps={oldFbaMilestones(data)} layout={narrow ? 'compact' : 'horizontal'} label="Where this shipment is" />
    </div>
  ) : loading || !hero || !data ? (
    <NextStepHero loading labels={{ reading: current?.retrying ? 'Reading the shipment again…' : 'Reading the shipment…' }} />
  ) : (
    <div className={s.lead}>
      <NextStepHero tone={hero.tone} icon={hero.icon} title={hero.title} description={hero.desc} action={heroButton ?? undefined} />
      <MilestoneTracker className={s.milestones} steps={milestonesOf(data)} layout={narrow ? 'compact' : 'horizontal'} label="Where this shipment is" />
    </div>
  )

  // ── Tabs ──
  const problems = data ? problemsSummary(data as WindowShipment & { discrepancies?: WindowProblem[] }) : null
  const tabs = oldFba ? [
    { id: 'lines', label: 'Lines', count: data ? data.items.length : undefined },
    { id: 'history', label: 'History' },
  ] : [
    { id: 'lines', label: 'Lines', count: data ? data.items.length : undefined },
    { id: 'receipts', label: 'Receipts', count: data ? receiptCount(data) : undefined },
    {
      id: 'problems', label: problems?.flag ? <>Problems<span className="nds-vh">, open problems</span></> : 'Problems', count: problems ? problems.open : undefined,
      flag: problems?.flag ? <TriangleAlert size={14} aria-hidden className={s.tabFlag} /> : undefined,
    },
    { id: 'costs', label: 'Costs' },
    { id: 'files', label: 'Files', count: data ? fileCount(data as WindowShipment & { attachments?: WindowFile[] }) : undefined },
    { id: 'history', label: 'History' },
  ]

  // ── Body ──
  const reloadAfterConflict = () => { note({ type: 'reload' }); costs?.resetOnNext(); setCostsError(null); void load() }
  let body: ReactNode
  if (failed) {
    const state = loadStateOf(current?.status ?? null)
    body = state === 'not-found' ? (
      <EmptyState icon={<Inbox size={20} aria-hidden />} title={NOT_FOUND_WORDS.title} description={NOT_FOUND_WORDS.hint}
        action={<Button touch={narrow} asChild><Link href={`${INBOUND_ROOT}?trash=1`}>Open Trash</Link></Button>} />
    ) : state === 'no-access' ? (
      <EmptyState icon={<Lock size={20} aria-hidden />} title={NO_ACCESS_WORDS.title} description={NO_ACCESS_WORDS.hint} />
    ) : (
      <ReadError thing="this shipment" error={`${current?.words ?? 'Nexus did not answer.'} Nothing was changed.`} shown={false} onRetry={() => void load()} reading={!!current?.retrying} />
    )
  } else if (data) {
    body = (
      <div className={s.stack}>
        <ReadError thing="this shipment" error={current?.refreshError} shown at={current?.at} onRetry={() => void load()} reading={busy} />
        {dialog !== 'edit' && <ConflictBanner sentence={conflict} onReload={reloadAfterConflict} reading={!!current?.retrying} />}
        {costsError && tab === 'costs' && <Banner tone="warning" title={costsError} onDismiss={() => setCostsError(null)} />}
        {liveNews && (
          <Banner tone="info" title={liveNews} onDismiss={() => setLiveNews(null)}>The numbers below are up to date. Your typing is kept.</Banner>
        )}
        {flash && <Banner tone={flash.tone} title={flash.title} onDismiss={() => note({ type: 'dismiss' })}>{flash.desc}</Banner>}
        {oldFba ? (
          tab === 'history' ? <HistoryTab shipment={data} decidedHref={decidedHref} showQcNote={false} /> : <OldFbaLinesTab shipment={data} />
        ) : tab === 'receipts' ? (
          <ReceiptsTab shipment={data} undo={undo} undoHeld={receiveHeld} onUndo={() => setUndoOpen(true)} onLot={setLot} />
        ) : tab === 'problems' ? (
          <ProblemsTab shipment={data} reportHref={reportHref} allHref={problemsHref} allHeld={PROBLEMS_HELD} held={writeHeld} send={send} meId={user?.id ?? null} />
        ) : tab === 'costs' ? (
          costs ? <CostsTab shipment={data} state={costs} held={writeHeld} /> : null
        ) : tab === 'files' ? (
          <FilesTab shipment={data} held={writeHeld} send={send} meId={user?.id ?? null} seesWhatWePay={authStatus !== 'authed' || has('financials.suppliers.view')} />
        ) : tab === 'history' ? (
          <HistoryTab shipment={data} decidedHref={decidedHref} />
        ) : linePart ? (
          linePart.lines(data, onTab)
        ) : (
          <LinesTab shipment={data} receivable={receivable} receiveHeld={receiveHeld} qcHref={qcHref} onLot={setLot}
            receiveHref={receiveHref} editHeld={editHeld} onEditExpected={editExpected} onPrint={print} supplyStamp={current?.at ?? null} />
        )}
      </div>
    )
  }

  // ── Footer ──
  const liveNote = <span className={s.liveNote}><span className={stream.connected ? s.dotLive : s.dotOff} aria-hidden />{liveNoteWords(current?.at ?? null, stream.connected)}</span>
  const onSaveCosts = async () => {
    if (!costs) return
    setCostsError(null)
    const why = await saveCosts(costs, send)
    if (why) setCostsError(why)
  }
  const footer: ReactNode = !data ? undefined : oldFba ? (
    <>
      {liveNote}
      <span className="grow" />
      <Button touch={narrow} onClick={onClose}>Close</Button>
    </>
  ) : tab === 'costs' && costs ? (
    <>
      <Button touch={narrow} onClick={() => { costs.reset(); setCostsError(null) }} heldReason={costs.dirty ? null : 'Nothing typed yet.'}>Cancel</Button>
      {!narrow && <span className={s.note}>{COSTS_FOOT}</span>}
      <span className="grow" />
      <Button variant="primary" touch={narrow} onClick={() => void onSaveCosts()} heldReason={writeHeld ?? (costs.dirty ? null : 'Nothing changed yet.')}>Save costs</Button>
    </>
  ) : (
    <>
      {!narrow && liveNote}
      <span className="grow" />
      <Button touch={narrow} onClick={() => setDialog('edit')} heldReason={detailsHeld}><Pencil size={14} aria-hidden /> Edit details</Button>
      {data && closeShortShown(data) && (
        <Button touch={narrow} onClick={() => setDialog('close')} heldReason={!canManage ? MANAGE : busy ? 'Working…' : null}>Close short…</Button>
      )}
      {receivable && (
        <ReceiveLink href={receiveHref} held={receiveHeld} touch={narrow} wide={false} variant={hero?.action?.kind === 'arrive' || hero?.action?.kind === 'expect' ? 'secondary' : 'primary'}
          title="Opens Receive for this shipment">
          <ScanLine size={14} aria-hidden /> Receive
        </ReceiveLink>
      )}
    </>
  )

  const walk = linePart?.walk ?? null
  const nav = useMemo(() => (walk
    ? { ids: [...walk.ids], current: walk.current, onGo: walk.onGo, noun: 'line' }
    : { ids: list ? list.rows.map((r) => r.id) : [], current: shipmentId, onGo, noun: 'shipment', offset: list?.offset, total: list?.total }
  ), [walk, list, shipmentId, onGo])
  // ▲ / ▼ walk the list too (the DS takes J / K). Only while no dialog sits on top and the focus is not in the scrolling
  // body, a field, the tabs or a menu: there the arrows keep their own job. NEED (DS): DetailModal to take ▲ / ▼ itself.
  const stacked = undoOpen || !!lot || !!dialog
  const navRef = useRef(nav)
  navRef.current = nav
  useEffect(() => {
    if (stacked) return
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return
      if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
      const el = e.target instanceof Element ? e.target : null
      if (el && el.closest('.nds-modal-b, input, textarea, select, [role="tab"], [role="menu"], [role="menuitem"], [role="listbox"], [contenteditable="true"]')) return
      const dialogs = document.querySelectorAll('[role="dialog"]')
      if (dialogs.length !== 1) return
      const { ids, current, onGo: go } = navRef.current
      const at = ids.indexOf(current)
      const next = at < 0 ? null : ids[e.key === 'ArrowDown' ? at + 1 : at - 1]
      if (!next) return
      e.preventDefault()
      go(next)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [stacked])
  const listName = walk ? walk.name : list?.name ?? null
  const position = useCallback((place: number, total: number) => positionWords(listName, place, total), [listName])
  // Esc gives the focus back to the shipment's row (its name link in the list or card), even after ▲▼ moved on.
  const lineFocus = linePart?.returnFocusTo
  const returnFocusTo = useCallback(() => {
    if (lineFocus) return lineFocus()
    const id = typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(encodeURIComponent(shipmentId)) : shipmentId
    return document.querySelector<HTMLElement>(`a[href*="shipment=${id}"]`)
  }, [shipmentId, lineFocus])

  return (
    <>
      <DetailModal
        open
        onClose={onClose}
        title={title}
        subtitle={subtitle}
        meta={meta}
        actions={actions}
        lead={lead}
        fixedHeight
        tabs={failed ? undefined : tabs}
        activeTab={tab}
        onTabChange={(id) => onTab(id as WindowTab)}
        tabsLabel="Shipment sections"
        nav={nav}
        labels={{ position }}
        loading={loading}
        loadingBody={<Loading />}
        footer={footer}
        returnFocusTo={returnFocusTo}
      >
        {body}
      </DetailModal>
      {data && undoOpen && undo && <UndoDialog undo={undo} busy={busy} onKeep={() => setUndoOpen(false)} onUndo={doUndo} />}
      {lot && <LotDialog lot={lot} onClose={() => setLot(null)} nameOf={lotShipmentName} />}
      {data && head && dialog === 'edit' && (
        <EditDetailsDialog shipment={data} name={head.title} conflict={conflict} reading={!!current?.retrying} onReload={reloadAfterConflict}
          held={detailsHeld === 'Working…' ? null : detailsHeld} busy={busy} onSave={saveDetails} onClose={() => setDialog(null)} />
      )}
      {data && head && dialog === 'cancel' && (
        <CancelDialog shipment={data} name={head.poNumber ?? head.title} subtitle={head.subtitle} busy={busy} held={!canManage ? MANAGE : null}
          refused={cancelHeldOf(data, head.poNumber ?? head.title)} onKeep={() => setDialog(null)} onCancel={doCancel} onCloseShort={() => setDialog('close')} />
      )}
      {dialog === 'close' && (
        <CloseShortDialog shipmentId={shipmentId} name={head?.poNumber ?? head?.title ?? null} onClose={() => setDialog(null)}
          onStart={() => { note({ type: 'write' }); ownWriteAt.current = Date.now() }}
          onCancelInstead={() => setDialog('cancel')}
          onClosed={(words) => {
            setDialog(null)
            setFlash({ tone: 'success', title: words, desc: 'The shipment is closed. Its history has the reason.' })
            ownWriteAt.current = Date.now()
            emitInvalidation({ type: 'inbound.updated', id: shipmentId, meta: { source: 'window' } })
            void load(true)
          }} />
      )}
      {data && head && dialog === 'trash' && (
        <TrashDialog name={head.title} busy={busy} held={!canManage ? MANAGE : trashHeldOf(data)} onKeep={() => setDialog(null)} onTrash={() => doTrash(false)} />
      )}
    </>
  )
}
