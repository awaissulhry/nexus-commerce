import { readFileSync } from 'node:fs'
import { createElement, type ComponentType } from 'react'
import { describe, expect, it } from 'vitest'
import { LOCALES } from '../../i18n/locales'
import { CATALOGUE } from '../../i18n/messages'
import { leftKeys, render, renderView, textOf } from '../../record-thread/parts/testing'
import { scanText } from '../../testing/brand-scan'
import { BRAND_ALPHA } from '../../testing/two-brands'
import type { ChatPanelApi } from '../index'
import { ChatNavContext, type ChatNav } from '../nav'
import { ChatPeopleHostProvider, NO_PEOPLE_HOST } from '../profile/host'
import { DEMO_PEOPLE, HIDDEN } from '../profile/fixtures'
import { NewGroupButton, NewGroupForm } from './containers'
import { designScreen, type GroupsCase } from './fixtures'
import { chipsOf, groupNameOf, mayMakeGroups, mayPickPeople, nameOk, picksToSend, startBody, startHeld, startRefusalKey, togglePick } from './model'
import { NewGroupButtonView } from './view/NewGroupButton'
import { NewGroupFormView, type NewGroupFormModel } from './view/NewGroupForm'

/**
 * owr-s1-6 step 6.1 — NEW GROUP (prototype chat.js:108-113, core.js:674 `topicNew`; look rows r14 r15): the button only with the right,
 * the office's Customer select (never on the portal), the chips toggle, the empty pick list's words, Enter starts, Start opens the new
 * group's chat, each refusal's words, every gallery case in en and it with no key on screen and nothing of the other brand.
 */

const KEYS = ['groups', 'info', 'person', 'faces']
const draw = (model: GroupsCase, locale: (typeof LOCALES)[number] = 'en') => renderView(designScreen.view as ComponentType<{ model: GroupsCase }>, model, locale)
const caseOf = (id: string) => designScreen.cases.find((item) => item.id === id)!.model
const formHtml = (model: Partial<NewGroupFormModel>, locale: (typeof LOCALES)[number] = 'en') =>
  render(createElement(NewGroupFormView, { model: { door: 'portal', customers: [], partyId: null, name: '', chips: [], picks: [], held: null, refusal: null, ...model } }), locale)

describe('who sees New group (BASE-LANDED rights; never a role name)', () => {
  it('the office: threads.groups.manageOwn (sales, owner) or threads.groups.manage (owner)', () => {
    expect(mayMakeGroups('office', ['threads.read', 'threads.groups.manageOwn'])).toBe(true)
    expect(mayMakeGroups('office', ['threads.groups.manage'])).toBe(true)
    expect(mayMakeGroups('office', ['threads.read', 'threads.post'])).toBe(false)
    // the portal's right opens nothing on the office
    expect(mayMakeGroups('office', ['portal.chatGroups.manage'])).toBe(false)
  })
  it('the portal: portal.chatGroups.manage (the buyer; an admin follows)', () => {
    expect(mayMakeGroups('portal', ['portal.chatGroups.manage'])).toBe(true)
    expect(mayMakeGroups('portal', ['portal.comment', 'portal.orderPeople.manage'])).toBe(false)
    expect(mayMakeGroups('portal', ['threads.groups.manageOwn'])).toBe(false)
  })
  it('the floor never (the floor has no groups)', () => {
    expect(mayMakeGroups('floor', ['threads.groups.manage', 'portal.chatGroups.manage'])).toBe(false)
  })
  it('owr-s1-c5 (P chat.js:112): every customer person — portal.chatGroups.start opens New group; "Who is in it?" stays the buyer\'s', () => {
    expect(mayMakeGroups('portal', ['threads.read', 'portal.chatGroups.start'])).toBe(true)
    expect(mayPickPeople('portal', ['threads.read', 'portal.chatGroups.start'])).toBe(false)
    expect(mayPickPeople('portal', ['portal.chatGroups.manage', 'portal.chatGroups.start'])).toBe(true)
    expect(mayPickPeople('office', ['threads.groups.manageOwn'])).toBe(true)
    expect(mayPickPeople('office', ['threads.read'])).toBe(false)
    expect(mayMakeGroups('office', ['portal.chatGroups.start'])).toBe(false)
    expect(mayPickPeople('floor', ['portal.chatGroups.manage'])).toBe(false)
  })
})

describe('the form, pure', () => {
  it('the name: trimmed, 1–60 characters (contract § 3 GROUP_NAME)', () => {
    expect(nameOk('')).toBe(false)
    expect(nameOk('   ')).toBe(false)
    expect(nameOk(' Samples 2028 ')).toBe(true)
    expect(nameOk('x'.repeat(60))).toBe(true)
    expect(nameOk('x'.repeat(61))).toBe(false)
    expect(groupNameOf('  Samples   2028 ')).toBe('Samples 2028')
  })
  it('a chip pressed goes in, pressed again goes out (order kept)', () => {
    expect(togglePick([], 'a')).toEqual(['a'])
    expect(togglePick(['a', 'b'], 'a')).toEqual(['b'])
    expect(togglePick(['b'], 'a')).toEqual(['b', 'a'])
  })
  it('the chips: never the reader (in by itself), never a hidden face, never a face with no id', () => {
    const chips = chipsOf([{ ...DEMO_PEOPLE.bianca, you: true }, DEMO_PEOPLE.dario, HIDDEN, DEMO_PEOPLE.sam])
    expect(chips.map((face) => face.name)).toEqual(['Dario Designer', 'Sam Sales'])
  })
  it('only picks still on the pick list are sent (a customer change drops the old ones), at most 50', () => {
    const pick = [DEMO_PEOPLE.dario, DEMO_PEOPLE.sam]
    expect(picksToSend([DEMO_PEOPLE.sam.userId!, 'gone', DEMO_PEOPLE.dario.userId!], pick)).toEqual([DEMO_PEOPLE.sam.userId, DEMO_PEOPLE.dario.userId])
    const many = Array.from({ length: 60 }, (_, n) => ({ ...DEMO_PEOPLE.dario, key: `u:${n}`, userId: `id-${n}` }))
    expect(picksToSend(many.map((face) => face.userId), many)).toHaveLength(50)
  })
  it('Start is held while it would be refused: busy, the office with no customer, no name', () => {
    expect(startHeld({ door: 'portal', partyId: null, name: 'A', busy: true })).toBe('groups.busy')
    expect(startHeld({ door: 'office', partyId: null, name: 'A', busy: false })).toBe('groups.pickCustomer')
    expect(startHeld({ door: 'portal', partyId: null, name: '  ', busy: false })).toBe('groups.nameNeeded')
    expect(startHeld({ door: 'portal', partyId: null, name: 'Samples 2028', busy: false })).toBeNull()
    expect(startHeld({ door: 'office', partyId: 'p', name: 'Samples 2028', busy: false })).toBeNull()
  })
  it('what Start sends: the office names the customer, the portal never (its own party)', () => {
    const pick = [DEMO_PEOPLE.dario]
    expect(startBody({ door: 'office', partyId: 'p1', name: ' Samples 2028 ', picks: [DEMO_PEOPLE.dario.userId!], pick })).toEqual({ partyId: 'p1', name: 'Samples 2028', people: [DEMO_PEOPLE.dario.userId] })
    const portal = startBody({ door: 'portal', partyId: 'p1', name: 'Samples 2028', picks: [], pick })
    expect(portal).toEqual({ name: 'Samples 2028', people: [] })
    expect('partyId' in portal).toBe(false)
  })
  it('each refusal of POST /chat/groups has its words', () => {
    expect(startRefusalKey('GROUP_NAME')).toBe('groups.refused.name')
    expect(startRefusalKey('NOT_IN_PICK_LIST')).toBe('groups.refused.notInPickList')
    expect(startRefusalKey('NOT_FOUND')).toBe('groups.refused.customer')
    expect(startRefusalKey(null)).toBe('groups.refused.other')
    for (const locale of LOCALES) {
      const words = CATALOGUE[locale]['chat-groups']!
      for (const key of ['groups.refused.name', 'groups.refused.notInPickList', 'groups.refused.customer', 'groups.refused.other', 'groups.busy', 'groups.pickCustomer', 'groups.nameNeeded']) expect(words[key], `${locale} ${key}`).toBeTruthy()
    }
    expect(CATALOGUE.en['chat-groups']!['groups.refused.customer']).toBe('Customer not found.')
  })
})

describe('the button and the form, drawn', () => {
  it('the button: "New group" with the plus, aria-pressed while the form is open', () => {
    const open = render(createElement(NewGroupButtonView, { pressed: true }))
    expect(textOf(open)).toBe('New group')
    expect(open).toContain('aria-pressed="true"')
    expect(render(createElement(NewGroupButtonView, { pressed: false }))).toContain('aria-pressed="false"')
    expect(textOf(render(createElement(NewGroupButtonView, { pressed: false }), 'it'))).toBe('Nuovo gruppo')
  })
  it('the office has the Customer select first; the portal has none', () => {
    const office = formHtml({ door: 'office', customers: [{ id: 'c1', name: 'Brand Beta' }], partyId: 'c1' })
    expect(office).toContain('aria-label="Customer"')
    expect(office.indexOf('aria-label="Customer"')).toBeLessThan(office.indexOf('aria-label="The name of the group"'))
    expect(formHtml({ door: 'portal' })).not.toContain('<select')
    expect(formHtml({ door: 'office', customers: [{ id: 'c1', name: 'Brand Beta' }], partyId: 'c1' }, 'it')).toContain('aria-label="Cliente"')
  })
  it('the name field: the design placeholder and name, 60 at most; Start beside it; Enter starts (source pin)', () => {
    const html = formHtml({})
    expect(html).toContain('placeholder="The name of the group. For example: samples for 2027"')
    // owr-s1-10b: React writes the attribute as `maxLength` (HTML attribute names ignore case): the same 60, read in any case.
    expect(html).toMatch(/ maxlength="60"/i)
    expect(textOf(html)).toContain('Start')
    expect(textOf(formHtml({}, 'it'))).toContain('Avvia')
    expect(textOf(formHtml({ door: 'portal' }, 'it'))).toContain('Avviate')
    const view = readFileSync(new URL('./view/NewGroupForm.tsx', import.meta.url), 'utf8')
    expect(view).toMatch(/event\.key === 'Enter'[\s\S]{0,80}actions\.onStart\?\.\(\)/)
  })
  it('the chips toggle: aria-pressed and the check on a picked one; first names only', () => {
    const html = formHtml({ chips: [DEMO_PEOPLE.dario, DEMO_PEOPLE.sam], picks: [DEMO_PEOPLE.sam.userId!] })
    expect(html.match(/class="fw-cpg-chip"/g)).toHaveLength(2)
    expect(html.match(/aria-pressed="true"/g)).toHaveLength(1)
    expect(textOf(html)).toContain('Dario')
    expect(textOf(html)).not.toContain('Dario Designer')
    expect(html).toContain('lucide-check')
  })
  it('an empty pick list says so; reading and a failed read say so', () => {
    expect(textOf(formHtml({ chips: [] }))).toContain('No people for this customer yet.')
    expect(textOf(formHtml({ chips: [] }, 'it'))).toContain('Ancora nessuna persona per questo cliente.')
    expect(formHtml({ chips: null })).toContain('role="status"')
    expect(formHtml({ chips: 'failed' })).toContain('role="alert"')
  })
  it('the lock note per door (the design’s words)', () => {
    expect(textOf(formHtml({ door: 'portal' }))).toContain('You pick from your own people and the factory people for your brand. You can change it later.')
    expect(textOf(formHtml({ door: 'office', customers: [] }))).toContain('You pick from the customer’s people and the factory people the owner gave to this customer. You can change it later.')
  })
  it('a held Start keeps its focus and says why; a refusal stands in words', () => {
    const held = formHtml({ held: 'groups.nameNeeded' })
    expect(held).toContain('aria-disabled="true"')
    expect(held).toContain('The group needs a name.')
    expect(textOf(formHtml({ refusal: 'groups.refused.notInPickList' }))).toContain('A person you picked is not on the list any more.')
  })
})

describe('the containers (server render: the first state)', () => {
  const nav = (newGroup: boolean): ChatNav => ({ view: { kind: 'list' }, door: 'portal', openChat: () => {}, openInfo: () => {}, openPerson: () => {}, openFind: () => {}, openList: () => {}, back: () => {}, close: () => {}, refresh: () => {}, newGroup, setNewGroup: () => {} })
  const api = {} as ChatPanelApi
  const host = { ...NO_PEOPLE_HOST, mayMakeGroups: true, mayPickPeople: true }
  const inPanel = (node: ReturnType<typeof createElement>, may = true, pressed = false) =>
    render(createElement(ChatNavContext.Provider, { value: nav(pressed) }, createElement(ChatPeopleHostProvider, { value: may ? host : NO_PEOPLE_HOST }, node)))

  it('the button shows only with the right (the host’s mayMakeGroups), never on the floor, never outside a panel', () => {
    expect(textOf(inPanel(createElement(NewGroupButton, { door: 'portal', api })))).toBe('New group')
    expect(inPanel(createElement(NewGroupButton, { door: 'portal', api }), false)).toBe('')
    expect(inPanel(createElement(NewGroupButton, { door: 'floor', api }))).toBe('')
    expect(render(createElement(NewGroupButton, { door: 'office', api }))).toBe('')
    expect(inPanel(createElement(NewGroupButton, { door: 'office', api }), true, true)).toContain('aria-pressed="true"')
  })
  it('the form starts by reading: the office its customers, the portal its pick list', () => {
    expect(textOf(inPanel(createElement(NewGroupForm, { door: 'office', api, onDone: () => {} })))).toContain('Reading the customers…')
    expect(textOf(inPanel(createElement(NewGroupForm, { door: 'portal', api, onDone: () => {} })))).toContain('Reading the people…')
    expect(inPanel(createElement(NewGroupForm, { door: 'floor', api, onDone: () => {} }))).toBe('')
  })
  it('owr-s1-c5: a portal person who is not the buyer gets the name and Start only — no pick list read, no "Who is in it?", no note', () => {
    const alone = render(createElement(ChatNavContext.Provider, { value: nav(true) }, createElement(ChatPeopleHostProvider, { value: { ...NO_PEOPLE_HOST, mayMakeGroups: true, mayPickPeople: false } }, createElement(NewGroupForm, { door: 'portal', api, onDone: () => {} }))))
    expect(textOf(alone)).toContain('Start')
    expect(textOf(alone)).not.toContain('Reading the people…')
    expect(textOf(alone)).not.toContain('Who is in it?')
    expect(textOf(alone)).not.toContain('You pick from')
    // The view alone, the same.
    expect(textOf(formHtml({ door: 'portal', pickPeople: false }))).not.toContain('Who is in it?')
    expect(textOf(formHtml({ door: 'portal' }))).toContain('Who is in it?')
  })
  it('Start → createGroup → the list reads again (onDone) and the panel opens the new group; the toast says so (source pin)', () => {
    const source = readFileSync(new URL('./containers.tsx', import.meta.url), 'utf8')
    expect(source).toMatch(/\.createGroup\(startBody\(/)
    expect(source).toMatch(/toast\(t\('groups\.opened'\), 'success'\)\s*onDone\(answer\.row\)\s*nav\?\.openChat\(\{ type: 'ChatGroup', id: answer\.group\.key\.recordId, label: groupName \}\)/)
    expect(source).toContain('setRefusal(startRefusalKey(refusalOf(error)))')
    expect(CATALOGUE.en['chat-groups']!['groups.opened']).toBe('The new group is open.')
    expect(CATALOGUE.it['chat-groups']!['groups.opened']).toBe('Il nuovo gruppo è aperto.')
  })
})

for (const locale of LOCALES) {
  describe(`SCR-006-groups gallery · ${locale}`, () => {
    for (const item of designScreen.cases) {
      it(`${item.id}: no key on screen, nothing of Brand Alpha`, () => {
        const html = draw(item.model, locale)
        expect(leftKeys(html, KEYS)).toEqual([])
        expect(scanText(textOf(html), BRAND_ALPHA)).toEqual([])
      })
    }
  })
}

describe('SCR-006-groups gallery · the design’s facts', () => {
  it('r14: the buyer’s form — Dario and Sam picked, no Customer select', () => {
    const html = draw(caseOf('portal-picked'))
    expect(html).not.toContain('<select')
    expect(html.match(/aria-pressed="true"/g)?.length).toBe(3) // the button + two chips
    expect(textOf(html)).toContain('Who is in it?')
  })
  it('r15: the owner’s form — the Customer select first, the reader never a chip', () => {
    const html = draw(caseOf('office-picked'))
    expect(html).toContain('aria-label="Customer"')
    expect(textOf(html)).not.toContain('Otto')
  })
})

// ---- owr-s1-13 (look r15; prototype v2.css:503 `.cd-new .inp{min-height:34px}`): the typed name sits in the middle of its field ------
describe('owr-s1-13: the group name field is 34 high as a box, so the typed name sits in its middle', () => {
  it('the DS small field itself is 34 high (not the input inside its 28 px box, which put the words on the bottom edge)', () => {
    const css = readFileSync(new URL('./groups.css', import.meta.url), 'utf8')
    expect(css).toContain('.fw-cpg-form .fw-cpg-row > .nds-field { block-size: auto; min-block-size: 34px; }')
    expect(css).toContain('.fw-cpg-form .fw-cpg-row > .nds-field > input { block-size: auto; }')
    expect(css).not.toContain('.fw-cpg-row input { min-block-size: 34px; }')
  })
})
