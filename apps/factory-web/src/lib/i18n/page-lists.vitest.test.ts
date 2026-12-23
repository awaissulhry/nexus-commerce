import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { FLOOR_NAMESPACES, FLOOR_SHARED_LISTS } from '../../floor/tasks/routes'
import { findListsIn } from './page-lists'
import { pageLists, pagesOf, readProgramLists } from './page-lists-build'
import { readList } from './word-lists'

/** The lists that a page's programs read by themselves, known at the build (page-lists-build.ts), named by the server (page-lists.ts). */
const SRC = fileURLToPath(new URL('../../', import.meta.url))
const known = pageLists(SRC)
const of = findListsIn(known)

describe('the lists of a page’s programs', () => {
  it('every readsLists names lists that are there: written out, or a constant that this can follow', () => {
    const programs = readProgramLists(SRC)
    for (const page of pagesOf(join(SRC, 'app'))) programs.of(page.files)
    expect(programs.unknown).toEqual([])
    expect(known.lists.filter((list) => !readList('en', list))).toEqual([])
    expect(known.lists.length).toBeGreaterThan(40)
  })

  it('a page has those of every file it imports, however deep, by its address; a page with a name of its own is not taken for any other', () => {
    expect(of('/w/ACME/home/approvals?tile=WAITING_FOR_ME')).toEqual(expect.arrayContaining(['production', 'orders', 'admin', 'ds-words']))
    expect(of('/w/ACME/sales/orders/0190f0e2-7777-7000-8000-000000000001')).toEqual(expect.arrayContaining(['change-log', 'order-message', 'orders']))
    expect(of('/p/ACME/orders/new')).not.toEqual(of('/p/ACME/orders/0190f0e2-7777-7000-8000-000000000001'))
    expect(of('/sign-in')).toEqual(['ds-words'])
    expect([of('/no/such/page'), of(null)]).toEqual([[], []])
  })

  it('a phone of the floor holds every list that a program of its pages reads, for the time without a network', () => {
    const held = new Set<string>([...FLOOR_NAMESPACES, ...FLOOR_SHARED_LISTS])
    const missing = Object.entries(known.pages).filter(([route]) => route === '/floor' || route.startsWith('/floor/')).flatMap(([route, places]) => places.map((place) => known.lists[place]!).filter((list) => !held.has(list)).map((list) => `${route}: ${list}`))
    expect(missing).toEqual([])
  })
})
