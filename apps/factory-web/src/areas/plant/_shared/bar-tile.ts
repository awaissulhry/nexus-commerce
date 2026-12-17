import { readTerm, type ListFilterSpec } from '@nexus/factory-domain/views/filters/spec'
import { withOlder, withoutField } from '../../../list-frame/filters/model'

/** N33 — a tile that is ONE value of the list's filter bar ("Checks overdue" is Next due: Late): pressed, it sets its field beside the rest of the bar. */

/** The bar asks exactly what the tile says. */
export function tileOn(spec: ListFilterSpec, term: string, key: string, value: string): boolean {
  const ask = readTerm(spec, term, () => true).asks.get(key)
  if (ask?.kind === 'choice') return ask.values.join() === value
  return ask?.kind === 'day' && ask.words.join() === value && ask.from === null && ask.to === null
}

/** The bar's term after the tile is pressed: its field says the tile's value, or nothing when the tile was on. */
export function pressTile(spec: ListFilterSpec, term: string, key: string, value: string): string {
  const bare = withoutField(term, key)
  return tileOn(spec, term, key, value) ? bare : withOlder(spec, bare, { [key]: value })
}
