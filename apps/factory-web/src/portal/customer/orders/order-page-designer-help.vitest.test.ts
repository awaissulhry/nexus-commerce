import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { CUSTOMER_STATUS_WORDS } from '@nexus/factory-domain/sales/portal-orders/status'
import { CATALOGUE } from '../../../lib/i18n/messages'
import { render, textOf } from '../../../lib/record-thread/parts/testing'
import { waitingHrefOf } from '../production/model'
import { orderRecord, orderWords, PREFIX } from './design-data'
import { requestWaitRowsOf } from './request-look'
import type { OrderRecordViewModel } from './view/OrderRecordView'
import { OverviewTab } from './view/OverviewTab'

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

/**
 * owr-s1-p2 (FINISH PORTAL H9; P/core.js:746 `designHelp`, rec.js:121 the card, app.js:224 the toast): "Ask for help with the graphics" is ONE
 * press — the ask goes to the factory's office and the person's words go to the chat of the order (or the Draft / Sent order; the server's
 * designer-help route); the page says "The factory got it. The answer comes in the chat." and reads again: the card goes, "The factory
 * works on your design" and the row "The factory works on your graphics" show. Made-up data only.
 */

function modelOf(record = orderRecord({ status: 'CONFIRMED', words: CUSTOMER_STATUS_WORDS.CONFIRMED })): OrderRecordViewModel {
  return {
    state: 'ready',
    record,
    tab: 'overview',
    prefix: PREFIX,
    offlineSince: null,
    notice: null,
    revision: { state: 'ready', page: null },
    reconfirmHeld: null,
    progress: { state: 'hidden', read: null },
    requests: { state: 'ready', items: [] },
    withdrawHeld: null,
    changeHeld: null,
    pay: {},
    fileHeld: null,
    openLine: null,
    copied: null,
    dialog: null,
    production: { state: 'hidden', read: null },
    waitingHref: waitingHrefOf(PREFIX),
    files: { read: null, problem: null, selected: [], canShare: false, face: 'customer', notFound: false, portal: { asks: [], may: null } },
  } as unknown as OrderRecordViewModel
}

describe('H9 — the order page: "Ask for help with the graphics" asks at once', () => {
  it('the card’s button is the one-press act (onDesignerHelp), no longer the chat alone; without the act no card', () => {
    const model = modelOf()
    const record = model.record!
    expect(textOf(render(createElement(OverviewTab, { model, record, actions: { onDesignerHelp: () => undefined, onAsk: () => undefined } })))).toContain('Need help with the graphics? The factory makes the rendering with you. You say yes at the end. Ask for help with the graphics')
    expect(textOf(render(createElement(OverviewTab, { model, record, actions: { onAsk: () => undefined } })))).not.toContain('Ask for help with the graphics')
  })

  it('once the designer helps (the read says HELP): no card; "The factory works on your design." with Chat; while the office has the ask (ASKED): "The factory has your ask…"', () => {
    const model = modelOf(orderRecord({ status: 'CONFIRMED', words: CUSTOMER_STATUS_WORDS.CONFIRMED, design: 'HELP' }))
    const text = textOf(render(createElement(OverviewTab, { model, record: model.record!, actions: { onDesignerHelp: () => undefined, onAsk: () => undefined } })))
    expect(text).not.toContain('Ask for help with the graphics')
    expect(text).toContain('The factory works on your design.')
    const waits = modelOf(orderRecord({ status: 'CONFIRMED', words: CUSTOMER_STATUS_WORDS.CONFIRMED, design: 'ASKED' }))
    const asked = textOf(render(createElement(OverviewTab, { model: waits, record: waits.record!, actions: { onDesignerHelp: () => undefined, onAsk: () => undefined } })))
    expect(asked).toContain('The factory has your ask for help with the graphics.')
    expect(asked).not.toContain('Need help with the graphics?')
    expect(asked).not.toContain('factory designer') // the designer's wall: the customer asks the factory, never a person of it
  })

  it('the page: who may write in the chat, never a preview; the route, the notice in P’s words, the page read again', () => {
    const page = read('./OrderPage.tsx')
    expect(page).toMatch(/\.\.\.\(record && can\('portal\.comment'\) && !preview \? \{ onDesignerHelp: \(\) => void helpDesigner\(record\.order\.id\) \} : \{\}\)/)
    expect(page).toMatch(/setNotice\(\{ tone: 'success', key: 'designHelp\.done' \}\)\s*\n\s*void load\(\)/)
    expect(read('./api.ts')).toMatch(/\/designer-help`/)
    expect(CATALOGUE.en['portal-orders']!['designHelp.done']).toBe('The factory got it. The answer comes in the chat.')
    expect(CATALOGUE.it['portal-orders']!['designHelp.done']).toBe('La fabbrica l’ha ricevuto. La risposta arriva nella chat.')
  })
})

describe('H9 — the Draft / Sent order page', () => {
  it('the read says the designer helps: the factory row "The factory works on your graphics" (the confirmed order’s words)', () => {
    const words = orderWords('en')
    const rows = requestWaitRowsOf({ status: 'SENT', asks: [], filesHref: `${PREFIX}/orders/requests/r1?tab=files`, designerHelps: true }, words)
    expect(rows.factory.map((row) => row.text)).toEqual(['The factory reads your order and confirms it', 'The factory works on your graphics'])
    const asked = requestWaitRowsOf({ status: 'SENT', asks: [], filesHref: '', designerHelps: false, designerAsked: true }, words)
    expect(asked.factory.map((row) => row.text)).toEqual(['The factory reads your order and confirms it', 'The factory has your ask for help with the graphics'])
    expect(requestWaitRowsOf({ status: 'DRAFT', asks: [], filesHref: '', designerHelps: false }, words).factory).toEqual([])
  })

  it('the card asks at once on a Draft / Sent order; once the designer helps, the help banner with Chat in its place', () => {
    const tabs = read('./view/RequestTabs.tsx')
    expect(tabs).toMatch(/look\.designerHelps \|\| look\.designerAsked \? <DesignHelpLook .* : actions\?\.onDesignerHelp \? <GraphicsLook onAsk=\{actions\.onDesignerHelp\}/)
    const page = read('./RequestOrderPage.tsx')
    expect(page).toMatch(/shown\.status === 'DRAFT' \|\| shown\.status === 'SENT'\) && can\('portal\.comment'\) && !preview \? \{ onDesignerHelp/)
    expect(page).toMatch(/askDesignerHelp\(api, \{ kind: 'request', id \}\)/)
  })
})
