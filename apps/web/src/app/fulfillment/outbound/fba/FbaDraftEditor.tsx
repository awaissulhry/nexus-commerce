'use client'

/**
 * A DRAFT in the send window (easy send; Owner 2026-10-08): the draft's own SKUs, From, To, day and box as ONE list
 * (`SendQuantities`), with the live free numbers at From. It saves as the person types (PATCH, 600 ms after the last
 * change; a small "Saved"), "Add SKUs" takes any product (a parent adds its variations; each comes in with its need) and
 * a SKU can be removed.
 *
 * The window's footer places "Delete draft" (it asks once) and "Get Amazon's price" (`sendNow`: one press, no pop-up; the
 * footer says before it what it does). The server checks the draft with the same shared rules, holds the units at From
 * and starts Amazon's steps (with the writes switch off the send waits as Held).
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'

import { type FbaPlanView, type FbaSendDraft, type FbaSendProblem, type FbaSendSku, type FbaSendSummary } from '@nexus/shared/fba-send'

import { Banner, ResourcePickerDialog } from '@/design-system/components'
import type { MediaChoice } from '@/design-system/lib/media-choice'
import { Button, Skeleton } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import { commandConflictMessage, commandKeyFor, sendCommand, type CommandResponse } from '@/lib/command-key'

import {
  draftSendRequest, draftUpdateRequest, errorSentence, fetchSendDraft, patchDraft, problemsOf, startForm, startLines, summarize,
  type SendForm,
} from '@/app/products/[id]/edit/_studio/matrix/fba/sendToFba'
import { ADD_SKUS, NOTICES, addedSkus, productChoices, productSearchUrl, writeOutcome, type Notice } from './fbaShipments'
import { takeNeedNote, type NeedNote } from './send/fromNeed'
import { SendQuantities } from './send/SendQuantities'
import { PRICE_COPY } from './send/sendFrameModel'
import { needLine } from './send/sendQuantitiesModel'
import { WEIGHT_COPY, askListingFor, carryFacts, keepTyped, keptTyped, saveWeights, saveWords, shownFacts, takeFacts, weightFields, weightHeld, withFacts, type TypedFacts } from './send/unitWeightModel'
import { useNeedFacts } from './send/useNeedFacts'

const PICK_NOUN = { one: 'SKU', other: 'SKUs' }
import styles from './fbaShipments.module.css'

const SAVE_DELAY_MS = 600

export interface FbaDraftEditorOptions {
  /** The draft shown, or null (nothing to render). */
  plan: FbaPlanView | null
  now: number
  /** "Get Amazon's price" answered: the window reads the plan again (it is QUEUED now). */
  onSent: (planId: string) => void
  /** The draft is gone (deleted here). */
  onDeleted: () => void
  /** The draft changed (saved, a SKU added or removed): the list reads again. */
  onSaved: () => void
  /** "Get Amazon's price" got no clear answer (it may have run): the host reads the plan again. Optional. */
  onUnknown?: (notice: Notice) => void
}

export interface FbaDraftEditorParts {
  /** The one list; null without a draft. */
  body: ReactNode
  /** Why "Get Amazon's price" is held (null = it may be pressed), what it would hold and which unit weights it saves. */
  send: { held: string | null; units: number; from: string | null; saves: string | null }
  /** The press; false = it did not go (the body shows why). */
  sendNow: () => Promise<boolean>
  /** Runs the delete (after the window asked); the error sentence, or null when it is gone. */
  deleteNow: () => Promise<Notice | null>
  /** Sending or deleting: the window holds its buttons. */
  busy: string | null
  /** "Saving…" / "Saved" / "". */
  saveWord: string
  /** The shared `sendSummary` of what is typed now (units, boxes, weight, the box plan); null while reading. */
  summary: FbaSendSummary | null
}

type Save = { state: 'idle' | 'saving' | 'saved' } | { state: 'error'; message: string; code: string | null }

export function useFbaDraftEditor({ plan, now, onSent, onDeleted, onSaved, onUnknown }: FbaDraftEditorOptions): FbaDraftEditorParts {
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
  /** What the "Send 36 units" press could not do as its button said (other units, SKUs left out). */
  const [needNote, setNeedNote] = useState<{ planId: string; note: NeedNote } | null>(null)
  /** The unit weights typed here (nothing is saved before the press), one field for all or one a SKU. */
  const [typed, setTyped] = useState<TypedFacts>({})
  const [split, setSplit] = useState(false)
  const [asking, setAsking] = useState(false)

  /* ── reading the draft (on opening, after From / To, after SKUs were added or removed) ─────────── */

  const seq = useRef(0)
  const read = useCallback(async (keep: boolean) => {
    if (!planId) return
    const mine = ++seq.current
    setReading(true); setReadError(null)
    try {
      const next = await fetchSendDraft({ productIds: [], planId })
      if (mine !== seq.current) return
      setDraft((was) => (was && keep ? carryFacts(next, was) : next))
      setForm((f) => (f && keep ? { ...f, lines: startLines(next, f.lines) } : { ...startForm(next), lines: startLines(next) }))
    } catch (e) {
      if (mine !== seq.current) return
      setReadError(e instanceof Error ? e.message : String(e))
    } finally {
      if (mine === seq.current) setReading(false)
    }
  }, [planId])

  useEffect(() => {
    setDraft(null); setForm(null); setSave({ state: 'idle' }); setFailure(null)
    setTyped(planId ? keptTyped(planId) : {}); setSplit(false); setAsking(false)
    if (planId) void read(false)
    const note = planId ? takeNeedNote(planId) : null
    setNeedNote((was) => (note && planId ? { planId, note } : was?.planId === planId ? was : null))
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

  const need = useNeedFacts(plan, draft?.from?.code ?? null, draft?.market ?? null)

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
      if (added.length === 0) { setAddNote(ADD_SKUS.none(draft.from.code)); return }
      const lines = { ...form.lines }
      // Each comes in with what Amazon needs of it (its need not read yet = 0, and "Use" once it is).
      for (const s of added) lines[s.productId] = needLine(s, need.facts?.rows.get(s.productId) ?? null, need.facts?.settings ?? null, 0)
      await saveLines(lines, [...draft.skus, ...added])
    } catch (e) {
      setSave({ state: 'error', message: e instanceof Error ? e.message : String(e), code: null })
    }
  }, [draft, form, need.facts, saveLines])

  /* ── a missing unit weight: asked once, here ──────────────────────────────────────────────────── */

  const blocked = draft?.unitFactsBlocked ?? null
  const fields = useMemo(() => (draft && form ? weightFields(draft, form.lines, split) : []), [draft, form, split])
  const values = useMemo(() => (blocked ? new Map() as ReturnType<typeof shownFacts> : shownFacts(fields, typed)), [blocked, fields, typed])
  /** The draft with the weights on screen: the boxes are counted with them. */
  const weighed = useMemo(() => (draft ? withFacts(draft, values) : null), [draft, values])

  // Only for a weight still missing, once a SKU: the Amazon listing answers in up to 8 s, and the window does not wait.
  const asked = useRef<{ planId: string | null; ids: Set<string> }>({ planId: null, ids: new Set() })
  const listingKey = draft && form ? askListingFor(draft, form.lines).join(',') : ''
  useEffect(() => {
    if (asked.current.planId !== planId) asked.current = { planId, ids: new Set() }
    const ids = listingKey.split(',').filter((id) => id && !asked.current.ids.has(id))
    if (!planId || ids.length === 0) return
    for (const id of ids) asked.current.ids.add(id)
    const mine = asked.current
    setAsking(true)
    fetchSendDraft({ productIds: [], planId, readListing: true })
      .then((next) => { if (mine === asked.current) setDraft((d) => (d ? takeFacts(d, next) : d)) })
      .catch(() => {}) // no suggestion: the weight is typed
      .finally(() => { if (mine === asked.current) setAsking(false) })
  }, [planId, listingKey])

  /* ── Get Amazon's price, Delete draft ───────────────────────────────────────────────────────────── */

  const summary = useMemo(() => (weighed && form ? summarize(weighed, form) : null), [weighed, form])
  const held = !summary ? readError ?? 'Reading the warehouse…'
    : sending ? PRICE_COPY.asking : reading ? 'Reading the warehouse…' : save.state === 'saving' ? 'Saving the draft…'
      : weightHeld(summary, fields, typed, blocked, asking)

  const sendNow = useCallback(async (): Promise<boolean> => {
    if (!planId || !draft || !form || held !== null) return false
    setSending(true); setFailure(null)
    const unknown = () => {
      const n = NOTICES.unknown(PRICE_COPY.button)
      setFailure({ tone: 'warning', title: n.title, message: n.description, problems: [] })
      onUnknown?.(n)
    }
    try {
      if (!(await flush())) return false
      if (values.size > 0) {
        const refused = await saveWeights(values, getBackendUrl())
        if (refused) { setFailure({ tone: 'danger', title: WEIGHT_COPY.notSaved, message: refused, problems: [] }); return false }
        // They are the products' own now: the fields go, also when Amazon is not asked after all.
        setDraft((d) => (d ? withFacts(d, values) : d))
        setTyped({}); keepTyped(planId, {})
      }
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
          tone: 'danger', title: 'Amazon was not asked. Nothing is held.',
          message: conflict ? commandConflictMessage(conflict, 'send request') : errorSentence(body, response.status, 'Amazon was not asked'),
          problems: problemsOf(body),
        })
        return false
      }
      onSent(body && typeof body.planId === 'string' ? body.planId : planId)
      return true
    } finally {
      setSending(false)
    }
  }, [planId, draft, form, held, values, flush, onSent, onUnknown])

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
  const send = { held, units: summary?.units ?? 0, from: draft?.from?.code ?? null, saves: blocked ? null : saveWords(fields, typed) }
  const busy = sending || deleting
  if (!plan) return { body: null, send, sendNow, deleteNow, busy: busyWord, saveWord, summary }

  const body = !draft || !form ? (
    readError
      ? <Banner tone="danger" title="The draft could not be read" action={<Button size="sm" onClick={() => void read(false)}>Try again</Button>}>{readError}</Banner>
      : (
        <div className={styles.loading} role="status" aria-label="Reading the draft">
          <Skeleton height={28} /><Skeleton height={14} /><Skeleton height={14} width="90%" />
        </div>
      )
  ) : (
    <div className={styles.draft}>
      {needNote && needNote.planId === planId && (
        <Banner tone="info" title={needNote.note.title} onDismiss={() => setNeedNote(null)}>
          {needNote.note.lines.map((words) => <div key={words}>{words}</div>)}
        </Banner>
      )}
      {addNote && <Banner tone="info" onDismiss={() => setAddNote(null)}>{addNote}</Banner>}
      {save.state === 'error' && (
        <Banner tone="danger" title={save.code === 'DRAFT_EXISTS' ? 'Another draft has this From and To' : 'The draft was not saved'}>{save.message}</Banner>
      )}
      {failure && (
        <Banner tone={failure.tone} title={failure.title}>
          {failure.problems.length ? [failure.message, ...failure.problems.map((x) => x.message)].join(' · ') : failure.message}
        </Banner>
      )}
      <SendQuantities
        plan={plan} now={now}
        parts={{
          draft, form, summary, reading, disabled: busy, onForm, need,
          weights: {
            fields, typed, blocked, asking,
            onTyped: (next) => { setFailure(null); setTyped(next); if (planId) keepTyped(planId, next) },
            onSplit: () => setSplit(true),
          },
          onFrom: (code) => { void move({ from: code }) },
          onMarket: (market) => { void move({ market }) },
          onAdd: () => { setPickQuery(''); setPickChoices([]); setPicking(true) },
          onRemove: remove,
        }}
      />
      <ResourcePickerDialog
        open={picking} title={ADD_SKUS.title} noun={PICK_NOUN} choices={pickChoices} initialSelected={[]}
        search="remote" query={pickQuery} onQueryChange={setPickQuery} searchPlaceholder={ADD_SKUS.search}
        loading={pickLoading} error={pickError}
        onDone={(values) => { void addSkus(values) }} onCancel={() => setPicking(false)}
      />
    </div>
  )

  return { body, send, sendNow, deleteNow, busy: busyWord, saveWord, summary }
}
