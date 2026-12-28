import { readTime, TONE, type PlaceLine, type PlaceRead } from './places'
import { CHANNEL_LABEL } from './model'

/** One line above the board (2026-12-24): what is true for this place, and the one button that solves it. Pure. */
export interface PlaceNote {
  pill: { tone: 'success' | 'warning' | 'danger' | 'info' | 'neutral'; words: string } | null
  /** Said first and bold: the SKU that failed. */
  strong: string | null
  text: string
  tip: string | null
  /** `wait`: it runs already; the button stays in its place and says so. */
  act: { do: 'zip' | 'publish' | 'read'; words: string; short: string; wait?: string } | null
}
const country = (market: string) => { const code = market === 'UK' ? 'GB' : market; try { return new Intl.DisplayNames(['en'], { type: 'region' }).of(code) ?? market } catch { return market } }
export const zipTip = (market: string) => `Make the ZIP here. In Seller Central open Image Manager → Country-Specific Upload, pick ${country(market)} and add the ZIP. Amazon gives Nexus no other way for one market.`

/**
 * A place nobody read yet is read once when it stands open (design: "Read on open", not all the time). Never for a draft, for
 * Etsy, or where this business does not work with the channel now: there the person presses "Read now".
 */
export function readsOnOpen(line: PlaceLine, place: PlaceRead | null): boolean {
  const said = line.summary
  return !!line.d?.targetable && line.d.accountActive && line.channel !== 'ETSY' && line.state?.tone !== 'draft' && place?.live.state === 'NEVER' && !!said && (said.canSend || (!!line.at.market && said.ownPhotos))
}

/** `apart`: the places with photos of their own. A change of the Shared photos does not reach their rows, so it is said there. */
export function placeNote(line: PlaceLine, place: PlaceRead | null, failure: string | null = null, apart: readonly string[] = []): PlaceNote {
  const none: PlaceNote = { pill: null, strong: null, text: '', tip: null, act: null }
  if (!line.d) return { ...none, text: !apart.length ? 'Every place shows these photos. A place can have its own.'
    : `${apart.length > 3 ? `${apart.length} places have` : `${apart.length > 1 ? `${apart.slice(0, -1).join(', ')} and ${apart.at(-1)} have` : `${apart[0]} has`}`} photos of ${apart.length > 1 ? 'their' : 'its'} own: a change here does not reach those rows.`, tip: apart.length ? `${apart.join(', ')}. Open a place and press “Reset” to show the Shared photos there.` : null }
  if (!line.d.targetable) return { ...none, text: line.d.refusal ?? 'This place cannot receive photos.' }
  const said = line.summary, channel = CHANNEL_LABEL[line.d.channel]
  if (!said || !line.state) return { ...none, text: failure ?? '' }
  const pill = { tone: TONE[line.state.tone], words: line.state.words }, market = line.at.market, zip = !!market && said.ownPhotos, n = said.photos.changed
  const publish = { do: 'publish' as const, words: `Publish ${n}`, short: `Publish ${n}` }
  switch (line.state.tone) {
    case 'failed': {
      const bad = place?.failed[0]
      return { ...none, pill, strong: bad?.sku ?? null, text: bad ? bad.message ?? 'The channel did not take the photos.' : 'Look at what the channel said, then try again.', act: { do: 'publish', words: 'Try again', short: 'Try again' } }
    }
    case 'sending': return { ...none, pill, text: 'You can leave this page, it goes on by itself.', act: { do: 'publish', words: 'Show', short: 'Show' } }
    case 'draft': return { ...none, pill, text: `Not on ${channel} yet. The photos go with the first publish of the listing.` }
    case 'changed': return zip ? { ...none, pill, text: 'Amazon takes photos of one market only by hand.', tip: zipTip(market), act: { do: 'zip', words: 'Get the ZIP', short: `Get the ZIP · ${n}` } }
      : said.canSend ? { ...none, pill, text: market ? 'It shows the photos of all markets. Buyers see the old ones until you publish.' : 'Buyers see the old photos until you publish.', act: publish }
      : { ...none, pill, text: said.why ?? '' }
    case 'live': return { ...none, pill, text: `${line.title} shows these photos.${said.readAt ? ` Read ${readTime(said.readAt)}.` : ''}` }
    default: {
      if (line.channel === 'ETSY') return { ...none, pill: { tone: 'neutral', words: 'Not known' }, text: 'Nexus does not read the photos of Etsy yet. Look at them in the Etsy shop.' }
      if (place?.live.state === 'READING') return { ...none, pill: { tone: 'info', words: 'Reading' }, text: `Nexus reads what is on sale on ${channel} now.`, act: { do: 'read', words: 'Reading…', short: 'Reading…', wait: 'One moment.' } }
      const read = { do: 'read' as const, words: said.readAt ? 'Read again' : 'Read now', short: said.readAt ? 'Read again' : 'Read now' }
      if (zip && !said.readAt) return { ...none, pill, text: 'Amazon takes photos of one market only by hand.', tip: zipTip(market), act: { do: 'zip', words: 'Get the ZIP', short: 'Get the ZIP' } }
      return { ...none, pill, text: said.readAt ? 'Nexus could not compare every photo.' : 'Nexus did not see yet what buyers see here.', act: read }
    }
  }
}
