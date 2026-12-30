import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { followTop, topWindow, type Stands } from './windows'

/**
 * Where an Undo stands: in the open window on top, above its buttons, else at the foot of the page. A few plain objects stand for the page (the
 * parts of an element these rules use); the windows look and behave as the design system's (the last one opened makes the others inert).
 */

class El {
  readonly children: El[] = []
  readonly dataset: Record<string, string> = {}
  parent: El | null = null
  className = ''
  inert = false
  constructor(readonly ownerDocument: Page) {}
  get classList() {
    return { contains: (name: string) => this.className.split(' ').includes(name) }
  }
  get childElementCount() {
    return this.children.length
  }
  get isConnected(): boolean {
    return this === this.ownerDocument.body || (this.parent?.isConnected ?? false)
  }
  insertBefore(child: El, before: El | null) {
    child.remove()
    this.children.splice(before ? this.children.indexOf(before) : this.children.length, 0, child)
    child.parent = this
    return child
  }
  remove() {
    if (this.parent) this.parent.children.splice(this.parent.children.indexOf(this), 1)
    this.parent = null
  }
  closest(selector: string): El | null {
    expect(selector).toBe('[inert]')
    return this.inert ? this : (this.parent?.closest(selector) ?? null)
  }
  focus() {
    this.ownerDocument.activeElement = this
  }
  matches(selector: string): boolean {
    return selector.split(', ').some((name) => this.classList.contains(name.slice(1)))
  }
}

class Page {
  readonly body = new El(this)
  activeElement: El | null = this.body
  looks = new Set<() => void>()
  createElement = () => new El(this)
  querySelectorAll = () => this.body.children.flatMap((backdrop) => backdrop.children.filter((child) => child.className.includes('nds-modal')))
  /** Something changed in the page: whoever watches it looks. */
  changed() {
    for (const look of [...this.looks]) look()
  }
  /** A window opens on top, with its body and (mostly) its buttons. */
  open(buttons = true, name = ''): El {
    const backdrop = this.body.insertBefore(new El(this), null)
    const window = backdrop.insertBefore(new El(this), null)
    window.className = `nds-modal md ${name}`.trim()
    for (const part of ['nds-modal-h', 'nds-modal-b', ...(buttons ? ['nds-modal-f'] : [])]) window.insertBefore(new El(this), null).className = part
    this.onTop()
    return window
  }
  close(window: El) {
    window.parent!.remove()
    this.onTop()
  }
  private onTop() {
    this.body.children.forEach((backdrop, index, all) => (backdrop.inert = index < all.length - 1))
    this.changed()
  }
}

const parts = (window: El): string[] => window.children.map((child) => child.className)
/** The numbers of the messages in a window, from the top. */
const messages = (window: El): string[] => window.children.find((child) => child.className === 'fw-undo-window')?.children.map((slot) => slot.dataset.number!) ?? []

describe('an Undo stands where it can be pressed', () => {
  let page: Page
  beforeEach(() => {
    vi.useFakeTimers({ now: 0 })
    page = new Page()
    vi.stubGlobal('document', page)
    vi.stubGlobal(
      'MutationObserver',
      class {
        constructor(readonly look: () => void) {}
        observe() {
          page.looks.add(this.look)
        }
        disconnect() {
          page.looks.delete(this.look)
        }
      },
    )
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  /** A message is said: its places one after the other, and the way to end it. */
  function say(number: number, text = () => 'done') {
    const places: Stands[] = []
    const end = followTop(number, text, (stands) => places.push(stands))
    const now = () => places.at(-1)!
    return { places, end, now, slot: () => now().slot as unknown as El | null }
  }

  it.each(['fw-hurt-screen', 'fw-hurt-coming'])('%s takes no message in: it waits at the foot, under it, and comes back to the window below when it closes. It is a window all the same: a notice that waits for one waits', (name) => {
    const below = page.open()
    const undo = say(1)
    expect(messages(below)).toEqual(['1'])
    const hurt = page.open(true, name)
    expect([undo.slot(), parts(hurt).includes('fw-undo-window')]).toEqual([null, false])
    // ./done-at-foot.ts asks this before it draws over the page.
    expect(topWindow(page as unknown as ParentNode)).toBe(hurt)
    page.close(hurt)
    expect(messages(below)).toEqual(['1'])
  })

  it('no window: at the foot of the page, and nothing is put anywhere', () => {
    const bar = say(1)
    expect(bar.places).toEqual([{ slot: null, heard: null }])
    expect(page.body.children).toEqual([])
  })

  it('a window that stays open: inside it, between its body and its buttons; without buttons, at its end', () => {
    const window = page.open()
    const bar = say(1)
    expect(parts(window)).toEqual(['nds-modal-h', 'nds-modal-b', 'fw-undo-window', 'nds-modal-f'])
    expect(messages(window)).toEqual(['1'])
    bar.end()
    expect(parts(window)).toEqual(['nds-modal-h', 'nds-modal-b', 'nds-modal-f'])
    page.close(window)
    const bare = page.open(false)
    say(2)
    expect(parts(bare)).toEqual(['nds-modal-h', 'nds-modal-b', 'fw-undo-window'])
  })

  it('a window opens over the message: the message goes into it; it closes in between: back at the foot; said once in all', () => {
    const bar = say(1)
    vi.advanceTimersByTime(2_000)
    const window = page.open()
    expect(messages(window)).toEqual(['1'])
    expect(bar.now().heard).toBe('done')
    vi.advanceTimersByTime(2_000)
    page.close(window)
    expect(bar.now()).toEqual({ slot: null, heard: 'done' })
    // Heard once is heard: a window that is there only for a moment changes nothing of it.
    page.close(page.open())
    expect(bar.places.map((place) => place.heard)).toEqual([null, 'done', 'done', 'done', 'done'])
    // Any other change of the page moves nothing.
    page.changed()
    expect(bar.places).toHaveLength(5)
  })

  it('two orders one after the other: the first Undo stands in the window of the second; then both, the newest first', () => {
    const first = page.open()
    page.close(first)
    const bar = say(1)
    const second = page.open()
    expect(messages(second)).toEqual(['1'])
    say(2)
    expect(messages(second)).toEqual(['2', '1'])
    // A third window over the second: both go with it, in the same order.
    const third = page.open()
    expect([messages(second), messages(third)]).toEqual([[], ['2', '1']])
    expect(parts(second)).not.toContain('fw-undo-window')
    bar.end()
    expect(messages(third)).toEqual(['2'])
    page.close(third)
    expect(messages(second)).toEqual(['2'])
  })

  it('a text that stood only for a moment was not heard, and a new text is always said', () => {
    const window = page.open()
    let text = 'done'
    const bar = say(1, () => text)
    page.close(window)
    expect(bar.now().heard).toBeNull()
    vi.advanceTimersByTime(3_000)
    text = 'lost'
    page.open()
    expect(bar.now().heard).toBe('lost')
  })

  it('its button had the focus: the window keeps it when the message is over, never the page under it', () => {
    const window = page.open()
    const bar = say(1)
    page.activeElement = page.body // what a browser does when the button that had the focus is taken away
    bar.end()
    expect(page.activeElement).toBe(window)
    const own = page.createElement()
    const next = say(2)
    page.activeElement = own
    next.end()
    expect(page.activeElement).toBe(own)
  })

  it('in a window it takes a row of its own (it covers no button), it is on no paper, and the foot of the page is empty meanwhile', () => {
    const css = readFileSync(new URL('./undo.css', import.meta.url), 'utf8')
    expect(css).toMatch(/\.fw-undo-window \{[^}]*flex: none;/)
    expect(css).not.toMatch(/\.fw-undo-window[^{]*\{[^}]*position:/)
    expect(css).toMatch(/@media print \{\s*\.fw-undo-window \{\s*display: none;/)
    expect(css).toMatch(/\.nds-toast:has\(\.fw-undo-away\) \{\s*display: none;/)
  })
})
