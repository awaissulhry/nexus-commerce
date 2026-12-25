/** Settings › Catalog set-up › Families — the tree, one family, and what a deletion does. Pure. */
import { finds } from '../../../_shared/plain-list/plainList'
import { plural } from '../../../channels/_lib/words'
import { channelWord, codeFrom, codeProblem, kindWords } from '../catalogWords'

export interface FamilyRow { id: string; code: string; label: string; description: string | null; parentFamilyId: string | null; _count?: { products: number; familyAttributes: number; childFamilies: number } }
export interface FamilyInTree extends FamilyRow { depth: number }

/** Every family under the one above it, by name. A row whose parent is not in the list stands at the top; nothing is lost in a circle. */
export function treeOf(rows: readonly FamilyRow[]): FamilyInTree[] {
  const ids = new Set(rows.map((one) => one.id)), under = new Map<string | null, FamilyRow[]>()
  for (const one of [...rows].sort((a, b) => a.label.localeCompare(b.label))) { const above = one.parentFamilyId && ids.has(one.parentFamilyId) ? one.parentFamilyId : null; under.set(above, [...(under.get(above) ?? []), one]) }
  const out: FamilyInTree[] = [], seen = new Set<string>()
  const walk = (above: string | null, depth: number) => { for (const one of under.get(above) ?? []) { if (seen.has(one.id)) continue; seen.add(one.id); out.push({ ...one, depth }); walk(one.id, depth + 1) } }
  walk(null, 0)
  for (const one of rows) if (!seen.has(one.id)) out.push({ ...one, depth: 0 })
  return out
}
/** With a search the found families stand alone: a family above that does not fit would look like a find. */
export const familiesShown = (rows: readonly FamilyRow[], search: string): FamilyInTree[] => (search.trim() ? treeOf(rows).filter((one) => finds(search, one.label, one.code, one.description)).map((one) => ({ ...one, depth: 0 })) : treeOf(rows))
/** Under which families it can stand: never under itself or under one that stands under it (the server refuses it). */
export function possibleAbove(rows: readonly FamilyRow[], id: string | null): FamilyInTree[] {
  const tree = treeOf(rows), start = tree.findIndex((one) => one.id === id)
  if (start < 0) return tree
  let end = start + 1
  while (end < tree.length && tree[end].depth > tree[start].depth) end++
  return [...tree.slice(0, start), ...tree.slice(end)]
}

export interface FamilyForm { label: string; code: string; ownCode: boolean; description: string; above: string }
export const newFamily = (above = ''): FamilyForm => ({ label: '', code: '', ownCode: false, description: '', above })
export const formOf = (one: Pick<FamilyRow, 'label' | 'code' | 'description' | 'parentFamilyId'>): FamilyForm => ({ label: one.label, code: one.code, ownCode: true, description: one.description ?? '', above: one.parentFamilyId ?? '' })
export const codeOf = (f: FamilyForm): string => (f.ownCode ? f.code : codeFrom(f.label))
export const changeBody = (f: FamilyForm) => ({ label: f.label.trim(), description: f.description.trim() || null, parentFamilyId: f.above || null })
export const createBody = (f: FamilyForm) => ({ ...changeBody(f), code: codeOf(f) })
export function whyHeld(f: FamilyForm): string | null {
  if (!f.label.trim()) return 'Give it a name first.'
  return codeOf(f) ? codeProblem(codeOf(f)) ?? null : 'Give it a code first.'
}
/** What a deletion does, one line each. There is no way back: the products forget to which family they belonged. */
export function deletionWords(_one: Pick<FamilyRow, 'label'>, count: { products: number; attributes: number; under: number }): string[] {
  return [
    count.products ? `${plural(count.products, 'product')} ${count.products === 1 ? 'has' : 'have'} no family any more. Their values stay.` : 'No product is in it.',
    ...(count.under ? [`${plural(count.under, 'family', 'families')} under it ${count.under === 1 ? 'stands' : 'stand'} at the top then.`] : []),
    ...(count.attributes ? [`Its list of ${plural(count.attributes, 'attribute')} goes away. The attributes themselves stay.`] : []),
  ]
}

// ── One family ──
export interface OwnLink { id: string; attributeId: string; required: boolean; channels: string[]; sortOrder: number; attribute: { id: string; code: string; label: string; type: string; groupId: string } }
export interface FamilyDetail extends Omit<FamilyRow, '_count'> { parentFamily: { id: string; code: string; label: string } | null; childFamilies: Array<{ id: string; code: string; label: string }>; familyAttributes: OwnLink[]; _count: { products: number } }
export interface Effective { attributeId: string; required: boolean; channels: string[]; sortOrder: number; /** 'self', or the id of the family above that brings it. */ source: string }

export const inOrder = (links: readonly OwnLink[]): OwnLink[] => [...links].sort((a, b) => a.sortOrder - b.sortOrder || a.attribute.label.localeCompare(b.attribute.label))
export const CHANNELS = ['AMAZON', 'EBAY', 'SHOPIFY', 'ETSY'] as const
/** The channels to choose from: ours, and any other one that stands in the row already. */
export const channelChoices = (chosen: readonly string[]) => [...new Set<string>([...CHANNELS, ...chosen])].map((value) => ({ value, label: channelWord(value) }))
export const needWords = (link: Pick<Effective, 'required' | 'channels'>): string => (!link.required ? 'Can stay empty' : link.channels.length ? `Needed on ${link.channels.map(channelWord).join(', ')}` : 'Needed everywhere')
export interface PoolRow { id: string; code: string; label: string; type: string; archivedAt?: string | null; group?: { label: string } }
/** What can be added: not archived, and not here already, from itself or from above. */
export function addable(pool: readonly PoolRow[], own: readonly OwnLink[], effective: readonly Effective[]) {
  const here = new Set([...own.map((one) => one.attributeId), ...effective.map((one) => one.attributeId)])
  return pool.filter((one) => !one.archivedAt && !here.has(one.id)).sort((a, b) => a.label.localeCompare(b.label)).map((one) => ({ value: one.id, label: one.label, detail: [one.group?.label, kindWords(one.type), one.code].filter(Boolean).join(' · ') }))
}
