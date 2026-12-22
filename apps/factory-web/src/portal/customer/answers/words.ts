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
  /** "Your order 14", else the record's own words. */
  readonly aboutOf: (ask: Ask) => string
}

export function answerWordsOf(t: AnswerWords['t'], locale: Locale): AnswerWords {
  return {
    t,
    locale,
    nameOf: (ask) => ask.name ?? t(`kind.${ask.kind}`),
    aboutOf: (ask) => {
      const no = orderNoOf(ask.about)
      return no !== null ? t('order', { n: no }) : ask.about.replace(/^—\s*·?\s*/, '')
    },
  }
}

export function useAnswerWords(): AnswerWords {
  const t = useT(NS)
  const locale = useLocale()
  return useMemo(() => answerWordsOf(t, locale), [t, locale])
}
