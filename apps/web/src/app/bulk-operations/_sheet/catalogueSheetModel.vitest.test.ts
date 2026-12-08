import { describe, expect, it } from 'vitest'
import { NO_SENDS } from './catalogueBulkPost'
import { CATALOGUE_ABSENT, catalogueEmptyWords, pageCountOf, sendNoteWords, subtitleWords, withheldWords } from './catalogueSheetModel'

describe('subtitleWords (board Edit in bulk, Grid-states)', () => {
  it('the server counts and the scope', () => {
    expect(subtitleWords({ loading: false, failed: false, totals: { families: 340, variants: 2104 } })).toBe('340 products · 2,104 variants · Shared product')
    expect(subtitleWords({ loading: false, failed: false, totals: { families: 1, variants: 1 } })).toBe('1 product · 1 variant · Shared product')
  })
  it('an empty match is a real zero', () => {
    expect(subtitleWords({ loading: false, failed: false, totals: { families: 0, variants: 0 } })).toBe('0 products · 0 variants · Shared product')
  })
  it('loading says so; a failed read never shows a zero', () => {
    expect(subtitleWords({ loading: true, failed: false, totals: null })).toBe('Loading…')
    expect(subtitleWords({ loading: false, failed: true, totals: { families: 0, variants: 0 } })).toBe('Shared product · the counts could not be read')
  })
})

describe('sendNoteWords', () => {
  it('the listings the save queued sends for, and that ⌘Z stops it', () => {
    expect(sendNoteWords({ ...NO_SENDS, queued: 50, listings: 46, markets: 3 })).toBe('Saved. Sends to 46 listings in about 30 seconds — ⌘Z stops it.')
    expect(sendNoteWords({ ...NO_SENDS, queued: 1, listings: 1 })).toBe('Saved. Sends to 1 listing in about 30 seconds — ⌘Z stops it.')
  })
  it('no note when nothing was queued', () => {
    expect(sendNoteWords(NO_SENDS)).toBeNull()
    expect(sendNoteWords({ ...NO_SENDS, held: 4 })).toBeNull()
  })
})

describe('withheldWords', () => {
  it('names what is not shown, once', () => {
    expect(withheldWords([])).toBeNull()
    expect(withheldWords([{ label: 'Cost' }])).toBe('Cost is not shown: your role may not see it.')
    expect(withheldWords([{ label: 'Cost' }, { label: 'Min margin %' }])).toBe('Cost and Min margin % are not shown: your role may not see them.')
  })
})

describe('the rest', () => {
  it('import is absent with its reason', () => {
    expect(CATALOGUE_ABSENT).toEqual([{ control: 'import', reason: 'Import a file on Catalog transfer' }])
  })
  it('page count is at least 1', () => {
    expect(pageCountOf(0, 25)).toBe(1)
    expect(pageCountOf(340, 25)).toBe(14)
    expect(pageCountOf(25, 25)).toBe(1)
  })
})

describe('catalogueEmptyWords (board Grid-states)', () => {
  it('a search or filter that matched nothing offers to clear it', () => {
    expect(catalogueEmptyWords(true)).toEqual({ kind: 'filtered', title: 'No products match these filters', message: 'Try a different search or clear the filters to show all products.', action: 'Clear filters' })
  })
  it('nothing at all says so, and where products come from', () => {
    expect(catalogueEmptyWords(false)).toMatchObject({ kind: 'nothing', title: 'No products yet' })
  })
})
