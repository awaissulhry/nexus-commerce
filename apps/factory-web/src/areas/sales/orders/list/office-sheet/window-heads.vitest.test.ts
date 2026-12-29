import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { WINDOW_TONES } from '../../../../../lib/window-shell/model'

/**
 * owr-s2-14 — S2's windows on the factory Modal (lib/i18n/ds-parts), so each wears the design's head tile (owr-b-10/11: the frame
 * reaches every DS window by CSS; the tile only comes through the wrapper's `icon` + `tone`). Each icon is the design's: the window's
 * own head in the prototype, else its ONE head rule (`prototype/js/ui.js:282` M_ICON, the icon follows the title's words).
 * Read as text (node environment): the import and the props are the truth here. Written, not run (Owner rule).
 */
const WINDOWS: readonly { readonly file: string; readonly icon: string; readonly tone: string; readonly modals: number; readonly design: string }[] = [
  { file: './windows/AsksWindow.tsx', icon: 'ArrowRightLeft', tone: 'blue', modals: 1, design: "sheet.js:277 'The customer asks for a change' → M_ICON swap blue" },
  { file: './windows/DeleteDraftsWindow.tsx', icon: 'Trash2', tone: 'red', modals: 1, design: "app.js:65 bindraft askModal('trash', 'red')" },
  { file: './windows/GiveDesignerWindow.tsx', icon: 'ImageIcon', tone: 'pink', modals: 1, design: 'sheet.js:152 image button + M_ICON /design/ image pink' },
  { file: './windows/PickCustomerWindow.tsx', icon: 'Users', tone: 'blue', modals: 1, design: 'M_ICON /customer/ users blue' },
  { file: '../../../returns/claim-link/view/ClaimLinkDialog.tsx', icon: 'AlertTriangle', tone: 'red', modals: 2, design: 'ship.js:191 claimModal micon t-red alert' },
  { file: '../../../../people/by-customer/PeopleByCustomerPage.tsx', icon: 'Users', tone: 'red', modals: 1, design: "app.js:65 poolout askModal('users', 'red')" },
]

const source = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8')

describe('owr-s2-14 — S2’s windows open through the factory Modal with the design’s head tile', () => {
  for (const entry of WINDOWS) {
    it(`${entry.file.split('/').pop()}: ${entry.icon} · ${entry.tone} (${entry.design})`, () => {
      const text = source(entry.file)
      // the DS Modal is no longer imported directly; the factory Modal is
      expect(text).not.toMatch(/import \{[^}]*\bModal\b[^}]*\} from '@nexus\/ui\/components'/)
      expect(text).toMatch(/import \{ Modal(?:, \w+)* \} from '(\.\.\/)+lib\/i18n\/ds-parts'/)
      // the design's icon (lucide) and tone on every <Modal of the file
      expect(text).toMatch(new RegExp(`import \\{[^}]*\\b${entry.icon}\\b[^}]*\\} from 'lucide-react'`))
      expect(text.split('<Modal').length - 1).toBe(entry.modals)
      expect(text.split(`icon={${entry.icon}}`).length - 1).toBe(entry.modals)
      expect(text.split(`tone="${entry.tone}"`).length - 1).toBeGreaterThanOrEqual(entry.modals)
    })
  }
  // owr-s2-42 item 4 (pin moved): Review and save is the order page's ONE window (record/view/lines/ReviewSave.tsx: List · orange, rec.js:392
  // leReviewModal micon t-orange list); the sheet's ReviewChangeWindow hosts it and opens no Modal of its own.
  it('ReviewChangeWindow.tsx: the order page’s ReviewSave — List · orange (rec.js:392 leReviewModal micon t-orange list)', () => {
    const host = source('./windows/ReviewChangeWindow.tsx')
    expect(host.split('<Modal').length - 1).toBe(0)
    expect(host).toContain('<ReviewSave ')
    const review = source('../../record/view/lines/ReviewSave.tsx')
    expect(review).toMatch(/import \{ Modal(?:, \w+)* \} from '(\.\.\/)+lib\/i18n\/ds-parts'/)
    expect(review).toContain('icon={List}')
    expect(review).toContain('tone="orange"')
  })
  it('the tones are the window tones the tile knows', () => {
    for (const entry of WINDOWS) expect(WINDOW_TONES as readonly string[]).toContain(entry.tone)
  })
})
