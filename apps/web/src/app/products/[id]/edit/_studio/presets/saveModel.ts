/** "Save as preset": the wire of `/api/wizard-templates/from-listing`, and how a preset reads in words. Pure. */
import type { PresetTarget } from './fillModel'
import { placeWord, plural } from '../../../../_tabs/places'

type Bag = Record<string, unknown>
export interface SavePlan {
  product: { id: string; name: string; sku: string }; place: { key: string; name: string; account: string }; listing: 'NONE' | 'DRAFT' | 'LIVE'
  defaults: Bag; examples: Partial<Record<'parentSku' | 'childSku', { of: string; here: string }>>; left: Array<{ what: string; why: string }>; places: Array<{ key: string; name: string }>; token: string
}
/** A preset that has the name already. */
export interface NamedPreset { id: string; name: string; builtIn: boolean; updatedAt: string; channels: Array<{ platform: string; marketplace: string }>; defaults: Bag }
export interface Line { key: string; what: string; value: string; small: string | null }

const bag = (v: unknown): Bag => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Bag) : {})
const AXES = new Set(['size', 'color', 'colour', 'style', 'material', 'taglia', 'colore'])
/** "SIZE_NAME/COLOR_NAME" and "SIZE_COLOR" both read "Size, then colour". */
export function kindWords(code: string): string {
  const plain = (part: string) => part.replace(/_?(?:name|type)$/i, '').replace(/_+/g, ' ').trim().toLowerCase().replace(/\bcolor\b/, 'colour'), loose = code.split('_').filter((w) => !/^(?:name|type)$/i.test(w))
  const parts = (code.includes('/') ? code.split('/') : loose.length > 1 && loose.every((w) => AXES.has(w.toLowerCase())) ? loose : [code]).map((p) => plain(p) || p.toLowerCase()).filter(Boolean), words = parts.join(', then ')
  return words.charAt(0).toUpperCase() + words.slice(1)
}
const WAY: Record<string, string> = { shared: 'The same as the product', 'per-marketplace': 'The product’s, with the market behind it' }
const SKU = [['parentSku', 'SKU of the product'], ['childSku', 'SKU of a size']] as const
const market = (key: string) => { const [channel, code = ''] = key.split(':'); return placeWord(channel, code) }

/** What a preset holds, one line for each value. `examples`: how this listing does it now. */
export function valuesOf(defaults: Bag, examples: SavePlan['examples'] = {}): Line[] {
  const variations = bag(defaults.variations), sku = bag(defaults.skuStrategy), out: Line[] = [], kind = variations.commonTheme
  if (typeof kind === 'string' && kind.trim()) out.push({ key: 'kind', what: 'The kind of variants', value: kindWords(kind.trim()), small: kind.trim() })
  for (const [key, value] of Object.entries(bag(variations.themeByChannel))) out.push({ key: `kind:${key}`, what: `The kind of variants on ${market(key)}`, value: kindWords(String(value)), small: String(value) })
  for (const [key, what] of SKU) { const way = sku[key], e = examples[key]; if (typeof way === 'string') out.push({ key, what, value: WAY[way] ?? way, small: e ? (e.here === e.of ? e.here : `${e.of} is ${e.here} here`) : null }) }
  if (typeof sku.fbaFbm === 'string') out.push({ key: 'fbaFbm', what: 'SKU for FBA and FBM', value: sku.fbaFbm === 'suffixed' ? 'With an ending for each' : 'The same for both', small: null })
  for (const [key, value] of Object.entries(bag(variations.customAttributesByChannel))) if (Array.isArray(value) && value.length) out.push({ key: `own:${key}`, what: `Own variant fields on ${market(key)}`, value: value.join(', '), small: null })
  return out
}
export const placesOf = (channels: NamedPreset['channels']) => channels.map((c) => `${c.platform}:${c.marketplace}`)
const placeNames = (keys: readonly string[], plan: SavePlan) => keys.map((k) => plan.places.find((p) => p.key === k)?.name ?? market(k))

/** What replacing the old preset changes: old → new, only what is not the same. Null = it leaves the preset. */
export function changesOf(old: NamedPreset, plan: SavePlan, places: readonly string[]): Array<{ key: string; what: string; was: string | null; value: string | null }> {
  const before = valuesOf(old.defaults), after = valuesOf(plan.defaults), had = placesOf(old.channels), out: Array<{ key: string; what: string; was: string | null; value: string | null }> = []
  if ([...had].sort().join() !== [...places].sort().join()) out.push({ key: 'places', what: 'Counts for', was: placeNames(had, plan).join(', ') || null, value: placeNames(plan.places.map((p) => p.key).filter((k) => places.includes(k)), plan).join(', ') || null })
  for (const key of new Set([...before, ...after].map((l) => l.key))) { const a = before.find((l) => l.key === key), b = after.find((l) => l.key === key); if (a?.value !== b?.value) out.push({ key, what: (b ?? a)!.what, was: a?.value ?? null, value: b?.value ?? null }) }
  return out
}

export const tidyName = (name: string) => name.replace(/\s+/g, ' ').trim()
export const namePath = (name: string) => `/wizard-templates?${new URLSearchParams({ name: tidyName(name), limit: '10' })}`
/** What the window knows about the name. */
export type NameState = { kind: 'empty' | 'asking' | 'free' | 'unknown' } | { kind: 'builtIn'; name: string } | { kind: 'many'; name: string; n: number } | { kind: 'taken'; preset: NamedPreset }
export const nameState = (rows: readonly NamedPreset[]): NameState => (!rows.length ? { kind: 'free' } : rows.some((r) => r.builtIn) ? { kind: 'builtIn', name: rows.find((r) => r.builtIn)!.name } : rows.length > 1 ? { kind: 'many', name: rows[0].name, n: rows.length } : { kind: 'taken', preset: rows[0] })
export function nameWords(state: NameState): string {
  switch (state.kind) {
    case 'asking': return 'Nexus looks if this name is free…'
    case 'free': return 'This name is free.'
    case 'builtIn': return `“${state.name}” comes from Nexus and stays as it is. Take another name.`
    case 'many': return `${plural(state.n, 'preset')} have this name. Take another one.`
    case 'taken': return `“${state.preset.name}” is there already. Take another name, or:`
    default: return ''
  }
}
/** Why the preset cannot be saved now; null = it can. */
export function saveStop(plan: SavePlan | null, name: string, state: NameState, replace: boolean, places: readonly string[]): string | null {
  if (!plan) return 'One moment…'
  if (!Object.keys(plan.defaults).length) return 'There is nothing here that a preset can hold.'
  if (!tidyName(name)) return 'Give the preset a name.'
  if (!places.length) return 'Tick at least one place.'
  if (state.kind === 'asking') return nameWords(state)
  if (state.kind === 'builtIn' || state.kind === 'many') return 'Take another name.'
  return state.kind === 'taken' && !replace ? 'Take another name, or tick “Replace it”.' : null
}
export const saveBody = ({ productId, channel, market: at, accountId }: PresetTarget, plan: SavePlan, name: string, state: NameState, replace: boolean, places: readonly string[]) => ({
  productId, channel, market: at, accountId, token: plan.token, name: tidyName(name), places: plan.places.map((p) => p.key).filter((k) => places.includes(k)),
  replace: replace && state.kind === 'taken' ? { id: state.preset.id, updatedAt: state.preset.updatedAt } : null,
})
/** The listing of eBay keeps the SKU of the product whatever a preset says ("Fill from a preset" leaves it out there). */
export const ebayNote = (plan: SavePlan, places: readonly string[]) => (places.some((p) => p.startsWith('EBAY:')) && Object.values(bag(plan.defaults.skuStrategy)).includes('per-marketplace') ? 'On eBay a preset leaves the SKUs as they are.' : null)
export const savedWords = (name: string, replaced: boolean) => (replaced ? `The preset “${name}” is replaced. No listing changed.` : `“${name}” is saved as a preset. No listing changed.`)
export const undoneWords = (back: 'gone' | 'old') => (back === 'gone' ? 'The new preset is gone again.' : 'The old preset is back as it was.')
