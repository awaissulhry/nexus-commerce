import { readFileSync } from 'node:fs'
import { createElement, type ComponentType } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { LOCALES } from '../../../../lib/i18n/locales'
import { messagesFor } from '../../../../lib/i18n/messages'
import { I18nProvider } from '../../../../lib/i18n/provider'
import { ANNA, APEX, BRANDS, DARIO, designScreen, FIONA, MOTO, PAOLO, TINA, TODAY, VERA, VITO } from './fixtures'
import { asksOrders, actsAtOnce, changesNothing, comeBack, daysUntil, draftFor, draftProblems, filterCounts, invites, linkToGive, needsCode, ownAdmin, quickEnds, rolesFor, rowActs, shownBrands } from './model'
import { formatTime } from '../../../../lib/i18n/format'

// The windows draw in the page's body: here in place, so their words can be read.
vi.mock('react-dom', async (orig) => ({ ...(await orig<typeof import('react-dom')>()), createPortal: (node: unknown) => node }))
vi.mock('@nexus/ui/components/useHydrated', () => ({ useHydrated: () => true }))
vi.stubGlobal('document', { body: null, activeElement: null })

/** The logins: who stands behind each filter, the one act each state asks for, what every window says; every case in both languages. */

const MAY = { invite: true, manage: true, preview: true }
const draw = (id: string, locale: 'en' | 'it' = 'en') =>
  renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell', 'ds-words']) } as never, createElement(designScreen.view as ComponentType<{ model: unknown }>, { model: designScreen.cases.find((item) => item.id === id)!.model })))

describe('the list', () => {
  it('counts people, and brands where nobody can sign in; a filter with nobody is not offered', () => {
    expect(filterCounts(BRANDS)).toEqual([
      { filter: 'ALL', count: 7 },
      { filter: 'SIGNS_IN', count: 3 },
      { filter: 'NEVER_IN', count: 1 },
      { filter: 'LINK_WAITS', count: 1 },
      { filter: 'ASKS', count: 1 },
      { filter: 'ENDS_SOON', count: 1 },
      { filter: 'PAUSED', count: 1 },
      { filter: 'NOBODY', count: 1 },
      { filter: 'OTHERS', count: 1 },
    ])
    expect(filterCounts([APEX]).map((entry) => entry.filter)).toEqual(['ALL', 'NOBODY'])
  })
  it('a filter shows only its people; the search finds a person or a brand with all its people', () => {
    const names = (filter: Parameters<typeof shownBrands>[1], query = '') => shownBrands(BRANDS, filter, query).map((entry) => [entry.party.name, entry.people.length])
    expect(names('ASKS')).toEqual([['Volta Riders', 1]])
    expect(names('NEVER_IN')).toEqual([['Volta Riders', 1]])
    expect(names('NOBODY')).toEqual([['Apex Moto Club', 0]])
    expect(names('OTHERS')).toEqual([['Seed Tannery', 1]])
    expect(names('ALL', 'paolo')).toEqual([['Seed Moto', 1]])
    expect(names('ALL', 'seed moto')).toEqual([['Seed Moto', 3]])
    expect(names('ALL', 'nobody like this')).toEqual([])
  })
})

describe('the act each state asks for', () => {
  it('stands as a button; the rest behind the three dots', () => {
    expect(rowActs(PAOLO, MAY)).toEqual({ buttons: ['newLink', 'stopLink'], urgent: false, menu: ['change', 'longer'] })
    expect(rowActs(ANNA, MAY)).toEqual({ buttons: ['pause'], urgent: false, menu: ['change', 'longer', 'newLink', 'takeAway'] })
    expect(rowActs(DARIO, MAY)).toEqual({ buttons: ['letIn'], urgent: false, menu: ['change', 'longer', 'takeAway'] })
    expect(rowActs(VERA, MAY)).toEqual({ buttons: ['newLink', 'pause'], urgent: true, menu: ['change', 'longer', 'takeAway'] })
    expect(rowActs(FIONA, MAY)).toEqual({ buttons: ['newLink'], urgent: false, menu: ['change', 'longer', 'pause', 'takeAway'] })
    expect(rowActs({ ...FIONA, way: null }, MAY)).toEqual({ buttons: [], urgent: false, menu: ['change', 'longer', 'pause', 'takeAway'] })
    expect(rowActs(VITO, MAY)).toEqual({ buttons: ['longer', 'pause'], urgent: false, menu: ['change', 'newLink', 'takeAway'] })
  })
  it('never one the reader may not do, nor a link where mail gives them their own code', () => {
    expect(rowActs(PAOLO, { invite: false, manage: false, preview: false })).toEqual({ buttons: [], urgent: false, menu: [] })
    expect(rowActs({ ...ANNA, way: null }, MAY).menu).not.toContain('newLink')
    expect(rowActs({ ...VERA, way: null }, MAY).buttons).toEqual(['pause'])
    // Behind a closed door nothing is urgent: the door is opened at the brand; an open link can still be stopped.
    expect(rowActs({ ...ANNA, state: 'DOOR_CLOSED', way: null }, MAY)).toEqual({ buttons: [], urgent: false, menu: ['change', 'longer', 'pause', 'takeAway'] })
    expect(rowActs({ ...PAOLO, state: 'DOOR_CLOSED' }, MAY).menu).toEqual(['change', 'longer', 'newLink', 'stopLink'])
  })
})

describe('the windows', () => {
  it('ask a code only when the last one no longer holds; stop, let in and open act at once', () => {
    const now = Date.parse('2026-12-22T10:00:00Z')
    expect([needsCode(null, now), needsCode('2026-12-22T10:00:05Z', now), needsCode('2026-12-22T10:04:00Z', now)]).toEqual([true, true, false])
    expect((['stopLink', 'letIn', 'openDoor', 'pause', 'newLink', 'takeAway', 'closeDoor'] as const).filter(actsAtOnce)).toEqual(['stopLink', 'letIn', 'openDoor'])
  })
  it('start with what is known: the contact, the admin for the first person, the language of the country', () => {
    expect(draftFor({ kind: 'invite', brand: APEX, person: null }, TODAY)).toMatchObject({ name: 'Lars Apex', email: 'lars@apex.example.com', roleKey: 'customer-admin', language: 'en', until: '' })
    expect(draftFor({ kind: 'invite', brand: MOTO, person: null }, TODAY)).toMatchObject({ name: '', language: 'it' })
    expect(draftFor({ kind: 'invite', brand: MOTO, person: null }, TODAY).roleKey).not.toBe('customer-admin')
    expect(draftFor({ kind: 'invite', brand: MOTO, person: null, start: { name: 'Nora', email: 'nora@people.example.com' } }, TODAY)).toMatchObject({ name: 'Nora', email: 'nora@people.example.com' })
    expect(rolesFor({ kinds: ['SUPPLIER'] })[0]).toBe('supplier-admin')
  })
  it('Save on what stands already is no change: nobody is asked', () => {
    const open = { kind: 'change', brand: MOTO, person: ANNA } as const
    const draft = draftFor(open, TODAY)
    expect(changesNothing(open, draft)).toBe(true)
    expect(changesNothing(open, { ...draft, capabilities: [...draft.capabilities].reverse() })).toBe(true)
    expect(changesNothing(open, { ...draft, roleKey: 'another-role' })).toBe(false)
    const longer = { ...open, kind: 'longer' } as const
    expect(changesNothing(longer, { ...draft, until: ANNA.accessUntil ? ANNA.accessUntil.slice(0, 10) : '' })).toBe(true)
    expect(changesNothing(longer, { ...draft, until: '2031-01-01' })).toBe(false)
    expect(changesNothing({ kind: 'pause', brand: MOTO, person: ANNA }, draft)).toBe(false)
  })
  it('stop at what is missing', () => {
    const blank = draftFor({ kind: 'invite', brand: MOTO, person: null }, TODAY)
    expect(draftProblems('invite', blank, TODAY)).toEqual({ name: 'problem.name', email: 'problem.email' })
    expect(draftProblems('longer', { ...blank, until: TODAY }, TODAY)).toEqual({ until: 'problem.until' })
    expect(draftProblems('longer', { ...blank, roleKey: 'guest-accountant', until: '' }, TODAY)).toEqual({ until: 'problem.untilNeeded' })
    expect(quickEnds(TODAY).map((end) => end.day)).toEqual(['2027-03-23', '2027-12-22', ''])
  })
  it('know who comes back and who else can pause', () => {
    expect(comeBack(MOTO)).toBe(1)
    expect(ownAdmin(MOTO, DARIO.id)).toBe('Anna')
    expect(ownAdmin(MOTO, ANNA.id)).toBeNull()
    expect(daysUntil(VITO.accessUntil!, new Date('2026-12-22T09:30:00Z'))).toBe(5)
  })
  it('give the link with the words that fit it', () => {
    const who = { id: 'u4', name: 'Vera de Vries', email: 'vera@people.example.com', phone: null, language: 'en' as const, version: 3, kind: 'CUSTOMER' as const }
    const answer = { expiresAt: '2026-12-29T09:00:00.000Z', link: 'https://factory.example.com/p/welcome#token=x', delivery: 'link' as const }
    expect(linkToGive(BRANDS[2]!, who, 'PASSWORD', answer)).toMatchObject({ first: false, again: true, brand: 'Volta Riders' })
    expect(linkToGive(BRANDS[3]!, { ...who, id: TINA.id }, 'SIGN_IN', answer)).toMatchObject({ again: true, signIn: true })
    expect(linkToGive(MOTO, who, 'INVITATION', answer)).not.toHaveProperty('again')
  })
})

describe('what is drawn', () => {
  it('every case in both languages, without a missing word', () => {
    for (const locale of LOCALES) for (const item of designScreen.cases) expect(draw(item.id, locale), `${locale} ${item.id}`).not.toMatch(/\b(?:act|state|line|col|filter|card|fact|problem|field|brand)\.[a-zA-Z_]+|\{(?:name|brand|count|date|by|when)\}/)
  })
  it('one state in words and its button; a brand with nobody names whom to invite', () => {
    const page = draw('list')
    for (const words of ['Mail is not connected.', 'nobody can sign in', 'Invite Lars Apex…', 'Link waits', 'New link…', 'Stop the link', 'Asks for a new link', 'Ends in 5 days', 'Let in again', 'See their portal', 'New brand…']) expect(page, words).toContain(words)
    expect(draw('list-mail')).not.toContain('Mail is not connected.')
    const one = draw('card')
    for (const words of ['Seed Moto may sign in', 'Add a person…', 'by Sam · ends 29/12/2026', 'iPhone, Milan', 'Since 19/12/2026 by Otto Owner', 'Admin, with prices', 'Designer, no prices']) expect(one, words).toContain(words)
    expect(draw('card-nobody')).toContain('Give Lars Apex a login…')
    expect(draw('card-supplier')).not.toContain('no prices')
    expect(draw('card-shut')).toContain('Nobody of them may sign in.')
    expect(draw('card-shut')).not.toContain('Signs in')
    expect(draw('card-blocked')).not.toContain('New link…')
    expect(draw('card-asks-mail')).toContain('Mail works: tell them to press “I forgot my password”.')
    expect(draw('card-read-only')).not.toMatch(/>(?:Pause|New link…|Stop the link)</)
  })
  it('a brand with one person is one row: its name above the person, its acts behind theirs; one word for in and out', () => {
    const one = BRANDS.find((entry) => entry.people.length === 1)!
    const more = BRANDS.find((entry) => entry.people.length > 1)!
    const page = draw('list')
    // The name of a brand stands once; only a brand with more people (or nobody) has a row that counts them.
    expect(page.split(`>${one.party.name}<`).length - 1).toBe(1)
    expect(page).toContain(`${more.people.length} people`)
    expect(page).not.toContain('· 1 person')
    expect(page).toContain('may sign in')
    for (const item of designScreen.cases) expect(draw(item.id), item.id).not.toMatch(/portal is (?:on|off)|[Dd]oor/)
  })
  it('who never came in has no green state; the list says the last visit once', () => {
    const page = draw('list')
    expect(page).toMatch(/nds-pill neutral[^>]*>(?:<[^>]*>)*Invited, never came in/)
    const visit = `Today ${formatTime(ANNA.last!.at, { locale: 'en' })}`
    expect(page.split(visit).length - 1).toBe(BRANDS.flatMap((entry) => entry.people).filter((person) => person.last).length)
    expect(page).toContain('iPhone, Milan')
    expect(page).toContain('fw-cll-acts is-brand')
    expect(draw('list', 'it')).toContain('Con invito, nessun ingresso')
  })
  it('an address that was invited already: who, what they may do, the same link again, or anew; nothing stops without a word', () => {
    const window = draw('already')
    for (const words of ['Lars Apex was invited already', 'Their link still works, as ', 'A new one stops it.', 'New link, same rights', 'Invite anew']) expect(window, words).toContain(words)
    expect(window).not.toContain('Make the login')
    // Another address is another question.
    const hook = readFileSync(new URL('./use-logins.tsx', import.meta.url), 'utf8')
    expect(hook).toContain('if (next.email !== draft.email) setAlready(false)')
    expect(hook).toContain('...(already ? { replace: true } : {})')
  })

  it('while the portal rules are missing the page and the window say so first, with the button that opens the window to write them', () => {
    const door = '/admin/privacy?company=0190f0e2-1640-7000-8000-000000000001&amp;write=PORTAL_TERMS'
    for (const id of ['list-rules', 'card-rules', 'invite-rules']) {
      const page = draw(id)
      expect(page, id).toContain('No login yet: the portal rules are not published.')
      expect(page, id).toMatch(new RegExp(`href="[^"]*${door.replace(/[?]/g, '\\?')}"[^>]*>Read and publish…`))
    }
    // Before the first field, and the press waits for it.
    const window = draw('invite-rules')
    expect(window.indexOf('Read and publish…')).toBeLessThan(window.indexOf('type="email"'))
    expect(window).toMatch(/role="status"[^>]*>First the portal rules</)
    const ask = draw('list-rules-ask')
    expect(ask).toContain('the portal rules of Seed Factory A are not published')
    expect(ask).toContain('Ask Otto Owner')
    expect(ask).not.toContain('Read and publish…')
    for (const id of ['list', 'card', 'invite']) expect(draw(id), id).not.toContain('portal rules')
    // A new password for somebody who was here is no invitation.
    expect([invites({ kind: 'invite', brand: APEX, person: null }), invites({ kind: 'newLink', brand: MOTO, person: PAOLO }), invites({ kind: 'newLink', brand: BRANDS[2]!, person: VERA }), invites({ kind: 'pause', brand: MOTO, person: ANNA })]).toEqual([true, true, false, false])
  })
  it('the windows say what happens before it does', () => {
    expect(draw('new-password')).toContain('Vera chooses a new password with it. The old one stops then.')
    expect(draw('new-link-shut')).toContain('With this they may: 1 person comes back.')
    expect(draw('pause')).toContain('“Let in again” brings Vito back, with the same rights.')
    expect(draw('close-door')).toContain('Links for one paper (an invoice, a parcel) still work.')
    expect(draw('take-away')).toContain('Only for a while? Then press Pause instead.')
    expect(draw('stop-link')).toContain('From the authenticator app.')
  })
})

describe('a supplier’s first login may get our orders too', () => {
  const tannery = { ...BRANDS[3]!, people: [], nobodyGetsOrders: true }
  const open = { kind: 'invite' as const, brand: tannery, person: null }

  it('it is proposed for who answers orders while nobody of theirs gets them; the person can take the tick away', () => {
    expect(draftFor(open, TODAY)).toMatchObject({ roleKey: 'supplier-admin', getsOrders: true })
    expect(asksOrders(open, 'supplier-orders')).toBe(true)
    expect(asksOrders(open, 'supplier-invoices')).toBe(false)
    expect(asksOrders(open, 'supplier-quality')).toBe(false)
  })

  it('nothing is asked when somebody gets them already, for a customer, or in another window', () => {
    expect(asksOrders({ ...open, brand: BRANDS[3]! }, 'supplier-admin')).toBe(false)
    expect(draftFor({ ...open, brand: BRANDS[3]! }, TODAY)).not.toHaveProperty('getsOrders')
    expect(asksOrders({ kind: 'invite', brand: APEX, person: null }, 'customer-admin')).toBe(false)
  })
})
