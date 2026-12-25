'use client'

/**
 * Everything the Bids page changes about a rule, and the small windows in between: a new mode, archive, bring back, take
 * back a change or a whole check, a campaign of the Brain, the Brain's stop and start. Nothing writes on the first press: a
 * window says what goes and how many, then the server's own answer stands line by line. When all of it went, the window
 * closes and one line above the list says so, with the way back; when something was refused, the window stays with the reason.
 *
 * The routes and their gates are those of `ruleApi.ts`; no code is asked for (Owner 2026-10-12), except where the server
 * still asks for one (`needsCode`): then the design system's code window comes, and leaving it withdraws the request.
 */
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { Modal } from '@/design-system/components'
import { ReviewChangesModal, StepUpModal, type ReviewChange, type ReviewResult, type ReviewState } from '@/design-system/patterns'
import { Button } from '@/design-system/primitives'
import { emitAdsChange } from '../_shared/adsBus'
import { whenSaid } from '../bid/_shared/plain'
import { archiveWords, brainAskWords, brainPickChange, changeFromTo, fieldWord, MODE_WORD, plural, type ArchiveAnswer, type BidMode, type BidRulesAnswer, type BidRuleRow, type BrainPick, type RuleChange } from '../bid/rules/bidRulesModel'
import { brainStopView, startBody, startCodeWords, startConfirmWords, startingHeld, startNotice, stopBody, stopConfirmWords, stopNotice, type BrainStop, type BrainStopAction, type StopNotice } from './brainStop'
import { isEbay } from './ebayRules'
import { BRAIN_SECONDS } from '../../_parts/stopTime'
import { EndWindow, nameOf, type Ending } from './EndWindow'
import { archiveRule, askBrainKill, backToMode, askEnrollment, decideBrainRequest, fetchUndoPreview, restoreRule, saveEbayMode, saveMode, unarchiveRule, undoChange, saveScope, withdrawApproval, type BrainAsk, type Outcome, type ScopeValue } from './ruleApi'
import { modeConflicts, modeReviewChanges, type ModeDraft } from './ruleChanges'

export interface Said { tone: 'success' | 'warning'; words: string; back?: () => Promise<{ tone: 'success' | 'warning'; words: string }> }

type Review =
  | { kind: 'mode'; draft: ModeDraft; where: WhereChange | null }
  | { kind: 'back'; row: BidRuleRow; changes: RuleChange[]; title: string; market: string | null }
  | { kind: 'brain'; pick: BrainPick }
/** A new place for one rule, looked at and saved together with its mode. */
export interface WhereChange { id: string; name: string; was: ScopeValue; next: ScopeValue; lines: ReviewChange[] }
interface StopTask { action: BrainStopAction; phase: 'confirm' | 'code'; busy: boolean; stop: BrainStop | null; approvalId: string | null; error: string | null }

const say = (out: Outcome, good: string): ReviewResult => (out.ok ? { ok: true, words: good } : { ok: false, words: out.words })
const writeMode = (id: string, next: BidMode) => (isEbay({ id }) ? saveEbayMode(id, next) : saveMode(id, next))
/** What was not done, in one sentence: "Refused: …" once for each reason. */
const failed = (r: Record<string, ReviewResult>) => { const bad = Object.values(r).filter((x) => !x.ok); return bad.length ? `${bad.length} not done: ${[...new Set(bad.map((x) => x.words))].join(' ')}` : '' }

export function useRuleTasks({ market, byId, freshRules, after, onSaid, clearDraft }: {
  market: string
  byId: ReadonlyMap<string, BidRuleRow>
  /** Read the rules again before a mode is saved: somebody else may have changed one. */
  freshRules: () => Promise<BidRulesAnswer | null>
  /** After a change: read again. */
  after: () => Promise<unknown>
  onSaid: (s: Said | null) => void
  clearDraft: (ids: string[]) => void
}) {
  const [review, setReview] = useState<Review | null>(null)
  const [state, setState] = useState<ReviewState>({ phase: 'ready' })
  const [problems, setProblems] = useState<string[]>([])
  const [back, setBack] = useState<null | (() => Promise<Record<string, ReviewResult>>)>(null)
  const [undoing, setUndoing] = useState(false)
  const [ending, setEnding] = useState<Ending | null>(null), [busy, setBusy] = useState(false)
  const [stop, setStop] = useState<StopTask | null>(null), [brainNotice, setBrainNotice] = useState<StopNotice | null>(null), [starting, setStarting] = useState<string | null>(null)
  const [code, setCode] = useState<{ approvalId: string; busy: boolean; error: string | null } | null>(null)

  const changed = useCallback(async () => { emitAdsChange('ads.rule.changed'); await after() }, [after])
  const open = (r: Review) => { onSaid(null); setProblems([]); setBack(null); setReview(r) }
  const close = useCallback(() => { setReview(null); setState({ phase: 'ready' }); setBack(null); setProblems([]) }, [])

  // ── a new mode ──
  const askModes = async (draft: ModeDraft, where: WhereChange | null = null) => {
    open({ kind: 'mode', draft, where }); setState({ phase: 'reading' })
    const fresh = await freshRules()
    if (!fresh) { setState({ phase: 'failed', error: 'The rules could not be read again. Nothing is saved.' }); return }
    setState({ phase: 'ready', conflicts: modeConflicts(Object.fromEntries(Object.entries(draft).filter(([id]) => !isEbay({ id }))), byId, new Map(fresh.rules.map((r) => [r.id, r]))) })
  }

  // ── take back ──
  const askBack = async (row: BidRuleRow, changes: RuleChange[], title: string) => {
    open({ kind: 'back', row, changes, title, market: row.market ?? (market !== 'all' ? market : null) })
    if (changes.length !== 1 || !changes[0]!.changeId) { setState({ phase: 'ready' }); return }
    setState({ phase: 'reading' })
    try {
      const p = await fetchUndoPreview(changes[0]!.changeId)
      setProblems(p.eligible ? [] : [p.reason ?? 'This change cannot be taken back']); setState({ phase: 'ready' })
    } catch (e) { setState({ phase: 'failed', error: (e as Error).message }) }
  }

  const lines = useMemo((): ReviewChange[] => {
    if (!review) return []
    // Only a rule that will change bids by itself needs the tick; what "Ask me" finds waits for its own yes.
    if (review.kind === 'mode') return [...(review.where?.lines ?? []), ...modeReviewChanges(review.draft, byId).map((c) => ({ ...c, raise: c.next === MODE_WORD.AUTO, note: c.note === 'Can change bids' ? undefined : c.note }))]
    if (review.kind === 'brain') return [brainPickChange(review.pick)]
    return review.changes.map((c) => { const f = changeFromTo(c, review.market); return { id: c.id, where: c.campaign?.name ?? review.row.name, what: c.field === 'bid' ? c.target?.name ?? 'Bid' : `${c.target?.name ?? ''} · ${fieldWord(c.field)}`, now: f.to, next: f.from } })
  }, [review, byId])

  const finish = async (results: Record<string, ReviewResult>, words: string, undo: (() => Promise<Record<string, ReviewResult>>) | null) => {
    const bad = Object.values(results).some((r) => !r.ok)
    if (bad) { setBack(() => (Object.values(results).some((r) => r.ok) ? undo : null)); setState({ phase: 'done', results }) }
    else { close(); onSaid({ tone: 'success', words, ...(undo ? { back: async () => { const r = await undo(); await changed(); const no = failed(r); return no ? { tone: 'warning' as const, words: no } : { tone: 'success' as const, words: 'Taken back. All is as before.' } } } : {}) }) }
    await changed()
  }

  const save = async () => {
    if (!review) return
    const results: Record<string, ReviewResult> = {}
    let done = 0
    setState({ phase: 'saving', done })
    if (review.kind === 'mode') {
      const was: Record<string, BidMode> = {}, { where } = review
      // The place first: a rule never works alone in the old place while the new one is refused.
      const placed = where ? await saveScope(where.id, where.next) : null
      if (where && placed) { for (const l of where.lines) results[l.id] = say(placed, 'Saved'); done += where.lines.length; setState({ phase: 'saving', done }) }
      for (const l of lines.filter((x) => !where?.lines.includes(x))) {
        const row = byId.get(l.id), next = review.draft[l.id]
        if (!row || !next) continue
        const out: Outcome = placed && !placed.ok ? { ok: false, words: 'Not saved: its new place was refused' } : await writeMode(l.id, next)
        results[l.id] = say(out, 'Saved')
        if (out.ok) was[l.id] = row.mode.set
        setState({ phase: 'saving', done: ++done })
      }
      const ids = Object.keys(was)
      clearDraft(ids)
      await finish(results, where ? `“${where.name}” is saved.` : ids.length === 1 ? `“${byId.get(ids[0]!)?.name ?? 'The rule'}” is on ${MODE_WORD[review.draft[ids[0]!]!]}.` : `${ids.length} rules have a new mode.`, async () => {
        const r: Record<string, ReviewResult> = {}
        if (where && placed?.ok) { const back = say(await saveScope(where.id, where.was), 'As before'); for (const l of where.lines) r[l.id] = back }
        for (const id of ids) r[id] = say(isEbay({ id }) ? await saveEbayMode(id, was[id]!) : await backToMode(id, was[id]!, review.draft[id]!), `Back on ${MODE_WORD[was[id]!]}`)
        return r
      })
    } else if (review.kind === 'back') {
      for (const c of review.changes) {
        results[c.id] = c.changeId ? say(await undoChange(c.changeId), 'Taken back') : { ok: false, words: c.undoBlocked ?? 'This change has no way back' }
        setState({ phase: 'saving', done: ++done })
      }
      emitAdsChange('ads.bid.changed')
      await finish(results, `${plural(done, 'change')} taken back. The bids of before are on their way.`, null)
    } else {
      const { pick } = review, out = await askEnrollment(pick.id, pick.to === 'AUTO' ? 'live' : 'shadow')
      if (out.ok && !out.body.approve?.ok && out.body.needsCode) { setState({ phase: 'ready' }); setCode({ approvalId: out.body.approvalId, busy: false, error: null }); return }
      await brainDone(pick, await answered(out), out.ok ? out.body.approvalId : null)
    }
  }
  // It runs some seconds after the press: until then the way back stops it, after that the step of before is asked again.
  const brainDone = (pick: BrainPick, r: ReviewResult, asked: string | null) => finish({ [pick.id]: r }, `In ${BRAIN_SECONDS} seconds the Brain is on ${MODE_WORD[pick.to]} in “${pick.name}”.`, r.ok ? async () => (asked && await withdrawApproval(asked) ? { [pick.id]: { ok: true, words: 'Taken back' } } : { [pick.id]: await answered(await askEnrollment(pick.id, pick.from === 'AUTO' ? 'live' : 'shadow')) }) : null)

  const undoNow = async () => {
    if (!back || undoing) return
    setUndoing(true)
    const r = await back()
    setUndoing(false); setBack(null)
    setState((s) => (s.phase === 'done' ? { phase: 'done', results: { ...s.results, ...r } } : s))
    await changed()
  }

  // ── archive, bring back ──
  const end = async () => {
    if (!ending || busy) return
    setBusy(true)
    const { rows, to } = ending, results: Record<string, ReviewResult> = {}, ok: BidRuleRow[] = []
    for (const r of rows) {
      const out = to === 'archive' ? await archiveRule(r.id) : await unarchiveRule(r.id)
      results[r.id] = say(out, to === 'archive' && out.ok ? archiveWords(out.body as ArchiveAnswer) : 'Back, and Off')
      if (out.ok) ok.push(r)
    }
    setBusy(false); setEnding(null)
    const no = failed(results), one = ok.length === 1
    onSaid({
      tone: no ? 'warning' : 'success',
      words: [ok.length ? (to === 'archive' ? `${nameOf(ok)} ${one ? 'is' : 'are'} in the archive.` : `${nameOf(ok)} ${one ? 'is' : 'are'} back, and Off.`) : '', no].filter(Boolean).join(' '),
      ...(ok.length ? { back: async () => {
        const r: Record<string, ReviewResult> = {}
        for (const x of ok) r[x.id] = say(to === 'archive' ? await restoreRule(x.id, x.mode.set) : await archiveRule(x.id), '')
        await changed()
        const bad = failed(r)
        return bad ? { tone: 'warning' as const, words: bad } : { tone: 'success' as const, words: to === 'archive' ? `${nameOf(ok)} ${one ? 'is' : 'are'} back${one ? `, on ${MODE_WORD[ok[0]!.mode.set]}` : ', as before'}.` : `${nameOf(ok)} ${one ? 'is' : 'are'} in the archive again.` }
      } } : {}),
    })
    await changed()
  }

  // ── the Brain: stop, start again ──
  const confirmStop = async () => {
    const s = stop
    if (!s || s.busy) return
    setStop({ ...s, busy: true })
    if (s.action === 'stop' || !s.stop) { const out = await askBrainKill(stopBody(market)); await changed(); setStop(null); setBrainNotice(stopNotice(out)); return }
    const out = await askBrainKill(startBody(s.stop))
    if (out.ok && !out.body.approve?.ok && out.body.needsCode) { setStop({ ...s, busy: false, phase: 'code', approvalId: out.body.approvalId }); return }
    if (out.ok && !out.body.approve?.ok) await decideBrainRequest(out.body.approvalId, 'reject')
    setStop(null)
    if (!out.ok || !out.body.approve?.ok) setBrainNotice(startNotice(out.ok ? { ok: false, words: out.body.approve?.error ?? 'Not approved' } : out))
    else begun(out.body.executeAfter)
    await changed()
  }
  const begun = (at: string | undefined) => { setBrainNotice(startNotice({ ok: true, executeAfter: at })); if (startingHeld(at)) setStarting(at ?? null) }
  const stopCode = async (text: string) => {
    if (!stop?.approvalId || stop.busy) return
    setStop({ ...stop, busy: true, error: null })
    const out = await decideBrainRequest(stop.approvalId, 'approve', text)
    if (!out.ok) { setStop({ ...stop, busy: false, error: out.words }); return }
    setStop(null); begun(out.executeAfter); await changed()
  }
  const leaveCode = async (id: string | null | undefined, away: () => void) => { away(); if (id) await decideBrainRequest(id, 'reject') }
  // A start that was approved runs a moment later: read again just after it, and say what is true then.
  useEffect(() => {
    if (!starting) return
    const t = window.setTimeout(() => { setStarting(null); void after() }, Math.max(0, Date.parse(starting) - Date.now()) + 5_000)
    return () => window.clearTimeout(t)
  }, [starting, after])

  const raises = lines.filter((l) => l.raise).length
  const stopWords = stop && byId.get('brain') ? (stop.action === 'stop' || !stop.stop ? stopConfirmWords(byId.get('brain')!, market) : startConfirmWords(byId.get('brain')!, market, stop.stop)) : null
  const node: ReactNode = <>
    {review && <ReviewChangesModal open changes={lines} state={state} problems={problems} onSave={() => void save()} onClose={close} onDone={close} onUndo={back ? () => void undoNow() : undefined} undoing={undoing}
      title={review.kind === 'back' ? review.title : review.kind === 'brain' ? `The Brain in “${review.pick.name}”` : undefined}
      summary={review.kind === 'mode' ? 'It counts from the next check. Nothing goes to the shop now.' : review.kind === 'brain' ? 'It counts from the next look of the Brain. Nothing goes to Amazon now.'
        : review.row.mode.set === 'AUTO' && !review.row.archived ? `${plural(review.changes.length, 'bid')} ${review.changes.length === 1 ? 'goes' : 'go'} to Amazon now. The rule may do the same again at its next check${review.row.nextRunAt ? `, ${whenSaid(review.row.nextRunAt, { inside: true })}` : ''}: turn it off first if you do not want that.` : `${plural(review.changes.length, 'bid')} ${review.changes.length === 1 ? 'goes' : 'go'} to Amazon now.`}
      labels={review.kind === 'back' ? { next: 'Goes back to', undo: 'Take back' } : { undo: 'Take back' }}
      saveLabel={review.kind === 'back' ? `Take back ${lines.length}` : `Save ${lines.length}`} doneVerb={review.kind === 'back' ? 'taken back' : 'saved'}
      ackLabel={!raises ? undefined : review.kind === 'brain' ? 'I understand: the Brain then sets the bids of this campaign alone.' : raises === 1 ? 'I understand: it changes bids by itself from its next check.' : 'I understand: they change bids by themselves from their next check.'}
      onRetry={review.kind === 'mode' ? () => void askModes(review.draft, review.where) : review.kind === 'back' ? () => void askBack(review.row, review.changes, review.title) : undefined} />}
    {ending && <EndWindow {...ending} busy={busy} onClose={() => setEnding(null)} onDo={() => void end()} />}
    {stop?.phase === 'confirm' && stopWords && (
      <Modal open size="sm" title={stopWords.title} onClose={() => { if (!stop.busy) setStop(null) }} footer={<><span className="ads-grow" /><Button data-autofocus heldReason={stop.busy ? stopWords.busy : null} onClick={() => setStop(null)}>{stopWords.cancel}</Button><Button variant={stopWords.tone} heldReason={stop.busy ? stopWords.busy : null} onClick={() => void confirmStop()}>{stop.busy ? stopWords.busy : stopWords.confirm}</Button></>}>
        <p>{stopWords.line} Your rules, your plans and your own changes go on.</p>
      </Modal>
    )}
    {stop?.phase === 'code' && stop.stop && <StepUpModal open title={startCodeWords(stop.stop).title} sentence={startCodeWords(stop.stop).sentence} confirmLabel={startCodeWords(stop.stop).confirm} busy={stop.busy} error={stop.error} onSubmit={(c) => void stopCode(c)} onClose={() => void leaveCode(stop.approvalId, () => setStop(null))} />}
    {code && review?.kind === 'brain' && <StepUpModal open title="The Brain on Auto" sentence={`“${review.pick.name}”: the Brain then sets its bids alone. The server asks for the code of your authenticator app.`} confirmLabel="Approve" busy={code.busy} error={code.error}
      onSubmit={(c) => void (async () => {
        setCode({ ...code, busy: true, error: null })
        const out = await decideBrainRequest(code.approvalId, 'approve', c)
        if (!out.ok) { setCode({ ...code, busy: false, error: out.words }); return }
        setCode(null); await brainDone(review.pick, { ok: true, words: brainAskWords(out) }, code.approvalId)
      })()} onClose={() => void leaveCode(code.approvalId, () => setCode(null))} />}
  </>

  return {
    node, busy: !!(review || ending || stop || code), brainNotice, clearBrainNotice: () => setBrainNotice(null),
    askModes, askBack, askArchive: (rows: BidRuleRow[]) => { onSaid(null); setEnding({ rows, to: 'archive' }) }, askRestore: (rows: BidRuleRow[]) => { onSaid(null); setEnding({ rows, to: 'list' }) },
    askBrain: (pick: BrainPick) => { open({ kind: 'brain', pick }); setState({ phase: 'ready' }) },
    askStop: (action: BrainStopAction, at: BrainStop | null) => { setBrainNotice(null); setStop({ action, phase: 'confirm', busy: false, stop: at, approvalId: null, error: null }) },
    stopView: (row: BidRuleRow, held: string | null) => brainStopView(row, { held, busy: startingHeld(starting) }),
  }
}
export type RuleTasks = ReturnType<typeof useRuleTasks>

/** The answer of a request to the Brain; one that was not approved is withdrawn, never left behind. */
async function answered(out: { ok: true; body: BrainAsk } | { ok: false; words: string }): Promise<ReviewResult> {
  if (!out.ok) return { ok: false, words: out.words }
  if (out.body.approve?.ok) return { ok: true, words: brainAskWords(out.body) }
  await decideBrainRequest(out.body.approvalId, 'reject')
  return { ok: false, words: out.body.approve?.error ?? 'Not approved' }
}
