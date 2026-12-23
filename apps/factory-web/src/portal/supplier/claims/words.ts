'use client'

import { useMemo } from 'react'
import { uomText } from '@nexus/factory-domain/purchasing/document'
import { formatDateTime } from '../../../lib/i18n/format'
import type { Locale } from '../../../lib/i18n/locales'
import { useLocale, useT } from '../../../lib/i18n/provider'
import { shown } from '../deliveries/model'
import { dayWriter } from '../orders/words'
import { NS, type Words } from './model'
import { pageTimeZone } from '../../../lib/i18n/clock'

type Translate = (key: string, params?: Readonly<Record<string, string | number>>) => string

/** The words of the claim pages (`portal-claims`) and their writers of a day, a time and a quantity. */
export interface ClaimWords {
  readonly t: Translate
  readonly locale: Locale
  readonly day: (iso: string) => string
  readonly at: (iso: string) => string
  readonly qty: (value: string, uom: string) => string
  readonly say: (words: Words) => string
}

export const claimWordsOf = (t: Translate, locale: Locale): ClaimWords => ({
  t,
  locale,
  day: dayWriter(locale),
  at: (iso) => formatDateTime(iso, { locale, timeZone: pageTimeZone() }),
  qty: (value, uom) => `${shown(value, locale)} ${uomText(uom, locale === 'it' ? 'it' : 'en')}`,
  say: (words) => t(words.key, words.params),
})

export function useClaimWords(): ClaimWords {
  const t = useT(NS)
  const locale = useLocale()
  return useMemo(() => claimWordsOf(t, locale), [t, locale])
}
