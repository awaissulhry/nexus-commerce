import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('a phone is used with a finger', () => {
  it('the office and the portal ask 44 px for the page and for what lies over it (windows, menus, lists read the provider)', () => {
    for (const path of ['./office/view/OfficeShellView.tsx', '../portal/shell/view/PortalShellView.tsx']) {
      const view = read(path)
      expect(view, path).toContain('<PhoneTouchProvider value>')
      expect(view, path).toMatch(/className=\{`fw-(?:office|portal) \$\{PHONE_TOUCH_CLASS\}/)
    }
    expect(read('../../../../packages/ui/src/styles/patterns.css')).toMatch(/\.nds-phone-touch \.nds-btn:not\(\.inline\),[^}]*min-height: 44px;/)
  })

  it('a button is 44 px high also where an area lets its words take a second line: no rule of an area is stronger', () => {
    expect(read('./finger.css')).toMatch(/html \.nds-phone-touch\.nds-phone-touch\.nds-phone-touch \.nds-btn:not\(\.inline, \.ag-root \*\) \{\s*min-height: 44px;/)
    // That rule counts five names and `html` (three times the phone's, the button's, and one of `:not`): a rule of an area with a lower button has five at most.
    const root = fileURLToPath(new URL('..', import.meta.url))
    const lower = readdirSync(root, { recursive: true, encoding: 'utf8' })
      .filter((path) => path.endsWith('.css') && !path.endsWith('head-line.css'))
      .flatMap((path) => [...readFileSync(join(root, path), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{};]*\.nds-btn[^{}]*)\{[^{}]*min-height: (?:[123]?\dpx|4[0-3]px|var\(--nds-control-h-(?:sm|xs)[^;]*)/g)].flatMap(([, names = '']) => names.split(/,(?![^(]*\))/).map((one) => ({ path, one: one.trim() }))))
    expect(lower.length).toBeGreaterThan(10)
    const count = (one: string): number => one.replace(/:where\((?:[^()]|\([^()]*\))*\)/g, '').replace(/:(?:is|not)\(([^,()]*)[^()]*\)/g, '$1').match(/\.[\w-]+|\[[^\]]+\]|:(?:first|last|nth|only|hover|focus)[\w-]*/g)?.length ?? 0
    // "Still open 2" in the foot of the order's window: on a phone the foot has no such press, it stands at the end of the page.
    expect(lower.filter(({ one }) => count(one) > 5 && !one.endsWith('> .nds-modal-f .fw-od-stillmenu > .nds-btn'))).toEqual([])
  })

  it('all fields of a phone have one size of letters, 16 px: below it an iPhone zooms the page into the field', () => {
    const css = read('./finger.css')
    expect(css).toMatch(/@media \(max-width: 760px\) \{\s*html \.nds-phone-touch :is\(\.nds-listbox-btn, \.nds-ms-btn, \.nds-combo-in, \.nds-size-grid-input\),[^}]*font-size: 16px;/)
  })
})
