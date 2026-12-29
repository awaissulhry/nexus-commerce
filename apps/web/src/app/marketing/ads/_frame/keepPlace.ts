/** The most empty room under a page, as a part of what is seen of it: with more, a person would look at nothing. */
const MOST = 0.6
/** The empty room under the page that it needs to stay scrolled at `at` (none at its top): `content` = its height without that room, `view` = the height of the window on it. */
export const roomUnder = (at: number, view: number, content: number): number => { const px = Math.ceil(at + view - content); return at > 0 && px > 0 && px <= view * MOST ? px : 0 }

/** The browser scrolled, not the person: the page got shorter than where it was scrolled to, so it stands at its new end. */
export const wasPulled = (now: { at: number; height: number }, before: { at: number; height: number }, view: number): boolean =>
  now.at < before.at && now.height < before.height && now.at + view >= now.height - 1

/**
 * A page that gets shorter stays where it is. A filter that leaves two rows of fifty made the page shorter than it was
 * scrolled: the browser pulled everything down, and the open list that was pressed slid away from under the hand. Now the
 * page keeps its place with empty room under it, which goes as the person scrolls up. `room` is an empty box at its end.
 */
export function keepPlace(page: HTMLElement, room: HTMLElement): () => void {
  let last = { at: page.scrollTop, height: page.scrollHeight }, width = page.clientWidth
  // At once: with movements switched off a11y.css makes each change a very short transition, and the page is measured in it.
  room.style.transitionProperty = 'none'
  const put = (px: number) => { room.style.height = px ? `${px}px` : '' }
  // Where the page itself ends. `scrollHeight` does not say it when the page is shorter than the window on it.
  const end = () => room.getBoundingClientRect().top - page.getBoundingClientRect().top + page.scrollTop + (parseFloat(getComputedStyle(page).paddingBottom) || 0)
  const look = () => {
    const now = { at: page.scrollTop, height: page.scrollHeight }
    // Another width of the window: everything has another place anyway.
    if (page.clientWidth !== width) { width = page.clientWidth; put(0); last = { at: page.scrollTop, height: page.scrollHeight }; return }
    if (wasPulled(now, last, page.clientHeight)) { const { at } = last, px = roomUnder(at, page.clientHeight, end()); put(px); if (px) page.scrollTop = at } else if (room.offsetHeight) put(Math.min(room.offsetHeight, roomUnder(now.at, page.clientHeight, end())))
    last = { at: page.scrollTop, height: page.scrollHeight }
  }
  const sizes = new ResizeObserver(look), parts = new MutationObserver(() => watch())
  const watch = () => { for (const el of page.children) if (el !== room) sizes.observe(el) }
  watch(); parts.observe(page, { childList: true }); page.addEventListener('scroll', look, { passive: true })
  return () => { sizes.disconnect(); parts.disconnect(); page.removeEventListener('scroll', look); put(0) }
}
