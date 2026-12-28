'use client'

/**
 * What-if › 12-month plan: what must be ordered in each month, and whether that can work: "Achievable", or "At risk" with the reason. Read for today's
 * plan, or with the selected what-if in it (the address says which: `year=if`). A press on a month opens a window with its SKUs. Nothing is ordered
 * here.
 */
import { useState } from 'react'
import { Banner, Card, Modal, SummaryTable } from '@/design-system/components'
import { csvFileName, downloadCsv } from '@/design-system/grid'
import { Button, Pill, SegmentedControl, Skeleton } from '@/design-system/primitives'
import { usePolledList } from '@/lib/sync/use-polled-list'
import Link from '@/lib/workspaces/Link'
import { RefreshFailedBanner } from '../../_ui/AreaStates'
import { ReadError } from '../../_ui/ReadError'
import { withLock } from '../../../_shared/hidden/Hidden'
import { REPL_ROOT } from '../_lib/replRoutes'
import { PLAN_API } from './PlanClient'
import { dayWords, plural, readFailedWords } from './planWords'
import { madeWords } from './weeksModel'
import { STATE_TONE, STATE_WORDS, costMissing, costWords, isYearPlan, lineCost, lineRisk, madeFrom, monthCsv, monthWords, planVerdict, yearCsv, type PlanMonth, type YearPlan } from './yearPlanModel'
import s from './plan.module.css'

/** `fresh`: another word reads it again (the scenario was changed, somebody pressed Refresh); the server does not look at it. */
export const yearPlanUrl = (scenarioId: string | null, fresh = '') => `${PLAN_API}/year-plan?${new URLSearchParams({ ...(scenarioId ? { scenarioId } : {}), ...(fresh ? { fresh } : {}) })}`

export interface YearPlanCardProps {
  scenario: { id: string; name: string; updatedAt: string } | null
  /** With the what-if in it, or as it is today. */
  withScenario: boolean
  onWithScenario: (on: boolean) => void
  narrow: boolean
  /** How often Refresh was pressed. */
  tick: number
}

export function YearPlanCard({ scenario, withScenario, onWithScenario, narrow, tick }: YearPlanCardProps) {
  const asked = withScenario && scenario ? scenario.id : null
  const read = usePolledList<YearPlan>({ url: yearPlanUrl(asked, [asked ? scenario?.updatedAt : '', tick || ''].filter(Boolean).join('.')), intervalMs: 0, refreshOnFocus: false })
  // While another plan is read, the one of before must not stand under its name.
  const plan = isYearPlan(read.data) && (read.data.scenario?.id ?? null) === asked ? read.data : null
  const [open, setOpen] = useState<string | null>(null)
  const month = plan?.months.find(m => m.month === open) ?? null

  let body
  if (plan) {
    body = (
      <>
        {read.error && <RefreshFailedBanner thing="the 12-month plan" error={readFailedWords(read.error)} at={read.lastFetchedAt} onRetry={read.refetch} reading={read.loading} />}
        <p className={s.chartLine}>{planVerdict(plan)}</p>
        <SummaryTable
          label="What to order in each month"
          density="roomy"
          stackOnPhone
          columns={['Month', 'To order', 'Cost', 'State', 'Why']}
          align={[undefined, 'right', 'right', undefined, 'left']}
          widths={['15%', '16%', '17%', '14%', undefined]}
          rows={plan.months.map(m => ({
            id: m.month,
            cells: [
              m.lines.length
                ? <Button key="m" variant="link" size="sm" inline className={s.nameLink} aria-haspopup="dialog" onClick={() => setOpen(m.month)}>{monthWords(m.month)}</Button>
                : monthWords(m.month),
              <span key="u" className={s.num}>{m.toOrder.units ? `${m.toOrder.units.toLocaleString('en-GB')} pcs, ${plural(m.toOrder.skus, 'SKU', 'SKUs')}` : '—'}</span>,
              <span key="c" className={s.num}>{withLock(costWords(m.toOrder))}{costMissing(m.toOrder) && <span className="nds-summary-sub">{costMissing(m.toOrder)}</span>}</span>,
              <span key="s"><Pill tone={STATE_TONE[m.state]}>{STATE_WORDS[m.state]}</Pill></span>,
              m.reasons.length ? <span key="w" className={s.cellStack}>{m.reasons.map(r => <span key={r.kind}>{r.words}</span>)}</span> : <span key="w" className={s.cellSub}>{m.lines.length ? `Made from: ${madeFrom(m.made).toLowerCase()}` : ''}</span>,
            ],
          }))}
        />
        <p className={s.muted}>
          {madeWords(plan)} Costs are without VAT. A long holiday is known only for factories in China. {plan.skus ? '' : 'No SKU sells yet.'}
        </p>
      </>
    )
  } else if (isYearPlan(read.data) && read.data.gone) {
    body = <Banner tone="info" title="This what-if is not there any more">Somebody deleted it. Pick another one, or look at today&apos;s plan.</Banner>
  } else if (isYearPlan(read.data) && read.data.why) {
    body = <Banner tone="info" title="This what-if cannot be counted">{read.data.why}. Change it, or look at today&apos;s plan.</Banner>
  } else if (read.error) {
    body = <ReadError thing="the 12-month plan" error={readFailedWords(read.error)} shown={false} onRetry={read.refetch} reading={read.loading} />
  } else {
    body = <div className={s.skeleton} aria-busy="true" aria-label="Counting the 12 months">{[0, 1, 2, 3, 4, 5].map(i => <Skeleton key={i} height={28} />)}</div>
  }

  return (
    <Card padded>
      <div className={s.cardBody}>
        <div className={s.cardHead}>
          <div>
            <h3 className={s.cardTitle}>12-month plan</h3>
            <p className={s.muted}>What to order in each month so that nothing is sold out, by your <Button asChild variant="link" size="sm" inline><Link href={`${REPL_ROOT}/rules?tab=reorder`}>reorder settings</Link></Button>. Nexus orders nothing by itself here.</p>
          </div>
          <div className={s.row}>
            {scenario && (
              <SegmentedControl
                ariaLabel="Which plan"
                size="sm"
                value={withScenario ? 'if' : 'today'}
                onChange={v => { setOpen(null); onWithScenario(v === 'if') }}
                options={[{ value: 'today', label: "Today's plan" }, { value: 'if', label: narrow || scenario.name.length > 30 ? 'With the what-if' : `If ${scenario.name}` }]}
              />
            )}
            <Button size="sm" touch={narrow} heldReason={plan ? null : 'Reading…'} onClick={() => plan && downloadCsv(csvFileName('replenishment-12-month-plan', plan.scenario ? { suffix: plan.scenario.name } : {}), yearCsv(plan))}>Export CSV</Button>
          </div>
        </div>
        {body}
      </div>
      {month && <MonthWindow month={month} withName={plan?.scenario?.name ?? null} onClose={() => setOpen(null)} />}
    </Card>
  )
}

function MonthWindow({ month, withName, onClose }: { month: PlanMonth; withName: string | null; onClose: () => void }) {
  return (
    <Modal
      open
      size="lg"
      onClose={onClose}
      title={`${monthWords(month.month)}: ${plural(month.toOrder.skus, 'SKU', 'SKUs')} to order`}
      subtitle={`${withName ? `If ${withName}. ` : ''}What can go wrong stands first. A plan only: the orders are made in Suggestions.`}
      footer={(
        <>
          <Button onClick={() => downloadCsv(csvFileName('replenishment-plan-month', { suffix: month.month }), monthCsv(month))}>Export CSV</Button>
          <Button variant="primary" onClick={onClose}>Close</Button>
        </>
      )}
    >
      <div className={s.formStack}>
        <SummaryTable
          label={`SKUs to order in ${monthWords(month.month)}`}
          density="roomy"
          stackOnPhone
          columns={['SKU', 'Pieces', 'Order on', 'Comes on', 'Cost', 'What can go wrong']}
          align={[undefined, 'right', undefined, undefined, 'right', 'left']}
          widths={['30%', '9%', '11%', '11%', '12%', undefined]}
          rows={month.lines.map(l => ({
            id: l.productId,
            cells: [
              <span key="s" className={s.cellStack}><span className={s.mono}>{l.sku}</span>{l.supplierName && <span className={s.cellSub}>{l.supplierName}</span>}</span>,
              l.units.toLocaleString('en-GB'), dayWords(l.orderOn), dayWords(l.comesOn), withLock(lineCost(l)),
              l.risks.length ? <span key="r" className={s.bad}>{lineRisk(l)}</span> : '—',
            ],
          }))}
        />
        {month.moreLines > 0 && <p className={s.muted}>And {plural(month.moreLines, 'more SKU', 'more SKUs')} with less money in them.</p>}
      </div>
    </Modal>
  )
}
