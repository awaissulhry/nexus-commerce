'use client'

/**
 * ISR v2 IN-7 — Inbound › Receive (`/fulfillment/inbound/receive`, boards I20 desk start, I21 line open, I22 over-receipt,
 * I23 409, I43 done summary). A floor screen in the Inbound frame; the flow strip is not drawn here (by design).
 *
 *   Desk (I20)       the scan box (an item finds its open line on any shipment, oldest ETA first; a PO no., reference,
 *                    ASN or tracking opens that shipment), Today on the dock, Pick a shipment (here now, then on the
 *                    way), This session, Waiting for a decision, On this desk.
 *   Shipment (I21)   `?shipment=<id>&line=<id>`: the scan box (scan = +1 on the open line; another SKU saves the open
 *                    line and opens that one; Enter on an empty box saves), the lines, This session, and the line card:
 *                    the scan ring + last scan, Count now (−, +, −10, +10, Rest of expected), the Quality check split
 *                    (DS BucketSplit), lot / expiry / supplier lot / bin, photos and a note, Damaged, Save.
 *   Over (I22)       a count above what is still to come is asked every time; nothing is booked until a choice.
 *   409 (I23)        the server's sentence + "Load the new numbers"; the count stays; "Add my n on top".
 *   Done (I43)       what came in, what is in Quality check, what is still to come.
 *
 * Every write: ONE key per tap (reused only by "Try again" of that same tap), the total the screen saw, and the
 * server's words on a refusal (`receiveModel.ts`). Live: the inbound stream + a 30 s poll + a read on focus; the
 * line's count is measured from the total seen when the person began it (a live change shows as "Moved +n").
 *
 * Close short… (header and the Done summary) opens THE Close short dialog (`_closeShort`, IN-9, ruling L3). Left out here (their units): several matches
 * of a scan (I24, IN-8: here the desk marks the shipments to pick from), wrong item / undo last (IN-8), the phone
 * receive with the camera (IN-10).
 */
import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject, type RefObject } from 'react'
import { useSearchParams } from 'next/navigation'
import { ArrowLeft, Camera, Check, ExternalLink, Inbox, Info, ListChecks, Lock, Minus, Package, PencilLine, Plus, RefreshCw, ShieldAlert, X } from 'lucide-react'
import { StageBar } from '@/design-system/charts/stage-bar'
import { CountMeter } from '@/design-system/charts/count-meter'
import { Banner, Card, DateField, EmptyState, Field, Modal, Thumbnail, ToastProvider, useNarrow, useToast } from '@/design-system/components'
import { CameraScan, confirmFeedback, FEEDBACK_FLASH_MS, WEDGE_DEFAULTS } from '@/design-system/floor'
import { PhotoCapture, type CapturedPhoto } from '@/design-system/components/PhotoCapture'
import { LiveNote } from '@/design-system/patterns'
import { Button, Input, Skeleton, Tag, Toggle } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import { emitInvalidation, type InvalidationType } from '@/lib/sync/invalidation-channel'
import { useInboundEvents } from '@/lib/sync/use-inbound-events'
import { usePolledList } from '@/lib/sync/use-polled-list'
import { countProblem, typedCount } from '@/lib/typed-count'
import Link from '@/lib/workspaces/Link'
import { usePageRouter } from '../../_area/pageRouter'
import { needsPermission } from '../../_lib/heldWords'
import { RefreshFailedBanner } from '../../_ui/AreaStates'
import { ReadError } from '../../_ui/ReadError'
import { NO_ACCESS, isNoAccess, readErrorOf } from '../_arrivals/arrivalsExtras'
import { SHIPMENT_WINDOW } from '../_lib/inboundParams'
import { INBOUND_ROOT, inboundRoute } from '../_lib/inboundRoutes'
import { parseReceiveParams, receiveHref } from '../_lib/inboundParams'
import { withWindow } from '../../_area/window/windowParam'
import { InboundFrame, useInboundStripReading } from '../_shell/InboundShell'
import { useSupplyStatusChanged } from '../../_area/supply/useSupplyLive'
import { urgentReadOf, urgentReadWords } from '../_lib/urgentModel'
import { atStakeWords } from '../_shell/inboundStripModel'
import { qcHref as qcPage } from '../_qc/qcModel'
import { getCandidates, findShipments, getShipment, postPhoto, postProblem, postReceive, postRelease, postScrap, type CallAnswer } from './receiveApi'
import {
  DESK_LIST_QUERY, HERE_STATUSES, NO_SPLIT, ON_THE_WAY_STATUSES,
  afterSaveWords, applyOverChoice, candidatesOf, daysLate, deskOrderWords, deskRows, dockUnits, doneSummary, inOfExpected, fillAllBody, keysBooked,
  lastReceiptValues, lineForCode, lineTitle, movedDetail, movedTitle, movementOf, newTapKey, overReceipt, overShipmentBody,
  qcLeader, receiveAnswer, receiveBody, refusedRow, releaseBody, releaseWords, saveHeld, saveLine, saveWords, scrapBody, sessionRow, shipmentName,
  shipmentTotals, splitForCount, supplierName, toGo, totalsWords, unitCostWords,
  type LotBin, type OverChoice, type OverReceipt, type ReceiveLine, type ReceiveShipment, type SessionRow, type Split,
} from './receiveModel'
import { CloseShortDialog } from '../_closeShort/CloseShortDialog'
import { CartonCard } from './carton'
import { createPhoneWedge } from './phoneWedge'
import { NoMatchPanel, ScanPickerModal } from './scanParts'
import {
  barcodeNoMatchWords, cartonAdd, cartonApply, cartonBody, cartonDamaged, cartonLineKey, cartonOverNext, cartonRow, cartonSplit, cartonUnits,
  elsewhereWords, looksLikeBarcode, matchWords, newCarton, noMatchWords, pickRows, type Carton, type PickRow,
} from './scanEdges'
import { UndoLastModal } from './undoLast'
import { WrongItemModal } from './wrongItem'
import { DoneSummaryModal, LineTile, OverReceiptModal, QualitySplit, RefusalNote, SessionLog, ShipmentTile, SoundSwitch, ScanBox, type Refusal } from './ReceiveParts'
import s from './receive.module.css'

const EVENTS: InvalidationType[] = ['inbound.created', 'inbound.updated', 'inbound.received', 'inbound.discrepancy', 'inbound.cancelled']
const LIST = '/api/fulfillment/inbound'
const SOUND_KEY = 'nexus.receive.scanSound'
const MANAGE = needsPermission('Manage inbound', 'receive')
const CHECKING = 'Checking your access…'
const SUBTITLE_DESK = 'Scan to start. Floor screen: big targets, sound and flash on every scan.'
const OPEN_STATUSES = [...HERE_STATUSES, ...ON_THE_WAY_STATUSES].join(',')

type Flash = 'good' | 'bad' | null
interface Pending { shipmentId: string; lineId: string | null; count: number; via?: string | null }

export default function ReceiveClient() {
  return (
    <ToastProvider>
      <Receive />
    </ToastProvider>
  )
}

/** The desk's state that outlives a switch between the desk and a shipment: the session log, the sound, a scan carried over. */
function Receive() {
  const search = useSearchParams()
  const params = useMemo(() => parseReceiveParams(search?.toString() ?? ''), [search])
  const router = usePageRouter()
  const { status: authStatus, has, user } = useAuth()
  const checking = authStatus === 'loading'
  const canManage = authStatus !== 'authed' || has('inbound.manage')
  const who = user?.displayName ?? null

  const [session, setSession] = useState<SessionRow[]>([])
  const addRow = useCallback((row: SessionRow) => setSession((rows) => [row, ...rows.filter((r) => r.id !== row.id)]), [])
  const patchRow = useCallback((id: string, patch: Partial<SessionRow>) => setSession((rows) => rows.map((r) => (r.id === id ? { ...r, ...patch } : r))), [])

  const [sound, setSound] = useState(true)
  useEffect(() => { try { setSound(window.localStorage.getItem(SOUND_KEY) !== 'off') } catch { /* no storage: on */ } }, [])
  const toggleSound = useCallback((on: boolean) => {
    setSound(on)
    try { window.localStorage.setItem(SOUND_KEY, on ? 'on' : 'off') } catch { /* this visit only */ }
  }, [])

  const [flash, setFlash] = useState<Flash>(null)
  useEffect(() => {
    if (!flash) return
    const t = window.setTimeout(() => setFlash(null), FEEDBACK_FLASH_MS)
    return () => window.clearTimeout(t)
  }, [flash])
  const feedback = useCallback((kind: 'good' | 'bad') => {
    setFlash(kind)
    confirmFeedback(kind === 'good' ? 'success' : 'error', { muted: !sound, haptics: true })
  }, [sound])

  const pending = useRef<Pending | null>(null)
  const go = useCallback((shipmentId: string | null, lineId: string | null = null, carry: number = 0, via: string | null = null) => {
    pending.current = shipmentId && carry > 0 ? { shipmentId, lineId, count: carry, via } : null
    router.replace(receiveHref({ shipment: shipmentId, line: lineId }), { scroll: false })
  }, [router])

  // I46: Undo of the newest save of this session (the log's Undo, or U outside a text field).
  const { toast } = useToast()
  const [undoRow, setUndoRow] = useState<SessionRow | null>(null)
  const sessionRef = useRef(session)
  sessionRef.current = session
  const openUndo = useCallback((row?: SessionRow) => {
    const r = row ?? sessionRef.current[0]
    if (r && !r.refused && r.units > 0) setUndoRow(r)
  }, [])
  const undone = useCallback((row: SessionRow) => {
    setUndoRow(null)
    addRow(row)
    emitInvalidation({ type: 'inbound.received', id: row.shipmentId })
    toast(`${row.sku}: the receipt is undone. ${row.detail ?? ''}`.trim(), 'success')
  }, [addRow, toast])

  // The scan box keeps the focus: a scanner's keys typed while focus sits on a button or nothing go to the box.
  const scanRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    let lastKeyAt = 0
    const onKey = (e: KeyboardEvent) => {
      if (e.key.length !== 1 || e.ctrlKey || e.metaKey || e.altKey) return
      const at = e.timeStamp
      const inBurst = at - lastKeyAt < WEDGE_DEFAULTS.maxKeyGapMs * 2
      lastKeyAt = at
      const el = document.activeElement as HTMLElement | null
      if (el && (el.isContentEditable || el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT')) return
      if (el?.closest('[role="dialog"]') || el?.getAttribute('role') === 'spinbutton') return
      // U = Undo, typed by a person: not inside a scanner's burst, and only where the scan box is (not the phone line card).
      if ((e.key === 'u' || e.key === 'U') && !inBurst && scanRef.current && !document.querySelector('[role="dialog"]')) {
        e.preventDefault()
        openUndo()
        return
      }
      scanRef.current?.focus({ preventScroll: true })
    }
    document.addEventListener('keydown', onKey, true)
    return () => document.removeEventListener('keydown', onKey, true)
  }, [])

  const shared = { session, addRow, patchRow, sound, toggleSound, flash, feedback, go, scanRef, canManage, checking, who, pending, openUndo }
  const undoModal = undoRow ? (
    <UndoLastModal row={undoRow} feedback={feedback} held={canManage ? null : MANAGE} onClose={() => { setUndoRow(null); scanRef.current?.focus({ preventScroll: true }) }} onDone={undone} />
  ) : null

  if (authStatus === 'authed' && !has('inbound.manage')) {
    return (
      <InboundFrame kind="page" title="Receive" subtitle={SUBTITLE_DESK}>
        <EmptyState icon={<Lock size={20} aria-hidden />} title={NO_ACCESS.title} description={NO_ACCESS.hint} />
      </InboundFrame>
    )
  }
  return (
    <>
      {params.shipment
        ? <ShipmentDesk key={params.shipment} shipmentId={params.shipment} lineId={params.line} {...shared} />
        : <DeskStart {...shared} />}
      {undoModal}
    </>
  )
}

interface Shared {
  session: SessionRow[]
  addRow: (row: SessionRow) => void
  patchRow: (id: string, patch: Partial<SessionRow>) => void
  sound: boolean
  toggleSound: (on: boolean) => void
  flash: Flash
  feedback: (kind: 'good' | 'bad') => void
  go: (shipmentId: string | null, lineId?: string | null, carry?: number, via?: string | null) => void
  scanRef: RefObject<HTMLInputElement | null>
  canManage: boolean
  checking: boolean
  who: string | null
  pending: MutableRefObject<Pending | null>
  openUndo: (row?: SessionRow) => void
}

/** A live read with the server's words kept for the states (as Arrivals: a 403 = no permission). */
function useLiveRead<T>(url: string | null) {
  const stream = useInboundEvents()
  const poll = usePolledList<T>({ url, intervalMs: 30_000, invalidationTypes: EVENTS })
  const readError = readErrorOf(poll.error)
  return {
    data: poll.data, updatedAt: poll.lastFetchedAt, live: stream.connected, loading: poll.loading, refresh: poll.refetch,
    error: poll.error, readError,
    refreshFailed: poll.error !== null && poll.data !== null,
    readFailed: poll.error !== null && poll.data === null,
  }
}

function SessionCard({ rows: all, onUndo, cartons = false }: { rows: SessionRow[]; onUndo?: (row: SessionRow) => void; cartons?: boolean }) {
  const rows = cartons ? all.filter((r) => r.carton) : all
  const units = rows.reduce((a, r) => a + r.units, 0)
  return (
    <Card>
      <div className={s.cardHead}>
        <h2 className={s.cardTitle}>{cartons ? 'Cartons saved' : 'This session'}</h2>
        <span className={s.muted}>{cartons ? 'Each carton is one save' : rows.length ? 'Newest first · kept until you leave Receive' : `${units} units`}</span>
      </div>
      {rows.length ? <SessionLog rows={rows} onUndo={cartons ? undefined : onUndo} /> : cartons ? (
        <EmptyState title="No carton saved yet" description="Scan the items of one carton, then Save carton: one save books every line in it." />
      ) : (
        <EmptyState title="Nothing received yet" description="Scan an item and Receive opens its line. Each save shows here, newest first, with Undo on the last one." />
      )}
    </Card>
  )
}

// ── I20: the desk start ─────────────────────────────────────────────────────────────────────────────────────────────

function DeskStart({ session, sound, toggleSound, flash, feedback, go, scanRef, checking, openUndo }: Shared) {
  const narrow = useNarrow()
  const list = useLiveRead<{ items?: ReceiveShipment[] }>(`${LIST}?${DESK_LIST_QUERY}`)
  const strip = useInboundStripReading()
  const now = list.updatedAt ?? 0
  const rows = useMemo(() => deskRows(list.data?.items ?? [], now || Date.now()), [list.data, now])
  const dock = dockUnits(rows)
  const leader = qcLeader(rows)
  // X07: urgent tags and order; a SKU's supply status changed (lane F's live hint) → the desk reads again.
  const urgentNote = urgentReadOf(list.data)
  useSupplyStatusChanged({ enabled: true, onEvent: list.refresh })

  const [code, setCode] = useState('')
  const [note, setNote] = useState<{ words: string; tone: 'bad' | null } | null>(null)
  const [picks, setPicks] = useState<{ ids: Set<string>; lines: Map<string, string> } | null>(null)
  const [busy, setBusy] = useState(false)
  const [camera, setCamera] = useState(false)
  const [cameraLive, setCameraLive] = useState(false)
  // I24: a SKU open on several shipments → pick one (oldest expected first; Enter takes it).
  const [picker, setPicker] = useState<{ code: string; rows: PickRow[] } | null>(null)

  const scan = useCallback(async (raw: string) => {
    const text = raw.trim()
    if (!text || busy) return
    setBusy(true)
    setCode('')
    try {
      const cands = candidatesOf((await getCandidates(text)).body)
      if (cands.length === 1) {
        feedback('good')
        go(cands[0].shipment.id, cands[0].itemId, 1, matchWords(cands[0], text))
        return
      }
      if (cands.length > 1) {
        feedback('good')
        setPicks(null)
        setPicker({ code: text, rows: pickRows(cands, list.data?.items ?? []) })
        const via = matchWords(cands[0], text)
        setNote({ words: `${via ? `${via}: ` : ''}${text} is on ${cands.length} open shipments: pick one.`, tone: null })
        return
      }
      const found: CallAnswer<{ items?: ReceiveShipment[] }> = await findShipments<ReceiveShipment>(text, OPEN_STATUSES)
      const hits = (found.body?.items ?? []).filter((x) => x.type !== 'FBA' && x.type !== 'TRANSFER')
      if (found.status == null || (found.status >= 400 && found.status !== 404)) {
        feedback('bad')
        setNote({ words: `Could not look up ${text}: ${found.status == null ? 'Nexus did not answer' : `Nexus answered ${found.status}`}. Scan it again.`, tone: 'bad' })
      } else if (hits.length === 1) {
        feedback('good')
        go(hits[0].id)
      } else if (hits.length > 1) {
        feedback('good')
        setPicks({ ids: new Set(hits.map((h) => h.id)), lines: new Map() })
        setNote({ words: `${hits.length} shipments match ${text}: pick one below.`, tone: null })
      } else {
        feedback('bad')
        setPicks(null)
        setNote({ words: looksLikeBarcode(text) ? `${noMatchWords(text)} ${barcodeNoMatchWords(text)}` : noMatchWords(text), tone: 'bad' })
      }
    } finally {
      setBusy(false)
      scanRef.current?.focus({ preventScroll: true })
    }
  }, [busy, feedback, go, scanRef, list.data])

  const open = (id: string) => {
    const line = picks?.lines.get(id) ?? null
    go(id, line, line ? 1 : 0)
  }

  const liveNote = <LiveNote updatedAt={list.updatedAt} live={list.live} failed={list.refreshFailed} reading={list.loading} onRefresh={list.refresh} touch={narrow} />
  // A phone: 44 px icons in the header (as Arrivals, I40); the live note moves above the scan box.
  const actions = narrow ? (
    <>
      <SoundSwitch on={sound} onChange={toggleSound} phone />
      <Button asChild size="sm" variant="quiet" className={`icon ${s.phoneIcon}`} touch><Link href={INBOUND_ROOT} aria-label="Arrivals" title="Arrivals"><Inbox size={18} aria-hidden /></Link></Button>
    </>
  ) : (
    <>
      {liveNote}
      <SoundSwitch on={sound} onChange={toggleSound} />
      <Button asChild size="sm"><Link href={INBOUND_ROOT}>Arrivals</Link></Button>
    </>
  )
  const qcHref = qcPage()
  const problemsLive = inboundRoute('problems').live
  const noAccess = list.readFailed && isNoAccess(list.readError)
  const total = dock.here + dock.onTheWay

  const shipmentList = (group: typeof rows.here) => group.map((row) => (
    <ShipmentTile
      key={row.shipment.id}
      row={row}
      href={receiveHref({ shipment: row.shipment.id })}
      picked={picks?.ids.has(row.shipment.id)}
      onOpen={() => open(row.shipment.id)}
    />
  ))

  return (
    <InboundFrame kind="page" title="Receive" subtitle={SUBTITLE_DESK} actions={actions}>
      <div className={s.page}>
        {narrow && liveNote}
        <RefreshFailedBanner thing="the shipments" error={list.refreshFailed ? list.readError?.words ?? 'Nexus did not answer.' : null} at={list.updatedAt} onRetry={list.refresh} reading={list.loading} />
        <div className={s.top}>
          <ScanBox
            ref={scanRef}
            label="Scan an item, a PO number or a packing list"
            placeholder={narrow ? 'Scan or type' : 'Scan or type a SKU, PO no., reference, ASN or tracking'}
            value={code}
            onChange={setCode}
            onScan={(c) => void scan(c)}
            flash={flash}
            busy={busy}
            note={note?.words ?? 'An item finds its open line on any shipment, oldest ETA first. A PO no., reference, ASN or tracking opens that shipment.'}
            noteTone={note?.tone}
            action={narrow ? (
              <Button touch variant="quiet" className={`icon ${s.phoneIcon}`} aria-label="Camera scan" title="Camera scan" aria-pressed={camera} onClick={() => { setCameraLive(!camera); setCamera(!camera) }}>
                <Camera size={18} aria-hidden />
              </Button>
            ) : undefined}
          />
          {narrow && camera && (
            <CameraScan
              open={cameraLive}
              trigger="button"
              onOpenChange={(v) => { setCameraLive(v); if (!v) scanRef.current?.focus({ preventScroll: true }) }}
              onScan={(c) => { setCamera(false); setCameraLive(false); void scan(c) }}
              hint="Reads EAN-13/8, Code 128/39, QR and UPC labels that carry the SKU. iPhone Safari cannot read barcodes: use a Bluetooth scanner there."
            />
          )}
          <StageBar
            label="Today on the dock"
            title="Today on the dock"
            summary={list.data ? <>Units to receive <b>{dock.here}</b> units here · <b>{dock.onTheWay}</b> on the way</> : undefined}
            noun="units"
            status={list.data ? 'ready' : list.readFailed ? 'failed' : 'loading'}
            segments={[
              { id: 'here', label: 'Here now', value: list.data ? dock.here : null, tone: 'cat-1', heldReason: 'Nothing here to receive' },
              { id: 'way', label: 'On the way', value: list.data ? dock.onTheWay : null, tone: 'neutral', heldReason: 'Nothing on the way' },
            ]}
            selected={null}
            summaryTitle={total ? `${dock.here} units here, ${dock.onTheWay} on the way` : undefined}
          />
        </div>

        <div className={s.two}>
          <Card>
            <div className={s.cardHead}>
              <h2 className={s.cardTitle}>Pick a shipment</h2>
              <span className={s.muted}>{deskOrderWords(rows)}</span>
              <span className={s.grow} />
              <Button asChild size="sm" variant="quiet"><Link href={INBOUND_ROOT}>All arrivals</Link></Button>
            </div>
            <div className={s.cardBody}>
              {urgentNote && !noAccess && <p className={s.muted}>{urgentReadWords(urgentNote)}</p>}
              {noAccess ? (
                <EmptyState icon={<Lock size={20} aria-hidden />} title={NO_ACCESS.title} description={NO_ACCESS.hint} />
              ) : list.readFailed ? (
                <ReadError thing="the shipments to receive" error={list.readError?.words ?? 'Nexus did not answer.'} shown={false} onRetry={list.refresh} reading={list.loading} />
              ) : !list.data || checking ? (
                <>{[0, 1, 2].map((i) => <Skeleton key={i} height={72} />)}</>
              ) : rows.here.length + rows.onTheWay.length === 0 ? (
                <EmptyState title="Nothing to receive" description="Shipments show here when they arrive, and on the way once they are sent. New ones: Arrivals › New inbound." />
              ) : (
                <>
                  {shipmentList(rows.here)}
                  {rows.onTheWay.length > 0 && <p className={s.groupLabel}>On the way · receiving early is allowed</p>}
                  {shipmentList(rows.onTheWay)}
                </>
              )}
            </div>
          </Card>

          <div className={s.col}>
            <SessionCard rows={session} onUndo={openUndo} />
            <Card>
              <div className={s.cardBody}>
                <h2 className={s.cardTitle}>Waiting for a decision</h2>
                <div className={s.decide}>
                  <span>{strip ? <><b>{strip.qc.units}</b> units in Quality check{leader ? ` · ${leader.units} from ${leader.name}` : ''}</> : 'Reading…'}</span>
                  <Button asChild size="sm"><Link href={qcHref}>Quality check</Link></Button>
                  <span>{strip ? <><b>{strip.problems.open}</b> open problems{atStakeWords(strip.problems) ? ` · ${atStakeWords(strip.problems)}` : ''}</> : 'Reading…'}</span>
                  {problemsLive
                    ? <Button asChild size="sm"><Link href={`${INBOUND_ROOT}/problems`}>Problems</Link></Button>
                    : <Button size="sm" heldReason="Coming later: the Problems page. Problems show in each shipment until then.">Problems</Button>}
                </div>
              </div>
            </Card>
            <Card>
              <div className={s.cardBody}>
                <h2 className={s.cardTitle}>On this desk</h2>
                <p className={s.muted}>A Bluetooth or USB scanner types into the scan field and presses Enter. The field takes the focus back after every save.</p>
                <p className={s.muted}>On a phone: the same page; the camera comes with the phone receive.</p>
              </div>
            </Card>
          </div>
        </div>
        <p className={s.foot}>Scanning an item with no shipment open finds its open line, oldest ETA first; several → you pick.</p>
      </div>
      {picker && (
        <ScanPickerModal
          code={picker.code}
          rows={picker.rows}
          onClose={() => { setPicker(null); scanRef.current?.focus({ preventScroll: true }) }}
          onPick={(row) => { setPicker(null); go(row.shipmentId, row.itemId, 1) }}
        />
      )}
    </InboundFrame>
  )
}

// ── I21–I23, I43: one shipment ──────────────────────────────────────────────────────────────────────────────────────

interface OpenLine {
  lineId: string
  /** The line's received total when the person began this count: the save's `expectedReceived`. */
  base: number
  count: number
  /** What stands in the count field while it is no whole number ("12,5"): it stays there, and nothing is saved from it. */
  odd?: string | null
  split: Split
  lotBin: LotBin
  /** The bin the line card started with (the last receipt's), for its hint. */
  lastBin: string | null
}

/** A save that got no answer: "Try again" sends exactly this again (same key). */
interface PendingSave { key: string; lineId: string; base: number; count: number; split: Split; lotBin: LotBin; scrapReason: string; report: OverReceipt | null }

function ShipmentDesk({ shipmentId, lineId, session, addRow, patchRow, sound, toggleSound, flash, feedback, go, scanRef, canManage, checking, who, pending, openUndo }: Shared & { shipmentId: string; lineId: string | null }) {
  const narrow = useNarrow()
  const { toast } = useToast()
  const read = useLiveRead<ReceiveShipment>(`${LIST}/${encodeURIComponent(shipmentId)}`)
  const ship = read.data && read.data.id === shipmentId ? read.data : null
  const lines = useMemo(() => ship?.items ?? [], [ship])
  const totals = ship ? shipmentTotals(ship) : null
  const name = ship ? shipmentName(ship) : '…'
  const held = !canManage ? MANAGE : checking ? CHECKING : null
  // GET …/:id has no supplier name; the list row of the same shipment has it (one read, by its PO no.).
  const [supplier, setSupplier] = useState<string | null>(null)
  const poNumber = ship?.purchaseOrder?.poNumber ?? null
  useEffect(() => {
    if (!poNumber) return
    let live = true
    void findShipments<ReceiveShipment>(poNumber, OPEN_STATUSES).then((r) => {
      const row = r.body?.items?.find((x) => x.id === shipmentId)
      if (live && row) setSupplier(supplierName(row))
    })
    return () => { live = false }
  }, [poNumber, shipmentId])

  // ── The open line ──
  const [open, setOpen] = useState<OpenLine | null>(null)
  const liveLine = open ? lines.find((l) => l.id === open.lineId) ?? null : null
  const openLine = useCallback((line: ReceiveLine, count: number) => {
    const last = lastReceiptValues(line)
    setOpen({
      lineId: line.id, base: line.quantityReceived, count, split: splitForCount(NO_SPLIT, count),
      lotBin: { lot: last.lot ?? '', expiry: last.expiry ?? '', supplierLot: last.supplierLot ?? '', bin: last.bin ?? '', note: '' },
      lastBin: last.bin,
    })
  }, [])
  // IB-8: a desk scan by barcode says which code matched once the line is open.
  const carriedVia = useRef<string | null>(null)
  // The address names the line; it opens once its row is read (a scan carried from the desk counts 1).
  useEffect(() => {
    if (!lineId) { setOpen(null); return }
    if (open?.lineId === lineId) return
    const line = lines.find((l) => l.id === lineId)
    if (!line) return
    const mine = pending.current && pending.current.shipmentId === shipmentId && pending.current.lineId === lineId ? pending.current : null
    const carry = mine ? mine.count : 0
    carriedVia.current = mine?.via ?? null
    pending.current = null
    openLine(line, carry)
  }, [lineId, lines, open?.lineId, openLine, pending, shipmentId])

  const setCount = useCallback((next: number) => {
    setOpen((o) => (o ? { ...o, odd: null, count: Math.max(0, Math.floor(next)), split: splitForCount(o.split, Math.max(0, Math.floor(next))) } : o))
  }, [])
  const setLotBin = useCallback((patch: Partial<LotBin>) => setOpen((o) => (o ? { ...o, lotBin: { ...o.lotBin, ...patch } } : o)), [])

  // ── States of a write ──
  const [busy, setBusy] = useState(false)
  const [conflict, setConflict] = useState<{ title: string; detail: string; now: number; was: number } | null>(null)
  const [refusal, setRefusal] = useState<Refusal | null>(null)
  const [retrySave, setRetrySave] = useState<PendingSave | null>(null)
  const [overAsk, setOverAsk] = useState<OverReceipt | null>(null)
  const [scrapAsk, setScrapAsk] = useState<{ choice: OverChoice | null } | null>(null)
  const [scrapReason, setScrapReason] = useState('')
  const [fillAsk, setFillAsk] = useState(false)
  const [doneOpen, setDoneOpen] = useState(false)
  const [closeOpen, setCloseOpen] = useState(false)
  const [closedNote, setClosedNote] = useState<string | null>(null)
  const [note, setNote] = useState<{ words: string; tone: 'bad' | null } | null>(null)
  useEffect(() => {
    if (!open || !carriedVia.current) return
    setNote({ words: `${carriedVia.current} · +1 on the open line · ${open.count} counted.`, tone: null })
    carriedVia.current = null
  }, [open])
  const [noteOpen, setNoteOpen] = useState(false)
  // Phone (IN-10, board I28): the camera scan card, open between reads.
  const [cameraScan, setCameraScan] = useState(false)
  // The camera itself: it closes on its own when it cannot be used (blocked, no camera, no barcode reader) and then says
  // why in the card, so the card stays in the page; the scan box under it keeps working.
  const [cameraLive, setCameraLive] = useState(false)
  const nextAfterSave = useRef<{ lineId: string } | null>(null)
  const [camera, setCamera] = useState(false)
  const [code, setCode] = useState('')
  const [lineFilter, setLineFilter] = useState<'togo' | 'all'>('all')
  // ── IN-8 scan edges: a scan with no line here (I24), the wrong item (I44), the carton (I45) ──
  const [noMatch, setNoMatch] = useState<{ code: string; title: string } | null>(null)
  const [wrongOpen, setWrongOpen] = useState(false)
  const [cartonMode, setCartonMode] = useState(false)
  const [carton, setCarton] = useState<Carton>(() => newCarton(1))
  const [cartonLotBin, setCartonLotBin] = useState<LotBin>({ lot: '', expiry: '', supplierLot: '', bin: '', note: '' })
  const [cartonDecided, setCartonDecided] = useState<Record<string, OverChoice>>({})
  const [cartonOver, setCartonOver] = useState<{ line: ReceiveLine; over: OverReceipt } | null>(null)
  /** A carton save that got no answer: Try again sends it again with the same key. */
  const [cartonRetry, setCartonRetry] = useState<{ key: string; carton: Carton; report: Array<{ line: ReceiveLine; over: OverReceipt }> } | null>(null)

  const focusScan = useCallback(() => window.setTimeout(() => scanRef.current?.focus({ preventScroll: true }), 0), [scanRef])

  /** Re-read the shipment now (after a write) and hand back the fresh copy. */
  const reread = useCallback(async (): Promise<ReceiveShipment | null> => {
    const fresh = await getShipment<ReceiveShipment>(shipmentId)
    read.refresh()
    return fresh.status === 200 && fresh.body ? fresh.body : null
  }, [shipmentId, read])

  /** Send one save (a new tap, or "Try again" of the same tap). */
  const send = useCallback(async (p: PendingSave) => {
    const line = lines.find((l) => l.id === p.lineId)
    if (!line) return false
    setBusy(true)
    setRefusal(null)
    setConflict(null)
    const at = Date.now()
    try {
      const res = await postReceive(shipmentId, receiveBody(line, p.base, p.split, p.key, p.lotBin))
      const answer = receiveAnswer(res.status, res.body)
      let booked = answer.kind === 'booked'
      let fresh: ReceiveShipment | null = null
      if (answer.kind === 'moved') {
        // Our own earlier booking (a retry after a lost answer) is found by its keys: booked once, not "changed meanwhile".
        fresh = await reread()
        const freshLine = fresh?.items.find((l) => l.id === p.lineId)
        if (keysBooked(freshLine, p.key, p.split) === 'all') booked = true
        else {
          const mine = answer.conflicts.find((c) => c.itemId === p.lineId) ?? { itemId: p.lineId, sku: line.sku, quantityReceived: freshLine?.quantityReceived ?? p.base }
          setConflict({ title: movedTitle(mine), detail: movedDetail(p.count, false), now: mine.quantityReceived, was: p.base })
          addRow(refusedRow({ key: p.key, at, shipmentId, line, words: `line moved ${p.base} → ${mine.quantityReceived}`, tag: 'Refused' }))
          setRetrySave(null)
          feedback('bad')
          return false
        }
      }
      if (!booked && answer.kind !== 'booked') {
        if (answer.kind === 'unknown') {
          setRetrySave(p)
          setRefusal({ title: 'Not sure it was saved', words: answer.sentence, retry: true })
        } else {
          setRetrySave(null)
          setRefusal({ title: answer.kind === 'denied' ? 'Not allowed' : 'Not saved', words: answer.sentence, retry: false })
          addRow(refusedRow({ key: p.key, at, shipmentId, line, words: answer.sentence, tag: answer.kind === 'refused' && answer.code ? `Refused · ${answer.code}` : 'Refused' }))
        }
        feedback('bad')
        return false
      }
      setRetrySave(null)
      const row = sessionRow({ key: p.key, at, shipmentId, line, split: p.split, lotBin: p.lotBin, who })
      addRow(row)
      // Scrap = received as failed, then scrapped with its reason; the over-shipment goes to Problems.
      const afterWords: string[] = []
      if (p.split.scrap > 0) {
        const res = await postScrap(shipmentId, line.id, scrapBody(p.key, p.split, line.quantityFailed ?? 0, p.scrapReason))
        if (res.status == null || res.status >= 300) afterWords.push(`The ${p.split.scrap} to scrap are in Quality check as failed: the scrap was not booked (${receiveAnswer(res.status, res.body).kind === 'unknown' ? 'no answer' : (res.body as { error?: string } | null)?.error ?? `Nexus answered ${res.status}`}). Scrap them there.`)
      }
      if (p.report) {
        // IB-9 — the report's key comes from the save tap's key (kept for Try again): a retried save records it once.
        const res = await postProblem(shipmentId, { ...overShipmentBody(line, p.report), idempotencyKey: `${p.key}:over` })
        if (res.status == null || res.status >= 300) afterWords.push(`The over-shipment problem was not recorded (${res.status == null ? 'no answer' : (res.body as { error?: string } | null)?.error ?? `Nexus answered ${res.status}`}). Report it from the shipment.`)
      }
      emitInvalidation({ type: 'inbound.received', id: shipmentId })
      fresh = fresh ?? (await reread())
      const freshLine = fresh?.items.find((l) => l.id === line.id) ?? null
      const movement = movementOf(freshLine, p.key)
      if (movement) patchRow(row.id, { movementId: movement })
      feedback('good')
      toast(`${line.sku}: ${saveWords(p.split).replace(/^Save · /, '')} saved.`, 'success')
      if (afterWords.length) setRefusal({ title: 'Saved, with a gap', words: afterWords.join(' '), retry: false })
      // No Back after a save: the line stays open at its new total, count 0.
      const next = nextAfterSave.current
      nextAfterSave.current = null
      const nextLine = next ? fresh?.items.find((l) => l.id === next.lineId) : null
      if (nextLine) {
        go(shipmentId, nextLine.id, 1)
      } else if (freshLine) {
        openLine(freshLine, 0)
      }
      return true
    } finally {
      setBusy(false)
      focusScan()
    }
  }, [lines, shipmentId, reread, addRow, patchRow, who, feedback, toast, go, openLine, focusScan])

  /** Save the open line: asks the over-receipt question (I22) and the scrap reason first. */
  const save = useCallback(async (choice: OverChoice | null = null, reason: string | null = null): Promise<boolean> => {
    if (!open || !liveLine || busy || held || open.odd != null) return false
    if (saveHeld(open.count, open.split)) return false
    const over = overReceipt(liveLine, open.base, open.count)
    if (over && !choice) { setOverAsk(over); return false }
    const applied = over && choice ? applyOverChoice(choice, over, open.split) : { count: open.count, split: open.split, report: null }
    if (applied.split.scrap > 0 && reason == null) { setScrapAsk({ choice }); return false }
    setOverAsk(null)
    setScrapAsk(null)
    if (applied.count === 0) { setOpen((o) => (o ? { ...o, count: 0, split: NO_SPLIT } : o)); return false }
    return send({
      key: newTapKey(), lineId: open.lineId, base: open.base, count: applied.count, split: applied.split, lotBin: open.lotBin,
      scrapReason: reason ?? '', report: applied.report && over ? { ...over, over: applied.report } : null,
    })
  }, [open, liveLine, busy, held, send])

  /** I23: read the line again, keep the count; the next save is measured from the new total. */
  const loadNew = useCallback(async () => {
    const fresh = await reread()
    const line = fresh?.items.find((l) => l.id === open?.lineId)
    if (line) setOpen((o) => (o ? { ...o, base: line.quantityReceived } : o))
    setConflict(null)
    focusScan()
    return line ?? null
  }, [reread, open?.lineId, focusScan])
  const addOnTop = useCallback(async () => {
    const line = await loadNew()
    if (!line || !open) return
    const over = overReceipt(line, line.quantityReceived, open.count)
    if (over) setOverAsk(over)
    else {
      // The base moved: save with the new base (setOpen is async, so send directly).
      void send({ key: newTapKey(), lineId: open.lineId, base: line.quantityReceived, count: open.count, split: open.split, lotBin: open.lotBin, scrapReason: '', report: null })
    }
  }, [loadNew, open, send])


  // ── Fill all expected (header) ──
  const fillAll = useCallback(async () => {
    if (!ship) return
    setFillAsk(false)
    setBusy(true)
    setRefusal(null)
    const key = newTapKey()
    const body = fillAllBody(ship.items, key)
    try {
      const res = await postReceive(shipmentId, body)
      const answer = receiveAnswer(res.status, res.body)
      if (answer.kind === 'booked' || answer.kind === 'moved') {
        const units = body.items.reduce((a, it) => a + it.quantityReceived - it.expectedReceived, 0)
        if (answer.kind === 'moved') setRefusal({ title: 'Some lines moved meanwhile', words: `${answer.sentence} The other lines were booked. Load the new numbers and check them.`, retry: false })
        else toast(`${units} units booked as good on ${body.items.length} lines.`, 'success')
        emitInvalidation({ type: 'inbound.received', id: shipmentId })
        const fresh = await reread()
        if (open && fresh) {
          const l = fresh.items.find((x) => x.id === open.lineId)
          if (l) openLine(l, 0)
        }
        feedback(answer.kind === 'booked' ? 'good' : 'bad')
      } else {
        setRefusal({ title: 'Not saved', words: answer.sentence, retry: false })
        feedback('bad')
      }
    } finally {
      setBusy(false)
      focusScan()
    }
  }, [ship, shipmentId, toast, reread, open, openLine, feedback, focusScan])

  // ── Photos (Take photo, Damaged) ──
  const takePhoto = useCallback(() => setCamera(true), [])
  const onPhoto = useCallback(async (shot: CapturedPhoto) => {
    setCamera(false)
    const photoLine = cartonMode ? carton.lastLineId : open?.lineId ?? null
    if (!photoLine) return
    const file = new File([shot.marked ?? shot.photo], `receipt-${photoLine}.jpg`, { type: 'image/jpeg' })
    const res = await postPhoto(shipmentId, photoLine, file)
    if (res.status != null && res.status < 300) {
      toast('Photo added to the line.', 'success')
      read.refresh()
    } else {
      setRefusal({ title: 'Photo not saved', words: res.status == null ? 'Nexus did not answer.' : (res.body?.error ?? `Nexus answered ${res.status}.`), retry: false })
    }
    focusScan()
  }, [cartonMode, carton.lastLineId, open, shipmentId, toast, read, focusScan])
  // ── Release (phone I26): the held units of a line into stock, one key per tap, at the held count shown ──
  const release = useCallback(async (line: ReceiveLine) => {
    if (held || busy || !(line.quantityHeld ?? 0)) return
    setBusy(true)
    setRefusal(null)
    try {
      const res = await postRelease(shipmentId, line.id, releaseBody(newTapKey(), line))
      const answer = receiveAnswer(res.status, res.body)
      if (answer.kind === 'booked') {
        feedback('good')
        toast(`${line.sku}: ${line.quantityHeld} on hold released into stock.`, 'success')
        emitInvalidation({ type: 'inbound.received', id: shipmentId })
      } else {
        feedback('bad')
        setRefusal({ title: answer.kind === 'unknown' ? 'Not sure it was released' : 'Not released', words: answer.kind === 'unknown' ? `${answer.sentence} The line is read again: if its hold is gone, it was released.` : answer.sentence, retry: false })
      }
      read.refresh()
    } finally {
      setBusy(false)
      focusScan()
    }
  }, [held, busy, shipmentId, feedback, toast, read, focusScan])

  const damaged = useCallback(() => {
    setOpen((o) => {
      if (!o) return o
      if (o.split.pass > 0) return { ...o, split: { ...o.split, pass: o.split.pass - 1, hold: o.split.hold + 1 } }
      return { ...o, count: o.count + 1, split: { ...o.split, hold: o.split.hold + 1 } }
    })
    takePhoto()
  }, [takePhoto])

  // ── I45: one save for the whole carton (one receipt and one key per line, in one request) ──
  const sendCarton = useCallback(async (key: string, c: Carton, report: Array<{ line: ReceiveLine; over: OverReceipt }>) => {
    setBusy(true)
    setRefusal(null)
    const at = Date.now()
    try {
      const res = await postReceive(shipmentId, cartonBody(c, key, cartonLotBin))
      const answer = receiveAnswer(res.status, res.body)
      if (answer.kind === 'unknown') {
        setCartonRetry({ key, carton: c, report })
        setRefusal({ title: 'Not sure the carton was saved', words: answer.sentence, retry: true })
        feedback('bad')
        return
      }
      setCartonRetry(null)
      if (answer.kind !== 'booked' && answer.kind !== 'moved') {
        setRefusal({ title: answer.kind === 'denied' ? 'Not allowed' : 'Carton not saved', words: answer.sentence, retry: false })
        feedback('bad')
        return
      }
      // Booked, or booked but for the lines that moved meanwhile: those stay in the carton (read back by their keys).
      const fresh = await reread()
      const kept: Carton['lines'] = {}
      const saved: Carton['lines'] = {}
      for (const [id, l] of Object.entries(c.lines)) {
        const freshLine = fresh?.items.find((x) => x.id === id)
        const ok = answer.kind === 'booked' || keysBooked(freshLine, cartonLineKey(key, id), cartonSplit(l)) === 'all'
        if (ok) saved[id] = l
        else kept[id] = { ...l, base: freshLine?.quantityReceived ?? l.base }
      }
      if (Object.keys(saved).length) {
        addRow(cartonRow({ key, at, shipmentId, carton: { ...c, lines: saved }, lines: fresh?.items ?? lines, lotBin: cartonLotBin, who }))
        for (const r of report) {
          if (!saved[r.line.id]) continue
          const pr = await postProblem(shipmentId, { ...overShipmentBody(r.line, r.over), idempotencyKey: `${cartonLineKey(key, r.line.id)}:over` })
          if (pr.status == null || pr.status >= 300) toast(`The over-shipment of ${r.line.sku} was not recorded: report it from the shipment.`, 'danger')
        }
        emitInvalidation({ type: 'inbound.received', id: shipmentId })
      }
      setCartonDecided({})
      if (answer.kind === 'moved') {
        setCarton({ ...c, lines: kept, lastLineId: Object.keys(kept)[0] ?? null })
        setRefusal({ title: 'Some lines moved meanwhile', words: `${answer.sentence} The other lines of the carton were booked; the moved ones stay in the carton with the new numbers. Check them and save again.`, retry: false })
        feedback('bad')
      } else {
        setCarton(newCarton(c.no + 1))
        feedback('good')
        toast(`Carton ${c.no} saved: ${cartonUnits(c).units} units on ${cartonUnits(c).lines} lines.`, 'success')
      }
    } finally {
      setBusy(false)
      focusScan()
    }
  }, [shipmentId, cartonLotBin, reread, lines, addRow, who, feedback, toast, focusScan])

  const saveCarton = useCallback((decided: Record<string, OverChoice> = cartonDecided) => {
    if (busy || held || cartonUnits(carton).units === 0) return
    // Over expected inside a carton asks first, line by line (I22).
    const next = cartonOverNext(carton, lines, decided)
    if (next) { setCartonOver(next); return }
    setCartonOver(null)
    const { carton: c, report } = cartonApply(carton, lines, decided)
    if (cartonUnits(c).units === 0) { setCarton(c); setCartonDecided({}); return }
    void sendCarton(newTapKey(), c, report)
  }, [busy, held, carton, lines, cartonDecided, sendCarton])

  const cartonDamagedTap = useCallback(() => {
    setCarton((c) => cartonDamaged(c))
    takePhoto()
  }, [takePhoto])

  // ── Scans ──
  const scan = useCallback(async (raw: string) => {
    const text = raw.trim()
    setCode('')
    if (!text) {
      if (cartonMode) saveCarton()
      else if (open && open.count > 0) void save()
      return
    }
    let found = lineForCode(lines, text)
    // IB-8: not a SKU of this shipment → the server also matches a product's EAN / UPC; a line here takes the scan.
    const cands = found ? [] : candidatesOf((await getCandidates(text)).body)
    const here = cands.find((c) => c.shipment.id === shipmentId && lines.some((l) => l.id === c.itemId))
    const via = here ? matchWords(here, text) : null
    if (here) found = lines.find((l) => l.id === here.itemId) ?? null
    if (!found) {
      // I24: not on this shipment. On another open one → say where; on none → no open line anywhere. Nothing counted.
      feedback('bad')
      const elsewhere = cands.filter((c) => c.shipment.id !== shipmentId)
      const names = [...new Set(elsewhere.map((c) => c.shipment.reference?.trim() || 'another shipment'))]
      const title = elsewhere.length ? elsewhereWords(text, names) : `No open line for ${text}`
      setNoMatch({ code: text, title })
      setNote({ words: elsewhere.length ? title : noMatchWords(text), tone: 'bad' })
      return
    }
    const line = found
    setNoMatch(null)
    feedback('good')
    if (cartonMode) {
      setCarton((c) => cartonAdd(c, line))
      setNote({ words: `${via ?? line.sku} · +1 into Carton ${carton.no} · nothing is booked until you save the carton.`, tone: null })
      return
    }
    if (open && open.lineId === line.id) {
      setCount(open.count + 1)
      setNote({ words: `${via ?? line.sku} · +1 on the open line · ${open.count + 1} counted. Scan another SKU to save this line and open that one.`, tone: null })
      return
    }
    if (open && open.count > 0) {
      nextAfterSave.current = { lineId: line.id }
      const ok = await save()
      if (!ok && nextAfterSave.current) setNote({ words: `${line.sku} waits: ${lines.find((l) => l.id === open.lineId)?.sku ?? 'the open line'} is not saved yet. Answer it first, then scan ${line.sku} again.`, tone: 'bad' })
      return
    }
    go(shipmentId, line.id, 1)
    setNote({ words: `${via ?? line.sku} · +1 on the open line · 1 counted. Scan another SKU to save this line and open that one.`, tone: null })
  }, [open, lines, feedback, setCount, save, go, shipmentId, cartonMode, carton.no, saveCarton])

  // ── I27 (lead ruling): the phone line card has no scan box; a Bluetooth scanner (a keyboard wedge) still scans
  // there. Fast keys ending in Enter go to the SAME scan handler as the box; a person typing, a focused field or an
  // open dialog are left alone (phoneWedge). ──
  const wedgeOn = narrow && !!open && !!liveLine && !cameraScan && !cartonMode
  const scanLatest = useRef(scan)
  scanLatest.current = scan
  useEffect(() => {
    if (!wedgeOn) return
    const wedge = createPhoneWedge()
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return
      const el = document.activeElement as HTMLElement | null
      const step = wedge.key(e.key, e.timeStamp, { tag: el?.tagName ?? null, editable: !!el?.isContentEditable, inDialog: !!document.querySelector('[role="dialog"]') })
      // The card is the scan surface: a scanner's letters must not reach the app's own shortcuts on the way (a code
      // starting "GA" is the "g a" chord → Audit log). Keys while a field or a dialog has focus are untouched.
      if (step.kind === 'char') { e.stopPropagation(); return }
      if (step.kind !== 'scan') return
      e.preventDefault()
      e.stopPropagation()
      void scanLatest.current(step.code)
    }
    document.addEventListener('keydown', onKey, true)
    return () => document.removeEventListener('keydown', onKey, true)
  }, [wedgeOn])

  // ── Header ──
  const late = ship ? daysLate(ship, read.updatedAt ?? Date.now()) : null
  const fillHeld = held ?? (busy ? 'Saving…' : !ship ? 'Reading…' : totals && totals.toGo === 0 ? 'Every line is in' : null)
  const liveNote = narrow
    ? <LiveNote updatedAt={read.updatedAt} live={read.live} failed={read.refreshFailed} reading={read.loading} />
    : <LiveNote updatedAt={read.updatedAt} live={read.live} failed={read.refreshFailed} reading={read.loading} onRefresh={read.refresh} />
  const windowHref = `${INBOUND_ROOT}?${withWindow(SHIPMENT_WINDOW, '', shipmentId)}`
  // A phone (boards I26–I28): Refresh and Open the shipment as 44 px icons; Sound sits in the shipment card, Fill all and
  // Done in the bar at the bottom.
  const actions = narrow ? (
    <>
      <Button size="sm" variant="quiet" className={`icon ${s.phoneIcon}`} touch aria-label="Refresh" title="Refresh" onClick={read.refresh} heldReason={read.loading ? 'Reading…' : null}><RefreshCw size={18} aria-hidden /></Button>
      <Button asChild size="sm" variant="quiet" className={`icon ${s.phoneIcon}`} touch><Link href={windowHref} aria-label="Open the shipment" title="Open the shipment"><ExternalLink size={18} aria-hidden /></Link></Button>
    </>
  ) : (
    <>
      {liveNote}
      <SoundSwitch on={sound} onChange={toggleSound} />
      <Button size="sm" onClick={() => setFillAsk(true)} heldReason={fillHeld}><ListChecks size={14} aria-hidden /> Fill all expected</Button>
      {/* With a count on the screen it said "Nothing was received. Cancel it instead.", about pieces a person had just counted. */}
      <Button size="sm" onClick={() => setCloseOpen(true)} heldReason={held ?? (!ship ? 'Reading…' : cartonUnits(carton).units > 0 || (open && open.count > 0) ? 'Save what you counted first' : null)}>Close short…</Button>
      <Button size="sm" variant="primary" onClick={() => setDoneOpen(true)} heldReason={!ship ? 'Reading…' : null}><Check size={14} aria-hidden /> Done</Button>
    </>
  )
  const subtitle = ship ? (
    <span className={s.headWords}>
      <Link className={s.nameLink} href={`${INBOUND_ROOT}?${withWindow(SHIPMENT_WINDOW, '', ship.id)}`}>{name}</Link>
      {(supplierName(ship) ?? supplier) && <span>· {supplierName(ship) ?? supplier}</span>}
      {ship.warehouse?.code && <span>→ {ship.warehouse.code}</span>}
      {ship.arrivedAt && <span>· arrived {new Date(ship.arrivedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}</span>}
      {late && <Tag tone="warning">{late} d late</Tag>}
    </span>
  ) : undefined

  const noAccess = read.readFailed && isNoAccess(read.readError)
  const gone = read.readFailed && read.readError?.status === 404
  if (!ship) {
    return (
      <InboundFrame kind="page" title="Receive" crumb={read.readFailed ? undefined : '…'} subtitle={subtitle} actions={actions}>
        <div className={s.page}>
          {noAccess ? <EmptyState icon={<Lock size={20} aria-hidden />} title={NO_ACCESS.title} description={NO_ACCESS.hint} />
            : gone ? <EmptyState title="This shipment is not here" description="It may have been deleted, or the link is wrong." action={<Button onClick={() => go(null)}>Back to the desk</Button>} />
            : read.readFailed ? <ReadError thing="the shipment" error={read.readError?.words ?? 'Nexus did not answer.'} shown={false} onRetry={read.refresh} reading={read.loading} />
            : <><Skeleton height={56} /><Skeleton height={320} /></>}
        </div>
      </InboundFrame>
    )
  }

  const shown = lineFilter === 'togo' ? lines.filter((l) => toGo(l) > 0) : lines
  const notReceivable = ship.deletedAt ? 'This shipment is in the trash: restore it first.' : ['CLOSED', 'CANCELLED'].includes(ship.status) ? `This shipment is ${ship.status === 'CLOSED' ? 'closed' : 'cancelled'}: it takes no more units.` : null
  const moved = open && liveLine ? liveLine.quantityReceived - open.base : 0
  const after = open && liveLine ? afterSaveWords(liveLine, conflict ? conflict.now : open.base, open.count) : null
  const saveHeldWords = held ?? notReceivable ?? (busy ? 'Saving…' : conflict ? 'The line moved: load the new numbers first' : open?.odd != null ? countProblem(open.odd)! : open ? saveHeld(open.count, open.split) : 'Open a line first')
  const leftToCome = liveLine && open ? Math.max(0, liveLine.quantityExpected - open.base) : 0
  const scanNote = note?.words ?? (open && liveLine
    ? `${liveLine.sku} · +1 on the open line · ${open.count} counted. Scan another SKU to save this line and open that one.`
    : 'No line open. Scan an item to open its line.')

  const cartonToggle = narrow ? (
    <Button touch size="sm" variant={cartonMode ? 'secondary' : 'quiet'} aria-pressed={cartonMode} aria-label="Carton mode" onClick={() => { setCartonMode(!cartonMode); setNoMatch(null); setNote(null) }}>
      <Package size={16} aria-hidden /> Carton
    </Button>
  ) : (
    <span className={s.sound}>
      <Toggle size="sm" checked={cartonMode} onChange={(v) => { setCartonMode(v); setNoMatch(null); setNote(null); focusScan() }} aria-label="Carton mode" />
      <span aria-hidden>Carton mode</span>
    </span>
  )
  const noMatchPanel = noMatch ? (
    <NoMatchPanel
      code={noMatch.code}
      title={noMatch.title}
      onWrongItem={() => setWrongOpen(true)}
      wrongHeld={held ?? notReceivable}
      onAside={() => { setNoMatch(null); setNote(null); focusScan() }}
    />
  ) : null
  // Where the Save button is: the foot of the open line or of the carton, the bar of the phone. With none of them on the page, the banner on top says it.
  const footNote = refusal && (narrow || cartonMode || (open && liveLine)) ? (
    <RefusalNote refusal={refusal} busy={busy} onDismiss={() => setRefusal(null)}
      onRetry={cartonRetry ? () => void sendCarton(cartonRetry.key, cartonRetry.carton, cartonRetry.report) : retrySave ? () => void send(retrySave) : undefined} />
  ) : null
  const cartonInfo = cartonUnits(carton)
  const cartonHeld = held ?? notReceivable ?? (busy ? 'Saving…' : cartonInfo.units === 0 ? 'Scan the items of the carton first' : null)
  const cartonCard = (
    <CartonCard
      carton={carton}
      lines={lines}
      flash={flash}
      lotBin={cartonLotBin}
      onLotBin={(patch) => setCartonLotBin((v) => ({ ...v, ...patch }))}
      onStep={(id, by) => { const line = lines.find((l) => l.id === id); if (line) setCarton((c) => cartonAdd(c, line, by)) }}
      onDamaged={cartonDamagedTap}
      onEmpty={() => { setCarton((c) => newCarton(c.no, Date.now())); setCartonDecided({}); focusScan() }}
      onSave={() => saveCarton()}
      saveHeld={cartonHeld}
      note={footNote}
      phone={narrow}
    />
  )

  const lineCard = open && liveLine ? (
          <Card>
            <div className={s.lineHead}>
              {narrow && <Button touch variant="quiet" className={`icon ${s.phoneIcon}`} aria-label="Back to the lines" title="Back to the lines" onClick={() => { go(shipmentId, null); focusScan() }}><ArrowLeft size={18} aria-hidden /></Button>}
              <Thumbnail src={liveLine.product?.thumbnailUrl ?? null} alt={lineTitle(liveLine)} size="lg" hoverPreview={false} />
              <span className={s.tileMain}>
                <span className={s.tileTitle} title={lineTitle(liveLine)}>{lineTitle(liveLine)}</span>
                <span className={s.tileSku}>{liveLine.sku}</span>
                <span className={s.muted}>
                  Received {liveLine.quantityReceived} of {liveLine.quantityExpected}{moved ? ` (was ${open.base} when you started)` : ''}
                  {unitCostWords(liveLine, ship) ? ` · ${unitCostWords(liveLine, ship)}` : ''}
                </span>
              </span>
              {!narrow && <Button size="sm" variant="quiet" aria-label="Close the line" title="Close the line" onClick={() => { go(shipmentId, null); focusScan() }}><X size={16} aria-hidden /></Button>}
            </div>
            {/* I24a: a scan with no line here shows in the open line's card; the open line keeps its count. */}
            {noMatchPanel && <div className={s.section}>{noMatchPanel}</div>}

            {conflict && (
              <div className={s.section}>
                <Banner
                  tone="warning"
                  title={conflict.title}
                  action={<Button size="sm" variant="primary" onClick={() => void loadNew()} heldReason={read.loading ? 'Reading…' : null}>Load the new numbers</Button>}
                >
                  {conflict.detail}
                </Banner>
                <div className={s.spread}>
                  <span className={s.muted}>Was <b>{conflict.was}</b> · now <b>{conflict.now}</b> of {liveLine.quantityExpected} · {Math.max(0, liveLine.quantityExpected - conflict.now)} to go</span>
                  <Button size="sm" onClick={() => void addOnTop()} heldReason={busy ? 'Saving…' : held}>Add my {open.count} on top · {conflict.now + open.count} of {liveLine.quantityExpected}</Button>
                </div>
              </div>
            )}

            <div className={s.section}>
              <div className={s.hero}>
                <span className={s.ring} data-flash={flash ?? undefined} data-tone={after && after.over > 0 ? 'warn' : undefined}>
                  <CountMeter
                    shape="ring"
                    size={narrow ? 'md' : 'lg'}
                    label="Counted now"
                    value={open.count}
                    max={Math.max(leftToCome, 1)}
                    tone={after && after.over > 0 ? undefined : 'good'}
                    wordsText={`${open.count} of ${leftToCome} counted`}
                  />
                </span>
                <span className={s.last}>
                  <span className={s.lastText}>
                    <span className={s.muted}>{noMatch ? 'Last scan' : narrow ? 'Scan read: +1' : 'Last scan'}</span>
                    <span className={s.lastSku}>{noMatch ? noMatch.code : liveLine.sku}</span>
                    <span className={s.tileTitle}>{noMatch ? (noMatch.title.startsWith('No open line') ? 'Not on any open shipment' : 'Not on this shipment') : lineTitle(liveLine)}</span>
                    <span className={s.muted}>
                      {noMatch ? `The open line keeps its count of ${open.count} (not saved)`
                        : conflict ? 'Not saved: the line moved under you'
                        : after && after.over > 0 ? `${open.count} counted · ${after.over} more than were still to come`
                          : `${open.count} counted · ${leftToCome} ${leftToCome === 1 ? 'was' : 'were'} still to come`}
                    </span>
                  </span>
                </span>
              </div>
            </div>

            <div className={s.section}>
              <div className={s.spread}>
                <h3 className={s.cardTitle}>Count now</h3>
                <span className={s.muted}>Received so far {liveLine.quantityReceived} of {liveLine.quantityExpected} · every scan adds 1</span>
              </div>
              <div className={s.countRow}>
                <Button touch aria-label="Count minus 1" onClick={() => setCount(open.count - 1)} heldReason={open.count === 0 ? 'Already 0' : null}><Minus size={18} aria-hidden /></Button>
                <div className={s.countInput} data-over={after && after.over > 0 ? 'true' : undefined}>
                  <Input
                    aria-label="Count now"
                    inputMode="numeric"
                    aria-invalid={open.odd != null || undefined}
                    value={open.odd ?? String(open.count)}
                    onChange={(e) => {
                      const text = e.target.value
                      const typed = typedCount(text)
                      if (typed === undefined) setOpen((o) => (o ? { ...o, odd: text } : o))
                      else setCount(typed ?? 0)
                    }}
                    onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void save() } }}
                  />
                </div>
                <Button touch aria-label="Count plus 1" onClick={() => setCount(open.count + 1)}><Plus size={18} aria-hidden /></Button>
              </div>
              <div className={s.row}>
                <Button touch onClick={() => setCount(open.count - 10)} heldReason={open.count === 0 ? 'Already 0' : null}>−10</Button>
                <Button touch onClick={() => setCount(open.count + 10)}>+10</Button>
                <Button touch onClick={() => setCount(leftToCome)} heldReason={leftToCome === 0 ? 'Nothing left to come on this line' : null}><ListChecks size={16} aria-hidden /> Rest of expected</Button>
              </div>
              {open.odd != null ? <span className={s.muted} role="alert">{countProblem(open.odd)}</span> : after && (
                <span className={s.muted}>
                  {conflict ? 'If you add yours on top: ' : 'After save: '}<b>{after.total}</b> of {liveLine.quantityExpected} received · {after.over > 0 ? <b>{after.words}</b> : after.words}{conflict && after.over > 0 ? ' (asks first)' : ''}
                </span>
              )}
            </div>

            <div className={s.section}>
              <QualitySplit count={open.count} split={open.split} heldReason={busy ? 'Saving…' : null}
                onChange={(split) => setOpen((o) => (o ? { ...o, split: splitForCount(split, o.count) } : o))} />
            </div>

            <div className={s.section}>
              <h3 className={s.groupLabel}>Lot, expiry and bin · booked with the units</h3>
              <div className={s.lot}>
                <Field label="Lot number" htmlFor="rcv-lot"><Input id="rcv-lot" value={open.lotBin.lot} onChange={(e) => setLotBin({ lot: e.target.value })} autoComplete="off" /></Field>
                <Field label="Expiry" htmlFor="rcv-expiry"><DateField id="rcv-expiry" value={open.lotBin.expiry} onChange={(v) => setLotBin({ expiry: v })} /></Field>
                <Field label="Supplier lot ref" htmlFor="rcv-slot"><Input id="rcv-slot" value={open.lotBin.supplierLot} onChange={(e) => setLotBin({ supplierLot: e.target.value })} autoComplete="off" /></Field>
                <Field label="Bin" htmlFor="rcv-bin" hint={open.lastBin ? `Same as the last receipt of this SKU: ${open.lastBin}` : undefined}>
                  <Input id="rcv-bin" value={open.lotBin.bin} onChange={(e) => setLotBin({ bin: e.target.value })} autoComplete="off" />
                </Field>
              </div>
              <span className={s.groupLabel}>Photos · {liveLine.photoUrls?.length ?? 0}</span>
              <div className={s.row}>
                <Button touch onClick={takePhoto} heldReason={held}><Camera size={16} aria-hidden /> Take photo</Button>
                <Button touch variant="quiet" onClick={() => setNoteOpen((v) => !v)} aria-expanded={noteOpen}><PencilLine size={16} aria-hidden /> Note</Button>
              </div>
              {noteOpen && (
                <Field label="Note on this receipt" htmlFor="rcv-note">
                  <Input id="rcv-note" value={open.lotBin.note} onChange={(e) => setLotBin({ note: e.target.value })} autoComplete="off" />
                </Field>
              )}
            </div>

            {!narrow && (
            <div className={s.saveBar}>
              <span className={s.saveLine} role="status">
                {/* A number that is not clear is said here too: the line under the field can lie behind this bar. */}
                {open.odd != null ? <b>{countProblem(open.odd)}</b> : footNote ?? (conflict ? `Not saved · line moved from ${conflict.was} to ${conflict.now}` : saveLine(open.split, open.lotBin.bin, after?.over ?? 0))}
              </span>
              <Button touch size="lg" onClick={damaged} heldReason={held ?? notReceivable}><ShieldAlert size={16} aria-hidden /> Damaged</Button>
              <Button touch size="lg" variant="primary" onClick={() => void save()} heldReason={saveHeldWords} aria-label={saveWords(open.split)}><Check size={16} aria-hidden /> Save</Button>
            </div>
            )}
          </Card>
  ) : null

  // ── The phone (IN-10, boards I26 lines, I27 line, I28 camera scan): the same state, the same writes ──
  const restHeld = !open ? 'Open a line first' : leftToCome === 0 ? 'Nothing left to come on this line' : open.count === leftToCome ? 'Already the rest' : null
  const phoneSave = open ? (open.count > 0 ? `Save ${open.count}` : 'Save') : 'Save'
  const shipCard = (
    <Card>
      <div className={s.phoneShip}>
        <div className={s.spread}>
          <span className={s.tileMain}>
            <span className={s.tileTitle} title={name}>{name}</span>
            <span className={s.muted}>{[supplierName(ship) ?? supplier, late ? `${late} d late` : null].filter(Boolean).join(' · ')}</span>
          </span>
          <Button touch onClick={() => go(null)}>Change</Button>
        </div>
        {totals && (
          <StageBar
            variant="meter"
            label={`${name} received`}
            max={Math.max(totals.expected, 1)}
            segments={[
              { id: 'good', label: 'good', value: Math.max(0, inOfExpected(totals) - totals.held - totals.failed - totals.scrapped), tone: 'good' },
              { id: 'hold', label: 'on hold', value: totals.held, tone: 'warn' },
              { id: 'fail', label: 'failed', value: totals.failed, tone: 'bad' },
            ]}
            words={totalsWords(totals)}
          />
        )}
        <div className={s.spread}>
          <SoundSwitch on={sound} onChange={toggleSound} phone />
          {liveNote}
        </div>
      </div>
    </Card>
  )
  const cameraButton = (
    <Button touch variant="quiet" className={`icon ${s.phoneIcon}`} aria-label="Camera scan" title="Camera scan" aria-pressed={cameraScan} onClick={() => { setCameraLive(!cameraScan); setCameraScan(!cameraScan) }} heldReason={held ?? notReceivable}>
      <Camera size={18} aria-hidden />
    </Button>
  )
  const phoneScan = (
    <ScanBox
      ref={scanRef}
      label="Scan an item"
      placeholder="Scan or type"
      value={code}
      onChange={(v) => { setCode(v); if (note) setNote(null) }}
      onScan={(c) => void scan(c)}
      flash={flash}
      busy={busy}
      note={note?.words ?? (open && liveLine ? scanNote : 'Scan an item: its line opens. Bluetooth scanners work too.')}
      noteTone={note?.tone}
      action={cameraButton}
    />
  )
  const phoneLines = (
    <section className={s.phoneLines} aria-label="Lines">
      <div className={s.spread}>
        <h2 className={s.groupLabel}>Lines · {totals?.linesToGo ?? 0} to go</h2>
        {cartonToggle}
        <span role="group" aria-label="Which lines" className={s.row}>
          <Button size="sm" touch variant={lineFilter === 'togo' ? 'secondary' : 'quiet'} aria-pressed={lineFilter === 'togo'} onClick={() => setLineFilter('togo')}>To go</Button>
          <Button size="sm" touch variant={lineFilter === 'all' ? 'secondary' : 'quiet'} aria-pressed={lineFilter === 'all'} onClick={() => setLineFilter('all')}>All</Button>
        </span>
      </div>
      {shown.length === 0 ? <EmptyState title="Every line is in" description="Nothing left to come on this shipment." /> : shown.map((line) => {
        const releaseLabel = releaseWords(line)
        return (
          <div key={line.id} className={s.phoneLine}>
            <LineTile line={line} open={false} moved={0} href={receiveHref({ shipment: shipmentId, line: line.id })} onOpen={focusScan} />
            {releaseLabel && (
              <Button touch className={s.phoneRelease} onClick={() => void release(line)} heldReason={held ?? notReceivable ?? (busy ? 'Saving…' : null)}
                title={`Puts the ${line.quantityHeld} units of ${line.sku} on hold into stock`}>
                {releaseLabel}
              </Button>
            )}
          </div>
        )
      })}
      {lines.some((l) => (l.quantityHeld ?? 0) > 0) && (
        <p className={s.phoneInfo}><Info size={14} aria-hidden /> Release puts the units on hold into stock; the button shows the on-hold count, not the received total. Failed units are decided in Quality check.</p>
      )}
    </section>
  )
  const phoneMini = open && liveLine ? (
    <Card>
      <div className={s.cardBody}>
        <div className={s.lineHead}>
          <Thumbnail src={liveLine.product?.thumbnailUrl ?? null} alt={lineTitle(liveLine)} hoverPreview={false} />
          <span className={s.tileMain}>
            <span className={s.tileTitle} title={lineTitle(liveLine)}>{lineTitle(liveLine)}</span>
            <span className={s.tileSku}>{liveLine.sku}</span>
          </span>
          <span className={s.big}>{open.count}</span>
        </div>
        <StageBar
          variant="meter"
          size="sm"
          label={`${liveLine.sku} counted`}
          max={Math.max(leftToCome, open.count, 1)}
          segments={[{ id: 'count', label: 'counted', value: open.count, tone: after && after.over > 0 ? 'warn' : 'good' }]}
          words={`${open.count} of ${leftToCome} still to come`}
        />
        <span className={s.muted}>Scan the next SKU to save this line and open that one.</span>
      </div>
    </Card>
  ) : null
  const phoneNote = refusal && <p className={s.phoneNote}>{footNote}</p>
  const phoneBar = cartonMode ? (
    <div className={s.phoneBar}>
      {phoneNote}
      <Button touch onClick={() => { setCarton((c) => newCarton(c.no, Date.now())); setCartonDecided({}) }} heldReason={cartonInfo.units ? null : 'The carton is empty'}>Empty</Button>
      <Button touch variant="primary" className={s.phoneGrow} onClick={() => saveCarton()} heldReason={cartonHeld}><Check size={16} aria-hidden /> Save carton · {cartonInfo.units}</Button>
    </div>
  ) : open && liveLine ? (
    <div className={s.phoneBar}>
      {phoneNote}
      <Button touch onClick={() => setCount(leftToCome)} heldReason={restHeld}>Rest {leftToCome}</Button>
      {!cameraScan && <Button touch onClick={damaged} heldReason={held ?? notReceivable}>Damaged</Button>}
      <Button touch variant="primary" className={s.phoneGrow} onClick={() => void save()} heldReason={saveHeldWords}><Check size={16} aria-hidden /> {phoneSave}</Button>
    </div>
  ) : (
    <div className={s.phoneBar}>
      {phoneNote}
      <Button touch onClick={() => setFillAsk(true)} heldReason={fillHeld}><ListChecks size={16} aria-hidden /> Fill all</Button>
      <Button touch variant="primary" className={s.phoneGrow} onClick={() => setDoneOpen(true)}><Check size={16} aria-hidden /> Done</Button>
    </div>
  )
  const banners = (
    <>
      <RefreshFailedBanner thing="the shipment" error={read.refreshFailed ? read.readError?.words ?? 'Nexus did not answer.' : null} at={read.updatedAt} onRetry={read.refresh} reading={read.loading} />
      {closedNote && <Banner tone="success" title={closedNote} onDismiss={() => setClosedNote(null)} />}
      {notReceivable && <Banner tone="warning" title={notReceivable} />}
      {refusal && !footNote && (
        <Banner
          tone={refusal.retry ? 'warning' : 'danger'}
          title={refusal.title}
          action={refusal.retry && (retrySave || cartonRetry) ? (
            <Button size="sm" variant="secondary" onClick={() => { if (cartonRetry) void sendCarton(cartonRetry.key, cartonRetry.carton, cartonRetry.report); else if (retrySave) void send(retrySave) }} heldReason={busy ? 'Saving…' : null}>Try again</Button>
          ) : undefined}
          onDismiss={refusal.retry ? undefined : () => setRefusal(null)}
        >
          {refusal.words}
        </Banner>
      )}
    </>
  )
  const phoneBody = (
    <div className={`${s.page} ${s.phonePage}`}>
      {cameraScan ? (
        <>
          {shipCard}
          {banners}
          <CameraScan
            stayOpen
            open={cameraLive}
            trigger="button"
            onOpenChange={(v) => { setCameraLive(v); if (!v) focusScan() }}
            onScan={(c) => void scan(c)}
            hint="Reads EAN-13/8, Code 128/39, QR and UPC labels that carry the SKU. iPhone Safari cannot read barcodes: use a Bluetooth scanner there."
          />
          {phoneMini}
          {phoneScan}
        </>
      ) : cartonMode ? (
        <>
          {shipCard}
          {banners}
          {phoneScan}
          {noMatchPanel}
          {cartonCard}
          <div className={s.spread}><span className={s.groupLabel}>Carton mode</span>{cartonToggle}</div>
          <SessionCard rows={session} cartons />
        </>
      ) : open && liveLine ? (
        <>
          {/* I27: no visible scan box on the line card (the board); a Bluetooth scanner still scans (wedge above). */}
          <div className={s.phoneLive}>{liveNote}</div>
          {banners}
          {lineCard}
        </>
      ) : (
        <>
          {shipCard}
          {banners}
          {phoneScan}
          {noMatchPanel}
          {phoneLines}
        </>
      )}
      {phoneBar}
    </div>
  )

  return (
    <InboundFrame kind="page" title="Receive" crumb={name} subtitle={narrow ? undefined : subtitle} actions={actions}>
      {narrow ? phoneBody : (
      <div className={s.page}>
        {banners}
        <div className={s.top}>
          <ScanBox
            ref={scanRef}
            label="Scan an item"
            placeholder="Scan or type a SKU"
            value={code}
            onChange={(v) => { setCode(v); if (note) setNote(null) }}
            onScan={(c) => void scan(c)}
            flash={flash}
            busy={busy}
            note={scanNote}
            noteTone={note?.tone}
          />
          {totals && (
            <StageBar
              variant="meter"
              label={`${name} received`}
              max={Math.max(totals.expected, 1)}
              segments={[
                { id: 'good', label: 'good', value: Math.max(0, inOfExpected(totals) - totals.held - totals.failed - totals.scrapped), tone: 'good' },
                { id: 'hold', label: 'on hold', value: totals.held, tone: 'warn' },
                { id: 'fail', label: 'failed', value: totals.failed, tone: 'bad' },
              ]}
              title={`${totals.linesIn} of ${totals.lines} lines in · ${name}`}
              words={totalsWords(totals)}
            />
          )}
        </div>

        <div className={s.two}>
          <div className={s.col}>
            <Card>
              <div className={s.cardHead}>
                <h2 className={s.cardTitle}>Lines</h2>
                <span className={s.grow} />
                {!cartonMode && (
                  <span role="group" aria-label="Which lines" className={s.row}>
                    <Button size="sm" variant={lineFilter === 'togo' ? 'secondary' : 'quiet'} aria-pressed={lineFilter === 'togo'} onClick={() => setLineFilter('togo')}>To go · {totals?.linesToGo ?? 0}</Button>
                    <Button size="sm" variant={lineFilter === 'all' ? 'secondary' : 'quiet'} aria-pressed={lineFilter === 'all'} onClick={() => setLineFilter('all')}>All · {lines.length}</Button>
                  </span>
                )}
                {cartonToggle}
              </div>
              <div className={s.cardBody}>
                {shown.length === 0 ? <EmptyState title="Every line is in" description="Nothing left to come on this shipment." /> : shown.map((line) => (
                  <LineTile
                    key={line.id}
                    line={line}
                    open={open?.lineId === line.id}
                    moved={open?.lineId === line.id ? moved : 0}
                    href={receiveHref({ shipment: shipmentId, line: line.id })}
                    onOpen={focusScan}
                  />
                ))}
              </div>
            </Card>
            <SessionCard rows={session} onUndo={openUndo} cartons={cartonMode} />
          </div>

          <div className={s.col}>
            {cartonMode || !lineCard ? noMatchPanel : null}
            {cartonMode ? cartonCard : lineCard ?? (
              <Card>
                <div className={s.cardBody}>
                  <EmptyState title="No line open" description="Scan an item, or pick a line on the left, to count it. U undoes the last receipt." />
                </div>
              </Card>
            )}
          </div>
        </div>
        {cartonMode && <p className={s.foot}>More units than expected in a carton: Nexus asks first, line by line. If somebody changed a line meanwhile, the other lines are booked and that one stays in the carton.</p>}
        <p className={s.foot}>A double scan, a second try or a lost answer is counted only once.</p>
      </div>
      )}

      {wrongOpen && noMatch && (
        <WrongItemModal
          sku={noMatch.code}
          shipmentId={shipmentId}
          shipmentName={name}
          lines={lines}
          openLineId={open?.lineId ?? null}
          units={open?.count || 1}
          held={held ?? notReceivable}
          feedback={feedback}
          onClose={() => { setWrongOpen(false); focusScan() }}
          onDone={(words) => { setWrongOpen(false); setNoMatch(null); setNote(null); toast(words, 'success'); read.refresh(); focusScan() }}
        />
      )}
      {cartonOver && (
        <OverReceiptModal
          sku={cartonOver.line.sku}
          over={cartonOver.over}
          busy={busy}
          onClose={() => { setCartonOver(null); focusScan() }}
          onChoose={(choice) => { const d = { ...cartonDecided, [cartonOver.line.id]: choice }; setCartonDecided(d); setCartonOver(null); saveCarton(d) }}
        />
      )}
      {overAsk && liveLine && (
        <OverReceiptModal
          sku={liveLine.sku}
          over={overAsk}
          busy={busy}
          onClose={() => { setOverAsk(null); nextAfterSave.current = null; focusScan() }}
          onChoose={(choice) => void save(choice, open && open.split.scrap > 0 ? null : '')}
        />
      )}
      {scrapAsk && (
        <Modal
          open
          size="sm"
          title="Why scrap?"
          subtitle={`${open?.split.scrap === 1 ? '1 piece is' : `${open?.split.scrap ?? 0} pieces are`} received as failed, then written off with this reason. The supplier claim gets it too.`}
          onClose={() => { setScrapAsk(null); nextAfterSave.current = null; focusScan() }}
          footer={(
            <>
              <Button variant="secondary" onClick={() => { setScrapAsk(null); focusScan() }}>Back to the count</Button>
              <span className="grow" />
              <Button variant="primary" onClick={() => void save(scrapAsk.choice, scrapReason)} heldReason={scrapReason.trim() ? (busy ? 'Saving…' : null) : 'Say why first'}>Save and scrap</Button>
            </>
          )}
        >
          <Field label="Reason" htmlFor="rcv-scrap-reason">
            <Input id="rcv-scrap-reason" autoFocus value={scrapReason} onChange={(e) => setScrapReason(e.target.value)} placeholder="Torn, wet, wrong colour…" />
          </Field>
        </Modal>
      )}
      {fillAsk && totals && (
        <Modal
          open
          size="sm"
          title="Fill all expected?"
          subtitle={`Books the rest of every line as good: ${totals.toGo} units on ${totals.linesToGo} ${totals.linesToGo === 1 ? 'line' : 'lines'}, into stock now. Lot and bin stay empty.`}
          onClose={() => { setFillAsk(false); focusScan() }}
          footer={(
            <>
              <Button variant="secondary" onClick={() => { setFillAsk(false); focusScan() }}>Cancel</Button>
              <span className="grow" />
              <Button variant="primary" onClick={() => void fillAll()} heldReason={busy ? 'Saving…' : null}>Book {totals.toGo} as good</Button>
            </>
          )}
        />
      )}
      {camera && liveLine && (
        <Modal open size="md" title="Take photo" subtitle={`${liveLine.sku}: the photo is added to this line. Draw on it to mark the damage.`} onClose={() => { setCamera(false); focusScan() }}>
          <PhotoCapture label={`Photo of ${liveLine.sku}`} autoStart onCapture={(shot) => onPhoto(shot)} onCancel={() => { setCamera(false); focusScan() }} />
        </Modal>
      )}
      <DoneSummaryModal
        summary={doneOpen ? doneSummary(ship) : null}
        unsaved={cartonInfo.units > 0 ? `${cartonInfo.units} in the carton ${cartonInfo.units === 1 ? 'is' : 'are'} counted and not saved` : open && liveLine && open.count > 0 ? `${open.count} of ${liveLine.sku} ${open.count === 1 ? 'is' : 'are'} counted and not saved` : null}
        onClose={() => { setDoneOpen(false); focusScan() }}
        qcHref={qcPage({ shipment: shipmentId })}
        onKeepOpen={() => { setDoneOpen(false); go(null) }}
        onCloseShort={() => { setDoneOpen(false); setCloseOpen(true) }}
      />
      {closeOpen && ship && (
        <CloseShortDialog shipmentId={ship.id} name={name} onClose={() => { setCloseOpen(false); focusScan() }}
          onStart={() => setClosedNote(null)}
          onClosed={(words) => { setCloseOpen(false); setClosedNote(words); emitInvalidation({ type: 'inbound.updated', id: ship.id, meta: { source: 'receive' } }); read.refresh() }} />
      )}
    </InboundFrame>
  )
}
