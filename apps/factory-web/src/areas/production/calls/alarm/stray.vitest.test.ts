import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { startSiren } from './siren'
import { HURT_WINDOW, watchCovered } from './use-on-top'
import { AIM_MS, backAtTheKeys, clickCounts, handsAt, keyDown, KEYS_PAUSE_MS, KEYS_WAIT_MS, ofTheBrowser, pointerDown, PRESS_LIMIT_MS, PRESS_PAUSE_MS, REST_LIMIT_MS, REST_MS, restAt, restEats, type Hands } from './stray'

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

  it('Tab answers nothing, so it never puts the pause back: whoever presses it again and again in a hurry gets to the button', () => {
    const hurry = Array.from({ length: 14 }, (_, index) => ['Tab', 100 + index * 200] as const)
    expect(type(handsAt(T), [...hurry, ['Enter', 3_000]]).took.at(-1)).toBe('Enter')
  })

  it('what did not count is said, so nobody who wants to come gets silence; what counts says nothing', () => {
    expect(handsAt(T).said).toBe(false)
    for (const key of ['a', 'Enter', ' ', 'Tab']) expect(type(handsAt(T), [[key, 500]]).hands.said, key).toBe(true)
    // The cursor stands on the page: Enter has nothing to press.
    expect(type(handsAt(T), [['Enter', 4_000]]).hands.said).toBe(true)
    expect(type(handsAt(T), [['Tab', 4_000], ['Enter', 4_300]]).hands.said).toBe(false)
    expect(pointerDown(handsAt(T), T + 300, true).said).toBe(true)
    expect(pointerDown(handsAt(T), T + 1_500, true).said).toBe(false)
  })

  it('Escape closes the page only once the keys count, so nobody closes it unseen', () => {
    expect(type(handsAt(T), [['Escape', 300]]).took).toEqual([])
    expect(type(handsAt(T), [['Escape', 3_000]]).took).toEqual(['Escape'])
  })
})

describe('a click', () => {
  it('counts after the first second, but not one whose press began before the page', () => {
    expect(clickCounts(handsAt(T), true, T + 5_000)).toBe(false)
    for (const at of [60, 500, 999]) expect(clickCounts(pointerDown(handsAt(T), T + at, true), true, T + 5_000), String(at)).toBe(false)
    expect(clickCounts(pointerDown(handsAt(T), T + AIM_MS, true), true, T + 5_000)).toBe(true)
  })
  it('of a person who taps on and on: the taps that go on from the first second do not count either, a new one after a moment does', () => {
    // A person types on a phone, the keyboard goes away, and every tap lands at the bottom, where the answer is.
    let hands = handsAt(T)
    for (let at = 150; at <= 2_400; at += 250) {
      hands = pointerDown(hands, T + at, true)
      expect(clickCounts(hands, true, T + 5_000), String(at)).toBe(false)
    }
    expect(clickCounts(pointerDown(hands, T + 2_400 + PRESS_PAUSE_MS - 1, true), true, T + 5_000)).toBe(false)
    expect(clickCounts(pointerDown(hands, T + 2_400 + PRESS_PAUSE_MS, true), true, T + 5_000)).toBe(true)
    // Whoever hammers on the button because they want to come gets through.
    expect(clickCounts(pointerDown(pointerDown(hands, T + 2_900, true), T + PRESS_LIMIT_MS, true), true, T + 5_000)).toBe(true)
  })
  it('of a screen reader has no press of a pointer: it counts after the two seconds of the keys, for its keys jump from button to button too', () => {
    for (const at of [0, 700, 1_999]) expect(clickCounts(handsAt(T), false, T + at), String(at)).toBe(false)
    expect(clickCounts(handsAt(T), false, T + KEYS_WAIT_MS)).toBe(true)
  })
  it('on the page moves the person there: Enter counts after it', () => {
    const hands = pointerDown(handsAt(T), T + 2_500, true)
    expect(type(hands, [['Enter', 3_000]]).took).toEqual(['Enter'])
  })
})

describe('a small phone, where the letters lie on "I am coming" itself', () => {
  /** 360 x 640: a key is 36 wide, a row 54 high; the upper row of letters lies on the button (y 312 to 368, x 36 to 324). */
  const ROWS = ['qwertyuiop', 'asdfghjkl', 'zxcvbnm'] as const
  const placeOf = (letter: string) => {
    const row = ROWS.findIndex((letters) => letters.includes(letter))
    return row < 0 ? { x: 180, y: 502 } : { x: [18, 36, 72][row]! + 36 * ROWS[row]!.indexOf(letter), y: 340 + 54 * row }
  }
  const helps = ({ x, y }: { x: number; y: number }) => x >= 36 && x <= 324 && y >= 312 && y <= 368
  /** The same hand each time: a small counter in the place of chance. */
  const chance = (seed: number) => {
    let now = seed * 7_919 + 13
    return () => (now = (now * 48_271) % 2_147_483_647) / 2_147_483_647
  }
  /** Presses at these moments and places: when is the first answer? Null: none. */
  const answer = (presses: readonly { readonly at: number; readonly x: number; readonly y: number }[]): number | null => {
    let hands = handsAt(T)
    for (const { at, ...place } of presses) {
      hands = pointerDown(hands, T + at, helps(place), place)
      if (helps(place) && clickCounts(hands, true, T + at + 50)) return at
    }
    return null
  }
  const type = (words: string, seed: number, every: number) => {
    const by = chance(seed)
    let at = 100 + by() * 300
    return [...words].map((letter) => {
      const to = placeOf(letter)
      at += every * (0.7 + by() * 0.6)
      return { at, x: to.x + (by() - 0.5) * 16, y: to.y + (by() - 0.5) * 16 }
    })
  }

  it.each(['tutto', 'troppo', 'territorio', 'letter', 'pepper', 'were'])('double letters and letters side by side are no hammering: "%s", again and again', (word) => {
    for (const every of [150, 230, 340]) expect(answer([...`${word} `.repeat(12)].map((letter, index) => ({ at: 200 + index * every, ...placeOf(letter) }))), String(every)).toBeNull()
  })

  it('a hundred people who type for ten seconds and more: hardly one of them answers', () => {
    const SAYS = ['il tutto e troppo tardi per la lettera del territorio di torino', 'please write the letter to the supplier about the trouser pockets', 'ordine pronto prima di sera porta tutto al reparto taglio grazie', 'we need twenty more zippers for the red jacket order today']
    const wrong = Array.from({ length: 100 }, (_, person) => answer(type(SAYS[person % SAYS.length]!, person, 160 + (person % 7) * 40))).filter((at) => at !== null)
    expect(wrong.length).toBeLessThanOrEqual(3)
  })

  it('who wants to come gets there: one calm press, one finger that hammers, two thumbs in turn, a hand that shakes', () => {
    const button = { x: 180, y: 340 }
    expect(answer([{ at: 1_200, ...button }])).toBe(1_200)
    expect(answer(Array.from({ length: 20 }, (_, index) => ({ at: 300 + index * 300, ...button })))).toBe(3_000)
    // The first press comes too early, and each one after it lies somewhere else.
    const thumbs = answer(Array.from({ length: 40 }, (_, index) => ({ at: 300 + index * 300, x: index % 2 === 0 ? 100 : 260, y: 340 })))!
    expect(thumbs).toBeGreaterThanOrEqual(PRESS_LIMIT_MS)
    expect(thumbs).toBeLessThanOrEqual(4_500)
    // Straight after a letter too.
    const late = answer([{ at: 2_900, ...placeOf('a') }, ...Array.from({ length: 40 }, (_, index) => ({ at: 3_100 + index * 300, x: index % 2 === 0 ? 100 : 260, y: 340 }))])!
    expect(late - 3_100).toBeLessThanOrEqual(4_000)
    for (let seed = 1; seed <= 30; seed++) {
      const by = chance(seed)
      const shakes = answer(Array.from({ length: 60 }, (_, index) => ({ at: 300 + index * 330, x: 180 + (by() - 0.5) * 76, y: 340 + (by() - 0.5) * 50 })))
      expect(shakes, `hand ${seed}`).not.toBeNull()
      expect(shakes!, `hand ${seed}`).toBeLessThanOrEqual(7_000)
    }
  })

  it('a pause of a second begins anew: who looks for each letter is no hammerer, and who reads and presses once is heard', () => {
    const slow = pointerDown(handsAt(T), T + 4_000, true, { x: 40, y: 340 })
    expect(clickCounts(pointerDown(slow, T + 4_900, true, { x: 300, y: 340 }), true, T + 4_950)).toBe(false)
    expect(clickCounts(pointerDown(slow, T + 5_000, true, { x: 300, y: 340 }), true, T + 5_050)).toBe(true)
  })
})

describe('after an answer', () => {
  /** Taps at these moments, one after the other: which of them reach something? */
  const reach = (...taps: number[]) => {
    let now = restAt(T)
    return taps.filter((at) => {
      const eaten = restEats(now, T + at)
      if (eaten) now = { ...now, lastAt: T + at }
      return !eaten
    })
  }
  it('nobody gets a tap for a second and a half, and then until the hands have paused: whoever types on for seconds hits no menu', () => {
    expect(reach(50, 400, REST_MS - 1)).toEqual([])
    const typing = Array.from({ length: 8 }, (_, index) => index * 300)
    expect(reach(...typing)).toEqual([])
    // A pause, and what they tap then they mean.
    expect(reach(...typing, 2_100 + PRESS_PAUSE_MS)).toEqual([2_100 + PRESS_PAUSE_MS])
    expect(reach(REST_MS)).toEqual([REST_MS])
  })
  it('never longer than three seconds: a page that takes no tap at all would be broken', () => {
    expect(REST_LIMIT_MS).toBe(3_000)
    expect(reach(...Array.from({ length: 40 }, (_, index) => index * 200))[0]).toBe(REST_LIMIT_MS)
  })
  it('the number to call waits for nobody\'s hands: after the first second and a half it is free', () => {
    const hammering = { from: T, lastAt: T + 1_550 }
    expect([restEats(hammering, T + 1_600), restEats(hammering, T + 1_600, true), restEats(restAt(T), T + REST_MS - 1, true)]).toEqual([true, false, true])
  })
})

describe('a press on "Close here", "Open the call" or the ×', () => {
  /** Presses one after the other; `where`: L letters or nothing, C close, H "I am coming" or 112. Which of them count as a click on C or H? */
  const PLACES = { L: { x: 200, y: 700 }, C: { x: 100, y: 120 }, H: { x: 195, y: 380 } }
  const press = (...presses: readonly (readonly [at: number, where: 'L' | 'C' | 'H'])[]) => {
    let hands = handsAt(T)
    return presses.filter(([at, where]) => {
      hands = pointerDown(hands, T + at, where === 'H', PLACES[where])
      return where !== 'L' && clickCounts(hands, true, T + at + 60)
    }).map(([at, where]) => `${where} ${at}`)
  }
  it('a person who types on for seconds and taps a suggested word that lies there closes nothing, however long the page stands', () => {
    const letters = Array.from({ length: 40 }, (_, index) => [index * 250, 'L'] as const)
    expect(press(...letters, [10_200, 'C'])).toEqual([])
    // Each word another suggestion.
    expect(press(...Array.from({ length: 30 }, (_, index) => [index * 400, index % 4 === 3 ? 'C' : 'L'] as const))).toEqual([])
  })
  it('nobody hammers to close: only after a pause of a second; one tap on purpose does', () => {
    expect(press([4_000, 'C'])).toEqual(['C 4000'])
    expect(press(...Array.from({ length: 20 }, (_, index) => [index * 500, 'C'] as const))).toEqual([])
    expect(press([3_500, 'L'], [3_500 + KEYS_PAUSE_MS, 'C'])).toEqual([`C ${3_500 + KEYS_PAUSE_MS}`])
  })
  it('whoever hammers on the answer or the number wants to help: that counts after three seconds as before', () => {
    expect(press(...Array.from({ length: 8 }, (_, index) => [index * 500, 'H'] as const))[0]).toBe(`H ${PRESS_LIMIT_MS}`)
    // Straight from another place: the third press on the very same one.
    expect(press([3_000, 'L'], [3_200, 'H'], [3_500, 'H'], [3_800, 'H'])).toEqual(['H 3800'])
  })
})

describe('the keys of the browser', () => {
  const key = (name: string, held: Partial<Record<'ctrlKey' | 'metaKey' | 'altKey', boolean>> = {}) => ({ key: name, ctrlKey: false, metaKey: false, altKey: false, ...held })
  it('copy, reload, another tab: the browser keeps them; they are no answer', () => {
    for (const one of [key('c', { ctrlKey: true }), key('r', { metaKey: true }), key('ArrowLeft', { altKey: true }), key('F5'), key('Control'), key('Shift')]) expect(ofTheBrowser(one), one.key).toBe(true)
  })
  it('Ctrl K is ours: the search does not open over a person who is hurt; Enter and space are judged whatever is held with them', () => {
    for (const one of [key('k', { ctrlKey: true }), key('K', { metaKey: true }), key('Enter', { ctrlKey: true }), key(' ', { metaKey: true }), key('a'), key('Tab')]) expect(ofTheBrowser(one), one.key).toBe(false)
    expect(type(handsAt(T), [['Tab', 3_000], ['k', 3_400], ['Enter', 3_600]]).took).toEqual(['Tab'])
  })
})

it('back at this window: what the hands typed in the other one is no answer here, wherever the cursor stood', () => {
  const ready = type(handsAt(T), [['Tab', 3_000]]).hands
  const back = backAtTheKeys(ready, T + 60_000)
  expect(type(back, [['Enter', 60_200], [' ', 60_500]]).took).toEqual([])
  expect(type(back, [['Tab', 61_100], ['Enter', 61_300]]).took).toEqual(['Tab', 'Enter'])
})

it('the page takes the cursor itself and gives it to no answer', () => {
  const view = readFileSync(new URL('./view/HurtScreenView.tsx', import.meta.url), 'utf8')
  expect(view).toContain('initialFocus="dialog"')
  expect(view).toContain('const said = useStray(model.key, actions.onClose)')
  // Everybody is called anew every two minutes: that is the same page, and swallows no press that is being made.
  expect(readFileSync(new URL('./HurtScreen.tsx', import.meta.url), 'utf8')).toContain("key: `${alarm.call.id}:${alarm.nobodyThere ? 'there' : 'first'}`")
  expect(view).not.toMatch(/autofocus/i)
})

describe('another window that opens after the page', () => {
  afterEach(() => vi.unstubAllGlobals())
  it('never covers it: the page opens anew above it when it lies under it, and does nothing else', () => {
    let changed: () => void = () => undefined
    let covered = false
    const observed: unknown[] = []
    vi.stubGlobal('MutationObserver', class {
      constructor(look: () => void) { changed = look }
      observe = (_: unknown, what: unknown) => void observed.push(what)
      disconnect = () => undefined
    })
    vi.stubGlobal('document', { body: {}, querySelector: (which: string) => (which === `.${HURT_WINDOW}` ? { closest: (what: string) => (covered && what === '[inert]' ? {} : null) } : null) })
    const times: number[] = []
    watchCovered(() => times.push(1))
    expect(observed).toEqual([{ subtree: true, attributes: true, attributeFilter: ['inert'] }])
    changed()
    expect(times).toHaveLength(0)
    covered = true
    changed()
    expect(times).toHaveLength(1)
  })
  it('is wired: the number of times it opened is the key of its view', () => {
    expect(readFileSync(new URL('./HurtScreen.tsx', import.meta.url), 'utf8')).toMatch(/const opened = useOnTop\(shown\)[\s\S]*<HurtScreenView\s+key=\{opened\}/)
  })
})

it('on a touch screen no answer stands at the foot of the page, where the keyboard of a person who types had its Enter', () => {
  const css = readFileSync(new URL('./hurt-screen.css', import.meta.url), 'utf8')
  const touch = css.slice(css.indexOf('@media (max-width: 760px), (pointer: coarse) {'))
  expect(touch).toMatch(/\.fw-hurt-screen > \.nds-modal-f \{\s*display: none;/)
  expect(touch).toMatch(/\.fw-hurt-touch \{\s*display: grid;/)
  expect(Number(touch.match(/\.fw-hurt-come \{[^}]*min-height: (\d+)px;/)?.[1])).toBeGreaterThanOrEqual(56)
  // The two that close or leave the page stand under the title, above the words and the answer: a keyboard's suggested words lie lower.
  const view = readFileSync(new URL('./view/HurtScreenView.tsx', import.meta.url), 'utf8')
  const page = view.slice(view.indexOf('<div className="fw-hurt" role="alert">'))
  expect(page.indexOf('fw-hurt-others">{others}')).toBeGreaterThan(0)
  expect(page.indexOf('fw-hurt-others">{others}')).toBeLessThan(page.indexOf('fw-hurt-where'))
  expect(page.match(/\{others\}/g)).toHaveLength(1)
  // At the desk only the foot shows them.
  expect(css.slice(0, css.indexOf('@media'))).toMatch(/\.fw-hurt-touch,\s*\.fw-hurt-touch-only \{\s*display: none;/)
  // A phone has no Tab key: it reads other words.
  expect(css).toMatch(/@media \(max-width: 760px\), \(pointer: coarse\) \{\s*\.fw-hurt-desk-only \{\s*display: none;/)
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

describe('the siren', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })
  /**
   * A browser's sound on a page nobody has touched: it refuses no `resume()`, it keeps every one of them waiting and settles them together at
   * the first touch.
   */
  function browser() {
    const seen = { notes: 0, asked: 0, touch: () => undefined as void }
    class Sound {
      state = 'suspended'
      currentTime = 0
      destination = {}
      onstatechange: (() => void) | null = null
      private waiting: (() => void)[] = []
      constructor() {
        seen.touch = () => {
          this.state = 'running'
          for (const settle of this.waiting.splice(0)) settle()
          this.onstatechange?.()
        }
      }
      resume = () => {
        seen.asked += 1
        return this.state === 'running' ? Promise.resolve() : new Promise<void>((settle) => this.waiting.push(settle))
      }
      close = async () => undefined
      createGain = () => ({ gain: { setValueAtTime: () => undefined, exponentialRampToValueAtTime: () => undefined }, connect: (to: unknown) => to })
      createOscillator = () => ({ type: '', frequency: { value: 0 }, connect: (to: unknown) => to, start: () => void (seen.notes += 1), stop: () => undefined })
    }
    vi.useFakeTimers()
    vi.stubGlobal('window', { AudioContext: Sound, setInterval, clearInterval, addEventListener: () => undefined, removeEventListener: () => undefined })
    return seen
  }

  it('of a page nobody has touched for ten minutes begins at the first touch with one siren, not with one for each beat it waited', async () => {
    const sound = browser()
    const silent: boolean[] = []
    const stop = startSiren((is) => silent.push(is))
    await vi.advanceTimersByTimeAsync(600_000)
    expect(sound.notes).toBe(0)
    expect(sound.asked).toBeGreaterThan(100)
    expect(silent.at(-1)).toBe(true)
    // The browser counts a press as a touch, whoever stops its event.
    sound.touch()
    await vi.advanceTimersByTimeAsync(0)
    expect(sound.notes).toBe(2)
    expect(silent.at(-1)).toBe(false)
    stop()
  })

  it('goes on with two notes on each beat, and is quiet once it is stopped', async () => {
    const sound = browser()
    const stop = startSiren(() => undefined)
    sound.touch()
    await vi.advanceTimersByTimeAsync(0)
    const first = sound.notes
    await vi.advanceTimersByTimeAsync(1_400 * 3)
    expect(sound.notes - first).toBe(6)
    stop()
    await vi.advanceTimersByTimeAsync(5_000)
    expect(sound.notes - first).toBe(6)
  })
})
