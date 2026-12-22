import { describe, expect, it } from 'vitest'
import type { CallForMe } from './api'
import { buttonsOf, drawnCard, PRESS_PAUSE_MS, pressCard, savedCard, ticksOf, type Cards, type CardWord, type SentAnswers } from './model'

/**
 * A finger on the card of a call: it taps the button that stands in the FIRST place, whatever that button says by then. Two taps are one
 * press, however fast or slow the phone is; nobody closes the call of a hurt person by a trembling hand.
 */
const call = (hurt: boolean, mine = false): CallForMe => ({
  id: 'c',
  status: 'SENT',
  type: { code: hurt ? 'SAFETY' : 'TEAM_LEADER', kind: 'OTHER', labelIt: 'x', labelEn: 'x', labelI18n: {} },
  group: null,
  hurt,
  place: { told: 'NEAR', name: 'Stitching' },
  basket: null,
  note: null,
  by: 'Seed Caller',
  sentAt: new Date(0).toISOString(),
  escalated: false,
  mine,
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
    expect(tapFirst(call(true), Array.from({ length: 200 }, (_, index) => index * 300), 100, 20)).toEqual(['ON_THE_WAY'])
    expect(tapFirst(call(true), Array.from({ length: 40 }, (_, index) => index * 1_500), 100, 20)).toEqual(['ON_THE_WAY'])
  })
})

describe('coming, here, solved', () => {
  it('a person hurt: after "I am coming" stands "I am here"; "Solved" asks once if the person is helped, "not yet" first', () => {
    const words = (mine: boolean, stage: 'here' | 'asking' | null) => buttonsOf(call(true, mine), undefined, stage).map((button) => button.word)
    expect(words(false, null)).toEqual(['coming'])
    expect(words(true, null)).toEqual(['here'])
    expect(words(true, 'here')).toEqual(['solved'])
    expect(words(true, 'asking')).toEqual(['notYet', 'helped'])
    const at = (cards: Cards, word: CardWord, now: number) => pressCard(cards, call(true, true), undefined, word, now)!
    const here = at({}, 'here', 0)
    expect(here.send).toBeNull()
    const asking = at(here.cards, 'solved', 5_000)
    expect([asking.send, asking.cards.c!.stage]).toEqual([null, 'asking'])
    expect(at(asking.cards, 'notYet', 10_000)).toMatchObject({ send: null, cards: { c: { stage: 'here' } } })
    expect(at(asking.cards, 'helped', 10_000).send).toBe('SOLVED')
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
