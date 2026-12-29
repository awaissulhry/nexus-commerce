'use client'

/**
 * What only the page Bids changes: a campaign of the Brain (Watch or Auto), the Brain's stop and start, and a change of a bid
 * rule that goes back. It uses the window of the shared tasks (`_rules/useRuleTasks.tsx`).
 *
 * No code is asked for (Owner 2026-10-12), except where the server still asks for one (`needsCode`): then the design system's
 * code window comes, and leaving it withdraws the request.
 */
import { useEffect, useState, type ReactNode } from 'react'
import { Modal } from '@/design-system/components'
import { StepUpModal, type ReviewResult } from '@/design-system/patterns'
import { Button } from '@/design-system/primitives'
import { BRAIN_SECONDS } from '../../../_parts/stopTime'
import { Swap } from '../../../_parts/Swap'
import { brainStopView, startBody, startCodeWords, startConfirmWords, startingHeld, startNotice, stopBody, stopConfirmWords, stopNotice, type BrainStop, type BrainStopAction, type StopNotice } from './brainStop'
import { askBrainKill, askEnrollment, decideBrainRequest, fetchUndoPreview, undoChanges, withdrawApproval, type BrainAsk } from '../../_rules/ruleApi'
import { say, type Results, type RuleTasks as SharedTasks } from '../../_rules/useRuleTasks'
import { normalBackOfAll, normalBackWords } from '../../../_shared/normalBack'
import { emitAdsChange } from '../../_shared/adsBus'
import { whenSaid } from '../_shared/plain'
import { brainAskWords, brainPickChange, changeFromTo, fieldWord, MODE_WORD, plural, type BidRuleRow, type BrainPick, type RuleChange } from './bidRulesModel'

/** One line of a change that was taken back: only its normal bid can be back, and then who does the rest. */
const backSaid = (out: Parameters<typeof say>[0]): ReviewResult => say(out, ['Taken back', out.ok && normalBackWords(out.body)].filter(Boolean).join('. '))

interface StopTask { action: BrainStopAction; phase: 'confirm' | 'code'; busy: boolean; stop: BrainStop | null; approvalId: string | null; error: string | null }

export function useBidRuleTasks(shared: SharedTasks, { market, byId, after }: { market: string; byId: ReadonlyMap<string, BidRuleRow>; after: () => Promise<unknown> }) {
  const [stop, setStop] = useState<StopTask | null>(null), [brainNotice, setBrainNotice] = useState<StopNotice | null>(null), [starting, setStarting] = useState<string | null>(null)
  const [code, setCode] = useState<{ approvalId: string; pick: BrainPick; busy: boolean; error: string | null } | null>(null)
  const { changed } = shared

  // ── take back a change, or a whole check ──
  const askBack = (row: BidRuleRow, changes: RuleChange[], title: string) => {
    const at = row.market ?? (market !== 'all' ? market : null), n = changes.length, go = `${plural(n, 'bid')} ${n === 1 ? 'goes' : 'go'} to Amazon now.`
    void shared.askLook({
      title, labels: { next: 'Goes back to' }, saveLabel: `Take back ${n}`, verb: 'taken back',
      summary: row.mode.set === 'AUTO' && !row.archived ? `${go} The rule may do the same again at its next check${row.nextRunAt ? `, ${whenSaid(row.nextRunAt, { inside: true })}` : ''}: turn it off first if you do not want that.` : go,
      lines: changes.map((c) => { const f = changeFromTo(c, at), gone = f.from === '—' && f.to === '—'; return { id: c.id, where: c.campaign?.name ?? row.name, what: c.field === 'bid' ? c.target?.name ?? 'Bid' : `${c.target?.name ?? ''} · ${fieldWord(c.field)}`, now: gone ? 'changed' : f.to, next: gone ? 'as before' : f.from } }),
      ...(n === 1 && changes[0]!.changeId ? { check: async () => { const p = await fetchUndoPreview(changes[0]!.changeId!); return p.eligible ? null : p.reason ?? 'This change cannot be taken back' } } : {}),
      save: async (step) => {
        const results: Results = {}, said = await undoChanges(changes.flatMap((c) => c.changeId ?? []), step), note = normalBackOfAll([...said.values()].flatMap((u) => (u.ok ? [u.body] : [])))
        for (const c of changes) { if (!c.changeId) step(); results[c.id] = c.changeId ? backSaid(said.get(c.changeId)!) : { ok: false, words: c.undoBlocked ?? 'This change has no way back' } }
        emitAdsChange('ads.bid.changed')
        return { results, words: `${plural(n, 'change')} taken back. ${note ?? 'The bids of before are on their way'}.` }
      },
    })
  }

  // ── one campaign of the Brain. It runs some seconds after the press: until then the way back stops it, after that the step of before is asked again. ──
  /** `lost`: no answer came. It may run all the same, so the way back is there too. */
  const brainSaid = (pick: BrainPick, r: ReviewResult, asked: string | null, lost = false) => ({
    results: { [pick.id]: r }, words: `In ${BRAIN_SECONDS} seconds the Brain is on ${MODE_WORD[pick.to]} in “${pick.name}”.`,
    undo: r.ok || lost ? async (): Promise<Results> => (asked && await withdrawApproval(asked) ? { [pick.id]: { ok: true, words: 'Taken back' } } : { [pick.id]: await answered(await askEnrollment(pick.id, pick.from === 'AUTO' ? 'live' : 'shadow')) }) : null,
  })
  const askBrain = (pick: BrainPick) => void shared.askLook({
    title: `The Brain in “${pick.name}”`, lines: [brainPickChange(pick)], summary: 'It counts from the next look of the Brain. Nothing goes to Amazon now.', saveLabel: 'Save 1', verb: 'saved', ack: 'I understand: the Brain then sets the bids of this campaign alone.',
    save: async () => {
      const out = await askEnrollment(pick.id, pick.to === 'AUTO' ? 'live' : 'shadow')
      if (out.ok && !out.body.approve?.ok && out.body.needsCode) { setCode({ approvalId: out.body.approvalId, pick, busy: false, error: null }); return null }
      return brainSaid(pick, await answered(out), out.ok ? out.body.approvalId : null, !out.ok && !!out.lost)
    },
  })

  // ── the Brain: stop, start again ──
  const confirmStop = async () => {
    const s = stop
    if (!s || s.busy) return
    setStop({ ...s, busy: true })
    if (s.action === 'stop' || !s.stop) { const out = await askBrainKill(stopBody(market)); await changed(); setStop(null); setBrainNotice(stopNotice(out, byId.get('brain')?.low)); return }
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


  const stopWords = stop && byId.get('brain') ? (stop.action === 'stop' || !stop.stop ? stopConfirmWords(byId.get('brain')!, market) : startConfirmWords(byId.get('brain')!, market, stop.stop)) : null
  const node: ReactNode = <>
    {stop?.phase === 'confirm' && stopWords && (
      <Modal open size="sm" title={stopWords.title} onClose={() => { if (!stop.busy) setStop(null) }} footer={<><span className="ads-grow" /><Button data-autofocus heldReason={stop.busy ? stopWords.busy : null} onClick={() => setStop(null)}>{stopWords.cancel}</Button><Button variant={stopWords.tone} heldReason={stop.busy ? stopWords.busy : null} onClick={() => void confirmStop()}><Swap now={stop.busy ? stopWords.busy : stopWords.confirm} all={[stopWords.busy, stopWords.confirm]} /></Button></>}>
        <p>{stopWords.line} Your rules, your plans and your own changes go on.</p>
      </Modal>
    )}
    {stop?.phase === 'code' && stop.stop && <StepUpModal open title={startCodeWords(stop.stop).title} sentence={startCodeWords(stop.stop).sentence} confirmLabel={startCodeWords(stop.stop).confirm} busy={stop.busy} error={stop.error} onSubmit={(c) => void stopCode(c)} onClose={() => void leaveCode(stop.approvalId, () => setStop(null))} />}
    {code && <StepUpModal open title="The Brain on Auto" sentence={`“${code.pick.name}”: the Brain then sets its bids alone. The server asks for the code of your authenticator app.`} confirmLabel="Approve" busy={code.busy} error={code.error}
      onSubmit={(c) => void (async () => {
        setCode({ ...code, busy: true, error: null })
        const out = await decideBrainRequest(code.approvalId, 'approve', c)
        if (!out.ok) { setCode({ ...code, busy: false, error: out.words }); return }
        setCode(null); const s = brainSaid(code.pick, { ok: true, words: brainAskWords(out) }, code.approvalId); await shared.finish(s.results, s.words, s.undo)
      })()} onClose={() => void leaveCode(code.approvalId, () => setCode(null))} />}
  </>

  return {
    node, busy: !!(stop || code), brainNotice, clearBrainNotice: () => setBrainNotice(null), askBack, askBrain,
    askStop: (action: BrainStopAction, at: BrainStop | null) => { setBrainNotice(null); setStop({ action, phase: 'confirm', busy: false, stop: at, approvalId: null, error: null }) },
    stopView: (row: BidRuleRow, held: string | null) => brainStopView(row, { held, busy: startingHeld(starting) }),
  }
}
export type BidRuleTasks = ReturnType<typeof useBidRuleTasks>

/** The answer of a request to the Brain; one that was not approved is withdrawn, never left behind. */
async function answered(out: { ok: true; body: BrainAsk } | { ok: false; words: string }): Promise<ReviewResult> {
  if (!out.ok) return { ok: false, words: out.words }
  if (out.body.approve?.ok) return { ok: true, words: brainAskWords(out.body) }
  await decideBrainRequest(out.body.approvalId, 'reject')
  return { ok: false, words: out.body.approve?.error ?? 'Not approved' }
}
