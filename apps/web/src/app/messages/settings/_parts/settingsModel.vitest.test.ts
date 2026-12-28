import { describe, expect, it } from 'vitest'
import type { SourceView } from '@nexus/shared/messages'
import { GOAL_ROWS, goalChoices, OWNER_GROUPS, ownerOf, readLine, shownGroups, showsSteps, stateOf, summaryOf, testable, waits, withOwner } from './settingsModel'

const NOW = new Date('2027-01-07T12:00:00Z')
const step = (id: string, done: boolean) => ({ id, words: id, copy: null, done, by: 'PERSON' as const })
const source = (over: Partial<SourceView> = {}): SourceView => ({
  id: 's', kind: 'EBAY_API', connectionId: 'c', label: 'Main', markets: [], address: null, sendingAddress: null, isOn: true, lastInAt: null, lastReadAt: '2027-01-07T08:05:00Z',
  health: { id: 's', name: 'Main', tone: 'success', words: 'last read 3 min ago', steps: [] }, channel: 'EBAY', read: { words: 'Every 5 minutes', detail: 'Last read 3 min ago', live: false }, steps: [], why: null, action: { kind: 'TEST', words: 'Test', url: null, held: null }, ...over,
})
const health = (tone: SourceView['health']['tone'], words: string) => ({ id: 's', name: 'Main', tone, words, steps: [] })

describe('the state of an account', () => {
  it.each([
    ['works', source(), 'Works', 'success'],
    ['Etsy', source({ health: health('locked', 'Read only, last mail 1 h ago') }), 'Read only', 'locked'],
    ['three steps', source({ health: health('neutral', 'No mail yet'), steps: [step('a', false), step('b', false), step('c', false)] }), '3 steps open', 'warning'],
    ['one step', source({ health: health('success', 'x'), steps: [step('a', false), step('b', true)] }), '1 step open', 'warning'],
    ['refused, with steps open: the refusal speaks', source({ health: health('danger', 'Answer refused 18 min ago'), steps: [step('a', false)] }), 'Answer refused 18 min ago', 'danger'],
    ['silent', source({ health: health('warning', 'Silent: last mail 3 days ago') }), 'Silent: last mail 3 days ago', 'warning'],
    ['not set up', source({ health: health('neutral', 'Not set up yet'), action: { kind: 'SETUP', words: 'Set up', url: null, held: null } }), 'Not set up yet', 'warning'],
    ['switched off', source({ isOn: false, health: health('neutral', 'Switched off'), steps: [step('a', false)] }), 'Switched off', 'neutral'],
    ['reading is off at the server', source({ health: health('neutral', 'Reading is switched off') }), 'Reading is switched off', 'neutral'],
  ])('%s', (_name, given, words, tone) => expect(stateOf(given)).toEqual({ words, tone }))

  it('counts what works and what needs a person', () => {
    const open = source({ steps: [step('a', false)] })
    expect(summaryOf([source(), source({ health: health('locked', 'x') }), open])).toBe('2 of 3 accounts work. 1 needs you.')
    expect(summaryOf([source()])).toBe('1 of 1 account works.')
    expect(summaryOf([open, open])).toBe('0 of 2 accounts work. 2 need you.')
  })

  it('says the time on the shop’s clock, and keeps the server’s words when there is none', () => {
    expect(readLine(source(), NOW)).toBe('Last read 09:05')
    expect(readLine(source({ address: 'a@in.example.test', lastInAt: '2027-01-07T07:47:00Z', read: { words: 'By e-mail', detail: 'x', live: false } }), NOW)).toBe('Last mail 08:47')
    expect(readLine(source({ read: { words: 'Live', detail: 'eBay tells us at once', live: true } }), NOW)).toBe('eBay tells us at once')
    expect(readLine(source({ read: { words: 'Not yet', detail: 'The right to read is missing', live: false } }), NOW)).toBe('The right to read is missing')
    expect(readLine(source({ address: 'a@in.example.test', read: { words: 'Not yet', detail: 'No mail came in', live: false } }), NOW)).toBe('No mail came in')
  })

  it('the steps stand open while something is to do, wrong or waited for', () => {
    expect([showsSteps(source()), showsSteps(source({ steps: [step('a', false)] })), showsSteps(source({ why: 'x' })), showsSteps(source({ why: 'x', isOn: false }))]).toEqual([false, true, true, false])
    const mail = source({ address: 'a@in.example.test', testAskedAt: '2027-01-07T11:00:00Z' })
    expect([waits(mail), waits({ ...mail, testOkAt: '2027-01-07T11:05:00Z' }), showsSteps(mail)]).toEqual([true, false, true])
  })

  it('"Test all" asks only accounts whose Test may be pressed', () => {
    expect(testable([source(), source({ action: null }), source({ action: { kind: 'TEST', words: 'Test', url: null, held: 'off' } }), source({ action: { kind: 'CONNECT', words: 'x', url: null, held: null } })])).toHaveLength(1)
  })
})

describe('reply time and who answers', () => {
  it('a channel with a limit offers nothing longer; a saved other number stays in the list', () => {
    expect(goalChoices(GOAL_ROWS[0], 24).map((c) => c.value)).toEqual(['4', '12', '20', '24'])
    expect(goalChoices(GOAL_ROWS[1], 36).map((c) => c.value)).toEqual(['4', '12', '20', '24', '36', '48'])
  })
  it('a group gives all its topics to one person, and back to nobody', () => {
    const [all, problem, invoice] = OWNER_GROUPS
    const owners = withOwner(withOwner([], problem, 'sara'), all, 'me')
    expect(owners).toEqual([{ topic: 'PROBLEM', userId: 'sara' }, { topic: 'RETURN', userId: 'sara' }, { topic: 'ALL', userId: 'me' }])
    expect([ownerOf(owners, problem), ownerOf(owners, invoice)]).toEqual(['sara', null])
    expect(withOwner(owners, problem, null)).toEqual([{ topic: 'ALL', userId: 'me' }])
    expect(shownGroups([], new Set(['invoice'])).map((g) => g.id)).toEqual(['all', 'invoice'])
  })
})
