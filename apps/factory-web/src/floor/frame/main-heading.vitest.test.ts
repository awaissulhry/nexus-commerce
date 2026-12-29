import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/**
 * Who listens to a page jumps to its main heading first. The frame gives every page of the floor exactly one: its title (on a phone, where the bar shows
 * the way and no title, for the ear alone). So no page writes a second one: what it calls its own parts begins one step lower.
 */
const FLOOR = fileURLToPath(new URL('..', import.meta.url))
const parts = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? parts(join(dir, entry.name)) : entry.name.endsWith('.tsx') ? [join(dir, entry.name)] : []))

describe('one main heading on every page of the floor', () => {
  it('the frame writes it, in both of its shapes', () => {
    const frame = readFileSync(join(FLOOR, 'frame/view/FloorFrameView.tsx'), 'utf8')
    expect(frame.match(/<h1\b[^>]*>\{title\}<\/h1>/g)).toEqual(['<h1 className="sr-only">{title}</h1>', '<h1 className="fw-floor-title-main">{title}</h1>'])
  })
  it('no page writes a second one (the page of an error has no frame)', () => {
    const others = parts(FLOOR).filter((file) => /<h1\b/.test(readFileSync(file, 'utf8'))).map((file) => file.slice(FLOOR.length))
    expect(others.sort()).toEqual(['frame/view/FloorFrameView.tsx', 'problem/FloorProblem.tsx'])
  })
})
