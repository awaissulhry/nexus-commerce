/**
 * Which loose sizes belong together, and in which family. Nexus only compares: names, SKUs, brand, kind and price, and it says
 * why. It never suggests a family under a family, and never a product that is listed two times. A person decides. Pure.
 */
import { garmentSizeRank } from '@nexus/shared/garment-size-order'
import { sharedSku } from '../numbers/products.js'
import { compareSizes } from '../reviews/review-fit.js'
import { colourKey, colourSizeOf, nameKey, sameWords } from './colour-size.js'
import { coloursOf, sameSize, sizeWord, type Unit } from './units.js'

export interface Suggestion {
  /** The products and the family, sorted: the answer "No" is kept under it. */
  key: string
  looseIds: string[]
  /** The family they go into; null = a new one. */
  familyId: string | null
  sure: number
  why: string[]
  look: string[]
  /** For a new family. */
  make: { sku: string; name: string } | null
}
export interface Held { productId: string; words: string }

const skuHead = (sku: string) => sku.toUpperCase()
const startsSame = (sku: string, family: string) => { const [a, b] = [skuHead(sku), skuHead(family)]; return a === b || (a.startsWith(b) && /[-_ ./]/.test(a[b.length] ?? '')) }
const list = (words: readonly string[]) => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`)
/** "S to L" for three or more sizes in a row of the scale, else the sizes themselves. */
const sizeSpan = (sizes: readonly string[]) => { const s = [...new Set(sizes)].sort(compareSizes); return s.length > 2 && s.every((x) => garmentSizeRank(x) !== null) ? `${s[0]} to ${s[s.length - 1]}` : list(s) }
/** The name of a family without the colour and size that a size's own name carries. */
const roots = (family: Unit) => [...new Set([nameKey(family.name), ...family.sizes.map((s) => nameKey(colourSizeOf({ name: s.name, sku: s.sku }).root))])]

export function fitOf(loose: Unit, family: Unit, money: (cents: number) => string): { sure: number; why: string[]; look: string[] } | null {
  const why: string[] = [], look: string[] = []
  const name = nameKey(loose.name), known = roots(family)
  let sure = 0
  if (known.includes(name)) { sure += 48; why.push('The name is the same as the family') } else {
    const near = Math.max(...known.map((r) => sameWords(name, r)))
    if (near < 0.75) { if (!startsSame(loose.sku, family.sku)) return null } else { sure += Math.round(near * 32); why.push('The name is nearly the same as the family') }
  }
  if (startsSame(loose.sku, family.sku)) { sure += 28; why.push(`The SKU starts the same: ${family.sku}`) }
  if (sure < 28) return null
  const brand = !loose.brand || !family.brand ? null : loose.brand.toLowerCase() === family.brand.toLowerCase()
  if (brand === false) { look.push(`The brand is different: ${loose.brand}, the family has ${family.brand}`); sure -= 25 } else sure += brand ? 5 : 2
  const kind = !loose.type || !family.type ? null : loose.type === family.type
  if (kind === false) { look.push(`The kind is different: ${loose.type}, the family has ${family.type}`); sure -= 15 } else sure += kind ? 5 : 2
  const mine = coloursOf(family).find((c) => c.key === colourKey(loose.sizes[0]?.colour ?? null))
  const colour = loose.sizes[0]?.colour ?? null, sizes = loose.sizes.map((s) => sizeWord(s.size))
  const twins = mine ? loose.sizes.filter((s) => mine.sizes.some((f) => sameSize(f.size, s.size))) : []
  if (twins.length) { look.push(`${list(twins.map((s) => sizeWord(s.size)))} ${twins.length === 1 ? 'is' : 'are'} in this family already`); sure -= 30 } else if (mine) { sure += 8; why.push(`${colour ?? 'The colour'} is there already, ${list(sizes)} ${sizes.length === 1 ? 'is' : 'are'} new`) } else if (colour) {
    const used = sizes.filter((z) => family.sizes.some((s) => sameSize(s.size, z)))
    sure += used.length ? 8 : 3
    why.push(used.length === sizes.length ? `${colour} is a new colour, ${sizeSpan(sizes)} ${sizes.length === 1 ? 'is a size' : 'are sizes'} you use there` : `${colour} is a new colour`)
  }
  const price = loose.priceCents, theirs = family.sizes.map((s) => s.priceCents).filter((p): p is number => p !== null)
  if (price !== null && theirs.length) {
    if (theirs.includes(price)) sure += 5
    else { look.push(`The price is different: ${money(price)}, the family has ${money(theirs.sort((a, b) => a - b)[Math.floor(theirs.length / 2)])}`); sure -= 14 }
  }
  if (loose.sizes.length === 1) sure -= 6
  return { sure: Math.max(1, Math.min(99, sure)), why, look }
}

/** The family a loose product fits best, or null. Under 50 of 100 Nexus says nothing. */
export function bestFamily(loose: Unit, families: readonly Unit[], money: (cents: number) => string): { family: Unit; sure: number; why: string[]; look: string[] } | null {
  if (!loose.sizes.some((s) => s.size || s.colour)) return null
  let best: { family: Unit; sure: number; why: string[]; look: string[] } | null = null
  for (const family of families) {
    const fit = fitOf(loose, family, money)
    if (fit && fit.sure >= 50 && (!best || fit.sure > best.sure)) best = { family, ...fit }
  }
  return best
}

export const suggestionKey = (looseIds: readonly string[], familyId: string | null) => `${[...looseIds].sort().join('+')}>${familyId ?? 'new'}`

/** `held`: products that may not move now. They stay out of every suggestion. */
export function suggest(units: readonly Unit[], input: { held: ReadonlySet<string>; no: ReadonlySet<string>; skus: ReadonlySet<string>; money: (cents: number) => string }): Suggestion[] {
  const families = units.filter((u) => u.kind === 'family'), out: Suggestion[] = []
  const free = units.filter((u) => u.kind === 'loose').map((u) => ({ ...u, sizes: u.sizes.filter((s) => !input.held.has(s.id)) })).filter((u) => u.sizes.length)
  const alone: Unit[] = []
  for (const u of free) {
    const best = bestFamily(u, families, input.money)
    if (!best) { alone.push(u); continue }
    const ids = u.sizes.map((s) => s.id)
    out.push({ key: suggestionKey(ids, best.family.id), looseIds: ids, familyId: best.family.id, sure: best.sure, why: best.why, look: [...(u.sizes.length === 1 ? ['Only one size'] : []), ...best.look], make: null })
  }
  // What fits no family but belongs together becomes a new one: the same name, in one colour or in more.
  const groups = new Map<string, Unit[]>()
  for (const u of alone) { if (!u.sizes.some((s) => s.size)) continue; const key = `${nameKey(u.name)}|${(u.brand ?? '').toLowerCase()}`; groups.set(key, [...(groups.get(key) ?? []), u]) }
  for (const members of groups.values()) {
    const sizes = members.flatMap((u) => u.sizes)
    if (sizes.length < 2) continue
    const why = [members.length > 1 ? 'The name is the same up to the colour and the size' : 'The name is the same up to the size'], look: string[] = []
    let sure = 50
    const sku = sharedSku(sizes.map((s) => s.sku)), same = sizes.every((s) => startsSame(s.sku, sku)) && sku.length >= 3 && sku !== sizes[0].sku
    if (same) { sure += 28; why.push(`The SKU starts the same: ${sku}`) } else look.push('The SKUs start differently')
    const [brands, types, prices] = [new Set(members.map((u) => u.brand ?? '')), new Set(members.map((u) => u.type ?? '')), new Set(sizes.map((s) => s.priceCents))]
    const equal = [brands.size === 1 && [...brands][0] ? 'same brand' : null, types.size === 1 && [...types][0] ? 'same kind' : null, prices.size === 1 && [...prices][0] !== null ? 'same price' : null].filter((x): x is string => !!x)
    sure += equal.length * 5
    if (equal.length) { const t = equal.join(', '); why.push(t[0].toUpperCase() + t.slice(1)) }
    if (types.size > 1) { look.push('The kind is not the same'); sure -= 15 }
    if (prices.size > 1) { const p = [...prices].filter((x): x is number => x !== null).sort((a, b) => a - b); if (p.length > 1) { look.push(`The prices are different: ${input.money(p[0])} to ${input.money(p[p.length - 1])}`); sure -= 6 } }
    const seen = new Set<string>(), double = sizes.filter((s) => { const k = `${colourKey(s.colour)}|${(s.size ?? '').toUpperCase()}`; if (seen.has(k)) return true; seen.add(k); return false })
    if (double.length) { look.push(`${list(double.map((s) => sizeWord(s.size)))} ${double.length === 1 ? 'stands' : 'stand'} there two times`); sure -= 30 }
    if (sizes.length === 2) { look.push('Only two sizes'); sure -= 5 } else if (sizes.length > 3) sure += 3
    if (sure < 50) continue
    const ids = sizes.map((s) => s.id)
    // One colour only: the family's SKU is the part before the colour, so a second colour can join later.
    const head = same && new Set(sizes.map((s) => colourKey(s.colour))).size === 1 && /[-_ ][A-Za-z]{2,3}$/.test(sku) && sku.split(/[-_ ]/).length > 2 ? sku.replace(/[-_ ][A-Za-z]{2,3}$/, '') : sku
    let free = same ? head : nameKey(members[0].name).toUpperCase().split(' ').slice(0, 4).join('-').slice(0, 40)
    for (let n = 2; input.skus.has(free.toUpperCase()); n++) free = `${same ? head : free.replace(/-\d+$/, '')}-${n === 2 ? 'FAMILY' : `FAMILY-${n}`}`
    out.push({ key: suggestionKey(ids, null), looseIds: ids, familyId: null, sure: Math.min(99, sure), why, look, make: { sku: free, name: members[0].name } })
  }
  return out.filter((g) => !input.no.has(g.key)).sort((a, b) => b.sure - a.sure || a.key.localeCompare(b.key))
}
