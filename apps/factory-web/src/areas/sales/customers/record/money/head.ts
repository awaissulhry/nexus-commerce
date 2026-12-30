import { AGEING_BUCKETS, type AgeingBucket, type AgeingRow } from '../../../../finance/receivables/api'
import type { Tone } from '../../../orders/model'
import { word, type MoneyWord } from '../../../orders/record/money/word'
import { currenciesOf, daysLateOf, isFailed, isReading, type MoneyTabInput } from './model'
import type { OrderWorth } from './api' // owr-s2-32 (C-O10c): the worth read's rows

/**
 * F-CM-102 → owr-s2-32 (C-O10c; prototype rec.js:223 answerLine('bank', 'emerald', …)) — the tab's ONE answer, above the sections: the
 * design's green line, what this customer's orders are worth (the order-worth read: GET /sales/customers/:partyId/order-worth):
 *
 *   "Orders in work: € 2,720. Delivered: € 1,040. 1 line not equal to the customer’s own price."
 *
 * one line per currency (the customer's own first; never added across currencies), the lines not equal only on the first and only when
 * some are. Without the price grain the same sentences in words ("3 orders": never an amount). The read not in: "Reading the money…";
 * a failed read adds the order tab's own line "Part of the money could not be read…". Under it, quiet (owr-s2-39b: no "With
 * {company}." any more): "{customer} also owes {company}: …" with its door (the same customer's rows in the other
 * companies). The colour (owr-s2-10c: never a green line while money is late or waits): danger = a late invoice, a late deposit, on
 * hold or over the limit · warning = something open · info (the design's emerald) = nothing open. What is open, late or held is said
 * once, in Balance ("What needs you", the figures): the line no longer repeats it (owr-s2-32: the design's words).
 *
 * Every word of the customer's own catalogue is a `cm.*` key; a reused word names its catalogue (`orders:…`, `sales-customers-depth:…`).
 */

/** What the customer owes and holds in ONE currency (never added across currencies). Amounts: price grain only, else null. */
export interface CurrencyFigures {
  readonly currency: string
  /** Open invoices (the ageing): their count, and the amount (P). */
  readonly openInvoices: number
  readonly open: number | null
  /** Late invoices: the amount (P), the count (S7, else from the open items' due days; null: not known), the oldest days late. */
  readonly late: number | null
  readonly lateInvoices: number | null
  readonly oldestDays: number
  /** The five age buckets (P). */
  readonly buckets: Readonly<Record<AgeingBucket, number>> | null
  /** Open deposit and before-shipping requests (open items): count, amount (P), how many late and since when (the oldest late due day). */
  readonly requests: number
  readonly deposits: number | null
  readonly requestsLate: number
  readonly lateSince: string | null
  /** Money on account (paid, placed on nothing): is there any, and how much (P). */
  readonly onAccount: boolean
  readonly onAccountAmount: number | null
  /** Refunds to make and credit notes with money left to refund: how many, and the amount (P). */
  readonly toGiveBack: number
  readonly giveBack: number | null
}

const sum = (values: readonly (number | null | undefined)[]): number => values.reduce<number>((total, value) => total + (value ?? 0), 0)

/** The figures of every currency the customer's money is in (the party's own currency first). Pure. */
export function figuresOf(input: MoneyTabInput): CurrencyFigures[] {
  const price = input.can.price
  const ageing = input.ageing?.value ?? null
  const items = input.openItems?.value?.items ?? null
  const balance = input.openItems?.value?.creditBalance ?? null
  const refunds = input.refunds?.value ?? null
  const found: string[] = []
  for (const row of ageing ?? []) if (row.invoices > 0) found.push(row.currency)
  for (const item of items ?? []) found.push(item.currency)
  for (const entry of balance ?? []) if (entry.amount === undefined || entry.amount > 0) found.push(entry.currency)
  for (const refund of refunds?.refundsDue ?? []) found.push(refund.currency)
  for (const note of refunds?.creditNotesToRefund ?? []) found.push(note.currency)
  return currenciesOf(found, input.party.currency).map((currency) => {
    const rows = (ageing ?? []).filter((row) => row.currency === currency)
    const lateRows = rows.filter((row) => (row.daysLate ?? 0) > 0 || (row.overdue ?? 0) > 0)
    const invoicesHere = (items ?? []).filter((item) => (item.target === 'INVOICE' || item.fromBefore) && item.currency === currency)
    // An invoice of the program before stands with the invoices (the ageing counts it): it is no deposit.
    const requestsHere = (items ?? []).filter((item) => item.target === 'DEPOSIT_REQUEST' && !item.fromBefore && item.currency === currency)
    const late = requestsHere.filter((item) => daysLateOf(item.dueDate, input.today) > 0).sort((a, b) => (a.dueDate ?? '').localeCompare(b.dueDate ?? ''))
    // The late-invoice COUNT: the server's (S7) when every row has it, else the open items' own due days (an invoice's first instalment).
    const counted = rows.length > 0 && rows.every((row) => typeof row.lateInvoices === 'number') ? sum(rows.map((row) => row.lateInvoices)) : items ? invoicesHere.filter((item) => daysLateOf(item.dueDate, input.today) > 0).length : null
    const credit = (balance ?? []).find((entry) => entry.currency === currency)
    const dueRefunds = (refunds?.refundsDue ?? []).filter((refund) => refund.currency === currency)
    const notes = (refunds?.creditNotesToRefund ?? []).filter((note) => note.currency === currency)
    const buckets = price && rows.length > 0 ? (Object.fromEntries(AGEING_BUCKETS.map((bucket) => [bucket, sum(rows.map((row) => row.buckets?.[bucket]))])) as Record<AgeingBucket, number>) : null
    return {
      currency,
      openInvoices: sum(rows.map((row) => row.invoices)),
      open: price ? sum(rows.map((row) => row.open)) : null,
      late: price && lateRows.length > 0 ? sum(lateRows.map((row) => row.overdue)) : null,
      lateInvoices: lateRows.length === 0 ? 0 : counted,
      oldestDays: Math.max(0, ...rows.map((row) => row.daysLate ?? 0)),
      buckets,
      requests: requestsHere.length,
      deposits: price ? sum(requestsHere.map((item) => item.openAmount)) : null,
      requestsLate: late.length,
      lateSince: late[0]?.dueDate ?? null,
      onAccount: !!credit && (credit.amount === undefined || credit.amount > 0),
      onAccountAmount: price && credit && typeof credit.amount === 'number' ? credit.amount : null,
      toGiveBack: dueRefunds.length + notes.length,
      giveBack: price ? sum(dueRefunds.map((refund) => refund.amount)) + sum(notes.map((note) => note.refundableAmount)) : null,
    }
  })
}

/** Something late in these figures (a late invoice, a late deposit request). */
export const anyLate = (figures: CurrencyFigures): boolean => figures.oldestDays > 0 || (figures.lateInvoices ?? 0) > 0 || figures.requestsLate > 0
/** Something open in these figures (to collect, held for the customer, or to give back). */
export const anyOpen = (figures: CurrencyFigures): boolean => figures.openInvoices > 0 || figures.requests > 0 || figures.onAccount || figures.toGiveBack > 0

/** The credit standing (part 6): on hold (the glance's hold, every reader of the page), over the limit (sales.credit.view). */
export interface Standing {
  /** The reason code of the first hold in force (said with `sales-customers-depth:reason.*`). */
  readonly holdReason: string | null
  readonly holdSince: string | null
  readonly over: boolean
  /** By how much (P), in the credit's currency. */
  readonly overBy: number | null
  readonly currency: string | null
}

export function standingOf(input: MoneyTabInput): Standing | null {
  const glance = input.glance?.status === 'ready' ? input.glance.value : null
  if (!glance) return null
  const hold = glance.hold.onHold ? (glance.hold.holds[0] ?? null) : null
  const credit = input.can.credit ? glance.credit : null
  const over = credit?.state === 'OVER'
  if (!hold && !over) return null
  return { holdReason: hold?.reason ?? null, holdSince: hold?.placedAt ?? null, over, overBy: over && input.can.price && typeof credit?.overLimitBy === 'number' ? credit.overLimitBy : null, currency: credit?.currency ?? null }
}

/**
 * One sentence of the green line, as the design draws it ("Orders in work: <b>€ 2,720</b>."): the words before, the part said in bold,
 * the words after; the view ends it with a full stop.
 */
export interface WorthPart {
  readonly lead: MoneyWord | null
  readonly strong: MoneyWord
  readonly tail: MoneyWord | null
}

/** One currency's line: its code (said only when there are two or more) and its sentences in order. */
export interface AnswerLine {
  readonly currency: string | null
  readonly parts: readonly WorthPart[]
}

/** "Seed Customer One also owes Seed Company B: 2 invoices, 1 late" and its door (that company's own page of this customer). */
export interface AlsoOwes {
  readonly company: { readonly id: string; readonly code: string; readonly name: string }
  readonly words: MoneyWord
  readonly door: MoneyWord
}

export interface CustomerAnswer {
  /** The colour of the line: the money's state (never a green line while money is late or waits). */
  readonly tone: Tone
  /** The worth read is not in yet: one line "Reading the money…". */
  readonly reading: boolean
  /** The green line: one per currency (none without the worth read's right). */
  readonly lines: readonly AnswerLine[]
  /** The same customer owes another company the reader reaches. */
  readonly elsewhere: readonly AlsoOwes[]
  /** A read failed: the order tab's own line (each section says which, with Try again). */
  readonly failed: MoneyWord | null
  /** The money wall, said ONCE for the tab. */
  readonly wall: readonly MoneyWord[]
}

/** In work or delivered: the amount with the price grain, else how many orders (never an amount without it). The line and Balance's. */
export function worthSaid(figure: { readonly orders: number; readonly amount?: number | undefined }, price: boolean): MoneyWord {
  return price && typeof figure.amount === 'number' ? word('cm.amount', { money: { amount: figure.amount } }) : word('cm.balance.orders', { params: { count: figure.orders } })
}

/**
 * owr-s2-32 (C-O10c; prototype rec.js:223): the design's green line from the worth read — per currency (the customer's own first, never
 * added across), "Orders in work: € … Delivered: € …", and on the first line "N lines not equal to the customer's own price" when some
 * are (the price grain). No order yet: the customer's own currency at zero, as the design says it. Not read, or no right: no line.
 */
export function worthLinesOf(input: MoneyTabInput): AnswerLine[] {
  const value = input.worth?.value ?? null
  const rows = worthRowsOf(input)
  if (!value || !rows) return []
  const price = input.can.price
  return rows.map((row, index) => {
    const parts: WorthPart[] = [
      { lead: word('cm.answer.inWork'), strong: worthSaid(row.inWork, price), tail: null },
      { lead: word('cm.answer.delivered'), strong: worthSaid(row.delivered, price), tail: null },
    ]
    const notEqual = index === 0 && price && typeof value.linesNotEqual === 'number' ? value.linesNotEqual : 0
    if (notEqual > 0) parts.push({ lead: null, strong: word('cm.answer.notEqual', { params: { count: notEqual } }), tail: word('cm.answer.notEqualTail') })
    return { currency: rows.length > 1 ? row.currency : null, parts }
  })
}

/** One currency's worth (the read's row). */
export type WorthRow = OrderWorth['currencies'][number]

/**
 * The worth read's rows in the order they are said: the customer's own currency first, then by code (never added across). No order
 * yet: the customer's own currency at zero, as the design says it. Not read (or no right): null.
 */
export function worthRowsOf(input: MoneyTabInput): WorthRow[] | null {
  const value = input.worth?.value ?? null
  if (!value) return null
  const own = input.party.currency ?? 'EUR'
  const rows: WorthRow[] = value.currencies.length > 0 ? [...value.currencies] : [{ currency: own, inWork: { orders: 0, amount: 0 }, delivered: { orders: 0, amount: 0 } }]
  const order = currenciesOf(rows.map((row) => row.currency), own)
  return order.flatMap((currency) => rows.filter((row) => row.currency === currency).slice(0, 1))
}

/** The tab's answer line (pure). */
export function moneyAnswerOf(input: MoneyTabInput): CustomerAnswer {
  const wall = input.can.price ? [] : [word('orders:moneyTab.head.wallPrice')]
  const core = [input.ageing, input.openItems]
  const failed = [...core, input.refunds, input.ageingElsewhere, input.worth ?? null].some((part) => isFailed(part)) || input.glance?.status === 'error' ? word('orders:moneyTab.head.partFailed') : null
  // owr-s2-39b step 5 (look round 7 C-O10c: "With Seed A." after the line; prototype rec.js:223 the line ends with its own words): no
  // "With {company}." any more — the company the page works in is the top bar's switcher's.
  const reading = isReading(input.worth ?? null)
  const lines = worthLinesOf(input)
  // The colour waits for the page's reads (the ageing, the open items): a late invoice or deposit, on hold or over the limit is red.
  if (core.some((part) => isReading(part))) return { tone: 'info', reading, lines, elsewhere: [], failed, wall }
  const figures = figuresOf(input)
  const late = figures.some(anyLate)
  const bad = !!standingOf(input)
  const open = figures.some(anyOpen)
  return {
    tone: late || bad ? 'danger' : open ? 'warning' : 'info',
    reading,
    lines,
    elsewhere: alsoOwesOf(input),
    failed,
    wall,
  }
}

/**
 * "Also owes another company": the ageing of THIS customer in the other companies the reader reaches (the page's ageing read without
 * the company term, split by company — one customer's own rows, never a filter over customers). Counts only: no amount crosses a company.
 */
export function alsoOwesOf(input: MoneyTabInput): AlsoOwes[] {
  const rows = input.ageingElsewhere?.value ?? []
  const byCompany = new Map<string, AgeingRow[]>()
  for (const row of rows) if (row.invoices > 0 && row.company.id !== input.company?.id) byCompany.set(row.company.id, [...(byCompany.get(row.company.id) ?? []), row])
  return [...byCompany.values()]
    .map((own) => {
      const company = own[0]!.company
      const invoices = sum(own.map((row) => row.invoices))
      const lateKnown = own.every((row) => typeof row.lateInvoices === 'number')
      const late = lateKnown ? sum(own.map((row) => row.lateInvoices)) : own.some((row) => (row.daysLate ?? 0) > 0) ? null : 0
      const count = word('cell.invoices', { params: { count: invoices } })
      const what = late === 0 ? count : word('cm.answer.pair', { words: { first: count, second: late === null ? word('cm.answer.someLate') : word('cm.answer.lateOfThem', { params: { count: late } }) } })
      return {
        company,
        words: word('cm.answer.alsoOwes', { params: { customer: input.party.name, company: company.name }, words: { invoices: what } }),
        door: word('cm.answer.openWith', { params: { company: company.name } }),
      }
    })
    .sort((a, b) => a.company.name.localeCompare(b.company.name))
}
