'use client'

/**
 * Outbound › Shipments — the Exceptions and Trash steps (plan U6 PR 3; boards O20Exceptions, O21Trash, O22Conflicts).
 * The screen owns the list, the ticks and the "not settled" marks; this hook owns the steps and their modals. Void label
 * and Mark shipped are the Label printed steps (usePrintedSteps), reused by the screen.
 *
 *   Retry tracking   row (problem button or ⋯) and ticked: at once, as the board (no confirm); one KEYED call
 *                    (retryUploads) for the failed uploads only; it only queues, the paced job sends
 *   Release          ⋯, a parcel on hold only: bulk-release with its id
 *   Contact customer…   the order page's draft modal (R8): Cancel · Save draft, keyed; the saved notice shows here
 *   Track            the carrier's tracking page in a new tab (opened inside the press)
 *   Restore          row and ticked: at once (board); a 409 SHIPMENT_SECOND_ROOT in the O22 words
 *   Delete           ticked: "Delete n shipments permanently?" with typed DELETE; a 409 SHIPMENT_LABELLED in the O22 words
 *
 * A row whose step runs is held ("Working…"); one whose answer did not say waits for the next read. One step at a time
 * on the page, shared with the label buy and the Label printed steps.
 */
import { useCallback, useRef, useState, type MutableRefObject } from 'react'
import { emitInvalidation } from '@/lib/sync/invalidation-channel'
import { CountConfirm } from '../../_ui/CountConfirm'
import { ContactBuyerModal } from '../../../../orders/_window/detail/ContactBuyerModal'
import { contactHint, DELETE_WORDS, EXC_WORDS, canRelease, canRetry, contactDraft, contactOrderOf, releaseAnswer, retryAnswer, trackWords, trashAnswer, type RetryOutcome } from './exceptionsModel'
import type { StepBanner } from './printedModel'
import { deleteShipments, releaseShipments, restoreShipments, retryUploads } from './shipmentsApi'
import { lineWords, type ShipRow } from './shipmentsModel'

type Banner = StepBanner & { orderId?: string | null }

export interface ExcTrashStepsInput {
  blockedRef: MutableRefObject<Readonly<Record<string, string>>>
  /** The page-wide held reason (no permission): every write is held with it. */
  held: string | null
  running: MutableRefObject<boolean>
  setRunningNow: (on: boolean) => void
  markWaiting: (ids: ReadonlyArray<{ id: string; reason: string }>) => void
  setNotice: (b: StepBanner | null) => void
  setConflict: (b: Banner | null) => void
  clearTicks: () => void
  load: () => Promise<void> | void
}

const UNSURE_WAIT = 'Not sure it went through: it waits for the next read'

export function useExcTrashSteps(input: ExcTrashStepsInput) {
  const { blockedRef, running, setRunningNow, markWaiting, setNotice, setConflict, clearTicks, load } = input
  const [working, setWorking] = useState<ReadonlySet<string>>(new Set())
  const toggle = (ids: readonly string[], on: boolean) => setWorking((w) => {
    const next = new Set(w)
    for (const id of ids) { if (on) next.add(id); else next.delete(id) }
    return next
  })
  const heldRef = useRef(input.held)
  heldRef.current = input.held
  const free = (row: ShipRow) => !heldRef.current && !blockedRef.current[row.id] && !running.current

  /** One write over `rows`, under the page's lock: the answer's banner, the wait marks, a fresh read. */
  const run = useCallback(async (rows: readonly ShipRow[], send: (list: readonly ShipRow[]) => Promise<RetryOutcome>, opts: { unsure: string; event: 'shipment.updated' | 'shipment.deleted'; clear?: boolean }) => {
    const list = rows.filter(free)
    if (list.length === 0) {
      if (rows.length) setNotice({ tone: 'warning', title: 'Nothing was sent', desc: 'Those shipments are held right now. Reload to see them as they are.' })
      return
    }
    running.current = true
    setRunningNow(true)
    const ids = list.map((r) => r.id)
    toggle(ids, true)
    setNotice(null)
    setConflict(null)
    let a: RetryOutcome | null = null
    try {
      a = await send(list)
    } finally {
      if (!a || a.kind === 'unsure') markWaiting(ids.map((id) => ({ id, reason: opts.unsure })))
      toggle(ids, false)
      running.current = false
      setRunningNow(false)
    }
    if (a.kind === 'done') { setNotice(a.banner); emitInvalidation({ type: opts.event, meta: { count: ids.length } }) }
    else setConflict({ ...a.banner, orderId: (a.kind === 'refused' && a.orderId) || list[0]?.orderId })
    if (opts.clear) clearTicks()
    void load()
  }, [clearTicks, load])

  // ── Retry tracking: the failed uploads of the rows given, one keyed call ──
  const retry = useCallback((rows: readonly ShipRow[], fromTicks = false) => {
    const list = rows.filter(canRetry)
    if (list.length === 0) return
    void run(list, async (sent) => retryAnswer(sent, await retryUploads(sent.map((r) => r.trackingUpload!.id))), { unsure: EXC_WORDS.retryUnsure, event: 'shipment.updated', clear: fromTicks })
  }, [run])

  // ── Release (a parcel on hold) ──
  const release = useCallback((row: ShipRow) => {
    if (!canRelease(row)) return
    void run([row], async () => { const r = await releaseShipments([row.id]); return releaseAnswer(row, r.status, r.body) }, { unsure: EXC_WORDS.releaseUnsure, event: 'shipment.updated' })
  }, [run])

  // ── Restore (row or ticked) ──
  const restore = useCallback((rows: readonly ShipRow[], fromTicks = false) => {
    void run(rows, async (sent) => { const r = await restoreShipments(sent.map((x) => x.id)); return trashAnswer('restore', sent, r.status, r.body) }, { unsure: UNSURE_WAIT, event: 'shipment.updated', clear: fromTicks })
  }, [run])

  // ── Delete permanently (ticked, typed DELETE) ──
  const [deleteAsk, setDeleteAsk] = useState<ShipRow[] | null>(null)
  const confirmDelete = useCallback(async () => {
    const rows = deleteAsk
    if (!rows) return
    await run(rows, async (sent) => { const r = await deleteShipments(sent.map((x) => x.id)); return trashAnswer('delete', sent, r.status, r.body) }, { unsure: UNSURE_WAIT, event: 'shipment.deleted', clear: true })
    setDeleteAsk(null)
  }, [deleteAsk, run])

  // ── Track: the tab opens inside the press, so the browser lets it through ──
  const track = useCallback((row: ShipRow) => {
    if (!row.trackingUrl) return
    // Not window.open(url, '_blank', 'noopener'): that always answers null, so a blocked tab could not be told apart.
    const w = window.open('', '_blank')
    if (w) { w.opener = null; w.location.href = row.trackingUrl }
    setNotice(trackWords(row, !!w))
  }, [setNotice])

  // ── Contact buyer (R8: the order page's draft modal; it saves a draft, nothing is sent) ──
  const [contactRow, setContactRow] = useState<ShipRow | null>(null)
  const contactOrder = contactRow ? contactOrderOf(contactRow) : null

  const deleting = !!deleteAsk && deleteAsk.some((r) => working.has(r.id))
  const modals = (
    <>
      <CountConfirm
        open={!!deleteAsk}
        verb="Delete"
        count={deleteAsk?.length ?? 0}
        noun="shipment"
        typed="DELETE"
        title={deleteAsk ? DELETE_WORDS.title(deleteAsk.length) : undefined}
        confirmLabel={DELETE_WORDS.confirm}
        subtitle={DELETE_WORDS.subtitle}
        lines={(deleteAsk ?? []).map((r) => `${r.order?.channelOrderId ?? 'No order'} · ${lineWords(r)}`)}
        busy={deleting}
        busyWords="Deleting…"
        onCancel={() => { if (!deleting) setDeleteAsk(null) }}
        onConfirm={() => void confirmDelete()}
      />
      {contactRow && contactOrder && (
        <ContactBuyerModal order={contactOrder} draft={contactDraft(contactRow)} hint={contactHint(contactOrder)} onClose={() => setContactRow(null)} onSaved={(flash) => { setContactRow(null); setNotice(flash) }} />
      )}
    </>
  )

  return {
    working,
    retry,
    release,
    restore,
    track,
    askDelete: (rows: ShipRow[]) => setDeleteAsk(rows),
    contact: (row: ShipRow) => setContactRow(row),
    modals,
  }
}
