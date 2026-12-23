import { describe, expect, it } from 'vitest'
import type { CallForMe } from './api'
import { buttonsOf, drawnCard, PRESS_PAUSE_MS, pressCard, savedCard, shownCalls, ticksOf, waitingOf, type Cards, type CardWord, type SentAnswers } from './model'

/**
 * A finger on the card of a call: it taps the button that stands in the FIRST place, whatever that button says by then. Two taps are one
 * press, however fast or slow the phone is; nobody closes the call of a hurt person by a trembling hand.
 */
const call = (hurt: boolean, mine = false): CallForMe => ({
  emergency: null,
  id: 'c',
  status: 'SENT',
  type: { code: hurt ? 'SAFETY' : 'TEAM_LEADER', kind: 'OTHER', labelIt: 'x', labelEn: 'x', labelI18n: {} },
  group: null,
  hurt,
  place: { told: 'NEAR', name: 'Stitching', maybe: null },
  basket: null,
  note: null,
  by: 'Seed Caller',
  device: null,
  sentAt: new Date(0).toISOString(),
  escalated: false,
  mine,
  here: false,
  comers: [],
  rung: 0,
  again: false,
  before: null,
  closed: null, emergency: null,
})

/**
 * Taps the first button DRAWN at these moments. The phone needs `saves` ms to keep an answer and `draws` ms to draw what changed. What went
 * to the office, in order.
 */
function tapFirst(what: CallForMe, times: readonly number[], saves: number, draws: number): string[] {
  let cards: Cards = {}
  let sent: SentAnswers = {}
  let screen = buttonsOf(what, undefined, null)[0]!.word
  const went: string[] = []
  const later: { at: number; run: (now: number) => void }[] = []
  const draw = (now: number) =>
    later.push({
      at: now + draws,
      run: (at) => {
        const word = buttonsOf(what, sent.c, cards.c?.stage ?? null)[0]!.word
        if (word !== screen) cards = drawnCard(cards, what.id, at)
        screen = word
      },
    })
  for (const now of times) {
    for (let next = later.filter((one) => one.at <= now).sort((one, two) => one.at - two.at)[0]; next; next = later.filter((one) => one.at <= now).sort((one, two) => one.at - two.at)[0]) {
      later.splice(later.indexOf(next), 1)
      next.run(next.at)
    }
    const pressed = pressCard(cards, what, sent.c, screen, now)
    if (!pressed) continue
    cards = pressed.cards
    const { send } = pressed
    if (send) {
      went.push(send)
      later.push({
        at: now + saves,
        run: (at) => {
          cards = savedCard(cards, what.id)
          sent = { c: { step: send, clientEventId: 'e', ticks: 'saved' } }
          draw(at)
        },
      })
    } else draw(now)
  }
  return went
}

describe('two taps on "I am coming" are one press', () => {
  for (const saves of [5, 380, 5_000])
    for (const draws of [5, 900])
      for (const gap of [50, 400]) {
        it(`${gap} ms apart, kept after ${saves} ms, drawn after ${draws} ms: "I am coming" once, never "Solved"`, () => {
          expect(tapFirst(call(true), [0, gap], saves, draws)).toEqual(['ON_THE_WAY'])
          expect(tapFirst(call(false), [0, gap], saves, draws)).toEqual(['ON_THE_WAY'])
        })
      }

  it('the answer comes late: the tap that follows the new button by less than a second is no press', () => {
    // Kept after 3 s and drawn at once; the finger comes 400 ms after the new button.
    expect(tapFirst(call(false), [0, 3_400], 3_000, 0)).toEqual(['ON_THE_WAY'])
    expect(tapFirst(call(false), [0, 3_000 + PRESS_PAUSE_MS + 50], 3_000, 0)).toEqual(['ON_THE_WAY', 'SOLVED'])
  })

  it('tapping on and on in the same place never closes the call of a hurt person', () => {
    for (const times of [Array.from({ length: 200 }, (_, index) => index * 300), Array.from({ length: 40 }, (_, index) => index * 1_500)]) expect(tapFirst(call(true), times, 100, 20)).not.toContain('SOLVED')
  })

  it('nor says "I am here": that is asked once, and "No, not yet" stands where the finger is', () => {
    for (const times of [Array.from({ length: 200 }, (_, index) => index * 300), Array.from({ length: 40 }, (_, index) => index * 1_500)]) expect(tapFirst(call(true), times, 100, 20)).toEqual(['ON_THE_WAY'])
  })
})

describe('coming, here, solved', () => {
  const words = (what: CallForMe, stage: 'asking' | 'arriving' | null = null, sent?: SentAnswers[string]) => buttonsOf(what, sent, stage).map((button) => button.word)
  const at = (cards: Cards, what: CallForMe, word: CardWord, now: number) => pressCard(cards, what, undefined, word, now)!
  it('a person hurt: after "I am coming" stands "I am here", beside it "I cannot come"; each of "I am here" and "Solved" asks once, "not yet" first', () => {
    const here = { ...call(true, true), here: true }
    expect(words(call(true))).toEqual(['coming'])
    expect(words(call(true, true))).toEqual(['here', 'cannot'])
    expect(words(here)).toEqual(['solved', 'cannot'])
    expect(words(here, 'asking')).toEqual(['notYet', 'helped'])
    expect(words(call(true, true), 'arriving')).toEqual(['notYet', 'withThem'])
    const arriving = at({}, call(true, true), 'here', 0)
    expect([arriving.send, arriving.cards.c!.stage]).toEqual([null, 'arriving'])
    expect(at(arriving.cards, call(true, true), 'notYet', 10_000)).toMatchObject({ send: null, cards: { c: { stage: null } } })
    expect(at(arriving.cards, call(true, true), 'withThem', 10_000)).toMatchObject({ send: 'HERE', cards: { c: { stage: null } } })
    const asking = at({}, here, 'solved', 5_000)
    expect([asking.send, asking.cards.c!.stage]).toEqual([null, 'asking'])
    expect(at(asking.cards, here, 'notYet', 10_000)).toMatchObject({ send: null, cards: { c: { stage: null } } })
    expect(at(asking.cards, here, 'helped', 10_000).send).toBe('SOLVED')
  })

  it('"I cannot come" takes it back at any time, and the first button is there again', () => {
    for (const what of [call(true, true), { ...call(true, true), here: true }]) expect(at({}, what, 'cannot', 0).send).toBe('NOT_COMING')
    expect(words(call(true, true), null, { step: 'NOT_COMING', clientEventId: 'e', ticks: 'saved' })).toEqual(['coming'])
  })

  it('somebody else closed the call I was coming to: one button, and then the card goes', () => {
    const closed: CallForMe = { ...call(true, true), status: 'CANCELLED', closed: 'HERE' }
    expect(words(closed)).toEqual(['ok'])
    const read = at({}, closed, 'ok', 0)
    expect(read.send).toBeNull()
    expect(shownCalls([closed], {}, {})).toHaveLength(1)
    expect(shownCalls([closed], {}, read.cards)).toHaveLength(0)
    expect(waitingOf([closed], {})).toBe(0)
  })

  it('a button that stands there no more takes no press', () => {
    expect(pressCard({}, call(true, true), undefined, 'coming', 0)).toBeNull()
    expect(pressCard({}, call(true), undefined, 'solved', 0)).toBeNull()
  })

  it('every other call: "I am coming", then "Solved", with no question', () => {
    expect(buttonsOf(call(false, true), undefined, null).map((button) => button.word)).toEqual(['solved'])
    expect(pressCard({}, call(false, true), undefined, 'solved', 0)!.send).toBe('SOLVED')
  })
})

describe('"somebody is on the way already"', () => {
  it('when that somebody is me, it is done; another one, or another step, is refused', () => {
    const refused = { ticks: 'refused' as const, refusal: { code: 'ALREADY_ON_THE_WAY' } }
    expect(ticksOf(refused, 'ON_THE_WAY', true)).toBe('recorded')
    expect(ticksOf(refused, 'ON_THE_WAY', false)).toBe('refused')
    expect(ticksOf({ ticks: 'refused', refusal: { code: 'SOLVED' } }, 'SOLVED', true)).toBe('refused')
    expect(ticksOf(null, 'ON_THE_WAY', false)).toBe('saved')
  })
})
