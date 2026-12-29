/** Suppliers › Products and costs — what is typed and not saved yet, and what a new cost does to one sale. Pure. */
import { typedCents, typedWhole } from '@/lib/typed-money'
import type { Cents } from '../_buying/types'
import type { SupplierProductRow, SupplierSize } from './supplierTypes'

/** By product: only the fields that were typed. A field of the row counts for all its sizes. */
export interface SizeEdit { /** null: not known. */ costCents?: number | null; supplierSku?: string; factoryName?: string; factorySize?: string; moq?: number; casePack?: number | null; leadTimeDaysOverride?: number | null; productionTimeDaysOverride?: number | null; productionUnitsPerDayOverride?: number | null; shippingTimeDaysOverride?: number | null
  /** The text of a number field, while it is typed or while Nexus cannot read it: it stays there, red, and holds the button. */
  typed?: Partial<Record<NumberField, string>>
}
export type NumberField = 'costCents' | 'moq' | 'casePack' | 'leadTimeDaysOverride' | 'productionTimeDaysOverride' | 'productionUnitsPerDayOverride' | 'shippingTimeDaysOverride'
export type CostEdits = Readonly<Record<string, SizeEdit>>
export type SizeField = Exclude<keyof SizeEdit, 'typed'>
const fieldsOf = (typed: SizeEdit) => (Object.keys(typed) as Array<keyof SizeEdit>).filter((k): k is SizeField => k !== 'typed')

export const valueOf = <K extends SizeField>(e: SupplierSize, edits: CostEdits, field: K): SizeEdit[K] | SupplierSize[K] => { const typed = edits[e.productId]; return typed && field in typed ? typed[field] : e[field] }
const clean = (v: unknown) => (typeof v === 'string' ? v.trim() || null : v ?? null)
const differs = (e: SupplierSize, typed: SizeEdit) => fieldsOf(typed).filter((k) => clean(typed[k]) !== clean(e[k]))

/** Types a value into sizes; a value that is what it was takes the edit away again. */
export function typeInto(edits: CostEdits, sizes: readonly SupplierSize[], next: SizeEdit): CostEdits {
  const out: Record<string, SizeEdit> = { ...edits }
  for (const e of sizes) {
    const typed = { ...out[e.productId], ...next }
    for (const k of fieldsOf(typed)) if (clean(typed[k]) === clean(e[k])) delete typed[k]
    if (typed.typed && !Object.keys(typed.typed).length) delete typed.typed
    if (Object.keys(typed).length) out[e.productId] = typed; else delete out[e.productId]
  }
  return out
}
const textsOf = (typed: SizeEdit['typed']) => Object.entries(typed ?? {}) as Array<[NumberField, string]>
const read = (field: NumberField, text: string) => (field === 'costCents' ? typedCents(text) : typedWhole(text))
/** Types a text into a number field of these sizes. One that cannot be read changes no value: it stands there until it is right. */
export function typeText(edits: CostEdits, sizes: readonly SupplierSize[], field: NumberField, text: string): CostEdits {
  const value = read(field, text)
  let out = edits
  for (const e of sizes) out = typeInto(out, [e], { ...(value === undefined ? {} : { [field]: field === 'moq' ? value || 1 : value }), typed: { ...out[e.productId]?.typed, [field]: text } } as SizeEdit)
  return out
}
/** A field was left: what was read is shown as a number again. */
export function settle(edits: CostEdits, sizes: readonly SupplierSize[]): CostEdits {
  let out = edits
  for (const e of sizes) { const typed = out[e.productId]?.typed; if (typed) out = typeInto(out, [e], { typed: Object.fromEntries(textsOf(typed).filter(([k, text]) => read(k, text) === undefined)) as SizeEdit['typed'] }) }
  return out
}
export const textOf = (e: SupplierSize, edits: CostEdits, field: NumberField): string | undefined => edits[e.productId]?.typed?.[field]
export const isUnread = (field: NumberField, text: string | undefined): boolean => text !== undefined && read(field, text) === undefined
/** A red field: which one. Nothing is saved while there is one. */
export function unreadEdit(rows: readonly SupplierProductRow[], edits: CostEdits): string | null {
  for (const r of rows) for (const e of r.each) for (const [k, text] of textsOf(edits[e.productId]?.typed)) if (isUnread(k, text)) return `"${text.trim()}" at ${[r.name, r.colour].filter(Boolean).join(' ')}, ${e.label} is no ${k === 'costCents' ? 'price' : 'whole number'}: look at the red field`
  return null
}
export const changedRows = (rows: readonly SupplierProductRow[], edits: CostEdits): Array<{ key: string; fields: Array<'cost' | 'other'> }> => rows.flatMap((r) => {
  const fields = r.each.flatMap((e) => (edits[e.productId] ? differs(e, edits[e.productId]) : []))
  return fields.length ? [{ key: r.key, fields: [...new Set(fields.map((f) => (f === 'costCents' ? 'cost' as const : 'other' as const)))] }] : []
})
/** The body of "Save": sizes with the same change go together. */
export function toCostRows(rows: readonly SupplierProductRow[], edits: CostEdits): Array<{ productIds: string[] } & SizeEdit> {
  const by = new Map<string, { productIds: string[] } & SizeEdit>()
  for (const e of rows.flatMap((r) => r.each)) {
    const typed = edits[e.productId]
    if (!typed) continue
    const own = Object.fromEntries(differs(e, typed).map((k) => [k, clean(typed[k])])) as SizeEdit
    if (!Object.keys(own).length) continue
    const same = JSON.stringify(own); const have = by.get(same)
    if (have) have.productIds.push(e.productId); else by.set(same, { productIds: [e.productId], ...own })
  }
  return [...by.values()]
}

/** One value for the row, or null when the sizes differ. */
export function sameOf<K extends SizeField>(r: SupplierProductRow, edits: CostEdits, field: K): SizeEdit[K] | SupplierSize[K] | null {
  const values = r.each.map((e) => valueOf(e, edits, field))
  return values.length && values.every((v) => v === values[0]) ? values[0] : null
}
/** What a new cost does: the real cost moves by its step, the profit against it. undefined: hidden; null: not known. */
export function effectOf(r: SupplierProductRow, edits: CostEdits, perEuro: number | null): { real: Cents; profit: Cents; before: Cents; diff: Cents } {
  const [old, now] = [r.costCents, sameOf(r, edits, 'costCents')]
  const diff = old == null || now == null ? (old === undefined ? undefined : null) : now - old
  const before = r.sale?.profitCents === undefined && r.sale ? undefined : r.sale?.profitCents ?? null
  if (r.realCostCents === undefined) return { real: undefined, profit: before, before, diff }
  if (diff === 0 || diff == null) return { real: r.realCostCents, profit: before, before, diff }
  const real = r.onTopCents != null && perEuro && now != null ? Math.round(now / perEuro) + r.onTopCents : null
  const profit = r.sale?.beforeCostCents === undefined && r.sale ? undefined : r.sale?.beforeCostCents != null && real != null ? r.sale.beforeCostCents - real : null
  return { real, profit, before, diff }
}
export const findRows = (rows: readonly SupplierProductRow[], q: string) => { const words = q.trim().toLowerCase(); return words ? rows.filter((r) => [r.name, r.colour, r.sku, r.theirNumber, ...r.each.flatMap((e) => [e.sku, e.supplierSku])].some((v) => v?.toLowerCase().includes(words))) : [...rows] }
