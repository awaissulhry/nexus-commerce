'use client'

/**
 * Cash flow › Open-to-buy: a buying budget for each month, and what is left of it: budget − ordered − on drafts − planned. "Planned" is the 12-month
 * plan of What-if (the same read), "Ordered" are the orders made in that month. Over the budget is told; it stops no order. Only for who may see
 * costs; changed by who may run Replenishment.
 */
import { useCallback, useRef, useState } from 'react'
import { Banner, Card, Field, Modal, SummaryTable, useToast } from '@/design-system/components'
import { csvFileName, downloadCsv } from '@/design-system/grid'
import { Button, Input, Pill, Skeleton } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import { usePolledList } from '@/lib/sync/use-polled-list'
import type { InvalidationType } from '@/lib/sync/invalidation-channel'
import { ConflictBanner, RefreshFailedBanner } from '../../_ui/AreaStates'
import { ReadError } from '../../_ui/ReadError'
import type { PlanContext } from './PlanClient'
import { PLAN_API } from './PlanClient'
import { yearPlanUrl } from './YearPlanCard'
import { answerError, conflictOf, euros, plural, readFailedWords } from './planWords'
import { madeWords } from './weeksModel'
import { orDash } from './cashFlowModel'
import {
  BUDGET_TONE, BUDGET_WORDS, budgetBody, budgetCsv, budgetErrors, budgetForm, budgetMissing, budgetRows, budgetVerdict, isYearPlan, leftWords, monthWords, sameForAll,
  type BudgetForm, type BudgetRow, type YearPlan,
} from './yearPlanModel'
import s from './plan.module.css'

const PO_TYPES: InvalidationType[] = ['po.created', 'po.updated', 'po.transitioned', 'po.deleted']

export function OpenToBuyCard({ ctx, tick }: { ctx: PlanContext; /** How often Refresh was pressed. */ tick: number }) {
  const { toast } = useToast()
  const read = usePolledList<YearPlan>({ url: yearPlanUrl(null, tick ? String(tick) : ''), intervalMs: 0, refreshOnFocus: false, invalidationTypes: PO_TYPES })
  const plan = isYearPlan(read.data) ? read.data : null, rows = plan ? budgetRows(plan) : null
  const [form, setForm] = useState<BudgetForm | null>(null)
  /** The numbers the open form started from: a save says them, so a change of somebody else is never overwritten. */
  const from = useRef<BudgetRow[]>([])
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [conflict, setConflict] = useState<string | null>(null)
  const busy = useRef(false)

  const open = () => { if (!rows) return; from.current = rows; setError(null); setForm(budgetForm(rows)) }
  const save = useCallback(async () => {
    if (!form || busy.current) return
    if (Object.keys(budgetErrors(form)).length) { setError('Look at the red fields first.'); return }
    const body = budgetBody(form, from.current)
    if (!body.months.length) { setForm(null); return }
    busy.current = true
    setSaving(true)
    setError(null)
    try {
      const res = await fetch(`${getBackendUrl()}${PLAN_API}/buying-budget`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const answer = await res.json().catch(() => null)
      const stale = conflictOf(res.status, answer)
      if (stale) { setForm(null); setConflict(stale.sentence); read.refetch(); return }
      if (!res.ok) { setError(answerError(answer, res.status)); return }
      setForm(null)
      setConflict(null)
      toast(`The budget of ${plural(body.months.length, 'month', 'months')} is saved.`, 'success')
      read.refetch()
    } catch {
      setError('Not sure if it was saved: Nexus did not answer. Press Save again: the same numbers are saved once.')
    } finally {
      busy.current = false
      setSaving(false)
    }
  }, [form, read, toast])

  // The server kept the amounts back: a person who may not see costs has no use for this card.
  if (plan && !rows) return null
  const missing = plan && rows ? budgetMissing(plan, rows) : null

  return (
    <Card padded>
      <div className={s.cardBody}>
        <div className={s.cardHead}>
          <div>
            <h3 className={s.cardTitle}>Open-to-buy</h3>
            <p className={s.muted}>What you want to spend on orders to suppliers in a month, and what is left. Without VAT. It stops no order.</p>
          </div>
          <div className={s.row}>
            <Button size="sm" touch={ctx.narrow} heldReason={rows ? null : 'Reading…'} onClick={() => rows && downloadCsv(csvFileName('replenishment-open-to-buy', {}), budgetCsv(rows))}>Export CSV</Button>
            <Button size="sm" touch={ctx.narrow} heldReason={ctx.heldReason ?? (rows ? null : 'Reading…')} onClick={open}>{rows?.some(r => r.budgetCents !== null) ? 'Change budgets…' : 'Set budgets…'}</Button>
          </div>
        </div>
        {conflict && <ConflictBanner sentence={conflict} onReload={() => { setConflict(null); read.refetch() }} reading={read.loading} />}
        {plan && read.error && <RefreshFailedBanner thing="the budgets" error={readFailedWords(read.error)} at={read.lastFetchedAt} onRetry={read.refetch} reading={read.loading} />}
        {rows && plan ? (
          <>
            <p className={s.chartLine}>{budgetVerdict(rows)}</p>
            <SummaryTable
              label="Budget, ordered, planned and left for each month"
              density="roomy"
              stackOnPhone
              columns={['Orders made in', 'Budget', 'Ordered', 'On drafts', 'Planned', 'Left', 'State']}
              align={[undefined, 'right', 'right', 'right', 'right', 'right', 'left']}
              widths={['17%', '13%', '13%', '13%', '13%', '15%', undefined]}
              rows={rows.map(r => ({
                id: r.month,
                cells: [
                  monthWords(r.month), <span key="b" className={s.num}>{r.budgetCents === null ? '—' : euros(r.budgetCents)}</span>,
                  <span key="o" className={s.num} title={r.orders ? plural(r.orders, 'order', 'orders') : undefined}>{orDash(r.orderedCents)}</span>,
                  <span key="d" className={s.num} title={r.drafts ? plural(r.drafts, 'draft', 'drafts') : undefined}>{orDash(r.draftCents)}</span>,
                  <span key="p" className={s.num}>{orDash(r.plannedCents)}</span>,
                  <strong key="l" className={s.num}>{leftWords(r)}</strong>, <span key="s"><Pill tone={BUDGET_TONE[r.state]}>{BUDGET_WORDS[r.state]}</Pill></span>,
                ],
              }))}
            />
            {missing && <Banner tone="warning" title={missing} />}
            <p className={s.muted}>Planned: what the 12-month plan of What-if still orders in the month. {madeWords(plan)}</p>
          </>
        ) : read.error
          ? <ReadError thing="the budgets" error={readFailedWords(read.error)} shown={false} onRetry={read.refetch} reading={read.loading} />
          : <div className={s.skeleton} aria-busy="true" aria-label="Reading the budgets">{[0, 1, 2, 3].map(i => <Skeleton key={i} height={28} />)}</div>}
      </div>
      {form && <BudgetModal form={form} rows={from.current} busy={saving} error={error} onChange={setForm} onClose={() => setForm(null)} onSave={() => void save()} />}
    </Card>
  )
}

interface BudgetModalProps { form: BudgetForm; rows: BudgetRow[]; busy: boolean; error: string | null; onChange: (f: BudgetForm) => void; onClose: () => void; onSave: () => void }
function BudgetModal({ form, rows, busy, error, onChange, onClose, onSave }: BudgetModalProps) {
  const errors = budgetErrors(form), first = rows[0].month
  return (
    <Modal
      open
      size="lg"
      busy={busy}
      onClose={onClose}
      title="Buying budget for each month"
      subtitle="Whole euros without VAT, for the whole business. Empty means no budget. Over the budget is told; no order is stopped."
      footer={(
        <div className={s.footerSplit}>
          <Button heldReason={form[first]?.trim() && !errors[first] ? null : `Type a budget for ${monthWords(first)} first`} onClick={() => onChange(sameForAll(form, rows))}>Same for all months</Button>
          <span className={s.actions}>
            <Button onClick={onClose}>Cancel</Button>
            <Button variant="primary" heldReason={busy ? 'Saving…' : null} onClick={onSave}>Save</Button>
          </span>
        </div>
      )}
    >
      <div className={s.formStack}>
        <div className={s.formGrid}>
          {rows.map(r => (
            <Field key={r.month} label={monthWords(r.month)} error={errors[r.month]} hint={r.plannedCents + r.orderedCents + r.draftCents > 0 ? `Ordered and planned: ${euros(r.orderedCents + r.draftCents + r.plannedCents)}` : undefined} htmlFor={`budget-${r.month}`}>
              <Input id={`budget-${r.month}`} inputMode="numeric" prefix="€" value={form[r.month] ?? ''} onChange={e => onChange({ ...form, [r.month]: e.target.value })} onKeyDown={e => { if (e.key === 'Enter') onSave() }} />
            </Field>
          ))}
        </div>
        {error && <p className={s.bad} role="alert">{error}</p>}
      </div>
    </Modal>
  )
}
