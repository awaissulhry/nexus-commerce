'use client'

import { useMemo } from 'react'
import { formatDateTime, formatTime } from '../../../../lib/i18n/format'
import type { Locale } from '../../../../lib/i18n/locales'
import { useLocale } from '../../../../lib/i18n/provider'
import type { Translate } from '../../../../lib/i18n/messages'
import { formatDate } from '../../../../lib/i18n/format'
import { quantity, todayIn } from '../../../_shared/buying/model'
import { useStockWords } from '../words'
import { pageDayOf, pageTimeZone } from '../../../../lib/i18n/clock'
import { counted } from '@nexus/factory-domain/product/units/words'

/** How Stock says amounts and times: "40", "58,2 m²", "today 08:10", "14 Dec". Pieces need no unit beside a number. */
export interface Say {
  readonly t: Translate
  readonly locale: Locale
  readonly comma: boolean
  readonly amount: (value: string | null | undefined, uom: string) => string
  /** With its sign: what came in, what went out. */
  readonly signed: (value: string, uom: string) => string
  readonly when: (at: string) => string
  readonly dayOf: (at: string) => string
  readonly today: string
}
const dayOf = (at: string): string => todayIn(pageTimeZone(), new Date(at))

/** `today`: the server's day, for what may still be taken back; `shown`: the page's, for the word "today" beside a time. */
export function sayWith(t: Translate, locale: Locale, today: string, shown: string = today): Say {
  const amount = (value: string | null | undefined, uom: string): string => (uom === 'PCS' ? quantity(value, locale) : `${counted(quantity(value, locale), t(`uom.${uom}`))}`)
  return {
    t,
    locale,
    comma: locale === 'it',
    amount,
    signed: (value, uom) => (value.startsWith('-') ? `− ${amount(value.slice(1), uom)}` : `+ ${amount(value, uom)}`),
    when: (at) => (pageDayOf(at) === shown ? t('todayAt', { time: formatTime(at, { locale }) }) : at.slice(0, 4) === today.slice(0, 4) ? formatDate(at, { locale }).replace(/[/.-]?\d{4}$/, '') + `, ${formatTime(at, { locale })}` : formatDateTime(at, { locale })),
    dayOf,
    today,
  }
}
export function useSay(): Say {
  const t = useStockWords()
  const locale = useLocale()
  const today = todayIn(pageTimeZone())
  const shown = pageDayOf(new Date())
  return useMemo(() => sayWith(t, locale, today, shown), [t, locale, today, shown])
}
