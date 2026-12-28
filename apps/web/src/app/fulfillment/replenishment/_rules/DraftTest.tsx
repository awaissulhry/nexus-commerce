'use client'

/**
 * Rules › Automation › New rule / Edit rule › "Test on today's data": what the rule of the open form would do now, not saved, for how many
 * SKUs, and some of them (POST …/automation/rules/try). A look only: nothing is written, nobody is told.
 *
 * It is a window over the form: the form cannot change under an answer, and the answer goes with the window. So no answer ever stands
 * beside a form that it is not about. The box in it has one height, so Close stays where it is when the answer comes.
 */
import { useEffect, useState } from 'react'
import { Banner, Modal, SummaryTable } from '@/design-system/components'
import { Button, Skeleton } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import { answerError } from '../_plan/planWords'
import { draftRows, draftVerdict, draftWrong, isDraftAnswer, ruleBody, whenDoes, type AutoRule, type Ceiling, type RuleDraftAnswer, type RuleForm } from './automationModel'
import { RULES_API } from './rulesShared'
import s from './rules.module.css'

type Read = { kind: 'reading' } | { kind: 'answer'; answer: RuleDraftAnswer } | { kind: 'wrong'; fields: string[] } | { kind: 'failed'; why: string }

/** Asks once. An aborted call answers null: its window is gone. */
export async function askDraft(form: RuleForm, rule: AutoRule | null, signal: AbortSignal): Promise<Exclude<Read, { kind: 'reading' }> | null> {
  try {
    const res = await fetch(`${getBackendUrl()}${RULES_API}/automation/rules/try`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal, body: JSON.stringify({ ...ruleBody(form, rule ?? undefined), ...(rule ? { ruleId: rule.id } : {}) }),
    })
    const body: unknown = await res.json().catch(() => null)
    if (signal.aborted) return null
    if (res.ok && isDraftAnswer(body)) return { kind: 'answer', answer: body }
    const fields = draftWrong(body)
    return fields ? { kind: 'wrong', fields } : { kind: 'failed', why: answerError(body, res.status) }
  } catch {
    return signal.aborted ? null : { kind: 'failed', why: 'Nexus did not answer.' }
  }
}

export function DraftTest({ form, rule, ceiling, returnFocusTo, onClose }: { form: RuleForm; rule: AutoRule | null; ceiling: Ceiling; returnFocusTo?: () => HTMLElement | null; onClose: () => void }) {
  const [read, setRead] = useState<Read>({ kind: 'reading' })
  // The form as it was at the press: the window is over it, so it cannot change while this one is open.
  const [asked] = useState(() => ({ form, rule, body: ruleBody(form, rule ?? undefined) }))
  useEffect(() => {
    const call = new AbortController()
    void askDraft(asked.form, asked.rule, call.signal).then((next) => { if (next && !call.signal.aborted) setRead(next) })
    return () => call.abort()
  }, [asked])
  const does = whenDoes(asked.body)
  return (
    <Modal open sheet size="md" onClose={onClose} returnFocusTo={returnFocusTo} busy={read.kind === 'reading'} title={`Test on today's data · ${asked.body.name}`} subtitle="A look only: nothing is saved, no order is made, nobody is told." footer={<Button data-autofocus onClick={onClose}>Close</Button>}>
      <div className={s.draftBox} tabIndex={0} role="group" aria-label="What the rule would do today">
        <p className={s.muted}>{does.when} → <strong>{does.does}</strong></p>
        <div aria-live="polite" className={s.formStack}><DraftAnswer read={read} body={asked.body} rule={asked.rule} ceiling={ceiling} /></div>
      </div>
    </Modal>
  )
}

export function DraftAnswer({ read, body, rule, ceiling }: { read: Read; body: ReturnType<typeof ruleBody>; rule: AutoRule | null; ceiling: Ceiling }) {
  if (read.kind === 'reading') return <div className={s.skeleton} aria-busy="true" aria-label="Testing the rule on every SKU"><Skeleton height={64} />{[0, 1, 2, 3].map(i => <Skeleton key={i} height={24} />)}</div>
  if (read.kind === 'wrong') return <Banner tone="danger" title="This rule cannot be tested yet"><ul className={s.wrongList}>{read.fields.map(words => <li key={words}>{words}</li>)}</ul></Banner>
  if (read.kind === 'failed') return <Banner tone="danger" title="The rule was not tested">{read.why}</Banner>
  const verdict = draftVerdict(read.answer, body, rule, ceiling)
  const table = draftRows(read.answer, body)
  return (
    <>
      <Banner tone={verdict.tone} title={verdict.title}>{verdict.text}</Banner>
      {table && <SummaryTable label={table.columns[0]} columns={table.columns} widths={['42%', undefined]} align={['left', read.answer.named.length ? 'left' : 'right']} rows={table.rows.map((cells, i) => ({ id: String(i), cells: cells.map((words, j) => <span key={j} className={s.wrap}>{words}</span>) }))} />}
    </>
  )
}
