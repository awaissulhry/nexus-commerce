import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { DESK_EVENTS, movesDesk } from './model'

// gh-s1-desk (glitch hunt 12-07, lane S1): the design desk follows the live stream (E6); the design's send is drawn only where there is a
// design to ask (E7); a design sent anyway and refused says why in its window (E9).
const here = dirname(fileURLToPath(import.meta.url))
const read = (path: string) => readFileSync(join(here, path), 'utf8')

describe('gh-s1-desk', () => {
  it('E6: a design request, a floor ask or an order event moves the desk; other events do not', () => {
    expect(DESK_EVENTS).toEqual(['approval_request.', 'help_call.', 'sales_order.', 'thread.designer_'])
    for (const type of ['approval_request.answered', 'approval_request.asked', 'help_call.raised', 'help_call.answered', 'sales_order.confirmed', 'thread.designer_answered']) expect(movesDesk(type), type).toBe(true)
    for (const type of ['invoice.issued', 'thread.message_posted', 'workorder.released', 'approval.rule_changed']) expect(movesDesk(type), type).toBe(false)
  })

  it('E6: the page listens (stream and resync), reads once after the last change, and keeps its read when a re-read fails', () => {
    const page = read('./DesignDeskPage.tsx')
    expect(page).toContain('useLiveChanges({ onChange: (change) => (movesDesk(change.type) ? again() : undefined), onReconnect: again })')
    expect(page).toContain("setRead((now) => (now.status === 'ready' ? now : { status: 'failed'")
    expect(page).toContain('}, 700)')
  })

  it('E7: the Changes head draws the send only on a live order whose design is not approved', () => {
    const agreement = read('../../sales/orders/record/changes/view/AgreementSection.tsx')
    expect(agreement).toContain("const gone = order.status === 'CANCELLED' || order.status === 'CLOSED'")
    expect(agreement).toContain("const send = flow.design.may && !gone && flow.design.state !== 'APPROVED' ? <SendDesignDoor")
  })

  it('E9: the "Do it anyway…" window says a refusal in it; the desk and the order page pass theirs', () => {
    const window = read('../../../lib/window-shell/view/DoItAnywayWindow.tsx')
    expect(window).toContain('{problem ? <Banner tone="danger" title={problem} /> : null}')
    expect(read('../../_shared/design-look/use-design-send.tsx')).toContain('problem={warnings ? problem : null}')
    expect(read('../../sales/orders/record/OrderRecord.tsx')).toContain('problem={designProblem /* gh-s1-desk (E9) */}')
  })
})
