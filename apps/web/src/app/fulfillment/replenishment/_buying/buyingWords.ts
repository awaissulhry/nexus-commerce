/** Buying — states, amounts and days in words. One place, so the list, the windows and the results say the same. Pure. */
import { centsWords } from '../../_lib/money'
import type { Cents, CurrencySum, MailWord, NextKind, OrderRow, OrderState, Rate } from './types'

export const HIDDEN = 'Hidden'
export const NOT_KNOWN = 'Not known'
/** Why an amount is not there. */
export const HIDDEN_WHY = 'You need the right to see what we pay suppliers.'
/** Beside the supplier's invoice, which such a person cannot open. */
export const INVOICE_HIDDEN = 'You may not see what we pay.'
/** Why a paper of the order does not open. A PDF that was added without a kind counts as a quote: it can hold prices, nobody knows. */
export const fileHeld = (file: { href: string | null; kind?: string }) => (file.href ? null : file.kind === 'INVOICE' ? INVOICE_HIDDEN : 'This file can show what we pay. You may not see that.')
type Decimals = 'always' | 'whole' | 'auto'

/** "€27.00" · "Not known" · "Hidden": never 0 for what we do not know. */
export const amount = (cents: Cents, currency = 'EUR', decimals: Decimals = 'always'): string => (cents === undefined ? HIDDEN : cents === null ? NOT_KNOWN : centsWords(cents, currency, { decimals }))
export const signed = (cents: number, currency = 'EUR') => `${cents > 0 ? '+' : cents < 0 ? '−' : ''}${centsWords(Math.abs(cents), currency)}`
/** Under an amount: "in euro" · "≈ €9,871" · "≈ € not known". */
export const inEuroWords = (euroCents: Cents, currency: string): string => (currency === 'EUR' ? 'in euro' : euroCents === undefined ? '' : euroCents === null ? '≈ € not known' : `≈ ${centsWords(euroCents, 'EUR', { decimals: 'whole' })}`)
/** "$16,988.00 + €832.50": currencies side by side, never added. */
export function sideBySide(sums: ReadonlyArray<{ currency: string; cents?: Cents }>, decimals: Decimals = 'always'): string {
  const by = new Map<string, Cents>()
  for (const s of sums) { const old = by.has(s.currency) ? by.get(s.currency) : 0; by.set(s.currency, old === undefined || s.cents === undefined ? undefined : old === null || s.cents === null ? null : old + s.cents) }
  if (!by.size) return centsWords(0, 'EUR')
  if ([...by.values()].some((v) => v === undefined)) return HIDDEN
  return [...by].map(([currency, v]) => (v === null ? `${currency} not known` : amount(v, currency, decimals))).join(' + ')
}
export const toEuro = (cents: Cents, currency: string, rates: readonly Rate[]): Cents => {
  if (cents == null) return cents
  if (currency === 'EUR') return cents
  const rate = rates.find((r) => r.currency === currency)?.perEuro
  return rate ? Math.round(cents / rate) : null
}
const NAMES: Record<string, string> = { EUR: 'euro', USD: 'dollars', CNY: 'yuan', GBP: 'pounds', TRY: 'lira', PLN: 'zloty', SEK: 'kronor', CHF: 'francs', INR: 'rupees', JPY: 'yen' }
export const currencyName = (code: string) => NAMES[code] ?? code
export const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`

// ── days, as the business counts them (Rome)
const ZONE = 'Europe/Rome'
const dayKey = (at: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: ZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at)
const dateOf = (at: string | number | Date) => (at instanceof Date ? at : new Date(typeof at === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(at) ? `${at}T12:00:00Z` : at))
const format = (at: string | number | Date, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-GB', { timeZone: ZONE, ...options }).format(dateOf(at)).replace(',', '')
const otherYear = (at: string | number | Date, now: Date) => dayKey(dateOf(at)).slice(0, 4) !== dayKey(now).slice(0, 4)
/** "Mon 28 Dec" (with the year when it is another one that is far away). */
export const longDay = (at: string | null | undefined, now = new Date()): string => (at ? format(at, { weekday: 'short', day: 'numeric', month: 'short', ...(otherYear(at, now) && Math.abs(dateOf(at).getTime() - now.getTime()) > 200 * 86_400_000 ? { year: 'numeric' as const } : {}) }) : 'Not set')
/** "2 Nov" */
export const shortDay = (at: string | null | undefined, now = new Date()): string => (at ? format(at, { day: 'numeric', month: 'short', ...(otherYear(at, now) && Math.abs(dateOf(at).getTime() - now.getTime()) > 200 * 86_400_000 ? { year: 'numeric' as const } : {}) }) : NOT_KNOWN)
export const clock = (at: string | number) => format(at, { hour: '2-digit', minute: '2-digit' })
/** Whole days from today: −1 yesterday, 0 today. */
export const daysFromToday = (at: string, now = new Date()) => Math.round((Date.parse(dayKey(dateOf(at))) - Date.parse(dayKey(now))) / 86_400_000)
export function relativeDay(at: string, now = new Date()): string { const d = daysFromToday(at, now); return d === 0 ? 'Today' : d === -1 ? 'Yesterday' : d === 1 ? 'Tomorrow' : longDay(at, now) }
export const isoDay = (at: Date) => dayKey(at)

// ── an order
export type Tone = 'neutral' | 'info' | 'success' | 'warning' | 'danger'
export const STATE_WORDS: Record<OrderState, string> = {
  draft: 'Draft', waits_for_yes: 'Waits for approval', not_sent: 'Not sent', sent: 'Sent', confirmed: 'Confirmed', new_date: 'New date asked', declined: 'Declined', on_the_way: 'On the way', partly_received: 'Partly received', received: 'Received', cancelled: 'Cancelled',
}
export const STATE_TONE: Record<OrderState, Tone> = {
  draft: 'neutral', waits_for_yes: 'warning', not_sent: 'danger', sent: 'info', confirmed: 'success', new_date: 'warning', declined: 'danger', on_the_way: 'info', partly_received: 'warning', received: 'success', cancelled: 'neutral',
}
const MAIL: Record<MailWord, { words: string; tone: 'ok' | 'muted' | 'warning' | 'danger' }> = {
  no_price: { words: 'A price is missing', tone: 'warning' }, no_mail: { words: 'No mail: you send the link', tone: 'warning' }, change_not_told: { words: 'They do not know the change', tone: 'warning' }, change_failed: { words: 'The mail with the change failed', tone: 'danger' },
  ready: { words: 'Ready to send', tone: 'muted' }, over_limit: { words: 'Waits for a yes', tone: 'warning' }, no_supplier: { words: 'No supplier yet', tone: 'warning' }, no_address: { words: 'No e-mail address', tone: 'danger' },
  no_date: { words: 'No date yet', tone: 'warning' }, off: { words: 'Not mailed: sending is off', tone: 'warning' }, failed: { words: 'Mail came back', tone: 'danger' }, going: { words: 'Going out now', tone: 'muted' },
  sent: { words: 'Sent by mail', tone: 'muted' }, opened: { words: 'Opened', tone: 'ok' }, not_opened: { words: 'Not opened', tone: 'warning' }, by_hand: { words: 'Sent by hand', tone: 'muted' },
}
/** The two lines of the column "Sent · mail". */
export function mailLines(o: Pick<OrderRow, 'group' | 'mail' | 'sentAt' | 'deleted' | 'state'>, now = new Date()): { first: string; second: string; tone: 'ok' | 'muted' | 'warning' | 'danger' } {
  if (o.deleted) return { first: 'Not sent', second: `Deleted ${relativeDay(o.deleted.at, now).toLowerCase()}${o.deleted.by ? ` by ${o.deleted.by}` : ''}`, tone: 'muted' }
  if (o.state === 'cancelled' && !o.sentAt) return { first: 'Not sent', second: 'Cancelled before', tone: 'muted' }
  const m = MAIL[o.mail.word]
  const first = o.sentAt ? shortDay(o.sentAt, now) : (o.mail.word === 'failed' || o.mail.word === 'change_failed') && o.mail.at ? `Tried ${shortDay(o.mail.at, now)}` : 'Not sent'
  const second = o.mail.word === 'opened' && o.mail.at ? `Opened ${shortDay(o.mail.at, now)}` : o.mail.word === 'not_opened' ? `Not opened · ${plural(o.mail.days ?? 0, 'day')}` : m.words
  return { first, second, tone: m.tone }
}
/** The two lines of "Supplier said yes". */
export function answerLines(o: Pick<OrderRow, 'answer' | 'due' | 'group' | 'state'>, now = new Date()): { first: string; second: string | null; tone: Tone } {
  const a = o.answer
  if (a.word === 'not_asked') return { first: 'Not asked yet', second: null, tone: 'neutral' }
  if (a.word === 'yes') return { first: `Yes, ${shortDay(a.at, now)}`, second: a.by ? `by ${a.by}` : null, tone: 'success' }
  if (a.word === 'other_date') return { first: `Yes: ${shortDay(a.date, now)}`, second: o.due.date ? `you asked for ${shortDay(o.due.date, now)}` : null, tone: 'warning' }
  if (a.word === 'no') return { first: `No, ${shortDay(a.at, now)}`, second: a.reason ?? 'without a reason', tone: 'danger' }
  if (o.state === 'confirmed') return { first: 'Yes', second: 'set by hand', tone: 'success' }
  return o.group === 'with-supplier' && o.state === 'sent' ? { first: 'No answer yet', second: null, tone: 'warning' } : { first: 'No answer', second: null, tone: 'neutral' }
}
/** Under the due day. */
export function dueLine(o: Pick<OrderRow, 'due' | 'state' | 'received' | 'pieces'>): { late: number; words: string | null } {
  if (o.due.lateDays > 0) return { late: o.due.lateDays, words: `${plural(o.due.lateDays, 'day')} late` }
  if (o.state === 'partly_received') return { late: 0, words: `${o.received} of ${o.pieces} came` }
  if (o.due.cameLateDays != null) return { late: 0, words: o.due.cameLateDays > 0 ? `came ${plural(o.due.cameLateDays, 'day')} late` : 'came on time' }
  return { late: 0, words: null }
}
export function invoiceWords(i: NonNullable<OrderRow['invoice']>, currency: string): { words: string; tone: 'good' | 'warn' | 'bad' } {
  if (i.state === 'missing') return { words: 'No invoice yet', tone: 'warn' }
  if (i.state === 'matches') return { words: 'Invoice matches', tone: 'good' }
  if (i.state === 'checked') return { words: 'Invoice checked', tone: 'good' }
  return { words: i.differenceCents == null ? 'Invoice differs' : `Invoice ${signed(i.differenceCents, currency)}`, tone: 'bad' }
}
/** THE button of a row, and whether it is the main kind (blue). */
export function nextButton(o: Pick<OrderRow, 'next' | 'answer'>): { label: string; main: boolean } {
  const words: Record<NextKind, [string, boolean]> = {
    pick_supplier: ['Pick a supplier', true], add_price: ['Type the price', true], add_email: ['Add e-mail', true], send: ['Approve and send', true], send_again: ['Send again', true], by_hand: ['Copy link', true], message: ['Message', false],
    accept_date: [`Accept ${shortDay(o.answer.date)}`, true], change: ['Change order', true], receive: ['Receive', true], invoice: ['Record invoice', false], check_invoice: ['Check invoice', false], order_again: ['Order again', false], restore: ['Restore', true],
  }
  const [label, main] = words[o.next]
  return { label, main }
}
export const SOURCE_WORDS: Record<string, string> = {
  HAND: 'by hand', SUGGESTIONS: 'from Suggestions', SUPPLIER: 'from Suppliers', REPEAT: 'from a repeat order', SCHEDULE: 'by the clock of a repeat order', ROBOT: 'by the nightly orders', RULE: 'by a rule', IMPORT: 'from a file', MERGE: 'from several drafts', CLAUDE: 'by Claude', SAMPLE: 'as a sample',
}
/** "Made by Paola from Suggestions, yesterday." */
export function madeWords(m: OrderRow['made'], now = new Date()): string {
  const how = [m.by ? `by ${m.by}` : '', m.source ? SOURCE_WORDS[m.source] ?? '' : ''].filter(Boolean).join(' ')
  return `Made${how ? ` ${how},` : ''} ${relativeDay(m.at, now).replace(/^(Today|Yesterday)$/, (d) => d.toLowerCase())}`
}
/** The boxes "Open in euro", "Open in dollars": the first three currencies. */
export const openBoxes = (open: readonly CurrencySum[]) => open.slice(0, 3).map((o) => ({
  label: `Open in ${currencyName(o.currency)}`, value: amount(o.cents, o.currency, 'whole'), hint: `${plural(o.orders ?? 0, 'order')}${o.currency === 'EUR' ? '' : o.euroCents === undefined ? '' : o.euroCents === null ? ' · no rate for euro' : ` · ${inEuroWords(o.euroCents, o.currency)}`}`,
}))
export const LANGUAGES: Record<string, string> = { en: 'English', it: 'Italian', zh: 'Chinese' }
