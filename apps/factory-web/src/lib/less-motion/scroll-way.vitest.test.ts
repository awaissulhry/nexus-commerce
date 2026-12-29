import { readdirSync, readFileSync } from 'node:fs'
import { join, posix } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { scrollWay } from './scroll-way'

const SRC = fileURLToPath(new URL('../..', import.meta.url))

describe('who asks for less motion gets it, also when a page scrolls by itself', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('softly, or at once', () => {
    expect(scrollWay()).toBe('smooth')
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(prefers-reduced-motion: reduce)' }))
    expect(scrollWay()).toBe('auto')
    vi.stubGlobal('matchMedia', () => ({ matches: false }))
    expect(scrollWay()).toBe('smooth')
  })

  it('no page scrolls softly without asking', () => {
    const wrong: string[] = []
    const walk = (dir: string) => {
      for (const entry of readdirSync(join(SRC, dir), { withFileTypes: true })) {
        const path = posix.join(dir, entry.name)
        if (entry.isDirectory()) walk(path)
        else if (/\.tsx?$/.test(path) && !/\.test\.tsx?$/.test(path) && path !== 'lib/less-motion/scroll-way.ts' && /behavior:[^,}\n]*'smooth'/.test(readFileSync(join(SRC, path), 'utf8'))) wrong.push(path)
      }
    }
    walk('')
    expect(wrong).toEqual([])
  })
})
