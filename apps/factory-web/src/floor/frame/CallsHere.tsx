'use client'

import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useT } from '../../lib/i18n/provider'
import type { CallForMe } from '../calls/api'
import { mineOf, shownCalls } from '../calls/model'
import { CallsStrip, type CallsStripProps } from '../calls/view/CallsStrip'
import { followSizes, isSmall, keepSizes, keptSizes, nextSmallIn, ringsOf, sizedBy, type CallSizes } from './call-size'
import { callsOver, isWriting, watchPin, watchTopWindow } from './calls-over'
import { placeOf, putBack } from './keep-place'
import { CallLine, MakeSmall } from './view/CallLine'
import { restGround, restInside } from './window-ground'
import './calls-over.css'

/**
 * Somebody calls the person signed in here: the cards of the calls (../calls/view/CallsStrip), wherever this person looks.
 *
 *   on the page   first of all, and in sight while a call waits for an answer, also when the page is scrolled down
 *   in a window   the same card at the top of the open window, with its presses: everything outside of a window takes no press and no key. The
 *                 window keeps what the person picked or typed, and what stands in it keeps its place under the finger (./keep-place.ts)
 *   for a PIN     all of them are ONE line at the top of the window, until it is tapped: the keys of the PIN need the height of a phone
 *   low screen    the same in every window, or its words and buttons had no room; the card of a person hurt stays whole
 *   small         one line at the same place (./call-size.ts), so that nobody says "I am coming" only to see their page again
 *
 *   the focus     goes to the card in a window (to the card, never to its button: a key meant for the window answers no call), and only when
 *                 nobody writes there
 *   read aloud    by a line that stands in the window from the start, so that a screen reader hears its change
 *   a tap         meant for the window is no answer: the card's own pause, and ./same-place.ts
 */
export interface CallsHereProps {
  /** The calls of the page; null: none. */
  readonly strip: CallsStripProps | null
  /** What stands for a call where nobody is signed in: in a window too. */
  readonly notice?: ReactNode
  /** A cover of the frame itself is up ("Are you still there?"). */
  readonly covered?: boolean
  /** "I am here" of that cover: a press on a call says it too. */
  readonly onStay?: () => void
}

export function CallsHere({ strip, notice = null, covered = false, onStay }: CallsHereProps) {
  const [sizes, setSizes] = useState<CallSizes>(keptSizes)
  const [now, setNow] = useState(() => Date.now())
  const calls = strip?.calls ?? NONE
  const followed = followSizes(sizes, calls, Date.now())
  if (followed !== sizes) setSizes(followed)
  useEffect(() => {
    keepSizes(followed)
    // Counted from this moment: `now` is from the last draw that asked, maybe hours ago.
    const wait = nextSmallIn(followed, Date.now())
    if (wait === null) return
    const timer = window.setTimeout(() => setNow(Date.now()), wait + 20)
    return () => window.clearTimeout(timer)
  }, [followed, now])

  const { host, over, came, pin } = useOver(strip, covered)
  const low = useLowScreen()
  /** The window that needs its height, in which the cards were opened by a tap: another one begins with the line again. */
  const [tappedIn, setTappedIn] = useState<HTMLElement | null>(null)
  if (tappedIn && (tappedIn !== host || !(pin || low))) setTappedIn(null)
  const tapped = tappedIn !== null && tappedIn === host
  const by = (id: string, hand: 'small' | 'open') => {
    const at = Date.now()
    setNow(at)
    setSizes((known) => sizedBy(known, id, hand, at))
  }
  const cards = (shown: readonly CallForMe[], inWindow: boolean) => {
    if (!strip) return null
    if (inWindow && (pin || (low && !shown.some((call) => call.hurt)))) {
      const [first, ...more] = shown
      // Only a tap opens the cards here, never a new ring.
      if (first && !tapped) return <CallLine call={first} sent={strip.sent[first.id]} more={more.length} onOpen={() => (setTappedIn(host), shown.forEach((call) => by(call.id, 'open')))} />
    }
    // On the page the card of a call this person goes to stays whole: it scrolls away with the page, and "I am here" is on it.
    const small = shownCalls(shown, strip.sent, strip.cards).filter((call) => isSmall(followed[call.id], call, Math.max(now, followed[call.id]?.since ?? 0), strip.sent[call.id]) && !call.closed && (inWindow || !mineOf(call, strip.sent[call.id]).comes))
    const whole = shown.filter((call) => !small.includes(call))
    const line = (call: CallForMe) => <CallLine key={call.id} call={call} sent={strip.sent[call.id]} onOpen={() => by(call.id, 'open')} />
    const shrinks = whole.filter((call) => !call.closed && (inWindow || !mineOf(call, strip.sent[call.id]).comes))
    return (
      <>
        {small.filter((call) => call.hurt).map(line)}
        <div className="fw-calls-whole">
          <CallsStrip
            {...strip}
            calls={whole}
            among={calls}
            onPress={(id, word) => {
              by(id, 'open')
              strip.onPress(id, word)
              if (covered) onStay?.()
            }}
            // A window closes when its page goes: what was typed in it would be lost.
            onBasket={inWindow ? null : strip.onBasket}
          />
        </div>
        {shrinks.length > 0 ? <MakeSmall onPress={() => (setTappedIn(null), shrinks.forEach((call) => by(call.id, 'small')))} /> : null}
        {small.filter((call) => !call.hurt).map(line)}
      </>
    )
  }
  // How high the card stands over the page (./calls-over.css): it changes when it gets small, and with the words in it.
  const page = useRef<HTMLDivElement>(null)
  const drawn = strip !== null
  useEffect(() => {
    const card = page.current
    const scrolls = card?.closest<HTMLElement>('.nds-floor-frame-main')
    if (!card || !scrolls) return
    const watch = new ResizeObserver(() => scrolls.style.setProperty('--fw-calls-page-h', `${card.offsetHeight}px`))
    watch.observe(card)
    return () => {
      watch.disconnect()
      scrolls.style.removeProperty('--fw-calls-page-h')
    }
  }, [drawn])
  const waits = strip !== null && calls.some((call) => !call.closed && !mineOf(call, strip.sent[call.id]).comes)
  return (
    <>
      {strip ? (
        <div ref={page} className="fw-calls-page" data-waits={waits ? 'true' : undefined}>
          {cards(calls, false)}
        </div>
      ) : null}
      {host ? createPortal(<InWindow came={came} host={host} first={over[0] ?? null} shows={over.length > 0 || (strip?.unsent ?? null) !== null || notice !== null}>{strip ? cards(over, true) : notice}</InWindow>, host) : null}
    </>
  )
}
const NONE: readonly CallForMe[] = []
/** The windows that were on top once: one of them on top again comes back from under another. */
const STOOD = new WeakSet<HTMLElement>()

/** A screen as low as a small phone (the same height as in ./calls-over.css): a window has no room for its words under a whole card. */
const LOW_SCREEN = '(max-height: 660px)'
function useLowScreen(): boolean {
  const [low, setLow] = useState(false)
  useEffect(() => {
    const screen = window.matchMedia(LOW_SCREEN)
    const look = () => setLow(screen.matches)
    look()
    screen.addEventListener('change', look)
    return () => screen.removeEventListener('change', look)
  }, [])
  return low
}

/** The open window, the calls that stand in it, and the one that came last. */
function useOver(strip: CallsStripProps | null, covered: boolean) {
  const [host, setHost] = useState<HTMLElement | null>(null)
  const [pin, setPin] = useState(false)
  const stood = useRef<{ readonly host: HTMLElement | null; readonly ids: Set<string>; came: string | null }>({ host: null, ids: new Set(), came: null })
  useEffect(() => watchTopWindow(document, setHost), [covered])
  useEffect(() => (host ? watchPin(host, setPin) : setPin(false)), [host])
  if (stood.current.host !== host) stood.current = { host, ids: new Set(), came: null }
  const over = host && strip ? callsOver(strip.calls, strip.sent, strip.cards, stood.current.ids) : NONE
  for (const call of over) {
    if (!stood.current.ids.has(call.id)) stood.current.came = call.id
    stood.current.ids.add(call.id)
  }
  if (over.length === 0) stood.current.came = null
  return { host, over, came: stood.current.came, pin }
}

function InWindow({ came, host, first, shows, children }: { readonly came: string | null; readonly host: HTMLElement; readonly first: CallForMe | null; readonly shows: boolean; readonly children: ReactNode }) {
  const t = useT('floor-calls')
  const card = useRef<HTMLDivElement>(null)
  // Where the inside of the window stands before this draw, and after it.
  const stood = placeOf(host)
  // A window that opened under a call that was there before begins at its first word, and is ready at once: a person hurt waits for nothing. One that lay
  // under another window comes back under the finger that closed that one, with a card in it that was not there: it takes no press for a moment.
  const opened = useRef<HTMLElement | null>(null)
  const isNew = opened.current !== host
  const isBack = isNew && STOOD.has(host)
  useLayoutEffect(() => {
    if (isNew ? isBack && shows : Math.abs(putBack(host, stood)) > 4) restInside()
    opened.current = host
    STOOD.add(host)
  })
  // A card came, went, or got small: the finger was on its way to what stood there before.
  const height = useRef(0)
  useLayoutEffect(() => {
    const now = card.current?.offsetHeight ?? 0
    if (now !== height.current) restGround()
    height.current = now
  })
  useEffect(() => {
    // "Are you still there?" keeps the focus on its own "I am here".
    if (came !== null && host.getAttribute('role') !== 'alertdialog' && !isWriting(document.activeElement)) card.current?.focus({ preventScroll: true })
  }, [came, host])
  // Drawn from outside of the window: its Escape and its Tab are the window's own, so they are told to it.
  const toWindow = (event: KeyboardEvent<HTMLDivElement>) => {
    if (host.getAttribute('role') !== 'alertdialog' || (event.key !== 'Escape' && event.key !== 'Tab')) return
    const told = new window.KeyboardEvent('keydown', { key: event.key, shiftKey: event.shiftKey, bubbles: true, cancelable: true })
    if (!host.dispatchEvent(told)) event.preventDefault()
  }
  const words = first ? (first.hurt ? (first.by ? t('hurtBy', { name: first.by }) : t('hurt')) : first.by ? t('needs', { name: first.by }) : t('somebody')) : ''
  return (
    <div className="fw-calls-over" onKeyDown={toWindow}>
      {/* Said anew at each ring. */}
      <p key={first ? `${first.id}.${ringsOf(first)}` : 'none'} className="fw-calls-said" role="alert">
        {words}
      </p>
      {shows ? (
        <div ref={card} tabIndex={-1} className="fw-calls-over-card">
          {children}
        </div>
      ) : null}
    </div>
  )
}
