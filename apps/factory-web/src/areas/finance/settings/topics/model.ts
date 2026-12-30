import type { Locale } from '../../../../lib/i18n/locales'
import { decimal, money, type Phrase } from '../../_shared/model'
import type { MoneyTopics } from './api'

/** The topics of Settings › Money, in the order of the list; `costing` is the last one: only for who reads costs. */
export const TOPICS = ['bank', 'terms', 'reminders', 'deposits', 'differences', 'tax', 'taxOffice', 'currencies', 'suppliers', 'costing'] as const
export type TopicId = (typeof TOPICS)[number]
export const isTopic = (value: string | null | undefined): value is TopicId => (TOPICS as readonly string[]).includes(value ?? '')

/** `ready` needs nothing; `open` is worth a look; `none` is a choice nobody has to make. */
export type TopicState = 'ready' | 'open' | 'none'
export interface TopicRow {
  readonly id: TopicId
  readonly state: TopicState
  /** The word on the row's right side ("Ready", "Off", "Missing"). */
  readonly word: string
  /** The true sentence under its name. */
  readonly line: Phrase
}

/** The rows a reader sees: a topic they may not read is left out, never drawn as empty. */
export function topicRows(answer: MoneyTopics, can: { readonly costing: boolean }, locale: Locale): TopicRow[] {
  const { topics, currency } = answer
  const rows: TopicRow[] = []
  const add = (id: TopicId, state: TopicState, word: string, key: string, params?: Phrase['params']) => rows.push({ id, state, word, line: { key: `topics.line.${key}`, ...(params ? { params } : {}) } })
  if (topics.bank) {
    if (topics.bank.set) add('bank', 'ready', 'ready', 'bank.set')
    else add('bank', 'open', 'missing', 'bank.missing')
  }
  if (topics.terms) {
    if (topics.terms.active > 0) add('terms', 'ready', 'ready', 'terms.some', { count: topics.terms.active })
    else add('terms', 'open', 'missing', 'terms.none')
  }
  if (topics.reminders) {
    if (topics.reminders.on) add('reminders', 'ready', 'on', 'reminders.on', { count: topics.reminders.steps })
    else add('reminders', 'open', 'off', 'reminders.off')
  }
  if (topics.deposits) {
    if (topics.deposits.defaultPct !== null) add('deposits', 'ready', 'ready', 'deposits.share', { share: decimal(topics.deposits.defaultPct, locale) })
    else add('deposits', 'none', 'none', 'deposits.none')
  }
  if (topics.differences) {
    const amount = topics.differences.amount
    if (amount === undefined) add('differences', 'none', 'hidden', 'differences.hidden')
    else if (amount !== null && amount > 0) add('differences', 'ready', 'ready', 'differences.upTo', { amount: money(amount, currency, locale) })
    else add('differences', 'none', 'none', 'differences.none')
  }
  if (topics.tax.toConfirm > 0) add('tax', 'open', 'look', 'tax.toConfirm', { count: topics.tax.toConfirm })
  else if (topics.tax.codes > 0) add('tax', 'ready', 'ready', 'tax.own', { count: topics.tax.codes })
  else add('tax', 'ready', 'ready', 'tax.usual')
  if (topics.taxOffice) {
    if (topics.taxOffice.accountant) add('taxOffice', 'ready', 'ready', 'taxOffice.accountant')
    else if (topics.taxOffice.stopped) add('taxOffice', 'open', 'off', `taxOffice.${topics.taxOffice.stopped}`)
    else if (topics.taxOffice.linked && !topics.taxOffice.practice) add('taxOffice', 'ready', 'ready', 'taxOffice.linked')
    else if (topics.taxOffice.linked) add('taxOffice', 'open', 'practice', 'taxOffice.practice')
    else add('taxOffice', 'open', 'notLinked', 'taxOffice.none')
  }
  if (topics.currencies) {
    if (topics.currencies.others.length > 0) add('currencies', 'ready', 'ready', 'currencies.some', { list: topics.currencies.others.join(', ') })
    else add('currencies', 'none', 'none', 'currencies.none', { base: topics.currencies.base })
  }
  if (topics.suppliers) {
    if (topics.suppliers.twoPeopleAbove === undefined) add('suppliers', 'ready', 'ready', 'suppliers.plain')
    else add('suppliers', 'ready', 'ready', 'suppliers.two', { amount: money(topics.suppliers.twoPeopleAbove, topics.suppliers.currency, locale) })
  }
  if (can.costing) add('costing', 'none', 'none', 'costing')
  return rows
}

/** The topic shown: the address's, when the reader sees it; else the first one that is worth a look; else the first. */
export function shownTopic(rows: readonly TopicRow[], asked: string | null): TopicId | null {
  const named = rows.find((row) => row.id === asked)
  return (named ?? rows.find((row) => row.state === 'open') ?? rows[0])?.id ?? null
}

const TOUCHED = ['receivables_settings.changed', 'write_off_tolerance.changed', 'sales_settings.', 'payment_terms.', 'tax_code.', 'tax_settings.', 'e_invoicing.', 'integration.', 'currency.', 'company.']
/** A live event after which the list is read again. */
export const topicsTouched = (change: { readonly type: string }): boolean => TOUCHED.some((start) => change.type.startsWith(start))
