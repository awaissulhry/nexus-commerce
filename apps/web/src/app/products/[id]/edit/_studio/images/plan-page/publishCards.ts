import type { PlaceLine, PlaceRead } from './places'
import type { SentPlace } from './sent'

/** The cards of "Publish photos" (2026-12-24): what can be sent, what waits for something else, what is right already. Pure. */
export interface CardState {
  /** Nexus may send this place now. */
  can: boolean
  /** Photos that are new for buyers, as far as Nexus knows. */
  changed: number
  act: 'zip' | 'read' | null
  words: string
  /** What the send in this window did with the place. */
  sent: SentPlace | null
}

export function cardState(line: PlaceLine, place: PlaceRead | null, sent: SentPlace | null): CardState {
  const said = line.summary, none = { can: false, changed: 0, act: null, words: '', sent }
  if (!said) return none
  const zip = !!line.at.market && said.ownPhotos, n = said.photos.changed
  if (zip) return { ...none, changed: n, act: n || !said.readAt ? 'zip' : null, words: n ? '' : 'Buyers see your photos already.' }
  if (sent) return { ...none, words: sent.open ? '' : sent.tone === 'success' ? 'Buyers see your photos.' : sent.words.startsWith('Nothing') ? 'It showed these photos already.' : 'Nexus looks again by itself, some minutes after the send.' }
  if (line.state?.tone === 'draft') return { ...none, words: 'The photos go with the first publish of the listing.' }
  if (!said.canSend) return { ...none, changed: n, words: said.why ?? '' }
  // A shop's whole gallery is replaced: nobody presses that without having seen what is there.
  const unread = !said.readAt || (place !== null && !place.live.readAt)
  if (unread) return { ...none, can: line.channel !== 'SHOPIFY', act: 'read', words: line.channel === 'SHOPIFY' ? 'The send replaces all photos in the shop. Look first what is there.' : 'Nexus did not see yet what buyers see here.' }
  if (n) return { ...none, can: true, changed: n, words: line.channel === 'SHOPIFY' ? 'The send replaces all photos in the shop with the new ones.' : line.state?.tone === 'failed' ? 'The last send failed.' : '' }
  if (line.state?.tone === 'failed') return { ...none, can: true, words: 'The last send failed. Tick it to send it again.' }
  if (line.state?.tone === 'unknown') return { ...none, can: true, act: 'read', words: 'Nexus could not compare every photo.' }
  return { ...none, words: 'Buyers see your photos already. Nothing to send.' }
}

/** What moves or failed first, then what can be sent, what waits for a hand, and what is right. */
export function cardOrder(card: CardState): number {
  if (card.sent) return card.sent.open ? 0 : card.sent.bad.length ? 1 : 5
  return card.can && card.changed ? 2 : card.act === 'zip' ? 3 : card.can || card.act === 'read' ? 4 : 6
}

const list = (names: readonly string[]) => names.length < 2 ? names.join('') : names.length <= 3 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : `${names.length} places`
export function publishWords(names: readonly string[], photos: number): { subtitle: string; button: string } {
  if (!names.length) return { subtitle: 'Nothing is ticked. Buyers see what they see now.', button: 'Publish' }
  const what = photos ? `${photos} photo${photos === 1 ? '' : 's'}` : 'the photos'
  return { subtitle: `${what.charAt(0).toUpperCase()}${what.slice(1)} change${photos === 1 ? 's' : ''} on ${list(names)}. Look, then publish.`, button: `Publish ${what} to ${list(names)}` }
}
