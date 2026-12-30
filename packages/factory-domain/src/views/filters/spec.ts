import { inWords, type Issue } from '../../core/errors'
import { isUuid } from '../../core/ids'
import { isBusinessDate } from '../../core/time'
import type { Permission } from '../../core/permissions'
import { relativeRange, type DayRange, type RelativeDay } from '../quick/relative'
import { formatTerm, parseTerm, type FilterClause } from './term'

/**
 * N33 — what one list's filter bar holds: ONE description per list (`lists/*.ts`), read by the bar on the screen, the list's
 * read, its counts and its Export file, so the file always has the rows of the screen. A field names only what a row really
 * has; `needs` is the right a field asks beyond the list's own (a price field: `money.price`): without it the bar does not
 * draw the field and the API refuses its term (403), because a range on an amount tells the amount by trial.
 *
 *   choice   one or more values. `values`: the fixed codes (a status). Without `values` the choices come from the rows the
 *            person may see (the API's platform/list-filters), never from a longer list.
 *   day      a day of the row: words (`words`, several at once) OR two days from–to.
 *   amount   an amount in whole minor units, from–to.
 *   number   a plain number, from–to.
 */

// ---- the days --------------------------------------------------------------------------------------------------------------

/** A day field's words. `late`: before today and still open (each list says what open means); `none`: no date. */
export const DAY_WORDS = ['late', 'today', 'tomorrow', 'this-week', 'next-week', 'last-week', 'this-month', 'next-30-days', 'last-30-days', 'none'] as const
export type DayWord = (typeof DAY_WORDS)[number]

/** A deadline's words, as the bar offers them. */
export const DEADLINE = ['late', 'today', 'this-week', 'next-week', 'next-30-days', 'none'] as const satisfies readonly DayWord[]
/** A deadline every row has (no "No date"). */
export const DEADLINE_ALWAYS = ['late', 'today', 'this-week', 'next-week', 'next-30-days'] as const satisfies readonly DayWord[]
/** The words of a day that has passed (made on, received on, done on). */
export const PAST = ['today', 'this-week', 'last-week', 'this-month', 'last-30-days'] as const satisfies readonly DayWord[]

/** The days a word covers (`late`: every day before today; `none` has no days). */
export function wordRange(word: Exclude<DayWord, 'none'>, today: string): DayRange {
  if (word === 'late') return relativeRange('overdue', today)
  if (word === 'next-30-days') {
    const end = new Date(`${today}T00:00:00.000Z`)
    end.setUTCDate(end.getUTCDate() + 29)
    return { from: today, to: end.toISOString().slice(0, 10) }
  }
  return relativeRange(word satisfies RelativeDay, today)
}

// ---- the fields ------------------------------------------------------------------------------------------------------------

interface FieldBase {
  readonly key: string
  /** Every one of these rights (`money.price`, `sales.measurements.view`), beyond the list's own. */
  readonly needs?: readonly Permission[]
}
export interface ChoiceField extends FieldBase {
  readonly kind: 'choice'
  readonly values?: readonly string[]
  /** Without `values`: the choices are codes (a carrier, a season), not the ids of records. */
  readonly codes?: true
  /** Without `values`, for ids: the value NONE asks for the rows that have none (nobody yet). The list's where must read it. */
  readonly none?: true
  /** One value at a time: the list's read takes one (a report's period). Another pick takes its place. */
  readonly one?: true
}
export interface DayField extends FieldBase {
  readonly kind: 'day'
  readonly words: readonly DayWord[]
}
export interface RangeField extends FieldBase {
  readonly kind: 'amount' | 'number'
}
export type FilterField = ChoiceField | DayField | RangeField

export interface ListFilterSpec {
  /** The list's key, as its saved views and its export name it (`production.work-orders`, a page's second grid `<page>.2`). */
  readonly list: string
  readonly fields: readonly FilterField[]
}

/** Declares a spec (its keys and kinds stay known to the types: a list that forgets a field does not compile). */
export const listFilters = <const Spec extends ListFilterSpec>(spec: Spec): Spec => Object.freeze(spec)

export type KeyOf<Spec extends ListFilterSpec> = Spec['fields'][number]['key']
export type FieldOf<Spec extends ListFilterSpec, Key extends KeyOf<Spec>> = Extract<Spec['fields'][number], { readonly key: Key }>

// ---- a term read against a spec --------------------------------------------------------------------------------------------

export interface ChoiceAsk {
  readonly kind: 'choice'
  readonly values: readonly string[]
}
/** `words` (any of them) and/or a window; the bar sets one or the other, a term with both asks both. */
export interface DayAsk {
  readonly kind: 'day'
  readonly words: readonly DayWord[]
  readonly from: string | null
  readonly to: string | null
}
export interface RangeAsk {
  readonly kind: 'amount' | 'number'
  readonly min: number | null
  readonly max: number | null
}
export type Ask = ChoiceAsk | DayAsk | RangeAsk

export interface TermRead {
  /** What each field asks, by its key (a field the term does not name is not there). */
  readonly asks: ReadonlyMap<string, Ask>
  /** Fields of the term the person lacks the right for: refused in words, never dropped. */
  readonly refused: readonly string[]
  readonly problems: readonly Issue[]
}

const problem = (key: string, message: string, it: string): Issue => ({ path: 'query/f', ...inWords(`${key}: ${message}`, `${key}: ${it}`) })
const INTEGER = /^-?\d{1,12}$/
const NUMBER = /^-?\d{1,12}(\.\d{1,4})?$/

/** Whether the person may use a field. `holds` says whether they hold a right anywhere (the list's read walls the rows). */
export const mayFilter = (field: FilterField, holds: (permission: Permission) => boolean): boolean => (field.needs ?? []).every(holds)

/** A term against its list's spec: what each field asks, what is refused, what is wrong. */
export function readTerm(spec: ListFilterSpec, term: string | undefined | null, holds: (permission: Permission) => boolean): TermRead {
  const { clauses, problems: wrong } = parseTerm(term)
  const problems: Issue[] = [...wrong]
  const refused = new Set<string>()
  const asks = new Map<string, Ask>()
  for (const { key, op, values } of clauses) {
    const field = spec.fields.find((entry) => entry.key === key)
    if (!field) {
      problems.push(problem(key, 'this list has no such filter.', 'questo elenco non ha questo filtro.'))
      continue
    }
    if (!mayFilter(field, holds)) {
      refused.add(key)
      continue
    }
    if (field.kind === 'choice') {
      if (op !== 'any') problems.push(problem(key, 'give the values (field:value).', 'scegli dei valori.'))
      else if (field.one && values.length > 1) problems.push(problem(key, 'one value at a time.', 'un valore per volta.'))
      else if (field.values && values.some((value) => !field.values!.includes(value))) problems.push(problem(key, `expected ${field.values.join(', ')}.`, 'scegli un valore dall’elenco.'))
      else if (!field.values && !field.codes && !values.every((value) => isUuid(value) || (field.none === true && value === 'NONE'))) problems.push(problem(key, 'expected ids.', 'scegli dall’elenco.'))
      else asks.set(key, { kind: 'choice', values })
      continue
    }
    if (field.kind === 'day') {
      const before = asks.get(key) as DayAsk | undefined
      const ask: DayAsk = before ?? { kind: 'day', words: [], from: null, to: null }
      if (op === 'any') {
        if (values.some((value) => !(field.words as readonly string[]).includes(value))) problems.push(problem(key, `expected ${field.words.join(', ')}.`, 'scegli un periodo dall’elenco.'))
        else asks.set(key, { ...ask, words: values as readonly DayWord[] })
      } else if (!isBusinessDate(values[0])) problems.push(problem(key, 'a day like 2026-12-31.', 'qui va un giorno.'))
      else asks.set(key, { ...ask, ...(op === 'gte' ? { from: values[0] } : { to: values[0] }) })
      continue
    }
    const whole = field.kind === 'amount'
    if (op === 'any' || !(whole ? INTEGER : NUMBER).test(values[0]!)) problems.push(problem(key, whole ? 'an amount in whole minor units, >= or <=.' : 'a number, >= or <=.', whole ? 'qui va un importo.' : 'qui va un numero.'))
    else {
      const ask = (asks.get(key) as RangeAsk | undefined) ?? { kind: field.kind, min: null, max: null }
      asks.set(key, { ...ask, ...(op === 'gte' ? { min: Number(values[0]) } : { max: Number(values[0]) }) })
    }
  }
  return { asks, refused: [...refused], problems }
}

// ---- a term written ---------------------------------------------------------------------------------------------------------

const clausesOf = (key: string, ask: Ask): FilterClause[] => {
  const any = (values: readonly string[]): FilterClause[] => (values.length > 0 ? [{ key, op: 'any', values }] : [])
  const bound = (op: 'gte' | 'lte', value: string | number | null): FilterClause[] => (value === null ? [] : [{ key, op, values: [String(value)] }])
  if (ask.kind === 'choice') return any(ask.values)
  if (ask.kind === 'day') return [...any(ask.words), ...bound('gte', ask.from), ...bound('lte', ask.to)]
  return [...bound('gte', ask.min), ...bound('lte', ask.max)]
}

/** The term with one field asking `ask` (null: the field off). The other fields stay as they are, also those a person may not use. */
export function withAsk(term: string | undefined | null, key: string, ask: Ask | null): string {
  const { clauses } = parseTerm(term)
  const at = clauses.findIndex((clause) => clause.key === key)
  const rest = clauses.filter((clause) => clause.key !== key)
  const own = ask ? clausesOf(key, ask) : []
  return formatTerm(at < 0 ? [...rest, ...own] : [...rest.slice(0, at), ...own, ...rest.slice(at)])
}

// ---- rows already in memory -------------------------------------------------------------------------------------------------

/** A day inside what a day field asks (`open`: the row is still open, for `late`). */
export function dayPasses(ask: DayAsk, day: string | null | undefined, today: string, open = true): boolean {
  const value = day ? day.slice(0, 10) : null
  const inside = (range: DayRange) => value !== null && (range.from === null || value >= range.from) && (range.to === null || value <= range.to)
  if ((ask.from !== null || ask.to !== null) && !inside({ from: ask.from, to: ask.to })) return false
  if (ask.words.length === 0) return true
  return ask.words.some((word) => (word === 'none' ? value === null : word === 'late' ? open && inside(wordRange('late', today)) : inside(wordRange(word, today))))
}

/** What a row gives for each field: its value(s), its day with whether it is still open, its number. */
export type RowValues<Spec extends ListFilterSpec, Row> = {
  readonly [Key in KeyOf<Spec>]: FieldOf<Spec, Key>['kind'] extends 'choice'
    ? (row: Row) => string | null | undefined | readonly (string | null | undefined)[]
    : FieldOf<Spec, Key>['kind'] extends 'day'
      ? (row: Row) => string | null | undefined | { readonly day: string | null | undefined; readonly open: boolean }
      : (row: Row) => number | null | undefined
}

/**
 * The test of a list whose rows are all in memory (read whole, or computed in code): true when a row meets every ask. A day
 * field's value is a day (`2026-12-31`); an instant is turned into its business day by the list first.
 */
export function rowTest<const Spec extends ListFilterSpec, Row>(spec: Spec, asks: ReadonlyMap<string, Ask>, values: RowValues<Spec, Row>, today: string): (row: Row) => boolean {
  const tests = spec.fields.flatMap((field): ((row: Row) => boolean)[] => {
    const ask = asks.get(field.key)
    if (!ask) return []
    const of = values[field.key as KeyOf<Spec>] as (row: Row) => unknown
    if (ask.kind === 'choice') {
      return [
        (row) => {
          const value = of(row) as string | null | undefined | readonly (string | null | undefined)[]
          return (Array.isArray(value) ? value : [value]).some((entry) => typeof entry === 'string' && ask.values.includes(entry))
        },
      ]
    }
    if (ask.kind === 'day') {
      return [
        (row) => {
          const value = of(row) as string | null | undefined | { readonly day: string | null | undefined; readonly open: boolean }
          return value !== null && typeof value === 'object' ? dayPasses(ask, value.day, today, value.open) : dayPasses(ask, value, today)
        },
      ]
    }
    return [
      (row) => {
        const value = of(row) as number | null | undefined
        return typeof value === 'number' && (ask.min === null || value >= ask.min) && (ask.max === null || value <= ask.max)
      },
    ]
  })
  return (row) => tests.every((test) => test(row))
}
