import { readFileSync } from 'node:fs'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { I18nProvider } from '../../../../lib/i18n/provider'
import { CATALOGUE, messagesFor } from '../../../../lib/i18n/messages'
import { DRAFT_NS, DraftDoorProvider } from '../../../../lib/order-draft/words' // N22 (session 6)
import { kindsRecord } from '../../../../portal/customer/neworder/design-data'
import { ORDER_FLOW_NS } from '../record/flow-words'
import type { FrameDoor } from '../../../_shared/record-frame/model'
import { DraftOverview, addPeopleOf, followersMovedOf } from './view/DraftOverview'

/**
 * owr-s2-38 step 1 — look round 6 S2-17 (Sam on a Sent office order, SEED-RQ-0001; prototype rec.js:104 People, rec.js:117 Order facts):
 * People's head draws "+ Add people" for who may (orders.manage) — the page thread's Followers, opened through the record frame's door as
 * the confirmed order's People does; the add is the thread's own command (`POST /threads/PortalOrderRequest/:id/followers`): no new write
 * path, no fetch in the view. The People card and the band read again once the thread's follower count moved. "Restrict on the floor" is
 * NOT drawn: a Draft / Sent order is a request and the request side has no restrict command (named in the notes).
 * Written, not run (Owner rule).
 */

const html = (node: ReactElement): string => renderToStaticMarkup(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['shell', 'orders']) }, node))
const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const record = kindsRecord({ request: { status: 'SENT', number: 'SEED-RQ-0001', requestedDate: '2027-01-01', customerRef: 'PO-ESEMPIO-1' } })
const base = { record, life: 'SENT' as const, number: 'SEED-RQ-0001', customer: { id: 'party-1', name: 'Brand Alpha' }, prefix: '/w/SCA', picture: null, linesHref: '/w/SCA/sales/orders/new?draft=x&tab=lines' }

describe('owr-s2-38 step 1 — "+ Add people" = the page thread\'s Followers (the frame\'s door)', () => {
  it('for who may and with a frame: the handler opens the followers door, nothing else', () => {
    const asked: FrameDoor[] = []
    const add = addPeopleOf(true, { openDoor: (door) => void asked.push(door) })
    expect(add).toBeTypeOf('function')
    add?.()
    expect(asked).toEqual(['followers'])
  })

  it('no door for a reader who may not, outside a frame, or in a frame with no door', () => {
    expect(addPeopleOf(false, { openDoor: () => undefined })).toBeNull()
    expect(addPeopleOf(true, null)).toBeNull()
    expect(addPeopleOf(true, {})).toBeNull()
  })

  it('the people are read again only when the follower count MOVED (never on its first report, never on "not read")', () => {
    expect(followersMovedOf(null, 2)).toBe(false)
    expect(followersMovedOf(2, 2)).toBe(false)
    expect(followersMovedOf(2, 3)).toBe(true)
    expect(followersMovedOf(3, 2)).toBe(true)
    expect(followersMovedOf(3, null)).toBe(false)
  })

  // owr-s2-fl2 (pin moved; full list row 7, the Owner's yes 2026-12-02; prototype rec.js:104): the designer button too, while the customer's
  // designer does not follow it (the band's withDesigner).
  it('the People head draws the order page\'s ONE PeopleDoors (+ Add people, the designer button until the designer is on), before the card\'s ⓘ', () => {
    const view = read('./view/DraftOverview.tsx')
    // owr-s2-fl4 (pin moved): + RestrictDoor (full list row 10); N32 (owner round 2026-12-17, pin moved): the text card went (MessageSection)
    expect(view).toContain("import { CardInfo, LinesWhere, PeopleDoors, RestrictDoor, WhereHero, type NextFacts } from '../../record/view/overview/FlowParts'")
    // owr-s2-42 item 3 (pin moved): a Sent order in the office's chat panel opens the confirmed order's door (the chat info); a Draft, the Followers.
    expect(view).toContain('const addPeople = addPeopleOf(mayAddPeople, frame, requestChatOf(record.request, panel !== null))')
    // owr-s2-f1 (pin moved, finish row 3): + the ONE press (onGive) and its state (give)
    expect(view).toMatch(/\{addPeople \? <PeopleDoors onFollowers=\{addPeople\} designer=\{withDesigner === false[^}]*\} \{\.\.\.\(designerGive \? \{ onGive: designerGive\.onGive \} : \{\}\)\} give=\{designerGive\} \/> : null\}\s*<CardInfo title=\{f\('owr\.peopleCard'\)\}>/)
    expect(view).toContain('if (followersMovedOf(before, followers)) onPeopleChanged?.()')
    // the view fetches nothing: the add is the thread's own Followers command
    expect(view).not.toMatch(/api\.(post|get|put)\(/)
    expect(view).not.toContain('lib/api/')
  })

  it('outside a frame (a design case) the card keeps its head without the door; "Nobody is on this order yet." stays', () => {
    const out = html(createElement(DraftOverview, { ...base, people: [], mayAddPeople: true }))
    expect(out).toContain('Nobody is on this order yet.')
    expect(out).not.toContain('Add people')
  })

  it('the page gives the right (orders.manage, as the confirmed page) and the band read again', () => {
    const page = read('./OfficeDraftPage.tsx')
    const view = read('./view/OfficeDraftView.tsx')
    expect(page).toContain('mayPeople: manages,')
    expect(page).toContain('onPeopleChanged: () => (recordRef.current ? readOffice(recordRef.current.request.id) : undefined),')
    expect(view).toContain('mayAddPeople={model.mayPeople === true')
    expect(view).toContain('onPeopleChanged={actions?.onPeopleChanged}')
  })

  it('the words are the order page\'s own, in en and it', () => {
    for (const locale of ['en', 'it'] as const) expect(typeof CATALOGUE[locale][ORDER_FLOW_NS]?.['people.add'], `${locale} people.add`).toBe('string')
  })
})

// owr-s2-fl4 (pins moved; the full list row 10, the Owner's yes 2026-12-02; prototype rec.js:117): a Draft / Sent order has its own
// restriction now (POST /sales/order-requests/:id/restrict, carried at Confirm) — the door only where the page gives `restrict`.
// N22 (owner round 2026-12-17, session 6): the brand does not share its addresses with the designers.
describe('N22 — a Draft / Sent order whose addresses are hidden from this reader', () => {
  it('Order facts says "Hidden by the customer" at Ship to; without the mark nothing is said', () => {
    // the page draws it inside the office's door (OfficeDraftPage): the words are the office's
    const html = (node: ReactElement) => renderToStaticMarkup(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['shell', 'orders', DRAFT_NS]) }, node))
    const office = (children: ReactElement) => createElement(DraftDoorProvider, { door: 'office', children })
    expect(html(office(createElement(DraftOverview, { ...base, record: { ...record, addresses: [], addressesHidden: true }, people: [] })))).toContain('Hidden by the customer')
    expect(html(office(createElement(DraftOverview, { ...base, people: [] })))).not.toContain('Hidden by')
  })
})

describe('owr-s2-38 step 1 → owr-s2-fl4 — "Restrict on the floor" on a Draft / Sent order', () => {
  it('no `restrict` given (not read, or not this reader\'s): no door, and On the floor says the department sees it', () => {
    const out = html(createElement(DraftOverview, { ...base, people: [] }))
    expect(out).not.toContain('Restrict on the floor')
    expect(out).toContain('The department sees it')
  })

  it('given: the door in the Order facts head; restricted: "Only team leaders and named people" and the door opens it again', () => {
    const open = html(createElement(DraftOverview, { ...base, people: [], restrict: { now: null, may: true, busy: false, onRestrict: () => undefined } }))
    expect(open).toContain('Restrict on the floor')
    const restricted = html(createElement(DraftOverview, { ...base, people: [], restrict: { now: { by: 'Made-up Sales', at: '2026-12-02T10:00:00.000Z' }, may: true, busy: false, onRestrict: () => undefined } }))
    expect(restricted).toContain('Only team leaders and named people')
    expect(restricted).toContain('Open it to the department')
    expect(restricted).not.toContain('The department sees it')
  })

  it('two commands, one per record: the order\'s by its id, the Draft / Sent order\'s by the request\'s', () => {
    expect(read('../record/band/api.ts')).toContain('api.post(`/sales/orders/${encodeURIComponent(orderId)}/restrict`')
    expect(read('./api.ts')).toContain('`/sales/order-requests/${encodeURIComponent(id)}/restrict`')
  })
})

describe('owr-s2-38 step 1b — Order facts two by two on the Draft / Sent page (prototype rec.js:118 kv; look round 6 S2-17)', () => {
  it('the confirmed page\'s class (owr-s2-37a fw-flow-kv2), the six facts and their PO in it', () => {
    const out = html(createElement(DraftOverview, { ...base, people: [] }))
    expect(out).toContain('<dl class="fw-flow-kv fw-flow-kv2">')
    expect(read('../record/view/overview/flow-parts.css')).toContain('.fw-flow-kv.fw-flow-kv2 { grid-template-columns: repeat(2, minmax(0, 1fr)); }')
  })
})
