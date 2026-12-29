'use client'

/**
 * What-if › Week by week: the stock and the money of each week, today's plan beside the what-if. A chart (stock, or money to pay) and the table with
 * the same numbers; its last row is exactly the totals of the result above. The weeks were counted with the run and stand in it.
 */
import { useState } from 'react'
import { Banner, Card, PerformanceGraph, SummaryTable } from '@/design-system/components'
import { csvFileName, downloadCsv } from '@/design-system/grid'
import { Button, SegmentedControl } from '@/design-system/primitives'
import { withLock } from '../../../_shared/hidden/Hidden'
import { addDays, plural } from './planWords'
import { madeWords, pastForecast, weekLines, weekPoints, weeksCsv, weeksMoneyHidden, weeksVerdict, type ScenarioWeeks, type WeekView } from './weeksModel'
import s from './plan.module.css'

const VIEWS = [{ value: 'stock', label: 'Stock' }, { value: 'money', label: 'Money to pay' }] as const

export function ScenarioWeeksCard({ name, weeks, narrow, heldReason, onRun }: { name: string; /** Null: the run is from before the weeks were counted. */ weeks: ScenarioWeeks | null; narrow: boolean; heldReason: string | null; onRun: () => void }) {
  const [wanted, setView] = useState<WeekView>('stock')
  if (!weeks) {
    return (
      <Card header="Week by week" description={`Stock and money of each week · ${name}`}>
        <Banner tone="info" title="This run has no weeks yet" action={<Button size="sm" touch={narrow} heldReason={heldReason} onClick={onRun}>Run again</Button>}>It was made before Nexus counted them. Run it again to see the stock and the money of each week.</Banner>
      </Card>
    )
  }
  const hidden = weeksMoneyHidden(weeks), view = hidden ? 'stock' : wanted, stock = view === 'stock'
  const words = (n: number) => (stock ? plural(n, 'piece', 'pieces') : `€${n.toLocaleString('en-GB')}`)
  const last = weeks.weeks[weeks.weeks.length - 1].weekStart
  const line = (key: 'today' | 'whatIf', label: string, color: string) => ({ key, label, color, axis: 'left' as const, shape: stock ? 'line' as const : 'bar' as const, format: words })
  return (
    <Card padded>
      <div className={s.cardBody}>
        <div className={s.cardHead}>
          <div>
            <h3 className={s.cardTitle}>Week by week · {name}</h3>
            <p className={s.muted}>{plural(weeks.skus, 'SKU', 'SKUs')} of this run, {weeks.weeks.length} weeks. Where two numbers stand: today&apos;s plan → the what-if.</p>
          </div>
          <div className={s.row}>
            {!hidden && <SegmentedControl ariaLabel="What the chart shows" size="sm" value={view} onChange={v => setView(v as WeekView)} options={VIEWS.map(v => ({ ...v }))} />}
            <Button size="sm" touch={narrow} onClick={() => downloadCsv(csvFileName('replenishment-scenario-weeks', { suffix: name }), weeksCsv(weeks))}>Export CSV</Button>
          </div>
        </div>
        <PerformanceGraph
          data={weekPoints(weeks, view)}
          xKey="week"
          height={narrow ? 180 : 220}
          left={line('today', "Today's plan", 'var(--nds-viz-cat-1)')}
          right={line('whatIf', `If ${name}`, 'var(--nds-viz-cat-2)')}
        />
        <p className={s.chartLine}>{weeksVerdict(weeks)}</p>
        <SummaryTable
          label={`Week by week: ${name}`}
          density="roomy"
          stackOnPhone
          columns={['Week of', 'Stock at week end', 'New order comes', 'SKUs sold out', 'To pay']}
          align={[undefined, 'right', 'right', 'right', 'right']}
          widths={['20%', '21%', '20%', '17%', undefined]}
          rows={weekLines(weeks).map(r => ({
            id: r.id, tone: r.tone,
            cells: [r.week, <span key="s" className={s.num}>{r.stock}</span>, <span key="g" className={s.num}>{r.goods}</span>, <span key="o" className={r.worse ? s.bad : s.num}>{r.soldOut}</span>, <span key="p" className={s.num}>{withLock(r.pay)}</span>],
          }))}
        />
        <p className={s.muted}>
          The order is made today. Its goods come after the lead time, and it is paid by the terms of the supplier, as on Cash flow. &quot;Together&quot; is the result above.
          {pastForecast(addDays(last, 6), weeks.made) ? ` ${madeWords(weeks.made)}` : ''}
        </p>
      </div>
    </Card>
  )
}
