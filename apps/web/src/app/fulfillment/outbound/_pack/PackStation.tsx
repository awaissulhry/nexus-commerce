'use client'

/**
 * Outbound › Pack › <order no.> (`/fulfillment/outbound/pack/<shipmentId>`, ov2/pack-station; boards O15PackStation,
 * O16SplitMeasureCustoms). One parcel, two columns:
 *
 *   Header     crumbs Fulfillment › Outbound › Pack › <order no.>, "Pack <order no.>", "<channel market> · <buyer>";
 *              Pack slip (the server's pack-slip.html), Problem (put it on the problem shelf with a reason), Pack home.
 *   Left       the scan card: Scan / Split, the order's tags and its batch; the scan box + Count (a scanner types the SKU
 *              and Enter), the scan ring beside the last scan (flash + sound, the Sound switch), a wrong scan's banner.
 *              Split swaps the box for a move column on the lines (O16).
 *              The lines (GridCard): Item · Scanned (a cell per unit); the toolbar "2 lines · 3 units". Scan log.
 *   Right      Label: the service the shipping rule chose and its price (POST /shipments/bulk-rates for this parcel),
 *              Compare rates (the order popup's Parcels), the ONE primary "Pack + print label · €" and Mark packed only.
 *              Box: weight (the gauge: the products' weight ± 25 %, the typed weight the needle), size, Saved boxes
 *              (fills the size). Customs: international parcels only (GET …/customs-preflight); a missing HS code holds
 *              the label, never Mark packed only.
 *
 * Pack + print label = POST …/pack, then the keyed POST …/print-label with the rate on screen (the Shipments buy: one
 * Idempotency-Key per parcel, a "bought, not recorded" answer kept). Its end (O15bPackPrint) replaces the scan, label and
 * box cards: bought → the next picked parcel (Pack home's Picked read) opens after 3 s unless "Stay here", Reprint label
 * (reprint-label: buys nothing); refused → the carrier's words, Try again · €, nothing opens by itself.
 * On a phone (O17PackPhone, PackPhone.tsx): one scan target, the lines n/m, the weight, ONE main button with the price.
 *
 * Who packed is the signed-in person (Outbound T3: the API reads the session; the page sends nothing).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, Boxes, ChevronLeft, FileText, ScanLine } from 'lucide-react'
import { Banner, Card, EmptyState, Field, Modal, ToastProvider, useActionConfirm, useNarrow, useToast } from '@/design-system/components'
import { FEEDBACK_FLASH_MS, confirmFeedback } from '@/design-system/floor'
import {
  GridCard, GridFooterStrip, GridKeyHint, NexusGrid, useGridShortcuts,
  type ColDef, type GridShortcut, type ICellRendererParams, type NexusGridProps,
} from '@/design-system/grid'
import { GridToolbar } from '@/design-system/patterns'
import { Button, Input, SegmentedControl, Select, Skeleton, Tag } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import { getBackendUrl } from '@/lib/backend-url'
import { fileUrl } from '@/lib/file-url'
import { commandKeyFor, sendCommand } from '@/lib/command-key'
import { emitInvalidation, useInvalidationChannel } from '@/lib/sync/invalidation-channel'
import { useOutboundEvents } from '@/lib/sync/use-outbound-events'
import Link from '@/lib/workspaces/Link'
import { useRouter } from '@/lib/workspaces/navigation'
import { usePageKeys } from '@/lib/page-keys'
import { OutboundFrame } from '../_shell/OutboundShell'
import { orderHref } from '../_lib/orderParam'
import { askFirstAsk } from '../_lib/askFirst'
import { notPaidAsk } from '../_lib/notPaid'
import { emptyTab, labelHref } from '../_lib/openPaper'
import { useScanGuard } from '../_lib/useScanGuard'
import { keyHintWords } from '../../_lib/keyHintWords'
import { outboundHref } from '../_lib/outboundRoutes'
import { refusalWords, type ShipmentRefusalBody } from '../_lib/shipmentAnswer'
import { OrderTags } from '../_ui/OrderTags'
import { buyLabel, reprintLabel } from '../shipments/_ship/shipmentsApi'
import { NOT_RECORDED, buyAnswer, buyBody } from '../shipments/_ship/shipmentsModel'
import { reprintUrl } from '../shipments/_ship/printedModel'
import { readUnrecorded, writeUnrecorded } from '../shipments/_ship/unrecordedStore'
import type { PickListAnswer } from '../_pick/pickModel'
import { moneyWords } from '../../_lib/money'
import { packNote } from '../_order/parcelsModel'
import { PICKED_QUERY, READ_PERMISSION, ratesFailed, ratesFrom, readFailWords, viaWords, type BulkRate, type RateRead } from './packHomeModel'
import { AUTO_NEXT_MS, REPRINT_WORDS, autoNextStatus, nextParcel, refusedBody, tryAgainWord, unclearBody, type NextRead, type PackEnd } from './autoNext'
import { stationHref } from './PackHomeParts'
import { PackPhone } from './PackPhone'
import {
  HOLD_REASONS, KEYS, MANAGE, SCANNER_HINT, SPLIT_INFO,
  PARCEL_CHANGED, SOUND_KEY, addExtra, canSplit, changedLinesNotice, countScan, holdReasonText, holdToast, leftWords, linesChanged, linesWords, logLine, packBody, packOnlyHeld, packedToast,
  measureError, notPickedNotice, parcelRef, phoneHeld, printHeld as printHeldReason, problemHeld, ringView, scanFlash, scanNotice, soundOn, splitPlan,
  splitToast, startForm, statusBlock, printWord, stepMove, whoWords, withBox,
  type CustomsPreflight, type Notice, type PackForm, type PackItem, type PackOrder, type PackShipment, type ScanCounts, type ScanExtras,
} from './packModel'
import { CustomsCard, ItemIdentity, LabelCard, LineCells, MoveControl, PackEndView, ScanHero, ScanLog, SoundSwitch, WeightGauge, type LastScan } from './PackStationParts'
import { SavedBoxes } from './SavedBoxes'
import s from './pack.module.css'
import { readFailedTitle } from '../../_lib/readErrorWords'
import { whenInSentence } from '../../_lib/whenWords'

const PACK_HOME = outboundHref('pack')
const api = (path: string) => `${getBackendUrl()}/api${path}`
const JSON_HEADERS = { 'Content-Type': 'application/json' }
const SCAN_ID = 'pack-station-scan'

type Mode = 'scan' | 'split'
type Busy = 'pack' | 'print' | 'split' | 'hold' | null
interface Result { tone: 'success' | 'info' | 'warning' | 'danger'; title: string; desc: string }

async function readJson<T>(path: string, init?: RequestInit): Promise<{ ok: boolean; status: number | null; body: T | null }> {
  try {
    const res = await fetch(api(path), { cache: 'no-store', ...init })
    return { ok: res.ok, status: res.status, body: await res.json().catch(() => null) as T | null }
  } catch {
    return { ok: false, status: null, body: null }
  }
}

// ── The lines grid ───────────────────────────────────────────────────────────────────────────────────────────────

interface LineRow { item: PackItem; scanned: number; extra: number; move: number }
interface LineContext { ref: { current: { step: (item: PackItem, by: 1 | -1) => void } } }
type Cell = ICellRendererParams<LineRow, unknown, LineContext>

const ROW_ID: NonNullable<NexusGridProps<LineRow>['getRowId']> = (p) => p.data.item.id
const ItemCell = ({ data }: Cell) => (data ? <ItemIdentity item={data.item} /> : null)
// Visual pass (P1 §3.4, board O15): one cell per unit, filled on a scan, a red cell per unit too many; "1 of 2 scanned".
const ScannedCell = ({ data }: Cell) => (data ? <LineCells item={data.item} scanned={data.scanned} extra={data.extra} /> : null)
const MoveCell = ({ data, context }: Cell) => (data ? <MoveControl item={data.item} move={data.move} onStep={(by) => context?.ref.current.step(data.item, by)} /> : null)

const DEFAULT_COLDEF: ColDef<LineRow> = { suppressHeaderMenuButton: true, sortable: false }
const BASE_COLUMNS: ColDef<LineRow>[] = [
  { colId: 'item', headerName: 'Item', valueGetter: (p) => p.data?.item.sku ?? '', cellRenderer: ItemCell, minWidth: 240, flex: 512 },
  // The value carries the red cells too, so one unit too many (the count unchanged) still redraws the cell.
  { colId: 'scanned', headerName: 'Scanned', valueGetter: (p) => (p.data ? `${p.data.scanned}+${p.data.extra}` : ''), cellRenderer: ScannedCell, minWidth: 200, flex: 321 },
]
const SPLIT_COLUMNS: ColDef<LineRow>[] = [
  ...BASE_COLUMNS,
  // Pinned: beside a wide "Scanned" it stood out of sight at 1280, and Split asks for exactly this number.
  { colId: 'move', headerName: 'Move to new parcel', valueGetter: (p) => p.data?.move ?? 0, cellRenderer: MoveCell, minWidth: 200, width: 210, pinned: 'right' },
]

export default function PackStation({ shipmentId }: { shipmentId: string }) {
  return (
    <ToastProvider>
      {/* A new parcel (auto-next, Open the next parcel now) starts a new station: no scans, end or form carried over. */}
      <Station key={shipmentId} shipmentId={shipmentId} />
    </ToastProvider>
  )
}

function Station({ shipmentId }: { shipmentId: string }) {
  const { toast } = useToast()
  const router = useRouter()
  const narrow = useNarrow()
  const { status: authStatus, has } = useAuth()
  const canManage = authStatus !== 'authed' || has('outbound.manage')

  // ── Reads: the parcel, its order (header), its batch, the customs check, the rule's rate ──
  const [shipment, setShipment] = useState<PackShipment | null>(null)
  const [readError, setReadError] = useState<{ words: string; missing: boolean } | null>(null)
  const [order, setOrder] = useState<PackOrder | null>(null)
  const [batch, setBatch] = useState<string | null>(null)
  const [customs, setCustoms] = useState<CustomsPreflight | null>(null)
  const [customsError, setCustomsError] = useState<string | null>(null)
  const [rate, setRate] = useState<RateRead | undefined>(undefined)
  const [rateAt, setRateAt] = useState<Date | null>(null)
  const [form, setForm] = useState<PackForm>({ weight: '', length: '', width: '', height: '' })

  // The price is for the weight on the scale (06-12): the label is bought with it, so a price for another weight is not sold.
  const scale = useRef<number | undefined>(undefined)
  const askedRate = useRef(0)
  const readRate = useCallback(async () => {
    const mine = ++askedRate.current
    setRate((r) => r ?? { state: 'reading' })
    const r = await readJson<{ results?: BulkRate[]; error?: unknown }>('/fulfillment/shipments/bulk-rates', { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ ids: [shipmentId], ...(scale.current ? { weightGrams: scale.current } : {}) }) })
    if (mine !== askedRate.current) return // a newer weight was asked meanwhile
    const read = r.ok ? ratesFrom([shipmentId], r.body)[shipmentId] : ratesFailed([shipmentId], r.status == null ? 'No answer from Nexus.' : readFailWords(r.status, r.body, 'the rate'))[shipmentId]
    setRate(read)
    setRateAt(new Date())
  }, [shipmentId])

  // Another weight on the scale: the price goes away at once, and the new one is asked when the packer stops typing.
  const typedGrams = packBody(form, []).weightGrams
  useEffect(() => {
    if (scale.current === typedGrams) return
    scale.current = typedGrams
    setRate({ state: 'reading' })
    const wait = window.setTimeout(() => void readRate(), 500)
    return () => window.clearTimeout(wait)
  }, [typedGrams, readRate])

  // The parcel on the screen, for a read that comes back later: the ticks were made on its lines.
  const shown = useRef<PackShipment | null>(null)
  const [changed, setChanged] = useState<Notice | null>(null)
  const soundNow = useRef(true)

  /**
   * Reads the parcel alone. `fresh`: the box fields start again from what the parcel stores (first read, after a split).
   * Other goods than before take the ticks and the weight away and say so loudly: the packer has the old goods in the hand.
   */
  const readParcel = useCallback(async (fresh: boolean): Promise<{ parcel?: PackShipment; changed?: boolean; failed?: { words: string; missing: boolean } }> => {
    const r = await readJson<PackShipment & ShipmentRefusalBody>(`/fulfillment/shipments/${encodeURIComponent(shipmentId)}`)
    if (!r.ok || !r.body) return { failed: { words: r.status == null ? 'No answer from Nexus.' : refusalWords(r.status, r.body, 'open the pack station'), missing: r.status === 404 } }
    const next: PackShipment = { ...r.body, items: Array.isArray(r.body.items) ? r.body.items : [] }
    const before = shown.current
    const other = !fresh && before !== null && linesChanged(before.items, next.items)
    shown.current = next
    setReadError(null)
    setShipment(next)
    if (fresh || other) setForm(startForm(next))
    if (fresh) setChanged(null)
    if (other) {
      setChanged(changedLinesNotice(before.items, next.items))
      setCounts({})
      setExtras({})
      setLast(null)
      setNotice(null)
      setMoves({})
      // "The label was refused, try again" belongs to the goods of before.
      setEnd((e) => (e?.kind === 'refused' ? null : e))
      confirmFeedback('error', { muted: !soundNow.current, haptics: true })
    }
    return { parcel: next, changed: other }
  }, [shipmentId])

  const load = useCallback(async (fresh: boolean) => {
    const { parcel: next, failed } = await readParcel(fresh)
    if (!next) { setReadError(failed ?? null); return }
    const [orderRead, batchRead, customsRead] = await Promise.all([
      next.orderId ? readJson<PackOrder>(`/fulfillment/outbound/orders/${encodeURIComponent(next.orderId)}`) : Promise.resolve(null),
      next.pickBatchId ? readJson<{ batch?: { code?: string } }>(`/fulfillment/pick-batches/${encodeURIComponent(next.pickBatchId)}`) : Promise.resolve(null),
      readJson<CustomsPreflight & { error?: unknown }>(`/fulfillment/shipments/${encodeURIComponent(shipmentId)}/customs-preflight`),
      readRate(),
    ])
    setOrder(orderRead?.ok ? orderRead.body : null)
    setBatch(batchRead?.ok ? batchRead.body?.batch?.code ?? null : null)
    if (customsRead.ok && customsRead.body) { setCustoms(customsRead.body); setCustomsError(null) }
    else { setCustoms(null); setCustomsError(customsRead.status == null ? 'No answer from Nexus.' : readFailWords(customsRead.status, customsRead.body, 'the customs check')) }
  }, [shipmentId, readParcel, readRate])
  useEffect(() => { void load(true) }, [load])

  const items = useMemo(() => shipment?.items ?? [], [shipment])
  const ref = parcelRef(shipmentId, order)

  // ── Scan ──
  const [mode, setMode] = useState<Mode>('scan')
  const [counts, setCounts] = useState<ScanCounts>({})
  const [notice, setNotice] = useState<Notice | null>(null)
  const [log, setLog] = useState<string[]>([])
  const [code, setCode] = useState('')
  const scanRef = useRef<HTMLInputElement>(null)
  // Visual pass (P1 §3.4): the ring's flash, the last-scan card, the red cells, what a screen reader hears, the sound.
  const [extras, setExtras] = useState<ScanExtras>({})
  const [last, setLast] = useState<LastScan | null>(null)
  const [flash, setFlash] = useState<'good' | 'bad' | null>(null)
  const [said, setSaid] = useState('')
  const [sound, setSound] = useState(true)
  soundNow.current = sound
  useEffect(() => { try { setSound(soundOn(window.localStorage.getItem(SOUND_KEY))) } catch { /* no storage: sound stays on */ } }, [])
  const toggleSound = useCallback((on: boolean) => {
    setSound(on)
    try { window.localStorage.setItem(SOUND_KEY, on ? 'on' : 'off') } catch { /* kept for this screen only */ }
  }, [])
  useEffect(() => {
    if (!flash) return
    const t = window.setTimeout(() => setFlash(null), FEEDBACK_FLASH_MS)
    return () => window.clearTimeout(t)
  }, [flash])
  const countCode = useCallback((raw: string) => {
    const result = countScan(items, counts, raw)
    if (result.outcome.kind === 'empty') return
    const outcome = result.outcome
    const line = logLine(outcome, new Date())
    const told = scanNotice(outcome, ref)
    setCounts(result.counts)
    setExtras((e) => addExtra(items, e, outcome))
    // A counted unit shows on the last-scan card (no banner); a wrong code or one too many keeps its banner.
    setNotice(told && told.tone !== 'success' ? told : null)
    if (outcome.kind === 'counted') setLast({ item: outcome.item, scanned: outcome.scanned })
    const kind = scanFlash(outcome)
    setFlash(kind)
    // A counted unit is said here (it has no banner); a wrong code or one too many is said by its own banner.
    setSaid(told && outcome.kind === 'counted' ? `${told.title}: ${told.detail}` : '')
    if (kind) confirmFeedback(kind === 'good' ? 'success' : 'error', { muted: !sound, haptics: true })
    if (line) setLog((l) => [line, ...l])
    setCode('')
    scanRef.current?.focus()
  }, [items, counts, ref, sound])
  const onCount = useCallback(() => countCode(code), [countCode, code])
  const restart = useCallback(() => { setCounts({}); setExtras({}); setLast(null); setNotice(null); setSaid(''); setLog([]); setChanged(null); scanRef.current?.focus() }, [])
  const left = leftWords(items, counts)

  // ── Split ──
  const [moves, setMoves] = useState<Record<string, number>>({})
  const split = useMemo(() => splitPlan(items, moves), [items, moves])
  const toMode = useCallback((next: string) => {
    setMode(next as Mode)
    setMoves({})
    if (next === 'scan') window.setTimeout(() => scanRef.current?.focus(), 0)
  }, [])
  const ctxRef = useRef({ step: (item: PackItem, by: 1 | -1) => setMoves((m) => stepMove(m, item, by)) })
  const context = useMemo<LineContext>(() => ({ ref: ctxRef }), [])
  const rows = useMemo<LineRow[]>(() => items.map((item) => ({ item, scanned: counts[item.id] ?? 0, extra: extras[item.id] ?? 0, move: moves[item.id] ?? 0 })), [items, counts, extras, moves])
  const ring = ringView(items, counts)

  // ── Writes ──
  const [busy, setBusy] = useState<Busy>(null)
  const [result, setResult] = useState<Result | null>(null)
  // Packed in this sitting: the toast says it. "Packed before" is for a parcel that somebody packed earlier, and its banner would push the page down.
  const [packedNow, setPackedNow] = useState(false)
  const status = shipment?.status ?? ''
  const unrecorded = shipment && readUnrecorded()[shipment.id] ? NOT_RECORDED : null
  const holdInput = { status, heldReason: shipment?.heldReason, items, counts, weight: form.weight, sizes: [form.length, form.width, form.height], busy: busy !== null, canManage }
  // An old tab or a link from before: the parcel went to the trash, and the order can have another one by now.
  const inTrash = shipment?.deletedAt ? 'This parcel is in the trash. The order can have another one: look at the order first.' : null
  const packHeld = inTrash ?? (shipment ? packOnlyHeld(holdInput) : 'Reading…')
  const printHeld = inTrash ?? (shipment ? printHeldReason({ ...holdInput, wait: shipment.wait, rate, customs, customsError: customs ? null : customsError, unrecorded }) : 'Reading…')

  const pack = useCallback(async (): Promise<boolean> => {
    // The goods as they are now, not as they were when the station was opened: the ticks were made on what stood here.
    const now = await readParcel(false)
    if (!now.parcel) { setResult({ tone: 'danger', title: 'Not packed', desc: `The parcel could not be read again: ${now.failed?.words ?? ''} Nothing was packed.` }); return false }
    // Other goods: the loud line stands already; the price and the customs check are read again.
    if (now.changed) { void load(false); return false }
    const res = await readJson<ShipmentRefusalBody>(`/fulfillment/shipments/${encodeURIComponent(shipmentId)}/pack`, {
      method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(packBody(form, items, now.parcel.version, log)),
    })
    if (res.ok) { setChanged(null); return true }
    // It changed in this very moment.
    if (res.body?.code === PARCEL_CHANGED) void load(false)
    setResult({ tone: 'danger', title: 'Not packed', desc: res.status == null ? 'No answer from Nexus: reload to see whether it was packed.' : refusalWords(res.status, res.body, 'pack') })
    return false
  }, [shipmentId, form, items, readParcel, load])

  const packOnly = useCallback(async () => {
    if (packHeld) return
    setBusy('pack')
    setResult(null)
    try {
      if (!(await pack())) return
      setPackedNow(true)
      toast(packedToast(ref), 'success')
      emitInvalidation({ type: 'shipment.updated', id: shipmentId })
      await load(false)
    } finally {
      setBusy(null)
    }
  }, [packHeld, pack, toast, ref, shipmentId, load])

  // Somebody changes the order in the office while the box is open here: the station hears it, and looks when it comes back
  // to the front. Only a newer parcel reads the rest again (a price is asked at the carrier).
  useOutboundEvents()
  const working = useRef(false)
  working.current = busy !== null
  const look = useCallback(async () => {
    const seen = shown.current?.version
    if (seen === undefined || working.current) return
    const r = await readJson<PackShipment>(`/fulfillment/shipments/${encodeURIComponent(shipmentId)}`)
    if (working.current || (r.ok ? r.body?.version === shown.current?.version : r.status !== 404)) return
    await load(false)
  }, [shipmentId, load])
  useInvalidationChannel(['shipment.updated', 'shipment.deleted'], (event) => { if (!event.id || event.id === shipmentId) void look() })
  useEffect(() => {
    const onFocus = () => { void look() }
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [look])

  // ── The end after Pack + print label (O15b) ──
  const [end, setEnd] = useState<PackEnd | null>(null)
  const [next, setNext] = useState<NextRead>({ state: 'reading' })
  const [stay, setStay] = useState(false)

  /** The next parcel: the Picked read Pack home's "Next to pack" uses, oldest first, this one skipped. */
  const readNext = useCallback(async () => {
    setNext({ state: 'reading' })
    const r = await readJson<PickListAnswer & { error?: unknown }>(`/fulfillment/pick-list?${PICKED_QUERY}`)
    setNext(r.ok ? nextParcel(r.body, shipmentId) : { state: 'failed', why: r.status == null ? 'No answer from Nexus.' : readFailWords(r.status, r.body, 'the picked parcels', READ_PERMISSION.pickList) })
  }, [shipmentId])

  /** Opened inside the press (a tab opened after the answer is blocked); the label's address follows. */
  const openTab = () => {
    return emptyTab()
  }

  /** The keyed buy at the rate on screen; its answer becomes the end. The parcel is packed already. */
  const buy = useCallback(async (tab: Window | null) => {
    if (rate?.state !== 'ok') { tab?.close(); return }
    const r = await buyLabel(shipmentId, buyBody(rate.rate))
    const a = buyAnswer(r.status, r.body, ref)
    if (a.kind === 'bought') {
      if (a.labelUrl && tab) tab.location.href = labelHref(shipmentId)
      else tab?.close()
      setStay(false)
      setEnd({ kind: 'bought', service: rate.rate.serviceName, via: viaWords(rate.rate), paid: a.paidEur != null ? moneyWords(a.paidEur, 'EUR') : null, tracking: a.tracking, labelUrl: a.labelUrl })
      void readNext()
    } else {
      tab?.close()
      if (a.kind === 'notRecorded') {
        writeUnrecorded({ ...readUnrecorded(), [shipmentId]: { ref, orderId: shipment?.orderId ?? null, key: r.key, body: r.sent } })
        setEnd({ kind: 'unclear', tone: 'danger', title: a.banner.title, body: unclearBody(a.banner.desc) })
      } else if (a.kind === 'unsure') {
        setEnd({ kind: 'unclear', tone: a.banner.tone, title: a.banner.title, body: unclearBody(a.banner.desc) })
      } else {
        setEnd({ kind: 'refused', title: a.banner.title, body: refusedBody(viaWords(rate.rate), r.body?.error, a.banner.title, a.banner.desc), rereadRate: a.rereadRate })
        if (a.rereadRate) void readRate()
      }
    }
    emitInvalidation({ type: 'shipment.updated', id: shipmentId })
  }, [rate, shipmentId, ref, shipment, readNext, readRate])

  // One question before a label that a person should look at first, or that nobody paid yet.
  const { ask, element: labelQuestion } = useActionConfirm()
  const why = shipment?.askFirst
  const packAndPrint = useCallback(async () => {
    if (printHeld || rate?.state !== 'ok') return
    const question = why ? askFirstAsk(ref, why, rate.rate.notPaid) : rate.rate.notPaid ? notPaidAsk(ref) : null
    if (question && !(await ask(question))) return
    const tab = openTab()
    setBusy('print')
    setResult(null)
    try {
      if (!(await pack())) { tab?.close(); return }
      emitInvalidation({ type: 'shipment.updated', id: shipmentId })
      await buy(tab)
      await load(false)
    } finally {
      setBusy(null)
    }
  }, [printHeld, rate, pack, shipmentId, buy, load, ask, why, ref])

  const tryAgainHeld = busy ? 'Working…' : rate?.state === 'ok' ? null : rate?.state === 'none' ? `No price: ${rate.why.replace(/[.!?]+$/, '')}` : 'Reading the price…'
  const tryAgain = useCallback(async () => {
    if (tryAgainHeld) return
    const tab = openTab()
    setBusy('print')
    try {
      if ((await readParcel(false)).changed) tab?.close()
      else await buy(tab)
      await load(false)
    } finally {
      setBusy(null)
    }
  }, [tryAgainHeld, buy, load, readParcel])

  const reprint = useCallback(async () => {
    const tab = openTab()
    const r = await reprintLabel(shipmentId)
    const url = reprintUrl(r.status, r.body)
    if (!url) {
      tab?.close()
      toast(r.ok ? REPRINT_WORDS.noLabel : r.status == null ? 'No answer from Nexus: press Reprint label again.' : refusalWords(r.status, r.body, 'reprint the label'), 'danger')
    } else if (tab) {
      tab.location.href = labelHref(shipmentId)
      toast(REPRINT_WORDS.opened, 'success')
    } else {
      toast(REPRINT_WORDS.blocked, 'warning')
    }
  }, [shipmentId, toast])

  // Auto-next: a bought end with a next parcel opens it after 3 s; Stay here, a refusal or leaving the end stops it.
  const auto = end ? autoNextStatus(end, next, stay) : null
  const nextId = next.state === 'found' ? next.row.id : null
  useEffect(() => {
    if (!auto?.going || !nextId) return
    const t = window.setTimeout(() => router.push(stationHref(nextId)), AUTO_NEXT_MS)
    return () => window.clearTimeout(t)
  }, [auto?.going, nextId, router])

  const splitHeld = !canManage ? MANAGE : !canSplit(status) ? `This parcel is ${status.toLowerCase().replace(/_/g, ' ')}: it cannot be split now` : busy ? 'Working…' : split.heldReason
  const doSplit = useCallback(async () => {
    if (splitHeld) return
    setBusy('split')
    setResult(null)
    try {
      // One key per Split intent (COMMAND_SCOPES): a resend after a lost answer replays, never makes a second parcel.
      const { response, body } = await sendCommand<{ created?: { id?: string } } & ShipmentRefusalBody>(commandKeyFor(`split:${shipmentId}`), api(`/fulfillment/shipments/${encodeURIComponent(shipmentId)}/split`), {
        method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ items: split.items }),
      })
      if (!response.ok) { setResult({ tone: 'danger', title: 'Not split', desc: refusalWords(response.status, body, 'split it') }); return }
      toast(splitToast(ref, split.units), 'success')
      emitInvalidation({ type: 'shipment.created', id: body?.created?.id })
      // The lines changed: the scans start again on what stays in this parcel.
      setCounts({})
      setExtras({})
      setLast(null)
      setNotice(null)
      setLog([])
      toMode('scan')
      await load(true)
    } catch (e) {
      setResult({ tone: 'danger', title: 'Not split', desc: e instanceof Error ? e.message : 'No answer from Nexus: reload to see whether it was split.' })
    } finally {
      setBusy(null)
    }
  }, [splitHeld, shipmentId, split, toast, ref, toMode, load])

  // ── Problem shelf ──
  const [holdOpen, setHoldOpen] = useState(false)
  const [reason, setReason] = useState<string>(HOLD_REASONS[0])
  const [note, setNote] = useState('')
  const [holdError, setHoldError] = useState<string | null>(null)
  const holdHeld = shipment ? problemHeld(status, canManage, busy !== null) : 'Reading…'
  const openHold = useCallback(() => { if (!holdHeld) { setHoldError(null); setHoldOpen(true) } }, [holdHeld])
  const doHold = useCallback(async () => {
    setBusy('hold')
    setHoldError(null)
    try {
      const text = holdReasonText(reason, note)
      const res = await readJson<ShipmentRefusalBody>(`/fulfillment/shipments/${encodeURIComponent(shipmentId)}/hold`, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ reason: text }) })
      if (!res.ok) { setHoldError(res.status == null ? 'No answer from Nexus: reload to see whether it was held.' : refusalWords(res.status, res.body, 'hold it')); return }
      setHoldOpen(false)
      setNote('')
      toast(holdToast(ref, text), 'success')
      emitInvalidation({ type: 'shipment.updated', id: shipmentId })
      await load(false)
    } finally {
      setBusy(null)
    }
  }, [reason, note, shipmentId, toast, ref, load])

  // ── The parcel waits (the buyer was asked, or somebody holds the order) ──
  const [freeing, setFreeing] = useState(false)
  const orderId = shipment?.orderId ?? null
  const release = useCallback(async (shipAnyway = false) => {
    if (!orderId) return
    setFreeing(true)
    try {
      const res = await readJson<ShipmentRefusalBody & { skipped?: Array<{ detail?: string }> }>('/fulfillment/outbound/orders/release', { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ orderIds: [orderId], ...(shipAnyway ? { shipAnyway: true } : {}) }) })
      if (!res.ok) { setResult({ tone: 'danger', title: 'Not released', desc: res.status == null ? 'No answer from Nexus: reload to see whether it waits.' : refusalWords(res.status, res.body, 'release it') }); return }
      const stays = res.body?.skipped?.[0]
      if (stays) { setResult({ tone: 'warning', title: 'Not released', desc: stays.detail ?? 'It does not wait any more. Read the parcel again.' }); await load(false); return }
      setResult(null)
      toast(`${ref} released: you can print its label.`, 'success')
      emitInvalidation({ type: 'shipment.updated', id: shipmentId })
      await load(false)
      // The button that had the focus is gone.
      scanRef.current?.focus()
    } finally {
      setFreeing(false)
    }
  }, [orderId, toast, ref, shipmentId, load])
  // The wait ends by itself: the page reads the parcel again at that moment, nobody has to reload.
  const waitUntil = shipment?.wait?.until ?? null
  useEffect(() => {
    if (!waitUntil) return
    const ms = Math.min(Math.max(1_000, Date.parse(waitUntil) - Date.now() + 1_000), 2 ** 31 - 1)
    const t = window.setTimeout(() => void load(false), ms)
    return () => window.clearTimeout(t)
  }, [waitUntil, load])

  const printSlip = useCallback(() => {
    window.open(fileUrl(`/api/fulfillment/shipments/${encodeURIComponent(shipmentId)}/pack-slip.html`), '_blank', 'noopener')
  }, [shipmentId])

  // ── Keys (the ONE key hint sits in the lines' footer) ──
  const hostRef = useRef<HTMLDivElement>(null)
  // A scan while the scan box has no focus is a scan: no letter of it is a key (the "P" of a code bought a label, 06-11).
  // The phone's scan box listens to the whole page itself.
  const alone = useScanGuard({
    enabled: !!shipment && !narrow,
    onScan: (scanned) => {
      if (end) { toast(`${ref} is done. Open the next parcel, then scan ${scanned} again.`, 'warning'); return }
      if (mode !== 'scan') setMode('scan')
      countCode(scanned)
      window.setTimeout(() => scanRef.current?.focus(), 0)
    },
  })
  const shortcuts: GridShortcut[] = [
    { key: '/', label: KEYS.scan, run: alone(() => { if (mode !== 'scan') toMode('scan'); scanRef.current?.focus() }) },
    { key: 's', label: KEYS.mode, run: alone(() => toMode(mode === 'scan' ? 'split' : 'scan')) },
    { key: 'p', label: KEYS.print, run: alone(() => void packAndPrint()), disabled: printHeld ?? false },
    { key: 'm', label: KEYS.pack, run: alone(() => void packOnly()), disabled: packHeld ?? false },
    { key: 'h', label: KEYS.problem, run: alone(openHold), disabled: holdHeld ?? false },
  ]
  const hints = useGridShortcuts(hostRef, shortcuts, { enabled: !!shipment, fromPage: true })
  const keyHints = useMemo(() => [SCANNER_HINT, ...keyHintWords(hints).map((h) => ({ ...h, disabled: false }))], [hints])
  usePageKeys(keyHintWords(hints))

  const actions = (
    <>
      <Button size="sm" onClick={printSlip}><FileText size={13} aria-hidden /> Pack slip</Button>
      <Button size="sm" onClick={openHold} heldReason={holdHeld}><AlertTriangle size={13} aria-hidden /> Problem</Button>
      <Button size="sm" asChild><Link href={PACK_HOME}><ChevronLeft size={13} aria-hidden /> Pack home</Link></Button>
    </>
  )

  if (!canManage) {
    return (
      <OutboundFrame kind="sheet" title="Pack">
        <div className={s.page}>
          <Card padded><EmptyState icon={<AlertTriangle size={20} aria-hidden />} title="You cannot pack here" description={MANAGE} /></Card>
        </div>
      </OutboundFrame>
    )
  }

  if (readError) {
    return (
      <OutboundFrame kind="sheet" title="Pack">
        <div className={s.page}>
          <Card padded>
            <EmptyState
              title={readError.missing ? 'This parcel does not exist' : readFailedTitle('the parcel')}
              description={readError.words}
              action={readError.missing
                ? <Button size="sm" asChild><Link href={PACK_HOME}>Pack home</Link></Button>
                : <Button size="sm" onClick={() => void load(true)}>Try again</Button>}
            />
          </Card>
        </div>
      </OutboundFrame>
    )
  }

  if (!shipment) {
    return (
      <OutboundFrame kind="sheet" title="Pack">
        <div className={s.page} aria-busy="true" aria-label="Reading the parcel">
          <div className={s.two}>
            <div className={s.col}><Skeleton height={140} /><Skeleton height={180} /></div>
            <div className={s.col}><Skeleton height={200} /><Skeleton height={160} /></div>
          </div>
        </div>
      </OutboundFrame>
    )
  }

  const blocked = inTrash ?? statusBlock(status, shipment.heldReason)
  const notPicked = notPickedNotice(status)
  const set = (key: keyof PackForm) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [key]: e.target.value }))
  const compareHref = shipment.orderId ? orderHref(`${PACK_HOME}/${encodeURIComponent(shipmentId)}?section=parcels`, shipment.orderId, shipmentId) : null
  const orderLink = shipment.orderId ? orderHref(`${PACK_HOME}/${encodeURIComponent(shipmentId)}`, shipment.orderId, shipmentId) : null

  // ── The lines (GridCard): Item · Ordered · Scanned · State (+ Move in Split); the ONE key hint in its footer ──
  const linesCard = (
    <GridCard
      toolbar={(
        <GridToolbar
          count={linesWords(items)}
          right={log.length > 0 ? <Button size="sm" variant="link" onClick={restart}>Start the scans again</Button> : undefined}
        />
      )}
      footer={<GridFooterStrip><GridKeyHint placement="pager" hints={keyHints} /></GridFooterStrip>}
    >
      <NexusGrid<LineRow>
        // Another set of columns is another grid: AG does not share the width again when one column is added.
        key={mode}
        // `plain`: the grid is as tall as its rows (audit r2: AG's autoHeight kept a 150 px empty band under 1–2 lines).
        plain
        plainMaxHeight={2000}
        rows="two-line"
        rowData={rows}
        getRowId={ROW_ID}
        columnDefs={mode === 'split' ? SPLIT_COLUMNS : BASE_COLUMNS}
        defaultColDef={DEFAULT_COLDEF}
        context={context}
        suppressCellFocus={false}
      />
    </GridCard>
  )

  const endView = end ? (
    <PackEndView
      end={end}
      parcelRef={ref}
      next={next}
      stay={stay}
      onOpenNext={() => { if (nextId) router.push(stationHref(nextId)) }}
      onStay={() => setStay(true)}
      onReprint={() => void reprint()}
      onPackHome={() => router.push(PACK_HOME)}
      tryAgain={{ word: tryAgainWord(rate), held: tryAgainHeld, onPress: () => void tryAgain() }}
      onOtherRate={compareHref ? () => router.push(compareHref) : null}
      onLabelToBuy={() => router.push(outboundHref('shipments', { tab: 'label_to_buy' }))}
      onOpenOrder={orderLink ? () => router.push(orderLink) : null}
    />
  ) : null
  const wait = !blocked && !end ? shipment.wait : undefined
  const wants = shipment && ['DRAFT', 'READY_TO_PICK', 'PICKED', 'PACKED'].includes(status) ? packNote(shipment.labelExtras) : null
  const banners = (
    <>
      {wants && <Banner tone="info" title={wants} />}
      {wait && (
        <Banner tone="warning" title={wait.until ? `This parcel waits until ${whenInSentence(wait.until)}` : 'Do not ship this parcel'}
          action={wait.until ? <Button size="sm" touch={narrow} onClick={() => void release()} heldReason={freeing ? 'Working…' : null}>Release</Button>
            : wait.blocked ? <Button size="sm" touch={narrow} onClick={() => void release(true)} heldReason={freeing ? 'Working…' : null}>Ship anyway</Button> : undefined}>
          {wait.reason.replace(/[.!?]+$/, '')}. {wait.until ? 'Pack it if you like, but print no label yet. After that time it ships as ordered.' : wait.blocked ? 'Print no label. Ship it anyway, or open the order to cancel it.' : 'Put it aside. Open the order to see the answer.'}
        </Banner>
      )}
      {why && !wait && !blocked && !end && (
        <Banner tone="warning" title="Look at this order first" action={orderLink ? <Button size="sm" touch={narrow} asChild><Link href={orderLink}>Open the order</Link></Button> : undefined}>
          {why}. You can pack it. Nexus asks once before it buys the label.
        </Banner>
      )}
      {blocked && !end && (
        <Banner tone="warning" title="Not packable now" action={status === 'ON_HOLD' ? <Button size="sm" asChild><Link href={outboundHref('shipQueue', { tab: 'held' })}>Problem shelf</Link></Button> : undefined}>
          {blocked}
        </Banner>
      )}
      {!blocked && !end && notPicked && (
        <Banner tone="info" title={notPicked.title} action={<Button size="sm" touch={narrow} asChild><Link href={outboundHref('pickLists')}>{notPicked.link}</Link></Button>}>
          {notPicked.words}
        </Banner>
      )}
      {!blocked && !end && status === 'PACKED' && !result && !packedNow && (
        <Banner tone="info" title="Packed before">Packing again stores the new weight and size.</Banner>
      )}
      {changed && !end && (
        <Banner tone={changed.tone} title={changed.title} onDismiss={() => setChanged(null)}>{changed.detail}</Banner>
      )}
      {result && (
        <Banner tone={result.tone} title={result.title} onDismiss={() => setResult(null)}>
          {result.desc}
        </Banner>
      )}
    </>
  )

  const holdModal = (
    <Modal
      open={holdOpen}
      onClose={() => setHoldOpen(false)}
      title={`Put ${ref} on the problem shelf?`}
      subtitle={'It is held with your reason and leaves Pack until someone releases\u00a0it.'}
      footer={(
        <>
          <Button onClick={() => setHoldOpen(false)}>Cancel</Button>
          <Button variant="warning" onClick={() => void doHold()} heldReason={busy === 'hold' ? 'Working…' : null}>Put on the problem shelf</Button>
        </>
      )}
    >
      <div className={s.modalBody}>
        {holdError && <Banner tone="danger" title="Not held">{holdError}</Banner>}
        <Field label="Reason" htmlFor="pack-hold-reason">
          <Select id="pack-hold-reason" value={reason} onChange={(e) => setReason(e.target.value)}>
            {HOLD_REASONS.map((r) => <option key={r} value={r}>{r}</option>)}
          </Select>
        </Field>
        <Field label="Note" htmlFor="pack-hold-note">
          <Input id="pack-hold-note" value={note} onChange={(e) => setNote(e.target.value)} placeholder="What is wrong, for the person who fixes it" />
        </Field>
      </div>
    </Modal>
  )
  const tags = order?.channel ? <OrderTags channel={order.channel} fulfilment={order.fulfilment} prime={!!order.isPrime} business={!!order.isBusinessOrder} payment={shipment.payment} hideChannel /> : null

  // ── Phone (O17) ──
  if (narrow) {
    const labelLine = rate?.state === 'ok'
      ? <>Label: {rate.rate.serviceName} · {viaWords(rate.rate)} · <b>{moneyWords(rate.rate.priceEur, 'EUR')}</b>.</>
      : rate?.state === 'none' ? `Label: no price: ${rate.why.replace(/[.!?]+$/, '')}.` : 'Label: reading the price…'
    return (
      <OutboundFrame kind="sheet" title="Pack" crumb={ref}>
        <PackPhone
          parcelRef={ref}
          who={whoWords(order)}
          tags={<>{tags}{batch && <Tag tone="info">{batch}</Tag>}</>}
          top={<>{banners}{endView}</>}
          ended={!!end}
          items={items}
          counts={counts}
          extras={extras}
          last={last}
          flash={flash}
          said={said}
          sound={sound}
          onSound={toggleSound}
          onScan={countCode}
          notice={notice ? <Banner tone={notice.tone} title={notice.title}>{notice.detail}</Banner> : null}
          leftText={left.text}
          weight={form.weight}
          onWeight={(value) => setForm((f) => ({ ...f, weight: value }))}
          expectedGrams={shipment.suggestedWeightGrams}
          labelLine={labelLine}
          printWord={printWord(rate)}
          printHeld={busy === 'print' ? 'Packing and buying the label…' : phoneHeld(printHeld)}
          onPrint={() => void packAndPrint()}
          problemHeld={holdHeld}
          onProblem={openHold}
        />
        {holdModal}
        {labelQuestion}
      </OutboundFrame>
    )
  }

  // ── Desktop: the end after a buy (O15b) ──
  if (end) {
    return (
      <OutboundFrame kind="sheet" title={`Pack ${ref}`} subtitle={whoWords(order) || undefined} crumb={ref} actions={actions}>
        <div ref={hostRef} className={s.page}>
          {banners}
          {endView}
          <div className={s.endCol}>
            {linesCard}
            <ScanLog log={log} />
          </div>
        </div>
        {holdModal}
        {labelQuestion}
      </OutboundFrame>
    )
  }

  return (
    <OutboundFrame kind="sheet" title={`Pack ${ref}`} subtitle={whoWords(order) || undefined} crumb={ref} actions={actions}>
      <div ref={hostRef} className={s.page}>
        {banners}

        <div className={s.two}>
          <div className={s.col}>
            {/* ── Scan / Split ── */}
            <Card padded>
              <div className={s.scan}>
                <div className={s.row}>
                  <SegmentedControl
                    ariaLabel="Scan or split"
                    value={mode}
                    onChange={toMode}
                    options={[
                      { value: 'scan', label: 'Scan', icon: <ScanLine size={13} aria-hidden /> },
                      { value: 'split', label: 'Split', icon: <Boxes size={13} aria-hidden /> },
                    ]}
                  />
                  <span className={s.grow} />
                  <SoundSwitch on={sound} onChange={toggleSound} />
                  <span className={s.tags}>
                    {tags}
                    {batch && <Tag tone="info">{batch}</Tag>}
                  </span>
                </div>
                {mode === 'scan' ? (
                  <>
                    <form className={s.scanForm} onSubmit={(e) => { e.preventDefault(); onCount() }}>
                      <Field label="Scan items" htmlFor={SCAN_ID} className={s.scanField}>
                        <Input
                          id={SCAN_ID}
                          ref={scanRef}
                          autoFocus
                          autoComplete="off"
                          autoCapitalize="characters"
                          spellCheck={false}
                          enterKeyHint="enter"
                          placeholder="Scan or type a SKU"
                          leadingIcon={<ScanLine size={15} aria-hidden />}
                          value={code}
                          onChange={(e) => setCode(e.target.value)}
                        />
                      </Field>
                      <Button type="submit" heldReason={code.trim() ? undefined : 'Scan or type a SKU first'}>Count</Button>
                    </form>
                    <ScanHero done={ring.done} total={ring.total} text={ring.text} last={last} flash={flash} said={said} />
                    {notice && (
                      <Banner tone={notice.tone} title={notice.title}>{notice.detail}</Banner>
                    )}
                  </>
                ) : (
                  <>
                    <Banner tone="info">{SPLIT_INFO}</Banner>
                    <div className={s.row}>
                      <Button variant="primary" onClick={() => void doSplit()} heldReason={splitHeld}><Boxes size={13} aria-hidden /> {split.word}</Button>
                      <Button onClick={() => toMode('scan')}>Cancel</Button>
                    </div>
                  </>
                )}
              </div>
            </Card>

            {linesCard}

            <ScanLog log={log} />
          </div>

          <div className={s.col}>
            <LabelCard
              rate={rate}
              readAt={rateAt}
              compare={compareHref ? <Button size="sm" variant="link" asChild><Link href={compareHref}>Compare rates</Link></Button> : null}
              printHeld={busy === 'print' ? 'Packing and buying the label…' : printHeld}
              packHeld={busy === 'pack' ? 'Packing…' : packHeld}
              onPrint={() => void packAndPrint()}
              onPack={() => void packOnly()}
            />

            {/* ── Box ── */}
            <Card header="Box" description="Weight is needed for the label" headingLevel={2}>
              <div className={s.stack}>
                <Field label="Weight" required error={measureError(form.weight)}>
                  <Input inputMode="decimal" value={form.weight} onChange={set('weight')} suffix="g" />
                </Field>
                {/* Visual pass (P1 §3.4): the gauge replaces the hint and the check line ("expected 0.90–1.50"). */}
                <WeightGauge expectedGrams={shipment.suggestedWeightGrams} typed={form.weight} parcelRef={ref} />
                <div className={s.fields}>
                  <Field label="Length" error={measureError(form.length)}><Input inputMode="decimal" value={form.length} onChange={set('length')} suffix="cm" /></Field>
                  <Field label="Width" error={measureError(form.width)}><Input inputMode="decimal" value={form.width} onChange={set('width')} suffix="cm" /></Field>
                  <Field label="Height" error={measureError(form.height)}><Input inputMode="decimal" value={form.height} onChange={set('height')} suffix="cm" /></Field>
                </div>
                <span><SavedBoxes onPick={(box) => setForm((f) => withBox(f, box))} /></span>
              </div>
            </Card>

            {customs?.isInternational && <CustomsCard customs={customs} />}
            {customsError && !customs && (
              <Banner tone="warning" title="The customs check could not be read" action={<Button size="sm" onClick={() => void load(false)}>Try again</Button>}>
                {customsError}
              </Banner>
            )}
          </div>
        </div>
      </div>

      {holdModal}
    </OutboundFrame>
  )
}
