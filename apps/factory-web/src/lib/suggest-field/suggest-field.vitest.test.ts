import { readdirSync, readFileSync } from 'node:fs'
import { join, posix } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { escIsTheWindows } from './esc'

const SRC = fileURLToPath(new URL('../..', import.meta.url))
const box = (open: boolean, window: object | null) => ({ getAttribute: (name: string) => (name === 'aria-expanded' ? String(open) : null), closest: () => window as Element | null })

describe('Esc in a box with suggestions', () => {
  it('closes the open list first; with no list it is the window\'s; on a page with no window it stays the box\'s', () => {
    const window = {}
    expect(escIsTheWindows(box(true, window))).toBeNull()
    expect(escIsTheWindows(box(false, window))).toBe(window)
    expect(escIsTheWindows(box(false, null))).toBeNull()
  })

  it('every page uses the box that hands Esc on', () => {
    const wrong: string[] = []
    const walk = (dir: string) => {
      for (const entry of readdirSync(join(SRC, dir), { withFileTypes: true })) {
        const path = posix.join(dir, entry.name)
        if (entry.isDirectory()) walk(path)
        else if (path.endsWith('.tsx') && path !== 'lib/suggest-field/SuggestField.tsx' && /import \{[^}]*\bSuggestField\b[^}]*\} from '@nexus\/ui/.test(readFileSync(join(SRC, path), 'utf8'))) wrong.push(path)
      }
    }
    walk('')
    expect(wrong).toEqual([])
  })
})
