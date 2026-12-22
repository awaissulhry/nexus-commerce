'use client'

import { Minus, Plus } from 'lucide-react'
import { FloorButton } from '@nexus/ui/floor'
import { ReasonGrid, type ReasonTile } from '@nexus/ui/floor/ReasonGrid/index'
import { useReasonWords } from '../../../../lib/ds-words/reason-grid'
import { useFloorWords } from '../../../../lib/floor-words/FloorWords'
import { INTL_LOCALE } from '../../../../lib/i18n/locales'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import type { CountDraft, CountRow } from '../model'
import '../counts.css'

/** The counts of one basket: Good, Bad, Repair with − and +, then the reason tiles that are needed now. Draws; the window's host counts. */
export interface ReasonAsk {
  readonly id: 'whyBad' | 'whyRepair' | 'why'
  readonly tiles: readonly ReasonTile[]
  readonly value: string | null
}

export function CountsBody({ draft, notes, fixed = [], most, asks, onStep, onReason }: {
  readonly draft: CountDraft
  /** What stands under each word ("goes to Stitching", "you sent 12"). */
  readonly notes: Readonly<Record<CountRow, string>>
  /** Rows that follow the others: a number without − and +. */
  readonly fixed?: readonly CountRow[]
  /** The garments there are: + waits at the sum. */
  readonly most: number
  readonly asks: readonly ReasonAsk[]
  readonly onStep: (row: CountRow, by: 1 | -1) => void
  readonly onReason: (ask: ReasonAsk['id'], code: string) => void
}) {
  const t = useT('floor-counts')
  const fw = useFloorWords('floor-counts')
  const locale = useLocale()
  const words = useReasonWords()
  const total = draft.good + draft.bad + draft.repair
  return (
    <div className="fw-floor-stack">
      <ul className="fw-cnt" aria-label={t('rows')}>
        {(['good', 'bad', 'repair'] as const).map((row) => {
          const free = !fixed.includes(row)
          // A row beside a fixed Good takes from it; without one, the sum may not pass the garments there are.
          const full = fixed.includes('good') ? draft.good === 0 : total >= most
          return (
            <li key={row} className="fw-cnt-row" data-row={row}>
              <span className="fw-cnt-words">
                <span className="fw-cnt-word">{fw(`row.${row}`)}</span>
                <span className="fw-cnt-note">{notes[row]}</span>
              </span>
              {free ? <FloorButton size="lg" variant="secondary" className="fw-cnt-step" icon={<Minus />} aria-label={t('less', { what: t(`row.${row}`) })} heldReason={draft[row] === 0 ? t('atZero') : null} onClick={() => onStep(row, -1)} /> : null}
              <output className="fw-cnt-number" aria-label={t(`row.${row}`)} data-some={row !== 'good' && draft[row] > 0 ? true : undefined}>
                {draft[row]}
              </output>
              {free ? <FloorButton size="lg" variant="secondary" className="fw-cnt-step" icon={<Plus />} aria-label={t('more', { what: t(`row.${row}`) })} heldReason={full ? t('atMost', { count: most }) : null} onClick={() => onStep(row, 1)} /> : null}
            </li>
          )
        })}
      </ul>
      {asks.map((ask) => (
        <section key={ask.id} className="fw-floor-section" aria-labelledby={`fw-cnt-${ask.id}`}>
          <h3 id={`fw-cnt-${ask.id}`} className="fw-floor-subtitle">
            {fw(`ask.${ask.id}`)}
          </h3>
          <ReasonGrid label={t(`ask.${ask.id}`)} hideLabel reasons={ask.tiles} value={ask.value} onChange={(code) => onReason(ask.id, code)} words={words} locale={INTL_LOCALE[locale]} />
        </section>
      ))}
    </div>
  )
}
