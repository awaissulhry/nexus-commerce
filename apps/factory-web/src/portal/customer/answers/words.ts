'use client'

import { useMemo } from 'react'
import type { Locale } from '../../../lib/i18n/locales'
import { useLocale, useT } from '../../../lib/i18n/provider'
import { orderNoOf, type Ask } from './model'
import { NS } from './model'

export interface AnswerWords {
  readonly t: (key: string, params?: Readonly<Record<string, string | number>>) => string
  readonly locale: Locale
  /** "Race suit 2", else "Design". */
  readonly nameOf: (ask: Ask) => string
  /** "Sample: Race suit 2": among several, what it is comes first. */
  readonly cardOf: (ask: Ask) => string
  /** "Your order 14", else the record's own words. */
  readonly aboutOf: (ask: Ask) => string
  readonly aboutWords: (about: string) => string
}

export function answerWordsOf(t: AnswerWords['t'], locale: Locale): AnswerWords {
  const aboutWords = (about: string): string => {
    const no = orderNoOf(about)
    return no !== null ? t('order', { n: no }) : about.replace(/^—\s*·?\s*/, '')
  }
  // A sample says its round after the order: "Your order 2 · Pre-production · round 1".
  const sampleWords = (about: string): string => [aboutWords(about), ...(about.startsWith('#') ? about.split(' · ').slice(1) : [])].join(' · ')
  return {
    t,
    locale,
    nameOf: (ask) => ask.name ?? t(`kind.${ask.kind}`),
    cardOf: (ask) => (ask.name ? t('kindOf', { kind: t(`kind.${ask.kind}`), name: ask.name }) : t(`kind.${ask.kind}`)),
    aboutOf: (ask) => (ask.kind === 'SAMPLE' ? sampleWords(ask.about) : aboutWords(ask.about)),
    aboutWords,
  }
}

export function useAnswerWords(): AnswerWords {
  const t = useT(NS)
  const locale = useLocale()
  return useMemo(() => answerWordsOf(t, locale), [t, locale])
}
