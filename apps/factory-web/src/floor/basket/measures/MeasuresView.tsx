'use client'

import { Ruler } from 'lucide-react'
import { FloorButton } from '@nexus/ui/floor'
import { useFloorWords } from '../../../lib/floor-words/FloorWords'
import { cmWordsOf } from '../design/model'
import { BASKET_NS } from '../parts'
import type { OpenedMeasures } from './api'
import './measures.css'

/** Closed, being asked for, not to be had now, or the measures themselves. */
export type MeasuresState = 'closed' | 'reading' | 'failed' | 'offline' | OpenedMeasures

/** One button; the numbers stand under it, and the same button puts them away. */
export function MeasuresView({ state, locale, onPress }: { readonly state: MeasuresState; readonly locale: string; readonly onPress: () => void }) {
  const fw = useFloorWords(BASKET_NS)
  const open = typeof state === 'string' ? null : state
  return (
    <section className="fw-bmeas">
      <FloorButton size="lg" variant={open ? 'secondary' : 'primary'} block icon={<Ruler />} aria-busy={state === 'reading'} aria-expanded={open !== null} onClick={onPress}>
        {fw(open ? 'measure.hide' : 'measure.show')}
      </FloorButton>
      {state === 'offline' || state === 'failed' ? <p role="alert">{fw(`measure.${state}`)}</p> : null}
      {open && !open.confirmed ? (
        <p className="fw-bmeas-open" role="status">
          {fw('measure.notConfirmed')}
        </p>
      ) : null}
      {open && open.measures.length === 0 ? <p role="status">{fw('design.measuresMissing')}</p> : null}
      {open && open.measures.length > 0 ? (
        <table className="fw-bmeas-table">
          <tbody>
            {open.measures.map((row) => (
              <tr key={row.code}>
                <th scope="row">{row.name === null ? fw('measure.height') : <bdi>{row.name}</bdi>}</th>
                <td>
                  <bdi>{`${cmWordsOf(row.value, locale)} ${row.unit}`.trim()}</bdi>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
    </section>
  )
}
