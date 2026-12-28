import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/** ISR v2 D8: the success Pill is green on the fulfillment pages and stays blue everywhere else. */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const ui = (path: string) => read(`../../../../../../packages/ui/src/${path}`)

describe('D8 — a good label is green on the fulfillment pages only', () => {
  const css = read('./area-frame.css').replace(/\/\*[\s\S]*?\*\//g, '').trim()

  it('one rule, on the pill, under the fulfillment frame: its two tokens point at the success pair', () => {
    expect(css.match(/\.nds-pill/g)).toHaveLength(1)
    expect(css).toContain([
      ":where(:root:has([data-area-frame='fulfillment'])) .nds-pill.success {",
      '  --nds-pill-success-fg: var(--nds-success-text);',
      '  --nds-pill-success-bg: var(--nds-success-soft);',
      '}',
    ].join('\n'))
  })

  it('the area shell names its frame and loads the rule; the DS pill reads the two tokens', () => {
    const shell = read('./AreaShell.tsx')
    expect(shell).toContain("import './area-frame.css'")
    expect(shell).toContain('name="fulfillment"')
    expect(ui('styles/primitives.css')).toMatch(/\.nds-pill\.success \{\s*color: var\(--nds-pill-success-fg\);\s*background: var\(--nds-pill-success-bg\);/)
  })

  it('the DS default stays blue, for every other page', () => {
    expect(ui('styles/tokens.css')).toContain('--nds-pill-success-fg: #094397;')
  })
})
