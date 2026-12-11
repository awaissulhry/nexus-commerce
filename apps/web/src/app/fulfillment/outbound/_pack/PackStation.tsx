'use client'

/**
 * Outbound › Pack › <order no.> (`/fulfillment/outbound/pack/<shipmentId>`, ov2/pack-station; boards O15PackStation,
 * O16SplitMeasureCustoms). One parcel, two columns:
 *
 *   Header     crumbs Fulfillment › Outbound › Pack › <order no.>, "Pack <order no.>", "<channel market> · <buyer>";
 *              Pack slip (the server's pack-slip.html), Problem (put it on the problem shelf with a reason), Pack home.
 *   Left       the scan card: Scan / Split, the order's tags and its batch; the scan box + Count (a scanner types the SKU
 *              and Enter) and what the last scan did. Split swaps the box for a move column on the lines (O16).
 *              The lines (GridCard): Item · Ordered · Scanned · State; the toolbar says what is left. Scan log.
 *   Right      Label: the service the shipping rule chose and its price (POST /shipments/bulk-rates for this parcel),
 *              Compare rates (the order popup's Parcels), the ONE primary "Pack + print label · €" and Mark packed only.
 *              Box: weight (from the products' weights; the check warns past ×1.25 or under ×0.75), size, Box presets
 *              (Coming later). Customs: international parcels only (GET …/customs-preflight); a missing HS code holds
 *              the label, never Mark packed only.
 *
 * Pack + print label = POST …/pack, then the keyed POST …/print-label with the rate on screen (the Shipments buy: one
 * Idempotency-Key per parcel, a "bought, not recorded" answer kept). What it answered is said in a banner on this page;
 * the end screen after a buy (O15b: reprint, the next parcel opening by itself) is ov2/pack-print-phone.
 *
 * Who packed is the signed-in person (Outbound T3: the API reads the session; the page sends nothing).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, ArrowLeft, Boxes, FileText, ScanLine } from 'lucide-react'
import { Banner, Card, EmptyState, Field, Modal, ToastProvider, useToast } from '@/design-system/components'
import {
  GridCard, GridFooterStrip, GridKeyHint, NexusGrid, useGridShortcuts,
  type ColDef, type GridShortcut, type ICellRendererParams, type NexusGridProps,
} from '@/design-system/grid'
import { GridToolbar } from '@/design-system/patterns'
import { Button, Input, SegmentedControl, Select, Skeleton, Tag } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import { getBackendUrl } from '@/lib/backend-url'
import { commandKeyFor, sendCommand } from '@/lib/command-key'
import { emitInvalidation } from '@/lib/sync/invalidation-channel'
import Link from '@/lib/workspaces/Link'
import { OutboundFrame } from '../_shell/OutboundShell'
import { orderHref } from '../_lib/orderParam'
import { outboundHref } from '../_lib/outboundRoutes'
import { refusalWords, type ShipmentRefusalBody } from '../_lib/shipmentAnswer'
import { OrderTags } from '../_ui/OrderTags'
import { buyLabel } from '../shipments/_ship/shipmentsApi'
import { NOT_RECORDED, buyAnswer, buyBody } from '../shipments/_ship/shipmentsModel'
import { readUnrecorded, writeUnrecorded } from '../shipments/_ship/unrecordedStore'
import { moneyWords } from '../_queue/queueModel'
import { ratesFailed, ratesFrom, readFailWords, type BulkRate, type RateRead } from './packHomeModel'
import {
  BOX_PRESETS_HELD, HOLD_REASONS, KEYS, MANAGE, SCANNER_HINT, SPLIT_INFO,
  canSplit, countScan, holdReasonText, holdToast, leftWords, lineState, logLine, packBody, packOnlyHeld, packedToast,
  parcelRef, printHeld as printHeldReason, problemHeld, scanNotice, splitPlan, splitToast, startForm, statusBlock,
  stepMove, weightCheck, weightHint, whoWords,
  type CustomsPreflight, type Notice, type PackForm, type PackItem, type PackOrder, type PackShipment, type ScanCounts,
} from './packModel'
import { CustomsCard, ItemIdentity, LabelCard, MoveControl, ScanLog } from './PackStationParts'
import s from './pack.module.css'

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

interface LineRow { item: PackItem; scanned: number; move: number }
interface LineContext { ref: { current: { step: (item: PackItem, by: 1 | -1) => void } } }
type Cell = ICellRendererParams<LineRow, unknown, LineContext>

const ROW_ID: NonNullable<NexusGridProps<LineRow>['getRowId']> = (p) => p.data.item.id
const ItemCell = ({ data }: Cell) => (data ? <ItemIdentity item={data.item} /> : null)
const OrderedCell = ({ data }: Cell) => (data ? <span className={`nds-cell-strong ${s.count}`}>{data.item.quantity}</span> : null)
const ScannedCell = ({ data }: Cell) => (data ? <span className={`nds-cell-strong ${s.count}`}>{data.scanned}</span> : null)
const StateCell = ({ data }: Cell) => {
  if (!data) return null
  const st = lineState(data.item.quantity, data.scanned)
  return <Tag tone={st.tone}>{st.label}</Tag>
}
const MoveCell = ({ data, context }: Cell) => (data ? <MoveControl item={data.item} move={data.move} onStep={(by) => context?.ref.current.step(data.item, by)} /> : null)

const DEFAULT_COLDEF: ColDef<LineRow> = { suppressHeaderMenuButton: true, sortable: false }
const BASE_COLUMNS: ColDef<LineRow>[] = [
  { colId: 'item', headerName: 'Item', valueGetter: (p) => p.data?.item.sku ?? '', cellRenderer: ItemCell, minWidth: 240, flex: 2 },
  { colId: 'ordered', headerName: 'Ordered', valueGetter: (p) => p.data?.item.quantity ?? 0, cellRenderer: OrderedCell, minWidth: 110, width: 110, type: 'rightAligned' },
  { colId: 'scanned', headerName: 'Scanned', valueGetter: (p) => p.data?.scanned ?? 0, cellRenderer: ScannedCell, minWidth: 110, width: 110, type: 'rightAligned' },
  { colId: 'state', headerName: 'State', valueGetter: (p) => p.data?.scanned ?? 0, cellRenderer: StateCell, minWidth: 110, width: 130 },
]
const SPLIT_COLUMNS: ColDef<LineRow>[] = [
  ...BASE_COLUMNS,
  { colId: 'move', headerName: 'Move to new parcel', valueGetter: (p) => p.data?.move ?? 0, cellRenderer: MoveCell, minWidth: 200, width: 210 },
]

export default function PackStation({ shipmentId }: { shipmentId: string }) {
  return (
    <ToastProvider>
      <Station shipmentId={shipmentId} />
    </ToastProvider>
  )
}

function Station({ shipmentId }: { shipmentId: string }) {
  const { toast } = useToast()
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

  const readRate = useCallback(async () => {
    setRate((r) => r ?? { state: 'reading' })
    const r = await readJson<{ results?: BulkRate[]; error?: unknown }>('/fulfillment/shipments/bulk-rates', { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ ids: [shipmentId] }) })
    const read = r.ok ? ratesFrom([shipmentId], r.body)[shipmentId] : ratesFailed([shipmentId], r.status == null ? 'No answer from Nexus.' : readFailWords(r.status, r.body, 'the rate'))[shipmentId]
    setRate(read)
    setRateAt(new Date())
  }, [shipmentId])

  /** `fresh`: the box fields start again from what the parcel stores (first read, after a split). */
  const load = useCallback(async (fresh: boolean) => {
    const r = await readJson<PackShipment & ShipmentRefusalBody>(`/fulfillment/shipments/${encodeURIComponent(shipmentId)}`)
    if (!r.ok || !r.body) {
      setReadError({ words: r.status == null ? 'No answer from Nexus.' : refusalWords(r.status, r.body, 'open the pack station'), missing: r.status === 404 })
      return
    }
    const next: PackShipment = { ...r.body, items: Array.isArray(r.body.items) ? r.body.items : [] }
    setReadError(null)
    setShipment(next)
    if (fresh) setForm(startForm(next))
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
  }, [shipmentId, readRate])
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
  const onCount = useCallback(() => {
    const result = countScan(items, counts, code)
    if (result.outcome.kind === 'empty') return
    const line = logLine(result.outcome, new Date())
    setCounts(result.counts)
    setNotice(scanNotice(result.outcome, ref))
    if (line) setLog((l) => [line, ...l])
    setCode('')
    scanRef.current?.focus()
  }, [items, counts, code, ref])
  const restart = useCallback(() => { setCounts({}); setNotice(null); setLog([]); scanRef.current?.focus() }, [])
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
  const rows = useMemo<LineRow[]>(() => items.map((item) => ({ item, scanned: counts[item.id] ?? 0, move: moves[item.id] ?? 0 })), [items, counts, moves])

  // ── Writes ──
  const [busy, setBusy] = useState<Busy>(null)
  const [result, setResult] = useState<Result | null>(null)
  const status = shipment?.status ?? ''
  const unrecorded = shipment && readUnrecorded()[shipment.id] ? NOT_RECORDED : null
  const holdInput = { status, heldReason: shipment?.heldReason, items, counts, weight: form.weight, busy: busy !== null, canManage }
  const packHeld = shipment ? packOnlyHeld(holdInput) : 'Reading…'
  const printHeld = shipment ? printHeldReason({ ...holdInput, rate, customs, customsError: customs ? null : customsError, unrecorded }) : 'Reading…'

  const pack = useCallback(async (): Promise<boolean> => {
    const res = await readJson<ShipmentRefusalBody>(`/fulfillment/shipments/${encodeURIComponent(shipmentId)}/pack`, {
      method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(packBody(form, items)),
    })
    if (res.ok) return true
    setResult({ tone: 'danger', title: 'Not packed', desc: res.status == null ? 'No answer from Nexus: reload to see whether it was packed.' : refusalWords(res.status, res.body, 'pack') })
    return false
  }, [shipmentId, form, items])

  const packOnly = useCallback(async () => {
    if (packHeld) return
    setBusy('pack')
    setResult(null)
    try {
      if (!(await pack())) return
      toast(packedToast(ref), 'success')
      emitInvalidation({ type: 'shipment.updated', id: shipmentId })
      await load(false)
    } finally {
      setBusy(null)
    }
  }, [packHeld, pack, toast, ref, shipmentId, load])

  const packAndPrint = useCallback(async () => {
    if (printHeld || rate?.state !== 'ok') return
    setBusy('print')
    setResult(null)
    try {
      if (!(await pack())) return
      emitInvalidation({ type: 'shipment.updated', id: shipmentId })
      const r = await buyLabel(shipmentId, buyBody(rate.rate))
      const a = buyAnswer(r.status, r.body, ref)
      if (a.kind === 'bought') {
        const opened = a.labelUrl ? !!window.open(a.labelUrl, '_blank', 'noopener') : false
        const paid = a.paidEur != null ? moneyWords(a.paidEur, 'EUR') : null
        setResult({
          tone: 'success',
          title: 'Packed, label printed',
          desc: [`${ref} · ${rate.rate.serviceName}`, paid, a.tracking ? `tracking ${a.tracking}` : null].filter(Boolean).join(' · ')
            + (opened ? '. The label opens in a new tab.' : '. Open it in Shipments › Label printed to print it.'),
        })
      } else if (a.kind === 'notRecorded') {
        writeUnrecorded({ ...readUnrecorded(), [shipmentId]: { ref, orderId: shipment?.orderId ?? null, key: r.key, body: r.sent } })
        setResult({ tone: 'danger', title: a.banner.title, desc: `${a.banner.desc} The parcel is packed.` })
      } else if (a.kind === 'unsure') {
        setResult({ tone: a.banner.tone, title: a.banner.title, desc: `${a.banner.desc} The parcel is packed.` })
      } else {
        setResult({ tone: 'warning', title: 'Packed, but the label was not bought', desc: `${a.banner.title}. ${a.banner.desc} The parcel stays packed.` })
        if (a.rereadRate) void readRate()
      }
      emitInvalidation({ type: 'shipment.updated', id: shipmentId })
      await load(false)
    } finally {
      setBusy(null)
    }
  }, [printHeld, rate, pack, shipmentId, ref, shipment, readRate, load])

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

  const printSlip = useCallback(() => {
    window.open(api(`/fulfillment/shipments/${encodeURIComponent(shipmentId)}/pack-slip.html`), '_blank', 'noopener')
  }, [shipmentId])

  // ── Keys (the ONE key hint sits in the lines' footer) ──
  const hostRef = useRef<HTMLDivElement>(null)
  const shortcuts: GridShortcut[] = [
    { key: '/', label: KEYS.scan, run: () => { if (mode !== 'scan') toMode('scan'); scanRef.current?.focus() } },
    { key: 's', label: KEYS.mode, run: () => toMode(mode === 'scan' ? 'split' : 'scan') },
    { key: 'p', label: KEYS.print, run: () => void packAndPrint(), disabled: printHeld ?? false },
    { key: 'm', label: KEYS.pack, run: () => void packOnly(), disabled: packHeld ?? false },
    { key: 'h', label: KEYS.problem, run: openHold, disabled: holdHeld ?? false },
  ]
  const hints = useGridShortcuts(hostRef, shortcuts, { enabled: !!shipment })
  const keyHints = useMemo(() => [SCANNER_HINT, ...hints.map((h) => ({ ...h, disabled: false }))], [hints])

  const actions = (
    <>
      <Button size="sm" onClick={printSlip}><FileText size={13} aria-hidden /> Pack slip</Button>
      <Button size="sm" onClick={openHold} heldReason={holdHeld}><AlertTriangle size={13} aria-hidden /> Problem</Button>
      <Button size="sm" asChild><Link href={PACK_HOME}><ArrowLeft size={13} aria-hidden /> Pack home</Link></Button>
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
              title={readError.missing ? 'This parcel does not exist' : 'The parcel could not be read'}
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

  const blocked = statusBlock(status, shipment.heldReason)
  const check = weightCheck(shipment.suggestedWeightGrams, form.weight)
  const set = (key: keyof PackForm) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [key]: e.target.value }))
  const compareHref = shipment.orderId ? orderHref(`${PACK_HOME}/${encodeURIComponent(shipmentId)}?section=parcels`, shipment.orderId, shipmentId) : null

  return (
    <OutboundFrame kind="sheet" title={`Pack ${ref}`} subtitle={whoWords(order) || undefined} crumb={ref} actions={actions}>
      <div ref={hostRef} className={s.page}>
        {blocked && (
          <Banner tone="warning" title="Not packable now" action={status === 'ON_HOLD' ? <Button size="sm" asChild><Link href={outboundHref('shipQueue', { tab: 'held' })}>Problem shelf</Link></Button> : undefined}>
            {blocked}
          </Banner>
        )}
        {!blocked && status === 'PACKED' && !result && (
          <Banner tone="info" title="Packed before">Packing again stores the new weight and size.</Banner>
        )}
        {result && (
          <Banner tone={result.tone} title={result.title} onDismiss={() => setResult(null)}>
            {result.desc}
          </Banner>
        )}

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
                  <span className={s.tags}>
                    {order?.channel && <OrderTags channel={order.channel} fulfilment={order.fulfilment} prime={!!order.isPrime} business={!!order.isBusinessOrder} hideChannel />}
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

            {/* ── The lines ── */}
            <GridCard
              toolbar={(
                <GridToolbar
                  count={<Tag tone={left.tone}>{left.text}</Tag>}
                  right={log.length > 0 ? <Button size="sm" variant="link" onClick={restart}>Start the scans again</Button> : undefined}
                />
              )}
              footer={<GridFooterStrip><GridKeyHint placement="pager" hints={keyHints} /></GridFooterStrip>}
            >
              <NexusGrid<LineRow>
                domLayout="autoHeight"
                rows="media"
                rowData={rows}
                getRowId={ROW_ID}
                columnDefs={mode === 'split' ? SPLIT_COLUMNS : BASE_COLUMNS}
                defaultColDef={DEFAULT_COLDEF}
                context={context}
                suppressCellFocus={false}
              />
            </GridCard>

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
                <Field label="Weight" required hint={weightHint(shipment.suggestedWeightGrams)}>
                  <Input type="number" inputMode="decimal" min={1} value={form.weight} onChange={set('weight')} suffix="g" />
                </Field>
                {check && (
                  <div className={s.row}>
                    <Tag tone={check.tone}>Weight check</Tag>
                    <span className={`${s.muted} ${s.grow}`}>{check.words}</span>
                  </div>
                )}
                <div className={s.fields}>
                  <Field label="Length"><Input type="number" inputMode="decimal" min={0} value={form.length} onChange={set('length')} suffix="cm" /></Field>
                  <Field label="Width"><Input type="number" inputMode="decimal" min={0} value={form.width} onChange={set('width')} suffix="cm" /></Field>
                  <Field label="Height"><Input type="number" inputMode="decimal" min={0} value={form.height} onChange={set('height')} suffix="cm" /></Field>
                </div>
                <span><Button size="sm" variant="link" heldReason={BOX_PRESETS_HELD}>Box presets</Button></span>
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

      <Modal
        open={holdOpen}
        onClose={() => setHoldOpen(false)}
        title={`Put ${ref} on the problem shelf?`}
        subtitle="It is held with your reason and leaves Pack until someone releases it."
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
    </OutboundFrame>
  )
}
