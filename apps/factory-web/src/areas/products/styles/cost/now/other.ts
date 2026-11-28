import { OTHER_COST_KINDS, type OtherCostKind, type OtherCostRow } from './api'
import type { ComponentLine, Words } from './model'

/**
 * owb-pd-lm6 (S4 look match; prototype cost.js otherOf, CX_KINDS, costX, costXAdd, costXDel; walk 101 "Cost now goes up by € 6.50") —
 * the pure side of the "Other costs" rows of "Cost of one piece, now" and the row "Another cost of one piece… · kind · € · Add a cost":
 * the prototype's rules and words (a name once per list whatever its case; an amount above 0, up to 99999), the kind of a row, and
 * which line of the live components is one of these rows (the server counts each as a TYPED line with its own note). No React, no API.
 */

/** The note the server writes on the live components' line of an other cost (factory-domain costing/other-costs OTHER_COST_NOTE). */
export const OTHER_COST_NOTE = "From the product's other costs of one piece."

export const OTHER_NAME_MAX = 60
export const OTHER_AMOUNT_MAX = 99999

/** A kind as the web draws it: one it does not know yet is Other. */
export const kindOf = (category: string): OtherCostKind => ((OTHER_COST_KINDS as readonly string[]).includes(category) ? (category as OtherCostKind) : 'OTHER')

/** A line of the live components that is one of the product's other costs (drawn as its editable row, not twice). */
export function isOtherCostLine(line: Pick<ComponentLine, 'source' | 'note' | 'label'>, rows: readonly Pick<OtherCostRow, 'name'>[]): boolean {
  if (line.note === OTHER_COST_NOTE) return true
  return line.source === 'TYPED' && line.label !== null && rows.some((row) => sameName(row.name, line.label!))
}

/** The same name, whatever its letter case (the list keeps each once). */
export const sameName = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase()

/** An amount as typed ("6.5", "6,50", "€ 6.50") → the decimal sent ("6.50"); null: not an amount above 0 and at most 99999. */
export function amountOf(typed: string): string | null {
  const text = typed.trim().replace(/^€\s*/, '').replace(',', '.')
  if (!/^\d{1,5}(\.\d{1,6})?$/.test(text)) return null
  const value = Number(text)
  if (!(value > 0) || value > OTHER_AMOUNT_MAX) return null
  return /\.\d{3,}$/.test(text) ? text : value.toFixed(2)
}

/** An amount as the row's field shows it: two decimals. */
export const amountShown = (amount: string): string => (Number.isFinite(Number(amount)) ? Number(amount).toFixed(2) : amount)

/** What is typed in the row "Another cost of one piece" (it stays when the press is refused). */
export interface OtherDraft {
  readonly name: string
  readonly category: OtherCostKind
  readonly amount: string
}

export const EMPTY_OTHER: OtherDraft = { name: '', category: 'FREIGHT', amount: '' }

/** Why "Add a cost" is refused (the prototype's words, in its order: the name, a name in the list, the amount); null: it adds. */
export function addRefusalOf(draft: OtherDraft, rows: readonly Pick<OtherCostRow, 'name'>[]): Words | null {
  const name = draft.name.trim()
  if (!name) return { key: 'other.bad.name' }
  if (rows.some((row) => sameName(row.name, name))) return { key: 'other.bad.dupNew' }
  if (amountOf(draft.amount) === null) return { key: 'other.bad.amount' }
  return null
}

/** A change of one row's field: the patch sent, or why it is refused (the old value stays); null: nothing changed. */
export function rowChangeOf(
  row: OtherCostRow,
  field: 'name' | 'category' | 'amount',
  typed: string,
  rows: readonly Pick<OtherCostRow, 'id' | 'name'>[],
): { readonly patch: { name?: string; category?: OtherCostKind; amount?: string } } | { readonly refused: Words } | null {
  if (field === 'name') {
    const name = typed.trim().slice(0, OTHER_NAME_MAX)
    if (!name) return { refused: { key: 'other.bad.nameKept' } }
    if (name === row.name) return null
    if (rows.some((other) => other.id !== row.id && sameName(other.name, name))) return { refused: { key: 'other.bad.dupKept' } }
    return { patch: { name } }
  }
  if (field === 'category') {
    const category = kindOf(typed)
    return category === kindOf(row.category) ? null : { patch: { category } }
  }
  const amount = amountOf(typed)
  if (amount === null) return { refused: { key: 'other.bad.amountKept', params: { name: row.name } } }
  return Math.abs(Number(amount) - Number(row.amount)) < 0.0000005 ? null : { patch: { amount } }
}

/** The refusals the server answers in words (409 a name taken, 400 an amount, 403 no cost right): their keys. */
export function otherRefusalOf(error: unknown): Words {
  const value = error as { kind?: string; issues?: ReadonlyArray<{ path?: unknown }> } | null
  const paths = (value?.issues ?? []).map((issue) => (typeof issue.path === 'string' ? issue.path : Array.isArray(issue.path) ? issue.path.join('/') : ''))
  if (value?.kind === 'conflict' && paths.some((path) => path.endsWith('name'))) return { key: 'other.bad.dupNew' }
  if (value?.kind === 'conflict') return { key: 'other.bad.stale' }
  if (paths.some((path) => path.endsWith('amount'))) return { key: 'other.bad.amount' }
  if (value?.kind === 'forbidden' || value?.kind === 'step_up') return { key: 'other.bad.forbidden' }
  return { key: 'other.bad.failed' }
}
