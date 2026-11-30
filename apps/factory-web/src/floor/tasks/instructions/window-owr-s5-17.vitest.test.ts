import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { designScreen } from './fixtures'
import { InstructionsView, windowActions, type InstructionsStep, type InstructionsViewModel } from './view/InstructionsView'

/**
 * owr-s5-17 group B (look row W-82 (3); P/fplus.js:117 "See the design" and P/floor.js:62 "Design page" → `modal sheet|…`; P/office.js:172
 * modalShell: the design in a window with ONE foot button "Close") — the basket page opens the instructions screen (SCR-174) as the
 * floor's window over itself, never the instructions page: the same content (no second copy), drawn in the floor's one window (640 px
 * on a tablet or a PC, a sheet on a phone), its foot Close (and Seen while due; Back and Send in a spec problem). Made-up data.
 */

// The DS Modal draws in a portal in the browser; on the server render of a test it is drawn in place (its title, body and foot).
vi.mock('@nexus/ui/components', async (original) => {
  const actual = await original<typeof import('@nexus/ui/components')>()
  const Modal = ({ open, title, children, footer, className }: { open: boolean; title?: unknown; children?: unknown; footer?: unknown; className?: string }) =>
    open ? createElement('section', { role: 'dialog', className }, createElement('h2', null, title as never), children as never, footer as never) : null
  return { ...actual, Modal }
})

const source = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const caseOf = (id: string): InstructionsViewModel => designScreen.cases.find((entry) => entry.id === id)!.model
const shell = { title: 'Design page', closeLabel: 'Close', onClose: () => undefined }
const draw = (model: InstructionsViewModel, inWindow = true) =>
  renderToString(
    createElement(
      I18nProvider,
      { locale: 'en', messages: messagesFor('en', ['floor', 'floor-instructions', 'floor-scans']) },
      createElement(InstructionsView, { model, onAction: () => undefined, ...(inWindow ? { window: shell } : {}) }),
    ),
  )
const close = { label: 'Close', onPress: () => undefined, variant: 'secondary' as const, id: 'close' }
const back = { label: 'Back', onPress: () => undefined, variant: 'secondary' as const }
const seen = { label: 'Seen', onPress: () => undefined, id: 'seen' }
const send = { label: 'Send', onPress: () => undefined, id: 'send' }
const stepOf = (id: string): InstructionsStep => caseOf(id).step

describe('owr-s5-17 B: the window\'s foot — Close, and only the page\'s main action that stays in the window', () => {
  // owr-s5-19 step 13 (b) (W-82 (3); P/office.js:172 `<button class="btn">Close</button>`): moved to the new truth — Close alone is the
  // plain button (secondary), not the strong one.
  it('open with Seen due: Close then Seen; open with nothing due: Close alone, a plain button', () => {
    expect(windowActions(stepOf('first-time'), [back, seen], close).map((action) => action.id)).toEqual(['close', 'seen'])
    const alone = windowActions(stepOf('not-due'), [{ ...back, variant: 'primary' }], close)
    expect(alone).toHaveLength(1)
    expect([...alone][0]).toMatchObject({ id: 'close', variant: 'secondary', label: 'Close' })
  })

  it('a spec problem keeps its Back and Send; after it, Close then back to the instruction; a failure or the camera: Close', () => {
    expect(windowActions(stepOf('problem'), [back, send], close).map((action) => action.label)).toEqual(['Back', 'Send'])
    expect(windowActions(stepOf('problem-camera'), null, close).map((action) => action.id)).toEqual(['close'])
    const after = windowActions(stepOf('sent'), [{ label: 'Instruction', onPress: () => undefined, variant: 'secondary' }, { label: 'Home', onPress: () => undefined }], close)
    expect(after.map((action) => action.label)).toEqual(['Close', 'Instruction'])
    expect([...after][1]).toMatchObject({ variant: 'primary' })
    expect(windowActions(stepOf('not-found'), [{ label: 'Home', onPress: () => undefined }, { label: 'Another bundle', onPress: () => undefined }], close).map((action) => action.label)).toEqual(['Close'])
  })
})

describe('owr-s5-17 B: the instructions screen drawn as the floor\'s window', () => {
  it('the same content (head, tabs, the step) in ONE window titled "Design page", its foot Close and Seen — no floor frame of its own', () => {
    const html = draw(caseOf('first-time'))
    expect(html).toMatch(/<section role="dialog" class="fw-floor-dialog fw-fi-window"><h2>Design page<\/h2>/)
    expect(html).toContain('class="fw-fi"')
    expect(html).toContain('fw-fi-head')
    expect(html).toContain('fw-fi-tabs')
    expect(html).toContain('Close')
    expect(html).toContain('Seen')
    expect(html).not.toContain('nds-floor-frame')
    expect(html).not.toContain('Back to the bundle')
  })

  it('the page itself is unchanged: the floor frame, Back, no window', () => {
    const html = draw(caseOf('first-time'), false)
    expect(html).toContain('nds-floor-frame')
    expect(html).not.toContain('role="dialog"')
  })

  it('the floor\'s one window rule (floor.css: 640 px on a tablet or a PC, a sheet on a phone): the window wears its class', () => {
    expect(source('./view/InstructionsView.tsx')).toContain('size="md" sheet className="fw-floor-dialog fw-fi-window"')
    expect(source('../../floor.css')).toMatch(/\.fw-floor-dialog \{\s*--fw-floor-window: 640px;/)
  })
})

describe('owr-s5-17 B: the basket page opens the design as a window, never the instructions page', () => {
  const page = source('../../basket/page/BasketPage.tsx')
  const view = source('../../basket/page/view/BasketPageView.tsx')
  const container = source('./Instructions.tsx')

  it('"See the design" and "Design page" (one action) open the window; Close closes it; no navigation to the design page', () => {
    expect(page).toContain("case 'designPage':\n        return load.state === 'ready' && load.read.designPageHref ? setDesignOpen(true) : undefined")
    expect(page).toContain("case 'closeDesign':\n        return setDesignOpen(false)")
    expect(page).not.toContain('router.push(load.read.designPageHref)')
    // owr-s5-19 step 13 (a): moved to the new truth — the window's title names what the basket is ("Design page · Race suit No. 19").
    // owr-s5-20 step 7 (W-82 (3) c): moved to the new truth — the window's body is the basket's design sheet (basket/design), not this
    // screen; the same window, title and Close.
    expect(view).toContain("<DesignWindow code={model.design.code} title={designTitle} onClose={() => onAction({ type: 'closeDesign' })} />")
    expect(view).not.toContain('<FloorInstructions')
    expect(view).toContain("const designTitle = view.basket.words.label ? tb('page.designTitle', { name: view.basket.words.label }) : designWord")
  })

  it('the window opens its basket\'s own code at its step, takes no other page\'s hand-over and reads no open work', () => {
    expect(container).toContain('offer.current = shell ? { code: shell.code, operationId: shell.operationId, from: null } : takeInstructionsOffer()')
    expect(container).toContain('handed.current = shell ? null : store.takeScan()')
    expect(container).toContain('if (!me || !allowed || !person || shell) return')
    expect(container).toContain('if (shell) return shell.onClose()')
  })
})
