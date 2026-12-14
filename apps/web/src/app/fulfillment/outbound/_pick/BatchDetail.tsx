'use client'

/**
 * Outbound › Pick lists › one batch (`?batch=<id>`; boards O13Batch, O13BatchPhone, O14EmptyCap O-14e).
 *
 * Desktop: the DS DetailModal (centred; a full-screen sheet below the phone breakpoint; Esc gives the focus back to the
 * Open button or code that opened it):
 *   Header   "Batch PL-0912" · "IT-MAIN · Pick to pile · 4 shipments · 6 units" (· "1 on hold") · status tag   Print ·
 *            ▲ n of N ▼ · ✕ (J / K walk the open batches). Print prints the batch's own sheet (BatchPrintSheet, in a
 *            portal on body; `body[data-print-batch]` hides everything else on paper): its facts, then the walk in bin
 *            order with a tick box per line (Pile) or a card per shipment (Per order), as the tab shows.
 *   Tabs     Pile (rows) · Per order (shipments). The tab chosen is saved as the batch's mode (PATCH {version, mode}).
 *   Body     the answers (changed since you opened it · not sure · refused · O-14e partly picked · done + Open Pack) ·
 *            Picker (the team read, PATCH assignedToUserId) · Notes (PATCH notes, live batches; text once done) · the
 *            shipments on hold (Mark picked skips them) · Pile: the walk rows with ticks (a walking aid, not saved) ·
 *            Per order: a card per shipment with its lines, an On hold tag + its hold note, and "Remove from batch" (POST …/remove)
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
import { createPortal } from 'react-dom'
import { CheckCircle2, Play, Printer } from 'lucide-react'
import { Banner, Card, Field, useToast } from '@/design-system/components'
import { GridCard, NexusGrid, gridSelection, type GridApi, type NexusGridProps } from '@/design-system/grid'
import { DetailModal } from '@/design-system/patterns'
import { Button, Input, Pill, Tag } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import { commandKeyFor } from '@/lib/command-key'
import Link from '@/lib/workspaces/Link'
import { outboundHref } from '../_lib/outboundRoutes'
import { shipmentStatusWords } from '../_lib/statusWords'
import { whenWords } from '../../_lib/whenWords'
import { CountConfirm } from '../_ui/CountConfirm'
import { OrderTags } from '../_ui/OrderTags'
import { SmallPhotoCell } from '../_ui/SmallPhotoCell'
import { batchListPath, batchPath, cancelBatch, markBatchPicked, patchBatch, removeFromBatch, usePickerRead, type BatchPatch } from './batchApi'
import {
  BATCH_EDIT_PERMISSION, NOTES_MAX, OPEN_BATCHES_QUERY, BATCH_NAV_LABELS, REREAD_WORDS, batchIntent, modeChoice, modeNote, releaseAfter, STALE_TITLE, batchHead, batchWriteHeld, cancelWords, cancelledWords, doneWords,
  batchPrintSheet, heldBanner, pileApartWords, holdNote, isPickable, markBatchLabel, markHeldWords, notesBody, notesLostWords, notesView, orderCardWords, pickedResult, pickerView,
  pileLines, pileTickWords, printHeld, settleNotesDraft, staleWords, viewOfMode, writeOutcome,
  type BatchDetailAnswer, type BatchShipment, type BatchView, type NotesDraft, type PickedAnswerBody, type PickedResult, type PrintLine, type PrintSheet, type WriteOutcome,
} from './batchDetailModel'
import { batchTotal, type PickBatchListAnswer, type PickBatchRow } from './batchModel'
import { PickerField } from './NewBatchModal'
import { PICK_DEFAULT_COLDEF, pileColumns } from './pickColumns'
import { PickFloor } from './PickFloor'
import { itemWords, lineStamp, liveTicks, readErrorWords, scanTick, type PickLine, type PickShipment } from './pickModel'
import s from './batch.module.css'
import ps from './pick.module.css'
import { asSentence } from '../../_lib/sentence'
import { ReadError } from '../../_ui/ReadError'
import { readFailedTitle } from '../../_lib/readErrorWords'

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
  /** The batch's code once read (null before and after): the page's last crumb ("Pick lists › PL-0912"). */
  onShown?: (code: string | null) => void
}

type BatchBody = { batch?: PickBatchRow; code?: string; error?: string; status?: string }
interface Notice { tone: 'warning' | 'danger'; title: string; words: string }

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

/** Ends the words with a full stop, so the next sentence does not run into them. */
const sentence = (words: string) => (/[.!?]$/.test(words.trim()) ? words : `${words}.`)

export function BatchDetail({ batchId, narrow, canAdjust, me, readTick, onGo, onClose, onChanged, orderLink, packHref, onShown }: BatchDetailProps) {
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
  const shownCode = answer?.batch.code ?? null
  useEffect(() => { onShown?.(shownCode) }, [onShown, shownCode])
  useEffect(() => () => onShown?.(null), [onShown])

  // Another batch (J / K) starts with nothing said.
  const [view, setView] = useState<BatchView | null>(null)
  const [stale, setStale] = useState<{ status: string | null } | null>(null)
  const [notice, setNotice] = useState<Notice | null>(null)
  const [result, setResult] = useState<PickedResult | null>(null)
  const [asking, setAsking] = useState(false)
  const [askNotice, setAskNotice] = useState<Notice | null>(null)
  const [scanNote, setScanNote] = useState<{ tone: 'success' | 'danger'; words: string } | null>(null)
  const [stamps, setStamps] = useState<ReadonlyMap<string, string>>(new Map())
  // What the person typed in Notes: kept across re-reads (and a not-sure save) until the batch holds it.
  const [notesDraft, setNotesDraft] = useState<NotesDraft | null>(null)
  useEffect(() => {
    setView(null); setStale(null); setNotice(null); setResult(null); setAsking(false); setAskNotice(null); setScanNote(null); setStamps(new Map())
    setNotesDraft(null)
  }, [batchId])
  const savedNotes = answer?.batch.notes ?? null
  useEffect(() => { setNotesDraft((d) => settleNotesDraft(d, savedNotes)) }, [savedNotes])
  // Print: the sheet is put on body, then the browser prints; `data-print-batch` lives only while it prints.
  const [printing, setPrinting] = useState(false)
  useEffect(() => {
    if (!printing) return
    const body = document.body
    const done = () => { body.removeAttribute('data-print-batch'); setPrinting(false) }
    body.setAttribute('data-print-batch', '')
    window.addEventListener('afterprint', done, { once: true })
    window.print()
    return () => { window.removeEventListener('afterprint', done); body.removeAttribute('data-print-batch') }
  }, [printing])

  const lines = useMemo(() => pileLines(answer), [answer])
  const apartWords = useMemo(() => pileApartWords(answer), [answer])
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
  const pickerRead = usePickerRead(!narrow)
  const assigneeId = answer?.batch.assignedToUserId ?? null
  const assigneeName = answer?.batch.assignedToName ?? null
  const pickers = useMemo(() => pickerView(pickerRead.read, me, [{ id: assigneeId, name: assigneeName }]), [pickerRead.read, me, assigneeId, assigneeName])
  const notes = answer ? notesView({ saved: savedNotes, draft: notesDraft, busy }) : null
  const notesLost = answer ? notesLostWords(notesDraft, savedNotes, !!head?.live) : null
  const sheet = printing && answer ? batchPrintSheet(answer, shown, whenWords(Date.now())) : null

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

  const choosePicker = (value: string, label: string) => {
    if (!answer) return
    patch('Saving…', { assignedToUserId: value || null }, () => toast(value ? `Batch given to ${label}` : 'Batch has no picker now', 'success'))
  }
  const saveNotes = () => {
    if (!answer || !notesDraft) return
    const text = notesBody(notesDraft.text)
    // The typed text stays (notesDraft) whatever the answer: done → the batch read holds it and the draft settles; not
    // sure → the controls stay held until the re-read; stale or refused → it waits for another press.
    patch('Saving the note…', { notes: text }, () => toast(text ? 'Note saved' : 'Note cleared', 'success'))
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
  const markHeld = head ? markHeldWords({ canAdjust, busy }, head) : writeHeld
  const onHold = answer ? heldBanner(answer.orders) : null
  const cancel = answer ? cancelWords(answer) : null
  const done = answer ? doneWords(answer.batch.status) : null

  const notices: ReactNode = (
    <>
      {readError && answer && (
        <ReadError thing="the batch" error={asSentence(readError)} shown onRetry={() => setReadAgain((n) => n + 1)} />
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
          action={result.toQueue ? <Button asChild size="sm" touch={narrow}><Link href={outboundHref('shipQueue', { tab: 'held' })}>Open the ship queue</Link></Button> : undefined}
        >
          {result.lines.map((l) => <div key={l}>{l}</div>)}
        </Banner>
      )}
      {onHold && (
        <Banner tone="warning" title={onHold.title}>
          {onHold.lines.map((l) => <div key={l}>{l}</div>)}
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
      // Lead ruling (2026-12-11, R7 exception): never "Cancel" beside "Cancel batch"; the way back keeps the batch.
      cancelLabel="Keep batch"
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
            ? <ReadError thing="the batch" error={asSentence(readError)} shown={false} onRetry={() => setReadAgain((n) => n + 1)} />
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
      {/* Audit V: no held words here — the banner and the header's "1 on hold" Pill say it (board O13). */}
      <span className={s.grow} />
      {head.open && <Button onClick={startPicking} heldReason={writeHeld}><Play size={13} aria-hidden /> Start picking</Button>}
      <Button variant="primary" onClick={markPicked} heldReason={markHeld}><CheckCircle2 size={13} aria-hidden /> {markBatchLabel(head.movable)}</Button>
    </>
  ) : <Button onClick={onClose}>Close</Button>)

  return (
    <>
      <DetailModal
        open
        onClose={onClose}
        title={head?.title ?? 'Batch'}
        subtitle={head ? (
          // Visual pass (board O13): warehouse and mode as Pills, the size, "1 on hold" as a warning Pill.
          <span className={ps.hdPills} role="group" aria-label={head.subtitle}>
            {head.pills.warehouse && <Pill tone="neutral">{head.pills.warehouse}</Pill>}
            <Pill tone="info">{head.pills.mode}</Pill>
            <span>{head.pills.size}</span>
            {head.held > 0 && <Pill tone="warning">{`${head.held} on hold`}</Pill>}
          </span>
        ) : undefined}
        meta={head ? <Pill tone={head.status.tone} dot>{head.status.label}</Pill> : undefined}
        actions={<Button size="sm" heldReason={printHeld(answer)} onClick={() => setPrinting(true)}><Printer size={13} aria-hidden /> Print</Button>}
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
        error={!answer && readError ? `${readFailedTitle('the batch')}. ${asSentence(readError)}` : undefined}
        onRetry={() => setReadAgain((n) => n + 1)}
        footer={footer}
      >
        {answer && head && (
          <div className={s.detail}>
            {notices}
            <div className={s.pickerRow}>
              <div className={s.picker}>
                {head.live ? (
                  <PickerField
                    size="sm"
                    view={pickers}
                    value={answer.batch.assignedToUserId ?? ''}
                    onChange={choosePicker}
                    held={!canAdjust ? BATCH_EDIT_PERMISSION : busy ?? undefined}
                    onRetry={pickerRead.retry}
                    onShortList={pickerRead.chooseShortList}
                  />
                ) : <Field label="Picker"><span>{answer.batch.assignedToName?.trim() || 'Nobody'}</span></Field>}
              </div>
              <span className={s.grow} />
              <span className={s.muted} role="status">{modeNote({ live: head.live, canAdjust, saved: viewOfMode(answer.batch.mode), shown, saving: modeSaving })}</span>
            </div>
            {notesLost && <Banner tone="warning" title={notesLost} />}
            {head.live && canAdjust && notes ? (
              <Field label="Notes" htmlFor="batch-notes" hint={busy ?? notes.hint ?? undefined}>
                <span className={s.notesRow}>
                  <span className={s.grow}>
                    <Input
                      id="batch-notes"
                      size="sm"
                      type="text"
                      placeholder="Optional, for the picker"
                      maxLength={NOTES_MAX}
                      value={notes.value}
                      disabled={!!busy}
                      onChange={(e) => { const text = e.target.value; setNotesDraft((d) => ({ text, base: d?.base ?? savedNotes ?? '' })) }}
                      onKeyDown={(e) => { if (e.key === 'Enter' && notes.saveHeld === undefined) { e.preventDefault(); saveNotes() } }}
                    />
                  </span>
                  <Button size="sm" onClick={saveNotes} heldReason={notes.saveHeld}>Save note</Button>
                </span>
              </Field>
            ) : answer.batch.notes ? <p className={s.note}><span className={s.muted}>Note:</span> {answer.batch.notes}</p> : null}
            {shown === 'pile'
              ? <PileGrid lines={lines} apart={apartWords} ticked={ticked} stamps={stamps} setStamps={setStamps} />
              : (
                <div className={s.orders}>
                  {answer.orders.map((o) => (
                    <OrderCard key={o.shipmentId} order={o} held={o.held === true && isPickable(o)} link={o.orderId ? orderLink(o.orderId) : null}
                      remove={head.live && isPickable(o) ? { held: writeHeld, run: () => removeOne(o) } : null} />
                  ))}
                </div>
              )}
          </div>
        )}
      </DetailModal>
      {confirm}
      {sheet && createPortal(<BatchPrintSheet sheet={sheet} />, document.body)}
    </>
  )
}

/**
 * The paper sheet of one batch. On body only while Print runs; `body[data-print-batch]` (batch.module.css) hides
 * everything else on paper, and the sheet never shows on screen.
 */
function BatchPrintSheet({ sheet }: { sheet: PrintSheet }) {
  const lines = (list: readonly PrintLine[]) => (
    <ol className={s.printLines}>
      <li className={s.printHead}><span>Done</span><span>Bin</span><span>SKU</span><span>Product</span><span>Qty</span></li>
      {list.map((l, i) => (
        <li key={`${l.bin}|${l.sku}|${i}`} className={s.printLine}>
          <span className={s.tickBox} aria-hidden />
          <span className={s.mono}>{l.bin}</span>
          <span className={s.mono}>{l.sku}</span>
          <span>{l.product}</span>
          <span className={s.printQty}>×{l.qty}</span>
        </li>
      ))}
    </ol>
  )
  return (
    <div className={s.printSheet}>
      <h1 className={s.printTitle}>{sheet.title}</h1>
      <dl className={s.printFacts}>
        {sheet.facts.map((f) => <div key={f.label}><dt>{f.label}</dt><dd>{f.value}</dd></div>)}
      </dl>
      {sheet.held.length > 0 && (
        <div className={s.printHeld}>
          <strong>On hold — do not pick:</strong>
          {sheet.held.map((h) => <div key={h}>{h}</div>)}
        </div>
      )}
      {sheet.pile && lines(sheet.pile)}
      {sheet.apart && <p>{sheet.apart}</p>}
      {sheet.orders?.map((o) => (
        <section key={o.ref} className={s.printOrder}>
          <h2 className={s.printOrderHead}>{o.ref} <span className={s.printSub}>{o.sub}</span></h2>
          {o.hold && <p className={s.printHoldLine}>{o.hold}</p>}
          {lines(o.lines)}
        </section>
      ))}
    </div>
  )
}

/** The Pile tab: the walk rows with ticks (a walking aid on this screen only). */
function PileGrid({ lines, apart, ticked, stamps, setStamps }: {
  apart: string | null
  lines: PickLine[]
  ticked: ReadonlySet<string>
  stamps: ReadonlyMap<string, string>
  setStamps: (update: (prev: ReadonlyMap<string, string>) => ReadonlyMap<string, string>) => void
}) {
  const apiRef = useRef<GridApi<PickLine> | null>(null)
  // Read through a ref so onGridReady keeps one identity and still selects the rows ticked now.
  const tickedRef = useRef(ticked)
  tickedRef.current = ticked
  const onGridReady = useCallback<NonNullable<NexusGridProps<PickLine>['onGridReady']>>((e) => {
    apiRef.current = e.api
    e.api.forEachNode((node) => { if (node.data && tickedRef.current.has(node.data.key)) node.setSelected(true) })
  }, [])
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
    <GridCard footer={<div className={s.pileFoot}>{pileTickWords(ticked.size, lines.length)}{apart ? ` · ${apart}` : ''}</div>}>
      <NexusGrid<PickLine>
        domLayout="autoHeight"
        rows="two-line"
        rowData={lines}
        getRowId={ROW_ID}
        columnDefs={PILE_COLUMNS}
        defaultColDef={PICK_DEFAULT_COLDEF}
        rowSelection={SELECTION}
        suppressCellFocus={false}
        onGridReady={onGridReady}
        onSelectionChanged={onSelectionChanged}
        onRowClicked={onRowClicked}
      />
    </GridCard>
  )
}

/** Per order: one shipment, its lines (photo, SKU, title · variant, bin, ×qty) and Remove from batch. */
function OrderCard({ order, held, link, remove }: { order: BatchShipment; held: boolean; link: string | null; remove: { held: string | undefined; run: () => void } | null }) {
  const status = shipmentStatusWords(order.status)
  return (
    <Card
      header={(
        <span className={s.cardHead}>
          {link ? <Link href={link} className="nds-cell-title-link" title="Open the order">{order.orderRef}</Link> : <span className="nds-cell-strong">{order.orderRef}</span>}
          <span className={s.muted}>{orderCardWords(order)}</span>
          {held && <span className={s.holdNote}>{sentence(holdNote(order))} Mark picked skips it until the hold is released.</span>}
        </span>
      )}
      headerAction={(
        <span className={s.cardActions}>
          <OrderTags channel={order.orderChannel ?? ''} market={order.marketplace ?? null} fulfilment={order.fulfilment ?? null} prime={!!order.isPrime} business={!!order.isBusinessOrder} hideChannel>
            {!isPickable(order) && <Tag tone={status.tone}>{status.label}</Tag>}
            {held && <Tag tone="warning">On hold</Tag>}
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
                <SmallPhotoCell image={it.thumbnailUrl} sku={it.sku} words={words} />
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
