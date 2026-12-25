import { describe, expect, it } from 'vitest'
import { placeNote, readsOnOpen, zipTip } from './placeNote'
import { placeId, placeLayouts, placeLines, type PlaceLine, type PlaceSummary, type PlacesRead } from './places'
import { cardOrder, cardState, publishWords } from './publishCards'
import { AMAZON, EBAY, SHARED_SETS, SHOP, languages, testPlace, testRead } from './testRead'

const read = testRead({ SHARED: SHARED_SETS }), layouts = placeLayouts(read, languages)
const at = (key: string, market: string | null, tone: PlaceSummary['photos']['tone'], extra: Partial<PlaceSummary> = {}, changed = 0): PlaceLine => {
  const { rows: _rows, live: _live, dot: _dot, ...summary } = testPlace({ key, market, rows: [], live: [] })
  const places = { rootId: 'root', shared: { photo: null, words: '' }, canPublish: 0, places: [{ ...summary, readAt: '2026-12-24T08:52:00Z', ...extra, photos: { tone, words: tone, changed } }] } as unknown as PlacesRead
  return placeLines(read, places, layouts).find(l => l.id === placeId({ key, market }))!
}
const seen = (key: string, readAt: string | null, state: 'OK' | 'NEVER' | 'READING' = 'OK') => { const p = testPlace({ key, rows: [], live: [], readAt }); return { ...p, live: { ...p.live, state } } }

describe('the line above the board', () => {
  it('names the one button that solves it', () => {
    expect(placeNote(at(AMAZON, 'DE', 'changed', { ownPhotos: true, canSend: false }, 8), null)).toMatchObject({ act: { do: 'zip', words: 'Get the ZIP', short: 'Get the ZIP · 8' }, tip: zipTip('DE') })
    expect(placeNote(at(EBAY, null, 'changed', {}, 3), null).act).toEqual({ do: 'publish', words: 'Publish 3', short: 'Publish 3' })
    expect(placeNote(at(EBAY, null, 'unknown', { readAt: null }), seen(EBAY, null, 'NEVER')).act).toMatchObject({ do: 'read', words: 'Read now' })
    expect(placeNote(at(EBAY, null, 'live'), seen(EBAY, '2026-12-24T08:52:00Z')).act).toBeNull()
    // While it reads, the button stands where it stood.
    expect(placeNote(at(EBAY, null, 'unknown', { readAt: null }), seen(EBAY, null, 'READING')).act).toMatchObject({ do: 'read', words: 'Reading…', wait: 'One moment.' })
  })
  it('the Shared photos say which places have photos of their own: a change here does not reach them', () => {
    const shared = placeLines(read, null as never, layouts)[0]
    expect(placeNote(shared, null).text).toBe('Every place shows these photos. A place can have its own.')
    expect(placeNote(shared, null, null, ['eBay IT', 'Shop']).text).toBe('eBay IT and Shop have photos of their own: a change here does not reach those rows.')
    expect(placeNote(shared, null, null, ['eBay IT']).text).toBe('eBay IT has photos of its own: a change here does not reach those rows.')
  })
  it('offers no read where Nexus cannot read: Etsy', () => {
    const line = at(EBAY, null, 'unknown', { readAt: null })
    expect(placeNote({ ...line, channel: 'ETSY', d: { ...line.d!, channel: 'ETSY' } }, null)).toMatchObject({ act: null, text: expect.stringContaining('does not read the photos of Etsy') })
  })
  it('says the country of the ZIP in words', () => expect(zipTip('DE')).toContain('pick Germany'))
})
describe('a place that opens', () => {
  const never = seen(EBAY, null, 'NEVER')
  it('is read by itself only when nobody read it yet', () => {
    expect(readsOnOpen(at(EBAY, null, 'unknown'), never)).toBe(true)
    expect(readsOnOpen(at(EBAY, null, 'live'), seen(EBAY, '2026-12-24T08:52:00Z'))).toBe(false)
    expect(readsOnOpen(at(EBAY, null, 'unknown'), null)).toBe(false)
  })
  it('never for a draft, nor where Nexus does not work with the channel now', () => {
    expect(readsOnOpen(at(EBAY, null, 'draft'), never)).toBe(false)
    expect(readsOnOpen(at(EBAY, null, 'unknown', { canSend: false }), never)).toBe(false)
  })
})
describe('the cards of Publish photos', () => {
  it('a shop is never sent before somebody saw what is there', () => {
    expect(cardState(at(SHOP, null, 'unknown', { readAt: null }), null, null)).toMatchObject({ can: false, act: 'read' })
    expect(cardState(at(SHOP, null, 'changed', {}, 2), seen(SHOP, '2026-12-24T08:52:00Z'), null)).toMatchObject({ can: true, changed: 2, words: expect.stringContaining('replaces the photos of Nexus') })
  })
  it('what the channel has and the plan does not know is named and stays, until a person takes it off (03-3)', () => {
    const has = (key: string, slots: string[]) => { const place = seen(key, '2026-12-24T08:52:00Z')!; return { ...place, live: { ...place.live, rows: [{ row: 'gallery', label: 'x', value: null, error: null, slots: slots.map(slot => ({ slot, url: 'u', match: 'EXTRA' as const, words: 'Only on sale', extra: true as const })) }] } } }
    expect(cardState(at(AMAZON, null, 'live'), has(AMAZON, ['SWCH']), null)).toMatchObject({ can: false, extras: { words: 'Amazon has a colour swatch here, your plan has none. It stays on sale.', tick: 'Take it off' } })
    expect(cardState(at(AMAZON, null, 'live'), has(AMAZON, ['SWCH', 'PT05']), null, true)).toMatchObject({ can: true, extras: { words: 'Amazon has a photo in slot 5 and a colour swatch here, your plan has none. They go.' } })
    expect(cardState(at(SHOP, null, 'changed', {}, 2), has(SHOP, ['4']), null)).toMatchObject({ can: true, extras: { words: 'The shop has a photo that Nexus does not know. It stays after your photos.' } })
    // eBay takes one whole list: nothing goes until a person says it.
    expect(cardState(at(EBAY, null, 'changed', {}, 1), has(EBAY, ['4', '5']), null)).toMatchObject({ can: false, changed: 1 })
    expect(cardState(at(EBAY, null, 'changed', {}, 1), has(EBAY, ['4', '5']), null, true).can).toBe(true)
  })
  it('one market of Amazon is never sent: it is the ZIP', () => expect(cardState(at(AMAZON, 'DE', 'changed', { ownPhotos: true, canSend: false }, 8), null, null)).toMatchObject({ can: false, act: 'zip' }))
  it('what can go stands before what is right', () => {
    const go = cardState(at(EBAY, null, 'changed', {}, 1), seen(EBAY, '2026-12-24T08:52:00Z'), null), right = cardState(at(EBAY, null, 'live'), seen(EBAY, '2026-12-24T08:52:00Z'), null)
    expect(cardOrder(go)).toBeLessThan(cardOrder(right)); expect(right.can).toBe(false)
  })
  it('the button says how many and where', () => {
    expect(publishWords(['eBay · DE'], 3)).toEqual({ subtitle: '3 photos change on eBay · DE. Look, then publish.', button: 'Publish 3 photos to eBay · DE' })
    expect(publishWords(['A', 'B', 'C', 'D'], 1).button).toBe('Publish 1 photo to 4 places')
    expect(publishWords([], 0).button).toBe('Publish')
  })
})
