import { createElement } from 'react'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

// The design system's dialog portals into <body> once hydrated: draw it in place (as ../i18n/ds-labels-english-only-parts does).
vi.mock('react-dom', async (orig) => ({ ...(await orig<typeof import('react-dom')>()), createPortal: (node: unknown) => node }))
vi.mock('@nexus/ui/components/useHydrated', () => ({ useHydrated: () => true }))

import type { Locale } from '../i18n/locales'
import { render, textOf } from '../record-thread/parts/testing'
import { PORTAL_READ } from './fixtures'
import { HELD } from './refusals'
import type { Door, ListedPhoto, SheetCase, SheetLine } from './model'
import { PhotosBigView } from './view/PhotosBigView'
import { photoFilesOf } from './view/PhotosWindow'
import { returnsWordsFor } from './words'

/** s4 (N30) — the big view of a row's photos as drawn, both doors and languages, on made-up photos. */

const item: SheetCase = PORTAL_READ.cases.find((entry) => entry.kind === 'RETURN')!
const line: SheetLine = item.lines[0]!
const drawn = (over: { door?: Door; line?: SheetLine | null; item?: SheetCase; start?: number; locale?: Locale } = {}): string => {
  const { door = 'portal', start = 0, locale = 'en' } = over
  return render(createElement(PhotosBigView, { door, item: over.item ?? item, line: over.line === undefined ? line : over.line, start, t: returnsWordsFor(locale, door === 'portal' ? 'outside' : 'office'), locale, openPhoto: async () => null, onOrder: async () => null, onClose: () => undefined }), locale)
}

describe('s4 N30 — the big view of the photos', () => {
  const noop = () => undefined
  beforeAll(() => {
    vi.stubGlobal('document', { body: {}, activeElement: null, documentElement: {}, querySelectorAll: () => [], addEventListener: noop, removeEventListener: noop })
    vi.stubGlobal('getComputedStyle', () => ({ getPropertyValue: () => '' }))
  })
  afterAll(() => vi.unstubAllGlobals())

  it('says which photo it is, the ★ Main tag only on the first one, and the row it belongs to', () => {
    const count = line.photos.length
    expect(count).toBeGreaterThan(2)
    const first = textOf(drawn())
    expect(first).toContain(`Photo 1 of ${count} Main`)
    expect(first).toContain(line.item.description)
    expect(first).toContain('The first photo is the row’s main picture.')
    expect(textOf(drawn({ start: 1 }))).not.toContain(`Photo 2 of ${count} Main`)
  })

  it('holds a button with its reason where it does nothing: main already, first, last', () => {
    const first = drawn()
    for (const words of ['This is the main photo already.', 'This is the first photo.']) expect(first).toContain(words)
    const last = drawn({ start: line.photos.length - 1 })
    expect(last).toContain('This is the last photo.')
    expect(last).not.toContain('This is the main photo already.')
  })

  it('a closed row: every order button says why', () => {
    const html = drawn({ start: 1, line: { ...line, may: { ...line.may, photos: HELD.out } } })
    expect(html).toContain(HELD.out.en)
    expect(html).not.toContain('This is the main photo already.')
  })

  it('a case’s own photos are put in order by the customer only; the office looks at them', () => {
    const whole: SheetCase = { ...item, photos: line.photos }
    expect(drawn({ item: whole, line: null })).toContain('Make main')
    expect(drawn({ item: whole, line: null, door: 'office' })).not.toContain('Make main')
    expect(drawn({ item: { ...whole, kind: 'COMPLAINT' }, line: null })).not.toContain('Make main')
  })

  it('tells the office which photo the customer does not see', () => {
    const hidden: SheetLine = { ...line, photos: line.photos.map((photo, n) => ({ ...photo, shared: n > 0 })) }
    expect(drawn({ door: 'office', line: hidden })).toContain('Only the office sees this photo.')
    expect(drawn({ door: 'office', line: hidden, start: 1 })).not.toContain('Only the office sees this photo.')
  })

  it('Remove stands there only where photos are removed, held with the server’s words', () => {
    expect(drawn()).not.toContain('Remove')
    const open = (held: string | null) =>
      render(createElement(PhotosBigView, { door: 'portal', item, line, start: 0, t: returnsWordsFor('en', 'outside'), locale: 'en', openPhoto: () => Promise.resolve(null), onOrder: () => Promise.resolve(null), onRemove: () => Promise.resolve(null), removeHeldOf: () => held, onAll: noop, onClose: noop }))
    expect(textOf(open(null))).toMatch(/Remove.*All photos/)
    expect(open('This is the factory’s photo.')).toContain('This is the factory’s photo.')
  })

  it('"All photos": the sheet’s order, who removed one, why one stays; a reason for all of them is not said on each', () => {
    const t = returnsWordsFor('en', 'outside')
    const photo = (id: string, over: Partial<ListedPhoto> = {}): ListedPhoto => ({ id, name: `${id}.jpg`, contentType: 'image/jpeg', sizeBytes: 10, shared: true, url: null, removed: null, held: null, ...over })
    const held = { en: 'Ask the factory.', it: 'Chiedete alla fabbrica.' }
    const list = [photo('a'), photo('b', { held }), photo('gone', { held, removed: { at: '2026-12-17T09:00:00.000Z', by: { side: 'FACTORY', name: 'Anna Demo' } } })]
    const files = photoFilesOf(list, ['b', 'a'], null, { door: 'portal', t, locale: 'en' })
    expect(files.map((file) => [file.id, file.removed, file.canChange?.remove])).toEqual([['b', false, false], ['a', false, true], ['gone', true, false]])
    expect(files[0]!.say).toBe('Ask the factory.')
    expect(files[2]!.say).toMatch(/^Removed by the factory, .* Ask the factory\.$/)
    // The portal never says an office name; the office does.
    expect(JSON.stringify(files)).not.toContain('Anna Demo')
    expect(photoFilesOf(list, [], null, { door: 'office', t: returnsWordsFor('en', 'office'), locale: 'en' })[2]!.say).toContain('Removed by Anna Demo')
    const closed = photoFilesOf(list, ['b', 'a'], 'We decided already.', { door: 'portal', t, locale: 'en' })
    expect(closed.every((file) => file.canChange?.remove === false)).toBe(true)
    expect(closed[0]!.say).toBeNull()
  })

  it('the keys stand in the one ⓘ, no link to an address that ends, and an Italian page says no English', () => {
    const html = drawn({ start: 1, locale: 'it' })
    expect(html).toContain('fw-list-keys-trigger')
    expect(html).not.toContain('<kbd')
    expect(html).not.toContain('Open original')
    expect(textOf(html)).not.toMatch(/Photo|Make main|Move |Main\b|first|close/)
    expect(textOf(html)).toContain('Rendere principale')
  })
})
