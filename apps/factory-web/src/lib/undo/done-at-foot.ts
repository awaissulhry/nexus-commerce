/**
 * "The size range is saved." A page said what an act did in a bar over its content: in the moment after the press the bar pushed everything down, and when
 * it went everything jumped up again, so the next press met another line than the one the person aimed at; and who had scrolled never saw the bar.
 *
 * What an act did stands at the foot (./foot.ts), and nothing is pushed. New pages say it there themselves (./ActLine.tsx). For every other page this does
 * it, in one place: a bar that says "done" and has no other button than the one that closes it is lifted into the browser's top layer and stands at the foot,
 * over the messages with "Undo". It stays the page's own element: read out as before, closed as before, never cut, over no bar, chat or window button. It
 * goes by itself after a while, by its own button, unless somebody is at it. While it stands, the page has so much room at its end that its last button can be
 * scrolled out from under it.
 *
 * What warns, what did not go, and what is to open or to copy stays where the page has it: that must be read. So does a line that `ActLine` keeps on purpose.
 */
import { buttonsOf, seenOn, standOf } from './foot'
import { topWindow } from './windows'

const DONE = '.nds-banner.success'
const PRESSES = 'button, a[href], input, select, textarea, [role="button"], [role="link"]'
/** What is to be copied or shown to somebody. */
const TO_KEEP = 'code, pre, img, svg.fw-qr, canvas'
/** The words of the button that closes a notice, as the pages write them (a test reads them from the lists of words). */
export const CLOSES: ReadonlySet<string> = new Set(['Close', 'Dismiss', 'Done', 'Hide', 'Archivia', 'Chiudi', 'Chiudi avviso', "Chiudi l'avviso", 'Fatto', 'Nascondi', 'Scarta', 'مکمل'])

/** So long a notice stands: two sentences are read in the least of it. */
const LEAST_MS = 12_000
const LETTER_MS = 90
const MOST_MS = 30_000
export const standsFor = (words: string): number => Math.min(MOST_MS, Math.max(LEAST_MS, words.trim().length * LETTER_MS))

const GAP = 8
const EDGE = 12
/** A press beside it may have said the same words again, and nobody can hear that: so long it stands from that press on, but no longer than MOST_ALL_MS in all. */
const AGAIN_MS = 6_000
const MOST_ALL_MS = 60_000
/** A click of its own that found no ear is tried again after this. */
const ONCE_MORE_MS = 3_000
/** The browser takes the focus away before it takes the bar out of the page: so shortly after that, the keys were still on it. */
const JUST_LEFT_MS = 50
/** With a finger nobody "leaves": so long after a touch it counts as somebody being there. */
const TOUCH_MS = 6_000

const wordsOf = (one: Element): string => (one.textContent ?? '').trim().replace(/\s+/g, ' ')

/** The button that closes a bar that only says "done"; null: the bar stays where the page has it. */
export function closerOf(bar: Element): HTMLElement | null {
  if (!bar.matches(DONE) || bar.closest('[data-stays]') || bar.querySelector(TO_KEEP)) return null
  const presses = bar.querySelectorAll<HTMLElement>(PRESSES)
  if (presses.length !== 1) return null
  const one = presses[0]!
  return one.matches('.nds-banner-dismiss') || CLOSES.has(wordsOf(one)) || CLOSES.has(one.getAttribute('aria-label') ?? '') ? one : null
}

export interface Room {
  readonly at: 'top' | 'foot'
  /** From that edge of the page to the first bar of the stack. */
  readonly off: number
  readonly left: number
  readonly right: number
}

/** Where the bars of one place stand, the newest at the edge: each one's distance from it. */
export function stacked(room: Room, heights: readonly number[]): readonly number[] {
  let off = room.off
  return heights.map((high) => {
    const mine = off
    off += high + GAP
    return mine
  })
}

/** What scrolls in the office and in the portal: the page under its bars, not the window of the browser. */
const PAGE = '.fw-office-page, .fw-ppage'

export interface Scroll {
  readonly scrollTop: number
  readonly clientHeight: number
  readonly scrollHeight: number
}

/**
 * So much room the page has at its end while bars stand over it, so that its last buttons can be scrolled out from under them. `had`: the room that is there
 * now. A page that does not scroll gets none: a scroll bar that comes makes every line narrower.
 */
export const roomAtEnd = (page: Scroll, had: number, takes: number): number => (page.scrollHeight - had > page.clientHeight ? Math.ceil(takes) : 0)

/** The room may go without a jump: the person does not stand in it. */
export const roomIsFree = (page: Scroll, had: number): boolean => page.scrollTop + page.clientHeight <= page.scrollHeight - had + 1

interface Held {
  readonly bar: HTMLElement
  /** The window it was said in; null: the page. */
  readonly window: HTMLElement | null
  words: string
  left: number
  since: number | null
  timer: ReturnType<typeof setTimeout> | undefined
  over: boolean
  within: boolean
  /** Where the keys were before they came to it. */
  cameFrom: HTMLElement | null
  /** When the keys left it for nothing. */
  leftFor: number
  readonly came: number
  touched: number
  readonly stop: () => void
  /** What came with this bar and holds nothing but it: without the bar it would still ask for the gap of its row. */
  readonly shells: readonly HTMLElement[]
}

/** From now until it is stopped: every "done" that a page brings stands at the foot. */
export function doneAtFoot(page: Document = document): () => void {
  const view = page.defaultView!
  if (typeof HTMLElement.prototype.showPopover !== 'function') return () => undefined
  const held: Held[] = []
  let frame = 0
  /** The room at the page's end, and how far from the foot the page's OWN bars ask these to stand: not the keys of a phone, they go again. */
  let end: { readonly of: HTMLElement; readonly high: number; readonly off: number } | null = null

  /** `over`: from the foot of the window to over the highest bar. A bar of the page itself that sticks at its foot goes up with the page's end, over these. */
  const giveRoom = (over: number, own: number) => {
    const of = page.querySelector<HTMLElement>(PAGE)
    if (!of || (end && end.of !== of)) noRoom()
    if (!of) return
    const had = end?.high ?? 0
    const high = roomAtEnd(of, had, over - (view.innerHeight - of.getBoundingClientRect().bottom))
    const off = Math.max(own, end?.off ?? 0)
    // Less of it only where nobody stands in it: what one is about to press never slips.
    if (high === had || (high < had && !roomIsFree(of, had - high))) {
      if (end) end = { ...end, off }
      return
    }
    if (high === 0) return noRoom()
    of.style.setProperty('--fw-done-room', `${high}px`)
    if (!end) of.addEventListener('scroll', maybeNoRoom, { passive: true })
    end = { of, high, off }
  }
  const noRoom = () => {
    end?.of.style.removeProperty('--fw-done-room')
    end?.of.removeEventListener('scroll', maybeNoRoom)
    end = null
  }
  /** The bars are gone, and the person has left the end of the page. */
  const maybeNoRoom = () => {
    if (end && !held.some((one) => one.window === null) && roomIsFree(end.of, end.high)) noRoom()
  }

  // While nobody looks (another tab of the browser is in front) no time runs: who comes back reads that it was sent.
  const runs = (one: Held) => page.visibilityState === 'visible' && !one.over && !one.within && view.performance.now() - one.touched > TOUCH_MS && one.bar.dataset.done !== 'away'
  const wind = (one: Held) => {
    clearTimeout(one.timer)
    const now = view.performance.now()
    if (one.since !== null) one.left -= now - one.since
    one.since = runs(one) ? now : null
    if (one.since !== null) one.timer = setTimeout(() => close(one), Math.max(0, one.left))
    else if (now - one.touched <= TOUCH_MS) one.timer = setTimeout(() => wind(one), TOUCH_MS + 50)
  }
  const close = (one: Held) => {
    closerOf(one.bar)?.click()
    one.left = ONCE_MORE_MS
    one.since = null
    if (one.bar.isConnected) wind(one)
  }
  const letGo = (one: Held) => {
    clearTimeout(one.timer)
    one.stop()
    for (const shell of one.shells) delete shell.dataset.doneOnly
    held.splice(held.indexOf(one), 1)
    maybeNoRoom()
    if (!one.bar.isConnected) {
      // The keys were on it: they go back to where they came from, never to nothing.
      if ((one.within || view.performance.now() - one.leftFor < JUST_LEFT_MS) && (page.activeElement === null || page.activeElement === page.body)) (one.cameFrom?.isConnected ? one.cameFrom : page.getElementById('main-content'))?.focus({ preventScroll: true })
      return
    }
    if (one.bar.matches(':popover-open')) one.bar.hidePopover()
    one.bar.removeAttribute('popover')
    delete one.bar.dataset.done
  }

  const stand = () => {
    frame = 0
    for (const one of [...held]) if (!one.bar.isConnected || !closerOf(one.bar)) letGo(one)
    if (held.length === 0) return
    const top = topWindow(page)
    const seen = seenOn(page)
    // The keys of a phone's screen lie over the foot of the page: the page does not know, the browser does.
    const keys = view.visualViewport ? Math.max(0, view.innerHeight - view.visualViewport.height - view.visualViewport.offsetTop) : 0
    for (const place of new Set(held.map((one) => one.window))) {
      const here = held.filter((one) => one.window === place)
      // A window over the page (or over the window it was said in) has the word now: the notice waits, and so does its time.
      const away = place !== top
      for (const one of here) {
        const was = one.bar.dataset.done === 'away'
        one.bar.dataset.done = away ? 'away' : 'here'
        if (was !== away) wind(one)
      }
      if (away) continue
      const spot = standOf(seen)
      const measured = place ? inWindow(place, seen.height, keys) : onPage(page, spot, seen, keys)
      // At its end the page's own bar goes up and leaves the foot; it comes back with the next scroll, and nobody looks then. So these go no lower meanwhile.
      const room = !place && measured.at === 'foot' && end ? { ...measured, off: Math.max(measured.off, end.off) } : measured
      const newest = [...here].reverse()
      for (const one of newest) {
        one.bar.style.setProperty('--fw-done-left', `${Math.round(room.left)}px`)
        one.bar.style.setProperty('--fw-done-right', `${Math.round(room.right)}px`)
        one.bar.dataset.stands = room.at
      }
      const heights = newest.map((one) => one.bar.getBoundingClientRect().height)
      const offs = stacked(room, heights)
      if (!place && room.at === 'foot') giveRoom(offs.at(-1)! + heights.at(-1)! + GAP, spot.off + EDGE)
      newest.forEach((one, at) => one.bar.style.setProperty('--fw-done-off', `${Math.round(offs[at]!)}px`))
    }
  }
  const soon = () => {
    frame ||= view.requestAnimationFrame(stand)
  }

  /** `with_`: what React put into the page together with the bar (the bar itself, or what holds it). */
  const take = (bar: HTMLElement, with_: HTMLElement) => {
    // One that is gone again before its turn has nothing to say.
    if (!bar.isConnected || held.some((one) => one.bar === bar) || !closerOf(bar)) return
    const heard = new MutationObserver(() => {
      // The same bar says something new: its time begins again.
      const words = wordsOf(bar)
      if (words !== one.words) {
        one.words = words
        one.left = standsFor(words)
        one.since = null
        wind(one)
      }
      soon()
    })
    heard.observe(bar, { childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ['class'] })
    const comes = () => ((one.over = true), wind(one))
    const goes = () => ((one.over = false), wind(one))
    const enters = (event: FocusEvent) => {
      if (!one.within) one.cameFrom = event.relatedTarget instanceof HTMLElement ? event.relatedTarget : null
      one.within = true
      wind(one)
    }
    const leaves = (event: FocusEvent) => {
      one.within = false
      if (event.relatedTarget === null) one.leftFor = view.performance.now()
      wind(one)
    }
    const touches = (event: PointerEvent) => event.pointerType !== 'mouse' && ((one.touched = view.performance.now()), wind(one))
    bar.addEventListener('mouseenter', comes)
    bar.addEventListener('mouseleave', goes)
    bar.addEventListener('focusin', enters)
    bar.addEventListener('focusout', leaves)
    bar.addEventListener('pointerdown', touches)
    const words = wordsOf(bar)
    const shells: HTMLElement[] = []
    const one: Held = {
      bar,
      shells,
      window: bar.closest<HTMLElement>('.nds-modal, .nds-drawer, .nds-drawer-ovcard'),
      words,
      left: standsFor(words),
      since: null,
      timer: undefined,
      over: false,
      within: false,
      cameFrom: null,
      leftFor: -JUST_LEFT_MS * 2,
      came: view.performance.now(),
      touched: -TOUCH_MS * 2,
      stop: () => {
        heard.disconnect()
        bar.removeEventListener('mouseenter', comes)
        bar.removeEventListener('mouseleave', goes)
        bar.removeEventListener('focusin', enters)
        bar.removeEventListener('focusout', leaves)
        bar.removeEventListener('pointerdown', touches)
      },
    }
    held.push(one)
    bar.popover = 'manual'
    bar.dataset.done = 'here'
    bar.showPopover()
    for (let up = bar.parentElement; up && with_.contains(up) && up.childElementCount === 1 && up.getBoundingClientRect().height === 0; up = up.parentElement) {
      up.dataset.doneOnly = ''
      shells.push(up)
    }
    stand()
    wind(one)
  }

  const watch = new MutationObserver((changes) => {
    // What went is let go before the page is drawn: another line may come into its place in the same moment.
    for (const one of [...held]) if (!one.bar.isConnected) letGo(one)
    for (const change of changes)
      for (const node of change.addedNodes) {
        if (!(node instanceof HTMLElement)) continue
        if (node.matches(DONE)) take(node, node)
        else for (const bar of node.querySelectorAll<HTMLElement>(DONE)) take(bar, node)
      }
    if (held.length > 0) soon()
  })
  watch.observe(page.body, { childList: true, subtree: true })
  const windAll = () => held.forEach(wind)
  const pressed = (event: Event) => {
    if (!event.isTrusted || (event instanceof KeyboardEvent && event.key !== 'Enter' && event.key !== ' ')) return
    const now = view.performance.now()
    for (const one of held) {
      if (one.bar.contains(event.target as Node | null) || now - one.came > MOST_ALL_MS) continue
      wind(one)
      one.left = Math.max(one.left, AGAIN_MS)
      wind(one)
    }
  }
  page.addEventListener('visibilitychange', windAll)
  page.addEventListener('pointerdown', pressed, true)
  page.addEventListener('keydown', pressed, true)
  view.addEventListener('resize', soon)
  view.visualViewport?.addEventListener('resize', soon)
  return () => {
    watch.disconnect()
    page.removeEventListener('visibilitychange', windAll)
    page.removeEventListener('pointerdown', pressed, true)
    page.removeEventListener('keydown', pressed, true)
    view.removeEventListener('resize', soon)
    view.visualViewport?.removeEventListener('resize', soon)
    view.cancelAnimationFrame(frame)
    for (const one of [...held]) letGo(one)
    noRoom()
  }
}

function onPage(page: Document, stand: ReturnType<typeof standOf>, seen: ReturnType<typeof seenOn>, keys: number): Room {
  const { at, off, side, start = 0 } = stand
  // Over the messages with "Undo" that stand there now.
  const undo = Array.from(page.querySelectorAll('body > .nds-toasts > .nds-toast'), (one) => one.getBoundingClientRect()).filter((box) => box.height > 0)
  const taken = undo.length === 0 ? 0 : at === 'foot' ? seen.height - Math.min(...undo.map((box) => box.top)) + GAP : Math.max(...undo.map((box) => box.bottom)) + GAP
  return { at, off: at === 'foot' ? Math.max(off + EDGE, keys + GAP, taken) : Math.max(off + GAP, taken), left: start + EDGE, right: side + EDGE }
}

/** In a window: over its buttons, as wide as the window has room. */
function inWindow(window: HTMLElement, height: number, keys: number): Room {
  const box = window.getBoundingClientRect()
  const buttons = buttonsOf(window)
  const page = window.ownerDocument.documentElement.clientWidth
  return { at: 'foot', off: Math.max(height - (buttons?.top ?? box.bottom) + GAP, keys + GAP), left: box.left + EDGE, right: page - box.right + EDGE }
}
