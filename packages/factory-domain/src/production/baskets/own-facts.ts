import type { OwnColumnKind } from '../../sales/own-columns/rules'

/**
 * The line's own columns on the worker's basket (owb- order workflow, S5 LM round 4, owb-fl-lm13; LF look/S5.md row 4; design
 * plan.md § 5zi C "Where the factory reads them": "on the worker's basket: the short facts as chips, a comment as one line 'The
 * customer says: …'"; prototype P/oplus.js custSays, lcHas). The customer's columns ON the basket's order, in the order's own
 * order, that hold something on the basket's line — each as ONE floor fact:
 *
 *   TEXT      its words (the phone: one line "The customer says: …" under the chips)
 *   YES_NO    only a Yes is a fact (P lcHas: a "No" is not shown); the phone's chip reads the column's name ("Remake")
 *   CHOICE    the choice ("Made to measure")
 *   NUMBER    the number as its text, never read as money ("Rider number: 19"; the reader's decimal text, trimmed)
 *   DATE      the day 'YYYY-MM-DD' (the phone words it in its language)
 *
 * Read only through S1's reader (api modules/sales/own-columns/read.ts ownColumnsOf: a column switched off is not there). Own
 * columns hold no price; the floor face adds no customer name and no money. Pure, so the tests hold it.
 */

export interface BasketOwnFact {
  readonly columnId: string
  /** The column's name, as the customer named it. */
  readonly name: string
  readonly kind: OwnColumnKind
  /** The value as text: words, a choice, a number's text, a day; 'yes' for a Yes. */
  readonly value: string
}

export interface OwnColumnOnRecord {
  readonly id: string
  readonly name: string
  readonly kind: OwnColumnKind
}

/** The basket line's own facts (see the file's head): `used` = the record's columns in order, `values` = its line's, by column. */
export function basketOwnFacts(used: readonly OwnColumnOnRecord[], values: Readonly<Record<string, { readonly value: string | number | boolean | null }>> | undefined): BasketOwnFact[] {
  if (!values) return []
  const facts: BasketOwnFact[] = []
  for (const column of used) {
    const value = values[column.id]?.value ?? null
    const text = column.kind === 'YES_NO' ? (value === true ? 'yes' : '') : typeof value === 'string' || typeof value === 'number' ? String(value).trim() : ''
    if (text === '' || facts.some((fact) => fact.columnId === column.id)) continue
    facts.push({ columnId: column.id, name: column.name, kind: column.kind, value: text })
  }
  return facts
}
