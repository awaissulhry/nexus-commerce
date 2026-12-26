import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/**
 * The engine's own box in the head ticks rows nobody sees when the GRID hides or pages them: all of them without `selectAll`, and
 * every page with 'all' and 'filtered'. A page that filters its own rows is safe. So a table that searches or pages in the grid
 * and has ticks uses `PageRowsSelectionHeader`.
 */
const APP = fileURLToPath(new URL('../../', import.meta.url))
const NOT_HERE = /marketing\/(ads|advertising)\/|settings\/advertising\/|grid-lab\/|_catalog\/|\.test\.tsx?$/
const files = readdirSync(APP, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.tsx') && !NOT_HERE.test(f))

describe('the box in the head of a table', () => {
  it('🔴 ticks only rows in sight where the grid itself searches or pages', () => {
    const wrong = files.filter((file) => {
      const code = readFileSync(`${APP}${file}`, 'utf8')
      const hides = /<NexusGrid/.test(code) && /\n\s+(quickFilterText=|pagination(\s|=))/.test(code) && /rowSelection=/.test(code)
      return hides && !/headerComponent: PageRowsSelectionHeader/.test(code)
    })
    expect(wrong).toEqual([])
  })
})
