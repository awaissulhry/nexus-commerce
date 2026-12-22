import { readFileSync } from 'node:fs'
import { createElement, type ReactElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { I18nProvider } from '../../../lib/i18n/provider'
import { LOCALES } from '../../../lib/i18n/locales'
import { CATALOGUE, messagesFor } from '../../../lib/i18n/messages'
import { deskSchema, type DeskRead } from './api'
import { basketMockupOf, departmentWordsOf, DESK_SECTIONS, deskAskOf, deskChatOf, deskHrefOf, deskMockupOf, deskTilesOf, floorAskOfDeskRow, floorListsOf, floorSubOf, mayAnswerFloor, mayPlaceCode, placedOf } from './model'
import { DESK_NS, DesignDeskView, type DesignDeskModel } from './view/DesignDeskView'
import { ChatPanelContext, type ChatPanel } from '../../../lib/record-frame/chat-panel'

/**
 * owb-of7 step 1 — the Design desk (design plan § 5f; prototype office.js designDesk): four sections in the kit — Asked · Waits for
 * approval · Scan codes · From the floor; the page lists only what the read gives (the designer: his orders, owb-of2 walls them);
 * every empty list is one quiet line; `codes: null` (before S3's placements) one quiet line; no price anywhere. Written, not run.
 */

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const html = (node: ReactElement): string => renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', [DESK_NS, 'orders', 'stock']) }, node))
const EMPTY: DeskRead = { asked: [], approvals: [], codes: [], floor: [] }
const MINE: DeskRead = {
  asked: [{ kind: 'ORDER', id: 'o-1', number: 'SO-2026-0042', subject: 'Team jackets', party: { code: 'SEED', name: 'Seed Racing' }, why: 'HELP_ASKED', since: '2026-11-27T09:00:00Z', picture: null }],
  approvals: [{ approvalId: 'a-1', orderId: 'o-1', number: 'SO-2026-0042', subject: 'Team jackets', kind: 'ARTWORK', sentAt: '2026-11-27T10:00:00Z', state: 'OPEN' }],
  codes: [{ orderId: 'o-1', number: 'SO-2026-0042', subject: 'Team jackets', placed: 1, pages: 3 }],
  // owr-s2-5 (pin moved): a floor ask is its CODE (S5's openDesignerAsks) with its order's id and its basket; the page words it.
  floor: [{ callId: 'c-1', orderId: 'o-1', orderNumber: 'SO-2026-0042', basketCode: 'B-0405', what: 'ASK_LOGO', since: '2026-11-28T08:00:00Z', state: 'ASKED', label: 'Race suit', picture: { fileId: 'file-1', src: 'https://files.example.com/one.png', expiresAt: '2026-11-28T09:00:00Z', contentType: 'image/png' }, department: null, may: { askCustomer: false, giveAnswer: false } }],
}
const model = (value: DeskRead, over: Partial<DesignDeskModel> = {}): DesignDeskModel => ({ prefix: '/w/demo', companyId: 'company-1', read: { status: 'ready', value }, pictures: null, mayPlace: true, mayAnswer: true, answer: null, taking: null, problem: null, place: null, ...over })

describe('owb-of7 step 1: the designer\'s page lists only his orders (what the read gives)', () => {
  it('each section draws the read\'s rows: Asked (why, Open), Waits for approval, Scan codes "1 of 3 placed", From the floor (I take it)', () => {
    const drawn = html(createElement(DesignDeskView, { model: model(MINE) }))
    expect(drawn).toContain('SO-2026-0042 · Team jackets')
    expect(drawn).toContain('help is asked')
    expect(drawn).toContain('1 of 3 placed')
    expect(drawn).toContain('Logo missing')
    expect(drawn).not.toContain('ASK_LOGO')
    expect(drawn).toContain('I take it')
    // owb-of-f1c: the page's intro is the design's own sentence "… You see no price." (prototype office.js designDesk) — the ONE place
    // the word stands, saying the wall. Everything else the page draws (every row of the read) holds no price word; no euro sign at all.
    // owb-of-lm1 (LOOK MATCH): the prototype's note is a bold lead + its body; the body ends "… You see no price." (pin moved: the
    // prototype says the new truth, office.js designDesk).
    const intro = CATALOGUE.en[DESK_NS]?.['intro.body'] ?? ''
    expect(intro).toMatch(/You see no price\.$/)
    expect(drawn).toContain('Your work: renderings, graphics, and the talk about them.')
    expect(drawn).toContain(intro)
    expect(drawn).not.toMatch(/€/)
    expect(drawn.replace(intro, '')).not.toMatch(/€|price/i)
  })
  it('the read holds no price key (the Shape) and the rows open the order (a request: the draft page)', () => {
    expect(Object.keys(deskSchema.shape).sort()).toEqual(['approvals', 'asked', 'codes', 'floor'])
    expect(JSON.stringify(MINE)).not.toMatch(/price|amount/i)
    expect(deskHrefOf('/w/demo', { kind: 'ORDER', id: 'o-1' })).toBe('/w/demo/sales/orders/o-1')
    expect(deskHrefOf('/w/demo', { kind: 'REQUEST', id: 'r-1' })).toBe('/w/demo/sales/orders/new?draft=r-1')
  })
})

describe('owb-of-lm1: the prototype\'s face (LOOK MATCH)', () => {
  it('cards in the prototype order with its words; a refused design is "The customer asks a change" under Asked for graphics help', () => {
    const changed: DeskRead = { ...MINE, approvals: [{ ...MINE.approvals[0]!, approvalId: 'a-2', state: 'REFUSED' }] }
    const drawn = html(createElement(DesignDeskView, { model: model(changed) }))
    const at = (words: string) => drawn.indexOf(words)
    expect(at('role="group"')).toBeLessThan(at('Your work: renderings'))
    expect(at('Your work: renderings')).toBeLessThan(at('id="desk-floor"'))
    expect(at('id="desk-floor"')).toBeLessThan(at('id="desk-asked"'))
    expect(at('id="desk-asked"')).toBeLessThan(at('id="desk-approvals"'))
    expect(at('id="desk-approvals"')).toBeLessThan(at('id="desk-codes"'))
    expect(drawn).toContain('The customer asks a change')
    expect(drawn).toContain('A worker asked with one tap. Take it, do it, tell the worker.')
    expect(drawn).toContain('Confirmed orders, before the print.')
    expect(drawn).not.toContain('Print and start the work')
    expect(html(createElement(DesignDeskView, { model: model(MINE, { mayPrint: true }) }))).toContain('Print and start the work…')
  })
})

describe('owb-of7 step 1: empty lists = one quiet line each', () => {
  it('four quiet lines; codes null says the placements come with the print part', () => {
    const drawn = html(createElement(DesignDeskView, { model: model(EMPTY) }))
    for (const words of ['Nobody asks for help now.', 'No design waits for approval.', 'No confirmed order waits for the print.', 'No worker waits for you.']) expect(drawn).toContain(words)
    expect(html(createElement(DesignDeskView, { model: model({ ...EMPTY, codes: null }) }))).toContain('The scan code places come with the print part')
  })
  it('the tiles count each section (codes: the orders not yet all placed; null before the placements), in the design order', () => {
    // owb-of-lm1 (LOOK MATCH, prototype designDesk): the floor first; "A change is asked" beside "Asked for graphics help"; "Ready for
    // the print" only for one who prints (pins moved: the prototype's order).
    expect(DESK_SECTIONS).toEqual(['floor', 'asked', 'approvals', 'codes'])
    expect(deskTilesOf(MINE).map((tile) => tile.key)).toEqual(['floor', 'asked', 'change', 'approvals', 'codes'])
    expect(deskTilesOf(MINE).map((tile) => tile.count)).toEqual([1, 1, 0, 1, 1])
    expect(deskTilesOf(MINE, true).map((tile) => tile.key)).toEqual(['floor', 'asked', 'change', 'approvals', 'codes', 'print'])
    expect(deskTilesOf({ ...EMPTY, codes: null })[4]!.count).toBeNull()
    expect(placedOf({ placed: 3, pages: 3 }).done).toBe(true)
  })
  it('doors only for who may: Place the scan code (print.start or the designer), the floor\'s acts (production.calls.answer)', () => {
    expect(mayPlaceCode(['orders.view.own'])).toBe(true)
    expect(mayPlaceCode(['orders.view'])).toBe(false)
    expect(mayAnswerFloor(['production.calls.answer'])).toBe(true)
    expect(html(createElement(DesignDeskView, { model: model(MINE, { mayAnswer: false, mayPlace: false }) }))).not.toContain('I take it')
  })
  it('the stub page is replaced; the floor acts go through today\'s call routes; every word in English and Italian', () => {
    expect(read('../../../app/(office)/w/[company]/home/design-desk/page.tsx')).toContain('<DesignDeskPage />')
    const api = read('./api.ts')
    expect(api).toContain('/on-the-way')
    expect(api).toContain("resolutionCode: 'ANSWERED'")
    const en = CATALOGUE.en[DESK_NS] ?? {}
    for (const locale of LOCALES) for (const key of Object.keys(en)) expect(CATALOGUE[locale][DESK_NS]?.[key], `${locale} ${key}`).toBeTruthy()
  })
})

describe('owr-s2-5 steps 2–3 — every card: Chat · Mockup · its act (prototype office.js:73-91); the floor\'s "Design not clear" card', () => {
  const panel = (opened: unknown[]): ChatPanel => ({ open: (record) => opened.push(record), offer: () => undefined, release: () => undefined, toggle: () => undefined, showing: null, recordHost: null, isOpen: false, panelId: 'chat-panel' })
  const withPanel = (node: ReactElement, opened: unknown[] = []): string => html(createElement(ChatPanelContext.Provider, { value: panel(opened) }, node))
  const count = (drawn: string, words: string) => drawn.split(words).length - 1

  it('Mockup on every card (asked, the floor ask, waits for approval, the scan code); Chat only once S1\'s panel is there (no dead button)', () => {
    const calm = html(createElement(DesignDeskView, { model: model(MINE) }))
    expect(count(calm, '>Mockup<') + count(calm, ' Mockup<')).toBeGreaterThanOrEqual(4)
    expect(calm).not.toContain('aria-controls="chat-panel"')
    // owr-s1-f12b (pin moved): the send is drawn only for a reader who may send (band/model maySendDesign) — this one may.
    const talking = withPanel(createElement(DesignDeskView, { model: model(MINE, { maySend: true }) }))
    expect(count(talking, 'aria-controls="chat-panel"')).toBe(4)
    // the order of a card's buttons: Chat, then Mockup, then its act (the asked card: Send the design for approval)
    const card = talking.slice(talking.indexOf('id="desk-asked"'))
    expect(card.indexOf('aria-controls="chat-panel"')).toBeLessThan(card.indexOf('Mockup'))
    expect(card.indexOf('Mockup')).toBeLessThan(card.indexOf('Look and send…'))
  })

  it('a floor card shows the basket that is asked about: its own design and what it is; Mockup opens that one, never the order’s picture', () => {
    const about = { ...MINE.floor[0]!, label: 'Race suit', picture: { fileId: 'file-blue', src: 'https://files.example.com/blue.png', expiresAt: '2026-11-28T09:00:00Z', contentType: 'image/png' } }
    const drawn = html(createElement(DesignDeskView, { model: model({ ...MINE, floor: [about] }) }))
    const floor = drawn.slice(drawn.indexOf('id="desk-floor"'), drawn.indexOf('id="desk-asked"'))
    expect(floor).toContain('https://files.example.com/blue.png')
    expect(floor).toContain('Race suit')
    expect(basketMockupOf('/w/demo', about)).toEqual({ source: 'basket', id: 'c-1', number: 'B-0405 · Race suit', href: '/w/demo/sales/orders/o-1', held: { url: 'https://files.example.com/blue.png', expiresAt: '2026-11-28T09:00:00Z' } })
    // No picture of its own (a priced design stays closed): no Mockup, never the order's in its place.
    expect(basketMockupOf('/w/demo', { ...about, picture: null })).toBeNull()
  })

  it('the floor card words each ask with its icon (never the code), its basket in mono, its order and time; "Design not clear" comes after the asks with "It is clear now"', () => {
    const unclear = { callId: 'c-2', orderId: 'o-1', orderNumber: 'SO-2026-0042', basketCode: 'B-0406', what: 'ASK_UNCLEAR', since: '2026-11-28T09:00:00Z', state: 'ASKED' as const, label: null, picture: null, department: null, may: { askCustomer: false, giveAnswer: false } }
    const drawn = html(createElement(DesignDeskView, { model: model({ ...MINE, floor: [unclear, ...MINE.floor] }) }))
    const floor = drawn.slice(drawn.indexOf('id="desk-floor"'), drawn.indexOf('id="desk-asked"'))
    expect(floor).toContain('Logo missing')
    expect(floor).toContain('<span class="fw-desk-code">B-0405</span>')
    expect(floor.indexOf('Logo missing')).toBeLessThan(floor.indexOf('Design not clear'))
    expect(floor).toContain('It is clear now')
    expect(floor).not.toMatch(/ASK_[A-Z_]+/)
    // the unclear card: no "I take it" of its own, no state chip (the prototype's red card)
    const card = floor.slice(floor.indexOf('Design not clear'))
    expect(card).not.toContain('I take it')
    expect(card).not.toContain('Asked<')
    // the floor tile counts both (prototype: asks + unclear)
    expect(deskTilesOf({ ...MINE, floor: [unclear, ...MINE.floor] })[0]!.count).toBe(2)
    // who may not answer: no It is clear now
    expect(html(createElement(DesignDeskView, { model: model({ ...MINE, floor: [unclear] }, { mayAnswer: false }) }))).not.toContain('It is clear now')
  })

  it('the rules, pure: the lists, the line, the asks\' words, the Mockup and the Chat of a row', () => {
    const rows = [
      { callId: 'a', orderId: 'o-1', orderNumber: 'SO-1', basketCode: 'B-1', what: 'ASK_UNCLEAR', since: 's', state: 'ASKED' as const, label: null, picture: null, department: null, may: { askCustomer: false, giveAnswer: false } },
      { callId: 'b', orderId: null, orderNumber: null, basketCode: null, what: 'ASK_PATCH', since: 's', state: 'TAKEN' as const, label: null, picture: null, department: null, may: { askCustomer: false, giveAnswer: false } },
    ]
    expect(floorListsOf({ floor: rows })).toEqual({ asks: [rows[1]], unclear: [rows[0]] })
    expect(floorSubOf(rows[0]!, '28/11/2026, 09:00')).toBe('B-1 · SO-1 · 28/11/2026, 09:00')
    expect(floorSubOf(rows[0]!, null)).toBe('B-1 · SO-1')
    expect(floorSubOf(rows[1]!, null)).toBe('')
    expect(['ASK_LOGO', 'ASK_PATCH', 'ASK_TO_PATCH', 'ASK_UNCLEAR', 'ASK_OTHER', 'SOMETHING'].map(deskAskOf)).toEqual(['ASK_LOGO', 'ASK_PATCH', 'ASK_TO_PATCH', 'ASK_UNCLEAR', 'ASK_OTHER', null])
    expect(deskMockupOf('/w/demo', { kind: 'ORDER', id: 'o-1' }, 'SO-1')).toEqual({ source: 'order', id: 'o-1', number: 'SO-1', href: '/w/demo/sales/orders/o-1' })
    expect(deskMockupOf('/w/demo', { kind: 'REQUEST', id: 'r-1' }, 'New order')).toEqual({ source: 'portalOrder', id: 'r-1', number: 'New order', href: '/w/demo/sales/orders/new?draft=r-1' })
    expect(deskChatOf({ kind: 'ORDER', id: 'o-1' }, 'SO-1')).toEqual({ type: 'SalesOrder', id: 'o-1', label: 'SO-1' })
    expect(deskChatOf({ kind: 'REQUEST', id: 'r-1' }, 'New order')).toEqual({ type: 'PortalOrderRequest', id: 'r-1', label: 'New order' })
  })

  it('a press on Chat opens the panel AT the order; Mockup is the ONE picture viewer; It is clear now answers the ask with no words (today\'s solve)', () => {
    const view = read('./view/DesignDeskView.tsx')
    expect(view).toContain('<PictureViewer')
    expect(read('./view/DeskChat.tsx')).toContain('panel.open(record)')
    expect(read('./DesignDeskPage.tsx')).toContain("answerAsk(api, callId, '')")
    // an older answer without the new fields still parses (zod: absent = null)
    expect(deskSchema.parse({ ...EMPTY, floor: [{ callId: 'c', orderNumber: null, what: 'ASK_LOGO', since: 's', state: 'ASKED' }] }).floor[0]).toMatchObject({ orderId: null, basketCode: null })
  })
})

describe('owr-s2-18 — look round 2 (M-19, S2-22 dark + phone): the desk as the prototype (office.js:88-90)', () => {
  it('the note is ONE paragraph: the bold lead, then the rest in the same line of text (the shared lib/note part, never the DS Banner)', () => {
    const drawn = html(createElement(DesignDeskView, { model: model(EMPTY) }))
    const note = drawn.slice(drawn.indexOf('class="fw-note is-info"'), drawn.indexOf('</div></div>', drawn.indexOf('class="fw-note is-info"')))
    expect(note).toContain('role="note"')
    expect(note).toContain('<span class="fw-note-lead">Your work: renderings, graphics, and the talk about them.</span>')
    // the lead and the body share ONE paragraph (the body follows the lead inside fw-note-body, no second block)
    const body = note.slice(note.indexOf('class="fw-note-body"'))
    expect(body.indexOf('fw-note-lead')).toBeLessThan(body.indexOf('You help the office, workers and team leaders.'))
    expect(body).toContain('You do not see or manage production. The owner can allow it.')
    expect(drawn).not.toContain('nds-banner')
    const view = read('./view/DesignDeskView.tsx')
    expect(view).toContain("<Note tone=\"info\" icon={<ImageIcon aria-hidden />} lead={t('intro.lead')}>")
    expect(view).not.toContain("title={t('intro.lead')}")
    // the owner (who may print): the production sentence, in the same paragraph
    expect(html(createElement(DesignDeskView, { model: model(EMPTY, { mayPrint: true }) }))).toContain('The owner lets you see and manage production.')
  })

  it('the counter tiles and the cards take the tone’s SOLID step for their left edge and icons, in light and dark (v2.css:105, :108, :172, :880)', () => {
    // the rules without their comments (a comment quotes the prototype's `.kpi{…}` braces)
    const css = read('../../../lib/orders-sheet/view/office-cards.css').replace(/\/\*[\s\S]*?\*\//g, '')
    const rule = (selector: string) => css.slice(css.indexOf(`${selector} {`), css.indexOf('}', css.indexOf(`${selector} {`)))
    expect(rule('.fw-oc-tile')).toContain('border-left: 4px solid var(--fw-dept-solid, var(--fw-dept-fg));')
    expect(rule(".fw-oc-tile[aria-pressed='true']")).toContain('border-left-color: var(--fw-dept-solid, var(--fw-dept-fg));')
    expect(rule('.fw-oc-tile-ic')).toContain('color: var(--fw-dept-icon, var(--fw-dept-fg));')
    expect(rule('.fw-oc-head-ic')).toContain('color: var(--fw-dept-solid, var(--fw-dept-fg));')
    expect(rule('.fw-oc-row')).toContain('border-left: 4px solid var(--fw-dept-solid, var(--fw-dept-fg));')
    // the solid step comes from lib/dept-solid (tokens, light + dark), loaded by the part
    expect(read('../../../lib/orders-sheet/view/OfficeCards.tsx')).toContain("import '../../dept-solid/dept-solid.css'")
  })
})

describe('owr-s5-f1 — the floor asks you: Ask the customer, then Give the answer to the floor… (FLOOR finish audit rows 1-2; P office.js:86-87, fplus.js:50 + :176-180)', () => {
  const PATCH = { number: 3, shortName: 'Patch & print', tone: 'pink', nameI18n: { it: 'Toppe e stampa' } }
  const asked = { ...MINE.floor[0]!, department: PATCH, may: { askCustomer: true, giveAnswer: false } }
  const withCustomer = { ...asked, callId: 'c-3', state: 'WITH_CUSTOMER' as const, may: { askCustomer: false, giveAnswer: true } }
  const floorOf = (drawn: string) => drawn.slice(drawn.indexOf('id="desk-floor"'), drawn.indexOf('id="desk-asked"'))

  it('an ask the reader may pass on has "Ask the customer"; once asked, the chip says "With the customer" and the door is "Give the answer to the floor…"', () => {
    const first = floorOf(html(createElement(DesignDeskView, { model: model({ ...MINE, floor: [asked] }) })))
    expect(first).toContain('Ask the customer')
    expect(first).not.toContain('Give the answer to the floor')
    const then = floorOf(html(createElement(DesignDeskView, { model: model({ ...MINE, floor: [withCustomer] }) })))
    expect(then).toContain('With the customer')
    expect(then).toContain('Give the answer to the floor…')
    expect(then).not.toContain('Ask the customer')
    // the prototype keeps "Done — tell the worker" beside it (fplus.js:180 after faskDone)
    expect(then).toContain('Done — tell the worker')
  })

  it('no right on the order (the server\'s may): neither door — never a button the server refuses', () => {
    const none = floorOf(html(createElement(DesignDeskView, { model: model({ ...MINE, floor: [{ ...asked, may: { askCustomer: false, giveAnswer: false } }] }) })))
    expect(none).not.toContain('Ask the customer')
    expect(none).not.toContain('Give the answer to the floor')
  })

  it('the sub line: the basket · what it is · the department it stands at · the order · the time; never the worker who asked (the lead\'s KEEP, desk.ts:37)', () => {
    const drawn = floorOf(html(createElement(DesignDeskView, { model: model({ ...MINE, floor: [asked] }) })))
    expect(drawn).toContain('<span class="fw-desk-code">B-0405</span>')
    expect(drawn.replace(/<!-- -->/g, '')).toMatch(/B-0405<\/span> · Race suit · Patch &amp; print · SO-2026-0042 · /)
    expect(drawn).not.toMatch(/asked by/i)
    expect(floorSubOf({ basketCode: 'B-0405', orderNumber: 'SO-1', department: 'Patch & print' }, '10:20')).toBe('B-0405 · Patch & print · SO-1 · 10:20')
    expect(floorSubOf({ basketCode: null, orderNumber: 'SO-1', department: null }, null)).toBe('SO-1')
    expect(departmentWordsOf(PATCH, 'it')).toBe('Toppe e stampa')
    expect(departmentWordsOf(PATCH, 'en')).toBe('Patch & print')
    expect(departmentWordsOf(null, 'en')).toBeNull()
  })

  it('a desk ask is the order page\'s ask (its door and window are the order page\'s own); none without an order or for a code that is no ask', () => {
    expect(floorAskOfDeskRow(withCustomer)).toEqual({ callId: 'c-3', typeCode: 'ASK_LOGO', to: 'DESIGNER', since: withCustomer.since, state: 'WITH_CUSTOMER', basketCode: 'B-0405', about: 'Race suit', customerAskedAt: null, may: { askCustomer: false, giveAnswer: true }, picture: { fileId: 'file-1', contentType: 'image/png', small: { url: 'https://files.example.com/one.png', expiresAt: '2026-11-28T09:00:00Z' } } })
    expect(floorAskOfDeskRow({ ...asked, orderId: null })).toBeNull()
    expect(floorAskOfDeskRow({ ...asked, what: 'SOMETHING' })).toBeNull()
    // the read takes the new fields; an older answer without them keeps no door
    expect(deskSchema.parse({ ...EMPTY, floor: [{ callId: 'c', orderNumber: null, what: 'ASK_LOGO', since: 's', state: 'WITH_CUSTOMER' }] }).floor[0]).toMatchObject({ state: 'WITH_CUSTOMER', department: null, may: { askCustomer: false, giveAnswer: false } })
  })

  it('the acts are the order page\'s routes, and its window: the container calls them, the view mounts FloorAnswerWindow', () => {
    const page = read('./DesignDeskPage.tsx')
    expect(page).toContain("from '../../sales/orders/record/production/use-floor-asks'")
    expect(page).toMatch(/askFloorCustomer\(api, row\.orderId, row\.callId\)/)
    expect(page).toMatch(/giveFloorAnswer\(api, open\.orderId, open\.ask\.callId, open\.text\.trim\(\)\)/)
    const view = read('./view/DesignDeskView.tsx')
    expect(view).toContain("import { FloorAnswerWindow } from '../../../sales/orders/record/view/production/FloorAsks'")
    expect(view).toContain('<FloorAnswerWindow')
  })
})
