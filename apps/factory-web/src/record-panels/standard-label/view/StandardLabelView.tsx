'use client'

import Link from 'next/link'
import { Tag } from 'lucide-react'
import { Button, Checkbox, Spinner } from '@nexus/ui/primitives'
import { countryName } from '../../../lib/countries'
import { useLocale, useT } from '../../../lib/i18n/provider'
import { languageName } from '../../../lib/language-name'
import type { LabelPlan } from '../api'
import { STANDARD_LABEL_NS, type AskLine } from '../model'
import './standard-label.css'

export interface StandardLabelModel {
  /** This reader keeps the labels; else the line says who does. */
  readonly may: boolean
  readonly busy: boolean
  /** Why it cannot be made (`problem.<key>`); empty: nothing is missing on the label itself. */
  readonly problems: readonly string[]
  /** The label's own page, where it is finished by hand. */
  readonly href: string
  /** The languages it prints, and why; null: not read. */
  readonly languages?: LabelPlan['languages'] | null
  /** The languages of the law of the destination that the person added. */
  readonly extra?: ReadonlySet<string>
  /** What its print and its release will ask beside the label. */
  readonly asks?: readonly AskLine[]
  /** How many products this press makes a label for. */
  readonly products?: number
  readonly fillFailed?: boolean
}

/** What the label prints and asks, then the one button. View only. */
export function StandardLabelView({ model, onMake, onFill, onExtra }: { readonly model: StandardLabelModel; readonly onMake: () => void; readonly onFill?: (scaleId: string) => void; readonly onExtra?: (language: string, on: boolean) => void }) {
  const t = useT(STANDARD_LABEL_NS)
  const locale = useLocale()
  if (!model.may) return <span className="fw-stdlabel-why">{t('who')}</span>
  const list = (names: readonly string[]) => new Intl.ListFormat(locale, { type: 'conjunction' }).format(names)
  const spoken = (codes: readonly string[]) => list(codes.map((code) => languageName(code, locale)))
  const { languages, asks = [], extra = new Set<string>(), products = 1 } = model
  const factsOf = ({ facts }: AskLine) => ({ sizes: list(facts.sizes ?? []), languages: spoken(facts.languages ?? []), site: facts.site ?? '', printer: facts.printer ?? '', holds: facts.holds ?? '', label: facts.label ?? '' })
  return (
    <span className="fw-stdlabel">
      {languages ? (
        <span className="fw-stdlabel-why">
          {[t('prints', { languages: spoken([...languages.print, ...languages.law.map((one) => one.language).filter((language) => extra.has(language))]) }), ...languages.added.map((one) => t(one.country ? 'added' : 'addedReader', { language: languageName(one.language, locale), country: one.country ? countryName(one.country, locale) : '' }))].join(' ')}
        </span>
      ) : null}
      {(languages?.law ?? []).map(({ language, country }) => (
        <span key={language} className="fw-stdlabel-why">
          {t('law', { language: languageName(language, locale), country: country ? countryName(country, locale) : '' })}
          <Checkbox label={t('lawTick', { language: languageName(language, locale) })} checked={extra.has(language)} disabled={model.busy} onChange={() => onExtra?.(language, !extra.has(language))} />
        </span>
      ))}
      {asks.length > 0 ? (
        <span className="fw-stdlabel-why">
          {asks.some((ask) => ask.stops) ? t('asksTitle') : null}
          <ul className="fw-stdlabel-asks">
            {asks.map((ask) => (
              <li key={ask.id}>
                {t(`ask.${ask.key}`, factsOf(ask))}{' '}
                {ask.act?.href ? (
                  <Link className="fw-q-link" href={ask.act.href}>
                    {t(`do.${ask.act.do}`)}
                  </Link>
                ) : ask.act?.fill ? (
                  <Button size="sm" heldReason={model.busy ? t('busy') : null} onClick={() => onFill?.(ask.act!.fill!)}>
                    {t(`do.${ask.act.do}`)}
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        </span>
      ) : null}
      {model.fillFailed ? (
        <span role="alert" className="fw-stdlabel-why">
          {t('fillFailed')}
        </span>
      ) : null}
      <Button size="sm" heldReason={model.busy ? t('busy') : null} onClick={onMake}>
        {model.busy ? <Spinner size={14} /> : <Tag size={14} aria-hidden />} {products > 1 ? t('actMany', { count: products }) : t('act')}
      </Button>
      {model.problems.length > 0 ? (
        <span role="alert" className="fw-stdlabel-why">
          {[t('problem.intro'), ...model.problems.map((key) => t(`problem.${key}`))].join(' ')}{' '}
          <Link className="fw-q-link" href={model.href}>
            {t('open')}
          </Link>
        </span>
      ) : null}
    </span>
  )
}
