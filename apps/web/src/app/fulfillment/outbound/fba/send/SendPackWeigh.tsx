'use client'

/**
 * Outbound › FBA send window — step 3 "Pack & weigh" (FBA v3 FW-30, boards F52FbaSendPackWeigh 1440 + F52 phone 390): the
 * packing station in the window's Now, for a draft whose boxes are packed first and for a plan at BOXES whose real boxes are
 * not all with Amazon yet.
 *
 *   packing   the box card (Box 9 of 15 · SKU · case of 6 │ scan field │ n of m scanned │ weight │ L × W × H │ 3 photos)
 *             beside the strip (8 of 15 boxes packed · 135 of 217 units scanned), the differences from the plan and the
 *             box list. A phone shows the card and a short Boxes card (one box at a time, at a bench).
 *   review    every box closed: Boxes packed · Units · Weighed total · Photos · Must fix, and the rows (Box · Real · What
 *             happens · State: Accept, or who accepted it; Send waits for each); footer Reopen a box · "216 units · 15 boxes · 180.1 kg" · Send the boxes to Amazon.
 *
 * The server is FB-15's packing station (apps/api routes/fba-packing.routes.ts). Reads: GET …/boxes (again every 20 s).
 * Writes, each keyed through sendCommand: POST …/boxes (open a box), PATCH …/boxes/:boxId (a scan, size + typed weight +
 * close, reopen, take over), POST …/boxes/:boxId/accept (one difference), POST …/proof (a box photo, FB-14), POST …/packing/send (setPackingInformation — Amazon writes
 * off answer HELD: nothing sent). A lost answer says "Outcome unknown"; a refusal shows the server's sentence. Nothing
 * here moves stock or writes an FBA quantity.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Camera, Check, ChevronRight, ImageIcon, Info, Package, Pencil, RotateCcw, ScanLine, Send, Undo2, UserRound } from 'lucide-react'

import { Banner, Field, Listbox, MetricStrip, Modal, ProgressBar, type Metric } from '@/design-system/components'
import { PhotoCapture } from '@/design-system/components/PhotoCapture'
import { CountMeter } from '@/design-system/charts/count-meter'
import { ScanInput } from '@/design-system/floor'
import { DataGrid, type Column } from '@/design-system/grid/datagrid'
import { Button, Input, Tag } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import { commandConflictMessage, commandKeyFor, sendCommand } from '@/lib/command-key'

import { NOTICES, writeOutcome } from '../fbaShipments'
import { STATE_COPY } from './sendFrameModel'
import { SendRows } from './SendRows'
import {
  PACK_COPY, REWEIGH_STATUSES, allClosed, boxRows, boxTitle, boxesOf, closeCheck, closeForm, closeHeld, currentBox, differencesBanner, isConflict, isLocked,
  kgOfLimit, nextBoxNumber, packStrip, readPacking, reviewFooter, reviewMetrics, reviewRows, scanProgress, sendHeld, serverSentence, wrongScan,
  type BoxRow, type CloseCheck, type CloseForm, type PackedBox, type PackingDifference, type PackingView, type ReviewRow, type ScanProgress, type Tone,
} from './sendPackWeighModel'
import s from './sendPackWeigh.module.css'

interface StationNotice { tone: 'info' | 'success' | 'warning' | 'danger'; title: string; text: string; action?: 'reload' | 'takeOver' }

export interface PackStation {
  view: PackingView | null
  error: string | null
  reload: () => void
  busy: string | null
  /** Why the writes are held (no permission, or a write running); null = they may be pressed. */
  held: string | null
  notice: StationNotice | null
  dismissNotice: () => void
  wrong: { title: string; text: string; goTo: number | null } | null
  dismissWrong: () => void
  /** The cartons a draft worked out (Box 9 of 15 before Amazon names the plan's boxes). */
  expected: number
  box: PackedBox | null
  choose: (n: number | null) => void
  form: CloseForm
  setForm: (next: CloseForm) => void
  check: CloseCheck | null
  progress: ScanProgress | null
  lastScan: { at: number; code: string; fnsku: string | null } | null
  review: boolean
  open: (n?: number) => Promise<void>
  scan: (code: string) => Promise<void>
  close: () => Promise<void>
  reopen: (boxId: string) => Promise<boolean>
  takeOver: () => Promise<void>
  photo: (slot: string, file: File) => Promise<boolean>
  accept: (difference: PackingDifference) => Promise<void>
  send: (accept: string[]) => Promise<boolean>
  askSend: boolean
  setAskSend: (v: boolean) => void
  askReopen: boolean
  setAskReopen: (v: boolean) => void
}

const ZONE = 'Europe/Rome'
const clock = (at: number) => new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false, timeZone: ZONE }).format(at)

/**
 * The station of one plan. `enabled` false = nothing is read (not on Pack & weigh). `onSent` = a send answered (the plan
 * moved or is HELD): the window reads the plan again.
 */
export function usePackStation({ planId, enabled, expected = 0, heldReason, onSent }: {
  planId: string | null
  enabled: boolean
  expected?: number
  heldReason: string | null
  /** `sent` false = Amazon writes are off: nothing went. */
  onSent?: (sent: boolean, words: string) => void
}): PackStation {
  const [view, setView] = useState<PackingView | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [tick, setTick] = useState(0)
  const [busy, setBusy] = useState<string | null>(null)
  const [notice, setNotice] = useState<StationNotice | null>(null)
  const [wrong, setWrong] = useState<PackStation['wrong']>(null)
  const [chosen, setChosen] = useState<number | null>(null)
  const [lastScan, setLastScan] = useState<PackStation['lastScan']>(null)
  const [askSend, setAskSend] = useState(false)
  const [askReopen, setAskReopen] = useState(false)
  const reload = useCallback(() => setTick((t) => t + 1), [])
  const base = planId ? `${getBackendUrl()}/api/fba/inbound/plans/${encodeURIComponent(planId)}` : ''

  useEffect(() => { setView(null); setError(null); setNotice(null); setWrong(null); setChosen(null); setLastScan(null) }, [planId])

  useEffect(() => {
    if (!enabled || !planId) return
    const ac = new AbortController()
    fetch(`${getBackendUrl()}/api/fba/inbound/plans/${encodeURIComponent(planId)}/boxes`, { cache: 'no-store', signal: ac.signal })
      .then(async (res) => {
        const read = readPacking(res.status, await res.json().catch(() => null))
        if (read.ok) { setView(read.view); setError(null) } else setError(read.message)
      })
      .catch((e: unknown) => { if (!ac.signal.aborted) setError(e instanceof Error ? e.message : String(e)) })
    return () => ac.abort()
  }, [enabled, planId, tick])

  // "live": another packer's box shows within 20 s (a write reads at once).
  useEffect(() => {
    if (!enabled || !planId) return
    const t = setInterval(() => setTick((x) => x + 1), 20_000)
    return () => clearInterval(t)
  }, [enabled, planId])

  const box = currentBox(view, chosen)
  const boxKey = box?.id ?? ''
  const [form, setFormState] = useState<{ key: string; form: CloseForm }>({ key: '', form: { lengthCm: '', widthCm: '', heightCm: '', weightKg: '' } })
  // The fields start from the box (or its template) when another box comes up; typing is kept across scans.
  const shownForm = box && form.key !== boxKey ? closeForm(box) : form.form
  useEffect(() => { if (box && form.key !== boxKey) setFormState({ key: boxKey, form: closeForm(box) }) }, [box, boxKey, form.key])
  const setForm = useCallback((next: CloseForm) => setFormState({ key: boxKey, form: next }), [boxKey])

  const check = box ? closeCheck(box, shownForm, { close: true }) : null
  const progress = box ? scanProgress(box) : null
  const review = allClosed(view, expected)

  /** One keyed write: the answer body when it ran, else null (the notice says why). */
  const write = useCallback(async (what: string, slot: string, url: string, init: RequestInit): Promise<unknown | null> => {
    setBusy(what); setNotice(null); setWrong(null)
    const unknown = () => { const n = NOTICES.unknown(what); setNotice({ tone: 'warning', title: n.title, text: n.description, action: 'reload' }) }
    try {
      const { response, body, conflict } = await sendCommand(commandKeyFor(slot), url, init)
      const outcome = writeOutcome(response.status, body)
      if (outcome === 'ok') { reload(); return body ?? {} }
      if (outcome === 'unknown') { unknown(); return null }
      if (conflict) { setNotice({ tone: 'warning', title: `${what}: not done`, text: commandConflictMessage(conflict, what.toLowerCase()) }); return null }
      const wrongWords = wrongScan(body)
      if (wrongWords) { setWrong(wrongWords); return null }
      const sentence = serverSentence(body, response.status, `${what}: refused`)
      if (isLocked(body)) setNotice({ tone: 'warning', title: 'Someone else is packing this box', text: sentence, action: 'takeOver' })
      else if (isConflict(body)) setNotice({ tone: 'warning', title: STATE_COPY.conflictTitle, text: sentence, action: 'reload' })
      else setNotice({ tone: 'danger', title: `${what}: refused`, text: sentence })
      reload()
      return null
    } catch {
      unknown()
      return null
    } finally {
      setBusy(null)
    }
  }, [reload])

  const json = (method: string, body: unknown): RequestInit => ({ method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })

  const open = useCallback(async (n?: number) => {
    if (!planId || !view) return
    const number = n ?? nextBoxNumber(view, expected)
    const answer = await write(PACK_COPY.openBox(number), `fba-pack:${planId}:open:${number}`, `${base}/boxes`, json('POST', { boxNumber: number }))
    if (answer) setChosen(number)
  }, [planId, view, expected, write, base])

  const scan = useCallback(async (code: string) => {
    if (!planId || !box) return
    const answer = await write('Scan', `fba-pack:${planId}:scan:${box.id}`, `${base}/boxes/${encodeURIComponent(box.id)}`, json('PATCH', { version: box.version, scan: { code } }))
    if (answer && typeof answer === 'object') {
      const c = code.trim().toUpperCase()
      const item = ((answer as { contents?: PackedBox['contents'] }).contents ?? []).find((i) => [i.sku, i.msku, i.fnsku, i.productId].some((x) => (x ?? '').toUpperCase() === c))
      setLastScan({ at: Date.now(), code: item?.sku ?? code.trim(), fnsku: item?.fnsku ?? null })
    }
  }, [planId, box, write, base])

  const close = useCallback(async () => {
    if (!planId || !box || !check?.body) return
    const answer = await write(PACK_COPY.closeBox(box.boxNumber), `fba-pack:${planId}:close:${box.id}`, `${base}/boxes/${encodeURIComponent(box.id)}`, json('PATCH', check.body))
    if (answer) { setChosen(null); setLastScan(null) }
  }, [planId, box, check, write, base])

  const reopen = useCallback(async (boxId: string) => {
    const target = view?.boxes.find((b) => b.id === boxId)
    if (!planId || !target) return false
    const answer = await write(PACK_COPY.reopenOne(target.boxNumber), `fba-pack:${planId}:reopen:${boxId}`, `${base}/boxes/${encodeURIComponent(boxId)}`, json('PATCH', { version: target.version, reopen: true }))
    if (answer) setChosen(target.boxNumber)
    return !!answer
  }, [planId, view, write, base])

  const takeOver = useCallback(async () => {
    if (!planId || !box) return
    await write(PACK_COPY.takeOver, `fba-pack:${planId}:take:${box.id}`, `${base}/boxes/${encodeURIComponent(box.id)}`, json('PATCH', { version: box.version, takeOver: true }))
  }, [planId, box, write, base])

  const photo = useCallback(async (slot: string, file: File) => {
    if (!planId || !box) return false
    const fd = new FormData()
    // The fields go before the file part (the API reads them first).
    fd.append('kind', 'BOX_PHOTO')
    fd.append('boxRef', String(box.boxNumber))
    fd.append('note', slot)
    fd.append('file', file)
    return !!(await write(`Photo · ${slot}`, `fba-pack:${planId}:photo:${box.id}:${slot}`, `${getBackendUrl()}/api/fba/inbound/plans/${encodeURIComponent(planId)}/proof`, { method: 'POST', body: fd }))
  }, [planId, box, write])

  const accept = useCallback(async (d: PackingDifference) => {
    const target = view?.boxes.find((b) => b.id === d.boxId)
    if (!planId || !target) return
    await write(PACK_COPY.accept, `fba-pack:${planId}:accept:${d.boxId}:${d.kind}`, `${base}/boxes/${encodeURIComponent(d.boxId)}/accept`, json('POST', { version: target.version, kind: d.kind, words: d.words }))
  }, [planId, view, write, base])

  const send = useCallback(async (accept: string[]) => {
    if (!planId) return false
    const answer = await write(PACK_COPY.send, `fba-pack:${planId}:send`, `${getBackendUrl()}/api/fba/inbound/plans/${encodeURIComponent(planId)}/packing/send`, json('POST', { accept }))
    if (!answer || typeof answer !== 'object') return false
    const a = answer as { status?: string; words?: string }
    setNotice({ tone: a.status === 'SENT' ? 'success' : 'info', title: a.status === 'SENT' ? 'Amazon has the boxes' : 'Nothing was sent', text: a.words ?? '' })
    onSent?.(a.status === 'SENT', a.words ?? '')
    return true
  }, [planId, write, onSent])

  return {
    view, error, reload, busy, held: heldReason ?? (busy ? 'Working…' : null), notice, dismissNotice: () => setNotice(null), wrong,
    dismissWrong: () => setWrong(null), expected, box, choose: setChosen, form: shownForm, setForm, check, progress, lastScan, review,
    open, scan, close, reopen, takeOver, photo, accept, send, askSend, setAskSend, askReopen, setAskReopen,
  }
}

/* ── the window's footer (F52): the second choice left, the one primary right ─────────────────── */

export function packFooter(st: PackStation, touch: string): { left: ReactNode[]; right: ReactNode[] } {
  const left: ReactNode[] = []
  const right: ReactNode[] = []
  const view = st.view
  if (!view) return { left, right }
  if (st.review) {
    left.push(<Button key="reopen" className={touch} heldReason={st.held} onClick={() => st.setAskReopen(true)}><Undo2 size={14} aria-hidden /> {PACK_COPY.reopen}</Button>)
    left.push(<span key="words" className={s.note}>{reviewFooter(view)}</span>)
    right.push(
      <Button key="send" className={touch} variant="primary" heldReason={st.held ?? sendHeld(view)} onClick={() => st.setAskSend(true)}>
        <Send size={14} aria-hidden /> {PACK_COPY.send}
      </Button>,
    )
    return { left, right }
  }
  const box = st.box
  if (box && box.state === 'OPEN') {
    const p = st.progress
    if (p && p.short > 0 && box.units > 0) {
      left.push(<Button key="short" className={touch} heldReason={st.held ?? (st.check?.body ? st.check.limit : 'Type the size of the box first')} onClick={() => void st.close()}>{PACK_COPY.closeShort(p.done, p.short)}</Button>)
    }
    left.push(<span key="words" className={s.note}>{view.words}</span>)
    right.push(
      <Button key="close" className={touch} variant="primary" heldReason={st.held ?? closeHeld(box, st.check, p)} onClick={() => void st.close()}>
        <Check size={14} aria-hidden /> {PACK_COPY.closeBox(box.boxNumber)}
      </Button>,
    )
    return { left, right }
  }
  left.push(<span key="words" className={s.note}>{view.words}</span>)
  const n = nextBoxNumber(view, st.expected)
  right.push(
    <Button key="open" className={touch} variant="primary" heldReason={st.held} onClick={() => void st.open(n)}>
      <Package size={14} aria-hidden /> {PACK_COPY.openBox(n)}
    </Button>,
  )
  return { left, right }
}

/* ── the station ──────────────────────────────────────────────────────────────────────────────── */

const ACCENT: Record<Tone, string | undefined> = { neutral: undefined, info: undefined, success: 'var(--nds-success)', warning: 'var(--nds-warning)', danger: 'var(--nds-danger)' }

export function SendPackWeigh({ station: st, narrow, placed }: {
  station: PackStation
  narrow: boolean
  /** Amazon named the FCs already (no "FC set at Placement" tag). */
  placed: boolean
}) {
  const view = st.view
  if (!view) {
    return st.error
      ? <Banner tone="danger" title={PACK_COPY.readFailed} action={<Button size="sm" onClick={st.reload}><RotateCcw size={13} aria-hidden /> {PACK_COPY.tryAgain}</Button>}>{st.error}</Banner>
      : <p className={s.note} role="status">Reading the boxes…</p>
  }
  return (
    <div className={s.wrap}>
      {st.error && <Banner tone="warning" title={STATE_COPY.refreshTitle} action={<Button size="sm" onClick={st.reload}><RotateCcw size={13} aria-hidden /> {STATE_COPY.refreshAction}</Button>}>{st.error}</Banner>}
      {st.notice && (
        <Banner tone={st.notice.tone} title={st.notice.title} onDismiss={st.dismissNotice}
          action={st.notice.action === 'takeOver'
            ? <Button size="sm" heldReason={st.held} onClick={() => void st.takeOver()}><UserRound size={13} aria-hidden /> {PACK_COPY.takeOver}</Button>
            : st.notice.action === 'reload' ? <Button size="sm" onClick={st.reload}><RotateCcw size={13} aria-hidden /> {STATE_COPY.unknownAction}</Button> : undefined}>
          {st.notice.text}
        </Banner>
      )}
      {st.review ? <Review station={st} view={view} /> : <Packing station={st} view={view} narrow={narrow} placed={placed} />}
      {st.askSend && <SendAsk station={st} view={view} />}
      {st.askReopen && <ReopenAsk station={st} view={view} />}
    </div>
  )
}

/** "8 of 15 boxes packed", "5 of 6 scanned": the DS count meter (cells), its words beside it. */
function Count({ done, of, label, words }: { done: number; of: number; label: string; words: string }) {
  if (of <= 0) return <span>{words}</span>
  return <CountMeter label={label} value={done} max={Math.max(of, done)} size="sm" words={words} wordsText={words} />
}

function Packing({ station: st, view, narrow, placed }: { station: PackStation; view: PackingView; narrow: boolean; placed: boolean }) {
  const strip = packStrip(view, st.expected)
  const diff = differencesBanner(view)
  const [showDiff, setShowDiff] = useState(false)
  return (
    <div className={s.station}>
      <BoxCard station={st} view={view} placed={placed} />
      <div className={s.side}>
        {narrow ? (
          <section className={s.card} aria-label="Boxes">
            <div className={s.cardHead}>
              <h4 className={s.h4}>Boxes</h4>
              <span className={s.note}>{`${strip.packed} of ${strip.of} packed`}</span>
            </div>
            <Count done={strip.packed} of={strip.of} label="Boxes packed" words={`${strip.packed} of ${strip.of}`} />
            {view.differences[0] && <p className={s.warnLine}>{view.differences[0].words}</p>}
          </section>
        ) : (
          <>
            <div className={s.stripRow}>
              <Count done={strip.packed} of={strip.of} label="Boxes packed" words={strip.words} />
              <span className={s.note}>{strip.units}</span>
            </div>
            {diff && (
              <Banner tone="warning" title={diff.title}
                action={<Button size="sm" onClick={() => setShowDiff((v) => !v)}>{showDiff ? PACK_COPY.hideThem : PACK_COPY.showThem}</Button>}>
                {showDiff ? <ul className={s.list}>{view.differences.map((d) => <li key={`${d.boxNumber}${d.kind}`}>{d.words}</li>)}</ul> : diff.text}
              </Banner>
            )}
            <BoxList view={view} current={st.box?.boxNumber ?? null} expected={st.expected} />
          </>
        )}
      </div>
    </div>
  )
}

function BoxList({ view, current, expected }: { view: PackingView; current: number | null; expected: number }) {
  const rows = useMemo(() => boxRows(view, { current, expected }), [view, current, expected])
  const columns: Column<BoxRow>[] = [
    // F52 at 1440: the seven columns fit the right column (Σ 632 px); Contents is cut with its whole text as a tooltip.
    { key: 'n', label: PACK_COPY.boxColumns[0], width: 44, numeric: true, render: (r) => String(r.n) },
    { key: 'contents', label: PACK_COPY.boxColumns[1], width: 190, render: (r) => <span className={s.cut} title={r.contents}>{r.contents}</span> },
    { key: 'plan', label: PACK_COPY.boxColumns[2], width: 64, numeric: true, render: (r) => r.planKg },
    { key: 'weighed', label: PACK_COPY.boxColumns[3], width: 72, numeric: true, render: (r) => <strong>{r.weighed}</strong> },
    { key: 'size', label: PACK_COPY.boxColumns[4], width: 100, render: (r) => r.size },
    { key: 'photos', label: PACK_COPY.boxColumns[5], width: 58, numeric: true, render: (r) => r.photos },
    { key: 'state', label: PACK_COPY.boxColumns[6], width: 104, render: (r) => (r.state.tone === 'neutral' ? <span>{r.state.words}</span> : <Tag tone={r.state.tone}>{r.state.words}</Tag>) },
  ]
  return (
    <DataGrid ariaLabel="Boxes of this send" size="sm" headerMenus={false} columns={columns} rows={rows} rowKey={(r) => r.id}
      rowClassName={(r) => (r.current ? s.currentRow : undefined)} maxHeight={560} />
  )
}

function BoxCard({ station: st, view, placed }: { station: PackStation; view: PackingView; placed: boolean }) {
  const box = st.box
  const of = boxesOf(view, st.expected)
  const [typing, setTyping] = useState(false)
  const weightRef = useRef<HTMLInputElement | null>(null)
  const [shooting, setShooting] = useState<string | null>(null)
  const [taken, setTaken] = useState<{ boxId: string; slots: string[] }>({ boxId: '', slots: [] })
  useEffect(() => { setTyping(false); setShooting(null) }, [box?.id])

  if (st.wrong) {
    const w = st.wrong
    return (
      <section className={s.boxCard} aria-label={PACK_COPY.wrongTitle}>
        <h4 className={s.h4}>{PACK_COPY.wrongTitle}</h4>
        <Banner tone="danger" title={w.title}>{w.text}</Banner>
        <div className={s.pair}>
          <Button className={s.touch} onClick={st.dismissWrong}><Undo2 size={14} aria-hidden /> {PACK_COPY.undoScan}</Button>
          {w.goTo !== null && (
            <Button className={s.touch} heldReason={st.held} onClick={() => {
              const n = w.goTo!
              st.dismissWrong()
              if (view.boxes.some((b) => b.boxNumber === n)) st.choose(n)
              else void st.open(n)
            }}>{PACK_COPY.goTo(w.goTo)}</Button>
          )}
        </div>
      </section>
    )
  }

  if (!box) {
    const n = nextBoxNumber(view, st.expected)
    return (
      <section className={s.boxCard} aria-label="The box being packed">
        <p className={s.note}>{PACK_COPY.noBox}</p>
        <Button className={s.touch} variant="primary" heldReason={st.held} onClick={() => void st.open(n)}><Package size={14} aria-hidden /> {PACK_COPY.openBox(n)}</Button>
      </section>
    )
  }

  const p = st.progress!
  const isOpen = box.state === 'OPEN'
  const f = st.form
  const err = st.check?.errors ?? {}
  const kg = st.check?.kg ?? box.weightKg
  const bar = kgOfLimit(kg)
  const set = (key: keyof CloseForm) => (e: { currentTarget: { value: string } }) => st.setForm({ ...f, [key]: e.currentTarget.value })
  const slots = taken.boxId === box.id ? taken.slots : []
  const photoHeld = st.held ?? (isOpen ? null : `Box ${box.boxNumber} is closed: reopen it to add a photo`)
  const title = boxTitle(box, of)

  return (
    <section className={s.boxCard} aria-label={title}>
      <div className={s.cardHead}>
        <h4 className={s.h4}>{title}</h4>
        {!placed && <Tag tone="neutral">{PACK_COPY.fcLater}</Tag>}
      </div>
      {isOpen ? (
        <ScanInput label={PACK_COPY.scan} hideLabel placeholder={PACK_COPY.scan} keepFocus={false} disabled={!!st.held}
          scannedLabel={(code) => `Scanned ${code}`} onScan={(code) => void st.scan(code)} />
      ) : (
        <div className={s.line}>
          <Tag tone={box.state === 'CHANGED' ? 'warning' : 'success'}>{box.stateWords}</Tag>
          <Button size="sm" heldReason={st.held} onClick={() => void st.reopen(box.id)}><Undo2 size={13} aria-hidden /> {PACK_COPY.reopenOne(box.boxNumber)}</Button>
        </div>
      )}
      <Count done={p.done} of={p.of ?? p.done} label="Units scanned" words={p.words} />
      {st.lastScan && (
        <p className={s.note}><ScanLine size={12} aria-hidden /> {`Last scan ${clock(st.lastScan.at)} · ${st.lastScan.code}${st.lastScan.fnsku ? ` · FNSKU ${st.lastScan.fnsku}` : ''}`}</p>
      )}
      <hr className={s.rule} />
      <div className={s.weighRow}>
        <div className={s.stack}>
          <span className={s.note} title={PACK_COPY.scaleHeld}>{PACK_COPY.scale}</span>
          <span className={s.big}>{kg !== null ? `${kg.toLocaleString('en-GB', { maximumFractionDigits: 2 })} kg` : '— kg'}</span>
        </div>
        <Button variant="quiet" heldReason={isOpen ? null : `Box ${box.boxNumber} is closed`}
          onClick={() => { setTyping(true); requestAnimationFrame(() => weightRef.current?.focus()) }}>
          <Pencil size={13} aria-hidden /> {PACK_COPY.typeWeight}
        </Button>
      </div>
      <ProgressBar ariaLabel={`Weight: ${bar.words}`} value={bar.percent} />
      <span className={s.note}>{bar.words}{st.check?.heavy ? ' · Heavy (over 15 kg): a Heavy label goes on top and sides' : ''}</span>
      {(typing || box.weightKg !== null) && isOpen && (
        <Field label={PACK_COPY.weight} error={err.weightKg} hint={PACK_COPY.scaleHeld}>
          <Input ref={weightRef} inputMode="decimal" value={f.weightKg} onChange={set('weightKg')} suffix="kg" />
        </Field>
      )}
      {isOpen ? (
        <>
          <span className={s.note}>{PACK_COPY.size}</span>
          <div className={s.sizes}>
            <Field label="L cm" error={err.lengthCm}><Input inputMode="decimal" value={f.lengthCm} onChange={set('lengthCm')} /></Field>
            <Field label="W cm" error={err.widthCm}><Input inputMode="decimal" value={f.widthCm} onChange={set('widthCm')} /></Field>
            <Field label="H cm" error={err.heightCm}><Input inputMode="decimal" value={f.heightCm} onChange={set('heightCm')} /></Field>
          </div>
        </>
      ) : (
        <span className={s.note}>{`Size ${[box.lengthCm, box.widthCm, box.heightCm].map((v) => (v === null ? '—' : v)).join(' × ')} cm`}</span>
      )}
      {st.check?.limit && <Banner tone="danger">{st.check.limit}</Banner>}
      <span className={s.note}>{`${PACK_COPY.photos}${box.photos ? ` · ${box.photos} kept` : ''}`}</span>
      <div className={s.photos}>
        {PACK_COPY.photoSlots.map((slot, i) => (
          <Button key={slot} className={s.photo} heldReason={photoHeld} aria-label={`Photo · ${slot}`}
            onClick={() => setShooting(slot)}>
            <span className={s.photoInner}>
              {slots.includes(slot) ? <Check size={16} aria-hidden /> : i === 0 ? <ImageIcon size={16} aria-hidden /> : <Camera size={16} aria-hidden />}
              <span>{slot}</span>
            </span>
          </Button>
        ))}
      </div>
      {shooting && (
        // The camera (or a file); the photo is kept as the box's proof (FB-14 BOX_PHOTO, boxRef = the box number).
        <Modal open size="md" title={`Photo · ${shooting} · box ${box.boxNumber}`} onClose={() => setShooting(null)}>
          {st.notice && <Banner tone={st.notice.tone} title={st.notice.title}>{st.notice.text}</Banner>}
          <PhotoCapture label={`Photo · ${shooting}`} markup={false} autoStart heldReason={photoHeld} onCancel={() => setShooting(null)}
            onCapture={async (shot) => {
              const slot = shooting
              const ok = await st.photo(slot, new File([shot.photo], `box-${box.boxNumber}-${slot.toLowerCase().replace(/\s+/g, '-')}.jpg`, { type: shot.photo.type || 'image/jpeg' }))
              if (ok) { setTaken((t) => ({ boxId: box.id, slots: [...(t.boxId === box.id ? t.slots : []), slot] })); setShooting(null) }
            }} />
        </Modal>
      )}
    </section>
  )
}

function Review({ station: st, view }: { station: PackStation; view: PackingView }) {
  const metrics: Metric[] = reviewMetrics(view, st.expected).map((m) => ({ label: m.label, value: m.value, hint: m.hint || undefined, accent: ACCENT[m.tone] }))
  const rows = reviewRows(view)
  const columns: Column<ReviewRow>[] = [
    { key: 'box', label: PACK_COPY.reviewColumns[0], width: 90, render: (r) => <strong>{r.box}</strong> },
    { key: 'real', label: PACK_COPY.reviewColumns[1], width: 300, render: (r) => r.real },
    { key: 'what', label: PACK_COPY.reviewColumns[2], width: 360, render: (r) => r.what },
    {
      key: 'state', label: PACK_COPY.reviewColumns[3], width: 210,
      render: (r) => (
        <span className={s.line}>
          <Tag tone={r.state.tone}>{r.state.words}</Tag>
          {r.who && <span className={s.note}>{r.who}</span>}
          {r.accept && <Button size="sm" heldReason={st.held} aria-label={PACK_COPY.acceptOne(r.accept.boxNumber)} onClick={() => void st.accept(r.accept!)}><Check size={13} aria-hidden /> {PACK_COPY.accept}</Button>}
        </span>
      ),
    },
  ]
  return (
    <div className={s.wrap}>
      <MetricStrip metrics={metrics} size="sm" />
      {rows.length > 0
        ? <SendRows label="Differences from the plan" columns={columns} rows={rows} footer={['state']} emptyState={null} />
        : <p className={s.note}>Every box is as the plan has it.</p>}
      <p className={s.note}><Info size={13} aria-hidden /> {PACK_COPY.sendNote} {view.contentWords}.</p>
    </div>
  )
}

function SendAsk({ station: st, view }: { station: PackStation; view: PackingView }) {
  const held = st.busy ? 'Working…' : null
  return (
    <Modal open size="md" title={PACK_COPY.sendAskTitle} subtitle={reviewFooter(view)} closeHeld={held}
      onClose={() => { if (!st.busy) st.setAskSend(false) }}
      footer={(
        <>
          <Button className={s.touch} data-autofocus heldReason={held} onClick={() => st.setAskSend(false)}>Cancel</Button>
          <Button className={s.touch} variant="primary" heldReason={held ?? st.held}
            onClick={() => void st.send(view.exceptions.map((e) => e.code)).then((ok) => { if (ok) st.setAskSend(false) })}>
            <Send size={14} aria-hidden /> {PACK_COPY.send}
          </Button>
        </>
      )}>
      {st.notice && st.notice.tone !== 'success' && <Banner tone={st.notice.tone} title={st.notice.title}>{st.notice.text}</Banner>}
      {view.exceptions.length > 0 && (
        <>
          <p className={s.note}>{PACK_COPY.sendAccept}</p>
          <ul className="nds-grid-confirm-list">{view.exceptions.map((e) => <li key={e.code}>{e.words}</li>)}</ul>
        </>
      )}
      {REWEIGH_STATUSES.includes(view.planStatus) && view.canSend && <Banner tone="warning">{view.words}.</Banner>}
      {!view.writesOn && <Banner tone="info">Amazon writes are off on this server: nothing is sent, and the boxes wait here.</Banner>}
      <div className="nds-grid-confirm-aside">{PACK_COPY.sendNote} {view.contentWords}.</div>
    </Modal>
  )
}

function ReopenAsk({ station: st, view }: { station: PackStation; view: PackingView }) {
  const closed = view.boxes.filter((b) => b.packedAt)
  const [pick, setPick] = useState<string>(closed[0]?.id ?? '')
  const held = st.busy ? 'Working…' : null
  return (
    <Modal open size="sm" title={PACK_COPY.reopen} subtitle="It goes back to packing; Send waits until it is closed again." closeHeld={held}
      onClose={() => { if (!st.busy) st.setAskReopen(false) }}
      footer={(
        <>
          <Button className={s.touch} data-autofocus heldReason={held} onClick={() => st.setAskReopen(false)}>Cancel</Button>
          <Button className={s.touch} variant="primary" heldReason={held ?? st.held ?? (pick ? null : 'Pick a box')}
            onClick={() => void st.reopen(pick).then((ok) => { if (ok) st.setAskReopen(false) })}>
            <ChevronRight size={14} aria-hidden /> {PACK_COPY.reopen}
          </Button>
        </>
      )}>
      <Field label="Box">
        <Listbox options={closed.map((b) => ({ value: b.id, label: `Box ${b.boxNumber} · ${b.contents.map((c) => `${c.sku} × ${c.units}`).join(' + ') || 'empty'}` }))}
          value={pick} onChange={setPick} ariaLabel="Box to reopen" />
      </Field>
    </Modal>
  )
}
