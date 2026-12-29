'use client'

import type { ReactNode } from 'react'
import Link from 'next/link'
import { Tag } from 'lucide-react'
import { Button, Checkbox, Spinner } from '@nexus/ui/primitives'
import { countryName } from '../../../lib/countries'
import { useLocale, useT } from '../../../lib/i18n/provider'
import { languageName } from '../../../lib/language-name'
import type { LabelPlan } from '../api'
import { STANDARD_LABEL_NS, type AskLine } from '../model'
import './standard-label.css'
import '../../../areas/quality/_shared/quality.css'

export interface StandardLabelModel {
  /** This reader keeps the labels; else the line says who does. */
  readonly may: boolean
  readonly busy: boolean
  /** Why it cannot be made (`problem.<key>`); empty: nothing is missing on the label itself. */
  readonly problems: readonly string[]
  /** Where what is missing is typed: the maker's own data, else the label's page, where it is finished by hand. */
  readonly door: { readonly key: string; readonly href: string }
  /** The languages it prints, and why; null: not read. */
  readonly languages?: LabelPlan['languages'] | null
  /** The languages of the law of the destination that the person added. */
  readonly extra?: ReadonlySet<string>
  /** What its print and its release will ask beside the label. */
  readonly asks?: readonly AskLine[]
  /** How many products this press makes a label for. */
  readonly products?: number
  readonly fillFailed?: boolean
  /** The sentence of the page's own list: everything is a line of that list. Left out: a panel of its own. */
  readonly line?: ReactNode
}

/** What the label prints and asks, then the one button. View only. */
export function StandardLabelView({ model, onMake, onFill, onExtra }: { readonly model: StandardLabelModel; readonly onMake: () => void; readonly onFill?: (scaleId: string) => void; readonly onExtra?: (language: string, on: boolean) => void }) {
  const t = useT(STANDARD_LABEL_NS)
  const locale = useLocale()
  const { languages, asks = [], extra = new Set<string>(), products = 1, line } = model
  const why = <span className="fw-stdlabel-why">{t('who')}</span>
  if (!model.may) return line === undefined ? why : <Line>{line}{why}</Line>
  const list = (names: readonly string[]) => new Intl.ListFormat(locale, { type: 'conjunction' }).format(names)
  const spoken = (codes: readonly string[]) => list(codes.map((code) => languageName(code, locale)))
  const factsOf = ({ facts }: AskLine) => ({ parts: list((facts.parts ?? []).map((part) => t(`part.${part}`))), sizes: list(facts.sizes ?? []), languages: spoken(facts.languages ?? []), site: facts.site ?? '', printer: facts.printer ?? '', holds: facts.holds ?? '', label: facts.label ?? '' })
  const speaks = (
    <>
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
    </>
  )
  const make = (
    <Button size="sm" heldReason={model.busy ? t('busy') : null} onClick={onMake}>
      {model.busy ? <Spinner size={14} /> : <Tag size={14} aria-hidden />} {products > 1 ? t('actMany', { count: products }) : t('act')}
    </Button>
  )
  const stopped =
    model.problems.length > 0 ? (
      <span role="alert" className="fw-stdlabel-why">
        {[t('problem.intro'), ...model.problems.map((key) => t(`problem.${key}`))].join(' ')}{' '}
        <Link className="fw-q-link" href={model.door.href}>
          {t(model.door.key)}
        </Link>
      </span>
    ) : null
  const notFilled = model.fillFailed ? (
    <span role="alert" className="fw-stdlabel-why">
      {t('fillFailed')}
    </span>
  ) : null
  const fill = (ask: AskLine) => (
    <Button size="sm" heldReason={model.busy ? t('busy') : null} onClick={() => onFill?.(ask.act!.fill!)}>
      {t(`do.${ask.act!.do}`)}
    </Button>
  )

  if (line !== undefined)
    return (
      <>
        <Line act={make}>
          {line}
          {speaks}
          {stopped}
        </Line>
        {asks.map((ask) => (
          <Line
            key={ask.id}
            act={
              ask.act?.href ? (
                <Button size="sm" asChild>
                  <Link href={ask.act.href}>{t(`do.${ask.act.do}`)}</Link>
                </Button>
              ) : ask.act?.fill ? (
                fill(ask)
              ) : null
            }
          >
            <span>{t(`ask.${ask.key}`, factsOf(ask))}</span>
            {ask.act?.fill ? notFilled : null}
          </Line>
        ))}
      </>
    )
  return (
    <span className="fw-stdlabel">
      {speaks}
      {asks.length > 0 ? (
        <span className="fw-stdlabel-why">
          {t('asksTitle')}
          <ul className="fw-stdlabel-asks">
            {asks.map((ask) => (
              <li key={ask.id}>
                {t(`ask.${ask.key}`, factsOf(ask))}{' '}
                {ask.act?.href ? (
                  <Link className="fw-q-link" href={ask.act.href}>
                    {t(`do.${ask.act.do}`)}
                  </Link>
                ) : ask.act?.fill ? (
                  fill(ask)
                ) : null}
              </li>
            ))}
          </ul>
        </span>
      ) : null}
      {notFilled}
      {make}
      {stopped}
    </span>
  )
}

/** One line of the page's list: what is missing, and its one button. */
function Line({ act = null, children }: { readonly act?: ReactNode; readonly children: ReactNode }) {
  return (
    <li className="fw-stdlabel-line">
      <span className="fw-stdlabel-said">{children}</span>
      {act}
    </li>
  )
}
