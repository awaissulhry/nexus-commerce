import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { heldAfter, heldFor } from './use-state-of'

describe('a tick or a reason belongs to the thing it was given for', () => {
  it('another thing starts anew, in the same drawing; the same thing keeps what was typed', () => {
    const typed = { of: ['a', true], value: 'made-up reason' }
    expect(heldFor(typed, ['a', true], '')).toBe(typed)
    expect(heldFor(typed, ['b', true], '')).toEqual({ of: ['b', true], value: '' })
    expect(heldFor(typed, ['a'], '')).toEqual({ of: ['a'], value: '' })
  })

  it('a change is kept for its own thing only: a late one for the thing before is dropped', () => {
    const now = { of: ['b'], value: 1 }
    expect(heldAfter(now, ['b'], (value) => value + 1)).toEqual({ of: ['b'], value: 2 })
    expect(heldAfter(now, ['a'], 9)).toBe(now)
  })

  it('no window empties its text after it is drawn: the next one would show it for a moment', () => {
    const root = fileURLToPath(new URL('..', import.meta.url))
    const files = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter((file) => /\.tsx?$/.test(file) && !file.includes('.test.'))
    const late = files.filter((file) => /useEffect\(\(\) => set\w+\(''\), \[/.test(readFileSync(join(root, file), 'utf8')))
    expect(late).toEqual([])
  })
})
