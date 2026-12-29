import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { render, textOf } from '../../../lib/record-thread/parts/testing'
import { recordSchema } from '../../../lib/order-draft/schema'
import { orderWords, PREFIX } from './design-data'
import { requestStepsOf, requestWaitRowsOf } from './request-look'
import type { RequestFrame } from './request-record'
import { RequestOverview, type RequestLook } from './view/RequestTabs'

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

/**
 * owr-s1-r5-4 (no-stops row 5; plan-S1 § "Row 5" r5-4; P/rec.js:90 the notice, :510 the row, sheet.js:280-284 the window): the Draft / Sent
 * order's page shows the design that waits for the customer — the confirmed order's notice "The factory waits for your approval of the
 * design." with "Look at the design", the Asks row first on you, both opening the confirmed order's ONE design window; answered, its receipt
 * (the confirmed order's words) and the page reads again. Made-up data only.
 */

const words = orderWords('en')
const rows = (designWaits: boolean) => requestWaitRowsOf({ status: 'SENT', asks: [], filesHref: `${PREFIX}/orders/requests/r1?tab=files`, designWaits }, words)
const frame = { id: 'r1', version: 3, title: 'Your order 7 · Race kit', name: 'Your order 7', subject: 'Race kit', customerRef: null, life: 'sent', note: null, status: 'SENT', orderId: null, lines: 0, pieces: 0, wanted: null, sentAt: '2026-12-08T09:00:00Z', seesPrices: false, primary: 'takeBack', may: { send: false, takeBack: true, picture: false }, picture: null } as unknown as RequestFrame
const look = (designWaits: boolean): RequestLook =>
  ({
    lines: [],
    steps: requestStepsOf('SENT', 0, words),
    waiting: rows(designWaits),
    materials: [],
    delivery: null,
    currency: 'EUR',
    remake: null,
    designWaits,
    agreedHref: null,
    pricesHref: null,
    held: null,
    files: { read: { total: 0 }, asks: [], acts: null, viewer: null, picture: false },
  }) as unknown as RequestLook

describe('owr-s1-r5-4: the design that waits for you on a Draft / Sent order', () => {
  it('the read carries it (an older answer: none)', () => {
    expect(recordSchema.shape.request.shape.designApproval.parse({ requestId: 'ap-1' })).toEqual({ requestId: 'ap-1' })
    expect(recordSchema.shape.request.shape.designApproval.parse(undefined)).toBeUndefined()
  })

  it('the Asks row: first on you, the confirmed order’s words, its door the design window; none without it', () => {
    expect(rows(true).you[0]).toEqual({ id: 'design', mark: 'approval', text: 'The design waits for your approval', door: { kind: 'design' } })
    expect(rows(false).you.map((row) => row.id)).not.toContain('design')
  })

  it('the Overview: the confirmed order’s notice with "Look at the design" (only with the window’s act); the row’s door too', () => {
    const text = textOf(render(createElement(RequestOverview, { frame, look: look(true), href: `${PREFIX}/orders/requests/r1`, prefix: PREFIX, page: null, actions: { onDesign: () => undefined } })))
    expect(text).toContain('The factory waits for your approval of the design.')
    expect(text.match(/Look at the design/g)?.length).toBe(2) // the notice and the Asks row
    const without = textOf(render(createElement(RequestOverview, { frame, look: look(true), href: `${PREFIX}/orders/requests/r1`, prefix: PREFIX, page: null })))
    expect(without).not.toContain('The factory waits for your approval of the design.')
    expect(without).not.toContain('Look at the design')
    expect(textOf(render(createElement(RequestOverview, { frame, look: look(false), href: `${PREFIX}/orders/requests/r1`, prefix: PREFIX, page: null, actions: { onDesign: () => undefined } })))).not.toContain('Look at the design')
  })

  it('the page opens the confirmed order’s ONE window with its rules; the receipt in its words; the read again', () => {
    const hook = read('./use-design-window.ts')
    expect(hook).toContain('const page = await fetchApproval(api, id)')
    expect(hook).toContain('answerApproval(api, dialog.page.request.id, body, keyFor(body))')
    expect(hook).toContain('if (designHeld(dialog.page, facts)) return')
    const page = read('./RequestOrderPage.tsx')
    expect(page).toContain("setNotice({ tone: 'success', text: words.t(decision === 'APPROVED' ? 'designWindow.done.APPROVED' : 'designWindow.done.REFUSED') })")
    // The window it is pressed in stays while the question is read, and closes with the answer (one window at a time).
    expect(page).toContain('...(openDesign ? { onDesign: openDesign } : {}),')
    expect(page).toMatch(/shutWindows\.current = \(\) => \{\s*setChangesOpen\(false\)\s*page\.waits\.onClose\(\)/)
    // Who may answer gets the one window of every yes (Home's: the whole file, one press, Undo); the old one says why to who may not.
    // A press before the list of what waits is there reads it first (answers/yes-door.ts): the older window is only for who may not answer.
    expect(page).toContain('const openDesign = yesDoor(door, designApproval?.requestId, design.open, ')
    expect(read('./view/RequestOrderView.tsx')).toContain('{model.design ? <DesignWindow model={model.design} actions={actions?.design} /> : null}')
  })
})
