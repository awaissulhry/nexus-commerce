import { cardOf, setRows, type MediaRead } from './model'
import { photoInSlot } from './buyer'
import { boardOf, type BoardRow } from './board'
import { viewOf, type PlaceLayout, type PlaceLine } from './places'

/** "Compare the places" (2026-12-24): one row of every place, slot by slot, beside the place somebody chose. Pure. */
export interface ComparedPlace { line: PlaceLine; photos: Array<{ id: string; differs: boolean }>; words: string }

/** The photos of one row (`common`, `value:…`, `safety`) as a place shows them, or null when it has no such row. */
export function rowPhotos(read: MediaRead, line: PlaceLine, at: PlaceLayout | null, row: string): string[] | null {
  if (row === 'safety') return line.channel === null || line.channel === 'AMAZON' ? (at && 'safety' in at.layout ? at.layout.safety : setRows(read, viewOf(line.at)).find(r => r.ref === 'safety')?.items ?? []) : null
  const board = boardOf(read, at, null), found: BoardRow | undefined = row === 'common' ? board.common : board.values.find(v => v.ref === row)
  if (!found) return null
  const own = at && 'gallery' in at.layout ? Array.from({ length: 24 }, (_, i) => photoInSlot(at, { id: row, members: [row] }, i)).filter((id): id is string => !!id) : found.tiles.filter(t => t.slot).map(t => t.shown)
  // eBay and the shops show the common photos beside the ones of the colour, Amazon after them: a buyer of the colour sees both.
  const common = row !== 'common' && at && at.d.channel !== 'AMAZON' ? board.common.tiles.filter(t => t.slot).map(t => t.shown).filter(id => !own.includes(id)) : []
  return [...own, ...common]
}

export function comparePlaces(read: MediaRead, lines: readonly PlaceLine[], layouts: ReadonlyMap<string, PlaceLayout>, row: string, reference: string): ComparedPlace[] {
  const card = cardOf(read), group = new Map(read.library.map(a => [a.id, a.versionGroupId ?? a.id])), same = (id: string) => group.get(card(id)) ?? card(id)
  const of = (line: PlaceLine) => rowPhotos(read, line, layouts.get(line.id) ?? null, row)
  const first = lines.find(l => l.id === reference) ?? lines[0], base = (of(first) ?? []).map(same)
  // A market without photos of its own shows what "All markets" shows: one line is enough.
  return lines.filter(l => !l.d || (l.d.targetable && (!l.at.market || read.layers.some(x => x.key === l.at.key!.replace(':GLOBAL:', `:${l.at.market}:`))))).flatMap(line => {
    const photos = of(line)
    if (!photos) return []
    const mine = photos.map(same), more = mine.filter(x => !base.includes(x)).length, less = base.filter(x => !mine.includes(x)).length
    return [{ line, photos: photos.map((id, i) => ({ id, differs: line.id !== first.id && mine[i] !== base[i] })),
      words: line.id === first.id ? 'The others are compared with it' : !photos.length && !base.length ? 'No photos' : more || less ? [more ? `${more} other` : '', less ? `${less} missing` : ''].filter(Boolean).join(', ') : mine.join('|') === base.join('|') ? 'Same photos' : 'Other order' }]
  })
}
