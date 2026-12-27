import { channelOf, type PlaceLine, type PlaceRead } from './places'
import type { SentPlace } from './sent'

/** The cards of "Publish photos" (2026-12-24): what can be sent, what waits for something else, what is right already. Pure. */
export interface CardState {
  /** Nexus may send this place now. */
  can: boolean
  /** Photos that are new for buyers, as far as Nexus knows. */
  changed: number
  act: 'zip' | 'read' | null
  words: string
  /** Photos the channel has and the plan does not know: they stay, unless a person ticks "Take them off". */
  extras: { words: string; tick: string } | null
  /** What the send in this window did with the place. */
  sent: SentPlace | null
}

const joined = (names: readonly string[]) => names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`
/** "Amazon has a colour swatch here, your plan has none. It stays on sale." */
export function extrasOf(line: PlaceLine, place: PlaceRead | null, takeOff: boolean): CardState['extras'] {
  const found = (place?.live.rows ?? []).flatMap(row => row.error ? [] : row.slots.filter(slot => slot.extra)), channel = channelOf(line)
  if (!found.length) return null
  if (line.channel === 'AMAZON') {
    const slots = [...new Set(found.map(slot => slot.slot))].sort((a, b) => Number(a === 'SWCH') - Number(b === 'SWCH') || a.localeCompare(b)), one = slots.length === 1
    return { words: `Amazon has ${joined(slots.map(slot => slot === 'SWCH' ? 'a colour swatch' : `a photo in slot ${Number(slot.slice(2)) || 'MAIN'}`))} here, your plan has none. ${takeOff ? one ? 'It goes.' : 'They go.' : one ? 'It stays on sale.' : 'They stay on sale.'}`, tick: one ? 'Take it off' : 'Take them off' }
  }
  const one = found.length === 1, name = line.channel === 'SHOPIFY' ? 'The shop' : channel
  return { words: `${name} has ${one ? 'a photo' : `${found.length} photos`} that Nexus does not know. ${takeOff ? one ? 'It goes.' : 'They go.' : line.channel === 'SHOPIFY' ? `${one ? 'It stays' : 'They stay'} after your photos.` : `${channel} takes the whole list new, so ${one ? 'it' : 'they'} would be gone: bring ${one ? 'it' : 'them'} in first, or take ${one ? 'it' : 'them'} off.`}`, tick: one ? 'Take it off' : 'Take them off' }
}

export function cardState(line: PlaceLine, place: PlaceRead | null, sent: SentPlace | null, takeOff = false): CardState {
  const extras = sent ? null : extrasOf(line, place, takeOff)
  const said = line.summary, none = { can: false, changed: 0, act: null, words: '', extras: null as CardState['extras'], sent }
  if (!said) return none
  const zip = !!line.at.market && said.ownPhotos, n = said.photos.changed
  if (zip) return { ...none, changed: n, act: n || !said.readAt ? 'zip' : null, words: n ? '' : 'Buyers see your photos already.' }
  if (sent) return { ...none, words: sent.open ? '' : sent.tone === 'success' ? 'Buyers see your photos.' : sent.words.startsWith('Nothing') ? 'It showed these photos already.' : 'Nexus looks again by itself, some minutes after the send.' }
  if (line.state?.tone === 'draft') return { ...none, words: 'The photos go with the first publish of the listing.' }
  if (!said.canSend) return { ...none, changed: n, words: said.why ?? '' }
  // A shop's whole gallery is replaced: nobody presses that without having seen what is there.
  const unread = !said.readAt || (place !== null && !place.live.readAt)
  if (unread) return { ...none, can: line.channel !== 'SHOPIFY', act: 'read', words: line.channel === 'SHOPIFY' ? 'The send replaces the photos of Nexus in the shop. Look first what is there.' : 'Nexus did not see yet what buyers see here.' }
  // eBay's list is sent as a whole: a photo there that Nexus does not know would be lost, so a person says it first.
  const held = !!extras && line.channel === 'EBAY' && !takeOff
  if (n) return { ...none, extras, can: !held, changed: n, words: line.channel === 'SHOPIFY' ? 'The send replaces the photos of Nexus in the shop with the new ones.' : line.state?.tone === 'failed' ? 'The last send failed.' : '' }
  if (line.state?.tone === 'failed') return { ...none, extras, can: !held, words: 'The last send failed. Tick it to send it again.' }
  if (extras) return { ...none, extras, can: takeOff, words: takeOff ? '' : 'Buyers see your photos already.' }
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
