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
import { Button, Skeleton } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import { commandConflictMessage, commandKeyFor, sendCommand, type CommandResponse } from '@/lib/command-key'

import {
  draftSendRequest, draftUpdateRequest, errorSentence, fetchSendDraft, patchDraft, problemsOf, startForm, startLines, summarize,
  type SendForm,
} from '@/app/products/[id]/edit/_studio/matrix/fba/sendToFba'
import { ADD_SKUS, NOTICES, addedSkus, writeOutcome, type Notice } from './fbaShipments'
import { draftSaver, type DraftSaver, type SaveState } from './send/draftSaver'
import { takeNeedNote, type NeedNote } from './send/fromNeed'
import { SendQuantities } from './send/SendQuantities'
import { PRICE_COPY } from './send/sendFrameModel'
import { needLine } from './send/sendQuantitiesModel'
import { WEIGHT_COPY, askListingFor, carryFacts, keepTyped, keptTyped, saveWeights, saveWords, shownFacts, takeFacts, weightFields, weightHeld, withFacts, type TypedFacts } from './send/unitWeightModel'
import { useNeedFacts } from './send/useNeedFacts'
import { useSkuSearch } from './send/useSkuSearch'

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
  /** The person left the draft and its last change could not be saved: the page says it (the window is gone). */
  onLost: (notice: Notice) => void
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

export function useFbaDraftEditor({ plan, now, onSent, onDeleted, onSaved, onUnknown, onLost }: FbaDraftEditorOptions): FbaDraftEditorParts {
  const planId = plan?.id ?? null

  const [draft, setDraft] = useState<FbaSendDraft | null>(null)
  const [form, setForm] = useState<SendForm | null>(null)
  const [reading, setReading] = useState(false)
  const [readError, setReadError] = useState<string | null>(null)
  const [save, setSave] = useState<SaveState>({ state: 'idle' })
  const [sending, setSending] = useState(false)
  const [failure, setFailure] = useState<{ tone: 'danger' | 'warning'; title: string; message: string; problems: FbaSendProblem[] } | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [picking, setPicking] = useState(false)
  const search = useSkuSearch(picking)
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

  /* ── saving as the person types (send/draftSaver.ts: what is not saved is never forgotten) ────── */

  const planRef = useRef(planId)
  planRef.current = planId
  const told = useRef({ onSaved, onLost })
  told.current = { onSaved, onLost }
  const saver = useRef<DraftSaver | null>(null)
  saver.current ??= draftSaver({
    delayMs: SAVE_DELAY_MS,
    write: async (id, change) => {
      const outcome = await patchDraft(id, change)
      return outcome.ok ? { ok: true } : { ok: false, message: outcome.message, code: outcome.code }
    },
    tell: (id, state) => {
      if (state.state === 'saved') told.current.onSaved()
      if (planRef.current === id) setSave(state)
      else if (state.state === 'error') told.current.onLost(NOTICES.draftNotSaved())
    },
  })
  const flush = useCallback(async (): Promise<boolean> => (planId ? saver.current!.flush(planId) : true), [planId])

  useEffect(() => {
    setDraft(null); setForm(null); setSave({ state: 'idle' }); setFailure(null)
    setTyped(planId ? keptTyped(planId) : {}); setSplit(false); setAsking(false)
    // A read of the draft before this one never lands in it.
    seq.current++; setReading(!!planId); setReadError(null)
    if (planId) void saver.current!.settle(planId).then(() => { if (planRef.current === planId) void read(false) })
    const note = planId ? takeNeedNote(planId) : null
    setNeedNote((was) => (note && planId ? { planId, note } : was?.planId === planId ? was : null))
    // Leaving the draft (another row, the window closed): what was typed is saved first.
    return () => { if (planId) void saver.current!.flush(planId) }
  }, [planId, read])

  const formRef = useRef(form)
  formRef.current = form
  const onForm = useCallback((change: (f: SendForm) => SendForm) => {
    if (!planId || !draft || !form) return
    setFailure(null)
    const next = change(formRef.current ?? form)
    formRef.current = next
    setForm(next)
    saver.current!.change(planId, draftUpdateRequest(draft, next))
  }, [planId, draft, form])

  /** From or To changed: saved at once (another draft may already hold that pair: 409), then read again, also without a clear
   *  answer: the window shows where the draft really stands. */
  const move = useCallback(async (change: { from?: string; market?: string }) => {
    if (!planId || !(await flush())) return // what is typed is not saved yet: the banner says it
    await saver.current!.move(planId, change)
    await read(true)
  }, [planId, read, flush])

  /** The lines now, with a change to the SKUs, saved at once, then read again (the new SKUs' free numbers). */
  const saveLines = useCallback(async (lines: SendForm['lines'], skus: readonly FbaSendSku[]) => {
    if (!planId || !draft || !form) return
    const nextDraft: FbaSendDraft = { ...draft, skus: [...skus] }
    const nextForm: SendForm = { ...form, lines }
    setDraft(nextDraft); setForm(nextForm)
    if (await saver.current!.save(planId, draftUpdateRequest(nextDraft, nextForm))) await read(true)
  }, [planId, draft, form, read])

  const remove = useCallback((sku: FbaSendSku) => {
    if (!draft || !form) return
    const lines = { ...form.lines }
    delete lines[sku.productId]
    void saveLines(lines, draft.skus.filter((s) => s.productId !== sku.productId))
  }, [draft, form, saveLines])

  const need = useNeedFacts(plan, draft?.from?.code ?? null, draft?.market ?? null)

  /* ── "Add SKUs" ──────────────────────────────────────────────────────────────────────────────── */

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
      setSave({ state: 'error', message: e instanceof Error ? e.message : String(e), code: null, waits: false })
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
    : sending ? PRICE_COPY.asking : reading ? 'Reading the warehouse…' : readError ? 'The draft could not be read again. Press Try again above.' : save.state === 'saving' ? 'Saving the draft…'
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
    setDeleting(true)
    await saver.current!.hold(planId)
    let gone = false
    try {
      let res: Response
      try { res = await fetch(`${getBackendUrl()}/api/fba/inbound/plans/${encodeURIComponent(planId)}`, { method: 'DELETE' }) } catch { return NOTICES.unknown('Delete draft') }
      const body = await res.json().catch(() => null)
      const outcome = writeOutcome(res.status, body)
      if (outcome === 'unknown') return NOTICES.unknown('Delete draft')
      if (outcome === 'refused') return { tone: 'danger', title: 'The draft was not deleted', description: errorSentence(body, res.status, 'The draft was not deleted') }
      gone = true
      saver.current!.forget(planId)
      onDeleted()
      return null
    } finally {
      setDeleting(false)
      // It is still there: what was typed is saved after all.
      if (!gone) void flush()
    }
  }, [planId, onDeleted, flush])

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
    <div className={styles.draft} data-keeps-words="">
      {needNote && needNote.planId === planId && (
        <Banner tone="info" title={needNote.note.title} onDismiss={() => setNeedNote(null)}>
          {needNote.note.lines.map((words) => <div key={words}>{words}</div>)}
        </Banner>
      )}
      {readError && <Banner tone="danger" title="The draft could not be read again" action={<Button size="sm" onClick={() => void read(true)}>Try again</Button>}>{readError}</Banner>}
      {addNote && <Banner tone="info" onDismiss={() => setAddNote(null)}>{addNote}</Banner>}
      {save.state === 'error' && (
        <Banner tone="danger" title={save.code === 'DRAFT_EXISTS' ? 'Another draft has this From and To' : 'The draft was not saved'}
          action={save.waits ? <Button size="sm" onClick={() => void flush()}>Save again</Button> : undefined}>
          {save.message}{save.waits && ' What you see here is not saved yet. Amazon is asked only after it is saved.'}
        </Banner>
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
          onAdd: () => setPicking(true),
          onRemove: remove,
        }}
      />
      <ResourcePickerDialog
        open={picking} title={ADD_SKUS.title} noun={ADD_SKUS.noun} choices={search.choices} initialSelected={[]}
        search="remote" query={search.query} onQueryChange={search.onQuery} searchPlaceholder={ADD_SKUS.search}
        loading={search.loading} error={search.error} emptyText={search.emptyText}
        onDone={(values) => { void addSkus(values) }} onCancel={() => setPicking(false)}
      />
    </div>
  )

  return { body, send, sendNow, deleteNow, busy: busyWord, saveWord, summary }
}
