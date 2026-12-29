import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { FLOOR_PACK } from '../../floor/tasks/routes'

let inserted: (() => ReactNode) | null = null
vi.mock('next/navigation', () => ({ useServerInsertedHTML: (make: () => ReactNode) => void (inserted = make) }))
const { useListsHere, WordLists } = await import('./lists')

/** The line that the server writes into a page with this part. */
function lineOf(part: () => void): string {
  const Part = () => (part(), null)
  renderToStaticMarkup(createElement(WordLists, { version: 'v1', children: createElement(Part) }))
  return renderToStaticMarkup(inserted!() as never)
}

describe('the page that the server writes asks for a pack in one question', () => {
  it('also for the lists of it that the server does not read itself', () => {
    const line = lineOf(() => void useListsHere('en', FLOOR_PACK, { pack: 'floor' }))
    // The names that are asked alone, and the packs.
    const [, alone, packs] = /\(self\.__fwWords=self\.__fwWords\|\|\[\],(\[.*?\]),(\[\[.*\]\])\)<\/script>$/.exec(line)!
    expect(JSON.parse(alone!)).toEqual([])
    expect(JSON.parse(packs!)).toEqual([['en/~floor', 'en', [...FLOOR_PACK]]])
  })
  it('in Urdu: the English words under it are a pack too', () => {
    const line = lineOf(() => void useListsHere('ur', FLOOR_PACK, { pack: 'floor' }))
    expect(line).toContain('"en/~floor"')
    expect(line).toContain('"ur/~floor"')
  })
})
