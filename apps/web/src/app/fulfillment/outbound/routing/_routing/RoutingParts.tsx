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
import { memo } from 'react'
import { Warehouse as WarehouseIcon } from 'lucide-react'
import { Banner } from '@/design-system/components'
import { IdentityCell, NexusGrid, numericColumn, type ColDef, type ICellRendererParams } from '@/design-system/grid'
import { Tag } from '@/design-system/primitives'
import { TEST_WORDS, type Chip, type ScoreRow, type TestView } from './routingModel'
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

export const ScoreWarehouseCell = memo(function ScoreWarehouseCell({ data }: ICellRendererParams<ScoreRow>) {
  if (!data) return null
  return <span className={s.method}><span className="nds-cell-strong">{data.warehouse}</span>{data.chosen && <Tag tone="success">Ships from here</Tag>}</span>
})

/** The score table's columns (board O32cRoutingTest: the DS grid, Warehouse · Same country · Default warehouse · Total). */
export const SCORE_COLUMNS: ColDef<ScoreRow>[] = [
  { colId: 'warehouse', headerName: 'Warehouse', field: 'warehouse', cellRenderer: ScoreWarehouseCell, minWidth: 220, flex: 1 },
  { colId: 'same', headerName: 'Same country', field: 'same', width: 124, minWidth: 124, ...numericColumn },
  { colId: 'def', headerName: 'Default warehouse', field: 'def', width: 156, minWidth: 156, ...numericColumn },
  { colId: 'total', headerName: 'Total', field: 'total', width: 80, minWidth: 80, ...numericColumn },
]
const SCORE_ROW_ID = (p: { data: ScoreRow }) => p.data.id

export function TestResult({ view }: { view: TestView }) {
  return (
    <>
      <Banner tone={view.tone} title={view.title} icon={view.tone === 'success' ? <WarehouseIcon size={18} aria-hidden /> : undefined}>
        <span className={s.method}><Tag tone={view.method.tone}>{view.method.word}</Tag> {view.rule}</span>
      </Banner>
      {view.scored && (
        <>
          <div role="region" aria-label="Scores per warehouse" data-score-grid="">
            <NexusGrid<ScoreRow> plain rowData={view.scores} columnDefs={SCORE_COLUMNS} getRowId={SCORE_ROW_ID} />
          </div>
          <p className={s.p}>{TEST_WORDS.scoreNote}</p>
        </>
      )}
    </>
  )
}
