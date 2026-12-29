import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Paperclip } from 'lucide-react'
import { describe, expect, it } from 'vitest'
import { WINDOW_TONES } from './model'
import { WindowTitle } from './view/WindowTitle'

/**
 * owr-b-10 step 10.3 — the design's window icon tile (`prototype/js/ui.js:285` modalShell + M_ICON; `prototype/css/v2.css:849-850`
 * `.mhead` / `.micon`: 40 px, corner 12 px, icon 19 px, 12 px gap, `--t-bg` + `--t-solid`, centred with the name and Close). The DS
 * Modal takes a node as its title, so the factory Modal (lib/i18n/ds-parts) draws the tile — packages/ui untouched.
 */
const source = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const uncommented = (css: string): string => css.replace(/\/\*[\s\S]*?\*\//g, '')

describe('owr-b-10 — the window icon tile', () => {
  it('draws the tile (decoration, aria-hidden) in its tone, then the name', () => {
    const html = renderToStaticMarkup(createElement(WindowTitle, { icon: Paperclip, tone: 'blue', children: 'Add a file' }))
    expect(html).toMatch(/^<span class="fw-wtile fw-dept-tone-blue" aria-hidden="true"><svg[^>]*>[\s\S]*<\/svg><\/span>Add a file$/)
  })

  it('slate when no tone is named (the design’s default)', () => {
    expect(renderToStaticMarkup(createElement(WindowTitle, { icon: Paperclip, children: 'x' }))).toContain('class="fw-wtile fw-dept-tone-slate"')
  })

  it('the factory Modal draws it when a window names its icon or (owr-b-63, P round 36) its title\'s words give one; the DS Modal and packages/ui stay as they are', () => {
    const parts = source('../i18n/ds-parts.tsx')
    expect(parts).toContain('export type ModalProps = ComponentPropsWithoutRef<typeof DsModal> & { readonly icon?: LucideIcon | null; readonly tone?: WindowTone }')
    expect(parts).toContain('title={tile && title != null ? (')
    expect(parts).toContain('<WindowTitle icon={tile} tone={tone ?? auto?.tone}>')
    // the DS Modal's title takes a node (why no packages/ui change is needed)
    expect(source('../../../../../packages/ui/src/components/Modal.tsx')).toMatch(/title\?: ReactNode/)
  })

  it('the design’s sizes, centred on the name and Close; the tone’s background and its icon step (lighter in the dark look); DS tokens only', () => {
    const css = uncommented(source('./window-tile.css'))
    expect(css).toMatch(/\.nds-modal-h:has\(\.fw-wtile\) \{\s*align-items: center;/)
    expect(css).toMatch(/\.nds-modal-hl:has\(\.fw-wtile\) \{[^}]*padding-inline-start: calc\(40px \+ var\(--nds-space-12\)\);/)
    expect(css).toMatch(/\.fw-wtile \{[^}]*width: 40px;[^}]*height: 40px;[^}]*border-radius: var\(--nds-radius-2xl\);[^}]*background: var\(--fw-dept-bg\);[^}]*color: var\(--fw-dept-icon, var\(--fw-dept-solid, var\(--fw-dept-fg\)\)\);/)
    expect(css).toMatch(/\.fw-wtile > svg \{\s*width: 19px;\s*height: 19px;/)
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/)
  })

  it('every window tone has its colours (lib/department) and its solid step (lib/dept-solid), light and dark', () => {
    const tones = uncommented(source('../department/department.css'))
    const solid = uncommented(source('../dept-solid/dept-solid.css'))
    for (const tone of WINDOW_TONES) {
      expect(tones, tone).toContain(`.fw-dept-tone-${tone} {\n  --fw-dept-bg: var(--nds-grid-tone-${tone}-bg);`)
      expect(solid, tone).toContain(`.fw-dept-tone-${tone} {\n  --fw-dept-solid:`)
    }
    expect(solid).toContain(":root.dark [class*='fw-dept-tone-'] {\n  --fw-dept-solid: var(--fw-dept-rule);")
  })

  it('the frame (WindowShell) gives every window the design’s default tile, Info in slate, unless it names another (or null)', () => {
    const view = source('./view/WindowShell.tsx')
    expect(view).toContain("icon = Info, tone = 'slate'")
    expect(view).toContain('readonly icon?: LucideIcon | null')
  })
})
