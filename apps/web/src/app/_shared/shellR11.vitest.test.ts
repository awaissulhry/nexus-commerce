/**
 * R11 (Outbound v2, 2026-12-11) — the app shell: one blue (the DS primary, not a blue-600 override on the hosts that wrap
 * every page), the DS ground (not Tailwind's near-black slate-950), Ask AI in a strip of its own below the page's scroll
 * area, ink on primary that reads in both themes, and 44 px phone controls in the area navigation.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const root = join(__dirname, '..', '..', '..', '..', '..')
const read = (p: string) => readFileSync(join(root, p), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
const shell = read('apps/web/src/app/_shared/shared-shell.css')
const topbar = read('apps/web/src/app/_shared/app-topbar.css')
const rail = read('packages/ui/src/patterns/shell/app-rail.css')
const patterns = read('packages/ui/src/styles/patterns.css')
const appShell = readFileSync(join(root, 'apps/web/src/components/layout/AppShell.tsx'), 'utf8')

/** The declarations of every rule whose selector list contains `selector` exactly. */
function blocks(css: string, selector: string): string[] {
  return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter((m) => m[1].split(',').map((s) => s.trim()).includes(selector))
    .map((m) => m[2])
}

describe('R11 shell', () => {
  it('sets no --nds-primary on the hosts that wrap the page (one blue: the DS primary)', () => {
    for (const host of ['.nds-chrome-host', '.app-rail-host', '.dark .nds-chrome-host', '.dark .app-rail-host']) {
      for (const body of blocks(shell, host)) expect(body).not.toMatch(/--nds-primary\s*:/)
    }
  })

  it('grounds the app on the DS --nds-bg, not a Tailwind slate class', () => {
    expect(blocks(shell, '.app-rail-host').some((b) => /background:\s*var\(--nds-bg\)/.test(b))).toBe(true)
    expect(appShell).not.toMatch(/app-rail-host[^"]*bg-slate/)
  })

  it('gives Ask AI its own strip under the page and zeroes the nested reserves inside main', () => {
    expect(blocks(shell, ':root[data-nds-fab-on-page] .app-rail-host').join()).toMatch(/--nds-shell-fab-strip:\s*var\(--nds-fab-reserve-block\)/)
    const main = blocks(shell, ':root[data-nds-fab-on-page] .app-rail-host #main-content').join()
    expect(main).toMatch(/margin-bottom:\s*var\(--nds-shell-fab-strip\)/)
    expect(main).toMatch(/--nds-fab-reserve-block:\s*0px/)
    expect(main).toMatch(/--nds-fab-reserve-inline:\s*0px/)
    expect(appShell).toMatch(/<main id="main-content"/)
  })

  it('draws ink ON primary with --nds-text-inverse (white light, navy dark), never a fixed white', () => {
    expect(blocks(rail, '.h10-item.on').join()).toMatch(/color:\s*var\(--nds-text-inverse\)/)
    expect(blocks(rail, '.h10-item.on .ico svg').join()).toMatch(/color:\s*var\(--nds-text-inverse\)/)
    for (const sel of ['.nds-topbar-brand .logo', '.nds-topbar-avatar']) {
      const b = blocks(topbar, sel).join()
      expect(b).toMatch(/background:\s*var\(--nds-primary\)/)
      expect(b).toMatch(/color:\s*var\(--nds-text-inverse\)/)
    }
  })

  it('makes the area navigation controls 44 px on a phone', () => {
    const phone = patterns.slice(patterns.indexOf('@media (max-width: 719px)'))
    expect(blocks(phone, '.nds-secondary-navigation .nds-tbtn').join()).toMatch(/width:\s*44px;\s*height:\s*44px/)
    expect(blocks(phone, '.nds-secondary-nav-toggle').join()).toMatch(/width:\s*44px;\s*height:\s*44px/)
    expect(blocks(phone, '.nds-secondary-nav-link').join()).toMatch(/min-height:\s*44px/)
  })

  it('keeps every collapsed rail control in the Tab order (no display:none under the collapsed rail) with a ring', () => {
    const collapsed = '.h10-rail:not(:hover):not(:has(:focus-visible)):not(.pinned)'
    for (const part of ['.h10-parent-chev', '.h10-railhdr-wrap', '.h10-railft-wrap']) {
      const b = blocks(rail, `${collapsed} ${part}`).join()
      expect(b, part).not.toMatch(/display:\s*none/)
      expect(b, part).toMatch(/opacity:\s*0/)
      expect(b, part).toMatch(/pointer-events:\s*none/)
    }
    expect(blocks(rail, '.h10-parent-chev:focus-visible').join()).toMatch(/outline:\s*2px solid var\(--nds-rail-current-fg\)/)
  })

  it('makes the top bar controls 44 px on a phone', () => {
    const phone = topbar.slice(topbar.indexOf('@media (max-width: 719px)'))
    expect(blocks(phone, '.nds-topbar .nds-tbtn').join()).toMatch(/min-width:\s*44px;\s*min-height:\s*44px/)
  })
})
