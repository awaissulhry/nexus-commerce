import { readdirSync, readFileSync } from 'node:fs'
import { join, posix } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { headRoom } from './head-room'

describe('what has the focus stands below the head that stays at the top', () => {
  it('the room is as high as the head, and a little air; none where the head moves along', () => {
    expect(headRoom({ sticks: true, height: 49 })).toBe(57)
    expect(headRoom({ sticks: true, height: 120.4 })).toBe(129)
    expect(headRoom({ sticks: false, height: 96 })).toBe(0)
    expect(headRoom(null)).toBe(0)
  })

  it('the office and the portal ask it of the part that scrolls', () => {
    const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
    expect(read('../../shell/office/view/OfficeShellView.tsx')).toMatch(/useHeadRoom\(body, '\.fw-office-page', '\.fw-office-subheader', model\.path\)/)
    expect(read('../../portal/shell/view/PortalShellView.tsx')).toMatch(/useHeadRoom\(body, '\.fw-ppage', '\.fw-pband', model\.path\)/)
    expect(read('../../shell/office/office-shell.css')).toMatch(/\.fw-office-page \{[^}]*overflow: auto;/)
    expect(read('../../portal/shell/portal-shell.css')).toMatch(/\.fw-ppage \{[^}]*overflow: auto;/)
  })

  it('the page keeps the room, so no part keeps it a second time: a jump would stop a whole head too low', () => {
    const src = fileURLToPath(new URL('../..', import.meta.url))
    const wrong: string[] = []
    const walk = (dir: string) => {
      for (const entry of readdirSync(join(src, dir), { withFileTypes: true })) {
        const path = posix.join(dir, entry.name)
        // The tablets and phones of the floor have a head of their own.
        if (entry.isDirectory()) {
          if (path !== 'floor') walk(path)
        } else if (path.endsWith('.css')) {
          const css = readFileSync(join(src, path), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
          for (const [, value] of css.matchAll(/scroll-margin(?:-top|-block-start|-block)?:\s*([^;}]+)/g)) if (!/^var\(--(?:nds-space-(?:\d|1\d|2[0-4])|fw-c(?:a|tr)-land)\)$/.test(value!.trim()) && !(path === 'shell/base.css' && value!.trim() === 'calc(-1 * var(--fw-head-room, 0px))')) wrong.push(`${path}: ${value}`)
        }
      }
    }
    walk('')
    expect(wrong).toEqual([])
  })

  it('the head has a ground of its own also where no band of an area lies under it: the page never shines through', () => {
    const css = readFileSync(new URL('../../shell/office/office-shell.css', import.meta.url), 'utf8')
    expect(css).toMatch(/\.fw-office-band \{\s*background: var\(--nds-surface\);/)
  })

  it('what stands in the head itself takes that room back, exactly: the page never jumps for it', () => {
    const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
    expect(read('./head-room.ts')).toContain("box.style.setProperty('--fw-head-room', `${room}px`)")
    expect(read('../../shell/base.css')).toMatch(/:is\(\.fw-office-subheader, \.fw-pband\) :is\(a, button, input, select, textarea, \[tabindex\]\) \{\s*scroll-margin-block-start: calc\(-1 \* var\(--fw-head-room, 0px\)\);/)
  })

  it('no panel that stays beside a list hides its first lines behind that head: it starts under it', () => {
    const src = fileURLToPath(new URL('../..', import.meta.url))
    const wrong: string[] = []
    const walk = (dir: string) => {
      for (const entry of readdirSync(join(src, dir), { withFileTypes: true })) {
        const path = posix.join(dir, entry.name)
        // The tablets and phones of the floor, and the pages of a link, have a head of their own.
        if (entry.isDirectory()) {
          if (path !== 'floor' && path !== 'links') walk(path)
        } else if (path.endsWith('.css')) {
          const css = readFileSync(join(src, path), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
          for (const [, name, body] of css.matchAll(/([^{}]+)\{([^{}]*position: sticky[^{}]*)\}/g)) {
            const top = /(?:^|;)\s*(?:top|inset-block-start): ([^;}]+)/.exec(body!)?.[1]
            // 0 is the head itself, or the head of a window or of a table, which scroll on their own.
            if (top && top !== '0' && !/var\(--fw-(?:head-room|rcf-top|prf-top|prjr-top)\b/.test(top)) wrong.push(`${path} ${name!.trim()} ${top}`)
          }
        }
      }
    }
    walk('')
    expect(wrong).toEqual([])
  })
})
