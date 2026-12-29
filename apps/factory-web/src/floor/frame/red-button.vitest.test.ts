import { readdirSync, readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { looked, RED, redCalls, seenThere, SEEN_MS, type Look } from './red-button'
import { guardSamePlace } from './same-place'
import { TO_HELP } from './window-ground'

/** A red button calls at the first tap, always; a tap that was on its way to something else calls nobody. */

const BOX = { left: 16, top: 520, right: 374, bottom: 584 }
const ON = { x: 102, y: 547 }

describe('had they seen red under this finger as it came down?', () => {
  const every = (from: number, to: number, boxes: (at: number) => Look['boxes']): Look[] => Array.from({ length: (to - from) / 50 + 1 }, (_, n) => ({ at: from + n * 50, boxes: boxes(from + n * 50) }))

  it('for as long as an eye needs, in every look, at that point', () => {
    const looks = every(0, 1_000, (at) => (at >= 400 ? [BOX] : []))
    expect([420, 600, 640].map((at) => seenThere(looks, ON, at))).toEqual([false, false, false])
    expect([400 + SEEN_MS, 1_000].map((at) => seenThere(looks, ON, at))).toEqual([true, true])
    expect(seenThere(looks, { x: 102, y: 500 }, 1_000)).toBe(false)
    expect(seenThere([], ON, 1_000)).toBe(false)
  })

  it('a break begins anew; a red button drawn anew in its place, or another one there, does not', () => {
    expect(seenThere(every(0, 1_000, (at) => (at === 900 ? [] : [BOX])), ON, 1_000)).toBe(false)
    expect(seenThere(every(0, 1_000, (at) => [at < 700 ? BOX : { ...BOX, top: 480, bottom: 560 }]), ON, 1_000)).toBe(true)
  })

  it('a phone that stood still: what the page looked like after the finger came down says nothing of what they saw', () => {
    expect(seenThere([{ at: 0, boxes: [] }, { at: 50, boxes: [] }, { at: 1_100, boxes: [BOX] }], ON, 900)).toBe(false)
    expect(seenThere([{ at: 0, boxes: [BOX] }, { at: 1_100, boxes: [BOX] }], ON, 900)).toBe(true)
  })

  it('a second of looks is kept, and always the last one before it', () => {
    let looks: Look[] = []
    for (let at = 0; at <= 5_000; at += 50) looks = looked(looks, { at, boxes: [] })
    expect([looks[0]!.at, looks.at(-1)!.at]).toEqual([3_950, 5_000])
    expect(looked(looks, { at: 60_000, boxes: [] }).map((look) => look.at)).toEqual([5_000, 60_000])
  })

  it('not seen, it calls all the same: but not from another button, nor where the last press was', () => {
    for (const beganElsewhere of [false, true]) for (const nearLastPress of [false, true]) {
      expect(redCalls({ seen: true, beganElsewhere, nearLastPress })).toBe(true)
      expect(redCalls({ seen: false, beganElsewhere, nearLastPress })).toBe(!beganElsewhere && !nearLastPress)
    }
  })
})

describe('the guard of the floor, tap by tap', () => {
  afterEach(() => vi.unstubAllGlobals())

  /** A page of made-up buttons, each at its place; the first one of a place lies on top. */
  class Part {
    constructor(readonly name: string, readonly red: boolean, readonly box: typeof BOX, readonly inCard = false) {}
    closest = (selector: string) => (selector === RED ? (this.red ? this : null) : selector.includes('.fw-calls') ? (this.inCard ? this : null) : this)
    matches = (selector: string) => this.red && selector.includes(RED)
    getAttribute = () => this.name
    setAttribute = () => undefined
    removeAttribute = () => undefined
    getBoundingClientRect = () => this.box
  }
  const button = (name: string, box = BOX, over: { readonly red?: boolean; readonly inCard?: boolean } = {}) => new Part(name, over.red ?? /^red/.test(name), box, over.inCard)
  const LEADER = button('leader', { left: 16, top: 490, right: 187, bottom: 602 })
  const ELSEWHERE = button('elsewhere', { left: 16, top: 80, right: 374, bottom: 170 })

  function phone(...parts: Part[]) {
    vi.stubGlobal('Element', Part)
    const heard: Record<string, (event: object) => void> = {}
    const pressed: string[] = []
    const timers = new Map<number, { readonly at: number; readonly run: () => void }>()
    let now = 10_000
    let timer = 0
    let still = false
    let lies = parts
    const find = (x: number, y: number) => lies.find(({ box }) => x >= box.left && x <= box.right && y >= box.top && y <= box.bottom) ?? null
    const end = guardSamePlace({
      performance: { now: () => now },
      document: { elementFromPoint: find, querySelectorAll: () => lies.filter((part) => part.red) },
      addEventListener: (kind: string, run: (event: object) => void) => void (heard[kind] = run),
      removeEventListener: (kind: string) => void delete heard[kind],
      setInterval: () => ++timer,
      clearInterval: () => undefined,
      setTimeout: (run: () => void, ms: number) => (timers.set(++timer, { at: now + ms, run }), timer),
      clearTimeout: (id: number) => void timers.delete(id),
    } as unknown as Window)
    const wait = (ms: number) => {
      const until = now + ms
      for (;;) {
        const next = still ? undefined : [...timers].filter(([, one]) => one.at <= until).sort(([, a], [, b]) => a.at - b.at)[0]
        if (!next) break
        timers.delete(next[0])
        now = Math.max(now, next[1].at)
        next[1].run()
      }
      now = until
    }
    const down = (point = ON, over: { readonly finger?: number; readonly touched?: number } = {}) => heard.pointerdown!({ target: find(point.x, point.y), clientX: point.x, clientY: point.y, pointerId: over.finger ?? 1, timeStamp: over.touched ?? now })
    const up = (point = ON, over: { readonly finger?: number; readonly detail?: number } = {}) => {
      const target = find(point.x, point.y)
      let eaten = false
      heard.click!({ target, clientX: point.x, clientY: point.y, detail: over.detail ?? 1, pointerId: over.finger ?? 1, timeStamp: now, preventDefault: () => undefined, stopImmediatePropagation: () => void (eaten = true) })
      if (target && !eaten) pressed.push(target.name)
    }
    return {
      pressed, heard, timers, end, wait, down, up,
      now: () => now,
      /** The page draws other buttons. */
      draws: (...next: Part[]) => void (lies = next),
      /** The phone stands still: it looks at nothing until it goes on. */
      stands: (on: boolean) => void (still = on),
      tap: (point = ON) => (down(point), wait(20), up(point)),
      cancel: (finger = 1) => heard.pointercancel!({ pointerId: finger }),
    }
  }

  it('tapped twice, red under the second tap: nobody is called, however late the page brings the red button', () => {
    for (const late of [30, 300, 650, 900, 1_200, 9_000, 40_000])
      for (const after of [10, 80, 180]) {
        const one = phone(LEADER)
        one.tap()
        one.wait(late)
        one.draws(button('red'))
        one.wait(after)
        one.tap({ x: ON.x + 9, y: ON.y - 7 })
        expect(one.pressed, `red after ${late} ms, the tap ${after} ms later`).toEqual(['leader'])
      }
  })

  it('whoever hammers on the place in fear calls half a second after red came there, whatever the beat; whoever sees it and presses calls at once', () => {
    for (const beat of [120, 200, 400]) {
      const one = phone(LEADER)
      one.tap()
      one.wait(30)
      one.draws(button('red'))
      let ms = 0
      while (one.pressed.length < 2 && ms < 3_000) (one.wait(beat - 20), (ms += beat), one.tap())
      expect(one.pressed, `every ${beat} ms`).toEqual(['leader', 'red'])
      expect(ms, `every ${beat} ms`).toBeLessThanOrEqual(500)
    }
    const two = phone(LEADER)
    two.tap()
    two.wait(30)
    two.draws(button('red'))
    two.wait(400)
    two.tap()
    expect(two.pressed).toEqual(['leader', 'red'])
  })

  it('a first tap calls: of all taps; right after a press elsewhere, though red came a moment ago; where it lay all the time beside the last press', () => {
    const one = phone(button('red'))
    one.tap()
    const two = phone(ELSEWHERE)
    two.tap({ x: 102, y: 120 })
    two.wait(60)
    two.draws(ELSEWHERE, button('red'))
    two.wait(60)
    two.tap()
    const near = button('near', { left: 16, top: 460, right: 374, bottom: 519 })
    const three = phone(near, button('red'))
    three.tap({ x: 102, y: 510 })
    three.wait(400)
    three.tap({ x: 102, y: 530 })
    expect([one.pressed, two.pressed, three.pressed]).toEqual([['red'], ['elsewhere', 'red'], ['near', 'red']])
  })

  it('the page draws the red button anew under the finger, also as another one: it is the same red, and calls', () => {
    const one = phone(ELSEWHERE, button('red one'))
    one.tap({ x: 102, y: 120 })
    one.wait(500)
    one.down()
    one.draws(ELSEWHERE, button('red two', { ...BOX, top: 500 }))
    one.wait(20)
    one.up()
    expect(one.pressed).toEqual(['elsewhere', 'red two'])
  })

  it('a finger that came down on another button calls nobody, however long ago the last press was; one beside every button does', () => {
    const one = phone(LEADER, ELSEWHERE)
    one.tap({ x: 102, y: 120 })
    one.wait(5_000)
    one.down()
    one.draws(button('red'))
    one.wait(20)
    one.up()
    expect(one.pressed).toEqual(['elsewhere'])
    one.down({ x: 102, y: 590 })
    one.up({ x: 102, y: 583 })
    expect(one.pressed).toEqual(['elsewhere', 'red'])
  })

  it('the phone stood still: the finger touched the glass before red was there, and the phone comes to it late', () => {
    const one = phone(LEADER)
    one.tap()
    one.wait(60)
    one.stands(true)
    one.wait(700)
    const touched = 10_000 + 20 + 60 + 700
    one.draws(button('red'))
    one.wait(400)
    one.stands(false)
    one.down(ON, { touched })
    one.up()
    expect(one.pressed).toEqual(['leader'])
  })

  it('two fingers: each click is of its own finger; a finger that scrolled is forgotten', () => {
    const one = phone(ELSEWHERE, button('red'))
    one.tap({ x: 102, y: 120 })
    one.wait(1_000)
    one.down(ON, { finger: 7 })
    one.down({ x: 102, y: 120 }, { finger: 8 })
    one.up(ON, { finger: 7 })
    expect(one.pressed).toEqual(['elsewhere', 'red'])
    one.cancel(8)
    one.down({ x: 102, y: 120 }, { finger: 9 })
    one.cancel(9)
    one.up(ON, { finger: 10 })
    expect(one.pressed).toEqual(['elsewhere', 'red', 'red'])
  })

  it('a key and a screen reader have no finger, and call; in a card of the calls, where every other act rests for three seconds, the red button does not', () => {
    const one = phone(LEADER)
    one.tap()
    one.draws(button('red'))
    one.up(ON, { detail: 0 })
    expect(one.pressed).toEqual(['leader', 'red'])
    const two = phone(button('Yes, it was a mistake', BOX, { inCard: true }))
    two.tap()
    two.draws(button('red', BOX, { inCard: true }))
    for (let n = 0; n < 2; n++) (two.wait(380), two.tap())
    expect(two.pressed).toEqual(['Yes, it was a mistake', 'red', 'red'])
    const three = phone(button('Solved', BOX, { inCard: true }))
    three.tap()
    three.draws(button('Reopen', BOX, { inCard: true }))
    for (let n = 0; n < 4; n++) (three.wait(380), three.tap())
    expect(three.pressed).toEqual(['Solved'])
  })

  it('a window lies over a red button, and its own button is tapped twice: red was not seen under it, so nobody is called; seen, it calls', () => {
    const again = button('red: call again')
    for (const [taps, late] of [[1, 60], [1, 250], [2, 90]] as const) {
      const one = phone(button('Yes, the same person', { left: 30, top: 500, right: 360, bottom: 570 }), again)
      one.wait(4_000)
      one.tap()
      one.wait(late === 60 ? 0 : 20)
      one.draws(again)
      for (let n = 0; n < taps; n++) (one.wait(late), one.tap())
      expect(one.pressed, `${taps} more, after ${late} ms`).toEqual(['Yes, the same person'])
    }
    const two = phone(button('Yes, the same person'), again)
    two.tap()
    two.draws(again)
    two.wait(320)
    two.tap()
    expect(two.pressed).toEqual(['Yes, the same person', 'red: call again'])
  })

  it('a question comes in the place of the red button: its "another person" is no red button, and the second tap answers nothing', () => {
    const one = phone(button('red'))
    one.wait(2_000)
    one.tap()
    one.wait(60)
    one.draws(button('No, another person', BOX, { red: false }))
    for (let n = 0; n < 10; n++) (one.wait(100), one.tap())
    expect(one.pressed).toEqual(['red'])
    one.wait(1_000)
    one.tap()
    expect(one.pressed).toEqual(['red', 'No, another person'])
  })

  it('the first press of all, right beside a red button that lay there all the time, then the red button at once: it calls', () => {
    const one = phone(button('near', { left: 16, top: 460, right: 374, bottom: 519 }), button('red'))
    one.wait(1_000)
    one.tap({ x: 102, y: 510 })
    one.wait(60)
    one.tap({ x: 102, y: 530 })
    expect(one.pressed).toEqual(['near', 'red'])
  })

  it('looks often after a press, seldom while nobody presses, and ends whole', () => {
    const one = phone(LEADER)
    const next = () => Math.min(...[...one.timers.values()].map((timer) => timer.at)) - one.now()
    expect(next()).toBe(250)
    one.tap()
    expect(next()).toBe(50)
    one.wait(20_000)
    expect([one.timers.size, next() > 50]).toEqual([1, true])
    expect(Object.keys(one.heard).sort()).toEqual(['click', 'pointercancel', 'pointerdown'])
    one.end()
    expect([one.heard, one.timers.size]).toEqual([{}, 0])
  })
})

describe('no red button can miss its mark', () => {
  const floor = new URL('../', import.meta.url)
  const files = readdirSync(floor, { recursive: true, encoding: 'utf8' }).filter((path) => path.endsWith('.tsx') && !path.includes('.vitest.')).map((path) => ({ path: path.replaceAll('\\', '/'), text: readFileSync(new URL(path, floor), 'utf8') }))
  /** Every button of a file: its opening tag, up to the end of the arrow functions in it. */
  const buttons = (text: string) => [...text.matchAll(/<FloorButton\b[^]*?[^=]>\s*(?:\n|\{|$)/g)].map(([tag]) => tag)
  /** Red and no call: what each of them does. */
  const NO_CALL: Readonly<Record<string, string>> = {
    'alarm/view/AloneNoticeCard.tsx': 'who answers says that they go, or are there',
    'calls/view/SamePerson.tsx': 'answers a question that came in the place of the red button: the call is out already, and nobody in need waits for it',
    'tasks/help/view/HelpView.tsx': 'takes the own call back ("cancel")',
  }

  it('in everything about calls, help and accidents: a red button calls for a person who is hurt and says so, or stands here by name', () => {
    const without = files.filter(({ path }) => /^(?:calls|alarm|tasks\/help|tasks\/incident|basket\/help|frame)\//.test(path)).flatMap(({ path, text }) => buttons(text).filter((tag) => /variant="danger"/.test(tag) && !/data-(?:hurt-button|help)="true"/.test(tag)).map(() => path))
    expect(without.sort()).toEqual(Object.keys(NO_CALL).sort())
  })

  it('on the whole floor: whatever a button looks like, one that calls for a person who is hurt has the mark', () => {
    const calls = /hurt\.(?:press|another)\b|onPress\(false\)|type: 'callHelp'|HURT_TILE/
    const found = files.flatMap(({ path, text }) => buttons(text).filter((tag) => calls.test(tag)).map((tag) => ({ path, marked: tag.includes('data-hurt-button="true"') })))
    expect(found).toHaveLength(7)
    expect(found.filter((one) => !one.marked)).toEqual([])
    const marked = files.filter(({ text }) => text.includes('data-hurt-button="true"')).map(({ path }) => path).sort()
    expect(marked).toEqual(['calls/view/AnotherPerson.tsx', 'calls/view/ClosedHurt.tsx', 'calls/view/DeviceHurtCard.tsx', 'calls/view/HurtHere.tsx', 'tasks/help/view/HelpView.tsx', 'tasks/help/view/HurtButton.tsx', 'tasks/incident/view/IncidentParts.tsx'])
    expect(files.filter(({ text }) => text.includes('data-to-help')).map(({ path }) => path)).toEqual([])
    expect(TO_HELP).toContain(RED)
  })
})
