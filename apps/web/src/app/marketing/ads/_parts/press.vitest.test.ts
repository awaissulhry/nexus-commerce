import { afterEach, describe, expect, it, vi } from 'vitest'
import { byPress, knownPress, newPress, pressIn, queuedIn, saysStopped, sendPress, stopAll, stopPress, STOPPED_WORDS, wasStopped } from './press'

const NOW = Date.parse('2026-05-10T12:00:00Z'), ID = '0b7e3a52-6a0e-4c0c-9f57-2f1f5a1c9d10', UNTIL = '2026-05-10T12:00:18Z'
const asked: Array<{ path: string; method?: string; body: Record<string, unknown> | null }> = []
/** The writes are caught here: nothing leaves the test. */
function server(...answers: Array<[number, unknown] | Error>) {
  let i = 0
  vi.stubGlobal('fetch', vi.fn(async (u: string, init?: RequestInit) => {
    asked.push({ path: String(u).replace(/^.*\/api\//, ''), method: init?.method, body: init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : null })
    const a = answers[Math.min(i++, answers.length - 1)]!
    if (a instanceof Error) throw a
    return new Response(a[1] === null ? '<html>' : JSON.stringify(a[1]), { status: a[0] })
  }))
}
afterEach(() => { asked.length = 0; vi.unstubAllGlobals() })

describe('a press and its answer', () => {
  it('each press has an id of its own and asks for the seconds of a person', () => {
    const a = newPress(), b = newPress()
    expect(a).toEqual({ stopWindow: 'person', pressId: expect.stringMatching(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/) })
    expect(a.pressId).not.toBe(b.pressId)
  })
  it('one time for the whole press, also for a line that names another; without a press the line speaks for itself', () => {
    const press = pressIn({ pressId: ID, stopUntil: UNTIL }, NOW)
    expect(press).toEqual({ pressId: ID, stopped: false, stopAt: NOW + 18_000 })
    expect(queuedIn(press, { outboundQueueId: 'q1', stopUntil: '2026-05-10T12:00:03Z' }, NOW)).toEqual({ queueId: 'q1', pressId: ID, stopAt: NOW + 18_000 })
    expect(queuedIn(null, { outboundQueueId: 'q1', stopUntil: UNTIL }, NOW)).toEqual({ queueId: 'q1', stopAt: NOW + 18_000 })
    expect([pressIn({ ok: true }), pressIn(null), queuedIn(press, { outboundQueueId: null }), queuedIn(null, { outboundQueueId: 'q1' })]).toEqual([null, null, null, null])
  })
  it('stopped while it was still being sent: nothing of it can be stopped any more', () => {
    const press = pressIn({ pressId: ID, stopped: true, stopUntil: null }, NOW)
    expect(press).toEqual({ pressId: ID, stopped: true, why: STOPPED_WORDS })
    expect(queuedIn(press, { outboundQueueId: 'q1', stopUntil: UNTIL }, NOW)).toBeNull()
  })
  it('stopped by Nexus is not "stopped by you": says who and why, and that it can be sent again', () => {
    const said = { pressId: ID, stopped: true, stoppedBy: 'nexus', stopUntil: null, stoppedWhy: 'not sent: Nexus heard nothing of this for minutes while it was being sent, so Nexus stopped it. Send it again' }
    const words = 'Nexus stopped it: it heard nothing of this for minutes while it was being sent. Nothing was sent. Send it again'
    expect(pressIn(said, NOW)).toEqual({ pressId: ID, stopped: true, why: words })
    expect(pressIn({ ...said, stoppedWhy: undefined }, NOW)?.why).toBe('Nexus stopped it. Nothing was sent')
    expect(pressIn({ ...said, stoppedBy: 'person', stoppedWhy: undefined }, NOW)?.why).toBe(STOPPED_WORDS)
    expect([words, STOPPED_WORDS, 'Refused', undefined].map(saysStopped)).toEqual([true, true, false, false])
    const press = pressIn(said, NOW)
    expect([wasStopped(press, { ok: true, queued: true }), wasStopped(press, { ok: false, queued: false, error: said.stoppedWhy }), wasStopped(press, { ok: false, queued: false, error: 'The limit of the business' }), wasStopped(press, { ok: true, queued: false }), wasStopped(null, { ok: true, queued: true })]).toEqual([true, true, false, false, false])
  })
  it('a stop that was there before its press: the press hears of it, and nothing was begun', () => {
    expect(knownPress(409, { ok: false, error: 'press_stopped', message: 'You stopped this before it was sent, so nothing was changed.', pressId: ID, stopped: true, stoppedBy: 'person', stopUntil: null })).toEqual({ ok: false, lines: 0, words: STOPPED_WORDS })
  })
  it('the server had it already: says what became of it, and it can still be stopped', () => {
    const used = (press: object | null) => knownPress(409, { ok: false, error: 'press_id_used', message: 'Nothing was done again.', press }, NOW)
    expect(used({ pressId: ID, open: false, stopped: false, lines: 2, stopUntil: UNTIL })).toEqual({ ok: true, lines: 2, words: 'Nexus got it the first time. Nothing was sent twice', queue: { queueId: ID, pressId: ID, stopAt: NOW + 18_000 } })
    expect(used({ pressId: ID, open: true, stopped: false, lines: 0, stopUntil: null })).toEqual({ ok: true, lines: 0, words: 'It is being sent now', queue: { queueId: ID, pressId: ID, stopAt: NOW + 20_000 } })
    expect(used({ pressId: ID, open: false, stopped: true, lines: 0, stopUntil: null })).toEqual({ ok: false, lines: 0, words: STOPPED_WORDS })
    expect(used({ pressId: ID, open: false, stopped: false, lines: 0, stopUntil: null })).toEqual({ ok: true, lines: 0, words: 'Nexus got it the first time. Nothing was sent twice' })
    expect(used(null)).toEqual({ ok: false, lines: 0, words: 'Nothing was done again.' })
    expect(knownPress(409, { error: 'one_has_left' })).toBeNull()
  })
  it('a lost answer is asked for once more with the same id, never as a new press', async () => {
    const press = newPress()
    server(new Error('offline'), [409, { error: 'press_id_used', press: { pressId: press.pressId, open: true, stopped: false, lines: 1, stopUntil: null } }])
    expect((await sendPress('/api/x', { a: 1 }, press)).known?.words).toBe('It is being sent now')
    expect(asked.map((x) => x.body)).toEqual([{ a: 1, ...press }, { a: 1, ...press }])
    asked.length = 0; server([504, null], [200, { ok: true }])
    expect(await sendPress('/api/x', {}, press)).toEqual({ status: 200, body: { ok: true }, known: null })
    expect(asked).toHaveLength(2)
    asked.length = 0; server([503, { error: 'not_saved' }])
    expect((await sendPress('/api/x', {}, press)).status).toBe(503)
    expect(asked).toHaveLength(1)
    server(new Error('offline')); await expect(sendPress('/api/x', {}, press)).rejects.toThrow('offline')
  })
})

describe('Stop', () => {
  const q = (queueId: string, pressId?: string) => ({ queueId, stopAt: NOW, ...(pressId ? { pressId } : {}) })
  it('one request for one press, a word for each of its lines; a press with no line yet is stopped too', async () => {
    server([200, { ok: true, count: 0, stopped: [] }])
    const out = await stopAll([q('a', ID), q('queue:b', ID), q('c', ID)])
    expect(asked).toEqual([{ path: 'advertising/mutations/stop', method: 'POST', body: { pressId: ID } }])
    expect([...out.keys()].sort()).toEqual(['a', 'c', 'queue:b'])
    expect([...out.values()].every((x) => x.ok && x.words === STOPPED_WORDS)).toBe(true)
  })
  it('all or nothing: the line that left says so, and the others say why they were not stopped', async () => {
    server([409, { ok: false, error: 'one_has_left', tooLate: [{ outboundQueueId: 'b', alreadySent: true, reason: 'Already sent: Amazon has it. Take it back instead.' }] }])
    const out = await stopAll([q('queue:a', ID), q('queue:b', ID)])
    expect(out.get('queue:b')).toEqual({ ok: false, sent: true, words: 'Already sent: Amazon has it. Take it back instead.' })
    expect(out.get('queue:a')).toMatchObject({ ok: false, words: expect.stringMatching(/another one left first/) })
  })
  it('each refusal in words: the server\'s own first', async () => {
    const say = async (status: number, body: object) => { server([status, { ok: false, ...body }]); const { words, again } = await stopPress(ID); return [words, !!again] }
    expect(await say(409, { error: 'newer_change', message: 'You changed this bid again after it.' })).toEqual(['You changed this bid again after it.', false])
    expect(await say(409, { error: 'nothing_to_stop' })).toEqual(['Nothing of it waits any more.', false])
    expect(await say(403, { error: 'not_yours', message: 'Somebody else made it.' })).toEqual(['Somebody else made it.', false])
    expect(await say(404, { error: 'not_found' })).toEqual(['Nothing was stopped: Nexus does not know this change.', false])
    expect(await say(409, { error: 'one_has_left', tooLate: ['a', 'b'].map((outboundQueueId) => ({ outboundQueueId, alreadySent: true, reason: 'Already sent.' })) })).toEqual(['Nothing was stopped: 2 of them left already. Take them back instead.', false])
    // Nothing was decided: the button stays.
    expect(await say(503, { error: 'not_saved', message: 'Nexus could not save the stop. Try again.' })).toEqual(['Nexus could not save the stop. Try again.', true])
    server(new Error('offline')); expect(await stopPress(ID)).toEqual({ ok: false, sent: false, again: true, words: 'Not stopped: no answer from Nexus. Press Stop again', lines: {} })
  })
  it('a stop that is there before its press asks again until the press is known, and says "stopped" only then', async () => {
    const press = newPress(); let answer!: (r: Response) => void, stops = 0
    vi.stubGlobal('fetch', vi.fn((u: string) => (/mutations\/stop$/.test(String(u))
      ? Promise.resolve(new Response(JSON.stringify(++stops < 3 ? { ok: false, error: 'not_found' } : { ok: true, count: 0 }), { status: stops < 3 ? 404 : 200 }))
      : new Promise<Response>((r) => { answer = r }))))
    const sent = sendPress('/api/x', {}, press)
    expect(await stopPress(press.pressId, 1)).toEqual({ ok: true, sent: false, words: STOPPED_WORDS, lines: {} }); expect(stops).toBe(3)
    answer(new Response(JSON.stringify({ ok: true, pressId: press.pressId, stopped: true, stopUntil: null }), { status: 200 }))
    expect(pressIn((await sent).body)?.stopped).toBe(true)
    // Its answer is there: a 404 is a refusal, said once.
    stops = 0; expect(await stopPress(press.pressId, 1)).toMatchObject({ ok: false, words: expect.stringContaining('does not know') }); expect(stops).toBe(1)
  })
  it('a change that no press holds is stopped alone', async () => {
    const alone = vi.fn(async () => ({ ok: true, sent: false, words: 'x' }))
    server([200, { ok: true }])
    const out = await stopAll([q('own:1'), q('p', ID)], alone)
    expect(alone.mock.calls).toEqual([['own:1']]); expect(asked).toHaveLength(1); expect(out.size).toBe(2)
  })
  it('the lines of one press stand once, with all that hangs on them', () => {
    const list = [{ ...q('queue:a', ID), rows: ['1'] }, { ...q('own:x'), rows: ['2'] }, { ...q('queue:b', ID), rows: ['3'] }]
    expect(byPress(list, (a, b) => ({ ...a, rows: [...a.rows, ...b.rows] }))).toEqual([{ queueId: `press:${ID}`, pressId: ID, stopAt: NOW, rows: ['1', '3'] }, { queueId: 'own:x', stopAt: NOW, rows: ['2'] }])
  })
})
