'use client'

import { useMemo } from 'react'
import { formatDateTime, formatMoney } from '../../../lib/i18n/format'
import { INTL_LOCALE, type Locale } from '../../../lib/i18n/locales'
import { useLocale, useT } from '../../../lib/i18n/provider'
import type { OfficeAddress, OfficePackage, Proposal } from './api'
import { NS, pieceName, type Translate } from './model'
import { pageTimeZone, SERVER_DAY_ZONE } from '../../../lib/i18n/clock'

/** The words of the office's cards of packages, and how they write a day, a time, a place and who pays. */
export interface OfficeWords {
  readonly t: Translate
  readonly locale: Locale
  readonly day: (iso: string) => string
  readonly at: (iso: string) => string
  readonly isToday: (day: string) => boolean
}

export function officeWordsOf(t: Translate, locale: Locale, now: () => Date = () => new Date()): OfficeWords {
  return {
    t,
    locale,
    // A calendar day is written at noon UTC, so no zone moves it to the day before.
    day: (iso) => new Intl.DateTimeFormat(INTL_LOCALE[locale], { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(`${iso.slice(0, 10)}T12:00:00.000Z`)),
    at: (iso) => formatDateTime(iso, { locale, timeZone: pageTimeZone() }),
    isToday: (day) => new Intl.DateTimeFormat('en-CA', { timeZone: SERVER_DAY_ZONE }).format(now()) === day,
  }
}
export function useOfficeWords(): OfficeWords {
  const t = useT(NS)
  const locale = useLocale()
  return useMemo(() => officeWordsOf(t, locale), [t, locale])
}

export const placeWords = (to: OfficeAddress): string => [to.name, [to.lines, [to.postcode, to.city].filter(Boolean).join(' ')].filter(Boolean).join(', '), to.country].filter(Boolean).join(', ')
export const placeShort = (to: OfficeAddress): string => [to.name, to.city, to.country].filter(Boolean).join(', ')

export const courierWords = (t: Translate, pack: Pick<OfficePackage, 'courier' | 'label'>): string => {
  const { kind, name } = pack.courier
  if (kind === 'FACTORY_PICKS') return name ? t('facts.FACTORY_PICKS_named', { name }) : t('facts.FACTORY_PICKS')
  if (kind === 'OWN_LABEL') return pack.label ? t('facts.OWN_LABEL_file', { file: pack.label.name }) : t('facts.OWN_LABEL')
  return kind === 'COURIER' ? t('facts.COURIER', { name: name ?? '' }) : t('facts.COLLECTS')
}
/** Who pays; a sum only for a person who sees prices (else the answer holds none). */
export function transportWords({ t, locale }: Pick<OfficeWords, 't' | 'locale'>, transport: OfficePackage['transport']): string {
  if (transport.decided === false) return t('facts.pays_open')
  if (transport.payer !== 'CUSTOMER') return t(`facts.pays_${transport.payer}`)
  if (transport.price === undefined) return t('facts.pays_CUSTOMER_hidden')
  return transport.price === null ? t('facts.pays_CUSTOMER_open') : t('facts.pays_CUSTOMER', { price: formatMoney(transport.price / 100, transport.currency, locale) })
}

/** The part of the price of the transport nobody would bill; null: none, or this person sees no price. */
export const unbilledWords = ({ t, locale }: Pick<OfficeWords, 't' | 'locale'>, pack: Pick<OfficePackage, 'unbilled' | 'transport'>): string | null => ((pack.unbilled ?? 0) > 0 ? t('warn.unbilled', { price: formatMoney(pack.unbilled! / 100, pack.transport.currency, locale) }) : null)

/** A way as its title and the line under it. */
export function wayWords({ t, day }: OfficeWords, way: Proposal, goes: number): { readonly title: string; readonly under: string } {
  const after = way.after && way.instead ? t(way.after.promised ? 'way.afterPromised' : 'way.after', { order: way.instead.piece.order.number, ready: way.after.ready, open: way.after.open, day: way.after.promised ? day(way.after.promised) : '' }) : null
  switch (way.answer) {
    case 'SAME_PIECE':
      return { title: t('way.SAME_PIECE', { order: way.instead?.piece.order.number ?? '' }), under: [t('way.SAME_PIECE_text'), after].filter(Boolean).join(' ') }
    case 'REPLACED': {
      const instead = way.instead
      if (!instead) return { title: '', under: '' }
      const piece = pieceName(instead.piece)
      return { title: instead.quantity > 1 ? t('way.REPLACE_several', { count: instead.quantity, piece }) : t('way.REPLACE', { piece }), under: [t('way.REPLACE_text', { order: instead.piece.order.number }), after].filter(Boolean).join('. ') }
    }
    case 'WAIT_UNTIL':
      return { title: t('way.WAIT'), under: way.waitUntil ? t('way.WAIT_text', { day: day(way.waitUntil) }) : t('way.WAIT_open') }
    default:
      return { title: t('way.WITHOUT', { count: goes }), under: t('way.WITHOUT_text') }
  }
}
