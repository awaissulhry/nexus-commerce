import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { designScreen } from './fixtures'
import * as view from './view/InstructionsView'
import { InstructionsView, type InstructionsViewModel } from './view/InstructionsView'

/**
 * owr-s5-17 group B gave the instructions screen (SCR-174) a window mode: the basket page's "See the design" and "Design page" opened it
 * as the floor's window. owr-s5-20 step 7 (look W-82 (3) c) gave the basket page its own design window (the design sheet, basket/design),
 * and step 15 (Owner: nothing unused stays) took the window mode away. Pins moved to the new truth: the screen is the page in the floor
 * frame only; nothing passes it a window; the basket page opens the design sheet. Made-up data.
 */

const source = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const caseOf = (id: string): InstructionsViewModel => designScreen.cases.find((entry) => entry.id === id)!.model
const draw = (model: InstructionsViewModel) =>
  renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['floor', 'floor-instructions', 'floor-scans']) }, createElement(InstructionsView, { model, onAction: () => undefined })))

describe('owr-s5-20 step 15 — the instructions screen is the page alone (its window mode is gone)', () => {
  it('the page: the floor frame, its head and tabs, never a window', () => {
    const html = draw(caseOf('first-time'))
    expect(html).toContain('nds-floor-frame')
    expect(html).toContain('fw-fi-head')
    expect(html).not.toContain('role="dialog"')
    expect(html).not.toContain('fw-fi-window')
  })

  it('no window prop, no window foot, no window class; the container takes no window and every hand-over is its own', () => {
    const screen = source('./view/InstructionsView.tsx')
    expect('windowActions' in view).toBe(false)
    expect(screen).not.toContain('window?:')
    expect(screen).not.toContain('fw-fi-window')
    expect(screen).not.toContain('<Modal')
    const container = source('./Instructions.tsx')
    expect(container).toContain('export function FloorInstructions() {')
    expect(container).toContain('if (offer.current === undefined) offer.current = takeInstructionsOffer()')
    expect(container).toContain('if (handed.current === undefined) handed.current = store.takeScan()')
    expect(container).not.toContain('shell')
  })

  it('nothing opens it as a window: the basket page opens the design sheet in its own window', () => {
    const page = source('../../basket/page/view/BasketPageView.tsx')
    expect(page).not.toContain('FloorInstructions')
    expect(page).toContain("<DesignWindow code={model.design.code} title={designTitle} onClose={() => onAction({ type: 'closeDesign' })} />")
    expect(source('../../basket/page/BasketPage.tsx')).toContain("case 'closeDesign':\n        return setDesignOpen(false)")
  })
})
