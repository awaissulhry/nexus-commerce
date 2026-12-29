import { readdirSync, readFileSync } from 'node:fs'
import { join, posix } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/**
 * What an effect gives back is called like a function when its part goes away. `scrollIntoView`, `scrollTo` and `scrollBy` gave nothing back for years; in the
 * newest browsers they give a promise, and TypeScript still says "nothing". An effect in one line that ends in one of them kills the page when its part closes.
 */
const GIVES_A_SCROLL = /use(?:Layout|Insertion)?Effect\(\s*\(\) =>(?!\s*(?:\{|void\b))[^\n{]*\.(?:scrollIntoView|scrollTo|scrollBy|scroll)(?:\?\.)?\(/

describe('what an effect gives back', () => {
  it('is never the answer of a scroll', () => {
    expect(GIVES_A_SCROLL.test("useEffect(() => pane.current?.scrollIntoView?.({ block: 'nearest' }), [])")).toBe(true)
    expect(GIVES_A_SCROLL.test("useEffect(() => void pane.current?.scrollIntoView(), [])")).toBe(false)
    const src = fileURLToPath(new URL('../..', import.meta.url))
    const wrong: string[] = []
    const walk = (dir: string) => {
      for (const entry of readdirSync(join(src, dir), { withFileTypes: true })) {
        const path = posix.join(dir, entry.name)
        if (entry.isDirectory()) walk(path)
        else if (/\.tsx?$/.test(path) && !path.includes('.test.') && GIVES_A_SCROLL.test(readFileSync(join(src, path), 'utf8'))) wrong.push(path)
      }
    }
    walk('')
    expect(wrong).toEqual([])
  })
})
