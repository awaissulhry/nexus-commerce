import { z } from 'zod'
import { inWords, type Issue } from '../../core/errors'

/**
 * N33 — the filter bar's ONE address term `f` (Owner 2026-12-17: "Wherever there is a grid … we should have a filter bar"), in
 * the same form as the custom fields' `cf` (../../fields/filters): clauses separated by `;`.
 *
 *   status:RELEASED,ON_HOLD     the value is one of these (codes, ids)
 *   due:late,this-week          a day field's words (./spec DAY_WORDS): a saved view keeps the word, never a date
 *   due>=2026-12-01             from a day / an amount in whole minor units / a number     due<=2026-12-09   to it
 *
 * Between fields AND, inside a field OR. One term, so Back, a copied link, a saved view (../state) and the export carry the
 * whole bar with no work of their own. What a list understands is its spec (./spec); this file only reads and writes the words.
 * A value's own `,` `;` `%` are percent-encoded. Pure.
 */

export type FilterOp = 'any' | 'gte' | 'lte'

export interface FilterClause {
  readonly key: string
  readonly op: FilterOp
  /** `any`: the values (one or more); `gte` / `lte`: one. */
  readonly values: readonly string[]
}

/** `term`: a saved view keeps at most 2 000 characters of address (../state VIEW_LIMITS.query), the other terms included. */
export const FILTER_LIMITS = Object.freeze({ clauses: 24, values: 30, value: 120, term: 1500, search: 60 })

/** The term's name in the address and in every list's query. A page's second grid uses `f2`, its third `f3` (like `<page>.2`). */
export const FILTER_TERM = 'f'
/** What the API names in a problem's path. */
const PATH = 'query/f'

const KEY = /^[a-z][A-Za-z0-9]{0,39}$/
const CLAUSE = /^([a-z][A-Za-z0-9]{0,39})(:|>=|<=)(.*)$/

const encode = (value: string): string => value.replace(/[%,;]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`)
const decode = (value: string): string => value.replace(/%(25|2C|3B)/gi, (_, hex: string) => String.fromCharCode(Number.parseInt(hex, 16)))

/** A list's `f` in its strict query: any text of a sane length; what it says is checked against the list's spec when it is read. */
export const filterTerm = () => z.string().trim().max(FILTER_LIMITS.term).optional()

/** The clauses of a term, or its problems. The same field and sign twice: the last one counts. */
export function parseTerm(term: string | undefined | null): { readonly clauses: readonly FilterClause[]; readonly problems: readonly Issue[] } {
  if (!term || term.trim() === '') return { clauses: [], problems: [] }
  const problems: Issue[] = []
  const parts = term.split(';').map((part) => part.trim()).filter((part) => part !== '')
  if (parts.length > FILTER_LIMITS.clauses) problems.push({ path: PATH, ...inWords(`At most ${FILTER_LIMITS.clauses} filters at once.`, `Al massimo ${FILTER_LIMITS.clauses} filtri insieme.`) })
  const clauses = new Map<string, FilterClause>()
  for (const part of parts.slice(0, FILTER_LIMITS.clauses)) {
    const match = CLAUSE.exec(part)
    if (!match) {
      problems.push({ path: PATH, ...inWords(`"${part.slice(0, 80)}" is not a filter (field:value, field>=value, field<=value).`, `«${part.slice(0, 80)}» non è un filtro (campo:valore, campo>=valore, campo<=valore).`) })
      continue
    }
    const [, key, sign, rest] = match as unknown as [string, string, string, string]
    const op: FilterOp = sign === ':' ? 'any' : sign === '>=' ? 'gte' : 'lte'
    const raw = op === 'any' ? rest.split(',') : [rest]
    const values = [...new Set(raw.map((value) => decode(value.trim())).filter((value) => value !== ''))]
    if (values.length === 0 || values.length > FILTER_LIMITS.values || values.some((value) => value.length > FILTER_LIMITS.value)) {
      problems.push({ path: PATH, ...inWords(`"${key}": give 1 to ${FILTER_LIMITS.values} values.`, `«${key}»: scrivi da 1 a ${FILTER_LIMITS.values} valori.`) })
      continue
    }
    clauses.set(`${key}${op}`, { key, op, values })
  }
  return { clauses: [...clauses.values()], problems }
}

/** The term of these clauses ('' for none), its fields in their given order. */
export function formatTerm(clauses: readonly FilterClause[]): string {
  return clauses
    .filter((clause) => KEY.test(clause.key) && clause.values.length > 0)
    .map((clause) => (clause.op === 'any' ? `${clause.key}:${clause.values.map(encode).join(',')}` : `${clause.key}${clause.op === 'gte' ? '>=' : '<='}${encode(clause.values[0]!)}`))
    .join(';')
}

/** Two terms that ask the same, whatever the order of their fields and values. */
export function sameTerm(a: string | undefined | null, b: string | undefined | null): boolean {
  const canonical = (term: string | undefined | null) => parseTerm(term).clauses.map((clause) => formatTerm([{ ...clause, values: [...clause.values].sort() }])).sort().join(';')
  return canonical(a) === canonical(b)
}
