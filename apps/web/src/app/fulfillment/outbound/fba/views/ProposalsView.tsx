'use client'

/**
 * FBA home › Proposals (`?view=proposals`, `?proposal=<id>` the open card). Spec P2 §B1–B2; boards F01FbaAutoHome (+Phone),
 * F05FbaDraftReview (+Phone).
 *
 *   run line    "Run 14 Dec 06:30 · 3 rules · 42 SKUs checked · …" · Why? Run log (→ ?view=runs) · Test on today's data
 *   band strip  cover at Amazon, every SKU in a rule (StageBar; a chip opens SKUs on that band)
 *   table       one row per proposal, worst band first, its SKU lines under it (views/proposals/ProposalTable.tsx);
 *               Watch-only ones held; a proposal decided here keeps its row with its draft (Undo · Open the draft)
 *   foot        Decided this week
 * Keys (no field or dialog focused): J / K card, A approve, E edit quantities, X skip. Re-read on `ctx.automationTick`.
 * Approve only makes or adds to a DRAFT; "Get Amazon's price" and the booking stay a person's click in the plan window.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Check, Clock, Info, Inbox, Play, X } from 'lucide-react'

import { StageBar } from '@/design-system/charts/stage-bar'
import { Banner, EmptyState } from '@/design-system/components'
import { Button, InfoTip } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'

import { ReadError } from '../../../_ui/ReadError'
import { commandConflictMessage, commandKeyFor, sendCommand } from '@/lib/command-key'

import type { SkipTarget } from './proposals/proposalRows'
import { ProposalTable } from './proposals/ProposalTable'
import {
  COPY, PROPOSAL_ROUTES, approvedWords, bandSegments, bandSummary, cardTitle, changedLines, decidedThisWeek, draftFor, editBody, errorWords, inboxOrder, keyAction,
  levelNotice, openCard, proposalSlot, readApprove, readAutomation, readOpenDrafts, readProposal, readProposalList, readRuns, runLine, stepCard,
  type ApproveOutcome, type AutomationRead, type Edits, type OpenDraft, type Proposal, type ProposalStatus, type RunRow,
} from './proposals/proposalsModel'
import s from './proposals/proposals.module.css'
import type { FbaViewContext } from './viewContext'

const STATUSES: ProposalStatus[] = ['PENDING', 'OBSERVED', 'APPROVED', 'SKIPPED', 'EXPIRED']

async function get(url: string): Promise<{ status: number; body: unknown }> {
  try {
    const res = await fetch(`${getBackendUrl()}${url}`, { cache: 'no-store' })
    return { status: res.status, body: await res.json().catch(() => null) }
  } catch {
    return { status: 0, body: null }
  }
}

interface Reads {
  lists: Record<ProposalStatus, Proposal[]>
  drafts: OpenDraft[] | null
  runs: RunRow[] | null
  auto: AutomationRead | null
}

export default function ProposalsView({ ctx }: { ctx: FbaViewContext }) {
  const { phone, timeZone, heldReason } = ctx
  const [reads, setReads] = useState<Reads | null>(null)
  /** The proposals read failed: the server's words (null = the last read was good). */
  const [failed, setFailed] = useState<string | null>(null)
  const [details, setDetails] = useState<Record<string, Proposal>>({})
  const [decided, setDecided] = useState<Record<string, ApproveOutcome | null>>({})
  const [edits, setEdits] = useState<{ id: string; edits: Edits } | null>(null)
  const [skipOpen, setSkipOpen] = useState<string | null>(null)
  /** Cards opened beside the current one (a chevron opens as many as a person likes). */
  const [alsoOpen, setAlsoOpen] = useState<ReadonlySet<string>>(new Set())
  const [busy, setBusy] = useState<string | null>(null)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [folded, setFolded] = useState(false)
  const [testing, setTesting] = useState(false)
  const decidedRef = useRef(decided)
  decidedRef.current = decided

  const asked = new URLSearchParams(ctx.query).get('proposal')

  const load = useCallback(async () => {
    let refusal: string | null = null
    const [lists, drafts, runs, auto] = await Promise.all([
      Promise.all(STATUSES.map((st) => get(PROPOSAL_ROUTES.list(st)).then((r) => {
        const list = readProposalList(r.status, r.body)
        if (!list && refusal === null) refusal = r.status === 0 ? 'No answer from the server.' : errorWords(r.body, `Nexus answered ${r.status}.`)
        return list
      }))),
      get(PROPOSAL_ROUTES.drafts).then((r) => readOpenDrafts(r.status, r.body)),
      get(PROPOSAL_ROUTES.runs).then((r) => readRuns(r.status, r.body)),
      get(PROPOSAL_ROUTES.automation).then((r) => readAutomation(r.status, r.body)),
    ])
    if (!lists[0]) { setFailed(refusal ?? 'The proposals could not be read.'); return }
    setFailed(null)
    const byStatus = Object.fromEntries(STATUSES.map((st, i) => [st, lists[i]?.proposals ?? []])) as Record<ProposalStatus, Proposal[]>
    setReads({ lists: byStatus, drafts, runs, auto })
    // The cards drawn in full need their snapshot (inputs, result, steps): one read each.
    const ids = [...byStatus.PENDING, ...byStatus.OBSERVED].map((p) => p.id).concat(Object.keys(decidedRef.current))
    const read = await Promise.all([...new Set(ids)].map((id) => get(PROPOSAL_ROUTES.one(id)).then((r) => (r.status === 200 ? readProposal(r.body) : null))))
    setDetails(Object.fromEntries(read.filter((p): p is Proposal => !!p).map((p) => [p.id, p])))
  }, [])

  useEffect(() => { void load() }, [load, ctx.automationTick])

  // The cards: pending (and the ones decided here), worst band first; then Watch only.
  const cards = useMemo(() => {
    if (!reads) return []
    const pick = (p: Proposal) => details[p.id] ?? p
    const decidedHere = Object.keys(decided).map((id) => details[id]).filter((p): p is Proposal => !!p && p.status !== 'PENDING' && p.status !== 'OBSERVED')
    const pending = reads.lists.PENDING.map(pick).filter((p) => !decided[p.id] || p.status === 'PENDING')
    return [...inboxOrder([...pending, ...decidedHere]), ...inboxOrder(reads.lists.OBSERVED.map(pick))]
  }, [reads, details, decided])

  const actionable = cards.filter((c) => c.status === 'PENDING' || c.status === 'OBSERVED')
  const openId = folded && !asked ? null : openCard(actionable, asked)
  const openP = cards.find((c) => c.id === openId) ?? null

  const setOpen = useCallback((id: string | null) => {
    setFolded(id === null)
    setSkipOpen(null)
    setEdits((e) => (e && e.id === id ? e : null))
    ctx.setParams({ proposal: id })
  }, [ctx])

  const openIds = useMemo<ReadonlySet<string>>(() => new Set(openId ? [...alsoOpen, openId] : alsoOpen), [alsoOpen, openId])
  /** The chevron: the card just opened is the one the keys act on; closing that one leaves the keys without a card. */
  const toggleCard = useCallback((card: Proposal, next: boolean) => {
    setAlsoOpen((was) => {
      const now = new Set(was)
      if (next) { now.add(card.id); if (openId) now.add(openId) } else now.delete(card.id)
      return now
    })
    if (next && (card.status === 'PENDING' || card.status === 'OBSERVED')) setOpen(card.id)
    else if (!next && card.id === openId) setOpen(null)
  }, [openId, setOpen])

  /* ── writes ── */
  const fail = (id: string, words: string) => setErrors((e) => ({ ...e, [id]: words }))
  const clearError = (id: string) => setErrors((e) => { const next = { ...e }; delete next[id]; return next })

  const keyed = useCallback(async (verb: 'approve' | 'skip' | 'undo', id: string, body: unknown): Promise<{ ok: boolean; body: unknown }> => {
    const url = verb === 'approve'
      ? `${getBackendUrl()}/api/fba/inbound/automation/proposals/${encodeURIComponent(id)}/approve`
      : verb === 'skip'
        ? `${getBackendUrl()}/api/fba/inbound/automation/proposals/${encodeURIComponent(id)}/skip`
        : `${getBackendUrl()}/api/fba/inbound/automation/proposals/${encodeURIComponent(id)}/undo`
    try {
      const { response, body: answer, conflict } = await sendCommand(commandKeyFor(proposalSlot(verb, id)), url, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}),
      })
      if (conflict) { fail(id, commandConflictMessage(conflict, verb === 'approve' ? 'approve' : verb === 'skip' ? 'skip' : 'undo')); return { ok: false, body: answer } }
      if (!response.ok) { fail(id, errorWords(answer, `The ${verb} was refused (${response.status}).`)); return { ok: false, body: answer } }
      return { ok: true, body: answer }
    } catch {
      fail(id, 'No answer from the server: the outcome is unknown. Read the card again before you press again — a retry cannot run it twice.')
      return { ok: false, body: null }
    }
  }, [])

  const approve = useCallback(async (p: Proposal) => {
    if (heldReason || busy) return
    if (p.status !== 'PENDING') return
    setBusy(p.id)
    clearError(p.id)
    try {
      const mine = edits && edits.id === p.id ? edits.edits : null
      if (mine && changedLines(p, mine).length > 0) {
        const body = editBody(p, mine)
        if (body === null) { fail(p.id, COPY.reasonNeeded); return }
        {
          let res: Response
          try {
            res = await fetch(`${getBackendUrl()}${PROPOSAL_ROUTES.one(p.id)}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
          } catch { fail(p.id, 'No answer from the server: your edits may not be saved. Read the card again.'); return }
          if (!res.ok) { fail(p.id, errorWords(await res.json().catch(() => null), `Your edits were refused (${res.status}).`)); return }
        }
      }
      const answer = await keyed('approve', p.id, {})
      if (!answer.ok) {
        if (mine) fail(p.id, `${errorWords(answer.body, 'Approve was refused.')} Your edited quantities are saved on the card.`)
        return
      }
      const outcome = readApprove(200, answer.body)
      setEdits(null)
      setDecided((d) => ({ ...d, [p.id]: outcome }))
      const fresh = readProposal((answer.body as { proposal?: unknown } | null)?.proposal)
      if (fresh) setDetails((d) => ({ ...d, [p.id]: fresh }))
      ctx.reloadHeader()
      await load()
    } finally {
      setBusy(null)
    }
  }, [heldReason, busy, edits, keyed, ctx, load])

  /** One Skip call per card, one after the other: each keeps its own key, and one refusal does not stop the rest. */
  const skip = useCallback(async (targets: SkipTarget[], reason: string) => {
    if (heldReason || busy || targets.length === 0) return
    setBusy(targets[0].card.id)
    setSkipOpen(null)
    try {
      for (const { card, productIds } of targets) {
        clearError(card.id)
        const answer = await keyed('skip', card.id, productIds ? { reason, productIds } : { reason })
        const fresh = answer.ok ? readProposal(answer.body) : null
        if (!fresh) continue
        setDetails((d) => ({ ...d, [card.id]: fresh }))
        if (fresh.status === 'SKIPPED') setDecided((d) => ({ ...d, [card.id]: null }))
      }
      ctx.reloadHeader()
      await load()
    } finally {
      setBusy(null)
    }
  }, [heldReason, busy, keyed, ctx, load])

  const undo = useCallback(async (p: Proposal) => {
    if (heldReason || busy) return
    setBusy(p.id)
    clearError(p.id)
    try {
      const answer = await keyed('undo', p.id, {})
      if (!answer.ok) return
      const fresh = readProposal(answer.body)
      setDecided((d) => { const next = { ...d }; delete next[p.id]; return next })
      if (fresh) setDetails((d) => ({ ...d, [p.id]: fresh }))
      const kept = Array.isArray((answer.body as { keptInDraft?: unknown } | null)?.keptInDraft) ? ((answer.body as { keptInDraft: unknown[] }).keptInDraft.length) : 0
      ctx.onNotice({
        tone: fresh?.status === 'EXPIRED' ? 'warning' : 'success',
        title: fresh?.status === 'EXPIRED' ? 'Undone; the card expired (a newer run took its place)' : 'Undone: the card is open again',
        description: kept ? `${kept} line${kept === 1 ? '' : 's'} stayed in the draft: a person changed ${kept === 1 ? 'it' : 'them'} since.` : undefined,
      })
      ctx.reloadHeader()
      await load()
    } finally {
      setBusy(null)
    }
  }, [heldReason, busy, keyed, ctx, load])

  const startEdit = useCallback((p: Proposal) => {
    if (heldReason || p.status !== 'PENDING') return
    if (p.id !== openId) toggleCard(p, true)
    setEdits({ id: p.id, edits: Object.fromEntries(p.lines.map((l) => [l.productId, { units: l.units, chip: null, other: '' }])) })
  }, [heldReason, openId, toggleCard])

  /* ── keys: J / K card, A approve, E edit, X skip ── */
  const keyRef = useRef<(e: KeyboardEvent) => void>(() => undefined)
  keyRef.current = (e: KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return
    const t = e.target as HTMLElement | null
    if (t && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName) || t.closest('[role="menu"]'))) return
    if (document.querySelector('[role="dialog"][aria-modal="true"]')) return
    const action = keyAction(e.key)
    if (!action) return
    e.preventDefault()
    if (action === 'next' || action === 'prev') {
      const ids = actionable.map((c) => c.id)
      const next = stepCard(ids, openId, action === 'next' ? 1 : -1)
      if (next) {
        setAlsoOpen((was) => { const now = new Set(was); if (openId) now.delete(openId); return now })
        setOpen(next)
        requestAnimationFrame(() => document.querySelector(`[data-proposal="${next}"]`)?.scrollIntoView({ block: 'nearest' }))
      }
      return
    }
    if (!openP || openP.status !== 'PENDING') return
    if (action === 'approve') void approve(openP)
    if (action === 'edit') startEdit(openP)
    if (action === 'skip' && !heldReason) setSkipOpen(openP.id)
  }
  useEffect(() => {
    const on = (e: KeyboardEvent) => keyRef.current(e)
    document.addEventListener('keydown', on)
    return () => document.removeEventListener('keydown', on)
  }, [])

  /* ── Test on today's data (nothing saved) ── */
  const test = async () => {
    const rules = (reads?.auto?.rules ?? []).filter((r) => r.level !== 'OFF')
    if (rules.length === 0) { ctx.onNotice({ tone: 'info', title: 'No rule is on: nothing to test.' }); return }
    setTesting(true)
    try {
      const answers = await Promise.all(rules.map(async (r) => {
        try {
          const res = await fetch(`${getBackendUrl()}${PROPOSAL_ROUTES.test(r.id)}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
          const body = (await res.json().catch(() => null)) as { counts?: { proposals?: number; units?: number; looked?: number }; status?: string; skipReason?: string | null } | null
          return res.ok ? body : null
        } catch { return null }
      }))
      const ok = answers.filter((a): a is NonNullable<typeof a> => !!a)
      const sum = (k: 'proposals' | 'units' | 'looked') => ok.reduce((a, b) => a + (b.counts?.[k] ?? 0), 0)
      const skippedRuns = ok.filter((a) => a.status === 'SKIPPED')
      ctx.onNotice({
        tone: ok.length === rules.length ? 'info' : 'warning',
        title: `Test on today's data: ${sum('looked')} SKUs checked · would propose ${sum('units')} units in ${sum('proposals')} card${sum('proposals') === 1 ? '' : 's'}`,
        description: [
          'Nothing was saved and nothing goes to Amazon.',
          ok.length < rules.length ? `${rules.length - ok.length} of ${rules.length} rules could not be tested.` : '',
          skippedRuns.length ? `A run would be skipped: ${skippedRuns.map((a) => a.skipReason).filter(Boolean).join('; ')}.` : '',
        ].filter(Boolean).join(' '),
      })
    } finally {
      setTesting(false)
    }
  }

  /* ── render ── */
  // R-V1 (the Outbound ReadError): nothing shown yet → EmptyState with the server's words and one Try again; cards already
  // shown stay, with one warning banner over them.
  if (failed !== null && !reads) return <ReadError thing={COPY.readThing} error={failed} shown={false} onRetry={() => void load()} />
  if (!reads) return <p className={s.muted} aria-busy="true">Reading proposals…</p>

  const run = runLine(reads.runs, timeZone)
  const notice = levelNotice(reads.auto)
  const bands = reads.auto?.bands ?? null
  const week = decidedThisWeek(reads.lists, new Date())

  const justDecided = cards.filter((p) => p.id in decided)
  const draftOf = (p: Proposal) => (p.status === 'APPROVED' ? reads.drafts?.find((d) => d.id === p.planId) ?? null : draftFor(p, reads.drafts))

  return (
    <div className={phone ? `${s.view} ${s.phone}` : s.view}>
      <div className={s.runRow}>
        <p className={s.runLine}>
          {run ? <><b>Run {run.when}</b> <span className={s.muted}>{(phone ? run.parts.filter((_, i) => i !== 0) : run.parts).join(' · ')}</span></> : <span className={s.muted}>{COPY.noRun}</span>}
          {' '}
          <Button variant="link" inline onClick={() => ctx.setParams({ view: 'runs', proposal: null })}>{phone ? COPY.whyPhone : COPY.why}</Button>
        </p>
        {!phone && (
          <Button variant="secondary" onClick={() => void test()} heldReason={testing ? COPY.testing : null}>
            <Play size={14} aria-hidden /> {testing ? COPY.testing : COPY.test}
          </Button>
        )}
      </div>

      {bands && (() => {
        const sum = bandSummary(bands)
        return (
          <StageBar
            label={COPY.bandsTitle}
            title={COPY.bandsTitle}
            summary={<><b>{sum.total}</b> SKUs{sum.belowWords && <> · <span className={s.below}>{sum.belowWords}</span></>}</>}
            noun="SKUs"
            segments={bandSegments(bands)}
            selected={null}
            onSelect={(id) => { if (id) ctx.setParams({ view: 'skus', band: id, proposal: null }) }}
            touch={phone}
          />
        )
      })()}

      <ReadError thing={COPY.readThing} error={failed} shown onRetry={() => void load()} />
      {notice && (
        <Banner tone="warning" title={notice.title} action={<Button size="sm" onClick={() => ctx.setParams({ view: 'rules', rule: 'settings', proposal: null })}>{COPY.openSettings}</Button>}>
          {notice.text}
        </Banner>
      )}

      {cards.filter((p) => errors[p.id]).map((p) => <Banner key={p.id} tone="danger" title={cardTitle(p)}>{errors[p.id]}</Banner>)}
      {justDecided.filter((p) => p.status === 'APPROVED').map((p) => {
        const draft = draftOf(p)
        const w = approvedWords(p, decided[p.id] ?? null, draft, timeZone, p.decidedBy ?? 'you').banner
        return (
          <Banner key={p.id} tone={w.tone} title={w.title} action={p.planId ? <Button variant="secondary" touch={phone} onClick={() => ctx.openPlan(p.planId!)}>{COPY.open}</Button> : undefined}>
            {w.text}
          </Banner>
        )
      })}

      {cards.length === 0 ? (
        <EmptyState
          icon={<Inbox size={20} aria-hidden />}
          title={COPY.empty}
          description={run ? `${COPY.emptyWhy} Last run ${run.when}: ${run.parts.join(' · ')}.` : COPY.noRun}
          action={<Button size="sm" onClick={() => ctx.setParams({ view: 'runs', proposal: null })}>{COPY.openRunLog}</Button>}
        />
      ) : (
        <ProposalTable
          cards={cards}
          open={openIds}
          onToggle={toggleCard}
          currentId={openId}
          phone={phone}
          timeZone={timeZone}
          heldReason={heldReason}
          busy={busy !== null}
          edits={edits}
          skipOpen={skipOpen}
          onSkipOpen={setSkipOpen}
          outcomes={decided}
          draftOf={draftOf}
          onApprove={(p) => void approve(p)}
          onSkip={(targets, reason) => void skip(targets, reason)}
          onUndo={(p) => void undo(p)}
          onEdit={startEdit}
          onCancelEdit={() => setEdits(null)}
          onSetEdit={(productId, change) => setEdits((e) => (e ? { id: e.id, edits: { ...e.edits, [productId]: { ...e.edits[productId]!, ...change } } } : e))}
          onOpenDraft={ctx.openPlan}
        />
      )}

      <p className={s.decided}>
        <span>Decided this week:</span>
        <span className={s.decidedItem}><Check size={14} aria-hidden /> approved {week.approved}
          {week.approved > 0 && <> <Button variant="link" inline onClick={() => ctx.setParams({ view: null, proposal: null, lane: 'needs' })}>(open the drafts)</Button></>}</span>
        <span aria-hidden>·</span>
        <span className={s.decidedItem}><X size={14} aria-hidden /> skipped {week.skipped}</span>
        <span aria-hidden>·</span>
        <span className={s.decidedItem}><Clock size={14} aria-hidden /> expired {week.expired}</span>
        {!phone && <span className={s.muted}>· cards older than 3 days expire.</span>}
      </p>
      <p className={s.foot}>
        {phone && <Info size={14} aria-hidden />} {phone ? COPY.footnotePhone : COPY.footnote}
        {!phone && <InfoTip tip={COPY.keys.map((k) => `${k.keyLabel}: ${k.label}`).join(' · ')} />}
      </p>
    </div>
  )
}
