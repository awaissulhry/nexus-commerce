/** Settings › Catalog set-up › Attributes — the list, its filters and the form. Pure. */
import { finds } from '../../../_shared/plain-list/plainList'
import { channelWord, codeFrom, codeProblem, hasChoices } from '../catalogWords'

export interface GroupRow { id: string; code: string; label: string; description: string | null; _count?: { attributes: number } }
export interface AttributeRow {
  id: string
  code: string
  label: string
  description: string | null
  groupId: string
  type: string
  localizable: boolean
  scope: string
  archivedAt?: string | null
  group?: { id: string; code: string; label: string }
  _count?: { options: number; familyAttributes: number }
}
export interface ChoiceRow { id: string; code: string; label: string; archivedAt?: string | null }
/** `/attributes/usage`: which connected channels take the attribute. */
export interface UsageRow { code: string; usedBy: string[]; requiredBy: string[]; dormant: boolean }

export type Show = { group: string | null; only: 'archived' | 'unused' | null; search: string }
export const NO_FILTER: Show = { group: null, only: null, search: '' }
export const isUnused = (row: AttributeRow, usage: ReadonlyMap<string, UsageRow> | null): boolean => !row.archivedAt && !(row._count?.familyAttributes ?? 0) && usage?.get(row.code)?.dormant === true
export function attributesShown(rows: readonly AttributeRow[], show: Show, usage: ReadonlyMap<string, UsageRow> | null): AttributeRow[] {
  return rows.filter((row) => (show.only === 'archived' ? !!row.archivedAt : !row.archivedAt) && (show.only !== 'unused' || isUnused(row, usage)) && (show.group === null || row.groupId === show.group) && finds(show.search, row.label, row.code, row.description, row.group?.label))
}
/** How often a chip would show something: the same rule as the list, without the search. */
export const countOf = (rows: readonly AttributeRow[], show: Partial<Show>, usage: ReadonlyMap<string, UsageRow> | null): number => attributesShown(rows, { ...NO_FILTER, ...show }, usage).length

export function usageWords(row: AttributeRow, usage: ReadonlyMap<string, UsageRow> | null): { words: string; quiet: boolean } {
  if (row.archivedAt) return { words: 'Archived', quiet: true }
  if (!usage) return { words: '…', quiet: true }
  const own = usage.get(row.code)
  return own?.usedBy.length ? { words: own.usedBy.map(channelWord).join(', '), quiet: false } : { words: 'Only in Nexus', quiet: true }
}
export const marksOf = (row: AttributeRow): string[] => [row.scope === 'per_variant' ? 'each size its own' : '', row.localizable ? 'each language its own' : ''].filter(Boolean)

export interface AttributeForm { label: string; code: string; /** The person typed the code, so the name does not change it any more. */ ownCode: boolean; description: string; groupId: string; type: string; perSize: boolean; perLanguage: boolean }
export const newForm = (groupId: string): AttributeForm => ({ label: '', code: '', ownCode: false, description: '', groupId, type: 'text', perSize: false, perLanguage: false })
export const formOf = (row: AttributeRow): AttributeForm => ({ label: row.label, code: row.code, ownCode: true, description: row.description ?? '', groupId: row.groupId, type: row.type, perSize: row.scope === 'per_variant', perLanguage: row.localizable })
export const codeOf = (f: Pick<AttributeForm, 'label' | 'code' | 'ownCode'>): string => (f.ownCode ? f.code : codeFrom(f.label))
/** A choice keeps a code and each language has its own word for it, so it cannot be "each language its own" (the server's rule). */
export const perLanguageHeld = (type: string): string | null => (hasChoices(type) ? 'Each market shows its own word for a choice already.' : null)
const shared = (f: AttributeForm) => ({ label: f.label.trim(), description: f.description.trim() || null, groupId: f.groupId, scope: f.perSize ? 'per_variant' : 'global', localizable: f.perLanguage && perLanguageHeld(f.type) === null })
export const createBody = (f: AttributeForm) => ({ ...shared(f), code: codeOf(f), type: f.type })
/** Kind and code never change: products keep their values under them. */
export const changeBody = (f: AttributeForm) => shared(f)
export function whyHeld(f: AttributeForm): string | null {
  if (!f.label.trim()) return 'Give it a name first.'
  const code = codeOf(f)
  if (!code) return 'Give it a code first.'
  return codeProblem(code) ?? (f.groupId ? null : 'Choose a group.')
}
