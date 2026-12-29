import { describe, expect, it } from 'vitest'
import { callerCalm, callerMomentOf, callerRings as rings, callerTestWordsOf, callerWordsOf, type CallerLine, type Left } from './caller-ring'
import { comingSince, hereSince, nobodyCameFrom, type Comer, type HurtCall } from './ring'

/** The own phone of who called for a person hurt, when nobody comes. Every name is made up. */

const T = Date.parse('2026-12-29T08:00:00.000Z')
const at = (minutes: number, seconds = 0) => new Date(T + (minutes * 60 + seconds) * 1000)
const call = (over: Partial<HurtCall> = {}): HurtCall => ({ status: 'SENT', sentAt: at(0), createdAt: at(0), seenAt: null, pressedAgainAt: null, rungAt: null, ...over })
const comes = (minutes: number, here: number | null = null, personId = 'p1'): Comer => ({ personId, comingAt: at(minutes), hereAt: here === null ? null : at(here) })
const left = (minutes: number, here: number | null, ended: number, personId = 'p9'): Left => ({ ...comes(minutes, here, personId), endedAt: at(ended) })
/** Nobody took it back. */
const callerRings = (of: HurtCall, comers: readonly Comer[], line: CallerLine | null, now: Date) => rings(of, comers, [], line, now)
const told = (lastSentAt: Date | null, triedAt: Date = lastSentAt!) => ({ lastSentAt, triedAt })

describe('when their page turns red, their phone rings', () => {
  it('two minutes after the first "I am coming" with nobody there: the moment of the page, to the second', () => {
    const comers = [comes(1), comes(2, null, 'p2')]
    expect(callerMomentOf(call(), comers)).toEqual({ says: 'NOBODY_CAME', at: at(3) })
    expect(callerMomentOf(call(), comers)!.at.getTime()).toBe(nobodyCameFrom(comers.map((comer) => ({ at: comer.comingAt.getTime(), here: false }))))
    expect(callerRings(call(), comers, null, at(2, 59))).toBeNull()
    expect(callerRings(call(), comers, null, at(3))).toBe('NOBODY_CAME')
  })

  it('half a minute after they called, when nobody says that they come: also when somebody marked it seen', () => {
    for (const status of ['SENT', 'SEEN']) {
      expect(callerRings(call({ status }), [], null, at(0, 29)), status).toBeNull()
      expect(callerRings(call({ status }), [], null, at(0, 30)), status).toBe('UNANSWERED')
      expect(callerRings(call({ status }), [], told(at(0, 30)), at(20)), status).toBeNull()
    }
    // Sent with no network and here later: nobody could answer it before.
    expect(callerMomentOf(call({ createdAt: at(4) }), [])).toEqual({ says: 'UNANSWERED', at: at(4, 30) })
    // Somebody comes, and nobody is there two minutes later: the page turned red a second time.
    expect(callerRings(call(), [comes(1)], told(at(0, 30)), at(2, 59))).toBeNull()
    expect(callerRings(call(), [comes(1)], told(at(0, 30)), at(3))).toBe('NOBODY_CAME')
  })

  it('never when somebody is there, when it is closed, and for a call without a sign of life for long', () => {
    expect(callerRings(call(), [comes(1), comes(1, 2, 'p2')], null, at(9))).toBeNull()
    for (const status of ['SOLVED', 'CANCELLED']) expect([callerRings(call({ status }), [comes(1)], null, at(9)), callerRings(call({ status }), [], null, at(9))], status).toEqual([null, null])
    expect(callerRings(call(), [comes(1)], null, at(31))).toBe('NOBODY_CAME')
    expect(callerRings(call(), [comes(1)], null, at(32))).toBeNull()
  })

  it('once: taken by the push service it rings no more, however long nobody comes; when the first one cannot come, the next one has their own two minutes', () => {
    const comers = [comes(1), comes(2, null, 'p2')]
    for (const later of [3.1, 5, 20]) expect(callerRings(call(), comers, told(at(3)), at(later)), String(later)).toBeNull()
    // "I cannot come" of the first one, a moment after it rang: the page waits for the second one, and turns red again when they are not there.
    expect(callerRings(call(), [comes(2, null, 'p2')], told(at(3)), at(3, 59))).toBeNull()
    expect(callerRings(call(), [comes(2, null, 'p2')], told(at(3)), at(4))).toBe('NOBODY_CAME')
  })

  it('who was there, or was still awaited, takes it back: the page turns red anew, so it rings again; while it is red all the time it does not', () => {
    // p1 is awaited since minute 1. It rang at 3. p9 was there from 4 to 6: the line said so, and it is not true any more.
    expect(rings(call(), [comes(1)], [left(1, 4, 6)], told(at(3)), at(6))).toBe('NOBODY_CAME')
    expect(rings(call(), [comes(1)], [left(1, 4, 6)], told(at(6)), at(9))).toBeNull()
    // p9 only said that they come, and took it back: the page was red before, and is.
    expect(rings(call(), [comes(1)], [left(3.5, null, 4)], told(at(3)), at(5))).toBeNull()
    // Another one was there when p9 left, and left later.
    expect(callerMomentOf(call(), [comes(1)], [left(1, 4, 6), left(2, 5, 8, 'p8')])).toEqual({ says: 'NOBODY_CAME', at: at(8) })
    // "I am here" from before the last press is no being there: the page was red when they left.
    expect(callerMomentOf(call({ pressedAgainAt: at(6) }), [comes(1)], [left(1, 4, 9)])).toEqual({ says: 'NOBODY_CAME', at: at(8) })
    expect(callerMomentOf(call(), [comes(5)], [left(1, null, 5)])!.at).toEqual(at(7))
  })

  it('A-1: the only one takes it back when their two minutes are just over and no clock has looked yet: it rings', () => {
    const rang = told(at(0, 30))
    for (const seconds of [0.5, 2, 3.5]) {
      const gone = { ...left(1, null, 0), endedAt: at(3, seconds) }
      expect(callerMomentOf(call(), [], [gone])).toEqual({ says: 'UNANSWERED', at: at(3) })
      expect(rings(call(), [], [gone], rang, at(3, seconds)), String(seconds)).toBe('UNANSWERED')
      expect(rings(call(), [], [gone], told(at(3)), at(3, seconds)), String(seconds)).toBeNull()
    }
  })

  it('two were awaited in vain and the first one takes it back: the page stays red, so nothing rings', () => {
    expect(callerMomentOf(call(), [comes(1.5, null, 'p2')], [left(1, null, 4)])!.at).toEqual(at(3))
    expect(rings(call(), [comes(1.5, null, 'p2')], [left(1, null, 4)], told(at(3)), at(5))).toBeNull()
  })

  it('B-1: somebody was there for longer than a call lives, and goes: it rings at once, and not half an hour later', () => {
    expect(rings(call(), [], [left(1, 2, 40)], told(at(0, 30)), at(40))).toBe('UNANSWERED')
    expect(rings(call(), [], [left(1, 2, 40)], told(at(0, 30)), at(71))).toBeNull()
  })

  it('the moment is where the page turns red, whatever happened: a thousand made-up stories, looked at second by second', () => {
    let seed = 11
    const dice = (n: number) => (seed = (seed * 48_271) % 2_147_483_647) % n
    for (let story = 0; story < 1_000; story++) {
      const pressedAgainAt = dice(3) === 0 ? at(0, dice(400)) : null
      const all = Array.from({ length: dice(4) }, (_, index) => {
        const coming = dice(500)
        const here = dice(2) ? coming + dice(200) : null
        const ends = dice(2) ? (here ?? coming) + 1 + dice(200) : null
        return { personId: `p${index}`, comingAt: at(0, coming), hereAt: here === null ? null : at(0, here), endedAt: ends === null ? null : at(0, ends) }
      })
      const comers = all.filter((one) => one.endedAt === null)
      const gone = all.flatMap((one) => (one.endedAt === null ? [] : [{ ...one, endedAt: one.endedAt }]))
      const it = call({ pressedAgainAt })
      const called = pressedAgainAt ?? at(0)
      // The page, second by second: what use-unanswered.ts and nobodyCameFrom say of who is known then.
      const red = (second: number) => {
        const now = at(0, second)
        const then = all.filter((one) => one.comingAt <= now && (one.endedAt === null || one.endedAt > now)).map((one) => ({ ...one, hereAt: one.hereAt && one.hereAt <= now ? one.hereAt : null }))
        if (then.length === 0) return now.getTime() - called.getTime() >= 30_000
        const came = nobodyCameFrom(then.map((one) => ({ at: comingSince(it, then, one).getTime(), here: hereSince(it, one) !== null })))
        return came !== null && now.getTime() >= came && now.getTime() - called.getTime() >= 120_000
      }
      let since: number | null = null
      for (let second = (called.getTime() - T) / 1000; second <= 1_200; second++) since = red(second) ? (since ?? second) : null
      expect(callerMomentOf(it, comers, gone)?.at ?? null, JSON.stringify({ pressedAgainAt, all })).toEqual(since === null ? null : at(0, since))
    }
  })

  it('the only one who comes takes it back: at once when they were still awaited; not when their two minutes were over, for it rang then', () => {
    expect(rings(call(), [], [left(1, null, 2)], null, at(2))).toBe('UNANSWERED')
    expect(rings(call(), [], [left(1, null, 2)], told(at(0, 30)), at(2))).toBe('UNANSWERED')
    expect(rings(call(), [], [left(1, null, 5)], told(at(3)), at(5))).toBeNull()
    expect(rings(call(), [], [left(1, 2, 5)], told(at(0, 30)), at(5))).toBe('UNANSWERED')
  })

  it('"Call again" starts it anew: two minutes from the press, also when somebody had been there before', () => {
    const again = call({ pressedAgainAt: at(6) })
    expect(callerMomentOf(again, [comes(1)])).toEqual({ says: 'NOBODY_CAME', at: at(8) })
    expect(callerMomentOf(again, [comes(1, 2)])).toEqual({ says: 'NOBODY_CAME', at: at(8) })
    expect(callerRings(again, [comes(1)], told(at(3)), at(7, 59))).toBeNull()
    expect(callerRings(again, [comes(1)], told(at(3)), at(8))).toBe('NOBODY_CAME')
    expect(callerMomentOf(again, [comes(1, 7)])).toBeNull()
  })

  it('no push service took it: again after 5, 10 and then every 20 seconds, never in between', () => {
    const tries: number[] = []
    let tried: number | null = null
    // The clock looks every five seconds.
    for (let second = 0; second <= 80; second += 5) {
      const line = tried === null ? null : { lastSentAt: null, triedAt: at(3, tried) }
      if (callerRings(call(), [comes(1)], line, at(3, second)) === null) continue
      tries.push(second)
      tried = second
    }
    expect(tries).toEqual([0, 5, 15, 35, 55, 75])
  })
})

describe('after it rang', () => {
  it('somebody is there, or it is over: the line says so; while nobody is there it stays as it is, also when one more says that they come', () => {
    const line = told(at(3))
    const its = (over: Partial<HurtCall> & { replaced?: boolean }, comers: readonly Comer[]) => callerCalm({ ...call(over), replaced: over.replaced ?? false }, comers, line)
    expect(its({}, [comes(1), comes(4, null, 'p2')])).toBeNull()
    expect(its({ pressedAgainAt: at(6) }, [comes(1)])).toBeNull()
    expect(its({}, [])).toBeNull()
    // The one whom they waited for cannot come, and another one does: that is news.
    expect(its({}, [comes(4, null, 'p2')])).toBe('COMING')
    // It said "nobody has answered yet", and their "I am coming" was on its way in that moment.
    expect(its({}, [comes(2.9)])).toBe('COMING')
    expect(its({}, [comes(1, 5)])).toBe('HERE')
    // Who was there before they called again is awaited anew (./ring comingSince).
    expect(its({ pressedAgainAt: at(6) }, [comes(1, 5)])).toBe('COMING')
    expect([its({ status: 'SOLVED' }, [comes(1)]), its({ status: 'CANCELLED' }, []), its({ status: 'CANCELLED', replaced: true }, [])]).toEqual(['OVER', 'TAKEN_BACK', 'REPLACED'])
  })

  it('a phone that never rang for it hears nothing of it', () => {
    expect(callerCalm({ ...call(), replaced: false }, [comes(1, 5)], null)).toBeNull()
    expect(callerCalm({ ...call(), replaced: false }, [comes(1, 5)], { lastSentAt: null })).toBeNull()
  })
})

it('the lock screen says it in the language of its person, with the number of the site and nothing about anybody', () => {
  expect(callerWordsOf('NOBODY_CAME', '112', 'en')).toEqual({ title: 'Nobody has come yet', body: 'Shout for help now, and call 112.' })
  expect(callerWordsOf('UNANSWERED', '118', 'it')).toEqual({ title: 'Nessuno ha ancora risposto', body: 'Chiama aiuto a voce adesso e chiama il 118.' })
  expect(callerWordsOf('NOBODY_CAME', '118', 'it')).toEqual({ title: 'Non è ancora arrivato nessuno', body: 'Chiama aiuto a voce adesso e chiama il 118.' })
  expect(callerWordsOf('NOBODY_CAME', '1122', 'ur').body).toContain('1122')
  expect(callerTestWordsOf('en')).toEqual({ title: 'This phone rings', body: 'It will ring like this when you called for help and nobody comes.' })
})
