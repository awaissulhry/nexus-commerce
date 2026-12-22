import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { render } from '../../../../../lib/record-thread/parts/testing'
import { facesOf, faceCountsOf, peopleCountOf, sectionFacesOf } from './faces' // owr-s2-32 step 3: + peopleCountOf
import type { PersonRow } from './people'
import { PeopleFaces, PeopleLine } from '../view/people/PeopleFaces'

/**
 * owr-s2-10 step 2 (O12; prototype rec.js custBody people `.ppl`): ONE People section of faces — the customer's active people and the
 * factory's people given to the customer together; a face opens its small card; the full table sits in ONE closed "More". Made-up data.
 */

const row = (id: string, over: Partial<PersonRow> = {}): PersonRow => ({
  id,
  contact: { id: id.slice(2), name: `Person ${id}`, email: `${id}@example.com`, phone: null, roles: [], language: null, status: 'ACTIVE', version: 1, createdAt: '2026-11-01T00:00:00Z', updatedAt: '2026-11-01T00:00:00Z' },
  portal: null,
  privacy: null,
  erased: false,
  archived: false,
  left: false,
  mails: [],
  noMail: false,
  approver: false,
  expired: false,
  endsIn: null,
  basisMissing: false,
  usage: null,
  sameName: null,
  ...over,
}) as PersonRow

describe('owr-s2-10 O12 — the People faces', () => {
  it('the customer’s active people first, then the factory’s; archived, left and erased people have no face', () => {
    const faces = facesOf([row('c-1'), row('c-2', { archived: true }), row('c-3', { left: true }), row('c-4', { erased: true })], [{ userId: 'u-9', name: 'Sam Example' }])
    expect(faces.map((face) => [face.key, face.side])).toEqual([['c-1', 'customer'], ['f-u-9', 'factory']])
    expect(faces[0]).toMatchObject({ name: 'Person c-1', email: 'c-1@example.com', role: null, portal: null })
    expect(faces[1]).toMatchObject({ name: 'Sam Example', email: null, portal: null })
    expect(faceCountsOf(faces)).toEqual({ customer: 1, factory: 1 })
    expect(facesOf([], null)).toEqual([])
  })

  it('the section draws a face per person with "role · customer" or "Factory office"; its counts are the tab\'s answer line (owr-s2-18)', () => {
    const faces = facesOf([row('c-1')], [{ userId: 'u-9', name: 'Sam Example' }])
    const html = render(createElement(PeopleFaces, { faces, customer: 'Seed Racing' }))
    expect(html).toContain('Person c-1')
    expect(html).toContain('Contact · Seed Racing')
    expect(html).toContain('Factory office')
    // owr-s2-18 (pin moved; prototype rec.js:233 `answer: people.length ? '' : …`): the section has no line of its own while it has faces
    expect(html).not.toContain('of the factory work for this customer.')
    expect(html).toContain('aria-label="Person c-1: open the card"')
    expect(render(createElement(PeopleFaces, { faces: [], customer: 'Seed Racing' }))).toContain('No person yet.')
  })

  it('nobody stands twice: who has a login stands on the logins card, the factory\'s people in theirs', () => {
    const login = { portal: { status: 'ACTIVE', roleName: 'Buyer', displayName: 'Person c-2', email: 'c-2@example.com' } } as unknown as Partial<PersonRow>
    const all = facesOf([row('c-1'), row('c-2', login)], [{ userId: 'u-9', name: 'Sam Example' }])
    const keys = (rows: readonly PersonRow[], above: Parameters<typeof sectionFacesOf>[1]) => sectionFacesOf(facesOf(rows, [{ userId: 'u-9', name: 'Sam Example' }]), above)?.map((face) => face.key) ?? null
    expect(sectionFacesOf(all, { factory: false, logins: false })).toEqual(all)
    expect(keys([row('c-1'), row('c-2', login)], { factory: true, logins: false })).toEqual(['c-1', 'c-2'])
    expect(keys([row('c-1'), row('c-2', login)], { factory: true, logins: true })).toEqual(['c-1'])
    // They all stand above: no section, because "No person yet." would not be true. No person at all: it says so, with the button.
    expect(keys([row('c-2', login)], { factory: true, logins: true })).toBeNull()
    expect(keys([], { factory: true, logins: true })).toEqual([])
  })

  it('the tab: the faces first, the full table and the Factory people card in ONE closed "More"; a people chip opens it', () => {
    const tab = readFileSync(new URL('../view/people/PeopleTab.tsx', import.meta.url), 'utf8')
    // owr-s2-18 (pin moved): the More carries its own class (`fw-ca-more`: people.css styles only fw-ca-* classes)
    expect(tab.indexOf('<PeopleFaces')).toBeLessThan(tab.indexOf('<Disclosure id={PEOPLE_MORE_ID} className="fw-ca-more"'))
    expect(tab.indexOf('<Disclosure id={PEOPLE_MORE_ID} className="fw-ca-more"')).toBeLessThan(tab.indexOf('<PeopleSection'))
    expect(tab).toContain("if (chip && typeof document !== 'undefined' && SECTION_OF[chip] === 'people') document.getElementById(PEOPLE_MORE_ID)?.setAttribute('open', '')")
    const record = readFileSync(new URL('../CustomerRecord.tsx', import.meta.url), 'utf8')
    expect(record).toContain('factoryPeople={factoryPeople ? factoryPeople.people : null}')
    for (const locale of ['en', 'it']) {
      const words = JSON.parse(readFileSync(new URL(`../../../../../../messages/${locale}/customer-people.json`, import.meta.url), 'utf8')) as { faces: Record<string, unknown> & { portal: Record<string, string> } }
      // owr-s2-18 (pin moved): `line` became the answer line's parts (lineWho_one / _other · lineOf · lineEnd) and its door's word
      for (const key of ['title', 'lineWho_one', 'lineWho_other', 'lineOf', 'lineEnd', 'byCustomer', 'info', 'none', 'factory', 'contact', 'open', 'noMail', 'noLogin', 'details', 'more']) expect(typeof words.faces[key], `${locale} ${key}`).toBe('string')
      expect(words.faces.line, locale).toBeUndefined()
      for (const status of ['ACTIVE', 'INVITED', 'SUSPENDED', 'DEACTIVATED']) expect(typeof words.faces.portal[status], `${locale} ${status}`).toBe('string')
    }
  })
})

describe('owr-s2-18 — look round 2 (S2-23 / C-O12; prototype rec.js:232): the tab\'s ONE answer line is the design\'s sentence', () => {
  const words = (html: string) => html.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim()

  it('"4 people of the customer, 3 of the factory work for this customer." — the counts bold, one person said as one; en and it', () => {
    const many = facesOf([row('c-1'), row('c-2'), row('c-3'), row('c-4')], [{ userId: 'u-1', name: 'Sam Example' }, { userId: 'u-2', name: 'Dina Example' }, { userId: 'u-3', name: 'Sara Example' }])
    const html = render(createElement(PeopleLine, { faces: many }))
    expect(html).toContain('id="answer"')
    expect(html).toContain('<strong>4 people</strong>')
    expect(html).toContain('<strong>3</strong>')
    expect(words(html)).toBe('4 people of the customer, 3 of the factory work for this customer.')
    const one = facesOf([row('c-1')], null)
    expect(words(render(createElement(PeopleLine, { faces: one })))).toBe('1 person of the customer, 0 of the factory work for this customer.')
    expect(words(render(createElement(PeopleLine, { faces: many }), 'it'))).toBe('4 persone del cliente, 3 della fabbrica lavorano per questo cliente.')
    expect(words(render(createElement(PeopleLine, { faces: one }), 'it'))).toBe('1 persona del cliente, 0 della fabbrica lavorano per questo cliente.')
    // the design's blue line with the users icon (the record kit's AnswerLine), no chips
    expect(html).toContain('fw-sec-ans fw-sec-tone-blue')
    expect(html).not.toContain('fw-ca-chips')
  })

  it('the door "People by customer" only for who keeps that page (prototype chatBoss()); none for sales', () => {
    const faces = facesOf([row('c-1')], null)
    const owner = render(createElement(PeopleLine, { faces, byCustomerHref: '/w/DEMO/people/by-customer' }))
    expect(owner).toContain('href="/w/DEMO/people/by-customer"')
    expect(owner).toContain('People by customer')
    expect(owner).toContain('lucide-users')
    const sales = render(createElement(PeopleLine, { faces, byCustomerHref: null }))
    expect(sales).not.toContain('People by customer')
    expect(sales).not.toContain('href=')
    const record = readFileSync(new URL('../CustomerRecord.tsx', import.meta.url), 'utf8')
    expect(record).toContain('byCustomerHref={factoryPeople?.door ? `${prefix}/people/by-customer` : null')
  })

  it('the tab: the answer line first, then the faces; the facts + chips (what waits on us) open the closed "More", before the table', () => {
    const tab = readFileSync(new URL('../view/people/PeopleTab.tsx', import.meta.url), 'utf8')
    const at = (part: string) => tab.indexOf(part)
    // The line speaks of everybody; the faces below leave out who stands on a card of their own.
    expect(at('<PeopleLine faces={all} byCustomerHref={byCustomerHref} />')).toBeGreaterThan(-1)
    expect(at('<PeopleLine')).toBeLessThan(at('<PeopleFaces'))
    expect(at('<Disclosure id={PEOPLE_MORE_ID} className="fw-ca-more"')).toBeLessThan(at('<PeopleAnswer answer={model.answer}'))
    expect(at('<PeopleAnswer answer={model.answer}')).toBeLessThan(at('<PeopleSection'))
    const answer = readFileSync(new URL('../view/people/PeopleAnswer.tsx', import.meta.url), 'utf8')
    expect(answer).toContain('<div id={PEOPLE_FACTS_ID} className="fw-ca-ans">')
    expect(answer).not.toContain('PEOPLE_ANSWER_ID')
    // the anchors the tab wraps keep landing under the band (a wrapper keeps every rule that reached them)
    const css = readFileSync(new URL('../view/people/people.css', import.meta.url), 'utf8')
    expect(css).toContain('.fw-ca > .fw-ca-more :is(#people-facts, #people),')
    expect(css).toContain('.fw-ca > div :is(#addresses, #riders) { scroll-margin-top: var(--fw-ca-land); }')
  })
})

// ---- owr-s2-32 step 3 (look C-O9 / C-O12; prototype rec.js:187 custTabsOf "People & addresses" + pickList(c).length || null) -------------
describe('owr-s2-32 step 3 — the People & addresses tab counts its people, as the tab’s answer line', () => {
  const contact = (id: string, over: Record<string, unknown> = {}) => ({ id, name: `Person ${id}`, email: `${id}@example.com`, phone: null, roles: [], language: null, status: 'ACTIVE', version: 1, createdAt: '2026-11-01T00:00:00Z', updatedAt: '2026-11-01T00:00:00Z', ...over })
  const person = (id: string, email: string, over: Record<string, unknown> = {}) => ({ id, displayName: `Portal ${id}`, email, status: 'ACTIVE', roleName: null, accessUntil: null, invitation: null, ...over })
  type Input = Parameters<typeof peopleCountOf>[0]
  it('the customer’s active people + the factory’s given to the customer; a contact and a portal person with one e-mail count once', () => {
    const input = {
      contacts: [contact('1'), contact('2'), contact('3', { status: 'ARCHIVED' })],
      portal: [person('u1', '1@example.com'), person('u2', 'only@example.com')],
      factory: [{ userId: 'f1', name: 'Sam Example' }],
    } as unknown as Input
    expect(peopleCountOf(input)).toBe(4) // 1 (joined) + 2 + the portal-only person + Sam; the archived contact counts not
  })
  it('none: no count (a zero is not shown); no portal read (no right, or it failed): the contacts alone', () => {
    expect(peopleCountOf({ contacts: [], portal: null, factory: null } as unknown as Input)).toBeNull()
    expect(peopleCountOf({ contacts: [contact('1'), contact('2')], portal: null, factory: null } as unknown as Input)).toBe(2)
  })
  it('the record counts on EVERY tab: the portal people in ONE read per customer (partners.view), the factory people on every tab', () => {
    const record = readFileSync(new URL('../CustomerRecord.tsx', import.meta.url), 'utf8')
    expect(record).toContain('const factoryPeople = useFactoryPeople(api, partyId, mayReadFactoryPeople(session.permissions), mayKeepPeopleByCustomer(session.permissions))')
    // owr-s2-39b step 6: the faces of the ONE read (the Overview's People chips too); the count is theirs.
    expect(record).toContain('usePeopleFaces(api, record.party, peopleCan(session.permissions).portal, factoryPeople?.people ?? null)')
    expect(record).toContain('const peopleCount = peopleCountOfFaces(peopleFaces)')
    expect(record).toContain('peopleTabBadgeOf(record.party, peopleCount)')
    const hook = readFileSync(new URL('./use-people-count.ts', import.meta.url), 'utf8')
    expect(hook).toContain('getPortalAccess(api, partyId)')
    expect(hook).toContain('if (!partyId || !mayPortal) return')
    expect(hook).not.toContain('useLiveBus')
  })
})
