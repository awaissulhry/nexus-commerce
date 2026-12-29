'use client'

import { useState } from 'react'
import { Field } from '@nexus/ui/components'
import { Input, Select } from '@nexus/ui/primitives'
import type { LeatherFacts } from '@nexus/factory-domain/product/materials/contracts'
import type { Tannage } from '@nexus/factory-domain/product/materials/rules'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import '../quick.css'
import { KNOWN_ANIMALS, leatherPicks, thicknessKey, type LeatherAnswers } from '../model'

const OTHER = '*'

/** The four facts of a leather, each a pick: what the library's leathers use stands first, nothing is chosen beforehand, "Another…" is typed. View only. */
export function LeatherPicks({ answers, facts, onAnswers }: { readonly answers: LeatherAnswers; readonly facts: LeatherFacts; readonly onAnswers: (answers: LeatherAnswers) => void }) {
  const t = useT('products')
  /** Which facts are typed instead of picked. */
  const [typed, setTyped] = useState<{ readonly animal?: true; readonly grade?: true; readonly thickness?: true }>({})
  const picks = leatherPicks(facts)
  const figure = new Intl.NumberFormat(useLocale(), { minimumFractionDigits: 1, maximumFractionDigits: 2 })
  const animal = (value: string): string => ((KNOWN_ANIMALS as readonly string[]).includes(value) ? t(`bom.new.animal.${value}`) : value)
  const first = (
    <option value="" disabled>
      {t('bom.new.choose')}
    </option>
  )
  const other = <option value={OTHER}>{t('bom.new.other')}</option>
  return (
    <div className="fw-mq-grid">
      <div className="fw-mq-pick">
        <Field label={t('bom.new.leather.animal')}>
          <Select
            value={typed.animal ? OTHER : answers.animal}
            onChange={({ target: { value } }) => {
              setTyped({ ...typed, animal: value === OTHER ? true : undefined })
              onAnswers({ ...answers, animal: value === OTHER ? '' : value })
            }}
          >
            {first}
            {picks.animals.map((value) => (
              <option key={value} value={value}>
                {animal(value)}
              </option>
            ))}
            {other}
          </Select>
        </Field>
        {typed.animal ? <Input autoFocus value={answers.animal} maxLength={60} aria-label={t('bom.new.leather.animal')} onChange={(event) => onAnswers({ ...answers, animal: event.target.value })} /> : null}
      </div>
      <Field label={t('bom.new.leather.tannage')}>
        <Select value={answers.tannage ?? ''} onChange={(event) => onAnswers({ ...answers, tannage: event.target.value as Tannage })}>
          {first}
          {picks.tannages.map((value) => (
            <option key={value} value={value}>
              {t(`bom.new.tannage.${value}`)}
            </option>
          ))}
        </Select>
      </Field>
      <div className="fw-mq-pick">
        <Field label={t('bom.new.leather.grade')} hint={t('bom.new.leather.gradeHint')}>
          <Select
            value={typed.grade ? OTHER : answers.grade}
            onChange={({ target: { value } }) => {
              setTyped({ ...typed, grade: value === OTHER ? true : undefined })
              onAnswers({ ...answers, grade: value === OTHER ? '' : value })
            }}
          >
            {first}
            {picks.grades.map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
            {other}
          </Select>
        </Field>
        {typed.grade ? <Input autoFocus value={answers.grade} maxLength={40} aria-label={t('bom.new.leather.grade')} onChange={(event) => onAnswers({ ...answers, grade: event.target.value })} /> : null}
      </div>
      <div className="fw-mq-pick">
        <Field label={t('bom.new.leather.thickness')}>
          <Select
            value={typed.thickness ? OTHER : answers.min && answers.max ? thicknessKey(answers.min, answers.max) : ''}
            onChange={({ target: { value } }) => {
              setTyped({ ...typed, thickness: value === OTHER ? true : undefined })
              const range = picks.thicknesses.find((entry) => entry.key === value)
              onAnswers({ ...answers, min: range?.min ?? '', max: range?.max ?? '' })
            }}
          >
            {first}
            {picks.thicknesses.map((range) => (
              <option key={range.key} value={range.key}>
                {t('bom.new.leather.range', { min: figure.format(Number(range.min)), max: figure.format(Number(range.max)) })}
              </option>
            ))}
            {other}
          </Select>
        </Field>
        {typed.thickness ? (
            <div className="fw-mq-two">
              <Input autoFocus inputMode="decimal" value={answers.min} maxLength={6} suffix="mm" aria-label={t('bom.new.leather.from')} placeholder={t('bom.new.leather.from')} onChange={(event) => onAnswers({ ...answers, min: event.target.value })} />
              <Input inputMode="decimal" value={answers.max} maxLength={6} suffix="mm" aria-label={t('bom.new.leather.to')} placeholder={t('bom.new.leather.to')} onChange={(event) => onAnswers({ ...answers, max: event.target.value })} />
            </div>
          ) : null}
      </div>
    </div>
  )
}
