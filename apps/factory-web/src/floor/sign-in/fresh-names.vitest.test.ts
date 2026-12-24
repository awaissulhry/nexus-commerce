import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import type { ApiClient } from '../../lib/api/client'
import type { DeviceInfo } from '../api'
import { looksAgainAfter, mayPickName, NAMES_LOOK_MS, namesMoved, readNames } from './fresh-names'
import { afterOwnPerson } from './own-person'

/** The names of a tablet that was connected before the people were added. Made-up people. */
const device = (names: string[]): DeviceInfo => ({
  device: { id: 'd', name: 'Tablet 1', kind: 'TABLET', station: null },
  site: { id: 's', code: 'A1', name: 'Seed plant' },
  defaultLocale: 'it',
  signIn: { badgeOnly: false },
  operatorSignedIn: false,
  roster: names.map((name) => ({ id: name, displayName: name, locale: 'it' })),
}) as unknown as DeviceInfo
const api = (answer: () => Promise<unknown>) => ({ get: answer }) as unknown as ApiClient

describe('the names come by themselves', () => {
  it('every few seconds while nobody is there to pick, with the page open and a network; a list that stands is never moved under the finger', () => {
    expect(looksAgainAfter({ names: true, people: 0, online: true })).toBe(NAMES_LOOK_MS)
    expect([looksAgainAfter({ names: true, people: 1, online: true }), looksAgainAfter({ names: false, people: 0, online: true }), looksAgainAfter({ names: true, people: 0, online: false })]).toEqual([null, null, null])
    expect(NAMES_LOOK_MS).toBeLessThanOrEqual(10_000)
  })
  it('a new name is taken; the same answer again draws nothing; an answer that did not come, or a tablet that is none any more, changes nothing', async () => {
    const take = vi.fn()
    await readNames(api(async () => device(['Ada Seed'])), device([]), take)
    expect(take.mock.calls.map(([next]) => (next as DeviceInfo).roster.map((one) => one.displayName))).toEqual([['Ada Seed']])
    take.mockClear()
    await readNames(api(async () => device(['Ada Seed'])), device(['Ada Seed']), take)
    await readNames(api(async () => Promise.reject(new Error('no answer'))), device([]), take)
    await readNames(api(async () => ({ device: null, words: 'no device' })), device([]), take)
    expect(take).not.toHaveBeenCalled()
  })
  it('the sign-in page reads them when it opens, and again when the names are opened', () => {
    const page = readFileSync(new URL('./SignIn.tsx', import.meta.url), 'utf8')
    expect(page).toMatch(/useFreshNames\(\{\s*api: store\.api,\s*device,\s*names: step\.kind === 'names',\s*online: store\.online,\s*take: \(next\) => \{\s*if \(namesMoved\(device, next\)\) movedAt\.current = Date\.now\(\)\s*store\.setDevice\(next\)/)
    expect(page).toMatch(/case 'name': \{\s*if \(!mayPickName\(movedAt\.current, Date\.now\(\)\)\) return/)
  })
  it('a list that moved takes no press for a moment: the finger was on its way to another name', () => {
    expect([namesMoved(device(['Ada']), device(['Ada'])), namesMoved(device(['Ada']), device(['Abe', 'Ada'])), namesMoved(null, device([]))]).toEqual([false, true, false])
    expect([mayPickName(1_000, 1_599), mayPickName(1_000, 1_600)]).toEqual([false, true])
  })
})

describe('a person\'s own phone that the office gave to somebody else', () => {
  const ali = { id: 'ali', name: 'Ali Seed' }
  const bilal = { id: 'bilal', name: 'Bilal Seed' }
  it('two answers, two people: the new one is greeted, and their PIN goes out with their own name', () => {
    expect(afterOwnPerson(ali.id, bilal, { kind: 'pin', workerId: ali.id })).toBe('greet')
    expect(afterOwnPerson(ali.id, ali, { kind: 'pin', workerId: ali.id })).toBeNull()
  })
  it('nobody\'s now: back to the badge; somebody\'s now, with nothing scanned: greeted', () => {
    expect(afterOwnPerson(ali.id, null, { kind: 'pin', workerId: ali.id })).toBe('badge')
    expect(afterOwnPerson(null, bilal, { kind: 'badge' })).toBe('greet')
  })
  it('who is in the middle of a badge, or chooses a PIN, is not thrown back', () => {
    expect([afterOwnPerson(null, bilal, { kind: 'badge', badgeCode: 'B1' }), afterOwnPerson(null, bilal, { kind: 'pin', badgeCode: 'B1' }), afterOwnPerson(null, bilal, { kind: 'change' }), afterOwnPerson(ali.id, null, { kind: 'change' })]).toEqual([null, null, null, null])
  })
  it('the page begins again with the new person, and the pad keeps no digit of the one before', () => {
    const page = readFileSync(new URL('./SignIn.tsx', import.meta.url), 'utf8')
    expect(page).toContain('if (does !== null) startAgain()')
    expect(page).toMatch(/const startAgain = \(\) => \{\s*begun\.current \+= 1\s*turns\.current\.begin\(\)\s*setBusy\(false\)\s*held\.current = owner \? \{ workerId: owner\.id, name: owner\.name \} : \{\}\s*heldJoin\.current = null/)
    expect(page).toMatch(/setStep\(owner \? \{ kind: 'pin', forName: owner\.name \} : \{ kind: 'badge' \}\)\s*\}/)
    expect(readFileSync(new URL('./view/SignInView.tsx', import.meta.url), 'utf8')).toContain("key={own ? `own-${own}` : 'sign-in'}")
  })
})

it('a sign-in that ends on the page itself (a new PIN was asked, and nobody chose it): the next person finds the page as at its start, and nothing of the last one is held', () => {
  const page = readFileSync(new URL('./SignIn.tsx', import.meta.url), 'utf8')
  expect(page).toMatch(/const wasIn = useRef\(me !== null\)\s*useEffect\(\(\) => \{\s*if \(wasIn\.current && !me\) startAgain\(\)\s*wasIn\.current = me !== null\s*\}, \[me\]\)/)
  // An answer that was on its way then is for nobody: it never brings the last one's step back. Only a yes to a sign-in is taken.
  const body = (from: string) => page.slice(page.indexOf(from), page.indexOf(from) + 420)
  expect(body('await changePin(')).toMatch(/if \(isLate\(\)\) return\s*setBusy\(false\)/)
  expect(body('await chooseFirstPin(')).toMatch(/if \(isLate\(\)\) return\s*setBusy\(false\)/)
  expect(body('await signIn(store.api, credentials, route)')).toMatch(/if \(isLate\(\) && !answer\.ok\) return\s*setBusy\(false\)/)
  expect(body("await signIn(store.api, credentials, 'crew-join', override)")).toMatch(/heldJoin\.current = null\s*if \(isLate\(\) && !answer\.ok\) return\s*held\.current = \{\}/)
  expect(page.match(/const isLate = watchLate\(\)\s*const answer = await /g)).toHaveLength(4)
  // Before the page follows the owner of a phone: both may happen in one answer.
  expect(page.indexOf('const wasIn = useRef')).toBeLessThan(page.indexOf('const ownerWas = useRef'))
})
