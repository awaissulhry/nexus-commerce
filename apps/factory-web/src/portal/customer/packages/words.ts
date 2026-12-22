'use client'

import { useMemo } from 'react'
import { DEFAULT_TIME_ZONE, formatDateTime, formatMoney } from '../../../lib/i18n/format'
import { INTL_LOCALE, type Locale } from '../../../lib/i18n/locales'
import { useLocale, useT } from '../../../lib/i18n/provider'
import type { Transport } from './api'
import { NS, type Translate } from './model'

/** The words of the customer's Packages, and how it writes a day, a time and the price of the transport. */
export interface PackageWords {
  readonly t: Translate
  readonly locale: Locale
  /** "Thu 24 Dec": a calendar day, or an instant in the factory's zone. */
  readonly day: (iso: string) => string
  readonly at: (iso: string) => string
  /** Whether a calendar day is today in the factory's zone. */
  readonly isToday: (day: string) => boolean
  /** The transport price; null: this person sees none, or none is known. */
  readonly price: (transport: Transport) => string | null
}

export function packageWordsOf(t: Translate, locale: Locale, now: () => Date = () => new Date()): PackageWords {
  const dayOf = (value: Date, timeZone: string) => new Intl.DateTimeFormat(INTL_LOCALE[locale], { timeZone, weekday: 'short', day: 'numeric', month: 'short' }).format(value)
  return {
    t,
    locale,
    // A calendar day is written at noon UTC, so no zone moves it to the day before.
    day: (iso) => (iso.length <= 10 ? dayOf(new Date(`${iso}T12:00:00.000Z`), 'UTC') : dayOf(new Date(iso), DEFAULT_TIME_ZONE)),
    at: (iso) => formatDateTime(iso, { locale, timeZone: DEFAULT_TIME_ZONE }),
    isToday: (day) => new Intl.DateTimeFormat('en-CA', { timeZone: DEFAULT_TIME_ZONE }).format(now()) === day,
    price: (transport) => (transport.price === undefined || transport.price === null ? null : formatMoney(transport.price / 100, transport.currency, locale)),
  }
}

export function usePackageWords(): PackageWords {
  const t = useT(NS)
  const locale = useLocale()
  return useMemo(() => packageWordsOf(t, locale), [t, locale])
}
