import { afterEach, describe, expect, it, vi } from 'vitest'
import { call } from '../rules-automation/dayparting/_data/api'
import { saveMode } from '../rules-automation/_rules/ruleApi'
import { saveSchedule } from '../rules-automation/budget/_model/save'
import { saveRule } from '../rules-automation/_maker/save'
import { isLost, lostSaid, lostWords, notDone, nothingTitle, refusedLine, saysLost } from './lostWords'
import { serverWords } from './serverWords'

afterEach(() => vi.unstubAllGlobals())
const SAID = { tone: 'warning', title: 'No answer: it may be saved', text: 'Look in the list first, then press again.' }
const net = (f: (method: string, path: string) => Response) => vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => f(init?.method ?? 'GET', String(url)))
const gone = () => { throw new TypeError('Failed to fetch') }

describe('one form of words for a lost answer', () => {
  it('no title says "not created" over it; a clear no keeps its own title and words', () => {
    expect(notDone('Not created', lostWords())).toEqual(SAID); expect(notDone('Not deleted', lostWords('deleted')).title).toBe('No answer: it may be deleted')
    expect(notDone('Not created', 'You have a schedule with this name')).toEqual({ tone: 'danger', title: 'Not created', text: 'You have a schedule with this name' })
    expect(notDone('Not saved', `Night: ${lostWords()} · Day: Not this one`)).toEqual({ tone: 'warning', title: SAID.title, text: 'Night: Look in the list first, then press again. · Day: Not this one' })
    expect([refusedLine('Night', 'is still there.', 'Not this one'), refusedLine('Night', 'is still there.', lostWords('deleted'))]).toEqual(['“Night” is still there. Not this one', `“Night”: ${lostWords('deleted')}`]); expect([0, 500, 502, 409, 200].map((status) => isLost({ status }))).toEqual([true, true, true, false, false])
  })
  it('the older sentences of a lost answer have the same title, and through the words of the server it is not lost', () => {
    expect(notDone('Not saved', 'No answer from Nexus. Look at the limits again before you save once more')).toEqual({ ...SAID, text: 'Look at the limits again before you save once more' }); expect(notDone('Not saved', 'No answer from Nexus')).toEqual(SAID)
    expect(notDone('Not saved', serverWords(null, { status: 502 }))).toMatchObject({ title: SAID.title }); expect(notDone('Not saved', serverWords(lostWords(), { status: 0 }))).toMatchObject({ tone: 'warning', title: SAID.title, text: expect.stringMatching(/^Look in the list first, then press again/) })
  })
  it('🔴 a yes without a clear answer is not one of the refused: it may be on its way', () => {
    expect([lostWords(), 'No answer for this one', 'Refused: Not enough budget', 'Changed since you looked. Nothing was sent'].map(saysLost)).toEqual([true, true, false, false])
    expect(lostSaid(8, 8, true)).toBe('No clear answer came: they may be on their way. Look in the list first, then press again.'); expect(lostSaid(1, 1, false)).toBe('No clear answer came: it may be saved. Look in the list first, then press again.')
    expect(lostSaid(2, 8, true)).toBe('No clear answer came for 2: they may be on their way.')
  })
  it('every write that gets no answer, or only that the server broke, says it; a read may be tried again', async () => {
    for (const f of [gone, () => new Response('<html>', { status: 502 }), () => new Response(JSON.stringify({ error: 'Internal Server Error' }), { status: 500 })]) {
      net(f); expect((await call('POST', 'x', {})).error).toBe(lostWords()); expect((await call('DELETE', 'x')).error).toBe(lostWords('deleted')); expect((await call('GET', 'x')).error).toBe('Nexus did not answer. Try again in a minute.')
    }
    net(() => new Response(JSON.stringify({ error: 'The shop is not connected.' }), { status: 503 })); expect((await call('POST', 'x', {})).error).toBe('The shop is not connected.')
  })
  it('a new budget schedule, a new rule, and a new mode', async () => {
    net(gone); const s = await saveSchedule(call, { id: null, body: {} as never, moves: [] }); expect(notDone('Not created', s.words!)).toEqual(SAID)
    for (const send of [async () => { throw new Error('x') }, async () => ({ ok: false, status: 502, body: null })]) expect((await saveRule(send as never, { kind: 'bid', id: null, body: {}, mode: 'ASK', was: null })).notice).toMatchObject({ kind: 'noAnswer', title: SAID.title, text: SAID.text })
    net((m) => (m === 'GET' ? new Response(JSON.stringify({ rule: { id: 'r', enabled: true, autonomyLevel: 'PROPOSE', actions: [] } })) : gone())); expect(await saveMode('r', 'WATCH')).toMatchObject({ ok: false, lost: true, words: lostWords() })
  })
  it('campaigns that left their old schedule already are named', async () => {
    const s = await saveSchedule(async (_m, path) => (path === 'budget-schedules' ? { ok: false, status: 0, body: null, error: 'x' } : { ok: true, status: 200, body: {}, error: '' }) as never, { id: null, body: {} as never, moves: [{ id: 'o', name: 'Old', n: 1, keep: [], all: [] }] as never })
    expect(notDone('Not created', s.words!)).toEqual({ ...SAID, text: `${SAID.text} The campaigns left “Old” already.` })
  })
  it('🔴 a lost answer never stands under "Nothing was changed"', () => {
    expect([nothingTitle(['“Night”: It changed since']), nothingTitle([`“Night”: ${lostWords()}`]), nothingTitle([])]).toEqual(['Nothing was changed', 'Nobody knows yet if it is done', 'Nothing was changed'])
  })
})
