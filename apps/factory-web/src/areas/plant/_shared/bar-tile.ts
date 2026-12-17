import { readTerm, type ListFilterSpec } from '@nexus/factory-domain/views/filters/spec'
import { withoutField } from '../../../list-frame/filters/model'

/** N33 — a tile that is one field of the list's filter bar ("Checks overdue" is Next due: Late; several values with a comma): pressed, it sets its field beside the rest of the bar. */

/** The bar asks exactly what the tile says. */
export function tileOn(spec: ListFilterSpec, term: string, key: string, value: string): boolean {
  const ask = readTerm(spec, term, () => true).asks.get(key)
  const same = (values: readonly string[]) => [...values].sort().join() === value.split(',').sort().join()
  if (ask?.kind === 'choice') return same(ask.values)
  return ask?.kind === 'day' && same(ask.words) && ask.from === null && ask.to === null
}

/** The bar's term after the tile is pressed: its field says the tile's value, or nothing when the tile was on. */
export function pressTile(spec: ListFilterSpec, term: string, key: string, value: string): string {
  const bare = withoutField(term, key)
  return tileOn(spec, term, key, value) ? bare : [bare, `${key}:${value}`].filter(Boolean).join(';')
}
