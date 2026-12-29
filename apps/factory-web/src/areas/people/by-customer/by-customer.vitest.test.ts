import { describe, expect, it } from 'vitest'
import type { ApiClient } from '../../../lib/api/client'
import { createTranslator, catalogueFor } from '../../../lib/i18n/messages'
import { setEveryCustomer, setExtra, setGiven, type ByCustomer } from './api'
import { bulkStepOf, customersOfPerson, givenSetOf, nextGiven, rightsLineOf, withEvery, withExtra, withTick, workRightOf } from './model'
import { readFileSync } from 'node:fs'

const t = createTranslator('en', catalogueFor('en', 'people-by-customer', 'office'))
const given = (partyId: string, userId: string) => ({ partyId, userId, since: '2026-11-20T09:00:00Z', byName: 'Olga Owner' })

const READ: ByCustomer = {
  people: [
    { userId: 'u1', name: 'Sam Sales', roleWords: 'Sales', extra: [], kind: 'SALES' },
    { userId: 'u2', name: 'Dina Designer', roleWords: 'Designer', extra: ['PRINT_AND_START'], kind: 'DESIGNER' },
  ],
  customers: [
    { partyId: 'p1', code: 'C-ALPHA', name: 'Alpha Racing' },
    { partyId: 'p2', code: 'C-BETA', name: 'Beta Moto' },
  ],
  given: [given('p1', 'u1'), given('p2', 'u2')],
  may: { write: true },
}

/** A client that records each call and answers what the test gives it. */
function recording(answer: unknown): { api: ApiClient; calls: Array<{ method: string; path: string; body: unknown }> } {
  const calls: Array<{ method: string; path: string; body: unknown }> = []
  const request = async (method: string, path: string, options?: { body?: unknown }) => {
    calls.push({ method, path, body: options?.body })
    return answer
  }
  const api = { request, get: (path: string, options?: { body?: unknown }) => request('GET', path, options), post: (path: string, options?: { body?: unknown }) => request('POST', path, options) } as unknown as ApiClient
  return { api, calls }
}

describe('owb-of4 step 3 — People by customer', () => {
  it('a tick calls PUT with given true for a person not given yet, and false for one given', async () => {
    const set = givenSetOf(READ.given)
    expect(nextGiven(set, 'p2', 'u1')).toBe(true)
    expect(nextGiven(set, 'p1', 'u1')).toBe(false)
    const { api, calls } = recording({ given: [] })
    await setGiven(api, 'p2', 'u1', nextGiven(set, 'p2', 'u1'))
    await setGiven(api, 'p1', 'u1', nextGiven(set, 'p1', 'u1'))
    expect(calls).toEqual([
      { method: 'PUT', path: '/people/by-customer/p2/u1', body: { given: true } },
      { method: 'PUT', path: '/people/by-customer/p1/u1', body: { given: false } },
    ])
  })

  it('"Take out for every customer…" asks before it calls; "Give to every customer" runs at once; a reader without write gets nothing', () => {
    expect(bulkStepOf('takeOut', ['u1', 'u2'], READ.given, true)).toEqual({ kind: 'ask', userIds: ['u1', 'u2'], rows: 2 })
    expect(bulkStepOf('give', ['u1'], READ.given, true)).toEqual({ kind: 'run', given: true, userIds: ['u1'] })
    expect(bulkStepOf('give', ['u1'], READ.given, false)).toEqual({ kind: 'none' })
    expect(bulkStepOf('takeOut', [], READ.given, true)).toEqual({ kind: 'none' })
  })

  it('every customer and the extra rights call their own routes with their bodies', async () => {
    const { api, calls } = recording({ given: [] })
    await setEveryCustomer(api, 'u1', false)
    const extra = recording({ person: { userId: 'u1', extra: ['PACK_AND_SEND'] } })
    await setExtra(extra.api, 'u1', 'PACK_AND_SEND', true)
    expect(calls).toEqual([{ method: 'POST', path: '/people/by-customer/every-customer', body: { userId: 'u1', given: false } }])
    expect(extra.calls).toEqual([{ method: 'PUT', path: '/people/by-customer/extra/u1', body: { right: 'PACK_AND_SEND', on: true } }])
  })

  it('answers land in place: a tick, every customer (keeps the rows it had), an extra right', () => {
    expect(givenSetOf(withTick(READ, 'p2', 'u1', true, [given('p2', 'u1')]).given).has('p2:u1')).toBe(true)
    expect(givenSetOf(withTick(READ, 'p1', 'u1', false, [given('p1', 'u1')]).given).has('p1:u1')).toBe(false)
    expect(customersOfPerson(withEvery(READ, 'u1', true, [given('p2', 'u1')]), 'u1').map((customer) => customer.partyId)).toEqual(['p1', 'p2'])
    expect(customersOfPerson(withEvery(READ, 'u2', false, []), 'u2')).toEqual([])
    expect(withExtra(READ, { person: { userId: 'u1', extra: ['ALLOW_PRODUCTION'] } }).people[0]?.extra).toEqual(['ALLOW_PRODUCTION'])
  })
})

describe('owb-of4 step 4, moved by owb-of-lm1 — the phone shows the same grid (prototype peoplePage: it scrolls sideways)', () => {
  it('no phone cards any more: the grid on every size (pin moved: the prototype says the new truth)', () => {
    const page = readFileSync(new URL('./PeopleByCustomerPage.tsx', import.meta.url), 'utf8')
    expect(page).not.toContain('PeopleCards')
    expect(page).not.toContain('isPhoneRoom')
    expect(page).toContain('<GridCard')
  })
})

describe('owb-of-lm1 — People by customer is the prototype’s (chat.js peoplePage)', () => {
  it('a person’s line says what the person may do now', () => {
    expect(rightsLineOf({ extra: [] }, t)).toBe('Sees no production. Cannot print and start the work.')
    expect(rightsLineOf({ extra: ['ALLOW_PRODUCTION', 'PACK_AND_SEND'] }, t)).toBe('Sees and manages production. Cannot print and start the work. Plans shipments, and also packs and sends them.')
  })
  it('the note, the grid card titled "Factory people for each customer" with the floor note, "Works for it" / "Add", then the extra rights card', () => {
    const page = readFileSync(new URL('./PeopleByCustomerPage.tsx', import.meta.url), 'utf8')
    expect(page).toContain("t('sheetTitle')")
    expect(page).toContain("t('floorNote')")
    expect(page).toContain("ctx.t(on ? 'tick.given' : 'tick.add')")
    expect(page.indexOf('</GridCard>')).toBeLessThan(page.indexOf('<ExtraRights read'))
    expect(page).not.toContain('fw-pbc-title')
    expect(t('rights.title')).toBe('Extra rights — your yes for one person')
    expect(t('count', { people: 4, customers: 4 })).toBe('4 people · 4 customers')
  })
})

// owr-s2-10 (M-20; prototype core.js OFFICE_STAFF, chat.js peoplePage): one right per role, the people whose work serves customers.
describe('owr-s2-10 M-20: ONE extra right per role', () => {
  const t = (key: string) => (JSON.parse(readFileSync(new URL('../../../../messages/en/people-by-customer.json', import.meta.url), 'utf8')) as Record<string, any>)[key.split('.')[0]!]?.[key.split('.')[1]!]?.[key.split('.')[2]!] ?? key
  it('a designer: "Allow production" = production AND the print together; sales: pack and send; another role: no row', () => {
    expect(workRightOf({ extra: [], kind: 'DESIGNER' })).toEqual({ kind: 'DESIGNER', rights: ['ALLOW_PRODUCTION', 'PRINT_AND_START'], on: false })
    expect(workRightOf({ extra: ['ALLOW_PRODUCTION'], kind: 'DESIGNER' })!.on).toBe(false)
    expect(workRightOf({ extra: ['ALLOW_PRODUCTION', 'PRINT_AND_START'], kind: 'DESIGNER' })!.on).toBe(true)
    expect(workRightOf({ extra: ['PACK_AND_SEND'], kind: 'SALES' })).toEqual({ kind: 'SALES', rights: ['PACK_AND_SEND'], on: true })
    expect(workRightOf({ extra: [], kind: null })).toBeNull()
  })
  it('the line under the name says only what the work may: sales its shipments, a designer production and the print', () => {
    expect(rightsLineOf({ extra: [], kind: 'SALES' }, t)).toBe('Plans shipments only. The shipping person packs and sends them.')
    expect(rightsLineOf({ extra: ['PACK_AND_SEND'], kind: 'SALES' }, t)).toBe('Plans shipments, and also packs and sends them.')
    expect(rightsLineOf({ extra: [], kind: 'DESIGNER' }, t)).toBe('Sees no production. Cannot print and start the work.')
  })
  it('the page draws ONE button per row, a row only for a person with a work; the words of both works in en and it', () => {
    const page = readFileSync(new URL('./PeopleByCustomerPage.tsx', import.meta.url), 'utf8')
    expect(page).toContain('const work = workRightOf(person)')
    expect(page).toContain('if (!work) return []')
    expect(page).not.toContain('EXTRA_RIGHTS.map(')
    for (const locale of ['en', 'it']) {
      const words = JSON.parse(readFileSync(new URL(`../../../../messages/${locale}/people-by-customer.json`, import.meta.url), 'utf8')) as { work: Record<string, Record<string, string>> }
      for (const kind of ['DESIGNER', 'SALES']) for (const key of ['on', 'off', 'hint']) expect(typeof words.work[kind]![key], `${locale} ${kind} ${key}`).toBe('string')
    }
  })
})

// ---- owr-s2-10b step 4 (M-20 leftover; prototype chat.js peoplePage; look rows M-20): the black role chips and the customers' round
// letters. Written, not run (Owner rule: checks only at the end).
import { customerLetterOf, customerWidthOf, headHeightOf, headLinesOf, roleChipOf } from './model'

describe('owr-s2-10b (M-20 leftover): the role as the design’s black chip, the customers’ heads with a round letter', () => {
  const t = (key: string) => `[${key}]`
  it('the chip says the work of a person given to customers (Sales · Designer), else the role’s own words', () => {
    expect(roleChipOf({ kind: 'SALES', roleWords: 'Sales · Night shift lead' }, t)).toBe('[role.SALES]')
    expect(roleChipOf({ kind: 'DESIGNER', roleWords: 'Factory designer' }, t)).toBe('[role.DESIGNER]')
    expect(roleChipOf({ kind: null, roleWords: 'Production manager' }, t)).toBe('Production manager')
  })
  it('a head’s letter: the first letter or digit of the name, in capitals; "·" when it has none', () => {
    expect(customerLetterOf('Seed Racing')).toBe('S')
    expect(customerLetterOf('  apex Moto Club')).toBe('A')
    expect(customerLetterOf('«Volta» Riders')).toBe('V')
    expect(customerLetterOf('')).toBe('·')
  })
  it('the words in both languages; the page draws the chip as a DS tag and each customer head with its letter', () => {
    for (const locale of ['en', 'it'] as const) {
      const words = createTranslator(locale, catalogueFor(locale, 'people-by-customer', 'office'))
      for (const kind of ['SALES', 'DESIGNER']) expect(words(`role.${kind}`), `${locale} ${kind}`).not.toBe(`role.${kind}`)
    }
    const page = readFileSync(new URL('./PeopleByCustomerPage.tsx', import.meta.url), 'utf8')
    expect(page).toContain('<Tag className="fw-pbc-role">')
    expect(page).toContain('headerComponentParams: { innerHeaderComponent: CustomerHead }')
    const css = readFileSync(new URL('./people-by-customer.css', import.meta.url), 'utf8')
    expect(css).toContain('background: var(--nds-text-strong);')
    expect(css).toContain('border-radius: var(--nds-radius-full);')
  })
})

describe('the heads of the customers', () => {
  it('no name is broken in the middle of a word: the column is as wide as its longest word asks', () => {
    expect(customerWidthOf('Volta Riders')).toBe(140)
    expect(customerWidthOf('Officina Corse Motociclistiche Internazionali')).toBe(147)
    expect(customerWidthOf('Motorradsportgemeinschaft Oberschwaben')).toBe(213)
    expect(customerWidthOf('')).toBe(140)
    expect(customerWidthOf('M'.repeat(60))).toBe(230)
  })

  it('a long name takes three lines, and the heads are as high as the longest asks', () => {
    expect(headLinesOf('Volta Riders')).toBe(1)
    expect(headLinesOf('Officina Corse Motociclistiche Internazionali')).toBe(3)
    expect(headHeightOf(['Volta Riders', 'Apex Moto Club'], false)).toBe(40)
    expect(headHeightOf(['Volta Riders', 'Officina Corse Motociclistiche Internazionali'], false)).toBe(54)
    expect(headHeightOf(['Volta Riders'], true)).toBe(54)
  })

  it('a person’s name takes a second line, and the role is never cut', () => {
    const css = readFileSync(new URL('./people-by-customer.css', import.meta.url), 'utf8')
    expect(css).toMatch(/\.fw-pbc-person > \.fw-pbc-ell \{[^}]*-webkit-line-clamp: 2;/)
    expect(css).toMatch(/\.fw-pbc-person > \.fw-pbc-role \{\s*flex: none;/)
  })
})
