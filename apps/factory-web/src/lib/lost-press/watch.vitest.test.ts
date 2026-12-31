import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CLICK_WITHIN_MS } from './lost-press'
import { watchLostPresses } from './watch'

/** A button of a small page. The rule was also looked at in a real browser, with a mouse and with a finger: the moves there are the same as here. */
class Part {
  isConnected = true
  disabled = false
  readonly pressed: MouseEvent[] = []
  constructor(public textContent: string) {}
  closest(asked: string): Part | null {
    return asked.startsWith('button') ? this : null
  }
  matches(asked: string): boolean {
    return asked === ':disabled' && this.disabled
  }
  contains(other: unknown): boolean {
    return other === this
  }
  getAttribute(): null {
    return null
  }
  checkVisibility(): boolean {
    return true
  }
  dispatchEvent(event: MouseEvent): boolean {
    this.pressed.push(event)
    return true
  }
}

class Click {
  constructor(
    readonly type: string,
    readonly how: { readonly detail: number },
  ) {}
}

/** A page with these buttons; `finger` goes down on one, `meanwhile` something happens, and it comes up; `falls`: where the browser's own click falls (null: none comes). */
function pageOf(parts: Part[], pathname = '/w/XX/sales/orders/new') {
  const heard = new Map<string, (event: unknown) => void>()
  const windows: { checkVisibility: () => boolean; contains: () => boolean }[] = []
  const location = { pathname }
  const page = {
    location,
    document: { querySelectorAll: (asked: string) => (asked.includes('aria-modal') ? windows : parts.filter((one) => one.isConnected)) },
    performance: { now: () => Date.now() },
    setTimeout: (work: () => void, wait: number) => setTimeout(work, wait),
    clearTimeout: (id: ReturnType<typeof setTimeout>) => clearTimeout(id),
    addEventListener: (kind: string, hear: (event: unknown) => void) => void heard.set(kind, hear),
    removeEventListener: () => undefined,
  }
  watchLostPresses(page as unknown as Window)
  const send = (kind: string, target: Part | null, more: object = {}) => {
    const event = { isTrusted: true, isPrimary: true, button: 0, detail: 1, pointerType: 'mouse', clientX: 10, clientY: 10, target, defaultPrevented: false, stopped: false, preventDefault: () => void (event.defaultPrevented = true), stopImmediatePropagation: () => void (event.stopped = true), ...more }
    heard.get(kind)?.(event)
    return event
  }
  return { send, parts, windows, location, over: () => vi.advanceTimersByTime(CLICK_WITHIN_MS.touch + 10) }
}

describe('a press whose button moved or was built anew under the finger', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('Element', Part)
    vi.stubGlobal('Node', Part)
    vi.stubGlobal('MouseEvent', Click)
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('no click came: the button gets it, once, as a click of a finger that the page’s own rules can judge', () => {
    const give = new Part('Give it')
    const { send, over } = pageOf([give])
    send('pointerdown', give)
    vi.advanceTimersByTime(100)
    send('pointerup', null)
    expect(give.pressed).toHaveLength(0)
    over()
    expect(give.pressed.map((one) => (one as unknown as Click).how.detail)).toEqual([1])
  })
  it('the click fell on what lies there now: that one never hears it, the button of the finger does', () => {
    const [give, other] = [new Part('Give it'), new Part('Delete')]
    const { send, over } = pageOf([give, other])
    send('pointerdown', give)
    send('pointerup', other)
    const fell = send('click', other)
    expect(fell.stopped && fell.defaultPrevented).toBe(true)
    over()
    expect([give.pressed.length, other.pressed.length]).toEqual([1, 0])
  })
  it('the button was built anew: the new one gets it; the browser’s late click after it is the same press', () => {
    const give = new Part('Give it')
    const page = pageOf([give])
    page.send('pointerdown', give, { pointerType: 'touch' })
    give.isConnected = false
    const anew = new Part('Give it')
    page.parts.push(anew)
    page.send('pointerup', null, { pointerType: 'touch' })
    page.over()
    expect([give.pressed.length, anew.pressed.length]).toEqual([0, 1])
    expect(page.send('click', anew).stopped).toBe(true)
  })
  it('a press that arrived is left alone, also when a rule of the page stops its click', () => {
    const give = new Part('Give it')
    const { send, over } = pageOf([give])
    send('pointerdown', give)
    send('pointerup', give)
    expect(send('click', give).stopped).toBe(false)
    over()
    expect(give.pressed).toHaveLength(0)
  })

  const never: ReadonlyArray<readonly [string, (page: ReturnType<typeof pageOf>, give: Part) => void]> = [
    ['the finger slid away', (page, give) => (page.send('pointerdown', give), page.send('pointerup', null, { clientY: 80 }))],
    ['it became a scroll', (page, give) => (page.send('pointerdown', give), page.send('pointercancel', give), page.send('pointerup', null))],
    ['the button acts at finger down', (page, give) => (page.send('pointerdown', give), page.send('mousedown', give, { defaultPrevented: true }), page.send('pointerup', null))],
    ['a rule of the page did not count it', (page, give) => (page.send('pointerdown', give, { defaultPrevented: true }), page.send('pointerup', null))],
    ['other words stand on it', (page, give) => (page.send('pointerdown', give), (give.textContent = 'Take it back'), page.send('pointerup', null))],
    ['it is held now', (page, give) => (page.send('pointerdown', give), (give.disabled = true), page.send('pointerup', null))],
    ['a window came over it', (page, give) => (page.send('pointerdown', give), page.windows.push({ checkVisibility: () => true, contains: () => false }), page.send('pointerup', null))],
    ['another page came', (page, give) => (page.send('pointerdown', give), (page.location.pathname = '/w/XX/home/today'), page.send('pointerup', null))],
    ['it opens in a new tab by the browser', (page, give) => (page.send('pointerdown', give, { metaKey: true }), page.send('pointerup', null))],
    ['the next press began', (page, give) => (page.send('pointerdown', give), page.send('pointerup', null), page.send('pointerdown', null))],
  ]
  for (const [why, doIt] of never)
    it(`not given: ${why}`, () => {
      const give = new Part('Give it')
      const page = pageOf([give])
      doIt(page, give)
      page.over()
      expect(give.pressed).toHaveLength(0)
    })
  it('not given on the floor: it has its own rules for a press', () => {
    const give = new Part('Next')
    const page = pageOf([give], '/floor')
    page.send('pointerdown', give)
    page.send('pointerup', null)
    page.over()
    expect(give.pressed).toHaveLength(0)
  })
  it('of two rows with the same words, one gone, nobody knows: not given', () => {
    const [first, second] = [new Part('Remove'), new Part('Remove')]
    const page = pageOf([first, second])
    page.send('pointerdown', first)
    first.isConnected = false
    page.send('pointerup', null)
    page.over()
    expect(second.pressed).toHaveLength(0)
  })
})
