import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { AIM_MS, clickCounts, handsAt, keyDown, KEYS_PAUSE_MS, KEYS_WAIT_MS, pointerDown, type Hands } from './stray'

/** The page "Someone is hurt" opens over what a person is doing: none of it is an answer. */

const T = 1_000_000
/** Presses these keys one after the other and says which of them the page took. */
function type(hands: Hands, keys: readonly (readonly [key: string, at: number, repeat?: boolean])[]): { readonly hands: Hands; readonly took: readonly string[] } {
  const took: string[] = []
  let now = hands
  for (const [key, at, repeat = false] of keys) {
    const next = keyDown(now, { key, repeat, at: T + at })
    now = next.hands
    if (next.takes) took.push(key)
  }
  return { hands: now, took }
}

describe('a key', () => {
  it('the words and the Enter of a search, as the page opens and for as long as they go on: none of them counts', () => {
    expect(type(handsAt(T), [['a', 30], ['b', 160], ['c', 290], ['Enter', 420], [' ', 600]]).took).toEqual([])
    // Ten seconds of typing with an Enter after each word: the keys never paused.
    const on = Array.from({ length: 50 }, (_, index) => [index % 5 === 4 ? 'Enter' : 'a', index * 200] as const)
    expect(type(handsAt(T), on).took).toEqual([])
  })

  it('after two seconds and a pause the keys move about the page; Enter and space press only what the person moved to', () => {
    const after = KEYS_WAIT_MS + 100
    // The cursor stands on the page: Enter has nothing to press.
    expect(type(handsAt(T), [['Enter', after], [' ', after + 300]]).took).toEqual([])
    expect(type(handsAt(T), [['Tab', after], ['Enter', after + 300]]).took).toEqual(['Tab', 'Enter'])
    // Typed at 1.9 s: two seconds are over at 2.1, the pause is not.
    expect(type(handsAt(T), [['a', 1_900], ['Tab', 2_100], ['Enter', 2_300]]).took).toEqual([])
    expect(type(handsAt(T), [['a', 1_900], ['Tab', 1_900 + KEYS_PAUSE_MS]]).took).toEqual(['Tab'])
  })

  it('held down it never counts, also when it was pressed before the page; a letter never does', () => {
    const held = Array.from({ length: 40 }, (_, index) => ['Enter', index * 100, true] as const)
    expect(type(handsAt(T), held).took).toEqual([])
    const ready = type(handsAt(T), [['Tab', 3_000]]).hands
    expect(type(ready, [['Enter', 3_200, true], ['d', 3_300], ['a', 3_400], ['j', 3_500]]).took).toEqual([])
    // A Tab and then words: they fill in a form of their own, and its Enter is no answer.
    expect(type(ready, [['a', 3_300], ['b', 3_450], ['Enter', 3_600]]).took).toEqual([])
    expect(type(ready, [['a', 3_300], ['Enter', 5_000]]).took).toEqual([])
  })

  it('Escape closes the page only once the keys count, so nobody closes it unseen', () => {
    expect(type(handsAt(T), [['Escape', 300]]).took).toEqual([])
    expect(type(handsAt(T), [['Escape', 3_000]]).took).toEqual(['Escape'])
  })
})

describe('a click', () => {
  it('counts at once, but not one whose press began before the page, or in the moment it opened', () => {
    expect(clickCounts(handsAt(T), true)).toBe(false)
    expect(clickCounts(pointerDown(handsAt(T), T + 60), true)).toBe(false)
    expect(clickCounts(pointerDown(handsAt(T), T + AIM_MS), true)).toBe(true)
  })
  it('of a screen reader has no press of a pointer: it is meant', () => {
    expect(clickCounts(handsAt(T), false)).toBe(true)
  })
  it('on the page moves the person there: Enter counts after it', () => {
    const hands = pointerDown(handsAt(T), T + 2_500)
    expect(type(hands, [['Enter', 3_000]]).took).toEqual(['Enter'])
  })
})

it('the page takes the cursor itself and gives it to no answer', () => {
  const view = readFileSync(new URL('./view/HurtScreenView.tsx', import.meta.url), 'utf8')
  expect(view).toContain('initialFocus="dialog"')
  expect(view).toContain('useStray(')
  expect(view).not.toMatch(/autofocus/i)
})

it("the call's own window: the letters A and D never answer for a person hurt, and are not offered", () => {
  const detail = readFileSync(new URL('../view/CallDetail.tsx', import.meta.url), 'utf8')
  const listens = detail.slice(detail.indexOf('const onKey'), detail.indexOf("window.addEventListener('keydown'"))
  expect(listens.indexOf('isPerPersonCode(now.call.type.code)) return')).toBeGreaterThan(0)
  expect(listens.indexOf('isPerPersonCode(now.call.type.code)) return')).toBeLessThan(listens.indexOf("key === 'a'"))
  for (const letter of ['a', 'd']) expect(detail).toContain(`aria-keyshortcuts={letters ? '${letter}' : undefined}`)
})

it('on the floor a call takes no cursor: it stands at the top of the page, and only "No, not yet" is ever ready under a key', () => {
  const floor = new URL('../../../../floor/', import.meta.url)
  for (const file of ['calls/view/CallsStrip.tsx', 'calls/view/DeviceHurtCard.tsx', 'alarm/view/AloneNoticeCard.tsx', 'alarm/view/AlarmView.tsx', 'alarm/view/OpenedLine.tsx']) expect(readFileSync(new URL(file, floor), 'utf8'), file).not.toMatch(/autofocus|\.focus\(/i)
  expect(readFileSync(new URL('calls/view/HelpedWindow.tsx', floor), 'utf8').match(/autoFocus onClick=\{(\w+)\}/)?.[1]).toBe('onNotYet')
})
