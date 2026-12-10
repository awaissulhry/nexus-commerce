'use client'

/**
 * Outbound › Pick lists › one batch (`?batch=<id>`; boards O13Batch, O13BatchPhone, O14EmptyCap O-14e).
 *
 * Desktop: the DS DetailModal (centred; a full-screen sheet below the phone breakpoint; Esc gives the focus back to the
 * Open button or code that opened it):
 *   Header   "Batch PL-0912" · "IT-MAIN · Pick to pile · 4 shipments · 6 units" · status tag   Print · ▲ n of N ▼ · ✕
 *            (J / K walk the open batches)
 *   Tabs     Pile (rows) · Per order (shipments). The tab chosen is saved as the batch's mode (PATCH {version, mode}).
 *   Body     the answers (changed since you opened it · not sure · refused · O-14e partly picked · done + Open Pack) ·
 *            Picker (PATCH assignedToUserId) · the note · Pile: the walk rows with ticks (a walking aid, not saved) ·
 *            Per order: a card per shipment with its lines and "Remove from batch" (POST …/remove)
 *   Footer   Cancel batch (asks first: CountConfirm) · Start picking (OPEN only; PATCH status PICKING) · primary
 *            "Mark n shipments picked" (POST …/picked) — a done batch: Close
 *
 * Phone (O13BatchPhone): the batch's pile as the floor walk (PickFloor): "Pick to pile · Marco R.", scan to tick, the
 * rows; Cancel · Mark batch picked at the bottom.
 *
 * Every write is read by `writeOutcome`. 409 STALE_VERSION / WRONG_STATUS → "This batch changed since you opened it"
 * (with Read again) and the batch is read again; no answer / 502 / 503 / 504 / a bare 500 → "not sure, pressing again
 * cannot do it twice": the key AND the body it sent stay (batchApi.keyedPost), the batch is read again. A cancel's answer
 * is said inside the confirm (the dialog on top). Mark picked that skips shipments (held, binned, already picked) keeps
 * the batch open with the O-14e warning; all moved → a toast and the batch closes.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { CheckCircle2, Play, Printer } from 'lucide-react'
import { Banner, Card, Field, useToast } from '@/design-system/components'
import { GridCard, IdentityCell, NexusGrid, gridSelection, type GridApi, type NexusGridProps } from '@/design-system/grid'
import { DetailModal } from '@/design-system/patterns'
import { Button, Select, Tag } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import { commandKeyFor } from '@/lib/command-key'
import Link from '@/lib/workspaces/Link'
import { comingLater } from '../_lib/heldWords'
import { outboundHref } from '../_lib/outboundRoutes'
import { shipmentStatusWords } from '../_lib/statusWords'
import { CountConfirm } from '../_ui/CountConfirm'
import { OrderTags } from '../_ui/OrderTags'
import { batchListPath, batchPath, cancelBatch, markBatchPicked, patchBatch, removeFromBatch, type BatchPatch } from './batchApi'
import {
  BATCH_EDIT_PERMISSION, OPEN_BATCHES_QUERY, BATCH_NAV_LABELS, REREAD_WORDS, batchIntent, modeChoice, modeNote, releaseAfter, STALE_TITLE, batchHead, batchWriteHeld, cancelWords, cancelledWords, doneWords,
  isPickable, markBatchLabel, orderCardWords, pickedResult, pileLines, pileTickWords, staleWords, viewOfMode, writeOutcome,
  type BatchDetailAnswer, type BatchView, type PickedAnswerBody, type PickedResult, type WriteOutcome,
} from './batchDetailModel'
import { batchTotal, pickerChoices, type PickBatchListAnswer, type PickBatchRow } from './batchModel'
import { PICK_DEFAULT_COLDEF, pileColumns } from './pickColumns'
import { PickFloor } from './PickFloor'
import { itemWords, lineStamp, liveTicks, readErrorWords, scanTick, type PickLine, type PickShipment } from './pickModel'
import s from './batch.module.css'

export interface BatchDetailProps {
  batchId: string
  /** A phone: the floor walk instead of the dialog (O13BatchPhone). */
  narrow: boolean
  canAdjust: boolean
  me: { id: string; displayName: string } | null
  /** Bumped each time the page reads: the batch reads with it. */
  readTick: number
  onGo: (id: string) => void
  onClose: () => void
  /** A write landed (or may have): the page reads again (the lists, the counts, this batch). */
  onChanged: () => void
  /** The order popup's address for an order (keeps the page's query). */
  orderLink: (orderId: string) => string
  /** Pack home (Open Pack after the batch is picked). */
  packHref: string
}

type BatchBody = { batch?: PickBatchRow; code?: string; error?: string; status?: string }
interface Notice { tone: 'warning' | 'danger'; title: string; words: string }

const PRINT_LATER = comingLater("printing one batch on its own (today Print on the pick list prints the whole walk)")
const ROW_ID: NonNullable<NexusGridProps<PickLine>['getRowId']> = (p) => p.data.key
const SELECTION = gridSelection<PickLine>({ selectAll: 'all' }) as NexusGridProps<PickLine>['rowSelection']
const PILE_COLUMNS = pileColumns()

async function readJson<T>(path: string, signal: AbortSignal): Promise<{ data: T | null; error: string | null }> {
  const res = await fetch(`${getBackendUrl()}${path}`, { cache: 'no-store', signal })
  const body = await res.json().catch(() => null) as (T & { error?: unknown }) | null
  return res.ok && body ? { data: body, error: null } : { data: null, error: readErrorWords(res.status, body) }
}

function noticeOf(o: Extract<WriteOutcome<unknown>, { kind: 'unsure' | 'refused' }>): Notice {
  return { tone: o.kind === 'unsure' ? 'warning' : 'danger', title: o.title, words: o.words }
}

export function BatchDetail({ batchId, narrow, canAdjust, me, readTick, onGo, onClose, onChanged, orderLink, packHref }: BatchDetailProps) {
  const { toast } = useToast()

  // ── Reads: the batch, and the open batches (J / K, the picker choices) ──
  const [read, setRead] = useState<{ id: string; data: BatchDetailAnswer | null; error: string | null } | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [modeSaving, setModeSaving] = useState(false)
  const busyRef = useRef(false)
  // After a write whose outcome is unknown, its buttons stay held until the batch is read again (releaseAfter).
  const holdForRead = useRef(false)
  const releaseHold = () => {
    if (!holdForRead.current) return
    holdForRead.current = false
    busyRef.current = false
    setBusy(null)
    setModeSaving(false)
  }
  const [openList, setOpenList] = useState<PickBatchListAnswer | null>(null)
  const [readAgain, setReadAgain] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    void (async () => {
      try {
        const [one, open] = await Promise.all([
          readJson<BatchDetailAnswer>(batchPath(batchId), controller.signal),
          readJson<PickBatchListAnswer>(batchListPath(OPEN_BATCHES_QUERY), controller.signal),
        ])
        if (controller.signal.aborted) return
        // A failed read keeps what was read of this batch (and says so).
        setRead((r) => ({ id: batchId, data: one.data ?? (r?.id === batchId ? r.data : null), error: one.error }))
        if (open.data) setOpenList(open.data)
        releaseHold()
      } catch (e) {
        if (controller.signal.aborted) return
        setRead((r) => ({ id: batchId, data: r?.id === batchId ? r.data : null, error: e instanceof Error ? e.message : 'No answer.' }))
        releaseHold()
      }
    })()
    return () => controller.abort()
  }, [batchId, readTick, readAgain])
  const answer = read?.id === batchId ? read.data : null
  const readError = read?.id === batchId ? read.error : null

  // Another batch (J / K) starts with nothing said.
  const [view, setView] = useState<BatchView | null>(null)
  const [stale, setStale] = useState<{ status: string | null } | null>(null)
  const [notice, setNotice] = useState<Notice | null>(null)
  const [result, setResult] = useState<PickedResult | null>(null)
  const [asking, setAsking] = useState(false)
  const [askNotice, setAskNotice] = useState<Notice | null>(null)
  const [scanNote, setScanNote] = useState<{ tone: 'success' | 'danger'; words: string } | null>(null)
  const [stamps, setStamps] = useState<ReadonlyMap<string, string>>(new Map())
  useEffect(() => {
    setView(null); setStale(null); setNotice(null); setResult(null); setAsking(false); setAskNotice(null); setScanNote(null); setStamps(new Map())
  }, [batchId])

  const lines = useMemo(() => pileLines(answer), [answer])
  const ticked = useMemo(() => liveTicks(stamps, lines), [stamps, lines])
  const head = answer ? batchHead(answer) : null
  const shown: BatchView = view ?? viewOfMode(answer?.batch.mode ?? 'PILE')
  const toggle = (key: string, on?: boolean) => {
    const line = lines.find((l) => l.key === key)
    setStamps((prev) => {
      const next = new Map([...prev].filter(([k]) => ticked.has(k)))
      if (on ?? !next.has(key)) { if (line) next.set(key, lineStamp(line)) } else next.delete(key)
      return next
    })
  }
  const pickers = useMemo(() => pickerChoices(me, [...(openList?.rows ?? []), ...(answer ? [answer.batch] : [])]), [me, openList, answer])

  // ── Writes ──
  const reread = useCallback(() => { setReadAgain((n) => n + 1); onChanged() }, [onChanged])
  const write = useCallback(async <B extends BatchBody>(
    label: string,
    send: () => Promise<{ response: Response; body: B | null }>,
    what: { unsure: string; refused: string; request: string },
  ): Promise<WriteOutcome<B>> => {
    busyRef.current = true
    setBusy(label)
    let outcome: WriteOutcome<B>
    try {
      const { response, body } = await send()
      outcome = writeOutcome<B>({ ok: response.ok, status: response.status, body }, what)
    } catch {
      outcome = writeOutcome<B>(null, what)
    }
    // The batch it answers (its new version) counts at once, in the same step that frees the buttons: no render may
    // offer a button with the old version (a quick next press would be refused as stale).
    const next = outcome.kind === 'done' ? outcome.body.batch : undefined
    if (next) setRead((r) => (r?.data && r.data.batch.id === next.id ? { ...r, data: { ...r.data, batch: { ...r.data.batch, ...next } } } : r))
    if (releaseAfter(outcome.kind) === 'read') {
      holdForRead.current = true
      setBusy(REREAD_WORDS)
    } else {
      busyRef.current = false
      setBusy(null)
    }
    reread()
    return outcome
  }, [reread])

  /** A write from the batch's own view: its answer is said in the view. */
  const inView = useCallback(async <B extends BatchBody>(
    label: string,
    send: () => Promise<{ response: Response; body: B | null }>,
    what: { unsure: string; refused: string; request: string },
    done: (body: B) => void,
  ) => {
    if (busyRef.current) return
    const outcome = await write(label, send, what)
    if (outcome.kind === 'done') { setStale(null); setNotice(null); done(outcome.body); return }
    if (outcome.kind === 'stale') { setNotice(null); setStale({ status: outcome.status }); return }
    setNotice(noticeOf(outcome))
  }, [write])

  const patch = useCallback((label: string, body: Omit<BatchPatch, 'version'>, done: (b: BatchBody) => void) => {
    if (!answer) return
    void inView<BatchBody>(label, () => patchBatch<BatchBody>(answer.batch.id, { version: answer.batch.version, ...body }),
      { unsure: 'Not sure if the change was saved', refused: 'The change was not saved', request: 'batch change' }, done)
  }, [answer, inView])

  const choosePicker = (value: string) => {
    if (!answer) return
    const name = pickers.find((p) => p.value === value)?.label
    patch('Saving…', { assignedToUserId: value || null }, () => toast(value ? `Batch given to ${name}` : 'Batch has no picker now', 'success'))
  }
  const chooseView = (next: string) => {
    const v = next === 'order' ? 'order' : 'pile'
    if (!answer) { setView(v); return }
    // The tab chosen is the batch's mode (board O13), saved while the batch is open and the person may change it. While
    // another write runs the tab stays (its held words show in the footer); otherwise the note says what is true.
    const choice = modeChoice({ live: !!head?.live, canAdjust, busy, saved: viewOfMode(answer.batch.mode), next: v })
    if (choice === 'held') return
    setView(v)
    if (choice !== 'save') return
    setModeSaving(true)
    void inView<BatchBody>('Saving…', () => patchBatch<BatchBody>(answer.batch.id, { version: answer.batch.version, mode: v === 'order' ? 'ORDER' : 'PILE' }),
      { unsure: 'Not sure if the change was saved', refused: 'The change was not saved', request: 'batch change' }, () => undefined)
      // Not sure if it saved: "Saving…" stays until the batch is read again (releaseHold).
      .finally(() => { if (!holdForRead.current) setModeSaving(false) })
  }
  const startPicking = () => {
    if (!answer) return
    const code = answer.batch.code
    patch('Starting…', { status: 'PICKING' }, () => toast(`${code} is being picked`, 'success'))
  }

  const markPicked = () => {
    if (!answer) return
    const { batch, orders } = answer
    void inView<PickedAnswerBody>('Marking picked…', () => markBatchPicked<PickedAnswerBody>(commandKeyFor(batchIntent('picked', batch.id, batch.version)), batch.id, batch.version),
      { unsure: 'Not sure if the batch was marked picked', refused: 'The batch was not marked picked', request: 'Mark picked request' },
      (body) => {
        const res = pickedResult(batch.code, body.picked ?? 0, body.skipped ?? [], orders)
        if (res.tone === 'success') { toast(res.title, 'success'); onClose(); return }
        setResult(res)
      })
  }

  const removeOne = (shipment: PickShipment) => {
    if (!answer) return
    const { batch } = answer
    void inView<BatchBody>('Taking it out…', () => removeFromBatch<BatchBody>(commandKeyFor(batchIntent('remove', batch.id, batch.version, shipment.shipmentId)), batch.id, [shipment.shipmentId], batch.version),
      { unsure: `Not sure if ${shipment.orderRef} left the batch`, refused: `${shipment.orderRef} is still in the batch`, request: 'remove request' },
      () => toast(`${shipment.orderRef} left the batch; it is back on To pick`, 'success'))
  }

  const confirmCancel = async () => {
    if (!answer || busyRef.current) return
    const { batch } = answer
    const outcome = await write<BatchBody & { freed?: number }>('Cancelling…', () => cancelBatch<BatchBody & { freed?: number }>(commandKeyFor(batchIntent('cancel', batch.id, batch.version)), batch.id, batch.version),
      { unsure: 'Not sure if the batch was cancelled', refused: 'The batch was not cancelled', request: 'cancel request' })
    // Said inside the confirm: it is the dialog on top.
    if (outcome.kind === 'done') {
      setAsking(false); setAskNotice(null); setStale(null); setNotice(null)
      toast(cancelledWords(batch.code, outcome.body.freed ?? 0), 'success')
      return
    }
    if (outcome.kind === 'stale') { setAskNotice({ tone: 'warning', title: STALE_TITLE, words: staleWords(outcome.status) }); setStale({ status: outcome.status }); return }
    setAskNotice(noticeOf(outcome))
  }

  // ── Words ──
  const writeHeld = batchWriteHeld({ canAdjust, busy })
  const markHeld = batchWriteHeld({ canAdjust, busy }, !!head && head.pickable === 0)
  const cancel = answer ? cancelWords(answer) : null
  const done = answer ? doneWords(answer.batch.status) : null

  const notices: ReactNode = (
    <>
      {readError && answer && (
        <Banner tone="danger" title="The batch could not be refreshed" action={<Button size="sm" onClick={() => setReadAgain((n) => n + 1)}>Try again</Button>}>
          {readError} What shows is from the last read.
        </Banner>
      )}
      {stale && (
        <Banner tone="warning" title={STALE_TITLE} action={<Button size="sm" onClick={() => { setStale(null); setReadAgain((n) => n + 1) }}>Read again</Button>}>
          {staleWords(stale.status)}
        </Banner>
      )}
      {notice && <Banner tone={notice.tone} title={notice.title}>{notice.words}</Banner>}
      {result && (
        <Banner
          tone="warning"
          title={result.title}
          action={result.toQueue ? <Button asChild size="sm"><Link href={outboundHref('shipQueue', { tab: 'held' })}>Open the ship queue</Link></Button> : undefined}
        >
          {result.lines.map((l) => <div key={l}>{l}</div>)}
        </Banner>
      )}
      {done && (
        <Banner tone="info" action={answer?.batch.status === 'PICKED' ? <Button asChild size="sm"><Link href={packHref}>Open Pack</Link></Button> : undefined}>
          {done}
        </Banner>
      )}
    </>
  )

  const confirm = answer && cancel && (
    <CountConfirm
      open={asking}
      verb="cancel"
      count={answer.orders.length}
      noun="shipment"
      title={cancel.title}
      confirmLabel="Cancel batch"
      subtitle={cancel.subtitle}
      lines={cancel.lines}
      asides={[cancel.aside]}
      body={askNotice ? <div className={s.askNotice}><Banner tone={askNotice.tone} title={askNotice.title}>{askNotice.words}</Banner></div> : undefined}
      tone="danger"
      busy={busy === 'Cancelling…'}
      busyWords="Cancelling…"
      onConfirm={() => void confirmCancel()}
      onCancel={() => { setAsking(false); setAskNotice(null) }}
    />
  )
  const askCancel = () => { setAskNotice(null); setAsking(true) }

  // ── Phone (O13BatchPhone) ──
  if (narrow) {
    if (!answer || !head) {
      return (
        <div className={s.phoneState}>
          {readError
            ? <Banner tone="danger" title="The batch could not be read" action={<Button size="sm" onClick={() => setReadAgain((n) => n + 1)}>Try again</Button>}>{readError} Nothing changed.</Banner>
            : <p className={s.muted}>Reading…</p>}
        </div>
      )
    }
    const onScan = (code: string) => {
      const hit = scanTick(lines, ticked, code)
      if (hit.kind === 'ticked') toggle(hit.key, true)
      setScanNote({ tone: hit.kind === 'ticked' ? 'success' : 'danger', words: hit.words })
    }
    return (
      <>
        <PickFloor
          title={head.phoneTitle}
          lines={lines}
          ticked={ticked}
          note={scanNote}
          onScan={onScan}
          onToggle={(key) => toggle(key)}
          notices={notices}
          actions={head.live ? [
            { id: 'cancel', label: 'Cancel', onPress: askCancel, heldReason: writeHeld ?? null },
            { id: 'mark', label: 'Mark batch picked', icon: <CheckCircle2 aria-hidden />, onPress: markPicked, heldReason: markHeld ?? null },
          ] : [
            { id: 'close', label: 'Close', onPress: onClose },
          ]}
        />
        {confirm}
      </>
    )
  }

  // ── Desktop (O13Batch) ──
  const openIds = (openList?.rows ?? []).map((b) => b.id)
  const footer = head && (head.live ? (
    <>
      <Button variant="danger-outline" onClick={askCancel} heldReason={writeHeld}>Cancel batch</Button>
      <span className={s.grow} />
      {head.open && <Button onClick={startPicking} heldReason={writeHeld}><Play size={13} aria-hidden /> Start picking</Button>}
      <Button variant="primary" onClick={markPicked} heldReason={markHeld}><CheckCircle2 size={13} aria-hidden /> {markBatchLabel(head.pickable)}</Button>
    </>
  ) : <Button onClick={onClose}>Close</Button>)

  return (
    <>
      <DetailModal
        open
        onClose={onClose}
        title={head?.title ?? 'Batch'}
        subtitle={head?.subtitle}
        meta={head ? <Tag tone={head.status.tone}>{head.status.label}</Tag> : undefined}
        actions={<Button size="sm" heldReason={PRINT_LATER}><Printer size={13} aria-hidden /> Print</Button>}
        nav={{ ids: openIds, current: batchId, onGo, noun: 'batch', total: batchTotal(openList?.counts ?? null, 'open') }}
        tabs={[
          { id: 'pile', label: 'Pile', count: answer ? lines.length : null },
          { id: 'order', label: 'Per order', count: answer ? answer.orders.length : null },
        ]}
        tabsLabel="Batch views"
        labels={BATCH_NAV_LABELS}
        activeTab={shown}
        onTabChange={chooseView}
        loading={!answer && !readError}
        error={!answer && readError ? `${readError} Nothing changed.` : undefined}
        onRetry={() => setReadAgain((n) => n + 1)}
        footer={footer}
      >
        {answer && head && (
          <div className={s.detail}>
            {notices}
            <div className={s.pickerRow}>
              <div className={s.picker}>
                <Field label="Picker" hint={head.live && !canAdjust ? BATCH_EDIT_PERMISSION : undefined}>
                  {head.live ? (
                    <Select size="sm" value={answer.batch.assignedToUserId ?? ''} disabled={!canAdjust || !!busy} onChange={(e) => choosePicker(e.target.value)}>
                      {pickers.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
                    </Select>
                  ) : <span>{answer.batch.assignedToName?.trim() || 'Nobody'}</span>}
                </Field>
              </div>
              <span className={s.grow} />
              <span className={s.muted} role="status">{modeNote({ live: head.live, canAdjust, saved: viewOfMode(answer.batch.mode), shown, saving: modeSaving })}</span>
            </div>
            {answer.batch.notes && <p className={s.note}><span className={s.muted}>Note:</span> {answer.batch.notes}</p>}
            {shown === 'pile'
              ? <PileGrid lines={lines} ticked={ticked} stamps={stamps} setStamps={setStamps} />
              : (
                <div className={s.orders}>
                  {answer.orders.map((o) => (
                    <OrderCard key={o.shipmentId} order={o} link={o.orderId ? orderLink(o.orderId) : null}
                      remove={head.live && isPickable(o) ? { held: writeHeld, run: () => removeOne(o) } : null} />
                  ))}
                </div>
              )}
          </div>
        )}
      </DetailModal>
      {confirm}
    </>
  )
}

/** The Pile tab: the walk rows with ticks (a walking aid on this screen only). */
function PileGrid({ lines, ticked, stamps, setStamps }: {
  lines: PickLine[]
  ticked: ReadonlySet<string>
  stamps: ReadonlyMap<string, string>
  setStamps: (update: (prev: ReadonlyMap<string, string>) => ReadonlyMap<string, string>) => void
}) {
  const apiRef = useRef<GridApi<PickLine> | null>(null)
  const live = () => (apiRef.current && !apiRef.current.isDestroyed() ? apiRef.current : null)
  const onSelectionChanged = useCallback<NonNullable<NexusGridProps<PickLine>['onSelectionChanged']>>((e) => {
    setStamps((prev) => new Map(e.api.getSelectedRows().map((r) => [r.key, prev.get(r.key) ?? lineStamp(r)] as const)))
  }, [setStamps])
  // A tick whose row changed on a re-read (another shipment joined it, its units moved) comes off the grid too.
  useEffect(() => {
    const api = live()
    if (!api) return
    api.forEachNode((node) => {
      const on = !!node.data && ticked.has(node.data.key)
      if (node.isSelected() !== on) node.setSelected(on)
    })
    if (ticked.size !== stamps.size) setStamps((prev) => new Map([...prev].filter(([key]) => ticked.has(key))))
  }, [ticked, stamps, setStamps])
  const onRowClicked = useCallback<NonNullable<NexusGridProps<PickLine>['onRowClicked']>>((e) => {
    const target = (e.event?.target ?? null) as HTMLElement | null
    if (target?.closest?.('a, button, input, .ag-selection-checkbox')) return
    e.node.setSelected(!e.node.isSelected())
  }, [])
  return (
    <GridCard footer={<div className={s.pileFoot}>{pileTickWords(ticked.size, lines.length)}</div>}>
      <NexusGrid<PickLine>
        domLayout="autoHeight"
        rows="media"
        rowData={lines}
        getRowId={ROW_ID}
        columnDefs={PILE_COLUMNS}
        defaultColDef={PICK_DEFAULT_COLDEF}
        rowSelection={SELECTION}
        suppressCellFocus={false}
        onGridReady={(e) => {
          apiRef.current = e.api
          e.api.forEachNode((node) => { if (node.data && ticked.has(node.data.key)) node.setSelected(true) })
        }}
        onSelectionChanged={onSelectionChanged}
        onRowClicked={onRowClicked}
      />
    </GridCard>
  )
}

/** Per order: one shipment, its lines (photo, SKU, title · variant, bin, ×qty) and Remove from batch. */
function OrderCard({ order, link, remove }: { order: PickShipment; link: string | null; remove: { held: string | undefined; run: () => void } | null }) {
  const status = shipmentStatusWords(order.status)
  return (
    <Card
      header={(
        <span className={s.cardHead}>
          {link ? <Link href={link} className="nds-cell-title-link" title="Open the order">{order.orderRef}</Link> : <span className="nds-cell-strong">{order.orderRef}</span>}
          <span className={s.muted}>{orderCardWords(order)}</span>
        </span>
      )}
      headerAction={(
        <span className={s.cardActions}>
          <OrderTags channel={order.orderChannel ?? ''} market={order.marketplace ?? null} fulfilment={order.fulfilment ?? null} prime={!!order.isPrime} business={!!order.isBusinessOrder} hideChannel>
            {!isPickable(order) && <Tag tone={status.tone}>{status.label}</Tag>}
          </OrderTags>
          {remove && <Button size="sm" onClick={remove.run} heldReason={remove.held} aria-label={`Remove ${order.orderRef} from the batch`}>Remove from batch</Button>}
        </span>
      )}
    >
      <ul className={s.orderLines} aria-label={`Lines of ${order.orderRef}`}>
        {order.items.map((it) => {
          const words = itemWords({ title: it.productName, variant: it.variant ?? null })
          const bin = it.location?.binCode ?? null
          return (
            <li key={it.shipmentItemId} className={s.orderLine}>
              <span className={s.grow}>
                <IdentityCell image={it.thumbnailUrl ?? null} title={<span className="nds-cell-sku">{it.sku}</span>} sub={words ? <span title={words}>{words}</span> : undefined} />
              </span>
              <Tag tone={bin ? 'neutral' : 'warning'} className={s.mono}>{bin ?? 'No bin'}</Tag>
              <span className={`nds-cell-strong ${s.qty}`}>×{it.quantity}</span>
            </li>
          )
        })}
      </ul>
    </Card>
  )
}
