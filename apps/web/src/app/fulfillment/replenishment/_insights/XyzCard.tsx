'use client'

/**
 * Insights › ABC × XYZ: how much a SKU earns (A, B, C) beside how steady it sells (X, Y, Z). Nine cells with their number of SKUs;
 * a press on a cell shows only its SKUs in the order sizes below (`?class=AX,AY`). The rule stands under the table.
 */
import { Card, SummaryTable, useNarrow } from '@/design-system/components'
import { FilterChip, Skeleton } from '@/design-system/primitives'
import { ReadError } from '../../_ui/ReadError'
import { readFailedWords } from '../_plan/planWords'
import { ABC_MEANING, XYZ_CLASSES, XYZ_WORDS, cellWords, xyzMatrix, xyzRule, type SteadinessAnswer, type XyzCell } from './insightsModel'
import s from '../_health/health.module.css'

export function XyzCard({ body, error, reading, onRetry, picked, onPick }: {
  body: SteadinessAnswer | null
  error: string | null
  reading: boolean
  onRetry: () => void
  picked: readonly XyzCell[]
  onPick: (cells: XyzCell[]) => void
}) {
  const narrow = useNarrow()
  const matrix = body && Array.isArray(body.items) ? xyzMatrix(body) : null
  const toggle = (c: XyzCell) => onPick(picked.includes(c) ? picked.filter(x => x !== c) : [...picked, c])
  return (
    <Card padded header="ABC × XYZ · how steady it sells" description="A × X earns much and sells evenly: order it often, with little safety stock. C × Z earns little and sells now and then: think before you order. Press a cell to see its SKUs in the order sizes below.">
      {!matrix
        ? error
          ? <ReadError thing="how steady the SKUs sell" error={readFailedWords(error)} shown={false} onRetry={onRetry} reading={reading} />
          : <div className={s.skeleton} aria-busy="true" aria-label="Reading how steady the SKUs sell">{[0, 1, 2, 3].map(i => <Skeleton key={i} height={28} />)}</div>
        : (
          <div className={s.cardBody}>
            <SummaryTable
              label="SKUs by ABC class and by how steady they sell"
              density="roomy"
              columns={['', ...XYZ_CLASSES.map(x => `${x} · ${XYZ_WORDS[x]}`)]}
              align={['left', 'left', 'left', 'left']}
              widths={narrow ? ['16%', '28%', '28%', '28%'] : ['34%', '22%', '22%', '22%']}
              rows={(['A', 'B', 'C'] as const).map(a => ({
                id: a,
                cells: [
                  <span key="a" className={s.cellStack}><b>{a}</b>{!narrow && <span className={s.cellSub}>{ABC_MEANING[a]}</span>}</span>,
                  ...XYZ_CLASSES.map(x => {
                    const c = `${a}${x}` as XyzCell, n = matrix.counts[c]
                    return <FilterChip key={c} pressed={picked.includes(c)} disabled={!n && !picked.includes(c)} aria-label={`${cellWords(c)}: ${n} ${n === 1 ? 'SKU' : 'SKUs'}`} onClick={() => toggle(c)}>{n.toLocaleString('en-GB')}{narrow ? '' : n === 1 ? ' SKU' : ' SKUs'}</FilterChip>
                  }),
                ],
              }))}
            />
            <p className={s.muted}>{xyzRule(body!)} {matrix.rest}</p>
          </div>
        )}
    </Card>
  )
}
