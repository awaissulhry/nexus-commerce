import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/**
 * owr-b-17 17.1 (look BASE B-26; S4 TP-19 + SP-1) — the office's pressed chip as the design draws it: a pale fill and a navy ring, the
 * words in the text colour (prototype css/v2.css:697 `.pchip[aria-pressed="true"]{background:var(--nds-primary-soft);
 * border-color:var(--nds-primary)}`, v2.css:693 `.fk[aria-pressed="true"]`; light base.css:7/:9, dark base.css:30/:32), never the DS's
 * pale tonal chip with a ring of 1.2–1.7:1. jsdom resolves no `:has()` and no custom property chain: the rule is read as text.
 */
const css = readFileSync(new URL('./base.css', import.meta.url), 'utf8')
const ds = (path: string): string => readFileSync(new URL(`../../../../packages/ui/src/${path}`, import.meta.url), 'utf8')
const SELECTOR = `:where([data-fw-door='office']) :is(.nds-fchip, .nds-btn.nds-toolbar-fold-trigger)`

/** The declarations of the rule whose selector is exactly `selector`. */
const ruleOf = (selector: string): string | null => {
  const at = css.indexOf(`${selector} {`)
  if (at < 0) return null
  return css.slice(at, css.indexOf('}', at))
}

/** The DS's dark block (`.dark, …`), where the dark values are declared. */
const darkOf = (tokens: string): string => tokens.slice(tokens.indexOf('.dark, .dark body'))

/** `name: #rrggbb;` in `block`. */
const hexOf = (block: string, name: string): string => {
  const found = new RegExp(`${name}: (#[0-9a-f]{6});`).exec(block)
  if (!found) throw new Error(`${name} has no hex value here`)
  return found[1]!
}

/** WCAG 2 contrast of two #rrggbb colours. */
const contrast = (a: string, b: string): number => {
  const lum = (hex: string): number => {
    const [r, g, bl] = [1, 3, 5].map((at) => {
      const c = parseInt(hex.slice(at, at + 2), 16) / 255
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
    }) as [number, number, number]
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl
  }
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x) as [number, number]
  return (hi + 0.05) / (lo + 0.05)
}

describe('owr-b-17 17.1 — the office’s pressed chip: a pale fill and the design’s navy ring', () => {
  it('why: the DS chip, pressed, reads --nds-fchip-on-* — the tonal trio, whose ring hardly shows (light AND dark)', () => {
    expect(ds('styles/primitives.css')).toMatch(/\.nds-fchip:is\(\[aria-pressed='true'\], \[aria-checked='true'\]\) \{\s*background: var\(--nds-fchip-on-bg\);\s*border-color: var\(--nds-fchip-on-border\);\s*color: var\(--nds-fchip-on-fg\);/)
    expect(ds('styles/components.css')).toMatch(/\.nds-btn\.nds-toolbar-fold-trigger\.is-active \{\s*background: var\(--nds-fchip-on-bg\);\s*border-color: var\(--nds-fchip-on-border\);\s*color: var\(--nds-fchip-on-fg\);/)
    const tokens = ds('styles/tokens.css')
    expect(tokens).toContain('--nds-tonal-bg: var(--nds-blue-50);')
    expect(tokens).toContain('--nds-tonal-border: var(--nds-blue-200);')
    expect(darkOf(tokens)).toContain('--nds-tonal-border: var(--nds-border-strong);')
    // the DS ring against its own fill: under 3:1 in both themes (the finding)
    expect(contrast(hexOf(tokens, '--nds-blue-200'), hexOf(tokens, '--nds-blue-50'))).toBeLessThan(3)
    expect(contrast(hexOf(darkOf(tokens), '--nds-border-strong'), hexOf(darkOf(tokens), '--nds-primary-soft'))).toBeLessThan(3)
  })

  it('the DS tokens hold the design’s exact values, light and dark (so no raw colour is needed)', () => {
    const tokens = ds('styles/tokens.css')
    expect(tokens).toContain('--nds-blue-100: #e7f0fd;')
    expect(tokens).toContain('--nds-primary-soft: var(--nds-blue-100);')
    expect(tokens).toContain('--nds-blue-800: #134da3;')
    expect(tokens).toContain('--nds-primary: var(--nds-blue-800);')
    expect(tokens).toContain('--nds-grey-900: #1c2530;')
    expect(tokens).toContain('--nds-text: var(--nds-grey-900);')
    const dark = darkOf(tokens)
    expect(dark).toContain('--nds-primary-soft: #1c2f4d;')
    expect(dark).toContain('--nds-primary: #98bbf0;')
    expect(dark).toContain('--nds-text: #e7ebf1;')
  })

  it('ONE rule in the root kit file, on the chip (and the folded filter that reads as one): the soft primary, the primary, the text', () => {
    const rule = ruleOf(SELECTOR)
    expect(rule).not.toBeNull()
    expect(rule).toContain('--nds-fchip-on-bg: var(--nds-primary-soft);')
    expect(rule).toContain('--nds-fchip-on-border: var(--nds-primary);')
    expect(rule).toContain('--nds-fchip-on-fg: var(--nds-text);')
    // only the three variables: the DS rule keeps drawing the chip
    expect(rule).not.toMatch(/^\s+(color|background|border|border-color|box-shadow|outline):/m)
  })

  it('the office only: never the portal (its teal chip, owr-b-11) and never the floor (its own kit)', () => {
    expect(SELECTOR).toContain("[data-fw-door='office']")
    expect(SELECTOR).not.toContain('fw-portal')
    expect(SELECTOR).not.toContain('floor')
  })

  it('contrast (WCAG 1.4.11, ≥ 3:1): the ring against the fill and the page, and the words on the fill, light AND dark', () => {
    const tokens = ds('styles/tokens.css')
    const dark = darkOf(tokens)
    const light = { ring: hexOf(tokens, '--nds-blue-800'), fill: hexOf(tokens, '--nds-blue-100'), text: hexOf(tokens, '--nds-grey-900'), page: '#ffffff' }
    const night = { ring: hexOf(dark, '--nds-primary'), fill: hexOf(dark, '--nds-primary-soft'), text: hexOf(dark, '--nds-text'), page: hexOf(dark, '--nds-surface') }
    expect(tokens).toContain('--nds-white: #ffffff;')
    expect(tokens).toContain('--nds-surface: var(--nds-white);')
    for (const theme of [light, night]) {
      expect(contrast(theme.ring, theme.fill)).toBeGreaterThanOrEqual(3)
      expect(contrast(theme.ring, theme.page)).toBeGreaterThanOrEqual(3)
      expect(contrast(theme.text, theme.fill)).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('the portal keeps its own pressed chip: the same three references, read where its teal is set (the design’s ring in teal)', () => {
    const portal = readFileSync(new URL('../portal/shell/portal-shell.css', import.meta.url), 'utf8')
    const at = portal.indexOf(`:root[data-fw-door='portal'],\n:root[data-fw-door='portal'] .dark,\n.fw-portal {`)
    expect(at).toBeGreaterThan(-1)
    const rule = portal.slice(at, portal.indexOf('}', at))
    expect(rule).toContain('--nds-fchip-on-border: var(--nds-primary);')
  })

  it('only the office kit file and the portal frame re-point the chip; the floor’s sheets never do', () => {
    const src = fileURLToPath(new URL('../', import.meta.url))
    const sheets: string[] = []
    const walk = (folder: string): void => {
      for (const name of readdirSync(folder)) {
        const path = join(folder, name)
        if (statSync(path).isDirectory()) walk(path)
        else if (name.endsWith('.css') && readFileSync(path, 'utf8').includes('--nds-fchip-on-')) sheets.push(relative(src, path).split('\\').join('/'))
      }
    }
    walk(src)
    expect(sheets.sort()).toEqual(['portal/shell/portal-shell.css', 'shell/base.css'])
  })

  it('DS tokens only: no raw colour in the rule', () => {
    expect(ruleOf(SELECTOR)).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(|hsl\(/i)
  })
})

/**
 * owr-b-32 32.13 — the floor's pressed chip: the floor draws ONE DS FilterChip (the chat search's "Find in" kinds), and the design's floor
 * chip pressed is the office's `.fk` (prototype css/v2.css:693; js/chat.js:96 the floor's `cd-fk` row). The same three variables, in the
 * ONE kit file the scan above allows, scoped to the floor.
 */
describe('owr-b-32 32.13 — the floor’s pressed chip: the design’s pale fill and ring', () => {
  const FLOOR = ":where(:root[data-density='floor']) .nds-fchip"

  it('why: the floor draws a DS FilterChip, pressed by its kind', () => {
    const bar = readFileSync(new URL('../floor/chat/view/FindBar.tsx', import.meta.url), 'utf8')
    expect(bar).toMatch(/import \{[^}]*\bFilterChip\b[^}]*\} from '@nexus\/ui\/primitives'/)
    expect(bar).toContain('<FilterChip key={kind} className="fw-fchat-chip" pressed={query.kind === kind}')
  })

  it('ONE floor rule in the root kit file, beside the office’s: the soft primary, the primary, the text — only the three variables', () => {
    const rule = ruleOf(FLOOR)
    expect(rule).not.toBeNull()
    expect(rule).toContain('--nds-fchip-on-bg: var(--nds-primary-soft);')
    expect(rule).toContain('--nds-fchip-on-border: var(--nds-primary);')
    expect(rule).toContain('--nds-fchip-on-fg: var(--nds-text);')
    expect(rule!.match(/^\s+[-\w]+:/gm)).toHaveLength(3)
    expect(css.indexOf(FLOOR)).toBeGreaterThan(css.indexOf(SELECTOR))
    expect(ruleOf(FLOOR)).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(|hsl\(/i)
  })

  it('the floor only (its root marker), never the office or the portal scope', () => {
    expect(FLOOR).not.toContain('fw-office')
    expect(FLOOR).not.toContain('fw-portal')
    expect(readFileSync(new URL('../floor/FloorApp.tsx', import.meta.url), 'utf8')).toContain("html.setAttribute('data-density', 'floor')")
  })
})
