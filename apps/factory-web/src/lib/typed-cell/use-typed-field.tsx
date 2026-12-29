'use client'

import { useCallback, useEffect, useRef, useState, type ChangeEvent, type KeyboardEvent, type RefObject } from 'react'
import { useToast } from '@nexus/ui/components'
import { fieldHand, type FieldHand, type HalfTyped } from './field'
import { TheirsBar } from './view/TheirsBar'
import { useTypedWords } from './words'

/** Longer than anybody waits: the message ends itself when it is answered. */
export const STANDS_MS = 10 * 60_000

interface FieldAsk {
  /** The field's name, as a screen reader says it: a message that comes later says which field it is about. */
  readonly what: string
  /** What the server says, in the field's own words. */
  readonly says: string
  /** Shows what the server says again once it is written (the empty box of a new row). */
  readonly clears?: boolean
  /** Not taken: the field shows again what is saved (the page says why), instead of keeping the words. */
  readonly back?: boolean
  /** The typed words as the server would say them ("540,5" → "540.50"), so that the same is known as the same. Default: without the spaces round them. */
  readonly plain?: (text: string) => string
  /** How the message names what the server says ("€ 530.00"). Default: as the field does. */
  readonly named?: (says: string) => string
  /** A box of several lines that holds one sentence: Enter writes it, Shift+Enter is a new line. */
  readonly sentence?: boolean
  /** Half typed words, by the field's `id`, for a field that its page draws anew. */
  readonly kept?: Map<string, HalfTyped>
  readonly id?: string
  /** A hand is at the field: the cursor is in it, or its words are not written yet (a list keeps its row where it is meanwhile). */
  readonly onHeld?: (held: boolean) => void
}
/**
 * How the page writes it. Either it answers (false: not taken, it stays typed), or it says by a mark of its own that the last write did not go (or `false` at
 * once: it cannot read the words). One of the two is needed: a field that hears nothing takes its words for written, and a second Enter sends nothing.
 */
export type Writes = { readonly onWrite: (text: string) => Promise<boolean>; readonly failed?: undefined } | { readonly onWrite: (text: string) => void | false; readonly failed: boolean }
export type TypedFieldAsk = FieldAsk & Writes

type Box = HTMLInputElement | HTMLTextAreaElement

export interface TypedField<E extends Box = HTMLInputElement> {
  readonly text: string
  /** What is typed is not written: it was refused, or it waits for an answer. */
  readonly open: boolean
  readonly ref: RefObject<E | null>
  /** Writes what is typed, for a key of the page's own (an arrow to the next line); false: somebody else changed it, the cursor stays. */
  readonly write: (key?: { readonly repeat: boolean }) => boolean
  /** Puts back what the server says. */
  readonly letGo: () => void
  readonly props: {
    readonly value: string
    readonly onChange: (event: ChangeEvent<E>) => void
    readonly onFocus: () => void
    readonly onBlur: () => void
    readonly onKeyDown: (event: KeyboardEvent<E>) => void
  }
}

/**
 * A field that saves itself: leaving it or Enter writes, Esc puts back what the server says. What the server says meanwhile never comes under the hand
 * (./field.ts); when somebody else changed it, nothing is written and the message asks which one stands. A refused value stays typed.
 */
export function useTypedField<E extends Box = HTMLInputElement>({ what: name, says, onWrite, failed = false, clears = false, back = false, plain = (text) => text.trim(), named = (text) => text, sentence = false, kept, id = '', onHeld }: TypedFieldAsk): TypedField<E> {
  const t = useTypedWords()
  const { toast } = useToast()
  const [half] = useState(() => kept?.get(id))
  const [text, setText] = useState(() => half?.text ?? says)
  const [open, setOpen] = useState(() => half !== undefined && !half.inside)
  const ref = useRef<E>(null)
  const handRef = useRef<FieldHand | null>(null)
  const hand = (handRef.current ??= fieldHand(says, half))
  /** The newest of everything, for a press and for an answer that comes later. */
  const now = useRef({ name, says, text, onWrite, failed, clears, back, plain, named, sentence, onHeld })
  now.current = { name, says, text, onWrite, failed, clears, back, plain, named, sentence, onHeld }
  /** What the server said when the field last took it over. */
  const taken = useRef(says)
  const bar = useRef<(() => void) | null>(null)
  const heldWas = useRef(false)
  const tellHeld = useCallback(() => {
    const held = !hand.free()
    if (held === heldWas.current) return
    heldWas.current = held
    now.current.onHeld?.(held)
  }, [hand])
  const endBar = useCallback(() => {
    bar.current?.()
    bar.current = null
  }, [])

  const shows = useCallback((value: string) => {
    taken.current = now.current.says
    now.current = { ...now.current, text: value }
    setText(value)
    setOpen(false)
  }, [])
  /** Takes over what the server says, when it says something new and no hand is at the field. */
  const follow = useCallback(() => {
    if (hand.free() && taken.current !== now.current.says) shows(now.current.says)
  }, [hand, shows])
  useEffect(follow, [says, follow])
  useEffect(() => {
    // Drawn anew with words that are not written: its list keeps the row again. Gone: it lets the row go.
    tellHeld()
    return () => {
      endBar()
      if (heldWas.current) now.current.onHeld?.(false)
      heldWas.current = false
    }
  }, [endBar, tellHeld])
  useEffect(() => {
    // Half typed when the page drew the field anew: it has the cursor again. Never written by itself: "77" may be on its way to "770".
    if (!half?.inside) return
    // Its row was scrolled away and they type somewhere else by now: the cursor is not taken from there, and what waits here has its mark.
    const at = document.activeElement
    if (at?.matches('input, textarea, select, [contenteditable]') && at.getAttribute('aria-label') !== ref.current?.getAttribute('aria-label')) {
      hand.leaves()
      setOpen(true)
    } else ref.current?.focus({ preventScroll: true })
  }, [half, hand])

  const keep = useCallback(() => kept?.set(id, { text: now.current.text, began: hand.began(), inside: hand.inside(), waits: hand.waits(), wrote: hand.wrote(), asked: hand.asked() }), [kept, id, hand])

  const letGo = useCallback(() => {
    endBar()
    kept?.delete(id)
    hand.letsGo(now.current.says)
    shows(now.current.says)
    tellHeld()
  }, [endBar, kept, id, hand, shows, tellHeld])

  /** What was sent last, for a page that says later that it did not go. */
  const sent = useRef<string | null>(null)
  const refuse = useCallback(
    (typed: string) => {
      // They type again already: those words are the field's now. And what the server says by now arrived: only its answer was lost.
      if (hand.typed() || now.current.plain(typed) === now.current.says) return
      hand.refused()
      now.current = { ...now.current, text: typed }
      setText(typed)
      setOpen(true)
      keep()
      tellHeld()
    },
    [hand, keep, tellHeld],
  )
  useEffect(() => {
    if (failed && sent.current !== null) refuse(sent.current)
  }, [failed, refuse])
  // It arrived: a failure that comes later is of something else. Somebody else's that comes meanwhile says nothing of it.
  const heard = useRef(says)
  useEffect(() => {
    if (heard.current !== says) hand.hears(says)
    heard.current = says
    if (sent.current === null || now.current.plain(sent.current) !== says) return
    sent.current = null
    // Refused, because only its answer was lost: it is written, so the field follows the server again. Nothing moves under the hand.
    const { text: typed } = now.current
    if (hand.typed() && !hand.waits() && (hand.inside() ? typed.trim() : now.current.plain(typed)) === says) letGo()
  }, [says, hand, letGo])

  const end = useCallback(
    (how: 'enter' | 'leave'): boolean => {
      const { says: server, text: typed } = now.current
      const what = hand.ends(how, now.current.plain(typed), server)
      if (what === 'shows') follow()
      else if (what === 'waits') keep()
      else if (what === 'same') {
        kept?.delete(id)
        endBar()
        shows(server)
      } else if (what === 'told') {
        keep()
        endBar()
        setOpen(true)
        toast(
          <TheirsBar
            said={server === '' ? t('emptied', { what: now.current.name }) : t('changed', { what: now.current.name, now: now.current.named(server) })}
            mine={t('mine')}
            theirs={t('theirs')}
            onMine={() => void end('enter')}
            onTheirs={letGo}
            onReady={(over) => {
              bar.current = over
            }}
          />,
          'danger',
          { duration: STANDS_MS },
        )
      } else {
        kept?.delete(id)
        endBar()
        setOpen(false)
        // What it said before is not shown again while the new words are on their way: on a slow line a person would press once more.
        taken.current = server
        sent.current = typed
        const answer = now.current.onWrite(typed) as Promise<boolean> | false | undefined
        const no = () => {
          // They type again already: those words are the field's now.
          if (!now.current.back) refuse(typed)
          else if (!hand.typed()) letGo()
        }
        if (answer === false) no()
        else if (answer)
          void answer.catch(() => false).then((ok) => {
            if (!ok) no()
            else if (now.current.clears && !hand.typed()) shows(now.current.says)
          })
        // A page that refuses it at once, after another refusal: `failed` says the same as before.
        else setTimeout(() => now.current.failed && sent.current === typed && refuse(typed), 0)
      }
      tellHeld()
      return what !== 'told'
    },
    [hand, follow, keep, kept, id, endBar, shows, toast, t, letGo, tellHeld, refuse],
  )

  /** A key that is held down a little long is told and would write over it in one press. */
  const held = (key: { readonly repeat: boolean } | undefined) => !!key?.repeat && hand.waits()

  return {
    text,
    open,
    ref,
    write: (key) => (held(key) ? false : end('enter')),
    letGo,
    props: {
      value: text,
      onChange: (event) => {
        hand.types(now.current.says)
        now.current = { ...now.current, text: event.target.value }
        endBar()
        keep()
        setText(event.target.value)
        setOpen(false)
        tellHeld()
      },
      onFocus: () => {
        hand.enters(now.current.says)
        tellHeld()
      },
      onBlur: () => void end('leave'),
      onKeyDown: (event) => {
        // In a box of several lines Enter is a new line; leaving it writes. One sentence that only takes the lines it needs: Enter writes, Shift+Enter is a new line.
        if (event.key === 'Enter' && (event.currentTarget.tagName !== 'TEXTAREA' || (now.current.sentence && !event.shiftKey))) {
          event.preventDefault()
          if (!held(event) && end('enter')) event.currentTarget.blur()
        } else if (event.key === 'Escape') {
          event.preventDefault()
          letGo()
        }
      },
    },
  }
}
