import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { ApiClient } from '../../api/client'
import { createTranslator, catalogueFor } from '../../i18n/messages'
import { LOCALES } from '../../i18n/locales'
import { setVisibility } from '../../../areas/_shared/record-thread/file-acts-api'
import { floorSiteFor, whoCanSeeChangesOf } from './model'

/**
 * owr-s2-38 step 5 — S4's find (LF2/shared-asks.md, owr-s2-37a notes "Other lanes' faults"): the bulk "Who can see N…" sent no
 * `floorSiteId` for a file that keeps FLOOR, and the server (`PUT /files/:id/visibility`, platform/files/rules.ts sharingProblems: "Name
 * the site whose floor sees the file.") refused the whole act. Now both Who can see paths name the floor site by ONE rule (`floorSiteFor`):
 * FLOOR in the new visibility → the order's floor site (the read's `floorSiteId`, the site of its live work orders when ONE), as "Versions
 * and details…" sends it; no ONE site → nothing is sent, the window says why. The floor wall stays the server's (a priced file never goes
 * to a floor, B-CP-014). Made-up data only. Written, not run (Owner rule).
 */

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
type Item = { readonly id: string; readonly version: number; readonly visibility: readonly ('OFFICE' | 'PARTNER' | 'FLOOR' | 'LINK')[] }
const ON_FLOOR: Item = { id: 'f-floor', version: 4, visibility: ['OFFICE', 'FLOOR'] }
const OFFICE: Item = { id: 'f-office', version: 2, visibility: ['OFFICE'] }
const SHARED_FLOOR: Item = { id: 'f-both', version: 7, visibility: ['OFFICE', 'PARTNER', 'FLOOR'] }

/** A made-up API that keeps every PUT body. */
function fakeApi() {
  const bodies: unknown[] = []
  const api = { request: async (_method: string, _path: string, options: { body?: unknown; schema: { parse: (value: unknown) => unknown } }) => (bodies.push(options.body), options.schema.parse({ file: { id: 'x' } })) } as unknown as ApiClient
  return { api, bodies }
}

describe('owr-s2-38 step 5 — the ONE floor-site rule', () => {
  it('FLOOR in → the order\'s floor site; no FLOOR → none; FLOOR without ONE site → held (null)', () => {
    expect(floorSiteFor(['OFFICE', 'FLOOR'], 'site-1')).toEqual({ site: 'site-1' })
    expect(floorSiteFor(['OFFICE', 'PARTNER'], 'site-1')).toEqual({ site: null })
    expect(floorSiteFor(['OFFICE'], null)).toEqual({ site: null })
    expect(floorSiteFor(['OFFICE', 'FLOOR'], null)).toBeNull()
    expect(floorSiteFor(['OFFICE', 'FLOOR'], undefined)).toBeNull()
  })
})

describe('owr-s2-38 step 5 — "Who can see N…": a change that keeps FLOOR names the site', () => {
  it('sharing with the customer: the floor file keeps FLOOR and names the site; the office file names none; a file already shared is left', () => {
    const changes = whoCanSeeChangesOf([ON_FLOOR, OFFICE, SHARED_FLOOR], 'CUSTOMER', 'site-1')
    expect(changes).toEqual([
      { item: ON_FLOOR, next: ['OFFICE', 'FLOOR', 'PARTNER'], site: 'site-1' },
      { item: OFFICE, next: ['OFFICE', 'PARTNER'], site: null },
    ])
  })

  it('taking back (Office only): the customer goes, FLOOR stays with its site', () => {
    expect(whoCanSeeChangesOf([SHARED_FLOOR, OFFICE], 'OFFICE', 'site-1')).toEqual([{ item: SHARED_FLOOR, next: ['OFFICE', 'FLOOR'], site: 'site-1' }])
  })

  it('FLOOR kept but no ONE site: nothing is sent ("floorSite"); without a floor file the site is not needed', () => {
    expect(whoCanSeeChangesOf([OFFICE, ON_FLOOR], 'CUSTOMER', null)).toBe('floorSite')
    expect(whoCanSeeChangesOf([OFFICE], 'CUSTOMER', null)).toEqual([{ item: OFFICE, next: ['OFFICE', 'PARTNER'], site: null }])
  })

  it('the bulk change keeping FLOOR SENDS the site in the visibility command (the server asks it); the others send none', async () => {
    const { api, bodies } = fakeApi()
    const changes = whoCanSeeChangesOf([ON_FLOOR, OFFICE], 'CUSTOMER', 'site-1')
    if (changes === 'floorSite') throw new Error('expected changes')
    for (const change of changes) await setVisibility(api, change.item, change.next, 'party-1', change.site)
    expect(bodies).toEqual([
      { visibility: ['OFFICE', 'FLOOR', 'PARTNER'], partyId: 'party-1', floorSiteId: 'site-1', version: 4 },
      { visibility: ['OFFICE', 'PARTNER'], partyId: 'party-1', version: 2 },
    ])
  })

  it('the hook sends through the rule (no copy): the bulk loop and Versions and details… alike; held → the window says why', () => {
    const acts = read('../../../areas/_shared/record-thread/use-file-acts.ts')
    expect(acts).toContain('const changes = whoCanSeeChangesOf(asked.items, asked.to, latest.current.floorSiteId)')
    expect(acts).toContain("if (changes === 'floorSite') {\n          setProblem({ key: 'acts.problem.floorSite' })\n          return\n        }")
    expect(acts).toContain('for (const change of changes) await setVisibility(api, change.item, change.next, customerId, change.site)')
    expect(acts).toContain('const floor = see ? floorSiteFor(see, latest.current.floorSiteId) : null')
    // the order's files container gives the site (owr-s2-37a); the dock gives none, so a floor file there is held, never refused
    expect(read('../../../areas/_shared/record-thread/use-order-files.ts')).toContain('floorSiteId, // owr-s2-37a step 6 (M-59)')
  })

  it('the words, en and it', () => {
    for (const locale of LOCALES) {
      const t = createTranslator(locale, catalogueFor(locale, 'record-thread-files-view', 'office'))
      expect(t('acts.problem.floorSite'), locale).not.toBe('acts.problem.floorSite')
    }
  })
})
