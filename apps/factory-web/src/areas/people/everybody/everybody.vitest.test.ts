import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { PERSON_ACTS, PERSON_STATES } from '@nexus/factory-domain/people/everybody/rules'
import { ApiError } from '../../../lib/api/errors'
import { LOCALES } from '../../../lib/i18n/locales'
import { createTranslator, messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { designScreen, everybody, OPTIONS, PEOPLE, person } from './fixtures'
import { addedGroups, asksRegister, badgeless, newDraft, newPersonHref, NS, paperLocale, problemOf, readNames, REFUSALS, shownPeople, staysAdded } from './model'
import { PAPER_WORDS } from './paper-words'
import { PersonSide } from './view/PersonSide'

/** People › Everybody: which rows a chip shows, how a pasted list is read, which old addresses still open the register, and every view in both languages. */

const names = (rows: readonly { readonly name: string }[]) => rows.map((row) => row.name)

describe('the list', () => {
  const all = everybody()

  it('who left stands under its own chip and never among those who work here', () => {
    expect(names(shownPeople(all, 'all', ''))).not.toContain('Willa Worker')
    expect(names(shownPeople(all, 'left', ''))).toEqual(['Willa Worker', 'Eva Office'])
    expect(names(shownPeople(all, 'needs', ''))).toEqual(['Stan Stitcher', 'Petra Printer', 'Omar Operator', 'Sara Sales', 'Fred F.', 'Hanna Halfway'])
    expect(all.counts).toEqual({ all: 8, needs: 6, office: 1, floor: 6, left: 2 })
  })

  it('who left and can still sign in stays in the list, with what is missing, until somebody closes it', () => {
    const open = everybody([person('ivo', 'Ivo Open', { state: 'LEFT', needs: ['OFFICE_OPEN'], act: 'CLOSE_OFFICE' }), person('una', 'Una Gone', { state: 'LEFT' })])
    expect(names(shownPeople(open, 'all', ''))).toEqual(['Ivo Open'])
    expect(names(shownPeople(open, 'needs', ''))).toEqual(['Ivo Open'])
    expect(names(shownPeople(open, 'left', ''))).toEqual(['Una Gone'])
  })

  it('a name typed is found everywhere, also who left, with or without accents', () => {
    expect(names(shownPeople(all, 'all', 'willa'))).toEqual(['Willa Worker'])
    const more = everybody([person('jose', 'José Núñez')])
    expect(names(shownPeople(more, 'all', 'nunez jose'))).toEqual(['José Núñez'])
  })

  it('badges are proposed only for people without one that works', () => {
    expect(names(badgeless(PEOPLE))).toEqual(['Petra Printer', 'Omar Operator'])
  })
})

describe('a pasted list of names', () => {
  it('takes one name a line, without numbers and dots in front; who worked here before is offered back, not added twice', () => {
    const read = readNames('1. Wes Worker\r\n\n- Wade  Worker\t0142\nwilla worker\nCarla Cutter', PEOPLE, true)
    expect(names(read.good)).toEqual(['Wes Worker', 'Wade Worker', 'Carla Cutter'])
    expect(read.before.map((one) => one.person.key)).toEqual(['willa'])
    expect(read.here.map((one) => one.person.key)).toEqual(['carla'])
    expect(read.bad).toEqual([])
  })

  it('one word is not enough for a staff record, and enough for a floor sign-in alone', () => {
    expect(readNames('Ali', [], true).bad).toHaveLength(1)
    expect(names(readNames('Ali', [], false).good)).toEqual(['Ali'])
  })

  it('starts with the language of the site, not of the office', () => {
    expect(newDraft(OPTIONS, null, true)).toMatchObject({ place: 'floor', locale: 'ur', floorRoleId: 'role-1' })
    expect(newDraft({ sites: [], departments: [], floorRoles: [] }, null, true).place).toBe('office')
  })
})

it('an old address with a question of the staff register still opens the register', () => {
  for (const text of ['?tile=LEAVING', '?rows=ALL', '?view=teams&team=1', '?import=1', '?new=1', '?f=x']) expect(asksRegister(new URLSearchParams(text)), text).toBe(true)
  for (const text of ['', '?show=left', '?who=carla', '?print=a,b', '?add=1', newPersonHref('', 'team-1').split('?')[1]!]) expect(asksRegister(new URLSearchParams(text)), text).toBe(false)
})

it('the paper speaks the language of the worker where the house has it', () => {
  expect([paperLocale('ur'), paperLocale('it'), paperLocale('ro')]).toEqual(['ur', 'it', 'en'])
  for (const words of Object.values(PAPER_WORDS)) expect(words.badge.length * words.pin.length).toBeGreaterThan(0)
})

describe('the words', () => {
  it('every state, act and refusal has its words in both languages', () => {
    for (const locale of LOCALES) {
      const t = createTranslator(locale, messagesFor(locale, [NS])[NS]!)
      const keys = [...PERSON_STATES.map((state) => `state.${state}`), ...PERSON_ACTS.map((act) => `act.${act}`), ...REFUSALS.map((code) => `refusal.${code}`)]
      for (const key of keys) expect(t(key, { day: '1' }), `${locale} ${key}`).not.toBe(key)
    }
  })

  it('a refusal is said in the page’s own words, never the server’s', () => {
    const refused = new ApiError('conflict', 409, 'conflict', 'server words', null, [{ path: 'refusal/SIGNED_IN', message: 'server words' }])
    expect(problemOf(refused)).toBe('refusal.SIGNED_IN')
    expect(problemOf(new Error('x'))).toBe('problem.internal')
  })

  for (const locale of LOCALES) {
    it(`every case draws in ${locale} with no key and no placeholder left`, () => {
      // Any `group.word` of this page's own groups left on the screen is a key without words.
      const groups = [...new Set(Object.keys(messagesFor(locale, [NS])[NS]!).filter((key) => key.includes('.')).map((key) => key.split('.')[0]))]
      const left = new RegExp(`(?<![\\w.@/])(?:${groups.join('|')})\\.[a-zA-Z_]+`)
      for (const item of designScreen.cases) {
        const html = renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell', 'people', 'admin', 'ds-words', NS]) }, createElement(designScreen.view as never, { model: item.model })))
        const text = html.replace(/<[^>]*>/g, ' ')
        expect(left.exec(text)?.[0] ?? null, item.id).toBeNull()
        expect(/\{[a-zA-Z]+\}/.exec(text)?.[0] ?? null, item.id).toBeNull()
      }
    })
  }
})

describe('the PIN and the new phone', () => {
  const side = (over: { floor?: object; office?: object; may?: object }) => {
    const base = designScreen.cases[0]!.model.all!.people.find((one) => one.floor && one.floor.pin === 'CHOSEN')!
    return { ...base, floor: { ...base.floor!, ...over.floor }, ...(over.office ? { office: { ...OFFICE, ...over.office } } : {}), may: { ...base.may, ...over.may } }
  }
  const OFFICE = { userId: 'u', version: 1, status: 'ACTIVE' as const, email: 'fina@example.com', roles: ['Finance'], codeApp: true, ownerOnly: false, invitedUntil: null, self: false }
  const draw = (person: ReturnType<typeof side>) =>
    renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['shell', 'people', 'admin', 'ds-words', NS]) }, createElement(PersonSide, { person, model: designScreen.cases[0]!.model, onAction: () => undefined } as never)))

  it('says when and at which tablet the PIN was chosen, so a stranger’s choice is seen', () => {
    expect(draw(side({ floor: { pin: 'CHOSEN', pinChosen: { at: '2026-12-22T06:02:00.000Z', tablet: 'Tablet Cutting 2' } } }))).toMatch(/chosen 22\/12\/2026, 07:02 at Tablet Cutting 2/)
    expect(draw(side({ floor: { pin: 'CHOSEN', pinChosen: null } }))).not.toContain('chosen')
  })

  it('offers no new phone for a login that sees money the reader does not see, and says who may', () => {
    const closed = draw(side({ office: { ownerOnly: true }, may: { newPhone: false } }))
    expect(closed).toContain('only the Owner gives a new phone')
    expect(closed).not.toContain('New phone…')
    expect(draw(side({ office: {}, may: { newPhone: true } }))).not.toContain('only the Owner')
  })

  it('has its own words for each refusal', () => {
    const no = (path: string) => problemOf(new ApiError('conflict', 409, 'x', 'server words', null, [{ path, message: 'server words' }]))
    expect(no('refusal/SIGNS')).toBe('refusal.SIGNS')
    expect(no('refusal/BADGE_UNUSED')).toBe('refusal.BADGE_UNUSED')
    expect(problemOf(new ApiError('forbidden', 403, 'x', 'server words', null, [{ path: 'userId/onlyOwnerSeesMoney', message: 'server words' }]))).toBe('problem.ownerMoney')
  })
})

it('the people of one press can be taken back for a day, together, and who came in already stays', () => {
  const one = person('a', 'A', { addedAt: '2026-12-22T13:02:00.000Z' })
  const other = person('b', 'B', { addedAt: '2026-12-22T08:00:00.000Z' })
  const same = person('c', 'C', { addedAt: '2026-12-22T13:02:00.000Z', floor: { ...one.floor!, everIn: false } })
  const groups = addedGroups([other, one, person('d', 'D', { addedAt: null }), same])
  expect(groups.map((group) => group.people.map((each) => each.key))).toEqual([['a', 'c'], ['b']])
  expect([one, same].map(staysAdded)).toEqual([true, false])
})
