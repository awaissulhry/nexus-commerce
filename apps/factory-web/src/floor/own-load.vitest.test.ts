import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { loadSelf, loadsItself } from './own-load'

const src = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('the app that loads itself anew', () => {
  it('asks nobody: with the question of the browser open a page does nothing, and rings for nobody', () => {
    const reload = vi.fn(() => expect(loadsItself()).toBe(true))
    expect(loadsItself()).toBe(false)
    loadSelf(reload)
    expect(reload).toHaveBeenCalledTimes(1)
    // The two that do it by themselves; the browser's question of the app knows it.
    expect(src('./queue/update.ts')).toContain('loadSelf(() => globalThis.location?.reload())')
    expect(src('./problem/here.ts')).toContain('loadSelf(() => page.location.reload())')
    expect(src('./FloorApp.tsx')).toContain('loadsItself() ? undefined : event.preventDefault()')
  })

  it('a page whose code is gone lets the report of the person at the screen go first', () => {
    expect(src('./problem/FloorProblem.tsx')).toContain('answers && !(holdsNow() && Date.now() - since < HOLDS_MS) && !loadAnew(Date.now())')
    expect(src('./FloorApp.tsx')).toMatch(/dataset\[HOLDS\] = String\(leaves !== null\)\s+\/\/[^\n]*\s+return \(\) => void delete document\.documentElement\.dataset\[HOLDS\]/)
  })
})
