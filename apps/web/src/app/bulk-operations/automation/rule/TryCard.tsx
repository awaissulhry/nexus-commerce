'use client'

/**
 * The rule editor's live side (AUTO-2, board Automation-editor › Try it + Last runs): test the rule AS EDITED against one
 * of the last finished bulk jobs (or a schedule's last run) and see what each step would change; then the rule's last
 * runs. Try it changes nothing (POST /api/bulk-automation-rules/try writes nothing).
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { FlaskConical } from 'lucide-react'
import { Banner, Card, Field, Listbox, SummaryTable } from '@/design-system/components'
import { ChangeValue } from '@/design-system/grid'
import { Button, Pill, Skeleton } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { readLastRuns, readTrySources, tryRule, type TryResult, type TryStep } from '../automationApi'
import { runResult, triggerHeld, valueText, type RunRow } from '../automationModel'
import { runType } from '../../history/historyModel'
import { agoWords, sourceLabel, stepKindOf, tryAfterWords, type RuleForm, type StepType, type Trigger, type TrySource } from './ruleForm'
import s from './editor.module.css'

const columnOf = (actionType: string | undefined) =>
  actionType === 'PRICING_UPDATE' ? 'Base price' : actionType === 'INVENTORY_UPDATE' ? 'Stock' : actionType === 'STATUS_UPDATE' ? 'Status' : actionType ? runType(actionType) : 'Value'
const needsSource = (trigger: Trigger) => trigger === 'bulk_job_completed' || trigger === 'schedule_fired'

interface Props {
  form: RuleForm
  /** The rule as the API would store it now (trigger, conditions, actions). */
  body: { trigger: string; conditions: unknown; actions: unknown }
  live: boolean
  ruleId: string | null
  /** A press of the header's Try it. */
  tryTick: number
}

export function TryCard({ form, body, live, ruleId, tryTick }: Props) {
  const [sources, setSources] = useState<TrySource[] | null>(null)
  const [sourceId, setSourceId] = useState<string | null>(null)
  const [result, setResult] = useState<{ value: TryResult | null; error: string | null; key: string; at: number } | null>(null)
  const [busy, setBusy] = useState(false)
  const key = JSON.stringify({ ...body, sourceId })

  useEffect(() => {
    if (!needsSource(form.trigger)) { setSources([]); setSourceId(null); return }
    let alive = true
    setSources(null)
    void readTrySources(form.trigger).then((r) => {
      if (!alive) return
      const list = r.ok ? r.value : []
      setSources(list)
      setSourceId((was) => (list.some((x) => x.id === was) ? was : (list[0]?.id ?? null)))
    })
    return () => { alive = false }
  }, [form.trigger])

  const held = busy ? 'Trying…' : triggerHeld(form.trigger) ?? (needsSource(form.trigger) && !sourceId ? (sources?.length === 0 ? 'No finished bulk job to test against yet' : 'Pick what to test against') : null)
  const run = useCallback(async () => {
    if (held) return
    setBusy(true)
    const r = await tryRule({ ...body, sourceId })
    setBusy(false)
    setResult({ value: r.ok ? r.value : null, error: r.ok ? null : r.error, key, at: Date.now() })
  }, [held, body, sourceId, key])
  const runRef = useRef(run)
  runRef.current = run
  useEffect(() => { if (tryTick > 0) void runRef.current() }, [tryTick])

  const stale = !!result && result.key !== key
  const when = result ? 'Ran just now · changes nothing' : 'Changes nothing'

  return (
    <div className={s.aside}>
      <Card
        id="bsec-try"
        header="Try it"
        description={when}
        headerAction={<Button size="sm" heldReason={held} onClick={() => void run()}><FlaskConical size={13} aria-hidden /> Try it</Button>}
      >
        <div className={s.tryBody}>
          {needsSource(form.trigger) && (
            <Field label="Test against" hint={form.trigger === 'schedule_fired' ? 'One of the schedules that ran last' : 'One of the last bulk jobs that finished'}>
              {sources === null
                ? <Skeleton height={32} />
                : <Listbox
                    ariaLabel="Test against"
                    placeholder={sources.length ? 'Pick one' : 'Nothing has finished yet'}
                    value={sourceId ?? undefined}
                    onChange={setSourceId}
                    options={sources.map((x) => ({ value: x.id, label: sourceLabel(x) }))}
                  />}
            </Field>
          )}
          {!needsSource(form.trigger) && !result && <p className={s.hint}>{triggerHeld(form.trigger) ?? (form.trigger === 'bulk_jobs_failing' ? 'Tries the rule with the failed jobs of the last hour, also when there are few.' : 'Tries the rule as if it started now.')}</p>}
          {stale && <Banner tone="neutral">Ran before your changes — try it again to see the new result.</Banner>}
          {result?.error && <Banner tone="danger" title="Try it did not run">{result.error}</Banner>}
          {result?.value && !result.value.matched && <p className={s.hint}>The rule does not match this {form.trigger === 'schedule_fired' ? 'schedule' : form.trigger === 'bulk_jobs_failing' ? 'hour' : 'job'}: it would not run.</p>}
          {result?.value?.matched && result.value.steps.map((step, i) => <StepResult key={i} step={step} index={i} after={tryAfterWords(form, live)} />)}
          {result?.value?.matched && result.value.steps.length === 0 && <p className={s.hint}>The rule matches and has no action.</p>}
        </div>
      </Card>
      {ruleId && <LastRuns ruleId={ruleId} />}
    </div>
  )
}

function StepResult({ step, index, after }: { step: TryStep; index: number; after: string }) {
  const name = `Action ${index + 1}`
  if (step.error) return <Banner tone="warning" title={`${name} cannot be tried now`}>{step.error}</Banner>
  if (step.wouldPause != null) return <p className={s.hint}>{name}: would pause {step.wouldPause} {step.wouldPause === 1 ? 'schedule' : 'schedules'}.</p>
  if (step.affectedCount == null) return <p className={s.hint}>{name}: {stepKindOf(step.type as StepType).desc.toLowerCase()}.</p>
  const items = step.sampleItems ?? []
  if (step.affectedCount === 0) return <p className={s.hint}>{name}: no product matches, so it would change nothing.</p>
  return (
    <div className={s.tryStep}>
      <p className={s.tryLead}>{name}: would change {step.affectedCount.toLocaleString('en-GB')} {step.affectedCount === 1 ? 'product' : 'products'}:</p>
      <SummaryTable
        label={`${name}: what it would change`}
        columns={['Product', columnOf(step.actionType)]}
        rows={items.map((item) => ({
          id: item.id,
          cells: [
            <span key="p" className={s.product}><span className={s.mono}>{item.sku ?? '—'}</span>{item.name && <span className={s.productName}>{item.name}</span>}</span>,
            item.status === 'skipped'
              ? <span key="v" className={s.hint}>Left out{item.reason ? `: ${item.reason}` : ''}</span>
              : <ChangeValue key="v" compact hideLabels changes={[{ label: columnOf(step.actionType), from: valueText(item.currentValue), to: valueText(item.newValue) }]} />,
          ],
        }))}
      />
      <p className={s.hint}>
        Showing {items.length} of {step.affectedCount.toLocaleString('en-GB')}. {step.wouldWaitForApproval === false && step.changes && (step.changes.prices || step.changes.stock) ? after.replace('wait for approval', 'change at once') : after} Try it changes nothing.
      </p>
    </div>
  )
}

function LastRuns({ ruleId }: { ruleId: string }) {
  const [runs, setRuns] = useState<RunRow[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    let alive = true
    void readLastRuns(ruleId).then((r) => { if (!alive) return; if (r.ok) setRuns(r.value); else setError(r.error) })
    return () => { alive = false }
  }, [ruleId])
  return (
    <Card header="Last runs" headerAction={<Button asChild size="sm" variant="link" inline><Link href={`/bulk-operations/automation?tab=runs&rule=${encodeURIComponent(ruleId)}`}>This rule only</Link></Button>}>
      {error && <Banner tone="warning">{error}</Banner>}
      {!error && runs === null && <Skeleton height={64} />}
      {runs?.length === 0 && <p className={s.hint}>No runs yet.</p>}
      {runs && runs.length > 0 && (
        <ul className={s.runs} aria-label="Last runs of this rule">
          {runs.map((run) => {
            const r = runResult(run)
            return (
              <li key={run.id} className={s.run}>
                <span className={s.runWhen}>{agoWords(run.startedAt) ?? '—'}</span>
                <Pill tone={r.tone}>{r.words}</Pill>
                <span className={s.runText}>{r.waiting ? <Link href="/bulk-operations/automation?tab=approvals">{r.text}</Link> : r.text}</span>
              </li>
            )
          })}
        </ul>
      )}
      <p className={s.hint}><Button asChild size="sm" variant="link" inline><Link href="/bulk-operations/automation?tab=runs">All runs</Link></Button></p>
    </Card>
  )
}
