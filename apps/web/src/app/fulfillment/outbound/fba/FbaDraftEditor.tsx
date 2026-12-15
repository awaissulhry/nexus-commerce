'use client'

/**
 * A DRAFT in the FBA shipments plan window (board O25, the SKUs tab; Owner 2026-10-08): the Matrix dialog's form
 * (`FbaSendForm`) on the draft's own SKUs, From, To, day and box, with the live free numbers at From. It saves as the
 * person types (PATCH, 600 ms after the last change; a small "Saved"), "Add SKUs" takes any product (a parent adds its
 * variations) and a SKU can be removed.
 *
 * The window's footer places "Delete draft" and "Send to Amazon · 120 units" and asks once before each (`send` / `remove`
 * here run the request). "Send to Amazon" is today's Create plan on the draft: the server checks it with the same shared
 * rules, holds the units at From and starts Amazon's steps (with the writes switch off the plan waits as Held).
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Plus } from 'lucide-react'

import { FBA_SEND_COPY, type FbaPlanView, type FbaSendDraft, type FbaSendProblem, type FbaSendSku, type FbaSendSummary } from '@nexus/shared/fba-send'

import { Banner, EmptyState, ResourcePickerDialog } from '@/design-system/components'
import type { MediaChoice } from '@/design-system/lib/media-choice'
import { Button, Skeleton } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import { commandConflictMessage, commandKeyFor, sendCommand, type CommandResponse } from '@/lib/command-key'

import { FbaSendForm } from '@/app/products/[id]/edit/_studio/matrix/fba/FbaSendForm'
import {
  draftSendRequest, draftUpdateRequest, errorSentence, fetchSendDraft, patchDraft, problemsOf, sendPrimaryOf, startForm, startLines, summarize,
  type SendForm,
} from '@/app/products/[id]/edit/_studio/matrix/fba/sendToFba'
import { NEW_DRAFT, NOTICES, addedSkus, productChoices, productSearchUrl, writeOutcome, type Notice } from './fbaShipments'
import type { SendQuantitiesParts } from './send/SendQuantities'

const PICK_NOUN = { one: 'SKU', other: 'SKUs' }
import styles from './fbaShipments.module.css'

const SAVE_DELAY_MS = 600

export interface FbaDraftEditorOptions {
  /** The draft shown, or null (nothing to render). */
  plan: FbaPlanView | null
  /** "Send to Amazon" answered: the panel reads the plan again (it is QUEUED now). */
  onSent: (planId: string) => void
  /** The draft is gone (deleted here). */
  onDeleted: () => void
  /** The draft changed (saved, a SKU added or removed): the list reads again. */
  onSaved: () => void
  /** Send to Amazon got no clear answer (it may have run): the host reads the plan again. Optional. */
  onUnknown?: (notice: Notice) => void
}

export interface FbaDraftEditorParts {
  /** The form (the SKUs tab); null without a draft. */
  body: ReactNode
  /** "Send to Amazon · N units" and why it is held (null = it may be pressed). */
  send: { label: string; held: string | null; units: number; skus: number; from: string | null; market: string | null
    /** The draft's facts are read (or the read failed): `held` is the real reason, not "Reading…". */
    settled: boolean }
  /** Runs the send (after the window asked); false = it did not go (the body shows why). */
  sendNow: () => Promise<boolean>
  /** Runs the delete (after the window asked); the error sentence, or null when it is gone. */
  deleteNow: () => Promise<Notice | null>
  /** Sending or deleting: the window holds its buttons. */
  busy: string | null
  /** "Saving…" / "Saved" / "". */
  saveWord: string
  /** The shared `sendSummary` of what is typed now (units, boxes, weight, the box plan); null while reading. */
  summary: FbaSendSummary | null
  /** FW-28 (F50): the draft's form for the Quantities step in Now; null until the draft is read. Edits save as above. */
  quantities: SendQuantitiesParts | null
}

type Save = { state: 'idle' | 'saving' | 'saved' } | { state: 'error'; message: string; code: string | null }

export function useFbaDraftEditor({ plan, onSent, onDeleted, onSaved, onUnknown }: FbaDraftEditorOptions): FbaDraftEditorParts {
  const planId = plan?.id ?? null

  const [draft, setDraft] = useState<FbaSendDraft | null>(null)
  const [form, setForm] = useState<SendForm | null>(null)
  const [reading, setReading] = useState(false)
  const [readError, setReadError] = useState<string | null>(null)
  const [save, setSave] = useState<Save>({ state: 'idle' })
  const [sending, setSending] = useState(false)
  const [failure, setFailure] = useState<{ tone: 'danger' | 'warning'; title: string; message: string; problems: FbaSendProblem[] } | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [picking, setPicking] = useState(false)
  const [pickQuery, setPickQuery] = useState('')
  const [pickChoices, setPickChoices] = useState<MediaChoice[]>([])
  const [pickLoading, setPickLoading] = useState(false)
  const [pickError, setPickError] = useState<string | null>(null)
  /** "Add SKUs" found nothing to add (a parent whose variations have no free units at From). */
  const [addNote, setAddNote] = useState<string | null>(null)

  /* ── reading the draft (on opening, after From / To, after SKUs were added or removed) ─────────── */

  const seq = useRef(0)
  const read = useCallback(async (keepTyped: boolean) => {
    if (!planId) return
    const mine = ++seq.current
    setReading(true); setReadError(null)
    try {
      const next = await fetchSendDraft({ productIds: [], planId })
      if (mine !== seq.current) return
      setDraft(next)
      setForm((f) => (f && keepTyped ? { ...f, lines: startLines(next, f.lines) } : { ...startForm(next), lines: startLines(next) }))
    } catch (e) {
      if (mine !== seq.current) return
      setReadError(e instanceof Error ? e.message : String(e))
    } finally {
      if (mine === seq.current) setReading(false)
    }
  }, [planId])

  useEffect(() => {
    setDraft(null); setForm(null); setSave({ state: 'idle' }); setFailure(null)
    if (planId) void read(false)
  }, [planId, read])

  /* ── saving as the person types ─────────────────────────────────────────────────────────────── */

  const pending = useRef<SendForm | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const draftRef = useRef(draft)
  draftRef.current = draft

  const flush = useCallback(async (): Promise<boolean> => {
    if (timer.current) { clearTimeout(timer.current); timer.current = null }
    const f = pending.current
    const d = draftRef.current
    if (!f || !d || !planId) return true
    pending.current = null
    setSave({ state: 'saving' })
    try {
      const outcome = await patchDraft(planId, draftUpdateRequest(d, f))
      if (!outcome.ok) { setSave({ state: 'error', message: outcome.message, code: outcome.code }); return false }
      setSave({ state: 'saved' })
      onSaved()
      return true
    } catch (e) {
      setSave({ state: 'error', message: e instanceof Error ? e.message : String(e), code: null })
      return false
    }
  }, [planId, onSaved])

  const schedule = useCallback((next: SendForm) => {
    pending.current = next
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => { void flush() }, SAVE_DELAY_MS)
  }, [flush])
  // Leaving the draft (another row, the panel closed): what was typed is saved first.
  useEffect(() => () => { if (pending.current) void flush() }, [planId]) // eslint-disable-line react-hooks/exhaustive-deps

  const onForm = useCallback((change: (f: SendForm) => SendForm) => {
    setFailure(null)
    setForm((f) => {
      if (!f) return f
      const next = change(f)
      schedule(next)
      return next
    })
  }, [schedule])

  /** From or To changed: saved at once (another draft may already hold that pair: 409), then read again. */
  const move = useCallback(async (change: { from?: string; market?: string }) => {
    if (!planId) return
    await flush()
    setSave({ state: 'saving' })
    const outcome = await patchDraft(planId, change)
    if (!outcome.ok) { setSave({ state: 'error', message: outcome.message, code: outcome.code }); return }
    setSave({ state: 'saved' })
    onSaved()
    await read(true)
  }, [planId, flush, read, onSaved])

  /** The lines now, with a change to the SKUs, saved at once, then read again (the new SKUs' free numbers). */
  const saveLines = useCallback(async (lines: SendForm['lines'], skus: readonly FbaSendSku[]) => {
    if (!planId || !draft || !form) return
    if (timer.current) { clearTimeout(timer.current); timer.current = null }
    pending.current = null
    const nextDraft: FbaSendDraft = { ...draft, skus: [...skus] }
    const nextForm: SendForm = { ...form, lines }
    setDraft(nextDraft); setForm(nextForm)
    setSave({ state: 'saving' })
    const outcome = await patchDraft(planId, draftUpdateRequest(nextDraft, nextForm))
    if (!outcome.ok) { setSave({ state: 'error', message: outcome.message, code: outcome.code }); return }
    setSave({ state: 'saved' })
    onSaved()
    await read(true)
  }, [planId, draft, form, read, onSaved])

  const remove = useCallback((sku: FbaSendSku) => {
    if (!draft || !form) return
    const lines = { ...form.lines }
    delete lines[sku.productId]
    void saveLines(lines, draft.skus.filter((s) => s.productId !== sku.productId))
  }, [draft, form, saveLines])

  /* ── "Add SKUs" ──────────────────────────────────────────────────────────────────────────────── */

  useEffect(() => {
    if (!picking) return
    const q = pickQuery.trim()
    if (q.length < 2) { setPickChoices([]); setPickLoading(false); return }
    const ctrl = new AbortController()
    setPickLoading(true); setPickError(null)
    const t = setTimeout(() => {
      fetch(`${getBackendUrl()}${productSearchUrl(q)}`, { signal: ctrl.signal })
        .then(async (res) => {
          const body = await res.json().catch(() => null)
          if (!res.ok) throw new Error(`The search did not answer (HTTP ${res.status})`)
          setPickChoices(productChoices(body))
        })
        .catch((e: unknown) => { if (!ctrl.signal.aborted) setPickError(e instanceof Error ? e.message : String(e)) })
        .finally(() => { if (!ctrl.signal.aborted) setPickLoading(false) })
    }, 250)
    return () => { ctrl.abort(); clearTimeout(t) }
  }, [picking, pickQuery])

  const addSkus = useCallback(async (picked: string[]) => {
    setPicking(false)
    setAddNote(null)
    if (!draft || !form || !draft.from) return
    const have = new Set(draft.skus.map((s) => s.productId))
    const wanted = picked.filter((id) => !have.has(id))
    if (wanted.length === 0) return
    try {
      // The server expands a parent into its variations and reads their free numbers at the draft's From.
      const facts = await fetchSendDraft({ productIds: wanted, from: draft.from.code, market: draft.market })
      // A SKU picked by itself is added as it is; a parent adds only its variations with free units at From (the
      // others cannot be sent, and 40 empty rows hide the ones that can).
      const added = addedSkus(facts.skus, wanted, have)
      if (added.length === 0) { setAddNote(NEW_DRAFT.none(draft.from.code)); return }
      const lines = { ...form.lines }
      for (const s of added) lines[s.productId] = { productId: s.productId, cases: [], looseUnits: 0 }
      await saveLines(lines, [...draft.skus, ...added])
    } catch (e) {
      setSave({ state: 'error', message: e instanceof Error ? e.message : String(e), code: null })
    }
  }, [draft, form, saveLines])

  /* ── Send to Amazon, Delete draft ───────────────────────────────────────────────────────────── */

  const summary = useMemo(() => (draft && form ? summarize(draft, form) : null), [draft, form])
  const primary = summary
    ? sendPrimaryOf(summary, sending ? 'sending' : reading ? 'reading' : save.state === 'saving' ? 'saving' : null)
    : { label: FBA_SEND_COPY.sendToAmazon(0), held: readError ?? 'Reading the warehouse…' }

  const sendNow = useCallback(async (): Promise<boolean> => {
    if (!planId || !draft || !form || primary.held !== null) return false
    setSending(true); setFailure(null)
    const unknown = () => {
      const n = NOTICES.unknown('Send to Amazon')
      setFailure({ tone: 'warning', title: n.title, message: n.description, problems: [] })
      onUnknown?.(n)
    }
    try {
      if (!(await flush())) return false
      // One key per draft: walking to another plan never reuses this one's pending key.
      const slot = commandKeyFor(`fba-send:${planId}`)
      let answer: CommandResponse<Record<string, unknown>>
      try {
        answer = await sendCommand<Record<string, unknown>>(slot, `${getBackendUrl()}/api/fba/inbound/plans/${encodeURIComponent(planId)}/send`, {
          method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(draftSendRequest(draft, form)),
        })
      } catch { unknown(); return false }
      const { response, body, conflict } = answer
      const outcome = writeOutcome(response.status, body)
      if (outcome === 'unknown') { unknown(); return false }
      if (outcome === 'refused') {
        setFailure({
          tone: 'danger', title: 'The plan was not sent',
          message: conflict ? commandConflictMessage(conflict, 'send request') : errorSentence(body, response.status, 'The plan was not sent'),
          problems: problemsOf(body),
        })
        return false
      }
      onSent(body && typeof body.planId === 'string' ? body.planId : planId)
      return true
    } finally {
      setSending(false)
    }
  }, [planId, draft, form, primary.held, flush, onSent, onUnknown])

  /** DELETE the draft: null when it is gone; else what to say (refused, or the outcome unknown). */
  const deleteNow = useCallback(async (): Promise<Notice | null> => {
    if (!planId) return null
    if (timer.current) { clearTimeout(timer.current); timer.current = null }
    pending.current = null
    setDeleting(true)
    try {
      let res: Response
      try { res = await fetch(`${getBackendUrl()}/api/fba/inbound/plans/${encodeURIComponent(planId)}`, { method: 'DELETE' }) } catch { return NOTICES.unknown('Delete draft') }
      const body = await res.json().catch(() => null)
      const outcome = writeOutcome(res.status, body)
      if (outcome === 'unknown') return NOTICES.unknown('Delete draft')
      if (outcome === 'refused') return { tone: 'danger', title: 'The draft was not deleted', description: errorSentence(body, res.status, 'The draft was not deleted') }
      onDeleted()
      return null
    } finally {
      setDeleting(false)
    }
  }, [planId, onDeleted])

  /* ── the parts ───────────────────────────────────────────────────────────────────────────────── */

  const busyWord = sending ? 'Sending…' : deleting ? 'Deleting…' : null
  const saveWord = save.state === 'saving' ? 'Saving…' : save.state === 'saved' ? 'Saved' : ''
  const send = {
    label: primary.label, held: primary.held, units: summary?.units ?? 0, skus: summary?.skus ?? 0,
    from: draft?.from?.code ?? null, market: draft?.market ?? null,
    settled: (!!summary && !reading) || !!readError,
  }
  const busy = sending || deleting
  const quantities: SendQuantitiesParts | null = plan && draft && form ? { draft, form, summary, reading, disabled: busy, onForm } : null
  if (!plan) return { body: null, send, sendNow, deleteNow, busy: busyWord, saveWord, summary, quantities }

  const body = !draft || !form ? (
    readError
      ? <Banner tone="danger" title="The draft could not be read" action={<Button size="sm" onClick={() => void read(false)}>{FBA_SEND_COPY.tryAgain}</Button>}>{readError}</Banner>
      : (
        <div className={styles.loading} role="status" aria-label="Reading the draft">
          <Skeleton height={28} /><Skeleton height={14} /><Skeleton height={14} width="90%" />
        </div>
      )
  ) : (
    <div className={styles.draft}>
      {addNote && <Banner tone="info" onDismiss={() => setAddNote(null)}>{addNote}</Banner>}
      {save.state === 'error' && (
        <Banner tone="danger" title={save.code === 'DRAFT_EXISTS' ? 'Another draft has this From and To' : 'The draft was not saved'}>{save.message}</Banner>
      )}
      {failure && (
        <Banner tone={failure.tone} title={failure.title}>
          {failure.problems.length ? [failure.message, ...failure.problems.map((x) => x.message)].join(' · ') : failure.message}
        </Banner>
      )}
      <FbaSendForm
        draft={draft} form={form} summary={summary} disabled={busy} reading={reading} maxHeight={420}
        onFrom={(code) => { void move({ from: code }) }}
        onMarket={(market) => { void move({ market }) }}
        onForm={onForm}
        onRemove={remove}
        tableActions={(
          <div className={styles.tableActions}>
            <Button size="sm" heldReason={busy ? 'Working…' : null} onClick={() => { setPickQuery(''); setPickChoices([]); setPicking(true) }}>
              <Plus size={14} aria-hidden="true" /> {FBA_SEND_COPY.addSkus}
            </Button>
          </div>
        )}
        emptyState={<EmptyState title="No SKU in this draft" description={`${FBA_SEND_COPY.addSkus} adds any product; Send to FBA… in a Matrix does too.`} />}
      />
      <ResourcePickerDialog
        open={picking} title={NEW_DRAFT.add(0)} noun={PICK_NOUN} choices={pickChoices} initialSelected={[]}
        search="remote" query={pickQuery} onQueryChange={setPickQuery} searchPlaceholder={NEW_DRAFT.search}
        loading={pickLoading} error={pickError}
        onDone={(values) => { void addSkus(values) }} onCancel={() => setPicking(false)}
      />
    </div>
  )

  return { body, send, sendNow, deleteNow, busy: busyWord, saveWord, summary, quantities }
}
