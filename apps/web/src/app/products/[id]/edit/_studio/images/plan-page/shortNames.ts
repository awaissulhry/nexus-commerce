import { withReadableNames, type MediaRead } from './model'

/**
 * Names that fit under a photo (2026-12-24). Many shops name every photo with the whole title of the product, so every tile
 * said the same first two words. What all of them share is left out: "Storm touring jacket Black front" reads "Black front".
 * The whole name stays in the photo window. Pure.
 */
const words = (text: string) => text.trim().split(/\s+/).filter(Boolean)
const clean = (text: string) => text.replace(/^[\s·:,;|_\-–—]+/, '').trim()
const same = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: 'base' }) === 0

/** The words all these names start with. */
function sharedStart(names: readonly string[][]): number {
  let n = 0
  while (names.every(w => w.length > n && same(w[n], names[0][n]))) n++
  return n
}

export function shortLabels(labels: ReadonlyArray<{ id: string; label: string }>, title: string | null): Map<string, string> {
  const out = new Map<string, string>(), name = words(title ?? '')
  const rest = labels.map(l => ({ ...l, parts: words(l.label) }))
  const titled = rest.filter(l => name.length > 1 && l.parts.length > name.length && name.every((w, i) => same(w, l.parts[i])))
  // Not the product's own title, but three names or more that begin alike (another title, or a photo run).
  const groups = new Map<string, typeof rest>()
  for (const l of rest) if (!titled.includes(l) && l.parts.length > 3) { const key = l.parts.slice(0, 3).join(' ').toLowerCase(); groups.set(key, [...(groups.get(key) ?? []), l]) }
  const cut = (list: typeof rest, n: number) => { for (const l of list) { const text = clean(l.parts.slice(n).join(' ')); if (text) out.set(l.id, /^\d+$/.test(text) ? `Photo ${text}` : text.charAt(0).toUpperCase() + text.slice(1)) } }
  cut(titled, name.length)
  for (const list of groups.values()) if (list.length > 2) cut(list, Math.min(sharedStart(list.map(l => l.parts)), Math.min(...list.map(l => l.parts.length)) - 1))
  return out
}

/** In the row of a colour its photos need not say the colour again: on a small screen "Black front 1" and "Black front 2" both read "Black fr…". */
export function nameInRow(label: string, value: string | null): string {
  const own = words(value ?? ''), all = words(label)
  if (!own.length || all.length <= own.length || !own.every((w, i) => same(w, all[i]))) return label
  const text = clean(all.slice(own.length).join(' '))
  return !text ? label : /^\d+$/.test(text) ? `Photo ${text}` : text.charAt(0).toUpperCase() + text.slice(1)
}

/** The read with names a person can read under a small photo. */
export function withShortNames(raw: MediaRead): MediaRead {
  const read = withReadableNames(raw), short = shortLabels(read.library, read.name)
  return { ...read, library: read.library.map(a => ({ ...a, label: short.get(a.id) ?? a.label, fullName: a.label })) }
}
