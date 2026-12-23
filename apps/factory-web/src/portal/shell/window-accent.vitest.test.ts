import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/**
 * owr-b-10 step 10.2 (design `prototype/css/base.css:52-53` `.brand` / `html.dark .brand`; `prototype/js/app.js:64` the window root
 * takes `brand`): the portal's windows keep the teal primary in DARK too. The DS Modal that opens dark draws `.dark` on itself
 * (packages/ui `components/Modal.tsx` + `lib/opens-dark.ts`), and the DS's `.dark` block (`styles/tokens.css`) set the pale blue
 * `--nds-primary` again on it. The portal's dark rule now reaches every `.dark` surface while the portal is shown.
 */
const css = readFileSync(new URL('./portal-shell.css', import.meta.url), 'utf8')
const modal = readFileSync(new URL('../../../../../packages/ui/src/components/Modal.tsx', import.meta.url), 'utf8')

/** The declarations of the rule whose selector list is exactly `selectors`. */
const ruleOf = (selectors: string): string | null => {
  const at = css.indexOf(`${selectors} {`)
  if (at < 0) return null
  return css.slice(at, css.indexOf('}', at))
}

describe('owr-b-10 — the dark-mode window accent is the portal’s teal', () => {
  it('a DS window that opens dark still carries `.dark` on itself (why the root’s teal did not reach it)', () => {
    expect(modal).toMatch(/dark \? 'dark' : ''/)
  })

  it('ONE dark rule for the page and for every `.dark` window, menu or popup while the portal is shown', () => {
    const rule = ruleOf(`:root[data-fw-door='portal'] .dark,\n.dark[data-fw-door='portal']`)
    expect(rule).not.toBeNull()
    expect(rule).toContain('--nds-primary: color-mix(in srgb, var(--nds-grid-tone-cyan-fg) 60%, var(--nds-green-500));')
    expect(rule).toContain('--nds-primary-hover:')
    expect(rule).toContain('--nds-primary-dark:')
    expect(rule).toContain('--nds-primary-soft:')
  })

  it('the light teal stays on the root (a light window inherits it), and the dark rule is the light one’s twin', () => {
    expect(ruleOf(`:root[data-fw-door='portal']`)).toContain('--nds-primary: color-mix(in srgb, var(--nds-cyan-700), var(--nds-green-700));')
  })

  it('DS tokens only: no raw colour in the accent rules', () => {
    const accent = `${ruleOf(`:root[data-fw-door='portal']`)}${ruleOf(`:root[data-fw-door='portal'] .dark,\n.dark[data-fw-door='portal']`)}`
    expect(accent).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(|hsl\(/i)
  })
})
