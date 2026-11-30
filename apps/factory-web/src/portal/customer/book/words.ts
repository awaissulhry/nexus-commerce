'use client'

import { useCallback } from 'react'
import { formatDate, formatNumber } from '../../../lib/i18n/format'
import { useLocale, useT } from '../../../lib/i18n/provider'
import { lifeChipOf, lifeOfStatus } from '../../../lib/order-cells/model'
import { useCellWords } from '../../../lib/order-cells/words'
import type { Money, OrderLink } from './api'
import { BOOK_NS, chipStatusOf, firstName, type MainContact } from './model'

/**
 * owr-s3-2 — the book's words that are built from facts: money (minor units in the person's language; a whole amount without cents, as
 * the design writes "€ 1,450"), a day, and the talk texts ready for WhatsApp and e-mail (design ccText: Order status · It is shipped ·
 * Payment reminder; the life of the customer's last order in the portal's own nine words).
 */

export type TalkKind = 'hello' | 'status' | 'shipped' | 'pay'

export function useBookMoney(currency: string): (minor: number) => string {
  const locale = useLocale()
  return useCallback(
    (minor: number) => {
      const whole = minor % 100 === 0
      return formatNumber(minor / 100, locale, { style: 'currency', currency, minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: 2 })
    },
    [locale, currency],
  )
}

/** A calendar day `YYYY-MM-DD` as dd/mm/yyyy (noon UTC: no zone moves it); `short`: dd/mm. */
export function useBookDay(): (day: string, short?: boolean) => string {
  const locale = useLocale()
  return useCallback(
    (day: string, short = false) => {
      const words = formatDate(`${day.slice(0, 10)}T12:00:00Z`, { locale, timeZone: 'UTC' })
      return short ? words.slice(0, 5) : words
    },
    [locale],
  )
}

/** What a talk text reads of a customer (a Payments row, a customer page's record). */
export interface TalkCustomer {
  readonly name: string
  readonly contact: MainContact | null
  readonly orders: readonly OrderLink[]
  readonly money?: Money | undefined
}

/** The text a talk button puts ready (empty for "hello": only the app opens). `money` writes the open amount. */
export function useTalkText(money: (minor: number) => string): (customer: TalkCustomer, kind: TalkKind) => string {
  const t = useT(BOOK_NS)
  const cells = useCellWords()
  return useCallback(
    (customer: TalkCustomer, kind: TalkKind) => {
      if (kind === 'hello') return ''
      const first = firstName(customer)
      const last = [...customer.orders].reverse().find((link) => link.order !== null)?.order ?? null
      const subject = last?.subject ?? ''
      if (kind === 'status') {
        const status = last ? chipStatusOf(last) : null
        if (!last || !status) return t('talk.statusNone', { first })
        const chip = lifeChipOf(lifeOfStatus(status))
        const life = [cells.life(chip.word.key, chip.word.params), chip.tail ? cells.life(chip.tail.key, chip.tail.params) : ''].filter(Boolean).join(' · ')
        return t('talk.status', { first, subject, life: life.toLocaleLowerCase() })
      }
      if (kind === 'shipped') return last ? t('talk.shipped', { first, subject }) : t('talk.shippedNone', { first })
      const open = money(Math.max(0, customer.money?.open ?? 0))
      return last && subject ? t('talk.pay', { first, open, subject }) : t('talk.payNone', { first, open })
    },
    [t, cells, money],
  )
}
