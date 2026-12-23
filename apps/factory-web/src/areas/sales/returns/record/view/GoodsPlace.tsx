'use client'

import { useId } from 'react'
import Link from 'next/link'
import { Field } from '@nexus/ui/components'
import { Select } from '@nexus/ui/primitives'
import { STOCK_OUTCOMES } from '@nexus/factory-domain/sales/returns/rules'
import type { ReturnLine } from '../../api'
import { EMPTY_DECISION, outcomeOf } from '../../model'
import type { RmaActions, RmaModel } from '../../view-model'
import { useWords } from '../../view/parts'

/**
 * Under a decision that puts the goods into stock: which place of the site they go to. One place, and known: nothing is asked (the effect
 * names it). Several, or none known yet: a list; second quality is asked once, then the last place stands. The site has no such place: said,
 * with the door to where places are made.
 */
export function GoodsPlace({ line, model, actions }: { line: ReturnLine; model: RmaModel; actions?: RmaActions }) {
  const t = useWords()
  const id = useId()
  const draft = model.decisions[line.id] ?? EMPTY_DECISION
  const outcome = outcomeOf(draft, line)
  const preview = model.decisionPreview?.lines.find((entry) => entry.lineId === line.id)
  if (line.disposition !== null || !outcome || !STOCK_OUTCOMES.includes(outcome) || preview?.goodsOutcome !== outcome || !preview.places) return null
  if (preview.places.length === 0)
    return preview.place ? null : (
      <p>
        {t(`decide.noPlace.${outcome}`)}{' '}
        <Link className="fw-q-link" href={`${model.prefix}/warehouse/locations`}>
          {t('decide.toPlaces')}
        </Link>
      </p>
    )
  if (preview.place && preview.places.length === 1) return null
  return (
    <Field label={t('decide.place')} hint={outcome === 'SECOND_QUALITY' ? t('decide.placeHint') : undefined} required htmlFor={id}>
      <Select id={id} value={draft.places?.[outcome] ?? preview.place?.id ?? ''} onChange={(event) => actions?.onDecision?.(line.id, { places: { ...draft.places, [outcome]: event.target.value } })}>
        <option value="">{t('decide.pickPlace')}</option>
        {preview.places.map((place) => (
          <option key={place.id} value={place.id}>
            {place.name === place.code ? place.code : `${place.code} · ${place.name}`}
          </option>
        ))}
      </Select>
    </Field>
  )
}
