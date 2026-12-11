'use client'

/**
 * Outbound › Warehouse routing — the parts the page draws from its model (board O32WarehouseRouting, O32cRoutingTest).
 * No state and no fetch here: the markup test renders them on the server.
 *
 *   MatchesTags   a rule's channel / market / ship-to as tags, "Every order" when it sets none
 *   ShipsFrom     the warehouse code over its name (IdentityCell)
 *   MethodTag     how a logged decision was made (Log tab, board O32bRoutingLog)
 *   TestResult    the test's answer: "Ships from …", the way it was chosen and the rule; the scores when no rule matched
 */
import { Warehouse as WarehouseIcon } from 'lucide-react'
import { Banner, SummaryTable } from '@/design-system/components'
import { IdentityCell } from '@/design-system/grid'
import { Tag } from '@/design-system/primitives'
import { TEST_WORDS, type Chip, type TestView } from './routingModel'
import { logMethodOf } from './routingLogModel'
import s from './routing.module.css'

export function MatchesTags({ chips }: { chips: readonly Chip[] }) {
  return <span className={s.chips}>{chips.map((c) => <Tag key={c.word} tone={c.tone}>{c.word}</Tag>)}</span>
}

export function MethodTag({ method }: { method: string }) {
  const m = logMethodOf(method)
  return <Tag tone={m.tone}>{m.word}</Tag>
}

export function ShipsFrom({ code, name }: { code: string; name: string }) {
  return <IdentityCell noImage title={code} sub={<span>{name}</span>} />
}

export function TestResult({ view }: { view: TestView }) {
  return (
    <>
      <Banner tone={view.tone} title={view.title} icon={view.tone === 'success' ? <WarehouseIcon size={18} aria-hidden /> : undefined}>
        <span className={s.method}><Tag tone={view.method.tone}>{view.method.word}</Tag> {view.rule}</span>
      </Banner>
      {view.scored && (
        <>
          <SummaryTable
            label="Scores per warehouse"
            stackOnPhone
            columns={['Warehouse', 'Same country', 'Default warehouse', 'Total']}
            align={[undefined, 'right', 'right', 'right']}
            widths={['46%', undefined, undefined, undefined]}
            rows={view.scores.map((r) => ({ id: r.id, cells: [<span key="w" className={s.method}><b>{r.warehouse}</b>{r.chosen && <Tag tone="success">Ships from here</Tag>}</span>, String(r.same), String(r.def), String(r.total)] }))}
          />
          <p className={s.p}>{TEST_WORDS.scoreNote}</p>
        </>
      )}
    </>
  )
}
