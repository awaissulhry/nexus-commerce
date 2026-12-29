import { readFileSync } from 'node:fs'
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

  it('all fields of a phone have one size of letters, 16 px: below it an iPhone zooms the page into the field', () => {
    const css = read('./finger.css')
    expect(css).toMatch(/@media \(max-width: 760px\) \{\s*html \.nds-phone-touch :is\(\.nds-listbox-btn, \.nds-ms-btn, \.nds-combo-in, \.nds-size-grid-input\),[^}]*font-size: 16px;/)
  })
})
