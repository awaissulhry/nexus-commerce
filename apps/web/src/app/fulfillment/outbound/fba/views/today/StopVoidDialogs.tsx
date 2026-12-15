'use client'

/**
 * FBA v3 FW-20b — the dialogs of board F37 (FbaVoidAndStop) and the "Book" of F30 / F44: each money step asks ONCE in a
 * DS Modal naming the €; the void shows a DS Countdown to Amazon's `voidableUntil`. Words and routes: `stopVoidModel.ts`.
 *
 *   useStopAndVoid   the header's Emergency stop (anyone with the FBA role; "." opens it), Start again (the Owner:
 *                    POST …/automation/start) and Void now (Today's stop banner and booked rows): one keyed POST each
 *   BookDialog       a card's BOOK fix: GET …/plans/:id/book names the €, the caller decides with `expectCents`
 *
 * No control here changes an Amazon FBA quantity.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { CircleStop, RotateCcw } from 'lucide-react'

import { Countdown, KeyValue, Modal } from '@/design-system/components'
import { Button, Checkbox, Skeleton } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import { commandKeyFor, sendCommand } from '@/lib/command-key'

import {
  MONEY_NOTE, START_SLOT, STOP_SLOT, bookDialog, bookHeld, parseBookPick, parseBooking, parseStop,
  stopDialog, stopOutcome, voidDialog, voidHeld, voidOutcome, voidSlot,
  type BookContext, type BookPickRead, type StopRead, type VoidTarget,
} from './stopVoidModel'

/**
 * FB-17 routes (`apps/api/src/routes/fba-automation.routes.ts`, "Manage FBA inbound"), sent from here only:
 *   GET/POST automation/stop (anyone with the FBA role; keyed) · POST automation/start (the Owner; keyed)
 *   GET/POST plans/:id/book ({ expectCents }; another € → 409) · GET/POST plans/:id/void (409 VOID_WINDOW_CLOSED)
 */
export const STOP_ROUTE = '/api/fba/inbound/automation/stop'
export const START_ROUTE = '/api/fba/inbound/automation/start'
export const planBookRoute = (planId: string) => `/api/fba/inbound/plans/${encodeURIComponent(planId)}/book`
export const planVoidRoute = (planId: string) => `/api/fba/inbound/plans/${encodeURIComponent(planId)}/void`
import s from './today.module.css'

type Notice = { tone: 'success' | 'info' | 'warning' | 'danger'; title: string; description?: string } | null

async function getJson(url: string): Promise<{ status: number; body: unknown }> {
  try {
    const res = await fetch(`${getBackendUrl()}${url}`, { cache: 'no-store' })
    return { status: res.status, body: await res.json().catch(() => null) }
  } catch {
    return { status: 0, body: null }
  }
}
const errorWords = (status: number, body: unknown) => (body && typeof body === 'object' && typeof (body as { error?: unknown }).error === 'string'
  ? (body as { error: string }).error : status === 0 ? 'The server did not answer.' : `The server answered ${status}.`)

export interface StopAndVoidOptions {
  /** Why this person may change nothing (no "Manage FBA inbound"), else null. */
  heldReason: string | null
  timeZone: string
  /** After a stop, a start or a void: re-read the header and Today. */
  onChanged: () => void
  onNotice: (n: Notice) => void
}

export interface StopAndVoid {
  openStop: () => void
  /** The Owner's Start again (POST …/automation/start). */
  startAgain: () => void
  startBusy: boolean
  openVoid: (target: VoidTarget) => void
  dialogs: ReactNode
}

export function useStopAndVoid({ heldReason, timeZone, onChanged, onNotice }: StopAndVoidOptions): StopAndVoid {
  // ── the emergency stop ──
  const [stopOpen, setStopOpen] = useState(false)
  const [stopRead, setStopRead] = useState<StopRead | null>(null)
  const [stopReadError, setStopReadError] = useState<string | null>(null)
  const [voidOpen, setVoidOpen] = useState(false)
  const [busy, setBusy] = useState<'stop' | 'start' | 'void' | null>(null)
  const openStop = useCallback(() => {
    setStopOpen(true); setVoidOpen(false); setStopRead(null); setStopReadError(null)
    void getJson(STOP_ROUTE).then(({ status, body }) => {
      const read = status >= 200 && status < 300 ? parseStop(body) : null
      setStopRead(read)
      setStopReadError(read ? null : `Could not read the open bookings: ${errorWords(status, body)} You can still stop.`)
    })
  }, [])
  const stop = useCallback(async () => {
    setBusy('stop')
    try {
      const { response, body, conflict } = await sendCommand(commandKeyFor(STOP_SLOT), `${getBackendUrl()}${STOP_ROUTE}`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ voidOpen: voidOpen && (stopRead?.openBookings.length ?? 0) > 0 }),
      })
      const out = conflict ? stopOutcome(null, null, false) : stopOutcome(response.status, body, false)
      onNotice(out.kind === 'ok' ? { tone: 'warning', title: 'FBA automation stopped', description: out.words }
        : { tone: out.kind === 'unknown' ? 'warning' : 'danger', title: out.kind === 'unknown' ? 'Not sure the automation stopped' : 'The automation was not stopped', description: out.words })
    } catch {
      onNotice({ tone: 'warning', title: 'Not sure the automation stopped', description: stopOutcome(null, null, false).words })
    } finally {
      setBusy(null); setStopOpen(false); onChanged()
    }
  }, [voidOpen, stopRead, onNotice, onChanged])

  const startAgain = useCallback(async () => {
    setBusy('start')
    try {
      const { response, body, conflict } = await sendCommand(commandKeyFor(START_SLOT), `${getBackendUrl()}${START_ROUTE}`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}',
      })
      const out = conflict ? stopOutcome(null, null, true) : stopOutcome(response.status, body, true)
      onNotice(out.kind === 'ok' ? { tone: 'success', title: 'FBA automation started again', description: out.words }
        : { tone: out.kind === 'unknown' ? 'warning' : 'danger', title: out.kind === 'unknown' ? 'Not sure it started again' : 'The automation did not start again', description: out.words })
    } catch {
      onNotice({ tone: 'warning', title: 'Not sure it started again', description: stopOutcome(null, null, true).words })
    } finally {
      setBusy(null); onChanged()
    }
  }, [onNotice, onChanged])

  // ── Void now ──
  const [target, setTarget] = useState<VoidTarget | null>(null)
  const [voidError, setVoidError] = useState<string | null>(null)
  const readSeq = useRef(0)
  const openVoid = useCallback((t: VoidTarget) => {
    setTarget(t); setVoidError(null)
    const mine = ++readSeq.current
    // The booking as it is now (its €, carrier and Amazon's deadline); the row's copy shows while it is read.
    void getJson(planVoidRoute(t.planId)).then(({ status, body }) => {
      if (mine !== readSeq.current) return
      const read = status >= 200 && status < 300 ? parseBooking(body) : null
      if (read) setTarget(read)
      else setVoidError(`Could not read the booking again: ${errorWords(status, body)}`)
    })
  }, [])
  const closeVoid = useCallback(() => { readSeq.current += 1; setTarget(null) }, [])
  const doVoid = useCallback(async (t: VoidTarget) => {
    setBusy('void'); setVoidError(null)
    try {
      const { response, body, conflict } = await sendCommand(commandKeyFor(voidSlot(t.planId)), `${getBackendUrl()}${planVoidRoute(t.planId)}`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}',
      })
      const out = conflict ? voidOutcome(null, null) : voidOutcome(response.status, body)
      if (out.kind === 'ok') { onNotice({ tone: 'success', title: 'Void asked', description: out.words }); closeVoid() }
      else setVoidError(out.words)
    } catch {
      setVoidError(voidOutcome(null, null).words)
    } finally {
      setBusy(null); onChanged()
    }
  }, [onNotice, onChanged, closeVoid])

  // "." opens the stop (F37: "Emergency stop (header button, or "." then Enter)"), never while typing or in a dialog.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== '.' || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return
      const el = e.target instanceof HTMLElement ? e.target : null
      if (el && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName))) return
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return
      e.preventDefault(); openStop()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [openStop])

  const now = Date.now()
  const sd = stopDialog(stopRead, now, timeZone)
  const vd = target ? voidDialog(target, now, timeZone) : null
  const vHeld = target ? voidHeld(target, now, heldReason) : null
  const dialogs = (
    <>
      <Modal
        open={stopOpen}
        onClose={() => setStopOpen(false)}
        size="md"
        sheet
        title={sd.title}
        subtitle={sd.lead}
        footer={(
          <>
            <Button onClick={() => setStopOpen(false)}>Cancel</Button>
            <Button variant="danger" heldReason={heldReason ?? (busy === 'stop' ? 'Stopping…' : null)} onClick={() => void stop()}>
              <CircleStop size={13} aria-hidden /> {sd.yes}
            </Button>
          </>
        )}
      >
        <div className={s.dialog}>
          <KeyValue columns={2} labelCase="sentence" items={[
            { label: 'Stops at once', value: <ul className={s.list}>{sd.stops.map((w) => <li key={w}>{w}</li>)}</ul> },
            { label: 'Keeps going', value: <ul className={s.list}>{sd.keeps.map((w) => <li key={w}>{w}</li>)}</ul> },
          ]} />
          {!stopRead && !stopReadError && <Skeleton height={20} />}
          {stopReadError && <p className={s.muted}>{stopReadError}</p>}
          {sd.voidOpen && <Checkbox tone="danger" checked={voidOpen} onChange={(e) => setVoidOpen(e.currentTarget.checked)} label={sd.voidOpen} />}
          <p className={s.muted}>{sd.who}</p>
        </div>
      </Modal>

      <Modal
        open={!!target}
        onClose={closeVoid}
        size="sm"
        sheet
        title={vd?.title ?? ''}
        subtitle={vd?.lead}
        footer={vd && target && (
          <>
            <Button onClick={closeVoid}>{vd.keep}</Button>
            <Button variant="danger" heldReason={vHeld ?? (busy === 'void' ? 'Voiding…' : null)} onClick={() => void doVoid(target)}>
              <RotateCcw size={13} aria-hidden /> {vd.yes}
            </Button>
          </>
        )}
      >
        {vd && target && (
          <div className={s.dialog}>
            <KeyValue labelCase="sentence" items={[
              { label: 'Booking', value: vd.booking },
              {
                label: 'Void free until',
                value: target.voidableUntil
                  ? <span className={target.urgent ? s.danger : undefined}><Countdown to={target.voidableUntil} label={(left) => `${left} left`} doneLabel="ended: the booking is final" /></span>
                  : 'Amazon named no deadline',
              },
            ]} />
            <p className={s.text}>{vd.refund}</p>
            <p className={s.muted}>{vd.back}</p>
            <p className={s.muted}>{vd.auto}</p>
            {voidError && <p className={s.error} role="alert">{voidError}</p>}
            <p className={s.muted}>{MONEY_NOTE}</p>
          </div>
        )}
      </Modal>
    </>
  )
  return { openStop, startAgain: () => void startAgain(), startBusy: busy === 'start', openVoid, dialogs }
}

/* ── Book (a card's BOOK fix) ───────────────────────────────────────────────────────────────────── */

export function BookDialog({ planId, fixWords, timeZone, heldReason, busy, error, context, onClose, onBook }: {
  /** The plan to book; null = closed. */
  planId: string | null
  /** F44: the send's route, the € a send and the month so far, when the caller knows them. */
  context?: BookContext
  fixWords: string
  timeZone: string
  heldReason: string | null
  busy: boolean
  error: string | null
  onClose: () => void
  /** Decide with the € the dialog named. */
  onBook: (expectCents: number) => void
}) {
  const [pick, setPick] = useState<BookPickRead | null>(null)
  const [readError, setReadError] = useState<string | null>(null)
  useEffect(() => {
    setPick(null); setReadError(null)
    if (!planId) return
    let live = true
    void getJson(planBookRoute(planId)).then(({ status, body }) => {
      if (!live) return
      const read = status >= 200 && status < 300 ? parseBookPick(body) : null
      setPick(read)
      if (!read) setReadError(`Could not read Amazon's pick: ${errorWords(status, body)} Nothing was booked.`)
    })
    return () => { live = false }
  }, [planId])
  const now = Date.now()
  const d = pick ? bookDialog(pick, now, timeZone, context) : null
  const held = heldReason ?? (readError ? 'The € could not be read' : bookHeld(pick)) ?? (busy ? 'Booking…' : null)
  return (
    <Modal
      open={!!planId}
      onClose={onClose}
      size="sm"
      sheet
      title={d?.title ?? fixWords}
      subtitle={d?.lead}
      footer={(
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" heldReason={held} onClick={() => { if (pick?.estimateCents != null) onBook(pick.estimateCents) }}>{d?.yes ?? 'Book'}</Button>
        </>
      )}
    >
      <div className={s.dialog}>
        {!pick && !readError && <Skeleton height={40} />}
        {readError && <p className={s.error} role="alert">{readError}</p>}
        {d && pick && (
          <>
            <KeyValue labelCase="sentence" items={[
              ...(d.send ? [{ label: 'Send', value: d.send }] : []),
              ...(d.cost ? [{ label: 'Cost', value: d.cost }] : []),
              ...(d.monthAfter ? [{ label: 'Month after', value: d.monthAfter }] : []),
              { label: 'Amazon\'s pick', value: d.pick },
              {
                label: 'Void free until',
                value: pick.voidableUntil ? <><Countdown to={pick.voidableUntil} label={(left) => `${left} left`} doneLabel="ended" /> · {d.void}</> : d.void,
              },
            ]} />
            {d.fee && <p className={s.text}>{d.fee}</p>}
            {d.auto && <p className={s.muted}>{d.auto}</p>}
          </>
        )}
        {error && <p className={s.error} role="alert">{error}</p>}
        <p className={s.muted}>{MONEY_NOTE}</p>
      </div>
    </Modal>
  )
}
