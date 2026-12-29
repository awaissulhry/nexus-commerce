import { onNavigation, onTakenBack } from '../router-guard/navigation'
import { answered, arrived, goes, HERE, wordsFor, type Going } from './on-its-way'

/** On what was pressed, while its page is on the way. */
export const GOING = 'data-fw-going'
const LOOK_MS = 60
const PARTS = 'a[href], button, [role="tab"], [role="button"], [role="menuitem"], [role="option"], .ag-row'

/** React holds a part hidden until everything in it is here, its words too. */
const seen = (part: Element): boolean => (part as HTMLElement).style?.display !== 'none'
const DRAWN = 'svg, img, canvas, [aria-busy="true"]'
/** Something is drawn where the pages stand: words, a picture, or that it reads. A page whose program is still on the way is empty. */
export const stands = (document: Pick<Document, 'getElementById'>): boolean => {
  const main = document.getElementById('main-content')
  return main === null || [...main.children].some((part) => seen(part) && ((part.textContent ?? '').trim() !== '' || part.matches(DRAWN) || part.querySelector(DRAWN) !== null))
}

/** Shows on `line` what is on its way. Returns the way back. */
export function watchGoing(page: Window, line: HTMLElement): () => void {
  let now: Going = HERE
  let pressed: { readonly at: number; readonly part: Element | null } | null = null
  let marked: Element | null = null
  let timer = 0
  const address = (): string => `${page.location.pathname}${page.location.search}`

  const show = (): void => {
    const words = wordsFor(now, { at: Date.now(), online: page.navigator.onLine, floor: page.document.documentElement.dataset.density === 'floor' })
    if (line.dataset.words !== words) line.dataset.words = words
    line.toggleAttribute('data-on', now.kind === 'going')
    if (now.kind === 'here' && marked) {
      marked.removeAttribute(GOING)
      marked = null
    }
  }
  const look = (): void => {
    now = arrived(now, { at: Date.now(), address: address(), stands: stands(page.document), online: page.navigator.onLine })
    show()
    if (now.kind === 'here') {
      page.clearInterval(timer)
      timer = 0
    }
  }
  const press = (event: Event): void => {
    // A key that types presses nothing.
    if (event instanceof KeyboardEvent && event.key !== 'Enter' && event.key !== ' ') return
    pressed = { at: Date.now(), part: event.target instanceof Element ? event.target.closest(PARTS) : null }
  }
  const stopHearing = onNavigation((to, answer) => {
    now = goes(now, { at: Date.now(), address: address(), to, pressedAt: pressed?.at ?? null })
    // Another request beside the page that is on its way (a "Save" that reads this page anew): its button is not the one that opens it.
    if (now.kind === 'here' || now.to !== to) return
    if (pressed?.part && pressed.part !== marked) {
      marked?.removeAttribute(GOING)
      marked = pressed.part
      marked.setAttribute(GOING, '')
    }
    show()
    timer ||= page.setInterval(look, LOOK_MS)
    void answer.then(
      () => (now = answered(now, to, Date.now())),
      // Refused by the guard: a full page load follows, and this page goes away. No network: Next asks again, and that request comes here too.
      () => undefined,
    )
  })
  const stopEndings = onTakenBack(() => {
    now = HERE
    show()
  })
  for (const kind of ['pointerdown', 'click', 'keydown'] as const) page.addEventListener(kind, press, { capture: true, passive: true })
  return () => {
    stopHearing()
    stopEndings()
    page.clearInterval(timer)
    marked?.removeAttribute(GOING)
    for (const kind of ['pointerdown', 'click', 'keydown'] as const) page.removeEventListener(kind, press, { capture: true })
  }
}
