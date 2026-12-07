import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { rowsAfterMore } from './model'

/**
 * gh-b-11 (glitch hunt 2026-12-07, BASE B27): on the All results page, a person changed the chip or the words while a "Show more"
 * page was on its way: the late page of the OLD search was appended to the NEW list and its counts overwrote the new ones. Show
 * more now asks with the request of the search on screen (the first page's AbortController, which a new search aborts first),
 * and a page that arrives after that is dropped. Made-up rows.
 */

const source = readFileSync(new URL('./SearchPage.tsx', import.meta.url), 'utf8')
const row = (recordId: string) => ({ recordId, number: recordId.toUpperCase() })

describe('gh-b-11 — a late Show-more page of an older search is dropped', () => {
  it('a page of the search on screen adds its new rows after the shown ones, none twice', () => {
    const asked = new AbortController()
    expect(rowsAfterMore([row('a'), row('b')], [row('b'), row('c')], asked.signal)).toEqual([row('a'), row('b'), row('c')])
    expect(rowsAfterMore([], [row('a')], asked.signal)).toEqual([row('a')])
  })

  it('a page that arrives after a new search began (its request aborted) is dropped: the new list stays as it is', () => {
    const asked = new AbortController()
    asked.abort()
    expect(rowsAfterMore([row('x')], [row('a'), row('c')], asked.signal)).toBeNull()
  })

  it('Show more asks with the request of the search on screen, and keeps neither the rows nor the counts of a dropped page', () => {
    // A new search (other words, another chip, Try again) aborts the request on screen first.
    expect(source).toMatch(/const load = useCallback\(async \(\) => \{\s*request\.current\?\.abort\(\)/)
    expect(source).toMatch(/const asked = request\.current\s*if \(!answer\?\.nextOffset \|\| loadingMore \|\| !asked\) return/)
    expect(source).toMatch(/searchRecords\(api, \{ q: terms\.q, type: terms\.type, limit: SEARCH_LIMITS\.page, offset: answer\.nextOffset \}, asked\.signal\)/)
    expect(source).toMatch(/const next = rowsAfterMore\(rows, rowsOf\(page\), asked\.signal\)\s*if \(!next\) return\s*setAnswer\(page\)\s*setRows\(next\)/)
    // An aborted page is not a failure: no "could not search" notice.
    expect(source).toMatch(/if \(asked\.signal\.aborted \|\| \(error as \{ name\?: string \} \| null\)\?\.name === 'AbortError'\) return\s*setNotice\(\{ tone: 'danger', key: 'state\.errorTitle' \}\)/)
  })
})
