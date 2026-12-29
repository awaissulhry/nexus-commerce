import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { WordLists } from '../../../../lib/i18n/lists'
import { I18nProvider } from '../../../../lib/i18n/provider'
import { OfficeSessionProvider } from '../../../../lib/session/context'
import type { OfficeSession } from '../../../../lib/session/session'
import type { Call } from '../api'
import { phonesLineOf, type CallPhone } from '../phones/model'
import { HurtScreen } from './HurtScreen'
import { elapsedOf, hurtAlarmOf, nextTurn } from './model'

const page = vi.hoisted(() => ({ inserted: [] as (() => unknown)[] }))
vi.mock('next/navigation', () => ({ useServerInsertedHTML: (line: () => unknown) => void page.inserted.push(line), useRouter: () => ({ push: () => undefined }), usePathname: () => '/w/SEED/home/today' }))

/** The alarm on an open office page, and the line of the phones that ring. Every name is made up. */

const T = Date.parse('2026-12-22T10:00:00.000Z')
const at = (seconds: number) => new Date(T + seconds * 1000)
const call = (over: { id?: string; code?: string; status?: string; sent?: number; coming?: number | null; here?: boolean; rung?: number; old?: boolean; rings?: boolean; noPhone?: boolean } = {}) =>
  ({ id: over.id ?? 'c1', open: !['SOLVED', 'CANCELLED'].includes(over.status ?? 'SENT'), status: over.status ?? 'SENT', type: { code: over.code ?? 'SAFETY' }, sentAt: at(over.sent ?? 0).toISOString(), old: over.old ?? false, ring: { count: over.rung ?? 0, comingAt: over.coming == null ? null : at(over.coming).toISOString(), here: over.here ?? false, rings: over.rings ?? false, noPhone: over.noPhone ?? false } }) as unknown as Call
const none = new Set<string>()

describe('a person is hurt and nobody answers', () => {
  it('stands over the page after half a minute, not before, and never for another kind of call', () => {
    expect(hurtAlarmOf([call()], none, at(10))).toEqual({ alarm: null, lines: [], lookAt: T + 30_000 })
    expect(hurtAlarmOf([call()], none, at(31)).alarm).toMatchObject({ call: { id: 'c1' }, nobodyThere: false })
    expect(hurtAlarmOf([call({ code: 'MACHINE' })], none, at(300)).alarm).toBeNull()
  })

  it('no phone of the floor has the call: it stands there at once, also when the clock of this machine is behind; a phone takes it: it waits like every other', () => {
    for (const seconds of [0, 1, -20]) expect(hurtAlarmOf([call({ noPhone: true })], none, at(seconds)).alarm, String(seconds)).toMatchObject({ call: { id: 'c1' }, nobodyThere: false })
    expect(hurtAlarmOf([call({ noPhone: false })], none, at(10))).toEqual({ alarm: null, lines: [], lookAt: T + 30_000 })
    // Somebody comes: the phones are not asked any more.
    expect(hurtAlarmOf([call({ status: 'ON_THE_WAY', coming: 5, noPhone: true })], none, at(10)).alarm).toBeNull()
    expect(hurtAlarmOf([call({ code: 'MACHINE', noPhone: true })], none, at(10)).alarm).toBeNull()
    // Put aside by this person it stays a line.
    const first = hurtAlarmOf([call({ noPhone: true })], none, at(1)).alarm!
    expect(hurtAlarmOf([call({ noPhone: true })], new Set([first.key]), at(2))).toMatchObject({ alarm: null, lines: [{ key: first.key }] })
  })

  it('goes when somebody comes, and is back when nobody is there two minutes later', () => {
    const coming = call({ status: 'ON_THE_WAY', coming: 40 })
    expect(hurtAlarmOf([coming], none, at(60))).toEqual({ alarm: null, lines: [], lookAt: T + 160_000 })
    expect(hurtAlarmOf([coming], none, at(161)).alarm).toMatchObject({ nobodyThere: true })
    expect(hurtAlarmOf([call({ status: 'ON_THE_WAY', coming: 40, here: true })], none, at(400))).toEqual({ alarm: null, lines: [], lookAt: null })
    expect(hurtAlarmOf([call({ status: 'SOLVED', coming: 40 })], none, at(400)).alarm).toBeNull()
  })

  it('closed here it stays closed until everybody is called anew; the longest waiting comes first; an old one is only in the list', () => {
    const first = hurtAlarmOf([call()], none, at(31)).alarm!
    expect(hurtAlarmOf([call()], new Set([first.key]), at(60)).alarm).toBeNull()
    expect(hurtAlarmOf([call({ status: 'ON_THE_WAY', coming: 70 })], new Set([first.key]), at(200)).alarm).not.toBeNull()
    expect(hurtAlarmOf([call({ id: 'new', sent: 20 }), call({ id: 'old' })], none, at(60)).alarm!.call.id).toBe('old')
    expect(hurtAlarmOf([call({ rung: 1 })], new Set([first.key]), at(125)).alarm).not.toBeNull()
    expect(hurtAlarmOf([call({ old: true })], none, at(2_000)).alarm).toBeNull()
    // Phones still ring for it: then the page says it too, however long it is.
    expect(hurtAlarmOf([call({ old: true, rings: true })], none, at(2_700)).alarm).not.toBeNull()
  })

  it('says that it is another call when a second one takes the page at once, and only then', () => {
    const first = nextTurn(null, 'c1')
    expect(first).toEqual({ id: 'c1', another: false })
    // The same one, second after second and when nobody is there.
    expect(nextTurn(first, 'c1')).toBe(first)
    const second = nextTurn(first, 'c2')
    expect(second).toEqual({ id: 'c2', another: true })
    expect(nextTurn(second, 'c2')).toBe(second)
    // The page was gone between them: a new one is just a call.
    expect(nextTurn(nextTurn(second, null), 'c3')).toEqual({ id: 'c3', another: false })
  })

  it('counts the time in minutes and seconds', () => {
    expect(elapsedOf(at(0).toISOString(), at(65).getTime())).toBe('1:05')
    expect(elapsedOf(at(10).toISOString(), at(0).getTime())).toBe('0:00')
  })
})

it('the phones: only those of people who are called count; the broken ones are named first', () => {
  const phone = (person: string, readiness: CallPhone['readiness'], called = true): CallPhone => ({ deviceId: person, deviceName: `${person} phone`, person, called, readiness })
  const line = phonesLineOf({ ready: true, sites: [{ site: { id: 's', code: 'S', name: 'Seed' }, phones: [phone('A', 'READY'), phone('B', 'BLOCKED'), phone('C', 'NEVER'), phone('D', 'NOT_SEEN'), phone('E', 'OFF'), phone('F', 'NEVER', false)], withoutPhone: 2, ringNow: 1 }] })
  expect(line).toMatchObject({ count: 5, broken: 4, names: ['B', 'C', 'D'], more: 1, withoutPhone: 2, ringNow: 1 })
  expect(line.phones.map((one) => one.person)).toEqual(['B', 'C', 'D', 'E', 'A', 'F'])
})

it('its words are part of every page of who is called, before anything happened: the alarm never waits for the network', () => {
  const session = { user: { id: 'u1', displayName: 'Made-up', email: 'a@example.com', locale: 'en' }, company: { id: 'c', code: 'SEED', name: 'Seed' }, companies: [], sites: [], permissions: ['production.calls.answer', 'production.calls.view'] } as unknown as OfficeSession
  const html = renderToStaticMarkup(createElement(WordLists, { version: 'v', children: createElement(I18nProvider, { locale: 'en', messages: {} }, createElement(OfficeSessionProvider, { session }, createElement(HurtScreen))) }))
  expect(html).toBe('')
  // The line of the page that asks for its lists; the page can be pressed when they are here (lib/i18n/lists.tsx).
  const asks = page.inserted.map((line) => renderToStaticMarkup(line() as ReactElement)).join('')
  expect(asks).toContain('"en/office-hurt-alarm"')
})
