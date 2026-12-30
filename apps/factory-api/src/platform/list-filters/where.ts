import { ForbiddenError, ValidationError } from '@nexus/factory-domain/core/errors'
import { holds, type Actor } from '@nexus/factory-domain/core/permissions'
import { businessDayRange, type BusinessDate } from '@nexus/factory-domain/core/time'
import { readTerm, wordRange, type Ask, type ChoiceAsk, type DayAsk, type FieldOf, type KeyOf, type ListFilterSpec, type RangeAsk } from '@nexus/factory-domain/views/filters/spec'
import type { DayRange } from '@nexus/factory-domain/views/quick/relative'

/**
 * N33 — the filter bar's term on the server: a list's read, its counts and its Export file all call `asksOf` with the list's ONE
 * description (factory-domain views/filters/lists) and turn what it asks into their own question with `filterWhere`. The result
 * only ever NARROWS: it is put beside the list's own wall (`{ AND: [wall, …] }`), never in its place.
 */

/** What the term asks, by field. A field the list does not know or a wrong value: 400. A field the person may not use: 403. */
export function asksOf(actor: Actor, spec: ListFilterSpec, term: string | undefined | null): ReadonlyMap<string, Ask> {
  const { asks, refused, problems } = readTerm(spec, term, (permission) => holds(actor, permission))
  if (problems.length > 0) throw new ValidationError('This list does not know one of these filters.', problems, 'Questo elenco non conosce uno di questi filtri.')
  if (refused.length > 0) throw new ForbiddenError('One of these filters is not available to you.', 'Uno di questi filtri non è per te.')
  return asks
}

type AskOf<Field> = Field extends { readonly kind: 'choice' } ? ChoiceAsk : Field extends { readonly kind: 'day' } ? DayAsk : RangeAsk

/** Each field of the list as its own question; `null`: the list answers this field itself (its value is computed in code). */
export type FieldWheres<Spec extends ListFilterSpec, Where> = { readonly [Key in KeyOf<Spec>]: ((ask: AskOf<FieldOf<Spec, Key>>) => Where) | null }

/** The asked fields as one where, every one of them (a field the list forgets does not compile). */
export function filterWhere<const Spec extends ListFilterSpec, Where extends object>(spec: Spec, asks: ReadonlyMap<string, Ask>, wheres: FieldWheres<Spec, Where>): { AND: Where[] } {
  return {
    AND: spec.fields.flatMap((field) => {
      const ask = asks.get(field.key)
      const where = wheres[field.key as KeyOf<Spec>] as ((ask: Ask) => Where) | null
      return ask && where ? [where(ask)] : []
    }),
  }
}

/** What a choice field asks (undefined: nothing), for a list that computes the field in code. */
export const choiceOf = (asks: ReadonlyMap<string, Ask>, key: string): readonly string[] | undefined => {
  const ask = asks.get(key)
  return ask?.kind === 'choice' ? ask.values : undefined
}

// ---- the columns ------------------------------------------------------------------------------------------------------------

/** `gte` / `lte` of a range (amounts in minor units, numbers). A row without the value is never inside. */
export const numberRange = (ask: RangeAsk): { gte?: number; lte?: number } => ({ ...(ask.min !== null ? { gte: ask.min } : {}), ...(ask.max !== null ? { lte: ask.max } : {}) })
export const amountRange = (ask: RangeAsk): { gte?: bigint; lte?: bigint } => ({ ...(ask.min !== null ? { gte: BigInt(ask.min) } : {}), ...(ask.max !== null ? { lte: BigInt(ask.max) } : {}) })

const midnight = (day: string): Date => new Date(`${day}T00:00:00.000Z`)

export interface DayColumn<Where> {
  /** The site's today. */
  readonly today: BusinessDate
  /** The where of a column's range, or of no day (`null`). */
  readonly column: (value: { gte?: Date; lte?: Date; lt?: Date } | null) => Where
  /** What "still open" means, for Late; absent: every row of the list is. */
  readonly open?: Where
  /** Rows that are late for another reason than the day (the floor said so): the word Late keeps them too. */
  readonly late?: Where
  /** The column is a moment, not a day: its days are this time zone's (the site's). Absent: a plain date column. */
  readonly zone?: string
}

/** A day field: its window AND any of its words. */
export function dayWhere<Where extends object>(ask: DayAsk, { today, column, open, late, zone }: DayColumn<Where>): { AND: (Where | { AND: Where[] } | { OR: (Where | { AND: Where[] })[] })[] } {
  const within = (range: DayRange): Where =>
    column(
      zone
        ? { ...(range.from ? { gte: businessDayRange(range.from, zone).start } : {}), ...(range.to ? { lt: businessDayRange(range.to, zone).end } : {}) }
        : { ...(range.from ? { gte: midnight(range.from) } : {}), ...(range.to ? { lte: midnight(range.to) } : {}) },
    )
  const words = ask.words.flatMap((word): (Where | { AND: Where[] })[] => {
    if (word === 'none') return [column(null)]
    const days = within(wordRange(word, today))
    if (word !== 'late') return [days]
    return [open ? { AND: [days, open] } : days, ...(late ? [late] : [])]
  })
  return { AND: [...(ask.from !== null || ask.to !== null ? [within({ from: ask.from, to: ask.to })] : []), ...(words.length > 0 ? [{ OR: words }] : [])] }
}
