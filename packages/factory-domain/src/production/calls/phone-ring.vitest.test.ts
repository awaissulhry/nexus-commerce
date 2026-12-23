import { describe, expect, it } from 'vitest'
import { claimedUntil, lockPlaceOf, lockWordsOf, isUnanswered, lostRingAgainAt, nextRingAt, nextRoundAt, officeHoursOf, officeIsQuiet, phoneIsDue, phoneReadiness, rangOf, RING, ringKindOf, ringsAll, ringsNow, ringState, tellsQuiet, type AlarmFacts, type RingCallFacts } from './phone-ring'
import { isOldCall, LIFE_MS, RING_EVERY_MS, RING_LATER_MS, SHIFT_MS } from './ring'

/** How a call for help rings on a phone that sleeps: when, how often, until when, and the words of the lock screen. */

const T = Date.parse('2026-12-22T10:00:00.000Z')
const at = (seconds: number) => new Date(T + seconds * 1000)
const call = (code: string, over: Partial<RingCallFacts> = {}): RingCallFacts => ({ code, status: 'SENT', pressedAt: at(0), arrivedAt: at(0), escalatedAt: null, rungAt: null, comers: [], replaced: false, old: false, ...over })
const comes = (coming: number, here: number | null = null) => ({ comingAt: at(coming), hereAt: here === null ? null : at(here) })
const rang = (over: Partial<AlarmFacts> = {}): AlarmFacts => ({ rounds: 1, startedAt: at(1), lastRoundAt: at(1), nextRoundAt: at(11), endedAt: null, ...over })

describe('does it ring at this moment', () => {
  it('the first time at once; the same moment asked again is no second ring; then when its next ring is due', () => {
    expect(ringsNow(call('SAFETY'), null, at(1))).toBe(true)
    expect(ringsNow(call('SAFETY'), rang(), at(2))).toBe(false)
    expect(ringsNow(call('SAFETY'), rang(), at(11))).toBe(true)
    expect(ringsNow(call('MACHINE'), rang({ nextRoundAt: null }), at(5_000))).toBe(false)
  })
  it('a new press, a silence that is over, and nobody came in its minutes ring once more', () => {
    expect(ringsNow(call('SAFETY', { pressedAt: at(100) }), rang({ nextRoundAt: null }), at(101))).toBe(true)
    expect(ringsNow(call('SAFETY'), rang({ endedAt: at(20), nextRoundAt: null }), at(30))).toBe(true)
    expect(ringsNow(call('MACHINE', { escalatedAt: at(600) }), rang({ nextRoundAt: null }), at(601))).toBe(true)
    expect(ringsNow(call('MACHINE', { escalatedAt: at(600) }), rang({ lastRoundAt: at(601), nextRoundAt: null }), at(700))).toBe(false)
  })
  it('while somebody comes it rings only each time everybody is called anew, once; closed it never rings', () => {
    const coming = { status: 'SEEN', comers: [comes(20)] }
    expect(ringsNow(call('SAFETY', coming), rang(), at(60))).toBe(false)
    expect(ringsNow(call('SAFETY', { ...coming, rungAt: at(140) }), rang({ endedAt: at(20), nextRoundAt: null }), at(141))).toBe(true)
    expect(ringsNow(call('SAFETY', { ...coming, rungAt: at(140) }), rang({ rounds: 2, lastRoundAt: at(141), endedAt: at(141), nextRoundAt: null }), at(200))).toBe(false)
    // Somebody said "I am here", and the person presses again all the same: "here" counts no more (calls/ring hereSince), so it rings.
    expect(ringsNow(call('SAFETY', { status: 'SEEN', comers: [comes(20)], pressedAt: at(90), rungAt: at(90) }), rang({ endedAt: at(20), nextRoundAt: null }), at(91))).toBe(true)
    // It rang anew, and somebody is there before the clock looks.
    expect(ringsNow(call('SAFETY', { status: 'SEEN', comers: [comes(20, 142)], rungAt: at(140) }), rang({ endedAt: at(20), nextRoundAt: null }), at(145))).toBe(false)
    // The last one cannot come: from the start.
    expect(ringsNow(call('SAFETY', { status: 'SEEN', rungAt: at(50) }), rang({ endedAt: at(20), nextRoundAt: null }), at(51))).toBe(true)
    for (const status of ['SOLVED', 'CANCELLED']) expect(ringsNow(call('SAFETY', { status, rungAt: at(140) }), rang(), at(141))).toBe(false)
  })
  it('a question waits on the screen until nobody took it in its minutes; a call that is old by now never starts to ring', () => {
    expect(ringKindOf('ASK_LOGO')).toBe('QUIET')
    expect(ringsNow(call('ASK_LOGO'), null, at(1))).toBe(false)
    expect(ringsNow(call('ASK_LOGO', { escalatedAt: at(600) }), null, at(601))).toBe(true)
    expect(ringsNow(call('SAFETY'), null, at(601))).toBe(false)
  })
})

describe('each phone has its own turn', () => {
  const hurt = call('SAFETY')
  const gap = (from: number, to: Date | null) => (to === null ? null : (to.getTime() - at(from).getTime()) / 1000)
  const took = (seconds: number) => ({ outcome: 'SENT' as const, lastSentAt: at(seconds) })
  const lost = { outcome: 'FAILED' as const, lastSentAt: null }
  const tried = (outcome: 'SENT' | 'FAILED' | 'GONE', status: number, seconds = 100) => ({ outcome, status, at: at(seconds) })
  const round = (over: object = {}) => ({ kind: 'HURT' as const, startedAt: at(0), call: hurt, lost: false, lastRoundAt: null, rhythm: true, ...over })

  it('one that did not take it is tried again after 5 seconds, then 10, then every 20 (half a beat of the clock early), whatever the rhythm is', () => {
    const again = (code: string, before: { msAgo: number } | null, now = 100) => gap(now, lostRingAgainAt(ringKindOf(code), call(code), before, at(now)))
    expect([again('SAFETY', null), again('SAFETY', { msAgo: 5_000 }), again('SAFETY', { msAgo: 10_000 }), again('SAFETY', { msAgo: 20_000 })]).toEqual([2.5, 7.5, 17.5, 17.5])
    expect(again('MACHINE', null)).toBe(2.5)
    // A person hurt until a shift after they called, every other kind for ten minutes, also after nobody came in its minutes.
    expect([again('SAFETY', null, SHIFT_MS / 1000 - 10), again('SAFETY', null, SHIFT_MS / 1000), again('MACHINE', null, 601)]).toEqual([2.5, null, null])
    expect(gap(1_000, lostRingAgainAt('ONCE', call('MACHINE', { escalatedAt: at(900) }), null, at(1_000)))).toBe(2.5)
  })

  it('claimed and never written down (the server broke on its way): it goes again within 20 seconds, never only in two or ten minutes', () => {
    expect(gap(5_000, claimedUntil('HURT', hurt, at(5_000)))).toBe(17.5)
    expect(claimedUntil('QUIET', hurt, at(1))).toBeNull()
  })

  it('the alarm looks again when the first phone is due: the one that failed soon, those that took it in their rhythm', () => {
    const slow = { startedAt: at(-1_000) }
    expect(gap(100, nextRoundAt(round(slow), [{ line: null, tried: tried('SENT', 201) }], at(100)))).toBe(117.5)
    expect(gap(100, nextRoundAt(round(slow), [{ line: null, tried: tried('SENT', 201) }, { line: null, tried: tried('FAILED', 503) }], at(100)))).toBe(2.5)
    // It was not the turn of the first one: it keeps its own.
    expect(gap(100, nextRoundAt(round({ ...slow, lastRoundAt: at(95) }), [{ line: took(95), tried: null }, { line: lost, tried: tried('FAILED', 0) }], at(100)))).toBe(7.5)
    expect(gap(100, nextRoundAt(round({ ...slow, lastRoundAt: at(80) }), [{ line: took(-15), tried: null }, { line: lost, tried: tried('FAILED', 0) }], at(100)))).toBe(2.5)
  })

  it('an answer that stays (no such phone, not allowed) has the rhythm of the others, unless nobody has the call; a call of another kind that all took is over', () => {
    const slow = { startedAt: at(-1_000) }
    expect(gap(100, nextRoundAt(round(slow), [{ line: null, tried: tried('SENT', 201) }, { line: null, tried: tried('FAILED', 403) }], at(100)))).toBe(117.5)
    expect(gap(100, nextRoundAt(round({ ...slow, lost: true }), [{ line: null, tried: tried('FAILED', 403) }], at(100)))).toBe(2.5)
    expect(nextRoundAt(round({ kind: 'ONCE', call: call('MACHINE') }), [{ line: null, tried: tried('SENT', 201) }], at(100))).toBeNull()
    // Somebody is on the way: who took it is quiet, who lost it is tried again.
    expect(nextRoundAt(round({ rhythm: false }), [{ line: null, tried: tried('SENT', 201) }], at(100))).toBeNull()
    expect(gap(100, nextRoundAt(round({ rhythm: false }), [{ line: null, tried: tried('SENT', 201) }, { line: null, tried: tried('FAILED', 0) }], at(100)))).toBe(2.5)
    // Nobody here has a phone yet: it looks again in its rhythm.
    expect(gap(100, nextRoundAt(round(slow), [], at(100)))).toBe(117.5)
  })

  it('whose turn it is by the clock: who lost the last one, who is new, and who is due', () => {
    const due = (line: Parameters<typeof phoneIsDue>[3], rhythm = true) => phoneIsDue('HURT', at(-1_000), hurt, line, rhythm, at(100))
    expect([due(null), due(lost), due({ outcome: 'FAILED', lastSentAt: at(95) })]).toEqual([true, true, true])
    expect([due(took(95)), due(took(-20)), due(took(-20), false)]).toEqual([false, true, false])
  })

  it('everybody rings when something happened, else each in its turn', () => {
    const due = rang({ nextRoundAt: at(9) })
    expect(ringsAll(hurt, due, at(10))).toBe(false)
    expect(ringsAll(hurt, null, at(10))).toBe(true)
    expect(ringsAll(call('SAFETY', { pressedAt: at(5) }), due, at(10))).toBe(true)
    expect(ringsAll(call('MACHINE', { escalatedAt: at(5) }), due, at(10))).toBe(true)
    expect(ringsAll(hurt, rang({ nextRoundAt: at(9), endedAt: at(1) }), at(10))).toBe(true)
  })

  it('a press is never swallowed by a try for one phone between the tap and its way to the office; after the ring it is no news any more', () => {
    // Open for eleven minutes; the tap at 754 s, the try for one phone at 755 s, and the press is here at 756 s.
    const again = call('SAFETY', { pressedAt: at(754) })
    const tried = rang({ lastRoundAt: at(755), nextRoundAt: at(772) })
    expect([ringsNow(again, tried, at(756)), ringsAll(again, tried, at(756)), ringsAll(again, tried, at(775))]).toEqual([true, true, true])
    const rung = rang({ startedAt: at(756), lastRoundAt: at(756), nextRoundAt: at(763) })
    expect([ringsNow(again, rung, at(757)), ringsAll(again, rung, at(764))]).toEqual([false, false])
  })

  it('"I am here", tapped before a lost ring was tried again and read after it: the phones are told, and the tries end', () => {
    const here = { quiet: 'HERE' as const, since: at(133) }
    expect(tellsQuiet(here, rang({ lastRoundAt: at(135), endedAt: at(131), nextRoundAt: at(152) }))).toBe(true)
    // Also when the tap was before the ring for everybody.
    expect(tellsQuiet(here, rang({ lastRoundAt: at(134), endedAt: at(134), nextRoundAt: at(137) }))).toBe(true)
    expect(tellsQuiet(here, rang({ lastRoundAt: at(134), endedAt: at(136), nextRoundAt: null }))).toBe(false)
  })

  it('somebody is on the way: a ring that a phone lost is made up for; one that all took is not repeated, nor once somebody is there', () => {
    const coming = call('SAFETY', { comers: [comes(1)], rungAt: at(130) })
    const quiet = rang({ lastRoundAt: at(131), endedAt: at(131), nextRoundAt: at(134) })
    expect(ringsNow(coming, quiet, at(135))).toBe(true)
    expect(ringsAll(coming, quiet, at(135))).toBe(false)
    expect(ringsNow(coming, { ...quiet, nextRoundAt: null }, at(135))).toBe(false)
    expect(ringsNow(call('SAFETY', { comers: [comes(1, 133)], rungAt: at(130) }), quiet, at(135))).toBe(false)
    // It rang because nobody came, and somebody comes now: quiet, although its next ring is due.
    expect(ringsNow(call('SAFETY', { comers: [comes(9)] }), rang(), at(12))).toBe(false)
  })
})

describe('what the caller may read of it', () => {
  const alarm = (lastRoundAt: number, over: object = {}) => ({ kind: 'HURT' as const, startedAt: at(0), lastRoundAt: at(lastRoundAt), endedAt: null, ...over })
  const phone = (outcome: 'SENT' | 'FAILED' | 'GONE', sent: number | null, asked: number, shown: number | null = null, office = false) => ({ phoneAlarmId: office ? null : 'p', lastSentAt: sent === null ? null : at(sent), shownAt: shown === null ? null : at(shown), outcome, updatedAt: at(asked) })

  it('no phone of the floor took the last ring: none has it, whatever an earlier one reached', () => {
    expect(rangOf([phone('FAILED', 1, 50), phone('GONE', 1, 50)], alarm(50))).toEqual({ sent: 0, shown: 0, office: 0, nobody: true })
    expect(rangOf([phone('FAILED', 1, 50), phone('SENT', 50, 50)], alarm(50))).toMatchObject({ sent: 2, nobody: false })
  })

  it('phones of people whose shift is over are said apart: in no other number, and never instead of "nobody has it"', () => {
    const home = { ...phone('SENT', 50, 50, 51), phoneAlarmId: 'home' }
    const past = new Set(['home'])
    expect(rangOf([home], alarm(50), past)).toEqual({ sent: 0, shown: 0, office: 0, nobody: true, home: 1 })
    expect(rangOf([home, phone('SENT', 50, 50)], alarm(50), past)).toEqual({ sent: 1, shown: 0, office: 0, nobody: false, home: 1 })
    // They said that they are not in the factory, or it never went out to them: not counted at all.
    expect(rangOf([{ ...home, awayAt: at(52) }, { ...home, lastSentAt: null, shownAt: null }], alarm(50), past)).toEqual({ sent: 0, shown: 0, office: 0, nobody: true })
    expect(rangOf([home], alarm(50))).toEqual({ sent: 1, shown: 1, office: 0, nobody: false })
  })

  it('a computer of the office is no phone of the floor: it is said, and that no phone there was reached', () => {
    expect(rangOf([phone('FAILED', null, 50), phone('SENT', 50, 50, 51, true)], alarm(50))).toEqual({ sent: 0, shown: 0, office: 1, nobody: false })
    expect(rangOf([phone('FAILED', null, 50), phone('FAILED', 1, 50, 2, true)], alarm(50))).toMatchObject({ office: 0, nobody: true })
  })

  it('who rang once and went home says nothing of now; who only waits for their turn does', () => {
    expect(rangOf([phone('SENT', 1, 1), phone('FAILED', null, 60)], alarm(60)).nobody).toBe(true)
    expect(rangOf([phone('SENT', 52, 52), phone('FAILED', null, 60)], alarm(60)).nobody).toBe(false)
    // While a ring is on its way nothing is said anew: the line stands as before.
    expect(rangOf([phone('SENT', 50, 60)], alarm(60)).nobody).toBe(false)
    // After the first minutes a turn is long: never too early said that nobody has it.
    expect(rangOf([phone('SENT', 700, 700), phone('FAILED', null, 900)], alarm(900)).nobody).toBe(false)
    expect(rangOf([phone('SENT', 700, 700), phone('FAILED', null, 1_400)], alarm(1_400)).nobody).toBe(true)
    // A call of another kind rings once: that stays, and so does a ring while somebody is on the way.
    expect(rangOf([phone('SENT', 1, 1), phone('FAILED', null, 60)], alarm(60, { kind: 'ONCE' })).nobody).toBe(false)
    expect(rangOf([phone('SENT', 1, 1), phone('FAILED', null, 60)], alarm(60, { endedAt: at(60) })).nobody).toBe(false)
  })
})

describe('the phones may be quiet', () => {
  const state = (over: Partial<RingCallFacts>) => ringState(call('SAFETY', over))
  it('somebody comes, somebody is there, it is over, a newer call stands in its place', () => {
    expect(state({ status: 'SEEN' })).toEqual({ quiet: null, since: null })
    expect(state({ comers: [comes(20), comes(30)] })).toEqual({ quiet: 'COMING', since: at(30) })
    expect(state({ comers: [comes(20, 80), comes(90)] })).toEqual({ quiet: 'HERE', since: at(80) })
    expect(state({ status: 'SOLVED', comers: [comes(20)] })).toEqual({ quiet: 'OVER', since: null })
    expect(state({ status: 'CANCELLED' })).toEqual({ quiet: 'TAKEN_BACK', since: null })
    expect(state({ status: 'CANCELLED', replaced: true })).toEqual({ quiet: 'REPLACED', since: null })
  })
  it('is told once for each new thing, and not for what was said before the last ring', () => {
    const coming = (...comers: ReturnType<typeof comes>[]) => state({ comers })
    expect(tellsQuiet(coming(comes(20)), rang())).toBe(true)
    expect(tellsQuiet(coming(comes(20)), rang({ endedAt: at(21), nextRoundAt: null }))).toBe(false)
    // A second one comes: the phones are quiet already. Somebody is there: that is news.
    expect(tellsQuiet(coming(comes(20), comes(40)), rang({ endedAt: at(21), nextRoundAt: null }))).toBe(false)
    expect(tellsQuiet(coming(comes(20, 60)), rang({ endedAt: at(21), nextRoundAt: null }))).toBe(true)
    // It rang again while the first one was on the way: they are no news, the next one is.
    const again = rang({ rounds: 2, lastRoundAt: at(141), endedAt: at(141), nextRoundAt: null })
    expect(tellsQuiet(coming(comes(20)), again)).toBe(false)
    expect(tellsQuiet(coming(comes(20), comes(150)), again)).toBe(true)
    expect(tellsQuiet(state({ status: 'SOLVED' }), rang())).toBe(true)
    expect(tellsQuiet(state({ status: 'SOLVED' }), again)).toBe(true)
    expect(tellsQuiet(state({ status: 'SOLVED' }), rang({ endedAt: at(21), nextRoundAt: null }))).toBe(false)
    expect(tellsQuiet(state({ status: 'SOLVED' }), null)).toBe(false)
    expect(tellsQuiet(coming(), rang())).toBe(false)
  })
})

it('a person hurt: every ten seconds for ten minutes, then as every screen (calls/ring): every two minutes, an old call every ten, until a shift after the press', () => {
  // As it runs: the clock looks every 5 seconds, and each ring takes a moment. Nobody comes and nobody sees it: old after half an hour.
  const ringsOf = (pressed: number): number[] => {
    const hurt = { status: 'SENT', sentAt: at(pressed), createdAt: at(pressed), seenAt: null, pressedAgainAt: null, rungAt: null }
    const next = (now: Date) => nextRingAt('HURT', at(0), { pressedAt: at(pressed), old: isOldCall(hurt, [], now) }, now)
    const rings = [0]
    let due = next(at(0.4))
    for (let look = 5; look <= 24 * 3_600; look += RING.tickSeconds) {
      const now = at(look + 0.1)
      if (due === null || due.getTime() > now.getTime()) continue
      rings.push(look)
      due = next(now)
    }
    return rings
  }
  const rings = ringsOf(0)
  const gaps = rings.slice(1).map((ring, index) => ({ from: rings[index]!, gap: ring - rings[index]! }))
  const between = (from: number, to: number) => [...new Set(gaps.filter((one) => one.from >= from && one.from < to).map((one) => one.gap))]
  const [old, shift] = [LIFE_MS / 1_000, SHIFT_MS / 1_000]
  expect(between(0, 600)).toEqual([10])
  expect(between(600, old)).toEqual([RING_EVERY_MS / 1_000])
  expect(between(old + 1, 24 * 3_600)).toEqual([RING_LATER_MS / 1_000])
  expect(rings.at(-1)!).toBeLessThanOrEqual(shift)
  expect(rings.at(-1)!).toBeGreaterThan(shift - RING_LATER_MS / 1_000)
  // It began anew (who came cannot come) five hours after the press: quickly again, and it ends all the same a shift after the press.
  expect(ringsOf(-5 * 3_600).at(-1)!).toBeLessThanOrEqual(shift - 5 * 3_600)
  expect(nextRingAt('ONCE', at(0), { pressedAt: at(0), old: false }, at(0))).toBeNull()
})

it('nobody answered a person hurt: after half a minute, or when who said it is not there two minutes later; then it stays so', () => {
  const after = (seconds: number, ...comers: ReturnType<typeof comes>[]) => isUnanswered({ sentAt: at(0), createdAt: at(0), pressedAgainAt: null, comers }, at(seconds))
  expect(after(29)).toBe(false)
  expect(after(30)).toBe(true)
  expect(after(100, comes(20))).toBe(false)
  expect(after(140, comes(20))).toBe(true)
  expect(after(900, comes(20, 90))).toBe(false)
  expect(after(900, comes(20, 400))).toBe(true)
  // Somebody came only after everybody was asked: the others keep it on their screens.
  expect(after(60, comes(40))).toBe(true)
  // Pressed with no network, four minutes before it arrived: whoever is asked first has their half minute.
  expect(isUnanswered({ sentAt: at(-240), createdAt: at(0), pressedAgainAt: null, comers: [] }, at(29))).toBe(false)
  expect(isUnanswered({ sentAt: at(-240), createdAt: at(0), pressedAgainAt: null, comers: [] }, at(30))).toBe(true)
  // They were there, and the person calls again: nobody is there after all, so everybody is asked.
  expect(isUnanswered({ sentAt: at(0), createdAt: at(0), pressedAgainAt: at(600), comers: [comes(20, 90)] }, at(600))).toBe(true)
})

describe('the lock screen', () => {
  const said = (over: Partial<Parameters<typeof lockWordsOf>[0]> = {}) => lockWordsOf({ code: 'SAFETY', kind: 'OTHER', says: 'RING', escalated: false, nobodyThere: false, place: 'Stitching', ...over }, 'en')
  it('says the kind and the place; who comes only as "someone"', () => {
    expect(said()).toEqual({ title: 'Someone is hurt', body: 'Stitching' })
    expect(said({ code: 'MACHINE', kind: 'MACHINE', escalated: true })).toEqual({ title: 'A machine needs you', body: 'Stitching · Nobody came yet' })
    expect(said({ nobodyThere: true, escalated: true }).body).toBe('Stitching · Nobody is there yet')
    expect(said({ place: null }).body).toBe('Open to see where')
    expect(said({ says: 'COMING' })).toEqual({ title: 'Someone is coming', body: 'Someone is hurt · Stitching' })
    expect(said({ says: 'HERE' })).toEqual({ title: 'Someone is there', body: 'Someone is hurt · Stitching' })
    expect(said({ says: 'OVER', place: null })).toEqual({ title: 'It is over', body: 'Someone is hurt' })
    expect(said({ says: 'TAKEN_BACK' }).title).toBe('The call was taken back')
  })
  it('says a place only when the factory itself has it: never words that somebody typed, never a basket', () => {
    expect(lockPlaceOf('NEAR', 'stitching ', ['Stitching'])).toBe('stitching ')
    expect(lockPlaceOf('NEAR', 'next to Seed Red, Brand Alpha table', ['Stitching'])).toBeNull()
    expect(lockPlaceOf('BASKET', 'B-0431', ['B-0431'])).toBeNull()
    expect(lockPlaceOf('STATION', 'SEW-01 · Sewing 1', [])).toBe('SEW-01 · Sewing 1')
    expect(lockPlaceOf('UNKNOWN', null, [])).toBeNull()
  })

  it('a person hurt at a station who called again from a phone: both places, never cut; and only a place of the factory', () => {
    const both = (place: string | null) => lockPlaceOf('STATION', 'SEW-01 · Sewing 1', ['Packing'], { place, locale: 'en' })
    expect(both('Packing')).toBe('SEW-01 · Sewing 1\nWho called is near Packing now')
    expect(said({ nobodyThere: true, place: both('Packing') }).body).toBe('SEW-01 · Sewing 1\nWho called is near Packing now\nNobody is there yet')
    expect(both('next to Seed Red')).toBe('SEW-01 · Sewing 1')
    expect(both(null)).toBe('SEW-01 · Sewing 1')
    const long = `${'S'.repeat(120)}\nWho called is near ${'P'.repeat(200)} now`
    expect(said({ nobodyThere: true, place: long }).body.startsWith(long)).toBe(true)
  })
})

it('the office is left alone at night, by its own clock, and on a day it does not work', () => {
  const zone = 'Asia/Karachi'
  expect(officeIsQuiet(new Date('2026-12-22T10:00:00Z'), zone, true)).toBe(false)
  expect(officeIsQuiet(new Date('2026-12-22T15:30:00Z'), zone, true)).toBe(true)
  expect(officeIsQuiet(new Date('2026-12-22T01:30:00Z'), zone, true)).toBe(true)
  expect(officeIsQuiet(new Date('2026-12-22T02:00:00Z'), zone, true)).toBe(false)
  expect(officeIsQuiet(new Date('2026-12-22T10:00:00Z'), zone, false)).toBe(true)
  // The company keeps its own hours: they win. A night shift is the floor's.
  const shift = (start: string, end: string) => ({ start: new Date(`2026-12-22T${start}:00Z`), end: new Date(end.length > 5 ? end : `2026-12-22T${end}:00Z`) })
  const dayEnd = new Date('2026-12-22T19:00:00Z')
  const hours = officeHoursOf([shift('03:30', '08:00'), shift('08:30', '12:30'), shift('17:00', '2026-12-23T01:00:00Z')], dayEnd)
  expect(hours).toEqual(shift('03:30', '12:30'))
  expect(officeIsQuiet(new Date('2026-12-22T03:00:00Z'), zone, true, hours)).toBe(true)
  expect(officeIsQuiet(new Date('2026-12-22T08:15:00Z'), zone, true, hours)).toBe(false)
  expect(officeIsQuiet(new Date('2026-12-22T12:30:00Z'), zone, true, hours)).toBe(true)
  expect(officeHoursOf([shift('17:00', '2026-12-23T01:00:00Z')], dayEnd)).toBeNull()
})

it('a ring counts as sent when a push service took it, as shown when the phone said so; a device of the office counts for itself, and only when it showed it', () => {
  const row = (sent: boolean, shown: boolean, floor = true) => ({ phoneAlarmId: floor ? 'p' : null, lastSentAt: sent ? at(1) : null, shownAt: shown ? at(2) : null })
  expect(rangOf([row(true, false), row(true, true), row(false, false)])).toEqual({ sent: 2, shown: 1, office: 0, nobody: false })
  expect(rangOf([row(false, false)])).toEqual({ sent: 0, shown: 0, office: 0, nobody: true })
  expect(rangOf([])).toEqual({ sent: 0, shown: 0, office: 0, nobody: true })
  expect(rangOf([row(false, false), row(true, false, false)])).toEqual({ sent: 0, shown: 0, office: 0, nobody: true })
  expect(rangOf([row(false, false), row(true, true, false)])).toEqual({ sent: 0, shown: 0, office: 1, nobody: false })
})

it('a phone is ready only when it said itself that it showed a ring; else the office reads why not', () => {
  const alarm = { state: 'ON' as const, workerId: 'w', lastSentAt: at(1), lastFailedAt: null, lastShownAt: at(2), keyPrint: 'k' }
  const now = at(60)
  expect(phoneReadiness(alarm, 'w', at(50), now, 'k')).toBe('READY')
  expect(phoneReadiness({ ...alarm, lastShownAt: null }, 'w', at(50), now, 'k')).toBe('UNPROVEN')
  expect(phoneReadiness({ ...alarm, lastFailedAt: at(9) }, 'w', at(50), now, 'k')).toBe('NOT_REACHED')
  // It once showed one, and the push service took twenty since: the phone lies in a drawer.
  const taken = { ...alarm, lastSentAt: at(500) }
  expect(phoneReadiness(taken, 'w', at(500), at(530), 'k')).toBe('READY')
  expect(phoneReadiness(taken, 'w', at(500), at(561), 'k')).toBe('NOT_SHOWN')
  expect(phoneReadiness({ ...taken, lastShownAt: null }, 'w', at(500), at(561), 'k')).toBe('NOT_SHOWN')
  expect(phoneReadiness({ ...taken, lastShownAt: at(502) }, 'w', at(500), at(900), 'k')).toBe('READY')
  expect(phoneReadiness({ ...alarm, state: 'BLOCKED' }, 'w', at(50), now, 'k')).toBe('BLOCKED')
  expect(phoneReadiness(alarm, 'somebody else', at(50), now, 'k')).toBe('NEVER')
  expect(phoneReadiness(null, 'w', null, now, 'k')).toBe('NEVER')
  expect(phoneReadiness(alarm, 'w', at(-3 * 86_400), now, 'k')).toBe('NOT_SEEN')
  expect(phoneReadiness({ ...alarm, keyPrint: 'before' }, 'w', at(50), now, 'k')).toBe('NEW_KEY')
  expect(phoneReadiness({ ...alarm, keyPrint: 'before' }, 'w', at(50), now, null)).toBe('READY')
})
