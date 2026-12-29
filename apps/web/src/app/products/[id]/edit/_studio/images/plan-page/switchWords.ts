import { CHANNEL_LABEL, type MediaChannel } from './model'

/** The words of the start of a product (2026-12-25): the places that would not keep their photos of today. Pure. */

/** One place that would not keep its photos of today: today → after the start, what would stop a publish, what cannot be read. */
export interface PlaceToDecide {
  key: string; stops: string[]; notes: string[]
  changes: Array<{ market: string | null; who: string | null; whole: boolean; kind: 'photos' | 'mark' | 'safety'; before: string[]; after: string[] }>
}

/** `same`: the photos do not change there, only the words count (a photo that would stop a publish, a list that cannot be read). */
export interface DecideRow { id: string; place: string; before: string[]; after: string[]; text: string[]; same?: true }
/** The rows a person reads before the start: one per difference, the place named once in each. */
export function decideRows(decide: readonly PlaceToDecide[], placeName: (key: string, market: string | null) => string, channelOf: (key: string) => MediaChannel): DecideRow[] {
  return decide.flatMap(place => {
    const channel = channelOf(place.key), text = [...place.stops.map(stop => `${CHANNEL_LABEL[channel]} would stop the next publish: ${stop}`), ...place.notes]
    const rows = place.changes.map((change, i) => {
      const what = change.kind === 'safety' ? 'safety photos' : change.kind === 'mark' ? (channel === 'AMAZON' ? 'colour swatch' : 'photo of the size') : change.whole && channel === 'AMAZON' ? 'main product' : change.whole ? 'photos of the listing' : ''
      return { id: `${place.key}|${i}`, place: [placeName(place.key, change.market), change.who, what].filter(Boolean).join(' · '), before: change.before, after: change.after, text: i ? [] : text }
    })
    return rows.length ? rows : [{ id: place.key, place: placeName(place.key, null), before: [], after: [], text, same: true }]
  })
}
