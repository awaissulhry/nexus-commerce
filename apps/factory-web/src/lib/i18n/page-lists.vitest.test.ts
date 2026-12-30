import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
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
    const order = of('/w/ACME/sales/orders/0190f0e2-7777-7000-8000-000000000001')
    expect(order).toEqual(expect.arrayContaining(['order-lines', 'order-message', 'orders']))
    // Its tab Changes comes later, with its words.
    expect(order).not.toContain('change-log')
    expect(of('/p/ACME/orders/new')).not.toEqual(of('/p/ACME/orders/0190f0e2-7777-7000-8000-000000000001'))
    expect(of('/sign-in')).toEqual(['ds-words'])
    expect([of('/no/such/page'), of(null)]).toEqual([[], []])
  })

  it('comments say nothing to the build: a quote mark in one hides no import', () => {
    const dir = mkdtempSync(join(tmpdir(), 'page-lists-'))
    try {
      writeFileSync(join(dir, 'b.ts'), "readsLists('undo')\n")
      writeFileSync(join(dir, 'a.ts'), "import {\n  one, // the page's own\n  /* it's two */ two,\n} from './b'\nconst address = 'http://x' // readsLists('orders')\nreadsLists(NAME)\nconst NAME = 'records'\n")
      expect([...readProgramLists(dir).of([join(dir, 'a.ts')])].sort()).toEqual(['records', 'undo'])
    } finally {
      rmSync(dir, { recursive: true })
    }
  })

  it('the table of all pages stays on the server: only its own part reads it', () => {
    const all = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? all(join(dir, entry.name)) : /\.tsx?$/.test(entry.name) && !/vitest/.test(entry.name) ? [join(dir, entry.name)] : []))
    const readers = all(SRC).filter((file) => /from '[^']*\/page-lists'/.test(readFileSync(file, 'utf8')) || /from '\.\/page-lists'/.test(readFileSync(file, 'utf8')))
    expect(readers.map((file) => file.slice(SRC.length))).toEqual(['lib/ahead/files-of.ts', 'lib/i18n/ProgramLists.tsx'])
    for (const file of ['lib/ahead/files-of.ts', 'lib/ahead/Ahead.tsx', 'lib/i18n/ProgramLists.tsx']) expect(readFileSync(join(SRC, file), 'utf8')).not.toContain('use client')
    // Who names it draws on the server.
    expect(all(SRC).filter((file) => /from '[^']*\/files-of'/.test(readFileSync(file, 'utf8')) && !file.endsWith('.test.ts')).map((file) => file.slice(SRC.length))).toEqual(['app/(floor)/floor/page.tsx', 'lib/ahead/Ahead.tsx'])
  })

  it('a phone of the floor holds every list that a program of its pages reads, for the time without a network', () => {
    const held = new Set<string>([...FLOOR_NAMESPACES, ...FLOOR_SHARED_LISTS])
    const missing = Object.entries(known.pages).filter(([route]) => route === '/floor' || route.startsWith('/floor/')).flatMap(([route, places]) => places.map((place) => known.lists[place]!).filter((list) => !held.has(list)).map((list) => `${route}: ${list}`))
    expect(missing).toEqual([])
  })
})

describe('a part that its page brings with next/dynamic', () => {
  it('is drawn with the page: its lists are named with the page too', () => {
    const { pages, lists } = known
    const order = pages['/p/[party]/orders/[id]']!.map((place) => lists[place])
    // Read by the customer's order page itself, which the route brings that way.
    expect(order).toContain('undo')
    expect(order.length).toBeGreaterThan(5)
  })
})
